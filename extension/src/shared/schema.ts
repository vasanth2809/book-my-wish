import type {
  BookingWish,
  ExtensionStoreData,
  PlatformId,
  RunRecord,
  SettingsConfig,
  TimingEvent,
  TimingSummaryRow,
} from './types';

export const STORE_SCHEMA_VERSION = 1 as const;
export const STORAGE_KEY = 'bmw_extension_store_v1';
export const ACTIVE_KEY = STORAGE_KEY + '_active';
export const TIMINGS_KEY = STORAGE_KEY + '_timings';
export const MAX_SEEN_EVENT_IDS = 500;
export const MAX_SEQUENCE_KEYS = 250;
export const MAX_TIMINGS = 4000;

const VALID_PLATFORMS = new Set<PlatformId>(['bookmyshow', 'simulator', 'district', 'ipl']);

export function createDefaultSettings(selectedWishId: string | null = null): SettingsConfig {
  return {
    schemaVersion: 1,
    deckOrigin: 'http://127.0.0.1:5173',
    autoAdvanceSimulator: true,
    autoAdvanceLive: false,
    autoAcceptTermsLive: false,
    autoContinueContactLive: false,
    useNativeBridge: true,
    desktopNotifications: true,
    selectedWishId,
    edgeBridgeOrigin: 'http://127.0.0.1:4188',
    edgeBridgeToken: '',
  };
}

export function normalizeEdgeBridgeOrigin(value: string): string | null {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && parsed.port &&
        parsed.pathname === '/' && !parsed.search && !parsed.hash && !parsed.username && !parsed.password) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function createEmptyStore(): ExtensionStoreData {
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    wishes: [],
    activeRuns: {},
    runHistory: [],
    timings: [],
    settings: createDefaultSettings(),
    seenEventIds: [],
    lastSequenceByKey: {},
  };
}

function asStringArray(value: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(value)) return [...fallback];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function asInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function sanitizeWish(input: unknown, fallbackNowIso: string = new Date().toISOString()): BookingWish | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `wish-${crypto.randomUUID()}`;
  const platformRaw = String(raw.platform ?? 'bookmyshow') as PlatformId;
  const platform: PlatformId = VALID_PLATFORMS.has(platformRaw) ? platformRaw : 'bookmyshow';
  const venue = String(raw.venue ?? '').trim();
  const branch = String(raw.branch ?? '').trim();
  const city = String(raw.city ?? '').trim();
  const movieTitle = String(raw.movieTitle ?? '').trim();
  const label =
    String(raw.label ?? '').trim() ||
    `${movieTitle || 'Any movie'}${venue ? ` · ${venue}${branch ? ` ${branch}` : ''}` : ''}`;

  return {
    id,
    schemaVersion: 1,
    label,
    platform,
    movieTitle,
    movieAliases: asStringArray(raw.movieAliases),
    screeningPath: typeof raw.screeningPath === 'string' ? raw.screeningPath : '',
    city,
    listingUrl: String(raw.listingUrl ?? '').trim(),
    venue,
    branch,
    venueId: String(raw.venueId ?? '').trim(),
    altVenues: asStringArray(raw.altVenues),
    altVenueIds: Array.isArray(raw.altVenueIds) ? raw.altVenueIds.map((id) => String(id).trim()) : [],
    altListingUrls: Array.isArray(raw.altListingUrls) ? raw.altListingUrls.map(url => String(url).trim()) : [],
    minNewSeats: asInt(raw.minNewSeats, 0, 0, 100000),
    waitForEvent: raw.waitForEvent === true,
    date: String(raw.date ?? '').trim(),
    showtime: String(raw.showtime ?? '').trim(),
    timeFrom: String(raw.timeFrom ?? '').trim(),
    timeTo: String(raw.timeTo ?? '').trim(),
    language: String(raw.language ?? '').trim(),
    format: String(raw.format ?? '').trim(),
    quantity: asInt(raw.quantity, 1, 1, 10),
    budgetPaise: asInt(raw.budgetPaise, 0, 0, 50_000_000),
    preferredCategories: asStringArray(raw.preferredCategories),
    preferredRows: asStringArray(raw.preferredRows).map((r) => r.toUpperCase()),
    preferredSeatIds: asStringArray(raw.preferredSeatIds).map((s) => s.toUpperCase()),
    allowFallbackRows: raw.allowFallbackRows !== false,
    allowFallbackCategories: raw.allowFallbackCategories !== false,
    reminderAtIso: typeof raw.reminderAtIso === 'string' && raw.reminderAtIso.trim() ? raw.reminderAtIso.trim() : null,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : fallbackNowIso,
    updatedAt: fallbackNowIso,
  };
}

export function validateStoreData(raw: unknown): ExtensionStoreData {
  const nowIso = new Date().toISOString();
  if (!raw || typeof raw !== 'object') {
    return createEmptyStore();
  }
  const obj = raw as Record<string, unknown>;
  const rawWishes = Array.isArray(obj.wishes) ? obj.wishes : [];
  const wishes = rawWishes
    .map((w) => sanitizeWish(w, nowIso))
    .filter((w): w is BookingWish => w !== null);

  const activeRuns: Record<string, RunRecord> = {};
  if (obj.activeRuns && typeof obj.activeRuns === 'object') {
    for (const [key, val] of Object.entries(obj.activeRuns as Record<string, unknown>)) {
      if (val && typeof val === 'object' && typeof (val as RunRecord).runId === 'string') {
        const run = val as RunRecord;
        // An interrupted service-worker fetch cannot be restored after restart.
        if (run.pendingActionKey === 'edge-listing-probe') {
          run.pendingActionKey = null;
          run.edgeProbe = { state: 'FAILED', detail: 'Listing check interrupted. Start again to retry.' };
          run.phase = 'WAITING_USER';
          run.statusMessage = run.edgeProbe.detail!;
        }
        // An interrupted handoff must not auto-retry blindly (at-most-one handoff).
        if (run.handoff && run.handoff.status === 'SENDING') {
          run.handoff.status = 'FAILED';
          run.handoff.emittedOnce = true;
          run.handoff.lastError = 'Handoff interrupted by worker restart; check the deck before retrying.';
        }
        activeRuns[key] = run;
      }
    }
  }

  const runHistory = Array.isArray(obj.runHistory)
    ? (obj.runHistory as RunRecord[]).filter((r) => r && typeof r.runId === 'string').slice(0, 50)
    : [];

  const usedWishIds = new Set([...Object.values(activeRuns), ...runHistory].map(run => run.wishId));
  // Remove unused legacy generated demo wishes. Preserve user-created wishes and the history of active runs.
  const legacyLabels = new Map([
    ['wish-amb-sim', 'AMB Simulator · 2 seats (G7+G8)'],
    ['wish-inox-gsm', 'INOX GSM Mall · 1 seat (H04)'],
  ]);
  const finalWishes = wishes.filter(wish => legacyLabels.get(wish.id) !== wish.label || usedWishIds.has(wish.id));

  const timings = Array.isArray(obj.timings)
    ? (obj.timings as TimingEvent[])
        .filter((t) => t && typeof t.stage === 'string' && Number.isFinite(t.durationMs))
        .slice(-MAX_TIMINGS)
    : [];

  const seenEventIds = Array.isArray(obj.seenEventIds)
    ? obj.seenEventIds.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(-MAX_SEEN_EVENT_IDS)
    : [];

  const lastSequenceByKey: Record<string, number> = {};
  if (obj.lastSequenceByKey && typeof obj.lastSequenceByKey === 'object') {
    const entries = Object.entries(obj.lastSequenceByKey as Record<string, unknown>)
      .filter(([, v]) => typeof v === 'number' && Number.isSafeInteger(v) && (v as number) >= 1)
      .slice(-MAX_SEQUENCE_KEYS);
    for (const [k, v] of entries) lastSequenceByKey[k] = v as number;
  }

  const rawSettings = (obj.settings ?? {}) as Partial<SettingsConfig>;
  const selectedWishId =
    typeof rawSettings.selectedWishId === 'string' &&
    finalWishes.some((w) => w.id === rawSettings.selectedWishId)
      ? rawSettings.selectedWishId
      : finalWishes[0]?.id ?? null;

  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    wishes: finalWishes,
    activeRuns,
    runHistory,
    timings,
    seenEventIds,
    lastSequenceByKey,
    settings: {
      schemaVersion: 1,
      deckOrigin:
        typeof rawSettings.deckOrigin === 'string' && rawSettings.deckOrigin.trim()
          ? rawSettings.deckOrigin.trim().replace(/\/$/, '')
          : 'http://127.0.0.1:5173',
      autoAdvanceSimulator: rawSettings.autoAdvanceSimulator !== false,
      autoAdvanceLive: rawSettings.autoAdvanceLive === true,
      useNativeBridge: rawSettings.useNativeBridge !== false,
      autoContinueContactLive: rawSettings.autoAdvanceLive === true && rawSettings.autoContinueContactLive === true,
      autoAcceptTermsLive: rawSettings.autoAdvanceLive === true && rawSettings.autoAcceptTermsLive === true,
      desktopNotifications: rawSettings.desktopNotifications !== false,
      selectedWishId,
      edgeBridgeOrigin: typeof rawSettings.edgeBridgeOrigin === 'string'
        ? normalizeEdgeBridgeOrigin(rawSettings.edgeBridgeOrigin) ?? 'http://127.0.0.1:4188'
        : 'http://127.0.0.1:4188',
      edgeBridgeToken: typeof rawSettings.edgeBridgeToken === 'string' ? rawSettings.edgeBridgeToken : '',
    },
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

export function summarizeTimings(events: TimingEvent[]): TimingSummaryRow[] {
  const groups = new Map<string, TimingEvent[]>();
  for (const ev of events) {
    const key = `${ev.stage}::${ev.bucket}`;
    const list = groups.get(key);
    if (list) list.push(ev);
    else groups.set(key, [ev]);
  }
  const rows: TimingSummaryRow[] = [];
  for (const list of groups.values()) {
    const durations = list.map((e) => e.durationMs).sort((a, b) => a - b);
    const okCount = list.filter((e) => e.ok).length;
    rows.push({
      stage: list[0].stage,
      bucket: list[0].bucket,
      count: list.length,
      okCount,
      errorCount: list.length - okCount,
      p50Ms: percentile(durations, 0.5),
      p95Ms: percentile(durations, 0.95),
      p99Ms: percentile(durations, 0.99),
      maxMs: durations[durations.length - 1] ?? 0,
    });
  }
  return rows;
}

export function sanitizeNote(note: string | undefined): string | undefined {
  if (!note) return undefined;
  // Strip emails, phone numbers, URL query tokens to guarantee sanitized exports.
  return note
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b\d{10,}\b/g, '[number]')
    .replace(/([?&](?:token|key|session|auth|sig|sid)=)[^&\s]+/gi, '$1[redacted]');
}

export function exportTimingsJson(events: TimingEvent[]): string {
  const sanitized = events.map((e) => ({
    runId: e.runId,
    stage: e.stage,
    bucket: e.bucket,
    durationMs: Number(e.durationMs.toFixed(3)),
    timestampMs: Math.round(e.timestampMs),
    ok: e.ok,
    ...(e.note ? { note: sanitizeNote(e.note) } : {}),
  }));
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      summary: summarizeTimings(events),
      events: sanitized,
    },
    null,
    2,
  );
}

export function exportTimingsCsv(events: TimingEvent[]): string {
  const header = 'runId,stage,bucket,durationMs,timestampMs,ok,note';
  const rows = events.map((e) => {
    const note = (sanitizeNote(e.note) ?? '').replace(/"/g, '""');
    return `${e.runId},${e.stage},${e.bucket},${e.durationMs.toFixed(3)},${Math.round(e.timestampMs)},${e.ok},"${note}"`;
  });
  return [header, ...rows].join('\n');
}
