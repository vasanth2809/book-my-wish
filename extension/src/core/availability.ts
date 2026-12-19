import { normalizeText, normalizeTimeToken } from '../shared/format';
import { MAX_SEEN_EVENT_IDS, MAX_SEQUENCE_KEYS } from '../shared/schema';
import type {
  AvailabilityEvent,
  BookingWish,
  HeliumAvailabilityEventV1,
  HeliumSourceType,
  ShowCandidate,
} from '../shared/types';

export const MAX_EVENT_AGE_MS = 5000;

const COMPACT_SOURCES = new Set<AvailabilityEvent['source']>(['dom', 'feed', 'synthetic']);
const HELIUM_SOURCE_MAP: Record<HeliumSourceType, AvailabilityEvent['source']> = {
  APPROVED_PUSH_FEED: 'feed',
  APPROVED_POLLING_API: 'feed',
  OFFICIAL_USER_ALERT: 'feed',
  PUBLIC_LISTING_HTTP_PREFLIGHT: 'dom',
  BROWSER_EXTENSION_DOM: 'dom',
  SYNTHETIC_SIMULATOR: 'synthetic',
};

export function listingEvent(show: ShowCandidate, now: number): AvailabilityEvent {
  return {
    source: 'dom',
    eventId: crypto.randomUUID(),
    observedAtMs: now,
    expiresAtMs: now + MAX_EVENT_AGE_MS,
    showId: show.id,
    title: show.title,
    venue: show.venue,
    branch: show.branch || null,
    venueId: show.venueId || null,
    date: show.date || null,
    city: show.city || null,
    timeText: show.timeText,
    language: show.language || null,
    format: show.format || null,
    status: 'selectable',
    seatIds: null,
    availableCount: null,
    newlyAvailable: null,
    freshness: 'FRESH',
    holdClaimed: false,
  };
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 512;
}

function optionalNonempty(value: unknown): value is string | null | undefined {
  return value === null || value === undefined || nonempty(value);
}

export function isHeliumEventV1(input: unknown): input is HeliumAvailabilityEventV1 {
  return (
    Boolean(input) &&
    typeof input === 'object' &&
    (input as Record<string, unknown>).schemaVersion === 1 &&
    'availability' in (input as Record<string, unknown>) &&
    'screening' in (input as Record<string, unknown>)
  );
}

export function dedupKeyForEvent(event: AvailabilityEvent): string {
  if (event.dedupKey && event.dedupKey.trim()) return event.dedupKey.trim().toLowerCase();
  const venueToken = normalizeText(event.venueId || `${event.venue} ${event.branch ?? ''}`);
  return [normalizeText(event.city ?? ''), venueToken, event.showId, normalizeText(event.date ?? '')].join('|');
}

export function sequenceKeyForEvent(event: AvailabilityEvent): string {
  return `${event.sourceType ?? event.source}::${dedupKeyForEvent(event)}`;
}

/**
 * Typed ingestion boundary accepting either the compact internal AvailabilityEvent
 * or Helium's full AvailabilityEvent v1 schema envelope.
 */
export function normalizeIncomingEvent(
  input: unknown,
): { ok: true; event: AvailabilityEvent } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Invalid event payload.' };
  }
  if (!isHeliumEventV1(input)) {
    const ev = input as AvailabilityEvent;
    if (ev.holdClaimed !== undefined && ev.holdClaimed !== false) {
      return { ok: false, error: 'Availability events cannot claim a seat hold.' };
    }
    return { ok: true, event: ev };
  }

  const raw = input;
  if (raw.holdClaimed !== false) {
    return { ok: false, error: 'AvailabilityEvent v1 must have holdClaimed=false.' };
  }
  if (!nonempty(raw.eventId) || !nonempty(raw.dedupKey)) {
    return { ok: false, error: 'Missing eventId or dedupKey.' };
  }
  if (typeof raw.sequence !== 'number' || !Number.isSafeInteger(raw.sequence) || raw.sequence < 1) {
    return { ok: false, error: 'Invalid event sequence number.' };
  }
  const source = HELIUM_SOURCE_MAP[raw.sourceType];
  if (!source) {
    return { ok: false, error: 'Unsupported sourceType.' };
  }
  if (raw.freshness === 'STALE') {
    return { ok: false, error: 'Stale availability event rejected.' };
  }
  const observedAtMs = Date.parse(raw.observedAtIso);
  if (!Number.isFinite(observedAtMs) || typeof raw.maxAgeMs !== 'number' || !Number.isFinite(raw.maxAgeMs) || raw.maxAgeMs < 0) {
    return { ok: false, error: 'Invalid observation timestamp or maxAgeMs.' };
  }
  if (!raw.venue || !nonempty(raw.venue.name) || !raw.movie || !nonempty(raw.movie.title) || !raw.screening) {
    return { ok: false, error: 'Missing venue, movie, or screening fields.' };
  }
  const showId = raw.screening.screeningId;
  if (!nonempty(showId) || !nonempty(raw.screening.timeText) || !nonempty(raw.screening.date)) {
    return { ok: false, error: 'Incomplete screening identity.' };
  }
  const av = raw.availability;
  if (!av || typeof av !== 'object') {
    return { ok: false, error: 'Missing availability block.' };
  }
  if (av.showStatus === 'SOLD_OUT' || av.showStatus === 'UNAVAILABLE' || av.showStatus === 'AWAITING_SALES' || av.showStatus === 'COMING_SOON') {
    return { ok: false, error: `Show is ${av.showStatus.toLowerCase()}.` };
  }
  if (
    av.verificationState === 'STALE' ||
    av.verificationState === 'CONFLICT' ||
    av.verificationState === 'ACCESS_DENIED' ||
    av.verificationState === 'RATE_LIMITED' ||
    av.verificationState === 'LAYOUT_CHANGED' ||
    av.verificationState === 'UNVERIFIED_LOADING'
  ) {
    return { ok: false, error: `Availability state is ${av.verificationState}.` };
  }
  const isVerified = av.verificationState === 'VERIFIED' && source !== 'dom';
  const isSelectableOnly = av.verificationState === 'PARTIAL_LISTING_ONLY' || (av.verificationState === 'VERIFIED' && source === 'dom');
  const status: AvailabilityEvent['status'] = isVerified
    ? 'verified'
    : isSelectableOnly
      ? 'selectable'
      : 'unknown';

  const newlyAvailable = isVerified
    ? av.newlyAvailableSeatIds !== null
      ? av.newlyAvailableSeatIds.length
      : av.countDelta !== null && av.countDelta >= 0
        ? av.countDelta
        : null
    : null;

  const expiresAtMs = observedAtMs + Math.min(raw.maxAgeMs, MAX_EVENT_AGE_MS);
  const event: AvailabilityEvent = {
    eventId: raw.eventId,
    dedupKey: raw.dedupKey,
    sequence: raw.sequence,
    priorEventId: raw.priorEventId ?? null,
    source,
    sourceType: raw.sourceType,
    observedAtMs,
    expiresAtMs,
    freshness: raw.freshness,
    showId,
    title: raw.movie.title,
    venue: raw.venue.name,
    branch: raw.venue.branch ?? null,
    venueId: raw.venue.venueId ?? null,
    city: raw.city ?? null,
    date: raw.screening.date,
    timeText: raw.screening.timeText,
    language: raw.screening.language ?? null,
    format: raw.screening.format ?? null,
    layoutFingerprint: raw.screening.layoutFingerprint ?? null,
    status,
    // Selectable listing events must never claim exact seat IDs or counts.
    seatIds: isVerified ? av.availableSeatIds : null,
    availableCount: isVerified ? av.currentAvailableCount : null,
    newlyAvailable,
    releaseCause: av.releaseCause,
    priceMinPaise: av.priceMinPaise,
    feesIncluded: av.feesIncluded,
    unknownFields: av.unknownFields,
    holdClaimed: false,
  };
  return { ok: true, event };
}

export function eventError(event: AvailabilityEvent, wish: BookingWish, now: number): string | null {
  if (
    !event ||
    !COMPACT_SOURCES.has(event.source) ||
    (event.source === 'synthetic' && wish.platform !== 'simulator') ||
    (event.holdClaimed !== undefined && event.holdClaimed !== false) ||
    event.freshness === 'STALE' ||
    ![event.eventId, event.showId, event.title, event.venue, event.timeText].every(nonempty) ||
    ![event.branch, event.venueId, event.city, event.date, event.language, event.format].every(optionalNonempty)
  ) {
    return 'Invalid event identity.';
  }
  if (
    !Number.isFinite(event.observedAtMs) ||
    !Number.isFinite(event.expiresAtMs) ||
    event.observedAtMs > now ||
    now - event.observedAtMs > MAX_EVENT_AGE_MS ||
    event.expiresAtMs <= now
  ) {
    return 'Expired or future event.';
  }
  if (event.sequence !== undefined && (!Number.isSafeInteger(event.sequence) || event.sequence < 1)) {
    return 'Invalid event sequence.';
  }
  const { availableCount, newlyAvailable, seatIds } = event;
  if (event.status === 'selectable') {
    if (availableCount !== null || newlyAvailable !== null || seatIds !== null) {
      return 'Unverified inventory.';
    }
    return wish.minNewSeats ? 'Waiting for verified new seats.' : null;
  }
  if (event.status !== 'verified' || event.source === 'dom') return 'Availability unverified.';
  if (
    seatIds !== null &&
    (!Array.isArray(seatIds) ||
      !seatIds.every(nonempty) ||
      new Set(seatIds.map(normalizeText)).size !== seatIds.length)
  ) {
    return 'Invalid seat IDs.';
  }
  if (newlyAvailable !== null && !count(newlyAvailable)) return 'Invalid seat delta.';
  if (
    availableCount !== null &&
    (!count(availableCount) ||
      availableCount < (newlyAvailable ?? 0) ||
      availableCount < (seatIds?.length ?? 0))
  ) {
    return 'Inconsistent inventory.';
  }
  const known = availableCount ?? Math.max(seatIds?.length ?? 0, newlyAvailable ?? 0);
  if (known < wish.quantity || (newlyAvailable ?? 0) < (wish.minNewSeats ?? 0)) {
    return 'Insufficient inventory.';
  }
  return null;
}

/**
 * Check duplicate eventId and monotonic (source, dedupKey, sequence).
 * Returns an error string when rejected, or null when accepted (mutating the bounded state).
 */
export function checkAndRecordEventDedup(
  event: AvailabilityEvent,
  seenEventIds: string[],
  lastSequenceByKey: Record<string, number>,
): string | null {
  if (seenEventIds.includes(event.eventId)) {
    return 'Duplicate event ID ignored.';
  }
  if (event.sequence !== undefined) {
    const seqKey = sequenceKeyForEvent(event);
    const prev = lastSequenceByKey[seqKey];
    if (prev !== undefined && event.sequence <= prev) {
      return `Out-of-order event sequence (${event.sequence} <= ${prev}).`;
    }
    lastSequenceByKey[seqKey] = event.sequence;
    const keys = Object.keys(lastSequenceByKey);
    if (keys.length > MAX_SEQUENCE_KEYS) {
      for (const oldKey of keys.slice(0, keys.length - MAX_SEQUENCE_KEYS)) {
        delete lastSequenceByKey[oldKey];
      }
    }
  }
  seenEventIds.push(event.eventId);
  if (seenEventIds.length > MAX_SEEN_EVENT_IDS) {
    seenEventIds.splice(0, seenEventIds.length - MAX_SEEN_EVENT_IDS);
  }
  return null;
}

export function sameScreening(event: AvailabilityEvent, show: ShowCandidate): boolean {
  if (event.venueId && show.venueId && normalizeText(event.venueId) !== normalizeText(show.venueId)) {
    return false;
  }
  return (
    event.showId === show.id &&
    event.date === (show.date || null) &&
    normalizeTimeToken(event.timeText) === normalizeTimeToken(show.timeText) &&
    normalizeText(event.title) === normalizeText(show.title) &&
    normalizeText(event.venue) === normalizeText(show.venue) &&
    normalizeText(event.branch) === normalizeText(show.branch) &&
    normalizeText(event.city) === normalizeText(show.city) &&
    normalizeText(event.language) === normalizeText(show.language) &&
    normalizeText(event.format) === normalizeText(show.format)
  );
}
