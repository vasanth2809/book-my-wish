import type { AvailabilityEvent, HeliumAvailabilityEventV1, ShowCandidate } from '../shared/types';
import { MAX_EVENT_AGE_MS } from './availability';

export interface SyntheticEventOptions {
  eventId?: string;
  sequence?: number;
  observedAtMs?: number;
  maxAgeMs?: number;
  status?: AvailabilityEvent['status'];
  seatIds?: string[] | null;
  availableCount?: number | null;
  newlyAvailable?: number | null;
  freshness?: 'FRESH' | 'STALE' | 'UNKNOWN';
  source?: AvailabilityEvent['source'];
}

/** Deterministic synthetic event producer feeding the compact AvailabilityEvent boundary. */
export function createSyntheticAvailabilityEvent(
  show: ShowCandidate,
  options: SyntheticEventOptions = {},
): AvailabilityEvent {
  const now = options.observedAtMs ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? MAX_EVENT_AGE_MS;
  const status = options.status ?? 'verified';
  const seatIds = status === 'verified' ? (options.seatIds ?? null) : null;
  const availableCount =
    status === 'verified' ? (options.availableCount ?? seatIds?.length ?? null) : null;
  const newlyAvailable =
    status === 'verified' ? (options.newlyAvailable ?? seatIds?.length ?? null) : null;
  return {
    eventId: options.eventId ?? `syn-${show.id}-${options.sequence ?? 1}-${Math.round(now)}`,
    dedupKey: `simulator|${(show.city ?? '').toLowerCase()}|${(show.venueId || show.venue).toLowerCase()}|${show.id}`,
    sequence: options.sequence ?? 1,
    source: options.source ?? 'synthetic',
    sourceType: 'SYNTHETIC_SIMULATOR',
    observedAtMs: now,
    expiresAtMs: now + maxAgeMs,
    freshness: options.freshness ?? 'FRESH',
    showId: show.id,
    title: show.title,
    venue: show.venue,
    branch: show.branch || null,
    venueId: show.venueId || null,
    city: show.city || null,
    date: show.date || null,
    timeText: show.timeText,
    language: show.language || null,
    format: show.format || null,
    status,
    seatIds,
    availableCount,
    newlyAvailable,
    holdClaimed: false,
  };
}

/** Deterministic Helium AvailabilityEvent v1 envelope producer for contract tests. */
export function createSyntheticHeliumEventV1(
  show: ShowCandidate,
  presetId: string,
  options: {
    eventId?: string;
    sequence?: number;
    observedAtMs?: number;
    maxAgeMs?: number;
    time24h?: string;
    verificationState?: HeliumAvailabilityEventV1['availability']['verificationState'];
    showStatus?: HeliumAvailabilityEventV1['availability']['showStatus'];
    availableSeatIds?: string[] | null;
    newlyAvailableSeatIds?: string[] | null;
    currentAvailableCount?: number | null;
    countDelta?: number | null;
    freshness?: 'FRESH' | 'STALE' | 'UNKNOWN';
  } = {},
): HeliumAvailabilityEventV1 {
  const observedAtMs = options.observedAtMs ?? Date.now();
  const verificationState = options.verificationState ?? 'VERIFIED';
  const availableSeatIds = options.availableSeatIds === undefined ? ['G7', 'G8'] : options.availableSeatIds;
  const newlyAvailableSeatIds = options.newlyAvailableSeatIds === undefined ? availableSeatIds : options.newlyAvailableSeatIds;
  const currentAvailableCount = options.currentAvailableCount === undefined
    ? (availableSeatIds ? availableSeatIds.length : null)
    : options.currentAvailableCount;
  const countDelta = options.countDelta === undefined
    ? (newlyAvailableSeatIds ? newlyAvailableSeatIds.length : null)
    : options.countDelta;
  return {
    schemaVersion: 1,
    eventId: options.eventId ?? `helium-syn-${show.id}-${options.sequence ?? 1}`,
    dedupKey: `simulator|${(show.city ?? 'hyderabad').toLowerCase()}|${(show.venueId || show.venue).toLowerCase()}|${show.id}`,
    sequence: options.sequence ?? 1,
    priorEventId: null,
    eventType: verificationState === 'VERIFIED' ? 'SEATS_NEWLY_AVAILABLE' : 'SHOW_SELECTABLE',
    sourceType: 'SYNTHETIC_SIMULATOR',
    sourceTimestampIso: new Date(observedAtMs).toISOString(),
    observedAtIso: new Date(observedAtMs).toISOString(),
    freshness: options.freshness ?? 'FRESH',
    maxAgeMs: options.maxAgeMs ?? MAX_EVENT_AGE_MS,
    platform: 'simulator',
    city: show.city ?? 'Hyderabad',
    venue: {
      venueId: show.venueId ?? null,
      name: show.venue,
      branch: show.branch ?? null,
    },
    movie: {
      movieId: null,
      title: show.title,
    },
    screening: {
      screeningId: show.id,
      date: show.date ?? '2027-01-10',
      timeText: show.timeText,
      time24h: options.time24h ?? '19:00',
      language: show.language ?? null,
      format: show.format ?? null,
      screenLabel: show.screenLabel ?? null,
      layoutFingerprint: verificationState === 'VERIFIED' ? 'sim-layout-v1' : null,
    },
    availability: {
      verificationState,
      showStatus: options.showStatus ?? 'SELECTABLE',
      previousShowStatus: 'AWAITING_SALES',
      previousAvailableCount: 0,
      currentAvailableCount,
      countDelta,
      availableSeatIds,
      newlyAvailableSeatIds,
      releaseCause: 'RELEASED_BLOCK',
      contiguousBlockVerified: verificationState === 'VERIFIED' ? true : null,
      priceMinPaise: show.priceFromPaise ?? null,
      feesIncluded: false,
      unknownFields: [],
    },
    presetMatch: {
      presetId,
      matched: true,
      venuePriorityIndex: 0,
      ambiguousShowCount: 1,
      thresholdMet: verificationState === 'VERIFIED',
      requiresSeatMapCheck: verificationState !== 'VERIFIED',
      reason: 'Synthetic fixture match.',
    },
    officialRef: {
      listingUrl: null,
      showUrl: show.seatLayoutUrl ?? null,
      externalId: show.id,
    },
    holdClaimed: false,
  };
}
