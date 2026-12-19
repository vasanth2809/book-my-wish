import { resolveAdapter } from '../adapters/registry';
import type { PlatformAdapter } from '../adapters/types';
import { eventError, listingEvent, sameScreening } from '../core/availability';
import { compileSeatPreferences, rankSeats } from '../core/seatSelector';
import { compileWishMatcher, matchShows } from '../core/showMatcher';
import type { AvailabilityEvent, PageStateSnapshot, RunRecord, RuntimeMessage, TimingEvent } from '../shared/types';
import { clearHighlights, highlightElements, removeStatusBanner, showStatusBanner } from './highlight';
import { createCoalescedObserver } from './observer';

type Report = Extract<RuntimeMessage, { type: 'CONTENT_PAGE_STATE' }>;
type Response = { ok: boolean; run?: RunRecord; action?: string; error?: string; workerStart?: number };
const epoch = () => performance.timeOrigin + performance.now();

let run: RunRecord | undefined;
let matcher: ReturnType<typeof compileWishMatcher>;
let preferences: ReturnType<typeof compileSeatPreferences>;
let signature = '';
let restoring = true;
let inFlight = false;
let dirty = false;
let selfMutating = false;
let navigationPending = true;
let restoreMs = 0;
let workerStart = 0;

// After a navigating/submitting action succeeds in the simulator, ignore DOM
// self-mutations on the departing document so we never report a stale pre-hold
// SEAT_MAP as an uncertain reservation response.
let awaitingAction: string | null = null;
let awaitingFromKind: PageStateSnapshot['kind'] | null = null;
let awaitingFromUrl: string | null = null;

// Chrome invalidates the old isolated world on extension reload. Its DOM
// observer can still fire until the tab navigates. Never retry an unacknowledged
// action or let that detached script issue more clicks.
function connected(): boolean {
  try { if (chrome.runtime.id) return true; } catch { /* old context */ }
  observer.stop();
  run = undefined;
  return false;
}

async function reportToWorker(message: RuntimeMessage): Promise<Response> {
  try {
    if (connected()) return await chrome.runtime.sendMessage<Response>(message);
  } catch {
    if (connected()) {
      showStatusBanner(document, 'Connection lost', 'Check this tab before resuming the booking.', 'warn');
    }
  }
  return { ok: false };
}

function bind(next?: RunRecord) {
  if (next?.preset && run?.runId !== next.runId) {
    matcher = compileWishMatcher(next.preset);
    preferences = compileSeatPreferences(next.preset);
    signature = '';
    awaitingAction = null;
    awaitingFromKind = null;
    awaitingFromUrl = null;
  }
  run = next;
}

function buildSignature(state: PageStateSnapshot): string {
  const showSig = state.shows.length
    ? state.shows.map((s) => `${s.id}:${s.available ? 1 : 0}:${s.soldOut ? 1 : 0}:${s.timeText}:${s.priceFromPaise ?? ''}`).join('|')
    : '';
  const rankSig = state.ranking
    ? `${state.ranking.seatIds.join(',')}:${state.ranking.subtotalPaise}`
    : '';
  const co = state.checkout;
  const coSig = co
    ? `${co.seatIds.join(',')}:${co.subtotalPaise ?? ''}:${co.feesPaise ?? ''}:${co.totalPaise ?? ''}:${co.expiresAtIso ?? ''}`
    : '';
  return [
    state.url,
    state.kind,
    state.screeningId ?? '',
    state.isLoading ? '1' : '0',
    state.quantitySelected ?? '',
    state.quantityReady, state.proceedReady, state.contactReady, state.pickerStep,
    state.hasAccessibleSeatPicker, state.hasTermsModal,
    state.selectedSeatIds.join(','),
    state.hasFoodSkip ? '1' : '0',
    state.hold ?? '',
    state.actionId ?? '',
    state.errorCode ?? '',
    state.rejection ?? '',
    rankSig,
    coSig,
    showSig,
  ].join('#');
}

function showBoundary(state: PageStateSnapshot) {
  switch (state.kind) {
    case 'ACCESS_DENIED':
    case 'RATE_LIMITED':
      showStatusBanner(
        document,
        state.kind === 'ACCESS_DENIED' ? 'Access denied' : 'Rate limited',
        state.message || 'Wait for the site to allow access.',
        'danger',
      );
      break;
    case 'LOGIN':
      showStatusBanner(document, 'Sign in', 'Use the official page, then resume.', 'warn');
      break;
    case 'WAITING_ROOM':
      showStatusBanner(document, 'Waiting room', 'Keep this tab open for the queue.', 'warn');
      break;
    case 'TERMS':
      showStatusBanner(document, 'Approval required', 'Review the cinema terms directly on the page.', 'warn');
      break;
    case 'CONTACT':
      showStatusBanner(document, 'Contact details', 'Complete the official form to see payment options.', 'warn');
      break;
    case 'CHECKOUT':
      showStatusBanner(document, 'Human control', 'Review the seats and final amount in this tab.', 'ok');
      break;
    default:
      removeStatusBanner(document);
  }
}

function rank(state: PageStateSnapshot, current: RunRecord) {
  const result = rankSeats(state.seats, preferences, {
    maxAlternatives: 0,
    rejectedSeatIds: current.rejectedSeatIds,
  });
  const group = result.selected;
  state.ranking = group && { seatIds: group.seatIds, subtotalPaise: group.subtotalPaise, reason: group.reason };
  state.rejection = result.rejectionReason;
  return result;
}

function verifySimulatorSeatsBeforeProceed(
  doc: Document,
  ids: string[],
  expectedSubtotalPaise: number,
  expectedQty: number,
): boolean {
  const meta = doc.querySelector<HTMLElement>('[data-bmw-page]');
  if (!meta) return false;
  if (Number(meta.dataset.bmwQuantitySelected ?? 0) !== expectedQty) return false;
  if (doc.querySelector('[data-bmw-terms-modal]')) return false;
  const selectedNodes = doc.querySelectorAll<HTMLElement>('[data-bmw-selected="true"]');
  if (selectedNodes.length !== ids.length) return false;
  const idSet = new Set(ids);
  let subtotal = 0;
  for (let i = 0; i < selectedNodes.length; i++) {
    const el = selectedNodes[i];
    const sid = (el.dataset.bmwSeatId ?? '').toUpperCase();
    if (!idSet.has(sid) || el.dataset.bmwAvailable !== 'true' || el.hasAttribute('disabled')) {
      return false;
    }
    const price = Number(el.dataset.bmwPricePaise ?? 0);
    if (!Number.isSafeInteger(price) || price <= 0) return false;
    subtotal += price;
  }
  return subtotal === expectedSubtotalPaise;
}

function perform(adapter: PlatformAdapter, state: PageStateSnapshot, current: RunRecord, action: string): boolean {
  if (location.href !== state.url || !current.preset || !current.matchedShow) return false;
  selfMutating = true;
  try {
    const live = current.mode === 'LIVE_ASSIST';
    const fresh = live ? adapter.readPageState(document, new URL(location.href), current.preset) : undefined;
    if (fresh && (fresh.kind !== state.kind || fresh.screeningId !== state.screeningId || fresh.isLoading)) return false;
    if (action.endsWith('/confirm_quantity')) {
      return !!fresh?.quantityReady && !!adapter.confirmQuantity?.(document, current.preset.quantity);
    }
    if (action.includes('/picker/')) {
      return !!fresh?.pickerStep && fresh.pickerStep === state.pickerStep && !!adapter.adjustPicker?.(document, fresh.pickerStep);
    }
    if (action.endsWith('/contact')) {
      return !!fresh?.contactReady && buildSignature(fresh) === buildSignature(state) && !!adapter.continueContact?.(document);
    }
    if (action.endsWith('/quantity')) {
      const meta = document.querySelector<HTMLElement>('[data-bmw-page]');
      if (meta && meta.dataset.bmwPage && meta.dataset.bmwPage.toUpperCase() !== 'QUANTITY') return false;
      if (meta && (meta.dataset.bmwScreening || undefined) !== state.screeningId) return false;
      return Boolean(adapter.selectQuantity?.(document, current.preset.quantity));
    }
    if (action.endsWith('/food')) {
      if (document.querySelector('[data-bmw-terms-modal]')) return false;
      return state.hasFoodSkip === true && Boolean(adapter.skipFood?.(document));
    }
    if (action.endsWith('/open_accessible')) {
      return state.hasAccessibleSeatPicker === true && Boolean(adapter.openAccessibleSeats?.(document));
    }
    if (action.endsWith('/terms')) {
      return state.kind === 'TERMS' && state.hasTermsModal === true && Boolean(adapter.acceptTerms?.(document));
    }
    if (action.endsWith('/show')) {
      const latest = fresh ?? adapter.readPageState(document, new URL(location.href));
      if (latest.kind !== state.kind || latest.hasTermsModal) return false;
      const chosen = matchShows(latest.shows, matcher, latest.url).candidates.filter(
        (s) => s.id === current.confirmedShowId,
      );
      if (chosen.length !== 1 || !current.event || !sameScreening(current.event, chosen[0])) return false;
      return Boolean(adapter.selectShow?.(document, chosen[0].id));
    }

    // Seat selection + hold submission: always revalidate against live DOM state before acting.
    const ids = current.suggestedSeats;
    if (ids.length !== current.preset.quantity || current.subtotalPaise === null) return false;
    const latest = fresh ?? adapter.readPageState(document, new URL(location.href));
    if (latest.kind !== state.kind || latest.screeningId !== state.screeningId || latest.hasTermsModal) return false;
    const group = rank(latest, current).selected;
    if (
      !group ||
      group.subtotalPaise !== current.subtotalPaise ||
      ids.join() !== group.seatIds.join() ||
      latest.quantitySelected !== state.quantitySelected ||
      latest.selectedSeatIds.some((id) => !ids.includes(id))
    ) {
      return false;
    }
    const needed = ids.filter((id) => !latest.selectedSeatIds.includes(id));
    if (live) {
      if (action.endsWith('/proceed')) {
        return !!latest.proceedReady && !needed.length && latest.selectedSeatIds.length === ids.length &&
          !!adapter.proceedFromSeatMap?.(document, action);
      }
      return !!needed.length && action === current.runId + '/select/' + encodeURIComponent(needed[0]) &&
        !!adapter.selectSeats?.(document, [needed[0]]);
    }
    if (needed.length && !adapter.selectSeats?.(document, needed)) return false;
    // Fast targeted verification of selected seats & live prices before submitting /hold or Pay.
    if (
      current.platform === 'simulator' &&
      !verifySimulatorSeatsBeforeProceed(document, ids, group.subtotalPaise, current.preset.quantity)
    ) {
      return false;
    }
    return Boolean(adapter.proceedFromSeatMap?.(document, action));
  } finally {
    // Keep selfMutating true until after any synchronous microtask observers drain.
    queueMicrotask(() => {
      selfMutating = false;
    });
  }
}

function highlight(adapter: PlatformAdapter, state: PageStateSnapshot, current: RunRecord) {
  if (current.phase === 'RECONCILING' || (current.pageKind === 'CHECKOUT' && !current.handoffReady)) {
    showStatusBanner(document, 'Review required', current.statusMessage, 'warn');
  } else if (state.kind === 'SEAT_MAP' && state.seats.length) {
    const ids = current.suggestedSeats;
    highlightElements(document, [], ids.map((id) => adapter.findSeatElement?.(document, id) ?? null));
    showStatusBanner(
      document,
      ids.length ? `Suggested ${ids.join(' + ')}` : 'No valid seats',
      current.seatReason ?? '',
      ids.length ? 'ok' : 'warn',
    );
  } else if (state.shows.length) {
    const shows = current.candidateShows.length
      ? current.candidateShows
      : current.matchedShow
        ? [current.matchedShow]
        : [];
    highlightElements(document, shows.map((s) => adapter.findShowElement?.(document, s) ?? null), []);
    if (shows.length) {
      showStatusBanner(document, shows.length > 1 ? 'Choose a screening' : 'Show matched', current.statusMessage);
    }
  } else {
    clearHighlights(document);
    showBoundary(state);
  }
}

async function evaluate(
  force = false,
  incoming?: AvailabilityEvent,
  received = epoch(),
  request?: Report['request'],
  claimedVersion?: number,
): Promise<Response> {
  if (!connected()) return { ok: false };
  const url = new URL(location.href);
  const adapter = resolveAdapter(url);
  if (!adapter) return { ok: false };
  const current = run;
  if (inFlight) {
    if (!incoming) dirty = true;
    return incoming ? { ok: false, error: 'Evaluation already in flight.' } : { ok: true };
  }

  const start = epoch();
  const state = adapter.readPageState(document, url, current?.preset);
  const detected = epoch();

  // If we already dispatched a navigating/submitting action on this exact document,
  // ignore stale pre-response snapshots until the URL, page kind, or actionId changes.
  if (awaitingAction && !incoming) {
    const responseArrived =
      state.url !== awaitingFromUrl ||
      state.kind !== awaitingFromKind ||
      state.actionId === awaitingAction;
    if (!responseArrived) {
      return { ok: true };
    }
    awaitingAction = null;
    awaitingFromKind = null;
    awaitingFromUrl = null;
  }

  if (!current?.preset || ['COMPLETED', 'HUMAN_CONTROL', 'RECONCILING'].includes(current.phase)) {
    if (!current) showBoundary(state);
    return { ok: !incoming };
  }
  const wish = current.preset;
  const events: TimingEvent[] = [];
  const trace = (
    stage: TimingEvent['stage'],
    timestampMs: number,
    durationMs = 0,
    bucket: TimingEvent['bucket'] = 'extension',
    note?: string,
    ok = true,
  ) => {
    events.push({ runId: current.runId, stage, timestampMs, durationMs, bucket, note, ok });
  };

  trace('page_detect', detected, detected - start, 'extension', state.kind);
  const listing = state.kind === 'LISTING' || state.kind === 'SHOWTIMES';
  if (incoming && (!listing || current.phase !== 'ARMED' || current.listingUrl !== state.url)) {
    return { ok: false, error: 'Armed listing does not match current tab.' };
  }
  let event = incoming;
  if (listing) {
    const result = matchShows(state.shows, matcher, state.url);
    if (!event && current.phase === 'ARMED' && !wish.waitForEvent && !wish.minNewSeats && result.matched) {
      event = listingEvent(result.matched, Date.now());
    }
    if (event) {
      trace('event_received', received);
      const error = eventError(event, wish, Date.now());
      const candidate = result.candidates.find((s) => s.id === event!.showId);
      if (
        error ||
        !candidate ||
        !sameScreening(event, candidate) ||
        (!result.ambiguous && candidate.id !== result.matched?.id)
      ) {
        return { ok: false, error: error ?? 'Signal differs from the preferred visible screening.' };
      }
      const validated = epoch();
      trace('event_validated', validated, validated - received);
      trace('preset_match', validated, validated - detected);
      trace('event_to_match', validated, validated - received);
    }
  }
  if (state.kind === 'SEAT_MAP' && state.seats.length && current.matchedShow) {
    trace('seat_map_ready', start);
    const ranked = rank(state, current);
    const rankedAt = epoch();
    trace('seat_score', rankedAt, ranked.elapsedMs, 'extension', undefined, ranked.ok);
    if (ranked.ok) trace('group_ready', rankedAt, rankedAt - start);
  }
  const next = buildSignature(state);
  if (!force && signature === next) return { ok: true };
  signature = next;

  if (navigationPending) {
    navigationPending = false;
    trace('msg_roundtrip', start, restoreMs);
    if (workerStart > 0) {
      trace('worker_start', start, workerStart);
    }
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav && !listing) {
      trace('navigation', start, start - performance.timeOrigin, 'external', state.kind);
      trace(
        'response_wait',
        performance.timeOrigin + nav.responseStart,
        Math.max(0, nav.responseStart - nav.requestStart),
        'external',
        state.kind,
      );
      trace(
        'tls',
        performance.timeOrigin + nav.connectEnd,
        nav.secureConnectionStart ? Math.max(0, nav.connectEnd - nav.secureConnectionStart) : 0,
        'external',
        state.kind,
      );
    }
  }
  if (state.kind === 'TERMS') trace('terms_prompt', detected);
  if (state.kind === 'CONFIRMING') trace('confirmation', detected, 0, 'external', 'confirming');
  if (state.kind === 'CONTACT') trace('contact_details', detected);
  if (state.kind === 'CHECKOUT' && state.checkout) {
    trace('checkout_ready', detected, detected - start);
  }

  const report: Report = {
    type: 'CONTENT_PAGE_STATE',
    runId: current.runId,
    version: claimedVersion ?? current.version,
    event,
    request,
    events,
    state: { ...state, seats: [] },
  };
  inFlight = true;
  try {
    const sent = epoch();
    const reply = await reportToWorker(report);
    if (!connected()) return { ok: false };
    if (run !== current || !reply.run || reply.run.runId !== current.runId) {
      return { ok: false, error: reply.error };
    }
    bind(reply.run);
    if (!reply.ok) return reply;
    if (reply.action) {
      const actionEvents: TimingEvent[] = [];
      const pushAction = (stage: TimingEvent['stage'], ts: number, dur: number, ok = true) => {
        actionEvents.push({ runId: current.runId, stage, timestampMs: ts, durationMs: dur, bucket: 'extension', ok });
      };
      const actionStart = epoch();
      pushAction('msg_roundtrip', actionStart, actionStart - sent);
      if (state.kind === 'SEAT_MAP') pushAction('action_start', actionStart, actionStart - start);

      // Set awaiting guard BEFORE clicking so synchronous click handlers cannot race re-evaluation.
      if (current.mode === 'SIMULATOR') {
        awaitingAction = reply.action;
        awaitingFromKind = state.kind;
        awaitingFromUrl = state.url;
      }
      let ok = false;
      try { ok = perform(adapter, state, reply.run, reply.action); }
      catch { /* Persist an interrupted action instead of retrying a possible submission. */ }
      if (!ok && current.mode === 'SIMULATOR') {
        awaitingAction = null;
        awaitingFromKind = null;
        awaitingFromUrl = null;
      }
      const stage: TimingEvent['stage'] =
        state.kind === 'CONTACT' ? 'contact_continue' :
        reply.action.endsWith('/proceed') ? 'seat_proceed' :
        state.kind === 'SEAT_MAP'
          ? 'seat_select'
          : state.kind === 'QUANTITY'
            ? 'quantity_ready'
            : state.kind === 'FOOD'
              ? 'food_skip'
              : state.kind === 'TERMS'
                ? 'confirmation'
                : 'show_nav';
      const actionEnd = epoch();
      pushAction(stage, actionEnd, actionEnd - actionStart, ok);
      void reportToWorker({
        type: 'CONTENT_ACTION_RESULT',
        runId: current.runId,
        action: reply.action,
        ok,
        events: actionEvents,
      });
      if (ok && current.mode === 'SIMULATOR') {
        dirty = false;
        return { ok: true };
      }
      // In live SPA mode, re-evaluate immediately on the next microtask if the click mutated DOM synchronously.
      if (ok && current.mode === 'LIVE_ASSIST') {
        dirty = true;
        return { ok: true };
      }
    }
    highlight(adapter, state, reply.run);
    return { ok: true };
  } finally {
    inFlight = false;
    if (dirty && !awaitingAction) {
      dirty = false;
      void evaluate();
    } else {
      dirty = false;
    }
  }
}

chrome.runtime.onMessage.addListener((raw, _sender, respond) => {
  const msg = raw as RuntimeMessage;
  if (msg.type === 'CONTENT_PING') {
    respond({ ok: true, probe: msg.probe, ts: performance.now(), url: location.href });
  } else if (msg.type === 'CONTENT_READ_LISTING') {
    const url = new URL(location.href);
    const state = resolveAdapter(url)?.readPageState(document, url);
    if (state && (state.kind === 'LISTING' || state.kind === 'SHOWTIMES')) {
      respond({ ok: true, listing: { url: state.url, platform: state.platform, shows: state.shows } });
    } else {
      respond({ ok: false, error: 'Open a cinema or movie listing first.' });
    }
  } else if (msg.type === 'AVAILABILITY_EVENT') {
    if (msg.runId !== run?.runId || msg.wishId !== run.wishId || msg.tabId !== run.tabId) {
      respond({ ok: false, error: 'Run binding mismatch.' });
      return;
    }
    const extra = raw as { received: number; claimedVersion?: number };
    void evaluate(true, msg.event as AvailabilityEvent, extra.received, undefined, extra.claimedVersion).then(
      respond,
      () => respond({ ok: false, error: 'Event evaluation failed.' }),
    );
    return true;
  } else if (msg.type === 'SW_COMMAND') {
    restoring = false;
    if (msg.command === 'STOP') {
      bind(undefined);
      clearHighlights(document);
      removeStatusBanner(document);
      respond({ ok: true });
      return;
    }
    if (run && run.runId === msg.run?.runId && msg.run.version < run.version) {
      respond({ ok: false });
      return;
    }
    // A history update during worker IPC must not replace the object carrying
    // the outstanding action grant. Re-read the new route when that grant settles.
    if (inFlight && msg.command === 'REFRESH_STATE' && run && run.runId === msg.run?.runId && msg.run.phase === run.phase) {
      dirty = true;
      respond({ ok: true });
      return;
    }
    bind(msg.run);
    const request =
      msg.command === 'SELECT_SHOW' || msg.command === 'SKIP_FOOD' || msg.command === 'ACCEPT_SUGGESTION'
        ? msg.command
        : undefined;
    void evaluate(true, undefined, epoch(), request).then(respond, () => respond({ ok: false }));
    return true;
  }
});

const observer = createCoalescedObserver(
  document,
  () => {
    if (run && !restoring && !awaitingAction) void evaluate();
  },
  '[data-bmw-page]',
  () => selfMutating,
);
observer.start();
for (const eventName of ['input', 'change']) {
  document.addEventListener(eventName, () => {
    if (run?.mode === 'LIVE_ASSIST' && !restoring && !selfMutating) void evaluate();
  }, true);
}
window.addEventListener('popstate', () => {
  awaitingAction = null;
  void evaluate();
});
window.addEventListener('hashchange', () => {
  awaitingAction = null;
  void evaluate();
});
if (document.readyState !== 'complete') {
  window.addEventListener('load', () => {
    if (run && !restoring && !awaitingAction) void evaluate();
  }, { once: true });
}

async function restore() {
  const start = epoch();
  const context = await reportToWorker({ type: 'CONTENT_GET_RUN' });
  restoreMs = epoch() - start;
  workerStart = context.workerStart ?? 0;
  if (!restoring || !connected()) return;
  restoring = false;
  bind(context.run);
  await evaluate(true);
}

window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    restoring = true;
    awaitingAction = null;
    void restore();
  }
});
void restore();
