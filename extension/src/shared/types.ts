export type PlatformId = 'bookmyshow' | 'simulator' | 'district' | 'ipl';

export type BookingMode = 'SIMULATOR' | 'LIVE_ASSIST';

export type PageKind =
  | 'UNKNOWN'
  | 'LISTING'
  | 'SHOWTIMES'
  | 'WAITING_ROOM'
  | 'LOGIN'
  | 'QUANTITY'
  | 'SEAT_MAP'
  | 'TERMS'
  | 'CONFIRMING'
  | 'FOOD'
  | 'CONTACT'
  | 'CHECKOUT'
  | 'ACCESS_DENIED'
  | 'RATE_LIMITED';

export type RunPhase =
  | 'ARMED'
  | 'IDLE'
  | 'RUNNING'
  | 'PAUSED'
  | 'WAITING_USER'
  | 'HUMAN_CONTROL'
  | 'RECONCILING'
  | 'COMPLETED'
  | 'STOPPED'
  | 'ERROR';

export type RunOutcome = 'CONFIRMED' | 'UNSUCCESSFUL' | 'STILL_CHECKING' | null;

export interface VenueOption {
  id: string;
  name: string;
  branch?: string;
  city: string;
  defaultUrl?: string;
}

export interface BookingWish {
  id: string;
  schemaVersion: 1;
  label: string;
  platform: PlatformId;
  movieAliases?: string[];
  screeningPath?: string;
  movieTitle: string; // "" means any compatible movie
  city: string;
  listingUrl: string;
  venue: string;
  branch: string;
  venueId?: string; // optional verified platform identifier (e.g. "AMBH", "IGMH")
  altVenues: string[]; // ordered alternative venues after the primary theatre
  altVenueIds?: string[]; // same order as altVenues
  altListingUrls?: string[]; // same order as altVenues
  minNewSeats?: number;
  waitForEvent?: boolean;
  date: string; // YYYY-MM-DD or ""
  showtime: string; // HH:MM (24h) or "3:40 PM"
  timeFrom?: string; // inclusive local time window start
  timeTo?: string; // inclusive local time window end
  language: string;
  format: string; // "2D", "3D", "IMAX", "4DX", etc.
  quantity: number;
  budgetPaise: number; // integer paise (total max for all tickets)
  preferredCategories: string[]; // priority order
  preferredRows: string[]; // priority order
  preferredSeatIds: string[]; // e.g. ["G7", "G8"] or ["H04"]
  allowFallbackRows: boolean;
  allowFallbackCategories: boolean;
  reminderAtIso: string | null; // optional sale reminder
  createdAt: string;
  updatedAt: string;
}

export interface ShowCandidate {
  movieId?: string;
  id: string;
  title: string;
  venue: string;
  branch?: string;
  venueId?: string;
  city?: string;
  date?: string; // YYYY-MM-DD
  timeText: string; // e.g. "3:40 PM"
  screenLabel?: string; // helps disambiguate duplicate showtimes
  statusLabel?: string; // e.g. "Fast Filling", "Almost Full", "Sold Out"
  seatLayoutUrl?: string;
  language?: string;
  format?: string;
  priceFromPaise?: number | null;
  available: boolean;
  soldOut?: boolean;
  selectorKey: string; // DOM attribute value for deterministic lookup
}

export interface AvailabilityEvent {
  eventId: string;
  source: 'dom' | 'feed' | 'synthetic';
  observedAtMs: number;
  expiresAtMs: number;
  showId: string;
  title: string;
  venue: string;
  branch: string | null;
  venueId?: string | null;
  city: string | null;
  date: string | null;
  timeText: string;
  language: string | null;
  format: string | null;
  status: 'selectable' | 'verified' | 'unavailable' | 'unknown';
  seatIds: string[] | null;
  availableCount: number | null;
  newlyAvailable: number | null;
  /** Optional ordering & provenance fields for cross-source deduplication (Helium v1). */
  dedupKey?: string;
  sequence?: number;
  priorEventId?: string | null;
  sourceType?: HeliumSourceType;
  freshness?: 'FRESH' | 'STALE' | 'UNKNOWN';
  layoutFingerprint?: string | null;
  releaseCause?: 'CANCELLED_ORDER' | 'EXPIRED_HOLD' | 'RELEASED_BLOCK' | 'NEW_SHOW_OPENED' | 'UNKNOWN';
  priceMinPaise?: number | null;
  feesIncluded?: boolean;
  unknownFields?: string[];
  holdClaimed?: false;
}

export type HeliumSourceType =
  | 'APPROVED_PUSH_FEED'
  | 'APPROVED_POLLING_API'
  | 'BROWSER_EXTENSION_DOM'
  | 'PUBLIC_LISTING_HTTP_PREFLIGHT'
  | 'OFFICIAL_USER_ALERT'
  | 'SYNTHETIC_SIMULATOR';

/** Full v1 envelope emitted by Helium's AvailabilityDetector contract. */
export interface HeliumAvailabilityEventV1 {
  schemaVersion: 1;
  eventId: string;
  dedupKey: string;
  sequence: number;
  priorEventId?: string | null;
  eventType:
    | 'NEW_SHOW'
    | 'SHOW_SELECTABLE'
    | 'COUNT_CHANGED'
    | 'SEATS_NEWLY_AVAILABLE'
    | 'SNAPSHOT_INVALIDATED'
    | 'CONFLICT_DETECTED'
    | 'SOURCE_STATUS';
  sourceType: HeliumSourceType;
  sourceTimestampIso: string | null;
  observedAtIso: string;
  freshness: 'FRESH' | 'STALE' | 'UNKNOWN';
  maxAgeMs: number;
  platform: 'bookmyshow' | 'district' | 'ipl' | 'venue_direct' | 'simulator';
  city: string;
  venue: {
    venueId: string | null;
    name: string;
    branch: string | null;
  };
  movie: {
    movieId: string | null;
    title: string;
  };
  screening: {
    screeningId: string | null;
    date: string;
    timeText: string;
    time24h: string;
    language: string | null;
    format: string | null;
    screenLabel: string | null;
    layoutFingerprint: string | null;
  };
  availability: {
    verificationState:
      | 'VERIFIED'
      | 'PARTIAL_LISTING_ONLY'
      | 'UNVERIFIED_LOADING'
      | 'LAYOUT_CHANGED'
      | 'STALE'
      | 'CONFLICT'
      | 'ACCESS_DENIED'
      | 'RATE_LIMITED'
      | 'UNKNOWN';
    showStatus:
      | 'SELECTABLE'
      | 'FAST_FILLING'
      | 'ALMOST_FULL'
      | 'SOLD_OUT'
      | 'AWAITING_SALES'
      | 'COMING_SOON'
      | 'UNAVAILABLE'
      | 'UNKNOWN';
    previousShowStatus: string | null;
    previousAvailableCount: number | null;
    currentAvailableCount: number | null;
    countDelta: number | null;
    availableSeatIds: string[] | null;
    newlyAvailableSeatIds: string[] | null;
    releaseCause: 'CANCELLED_ORDER' | 'EXPIRED_HOLD' | 'RELEASED_BLOCK' | 'NEW_SHOW_OPENED' | 'UNKNOWN';
    contiguousBlockVerified: boolean | null;
    priceMinPaise: number | null;
    feesIncluded: boolean;
    unknownFields: string[];
    retryAfterSeconds?: number | null;
    httpStatus?: number | null;
  };
  presetMatch: {
    presetId: string;
    matched: boolean;
    venuePriorityIndex: number | null;
    ambiguousShowCount: number;
    thresholdMet: boolean;
    requiresSeatMapCheck: boolean;
    reason: string;
  };
  officialRef: {
    listingUrl: string | null;
    showUrl: string | null;
    externalId: string | null;
  };
  holdClaimed: false;
}

export type IncomingAvailabilityEvent = AvailabilityEvent | HeliumAvailabilityEventV1;

export interface AvailabilityMessage {
  type: 'AVAILABILITY_EVENT';
  tabId: number;
  runId: string;
  wishId: string;
  event: IncomingAvailabilityEvent;
}

export interface NormalizedSeat {
  id: string; // e.g. "G7" or "H04"
  row: string; // e.g. "G"
  ordinal: number; // numeric seat number within row
  category: string; // e.g. "Recliner", "Executive", "Club"
  pricePaise: number;
  available: boolean;
  selected?: boolean;
  section?: string; // section/block identifier
  aisleAfter?: boolean; // true if an aisle gap immediately follows this seat
  centerDistance?: number; // optional precomputed distance from center
  selectorKey?: string;
}

export interface SeatGroupResult {
  seats: NormalizedSeat[];
  seatIds: string[];
  subtotalPaise: number;
  category: string;
  row: string;
  score: number;
  reason: string;
}

export interface SeatRankingResult {
  ok: boolean;
  selected: SeatGroupResult | null;
  alternatives: SeatGroupResult[];
  rejectionReason: string | null;
  consideredSeats: number;
  elapsedMs: number;
}

export interface CheckoutSummary {
  movieId?: string;
  venueId?: string;
  date?: string;
  showTitle: string;
  venue: string;
  timeText: string;
  seatIds: string[];
  quantity: number;
  subtotalPaise: number | null;
  feesPaise: number | null;
  totalPaise: number | null;
  feesIncluded: boolean;
  expiresAtIso: string | null; // null => display "Deadline unavailable"
  orderSummaryUrl: string | null;
}

export interface PageStateSnapshot {
  platform: PlatformId;
  mode: BookingMode;
  kind: PageKind;
  origin: string;
  url: string;
  title: string;
  city?: string;
  venue?: string;
  showTitle?: string;
  showtime?: string;
  date?: string;
  language?: string;
  format?: string;
  httpStatus?: number | null;
  retryAfterSeconds?: number | null;
  message?: string;
  shows: ShowCandidate[];
  matchedShowId?: string | null;
  duplicateShowIds?: string[];
  contactReady?: boolean;
  quantityReady?: boolean;
  pickerStep?: string;
  proceedReady?: boolean;
  quantitySelected?: number | null;
  seats: NormalizedSeat[];
  selectedSeatIds: string[];
  hasAccessibleSeatPicker?: boolean;
  hasTermsModal?: boolean;
  hasFoodSkip?: boolean;
  isLoading?: boolean;
  layoutFingerprint?: string | null;
  checkout?: CheckoutSummary | null;
  errorCode?: string | null;
  detectedAtMs: number;
  screeningId?: string;
  hold?: 'confirmed' | 'conflict' | 'uncertain';
  actionId?: string;
  ranking?: Pick<SeatGroupResult, 'seatIds' | 'subtotalPaise' | 'reason'> | null;
  rejection?: string | null;
}

export type TimingStage =
  | 'armed' | 'event_received' | 'event_validated' | 'event_to_match' | 'event_to_checkout'
  | 'group_ready' | 'action_start' | 'human_wait' | 'worker_start' | 'panel_render'
  | 'navigation' | 'response_wait' | 'tls' | 'bridge_overhead' | 'edge_ttfb' | 'edge_tls'
  | 'edge_http_probe'
  | 'edge_bridge_wait'
  | 'page_detect'
  | 'preset_match'
  | 'show_nav'
  | 'quantity_ready'
  | 'seat_map_ready'
  | 'seat_score'
  | 'seat_select'
  | 'terms_prompt'
  | 'confirmation'
  | 'food_skip'
  | 'contact_details' | 'contact_continue' | 'payment_ready' | 'seat_proceed'
  | 'checkout_ready'
  | 'handoff_emit'
  | 'msg_roundtrip';

export type TimingBucket = 'extension' | 'external' | 'human';

export interface TimingEvent {
  runId: string;
  stage: TimingStage;
  bucket: TimingBucket;
  durationMs: number;
  timestampMs: number;
  ok: boolean;
  note?: string;
}

export interface HandoffState {
  status: 'IDLE' | 'SENDING' | 'SENT' | 'DISCONNECTED' | 'FAILED';
  deckUrl: string;
  runPath: string | null;
  sentAtIso: string | null;
  emittedOnce: boolean;
  lastError: string | null;
}

export interface RunRecord {
  schemaVersion: 1;
  runId: string;
  version: number;
  tabId: number | null;
  wishId: string;
  platform: PlatformId;
  mode: BookingMode;
  phase: RunPhase;
  pageKind: PageKind;
  outcome: RunOutcome;
  matchedShow: ShowCandidate | null;
  candidateShows: ShowCandidate[];
  suggestedSeats: string[];
  selectedSeats: string[];
  seatReason: string | null;
  subtotalPaise: number | null;
  feesPaise: number | null;
  totalPaise: number | null;
  feesIncluded: boolean;
  expiresAtIso: string | null;
  pageUrl: string;
  statusMessage: string;
  lastError: string | null;
  startedAtIso: string;
  updatedAtIso: string;
  handoff: HandoffState;
  rejectedSeatIds: string[];
  pendingActionKey: string | null;
  preset?: BookingWish;
  listingUrl?: string;
  startRequestedAtMs?: number;
  armedAtMs?: number;
  eventAtMs?: number;
  event?: AvailabilityEvent;
  actions?: string[];
  hold?: 'pending' | 'confirmed' | 'conflict' | 'uncertain';
  approvalSinceMs?: number;
  cooldownUntilMs?: number;
  confirmedShowId?: string;
  handoffReady?: boolean;
  awaitingTerms?: boolean;
  liveRoute?: string;
  liveConsent?: { terms: boolean; contact: boolean };
  liveGroup?: { seatIds: string[]; subtotalPaise: number };
  edgeProbe?: {
    state: 'CHECKING' | 'MATCHED' | 'DOM_ONLY' | 'FAILED';
    httpMs?: number;
    ttfbMs?: number;
    tlsMs?: number;
    bridgeWaitMs?: number;
    httpStatus?: number;
    detail?: string;
  };
}

export interface SettingsConfig {
  schemaVersion: 1;
  deckOrigin: string;
  autoAdvanceSimulator: boolean;
  autoAdvanceLive: boolean;
  autoAcceptTermsLive: boolean;
  autoContinueContactLive: boolean;
  useNativeBridge: boolean;
  desktopNotifications: boolean;
  selectedWishId: string | null;
  edgeBridgeOrigin: string;
  edgeBridgeToken: string;
}

export interface ExtensionStoreData {
  schemaVersion: 1;
  wishes: BookingWish[];
  activeRuns: Record<string, RunRecord>; // keyed by tabId string
  runHistory: RunRecord[];
  timings: TimingEvent[];
  settings: SettingsConfig;
  seenEventIds?: string[]; // bounded dedup ring persisted in ACTIVE_KEY
  lastSequenceByKey?: Record<string, number>; // monotonic (source::dedupKey -> seq)
}

// Messages between Content Script <-> Service Worker <-> Side Panel
export type RuntimeMessage =
  | AvailabilityMessage
  | { type: 'CONTENT_PAGE_STATE'; runId: string; version: number; state: PageStateSnapshot; events: TimingEvent[]; event?: AvailabilityEvent; request?: 'SELECT_SHOW' | 'SKIP_FOOD' | 'ACCEPT_SUGGESTION' }
  | { type: 'CONTENT_GET_RUN' }
  | { type: 'CONTENT_READ_LISTING' }
  | { type: 'CONTENT_HEARTBEAT'; url: string; ts: number }
  | { type: 'CONTENT_PING'; probe?: number }
  | { type: 'CONTENT_ACTION_RESULT'; runId: string; action: string; ok: boolean; events: TimingEvent[] }
  | { type: 'PANEL_BRIDGE_STATUS' }
  | { type: 'PANEL_GET_STATE'; tabId?: number; includeTimings?: boolean }
  | { type: 'PANEL_READ_LISTING'; tabId: number }
  | { type: 'PANEL_SAVE_WISH'; wish: BookingWish }
  | { type: 'PANEL_DELETE_WISH'; wishId: string }
  | { type: 'PANEL_DUPLICATE_WISH'; wishId: string }
  | { type: 'PANEL_SELECT_WISH'; wishId: string }
  | { type: 'PANEL_RUN_CONTROL'; tabId: number; command: 'START' | 'ARM' | 'PAUSE' | 'RESUME' | 'STOP' | 'TAKE_OVER' | 'SKIP_FOOD' | 'SELECT_SHOW' | 'RE_RANK' | 'ACCEPT_SUGGESTION'; payload?: { showId?: string; wishId?: string; reviewTerms?: boolean; continueContact?: boolean } }
  | { type: 'PANEL_RECORD_OUTCOME'; tabId: number; outcome: Exclude<RunOutcome, null> }
  | { type: 'PANEL_SEND_HANDOFF'; tabId: number }
  | { type: 'PANEL_UPDATE_SETTINGS'; settings: Partial<SettingsConfig> }
  | { type: 'PANEL_CLEAR_TIMINGS' }
  | { type: 'PANEL_EXPORT_TIMINGS'; format: 'json' | 'csv' }
  | { type: 'PANEL_RECORD_TIMING'; event: TimingEvent }
  | { type: 'SW_COMMAND'; run?: RunRecord; command: 'ACCEPT_SUGGESTION' | 'EXECUTE_STEP' | 'SKIP_FOOD' | 'SELECT_SHOW' | 'HIGHLIGHT_STATE' | 'REFRESH_STATE' | 'STOP'; wish?: BookingWish; showId?: string; seatIds?: string[]; runId?: string; runPhase?: RunPhase; statusMessage?: string };

export interface TimingSummaryRow {
  stage: TimingStage;
  bucket: TimingBucket;
  count: number;
  okCount: number;
  errorCount: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}
