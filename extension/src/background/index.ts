import { exportTimingsCsv, exportTimingsJson, normalizeEdgeBridgeOrigin, sanitizeWish } from '../shared/schema';
import { checkAndRecordEventDedup, eventError, listingEvent, normalizeIncomingEvent } from '../core/availability';
import { contentReady, ensureContent, prepareListing } from './listingTabs';
import { validateOriginForWish } from '../core/showMatcher';
import type { BookingWish, RuntimeMessage, TimingEvent } from '../shared/types';
import { emitDeckHandoff } from './handoff';
import { checkBridgeHealth, nativeBridgeAvailable, probeListing } from './edgeProbe';
import { advanceRun, createRunRecord, hasReservationRisk, reconcile } from './runManager';
import { appendTimings, clearStoredTimings, flushTimings, loadStore, updateStore } from './storage';

const REMINDER_ALARM_PREFIX = 'bmw-reminder:';
const EDGE_PROBE_PENDING = 'edge-listing-probe';
const EVENT_CLAIM_PREFIX = 'event:';

async function syncReminderAlarm(wish: BookingWish): Promise<void> {
  const name = `${REMINDER_ALARM_PREFIX}${wish.id}`;
  await chrome.alarms.clear(name);
  if (!wish.reminderAtIso) return;
  const when = Date.parse(wish.reminderAtIso);
  if (Number.isNaN(when) || when <= Date.now()) return;
  await chrome.alarms.create(name, { when });
}

async function notifyUser(id: string, title: string, message: string, enabled?: boolean): Promise<void> {
  const shouldNotify = enabled ?? (await loadStore()).settings.desktopNotifications;
  if (!shouldNotify) return;
  try {
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title,
      message,
      priority: 2,
    });
  } catch {
    // Notifications may be blocked by OS permission; keep silent.
  }
}

const epoch = () => performance.timeOrigin + performance.now();
const coldWorkerStartMs = epoch() - performance.timeOrigin;
let coldWorkerStartReported = false;

function takeWorkerStartMs(): number {
  if (coldWorkerStartReported) return 0;
  coldWorkerStartReported = true;
  return coldWorkerStartMs;
}

async function dispatch(tabId: number, msg: RuntimeMessage) {
  return chrome.tabs.sendMessage<{ ok: boolean; error?: string }>(tabId, msg)
    .catch(() => ({ ok: false, error: 'The booking page changed. Check the original tab.' }));
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  void loadStore().then(async store => {
    for (const run of Object.values(store.activeRuns)) {
      if (run.tabId == null || !run.preset || !['RUNNING', 'ARMED', 'WAITING_USER'].includes(run.phase)) continue;
      const tab = await chrome.tabs.get(run.tabId).catch(() => null);
      if (tab?.status === 'complete' && tab.url === run.pageUrl && validateOriginForWish(tab.url, run.preset).ok) {
        await ensureContent(run.tabId).catch(() => {});
      }
    }
  });
});

chrome.runtime.onStartup.addListener(() => {
  void loadStore();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm.name.startsWith(REMINDER_ALARM_PREFIX)) return;
  const wishId = alarm.name.slice(REMINDER_ALARM_PREFIX.length);
  void (async () => {
    const store = await loadStore();
    const wish = store.wishes.find((w) => w.id === wishId);
    const label = wish ? `${wish.venue} · ${wish.movieTitle || 'Movie'}` : 'Saved wish';
    // Per spec: reminder says "Time to check", never "Seats available".
    await notifyUser(
      `bmw-rem-${wishId}-${Date.now()}`,
      'Time to check',
      `${label} — open your official listing to check status.`,
      store.settings.desktopNotifications,
    );
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void updateStore((store) => {
    const key = String(tabId);
    const run = store.activeRuns[key];
    if (!run) return false;
    if (run.phase !== 'COMPLETED') {
      if (hasReservationRisk(run)) {
        run.phase = 'RECONCILING';
        run.outcome = 'STILL_CHECKING';
        run.statusMessage = 'Checkout tab closed before confirmation — outcome uncertain.';
      } else if (run.phase === 'RUNNING' || run.phase === 'WAITING_USER' || run.phase === 'ARMED') {
        run.phase = 'STOPPED';
        run.statusMessage = 'Booking tab closed.';
      }
      run.updatedAtIso = new Date().toISOString();
      store.runHistory.unshift(run);
    }
    delete store.activeRuns[key];
  });
});

// Track SPA route updates cleanly on supported origins.
chrome.webNavigation.onHistoryStateUpdated.addListener(
  (details) => {
    if (details.frameId !== 0) return;
    void (async () => {
      const store = await loadStore();
      const run = store.activeRuns[String(details.tabId)];
      if (!run) return;
      await dispatch(details.tabId, { type: 'SW_COMMAND', command: 'REFRESH_STATE', run });
    })();
  },
  { url: [{ hostEquals: 'in.bookmyshow.com' }, { hostEquals: '127.0.0.1' }, { hostEquals: 'localhost' }] },
);

chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
  const msg = rawMessage as RuntimeMessage;
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'CONTENT_PING') {
    sendResponse({ ok: true, probe: msg.probe, ts: performance.now() });
    return false;
  }

  void handleAsyncMessage(msg, sender)
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  return true;
});

async function handleAsyncMessage(
  msg: RuntimeMessage,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  switch (msg.type) {
    case 'CONTENT_GET_RUN': {
      if (sender.tab?.id === undefined) return { ok: false };
      if (sender.frameId === 0) contentReady(sender.tab.id, sender.url ?? '');
      const store = await loadStore();
      const run = store.activeRuns[String(sender.tab.id)];
      const wish = run?.preset ?? (run && store.wishes.find((item) => item.id === run.wishId));
      if (!wish || !validateOriginForWish(sender.url ?? '', wish).ok) return { ok: false };
      if (run.listingUrl && new URL(sender.url!).origin !== new URL(run.listingUrl).origin) return { ok: false };
      return { ok: true, run: { ...run, preset: wish }, workerStart: takeWorkerStartMs() };
    }

    case 'PANEL_BRIDGE_STATUS': {
      const { settings } = await loadStore();
      const native = settings.useNativeBridge && await nativeBridgeAvailable();
      const http = !native && Boolean(settings.edgeBridgeToken);
      const connected = native || (http && (await checkBridgeHealth(settings)).ok);
      return { ok: true, connected, http };
    }
    case 'PANEL_GET_STATE': {
      const includeTimings = msg.includeTimings !== false;
      if (includeTimings) await flushTimings();
      const store = await loadStore();
      const tabId = msg.tabId ?? sender.tab?.id;
      const activeRun = tabId !== undefined ? store.activeRuns[String(tabId)] ?? null : null;
      return {
        ok: true,
        store: includeTimings ? store : { ...store, timings: [] },
        timingCount: store.timings.length,
        activeRun,
      };
    }

    case 'PANEL_READ_LISTING': {
      try {
        const tab = await chrome.tabs.get(msg.tabId);
        if (tab.status === 'complete' && tab.url?.startsWith('https://in.bookmyshow.com/')) await ensureContent(msg.tabId);
        return await chrome.tabs.sendMessage(msg.tabId, { type: 'CONTENT_READ_LISTING' });
      } catch {
        return { ok: false, error: 'Open or refresh a supported ticket listing, then try again.' };
      }
    }

    case 'PANEL_SAVE_WISH': {
      const clean = sanitizeWish(msg.wish);
      if (!clean) return { ok: false, error: 'Invalid wish data.' };
      const store = await updateStore((draft) => {
        const idx = draft.wishes.findIndex((w) => w.id === clean.id);
        if (idx >= 0) draft.wishes[idx] = clean;
        else draft.wishes.push(clean);
        draft.settings.selectedWishId = clean.id;
      });
      await syncReminderAlarm(clean);
      return { ok: true, wish: clean, store };
    }

    case 'PANEL_DELETE_WISH': {
      await chrome.alarms.clear(`${REMINDER_ALARM_PREFIX}${msg.wishId}`);
      const store = await updateStore((draft) => {
        draft.wishes = draft.wishes.filter((w) => w.id !== msg.wishId);
        if (draft.settings.selectedWishId === msg.wishId) {
          draft.settings.selectedWishId = draft.wishes[0]?.id ?? null;
        }
      });
      return { ok: true, store };
    }

    case 'PANEL_DUPLICATE_WISH': {
      let duplicated: BookingWish | null = null;
      const store = await updateStore((draft) => {
        const orig = draft.wishes.find((w) => w.id === msg.wishId);
        if (!orig) return;
        const nowIso = new Date().toISOString();
        duplicated = {
          ...orig,
          id: `wish-${crypto.randomUUID()}`,
          label: `${orig.label} (Copy)`,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        draft.wishes.push(duplicated);
        draft.settings.selectedWishId = duplicated.id;
      });
      return { ok: Boolean(duplicated), wish: duplicated, store };
    }

    case 'PANEL_SELECT_WISH': {
      const store = await updateStore((draft) => {
        if (draft.wishes.some((w) => w.id === msg.wishId)) {
          draft.settings.selectedWishId = msg.wishId;
        }
      });
      return { ok: true, store };
    }

    case 'PANEL_UPDATE_SETTINGS': {
      const bridgeOrigin = msg.settings.edgeBridgeOrigin;
      if (bridgeOrigin !== undefined && !normalizeEdgeBridgeOrigin(bridgeOrigin)) {
        return { ok: false, error: 'Bridge origin must be an HTTP address on 127.0.0.1 with a port.' };
      }
      const store = await updateStore((draft) => {
        if (typeof msg.settings.deckOrigin === 'string') {
          draft.settings.deckOrigin = msg.settings.deckOrigin.trim().replace(/\/$/, '');
        }
        if (typeof msg.settings.autoAdvanceSimulator === 'boolean') {
          draft.settings.autoAdvanceSimulator = msg.settings.autoAdvanceSimulator;
        }
        if (typeof msg.settings.autoAdvanceLive === 'boolean') {
          draft.settings.autoAdvanceLive = msg.settings.autoAdvanceLive;
          if (!msg.settings.autoAdvanceLive) {
            draft.settings.autoAcceptTermsLive = false;
            draft.settings.autoContinueContactLive = false;
          }
        }
        if (typeof msg.settings.useNativeBridge === 'boolean') draft.settings.useNativeBridge = msg.settings.useNativeBridge;
        if (typeof msg.settings.autoContinueContactLive === 'boolean') {
          draft.settings.autoContinueContactLive = draft.settings.autoAdvanceLive && msg.settings.autoContinueContactLive;
        }
        if (typeof msg.settings.autoAcceptTermsLive === 'boolean') {
          draft.settings.autoAcceptTermsLive =
            draft.settings.autoAdvanceLive && msg.settings.autoAcceptTermsLive;
        }
        if (typeof msg.settings.desktopNotifications === 'boolean') {
          draft.settings.desktopNotifications = msg.settings.desktopNotifications;
        }
        if (msg.settings.selectedWishId !== undefined) {
          draft.settings.selectedWishId = msg.settings.selectedWishId;
        }
        if (bridgeOrigin !== undefined) draft.settings.edgeBridgeOrigin = normalizeEdgeBridgeOrigin(bridgeOrigin)!;
        if (typeof msg.settings.edgeBridgeToken === 'string') draft.settings.edgeBridgeToken = msg.settings.edgeBridgeToken.trim();
      });
      return { ok: true, store };
    }

    case 'PANEL_RUN_CONTROL':
      return control(msg);

    case 'AVAILABILITY_EVENT':
      return ingestAvailabilityEvent(msg, sender);

    case 'CONTENT_PAGE_STATE':
      return processPage(msg, sender);

    case 'CONTENT_ACTION_RESULT': {
      appendTimings(msg.events);
      if (msg.ok) return { ok: true };
      const key = String(sender.tab?.id);
      await updateStore(
        (store) => {
          const run = store.activeRuns[key];
          if (run?.runId !== msg.runId || !run.actions?.includes(msg.action)) return false;
          if (run.phase === 'RUNNING') {
            if (hasReservationRisk(run)) reconcile(run, 'Action interrupted. Verify the original attempt.');
            else {
              run.phase = 'WAITING_USER';
              run.statusMessage = 'The page changed before the action. Check the original tab.';
            }
            run.version++;
          }
        },
        { activeOnly: true, cloneTabKey: key },
      );
      void flushTimings();
      return { ok: true };
    }

    case 'PANEL_SEND_HANDOFF':
      return deliver(msg.tabId);

    case 'PANEL_RECORD_OUTCOME': {
      const key = String(msg.tabId);
      const store = await updateStore((draft) => {
        const run = draft.activeRuns[key];
        if (!run || run.phase === 'COMPLETED') return false;
        run.outcome = msg.outcome;
        run.version += 1;
        run.updatedAtIso = new Date().toISOString();
        if (msg.outcome === 'CONFIRMED' || msg.outcome === 'UNSUCCESSFUL') {
          run.phase = 'COMPLETED';
          run.statusMessage =
            msg.outcome === 'CONFIRMED'
              ? 'Outcome recorded: Confirmed in Your Orders.'
              : 'Outcome recorded: Verified unsuccessful.';
          draft.runHistory.unshift(run);
        } else {
          run.phase = 'RECONCILING';
          run.statusMessage = 'Still checking — verify in Your Orders before retrying.';
        }
      });
      void flushTimings();
      return { ok: true, activeRun: store.activeRuns[key] ?? null, store };
    }

    case 'PANEL_CLEAR_TIMINGS': {
      const store = await clearStoredTimings();
      return { ok: true, store };
    }

    case 'PANEL_EXPORT_TIMINGS': {
      await flushTimings();
      const store = await loadStore();
      const content =
        msg.format === 'csv'
          ? exportTimingsCsv(store.timings)
          : exportTimingsJson(store.timings);
      return { ok: true, content, format: msg.format };
    }

    case 'PANEL_RECORD_TIMING': {
      if (msg.event && typeof msg.event.stage === 'string' && Number.isFinite(msg.event.durationMs)) {
        appendTimings([msg.event]);
      }
      return { ok: true };
    }

    default:
      return { ok: false, error: 'Unsupported message type.' };
  }
}

/**
 * Typed single-claim ingestion boundary for future live watchers (Helium v1
 * or compact AvailabilityEvent) and deterministic synthetic test producers.
 */
async function ingestAvailabilityEvent(
  msg: Extract<RuntimeMessage, { type: 'AVAILABILITY_EVENT' }>,
  sender: chrome.runtime.MessageSender,
) {
  const received = epoch();
  if (sender.id !== chrome.runtime.id || (sender.url?.startsWith('http') && sender.tab?.id !== msg.tabId)) {
    return { ok: false, error: 'Unauthorized event sender.' };
  }
  const normalized = normalizeIncomingEvent(msg.event);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }
  const event = normalized.event;
  const key = String(msg.tabId);
  let rejectReason: string | null = null;
  let claimedRunVersion = 0;

  await updateStore(
    (draft) => {
      const run = draft.activeRuns[key];
      if (!run?.preset || run.runId !== msg.runId || run.wishId !== msg.wishId) {
        rejectReason = 'Event is outside the armed run.';
        return false;
      }
      if (run.phase !== 'ARMED' || run.event || run.pendingActionKey) {
        rejectReason = 'Armed run already claimed or not ready.';
        return false;
      }
      const err = eventError(event, run.preset, Date.now());
      if (err) {
        rejectReason = err;
        return false;
      }
      draft.seenEventIds ??= [];
      draft.lastSequenceByKey ??= {};
      const dedupErr = checkAndRecordEventDedup(event, draft.seenEventIds, draft.lastSequenceByKey);
      if (dedupErr) {
        rejectReason = dedupErr;
        return false;
      }
      run.pendingActionKey = `${EVENT_CLAIM_PREFIX}${event.eventId}`;
      run.version++;
      claimedRunVersion = run.version;
    },
    { activeOnly: true, cloneTabKey: key },
  );

  if (rejectReason) {
    return { ok: false, error: rejectReason };
  }

  // Forward directly to the prepared tab without any redundant serial preflight.
  const response = await chrome.tabs
    .sendMessage<{ ok: boolean; error?: string; run?: unknown }>(msg.tabId, {
      ...msg,
      event,
      received,
      claimedVersion: claimedRunVersion,
    })
    .catch(() => ({ ok: false, error: 'Booking tab did not respond to availability event.' }));

  if (!response?.ok) {
    await updateStore(
      (draft) => {
        const run = draft.activeRuns[key];
        if (run?.runId === msg.runId && run.pendingActionKey === `${EVENT_CLAIM_PREFIX}${event.eventId}`) {
          run.pendingActionKey = null;
          run.version++;
        }
      },
      { activeOnly: true, cloneTabKey: key },
    );
  }
  return response;
}

type Control = Extract<RuntimeMessage, { type: 'PANEL_RUN_CONTROL' }>;

let preparing = false;

async function arm(requestedId: number, intent: Control['payload'], armOnly = false) {
  if (preparing) throw new Error('A booking is already starting.');
  preparing = true;
  try {
    return await prepareAndArm(requestedId, intent, armOnly);
  } finally {
    preparing = false;
  }
}

async function prepareAndArm(requestedId: number, intent: Control['payload'], armOnly = false) {
  const wishId = intent?.wishId;
  const started = epoch();
  const [tab, store] = await Promise.all([chrome.tabs.get(requestedId).catch(() => null), loadStore()]);
  const wish = store.wishes.find(item => item.id === (wishId ?? store.settings.selectedWishId));
  if (!wish) throw new Error('Choose a saved wish.');
  if (Object.values(store.activeRuns).some(r => !['COMPLETED', 'STOPPED'].includes(r.phase)) ||
      store.runHistory.some(r => r.phase === 'RECONCILING' && r.outcome === 'STILL_CHECKING')) {
    throw new Error('Finish or reconcile the current run before starting another.');
  }
  const shouldWaitForEvent = armOnly || wish.waitForEvent === true;
  const bridgeReady = Promise.resolve(Boolean(store.settings.edgeBridgeToken) ||
    (wish.platform === 'bookmyshow' && store.settings.useNativeBridge && nativeBridgeAvailable()));
  const check = async (url: string) => {
    const probeStart = epoch();
    const result = await probeListing(store.settings, wish, url).catch(() => ({
      ok: false, reason: 'Listing check interrupted.', status: undefined,
      http_ms: undefined, ttfb_ms: undefined, tls_ms: undefined,
    }));
    return { probeStart, result, end: epoch() };
  };
  let earlyCheck: ReturnType<typeof check> | undefined;
  const [{ tabId, url }, hasBridge] = await Promise.all([
    prepareListing(wish, tab, !shouldWaitForEvent, link => {
      void bridgeReady.then(available => { if (available) earlyCheck = check(link); });
    }),
    bridgeReady,
  ]);
  const key = String(tabId);
  const run = createRunRecord(shouldWaitForEvent ? { ...wish, waitForEvent: true } : wish, tabId, url);
  run.startRequestedAtMs = started;
  if (run.mode === 'LIVE_ASSIST') {
    run.liveConsent = {
      terms: !intent?.reviewTerms && store.settings.autoAcceptTermsLive,
      contact: intent?.continueContact ?? store.settings.autoContinueContactLive,
    };
  }

  if (hasBridge) {
    run.phase = 'PAUSED';
    run.statusMessage = 'Preparing the listing…';
    run.pendingActionKey = EDGE_PROBE_PENDING;
    run.edgeProbe = { state: 'CHECKING' };
  } else {
    // No external bridge wait: atomically check single-run guard and arm immediately.
    run.phase = 'ARMED';
    run.statusMessage = 'Armed and waiting for availability.';
  }

  const initial = await updateStore(
    (draft) => {
      if (
        Object.values(draft.activeRuns).some((r) => !['COMPLETED', 'STOPPED'].includes(r.phase)) ||
        draft.runHistory.some((r) => r.phase === 'RECONCILING' && r.outcome === 'STILL_CHECKING')
      ) {
        throw new Error('Finish or reconcile the current run before starting another.');
      }
      run.handoff.deckUrl = `${draft.settings.deckOrigin}/runs/${run.runId}/takeover`;
      if (!hasBridge) {
        run.armedAtMs = epoch();
      }
      draft.activeRuns[key] = run;
      if (run.liveConsent?.terms) draft.settings.autoAcceptTermsLive = false;
    },
    run.liveConsent?.terms ? false : { activeOnly: true, cloneTabKey: key },
  );

  let ready = initial.activeRuns[key];
  const armTimings: TimingEvent[] = [];

  if (hasBridge) {
    const { probeStart, result, end } = await (earlyCheck ?? check(url));
    const currentTab = await chrome.tabs.get(tabId).catch(() => null);
    // Static HTML can lack JS-rendered titles or prices. A successful public response
    // may defer text matching to the exact, revalidated browser listing.
    const domOnly = wish.platform === 'bookmyshow' && !result.ok && result.status === 200 && result.reason.startsWith('Expected listing text is absent');
    const ok = currentTab?.url === url && (result.ok || domOnly);
    const prepared = await updateStore(
      (draft) => {
        const target = draft.activeRuns[key];
        if (target?.runId !== run.runId || target.pendingActionKey !== EDGE_PROBE_PENDING) return false;
        target.pendingActionKey = null;
        target.phase = ok ? 'ARMED' : 'WAITING_USER';
        target.statusMessage = ok
          ? 'Armed and waiting for availability.'
          : currentTab?.url !== url
            ? 'Tab changed during arming.'
            : result.reason;
        target.version++;
        target.edgeProbe = {
          state: ok ? (domOnly ? 'DOM_ONLY' : 'MATCHED') : 'FAILED',
          httpMs: result.http_ms,
          ttfbMs: result.ttfb_ms,
          tlsMs: result.tls_ms,
          bridgeWaitMs: end - probeStart,
          httpStatus: result.status,
          detail: result.reason,
        };
        if (ok) target.armedAtMs = epoch();
      },
      { activeOnly: true, cloneTabKey: key },
    );

    const pushExt = (stage: TimingEvent['stage'], durationMs?: number) => {
      if (durationMs === undefined) return;
      armTimings.push({ runId: run.runId, stage, bucket: 'external', durationMs, timestampMs: end, ok });
    };
    pushExt('edge_bridge_wait', end - probeStart);
    pushExt('edge_http_probe', result.http_ms);
    pushExt('edge_ttfb', result.ttfb_ms);
    pushExt('edge_tls', result.tls_ms);
    if (result.http_ms !== undefined) {
      pushExt('bridge_overhead', Math.max(0, end - probeStart - result.http_ms));
    }

    ready = prepared.activeRuns[key];
    if (ready?.runId !== run.runId || ready.phase !== 'ARMED') {
      appendTimings(armTimings);
      void flushTimings();
      return { ok: false, error: ready?.statusMessage ?? 'Arming canceled.' };
    }
  }

  armTimings.push({
    runId: run.runId,
    stage: 'armed',
    bucket: 'extension',
    timestampMs: ready.armedAtMs ?? epoch(),
    durationMs: (ready.armedAtMs ?? epoch()) - started,
    ok: true,
  });
  appendTimings(armTimings);

  const response = await dispatch(tabId, { type: 'SW_COMMAND', command: 'EXECUTE_STEP', run: ready });
  if (!response.ok) return response;
  // Return latest cached state without extra storage read round-trip.
  const latest = await loadStore();
  return { ok: true, activeRun: latest.activeRuns[key] };
}

async function control({ tabId, command, payload }: Control) {
  if (command === 'START') return arm(tabId, payload, false);
  if (command === 'ARM') return arm(tabId, payload, true);
  const key = String(tabId);
  const coldWrite = command === 'STOP';
  const store = await updateStore(
    (draft) => {
      const run = draft.activeRuns[key];
      if (!run) throw new Error('No active run.');
      if (command === 'STOP') {
        if (run.phase !== 'COMPLETED' && hasReservationRisk(run)) {
          reconcile(run, 'Verify the outcome before starting another booking.');
          run.version++;
          return;
        }
        if (run.phase !== 'COMPLETED') {
          run.phase = 'STOPPED';
          run.pendingActionKey = null;
          draft.runHistory.unshift(run);
        }
        delete draft.activeRuns[key];
        return;
      }
      if (['COMPLETED', 'RECONCILING', 'HUMAN_CONTROL'].includes(run.phase) || run.pendingActionKey) {
        throw new Error('This run requires review.');
      }
      run.version++;
      run.updatedAtIso = new Date().toISOString();
      if (command === 'TAKE_OVER') {
        run.phase = 'HUMAN_CONTROL';
        run.statusMessage = 'User took control of the booking tab.';
      } else if (command === 'PAUSE') {
        run.phase = 'PAUSED';
        run.statusMessage = 'Paused by user.';
      } else if (command === 'RESUME') {
        if (
          run.edgeProbe?.state === 'FAILED' ||
          !run.armedAtMs ||
          run.candidateShows.length ||
          (run.cooldownUntilMs ?? 0) > Date.now()
        ) {
          throw new Error('Check the listing, screening or cooldown first.');
        }
        run.phase = run.event ? 'RUNNING' : 'ARMED';
      } else if (command === 'SELECT_SHOW' && run.candidateShows.length) {
        const chosen = run.candidateShows.find((s) => s.id === payload?.showId);
        if (!chosen || !run.event || (run.event.status === 'verified' && run.event.showId !== chosen.id)) {
          throw new Error('Choose the screening with verified availability.');
        }
        if (chosen.id !== run.event.showId) run.event = listingEvent(chosen, Date.now());
        run.confirmedShowId = chosen.id;
        run.phase = 'RUNNING';
        if (run.approvalSinceMs) {
          appendTimings([
            {
              runId: run.runId,
              stage: 'human_wait',
              bucket: 'human',
              timestampMs: epoch(),
              durationMs: Date.now() - run.approvalSinceMs,
              ok: true,
              note: 'screen choice',
            },
          ]);
          delete run.approvalSinceMs;
        }
      } else if (run.phase !== 'RUNNING') {
        throw new Error('Resume the run first.');
      }
    },
    coldWrite ? false : { activeOnly: true, cloneTabKey: key },
  );
  const run = store.activeRuns[key];
  const next =
    command === 'SELECT_SHOW' || command === 'ACCEPT_SUGGESTION' || command === 'SKIP_FOOD'
      ? command
      : 'REFRESH_STATE';
  const response = await dispatch(tabId, { type: 'SW_COMMAND', command: run ? next : 'STOP', run });
  if (command === 'STOP') void flushTimings();
  if (!response.ok && run) return response;
  const latest = await loadStore();
  return { ok: true, activeRun: latest.activeRuns[key] ?? null };
}

async function processPage(
  msg: Extract<RuntimeMessage, { type: 'CONTENT_PAGE_STATE' }>,
  sender: chrome.runtime.MessageSender,
) {
  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0) return { ok: false };
  const key = String(tabId);
  let action: string | undefined;
  let accepted = false;
  let notifyEnabled = false;
  let shouldDeliver = false;
  let shouldFlush = false;

  const store = await updateStore(
    (draft) => {
      const run = draft.activeRuns[key];
      const matchesEventClaim = Boolean(
        msg.event && run?.pendingActionKey === `${EVENT_CLAIM_PREFIX}${msg.event.eventId}`,
      );
      if (
        !run ||
        run.runId !== msg.runId ||
        run.version !== msg.version ||
        ['COMPLETED', 'RECONCILING', 'HUMAN_CONTROL'].includes(run.phase) ||
        (run.pendingActionKey && !matchesEventClaim)
      ) {
        return false;
      }
      const wish = run.preset ?? draft.wishes.find((item) => item.id === run.wishId);
      if (
        !wish ||
        msg.state.platform !== wish.platform ||
        !validateOriginForWish(msg.state.url, wish).ok ||
        new URL(msg.state.url).origin !== new URL(run.listingUrl ?? run.pageUrl).origin
      ) {
        return false;
      }
      if (matchesEventClaim) {
        run.pendingActionKey = null;
      }
      action = advanceRun(run, wish, msg, draft.settings.autoAdvanceSimulator, {
        autoAdvanceLive: draft.settings.autoAdvanceLive,
        autoAcceptTermsLive: run.liveConsent?.terms === true,
        autoContinueContactLive: run.liveConsent?.contact === true,
      });
      notifyEnabled = draft.settings.desktopNotifications;
      accepted = true;
      if (run.handoffReady && (run.mode === 'SIMULATOR' || /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(draft.settings.deckOrigin))) {
        shouldDeliver = true;
      }
      if (
        run.pageKind === 'CHECKOUT' ||
        run.phase === 'RECONCILING' ||
        run.phase === 'WAITING_USER' ||
        run.phase === 'HUMAN_CONTROL'
      ) {
        shouldFlush = true;
      }
    },
    { activeOnly: true, cloneTabKey: key },
  );

  const run = store.activeRuns[key];
  if (!accepted) return { ok: false, run, error: 'Run changed before the action.' };

  appendTimings(msg.events);

  if (run.pageKind === 'TERMS' && run.phase === 'WAITING_USER') {
    void notifyUser('bmw-terms-' + run.runId, 'Approval required', 'Review cinema terms directly on the page.', notifyEnabled);
  }
  if ((run.pageKind === 'CHECKOUT' && run.phase === 'HUMAN_CONTROL') || run.phase === 'WAITING_USER' || run.phase === 'RECONCILING') {
    void chrome.tabs
      .update(tabId, { active: true })
      .then((tab) => {
        if (tab?.windowId !== undefined && chrome.windows?.update) {
          return chrome.windows.update(tab.windowId, { focused: true });
        }
      })
      .catch(() => {});
  }
  if (run.handoffReady) {
    void notifyUser(
      'bmw-checkout-' + run.runId,
      'Payment ready',
      'Review seats and the total, then pay in the original tab.',
      notifyEnabled,
    );
  }
  // Fire handoff asynchronously so the checkout banner & response are never delayed by deck HTTP I/O.
  if (shouldDeliver) {
    void deliver(tabId, run.runId);
  } else if (shouldFlush) {
    void flushTimings();
  }
  return { ok: true, run, action };
}

async function deliver(tabId: number, expectedId?: string) {
  const key = String(tabId);
  const claimed = await updateStore(
    (draft) => {
      const run = draft.activeRuns[key];
      if (
        !run ||
        (expectedId && expectedId !== run.runId) ||
        run.phase !== 'HUMAN_CONTROL' ||
        run.pageKind !== 'CHECKOUT' ||
        run.handoffReady === false ||
        run.handoff.status !== 'IDLE' ||
        run.handoff.emittedOnce
      ) {
        throw new Error('Handoff unavailable or already attempted.');
      }
      run.handoff.status = 'SENDING';
      run.version++;
    },
    { activeOnly: true, cloneTabKey: key },
  );
  const run = claimed.activeRuns[key];
  const start = epoch();
  const handoff = await emitDeckHandoff(run, claimed.settings.deckOrigin);
  const updated = await updateStore(
    (draft) => {
      const target = draft.activeRuns[key];
      if (target?.runId !== run.runId) return false;
      target.handoff = handoff;
      target.version++;
    },
    { activeOnly: true, cloneTabKey: key },
  );
  const end = epoch();
  appendTimings([
    {
      runId: run.runId,
      stage: 'handoff_emit',
      bucket: 'external',
      durationMs: end - start,
      timestampMs: end,
      ok: handoff.status === 'SENT',
      note: handoff.status,
    },
  ]);
  void flushTimings();
  return { ok: handoff.status === 'SENT', handoff, activeRun: updated.activeRuns[key] };
}
