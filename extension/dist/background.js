// src/shared/schema.ts
var STORE_SCHEMA_VERSION = 1;
var STORAGE_KEY = "bmw_extension_store_v1";
var ACTIVE_KEY = STORAGE_KEY + "_active";
var TIMINGS_KEY = STORAGE_KEY + "_timings";
var MAX_SEEN_EVENT_IDS = 500;
var MAX_SEQUENCE_KEYS = 250;
var MAX_TIMINGS = 4e3;
var VALID_PLATFORMS = /* @__PURE__ */ new Set(["bookmyshow", "simulator", "district", "ipl"]);
function createDefaultSettings(selectedWishId = null) {
  return {
    schemaVersion: 1,
    deckOrigin: "http://127.0.0.1:5173",
    autoAdvanceSimulator: true,
    autoAdvanceLive: false,
    autoAcceptTermsLive: false,
    autoContinueContactLive: false,
    useNativeBridge: true,
    desktopNotifications: true,
    selectedWishId,
    edgeBridgeOrigin: "http://127.0.0.1:4188",
    edgeBridgeToken: ""
  };
}
function normalizeEdgeBridgeOrigin(value) {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol === "http:" && parsed.hostname === "127.0.0.1" && parsed.port && parsed.pathname === "/" && !parsed.search && !parsed.hash && !parsed.username && !parsed.password) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}
function createEmptyStore() {
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    wishes: [],
    activeRuns: {},
    runHistory: [],
    timings: [],
    settings: createDefaultSettings(),
    seenEventIds: [],
    lastSequenceByKey: {}
  };
}
function asStringArray(value, fallback = []) {
  if (!Array.isArray(value)) return [...fallback];
  return value.map((item) => String(item).trim()).filter(Boolean);
}
function asInt(value, fallback, min, max) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}
function sanitizeWish(input, fallbackNowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  if (!input || typeof input !== "object") return null;
  const raw = input;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `wish-${crypto.randomUUID()}`;
  const platformRaw = String(raw.platform ?? "bookmyshow");
  const platform = VALID_PLATFORMS.has(platformRaw) ? platformRaw : "bookmyshow";
  const venue = String(raw.venue ?? "").trim();
  const branch = String(raw.branch ?? "").trim();
  const city = String(raw.city ?? "").trim();
  const movieTitle = String(raw.movieTitle ?? "").trim();
  const label = String(raw.label ?? "").trim() || `${movieTitle || "Any movie"}${venue ? ` \xB7 ${venue}${branch ? ` ${branch}` : ""}` : ""}`;
  return {
    id,
    schemaVersion: 1,
    label,
    platform,
    movieTitle,
    movieAliases: asStringArray(raw.movieAliases),
    screeningPath: typeof raw.screeningPath === "string" ? raw.screeningPath : "",
    city,
    listingUrl: String(raw.listingUrl ?? "").trim(),
    venue,
    branch,
    venueId: String(raw.venueId ?? "").trim(),
    altVenues: asStringArray(raw.altVenues),
    altVenueIds: Array.isArray(raw.altVenueIds) ? raw.altVenueIds.map((id2) => String(id2).trim()) : [],
    altListingUrls: Array.isArray(raw.altListingUrls) ? raw.altListingUrls.map((url) => String(url).trim()) : [],
    minNewSeats: asInt(raw.minNewSeats, 0, 0, 1e5),
    waitForEvent: raw.waitForEvent === true,
    date: String(raw.date ?? "").trim(),
    showtime: String(raw.showtime ?? "").trim(),
    timeFrom: String(raw.timeFrom ?? "").trim(),
    timeTo: String(raw.timeTo ?? "").trim(),
    language: String(raw.language ?? "").trim(),
    format: String(raw.format ?? "").trim(),
    quantity: asInt(raw.quantity, 1, 1, 10),
    budgetPaise: asInt(raw.budgetPaise, 0, 0, 5e7),
    preferredCategories: asStringArray(raw.preferredCategories),
    preferredRows: asStringArray(raw.preferredRows).map((r) => r.toUpperCase()),
    preferredSeatIds: asStringArray(raw.preferredSeatIds).map((s) => s.toUpperCase()),
    allowFallbackRows: raw.allowFallbackRows !== false,
    allowFallbackCategories: raw.allowFallbackCategories !== false,
    reminderAtIso: typeof raw.reminderAtIso === "string" && raw.reminderAtIso.trim() ? raw.reminderAtIso.trim() : null,
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : fallbackNowIso,
    updatedAt: fallbackNowIso
  };
}
function validateStoreData(raw) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (!raw || typeof raw !== "object") {
    return createEmptyStore();
  }
  const obj = raw;
  const rawWishes = Array.isArray(obj.wishes) ? obj.wishes : [];
  const wishes = rawWishes.map((w) => sanitizeWish(w, nowIso)).filter((w) => w !== null);
  const activeRuns = {};
  if (obj.activeRuns && typeof obj.activeRuns === "object") {
    for (const [key, val] of Object.entries(obj.activeRuns)) {
      if (val && typeof val === "object" && typeof val.runId === "string") {
        const run = val;
        if (run.pendingActionKey === "edge-listing-probe") {
          run.pendingActionKey = null;
          run.edgeProbe = { state: "FAILED", detail: "Listing check interrupted. Start again to retry." };
          run.phase = "WAITING_USER";
          run.statusMessage = run.edgeProbe.detail;
        }
        if (run.handoff && run.handoff.status === "SENDING") {
          run.handoff.status = "FAILED";
          run.handoff.emittedOnce = true;
          run.handoff.lastError = "Handoff interrupted by worker restart; check the deck before retrying.";
        }
        activeRuns[key] = run;
      }
    }
  }
  const runHistory = Array.isArray(obj.runHistory) ? obj.runHistory.filter((r) => r && typeof r.runId === "string").slice(0, 50) : [];
  const usedWishIds = new Set([...Object.values(activeRuns), ...runHistory].map((run) => run.wishId));
  const legacyLabels = /* @__PURE__ */ new Map([
    ["wish-amb-sim", "AMB Simulator \xB7 2 seats (G7+G8)"],
    ["wish-inox-gsm", "INOX GSM Mall \xB7 1 seat (H04)"]
  ]);
  const finalWishes = wishes.filter((wish) => legacyLabels.get(wish.id) !== wish.label || usedWishIds.has(wish.id));
  const timings = Array.isArray(obj.timings) ? obj.timings.filter((t) => t && typeof t.stage === "string" && Number.isFinite(t.durationMs)).slice(-MAX_TIMINGS) : [];
  const seenEventIds = Array.isArray(obj.seenEventIds) ? obj.seenEventIds.filter((id) => typeof id === "string" && id.length > 0).slice(-MAX_SEEN_EVENT_IDS) : [];
  const lastSequenceByKey = {};
  if (obj.lastSequenceByKey && typeof obj.lastSequenceByKey === "object") {
    const entries = Object.entries(obj.lastSequenceByKey).filter(([, v]) => typeof v === "number" && Number.isSafeInteger(v) && v >= 1).slice(-MAX_SEQUENCE_KEYS);
    for (const [k, v] of entries) lastSequenceByKey[k] = v;
  }
  const rawSettings = obj.settings ?? {};
  const selectedWishId = typeof rawSettings.selectedWishId === "string" && finalWishes.some((w) => w.id === rawSettings.selectedWishId) ? rawSettings.selectedWishId : finalWishes[0]?.id ?? null;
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
      deckOrigin: typeof rawSettings.deckOrigin === "string" && rawSettings.deckOrigin.trim() ? rawSettings.deckOrigin.trim().replace(/\/$/, "") : "http://127.0.0.1:5173",
      autoAdvanceSimulator: rawSettings.autoAdvanceSimulator !== false,
      autoAdvanceLive: rawSettings.autoAdvanceLive === true,
      useNativeBridge: rawSettings.useNativeBridge !== false,
      autoContinueContactLive: rawSettings.autoAdvanceLive === true && rawSettings.autoContinueContactLive === true,
      autoAcceptTermsLive: rawSettings.autoAdvanceLive === true && rawSettings.autoAcceptTermsLive === true,
      desktopNotifications: rawSettings.desktopNotifications !== false,
      selectedWishId,
      edgeBridgeOrigin: typeof rawSettings.edgeBridgeOrigin === "string" ? normalizeEdgeBridgeOrigin(rawSettings.edgeBridgeOrigin) ?? "http://127.0.0.1:4188" : "http://127.0.0.1:4188",
      edgeBridgeToken: typeof rawSettings.edgeBridgeToken === "string" ? rawSettings.edgeBridgeToken : ""
    }
  };
}
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}
function summarizeTimings(events) {
  const groups = /* @__PURE__ */ new Map();
  for (const ev of events) {
    const key = `${ev.stage}::${ev.bucket}`;
    const list = groups.get(key);
    if (list) list.push(ev);
    else groups.set(key, [ev]);
  }
  const rows = [];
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
      maxMs: durations[durations.length - 1] ?? 0
    });
  }
  return rows;
}
function sanitizeNote(note) {
  if (!note) return void 0;
  return note.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]").replace(/\b\d{10,}\b/g, "[number]").replace(/([?&](?:token|key|session|auth|sig|sid)=)[^&\s]+/gi, "$1[redacted]");
}
function exportTimingsJson(events) {
  const sanitized = events.map((e) => ({
    runId: e.runId,
    stage: e.stage,
    bucket: e.bucket,
    durationMs: Number(e.durationMs.toFixed(3)),
    timestampMs: Math.round(e.timestampMs),
    ok: e.ok,
    ...e.note ? { note: sanitizeNote(e.note) } : {}
  }));
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      summary: summarizeTimings(events),
      events: sanitized
    },
    null,
    2
  );
}
function exportTimingsCsv(events) {
  const header = "runId,stage,bucket,durationMs,timestampMs,ok,note";
  const rows = events.map((e) => {
    const note = (sanitizeNote(e.note) ?? "").replace(/"/g, '""');
    return `${e.runId},${e.stage},${e.bucket},${e.durationMs.toFixed(3)},${Math.round(e.timestampMs)},${e.ok},"${note}"`;
  });
  return [header, ...rows].join("\n");
}

// src/shared/format.ts
function normalizeText(value) {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}
function normalizeTimeToken(value) {
  const raw = (value ?? "").trim().toUpperCase().replace(/\./g, "");
  if (!raw) return "";
  const m12 = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (m12) {
    let h = Number(m12[1]);
    const min = m12[2];
    if (h < 1 || h > 12 || Number(min) > 59) return "invalid";
    const ampm = m12[3];
    if (ampm === "PM" && h < 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${min}`;
  }
  const m24 = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    if (Number(m24[1]) > 23 || Number(m24[2]) > 59) return "invalid";
    return `${String(Number(m24[1])).padStart(2, "0")}:${m24[2]}`;
  }
  return raw;
}

// src/core/availability.ts
var MAX_EVENT_AGE_MS = 5e3;
var COMPACT_SOURCES = /* @__PURE__ */ new Set(["dom", "feed", "synthetic"]);
var HELIUM_SOURCE_MAP = {
  APPROVED_PUSH_FEED: "feed",
  APPROVED_POLLING_API: "feed",
  OFFICIAL_USER_ALERT: "feed",
  PUBLIC_LISTING_HTTP_PREFLIGHT: "dom",
  BROWSER_EXTENSION_DOM: "dom",
  SYNTHETIC_SIMULATOR: "synthetic"
};
function listingEvent(show, now) {
  return {
    source: "dom",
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
    status: "selectable",
    seatIds: null,
    availableCount: null,
    newlyAvailable: null,
    freshness: "FRESH",
    holdClaimed: false
  };
}
function count(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function nonempty(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 512;
}
function optionalNonempty(value) {
  return value === null || value === void 0 || nonempty(value);
}
function isHeliumEventV1(input) {
  return Boolean(input) && typeof input === "object" && input.schemaVersion === 1 && "availability" in input && "screening" in input;
}
function dedupKeyForEvent(event) {
  if (event.dedupKey && event.dedupKey.trim()) return event.dedupKey.trim().toLowerCase();
  const venueToken = normalizeText(event.venueId || `${event.venue} ${event.branch ?? ""}`);
  return [normalizeText(event.city ?? ""), venueToken, event.showId, normalizeText(event.date ?? "")].join("|");
}
function sequenceKeyForEvent(event) {
  return `${event.sourceType ?? event.source}::${dedupKeyForEvent(event)}`;
}
function normalizeIncomingEvent(input) {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Invalid event payload." };
  }
  if (!isHeliumEventV1(input)) {
    const ev = input;
    if (ev.holdClaimed !== void 0 && ev.holdClaimed !== false) {
      return { ok: false, error: "Availability events cannot claim a seat hold." };
    }
    return { ok: true, event: ev };
  }
  const raw = input;
  if (raw.holdClaimed !== false) {
    return { ok: false, error: "AvailabilityEvent v1 must have holdClaimed=false." };
  }
  if (!nonempty(raw.eventId) || !nonempty(raw.dedupKey)) {
    return { ok: false, error: "Missing eventId or dedupKey." };
  }
  if (typeof raw.sequence !== "number" || !Number.isSafeInteger(raw.sequence) || raw.sequence < 1) {
    return { ok: false, error: "Invalid event sequence number." };
  }
  const source = HELIUM_SOURCE_MAP[raw.sourceType];
  if (!source) {
    return { ok: false, error: "Unsupported sourceType." };
  }
  if (raw.freshness === "STALE") {
    return { ok: false, error: "Stale availability event rejected." };
  }
  const observedAtMs = Date.parse(raw.observedAtIso);
  if (!Number.isFinite(observedAtMs) || typeof raw.maxAgeMs !== "number" || !Number.isFinite(raw.maxAgeMs) || raw.maxAgeMs < 0) {
    return { ok: false, error: "Invalid observation timestamp or maxAgeMs." };
  }
  if (!raw.venue || !nonempty(raw.venue.name) || !raw.movie || !nonempty(raw.movie.title) || !raw.screening) {
    return { ok: false, error: "Missing venue, movie, or screening fields." };
  }
  const showId = raw.screening.screeningId;
  if (!nonempty(showId) || !nonempty(raw.screening.timeText) || !nonempty(raw.screening.date)) {
    return { ok: false, error: "Incomplete screening identity." };
  }
  const av = raw.availability;
  if (!av || typeof av !== "object") {
    return { ok: false, error: "Missing availability block." };
  }
  if (av.showStatus === "SOLD_OUT" || av.showStatus === "UNAVAILABLE" || av.showStatus === "AWAITING_SALES" || av.showStatus === "COMING_SOON") {
    return { ok: false, error: `Show is ${av.showStatus.toLowerCase()}.` };
  }
  if (av.verificationState === "STALE" || av.verificationState === "CONFLICT" || av.verificationState === "ACCESS_DENIED" || av.verificationState === "RATE_LIMITED" || av.verificationState === "LAYOUT_CHANGED" || av.verificationState === "UNVERIFIED_LOADING") {
    return { ok: false, error: `Availability state is ${av.verificationState}.` };
  }
  const isVerified = av.verificationState === "VERIFIED" && source !== "dom";
  const isSelectableOnly = av.verificationState === "PARTIAL_LISTING_ONLY" || av.verificationState === "VERIFIED" && source === "dom";
  const status = isVerified ? "verified" : isSelectableOnly ? "selectable" : "unknown";
  const newlyAvailable = isVerified ? av.newlyAvailableSeatIds !== null ? av.newlyAvailableSeatIds.length : av.countDelta !== null && av.countDelta >= 0 ? av.countDelta : null : null;
  const expiresAtMs = observedAtMs + Math.min(raw.maxAgeMs, MAX_EVENT_AGE_MS);
  const event = {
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
    holdClaimed: false
  };
  return { ok: true, event };
}
function eventError(event, wish, now) {
  if (!event || !COMPACT_SOURCES.has(event.source) || event.source === "synthetic" && wish.platform !== "simulator" || event.holdClaimed !== void 0 && event.holdClaimed !== false || event.freshness === "STALE" || ![event.eventId, event.showId, event.title, event.venue, event.timeText].every(nonempty) || ![event.branch, event.venueId, event.city, event.date, event.language, event.format].every(optionalNonempty)) {
    return "Invalid event identity.";
  }
  if (!Number.isFinite(event.observedAtMs) || !Number.isFinite(event.expiresAtMs) || event.observedAtMs > now || now - event.observedAtMs > MAX_EVENT_AGE_MS || event.expiresAtMs <= now) {
    return "Expired or future event.";
  }
  if (event.sequence !== void 0 && (!Number.isSafeInteger(event.sequence) || event.sequence < 1)) {
    return "Invalid event sequence.";
  }
  const { availableCount, newlyAvailable, seatIds } = event;
  if (event.status === "selectable") {
    if (availableCount !== null || newlyAvailable !== null || seatIds !== null) {
      return "Unverified inventory.";
    }
    return wish.minNewSeats ? "Waiting for verified new seats." : null;
  }
  if (event.status !== "verified" || event.source === "dom") return "Availability unverified.";
  if (seatIds !== null && (!Array.isArray(seatIds) || !seatIds.every(nonempty) || new Set(seatIds.map(normalizeText)).size !== seatIds.length)) {
    return "Invalid seat IDs.";
  }
  if (newlyAvailable !== null && !count(newlyAvailable)) return "Invalid seat delta.";
  if (availableCount !== null && (!count(availableCount) || availableCount < (newlyAvailable ?? 0) || availableCount < (seatIds?.length ?? 0))) {
    return "Inconsistent inventory.";
  }
  const known = availableCount ?? Math.max(seatIds?.length ?? 0, newlyAvailable ?? 0);
  if (known < wish.quantity || (newlyAvailable ?? 0) < (wish.minNewSeats ?? 0)) {
    return "Insufficient inventory.";
  }
  return null;
}
function checkAndRecordEventDedup(event, seenEventIds, lastSequenceByKey) {
  if (seenEventIds.includes(event.eventId)) {
    return "Duplicate event ID ignored.";
  }
  if (event.sequence !== void 0) {
    const seqKey = sequenceKeyForEvent(event);
    const prev = lastSequenceByKey[seqKey];
    if (prev !== void 0 && event.sequence <= prev) {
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
function sameScreening(event, show) {
  if (event.venueId && show.venueId && normalizeText(event.venueId) !== normalizeText(show.venueId)) {
    return false;
  }
  return event.showId === show.id && event.date === (show.date || null) && normalizeTimeToken(event.timeText) === normalizeTimeToken(show.timeText) && normalizeText(event.title) === normalizeText(show.title) && normalizeText(event.venue) === normalizeText(show.venue) && normalizeText(event.branch) === normalizeText(show.branch) && normalizeText(event.city) === normalizeText(show.city) && normalizeText(event.language) === normalizeText(show.language) && normalizeText(event.format) === normalizeText(show.format);
}

// src/core/showMatcher.ts
function identity(value) {
  return normalizeText(value).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}
function filmTitle(value) {
  return identity(value?.replace(/\s*\((?:U|A|U\/?A(?:\s*(?:7|13|16)\+)?)\)\s*$/i, ""));
}
var VALID_TIME_RE = /^\d{2}:\d{2}$/;
function compileWishMatcher(wish) {
  const venueNeedles = [wish.venue, ...wish.altVenues].map(identity);
  const venueIdNeedles = [wish.venueId ?? "", ...wish.altVenueIds ?? []].map((v) => normalizeText(v));
  const windowStart = normalizeTimeToken(wish.timeFrom);
  const windowEnd = normalizeTimeToken(wish.timeTo);
  return {
    wishId: wish.id,
    titleNeedle: filmTitle(wish.movieTitle),
    titleAliases: (wish.movieAliases ?? []).map(filmTitle).filter(Boolean),
    screeningPath: wish.screeningPath,
    cityNeedle: normalizeText(wish.city),
    primaryVenueNeedle: normalizeText(wish.venue),
    branchNeedle: identity(wish.branch),
    venueNeedles,
    venueIdNeedles,
    listingUrls: [wish.listingUrl, ...wish.altListingUrls ?? []],
    dateToken: wish.date.trim(),
    timeToken: normalizeTimeToken(wish.showtime),
    windowStart,
    windowEnd,
    hasWindow: Boolean(windowStart || windowEnd),
    isOvernightWindow: Boolean(windowStart && windowEnd && windowStart > windowEnd),
    languageNeedle: normalizeText(wish.language),
    formatNeedle: normalizeText(wish.format),
    budgetPaise: wish.budgetPaise,
    quantity: wish.quantity
  };
}
function venuePriority(candidateVenue, candidateBranch, candidateVenueId, matcher) {
  const hasVenueIds = matcher.venueIdNeedles.some(Boolean);
  if (!matcher.venueNeedles.some(Boolean) && !hasVenueIds) return 0;
  const venueId = normalizeText(candidateVenueId);
  if (venueId && hasVenueIds) {
    const idIdx = matcher.venueIdNeedles.findIndex((id) => id && id === venueId);
    if (idIdx >= 0) return idIdx;
  }
  const venue = identity(candidateVenue);
  const branch = identity(candidateBranch);
  const full = branch ? `${venue} ${branch}` : venue;
  return matcher.venueNeedles.findIndex((needle, index) => {
    if (venueId && matcher.venueIdNeedles[index] && venueId !== matcher.venueIdNeedles[index]) return false;
    if (!needle || needle !== venue && needle !== full && !(index === 0 && matcher.branchNeedle && venue === needle + " " + matcher.branchNeedle)) return false;
    return index !== 0 || !matcher.branchNeedle || branch === matcher.branchNeedle || !branch && venue.includes(matcher.branchNeedle);
  });
}
function timeMatches(time, matcher) {
  if (!VALID_TIME_RE.test(time)) return false;
  const { windowStart, windowEnd, timeToken, isOvernightWindow, hasWindow } = matcher;
  if (windowStart && !VALID_TIME_RE.test(windowStart) || windowEnd && !VALID_TIME_RE.test(windowEnd)) return false;
  if (isOvernightWindow) return time >= windowStart || time <= windowEnd;
  if (hasWindow) return (!windowStart || time >= windowStart) && (!windowEnd || time <= windowEnd);
  return !timeToken || time === timeToken;
}
function sameListing(expected, actual) {
  try {
    const a = new URL(expected);
    const b = new URL(actual);
    return a.origin === b.origin && a.pathname.replace(/\/$/, "") === b.pathname.replace(/\/$/, "") && (a.hostname === "in.bookmyshow.com" || a.search === b.search);
  } catch {
    return false;
  }
}
function matchShows(shows, matcher, listingUrl) {
  const eligible = [];
  for (let i = 0; i < shows.length; i++) {
    const show = shows[i];
    if (!show.available || show.soldOut || !show.id || !show.title || !show.venue) continue;
    if (matcher.screeningPath && show.id !== matcher.screeningPath) continue;
    if (matcher.titleNeedle) {
      const title = filmTitle(show.title);
      if (title !== matcher.titleNeedle && !matcher.titleAliases.includes(title)) continue;
    }
    if (matcher.cityNeedle && normalizeText(show.city) !== matcher.cityNeedle) continue;
    if (matcher.dateToken && show.date !== matcher.dateToken) continue;
    if (matcher.languageNeedle && normalizeText(show.language) !== matcher.languageNeedle) continue;
    if (matcher.formatNeedle && normalizeText(show.format) !== matcher.formatNeedle) continue;
    const priority = venuePriority(show.venue, show.branch, show.venueId, matcher);
    if (priority < 0) continue;
    const expected = matcher.listingUrls[priority];
    if (listingUrl && expected && !sameListing(expected, listingUrl)) continue;
    const token = normalizeTimeToken(show.timeText);
    if (!timeMatches(token, matcher)) continue;
    if (show.priceFromPaise != null) {
      if (!Number.isSafeInteger(show.priceFromPaise) || show.priceFromPaise < 0) continue;
      if (matcher.budgetPaise > 0 && show.priceFromPaise * matcher.quantity > matcher.budgetPaise) continue;
    }
    const overnight = matcher.isOvernightWindow && token < matcher.windowStart;
    eligible.push({
      show,
      priority,
      token,
      order: (overnight ? "1" : "0") + token,
      price: show.priceFromPaise ?? Number.MAX_SAFE_INTEGER
    });
  }
  eligible.sort(
    (a, b) => a.priority - b.priority || (a.order < b.order ? -1 : a.order > b.order ? 1 : 0) || a.price - b.price || (a.show.id < b.show.id ? -1 : a.show.id > b.show.id ? 1 : 0)
  );
  if (eligible.length === 0) {
    return {
      matched: null,
      candidates: [],
      duplicateShowIds: [],
      ambiguous: false,
      reason: "No available screening matches your title, venue, date, time, language, and format."
    };
  }
  const best = eligible[0];
  const tied = [];
  for (let i = 0; i < eligible.length; i++) {
    const item = eligible[i];
    if (item.priority === best.priority && item.token === best.token) {
      tied.push(item.show);
    }
  }
  if (tied.length === 1) {
    return {
      matched: best.show,
      candidates: eligible.map((item) => item.show),
      duplicateShowIds: [],
      ambiguous: false,
      reason: `Matched ${best.show.title} at ${best.show.timeText}${best.show.screenLabel ? ` (${best.show.screenLabel})` : ""}.`
    };
  }
  return {
    matched: best.show,
    candidates: tied,
    duplicateShowIds: tied.map((s) => s.id),
    ambiguous: true,
    reason: `${tied.length} matching screenings share this showtime. Confirm the screen before continuing.`
  };
}
function validateOriginForWish(url, wish) {
  try {
    const parsed = new URL(url);
    if (wish.platform === "simulator") {
      if (parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `Simulator wish expects localhost/127.0.0.1, but active tab is ${parsed.origin}.`
      };
    }
    if (wish.platform === "bookmyshow") {
      if (parsed.origin === "https://in.bookmyshow.com") {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `BookMyShow wish expects in.bookmyshow.com, but active tab is ${parsed.origin}.`
      };
    }
    return { ok: false, reason: "Unsupported platform." };
  } catch {
    return { ok: false, reason: "Invalid tab URL." };
  }
}

// src/background/listingTabs.ts
var pending = /* @__PURE__ */ new Map();
function contentReady(tabId, url) {
  pending.get(tabId)?.(url);
}
async function waitForPage(tabId, expected) {
  return new Promise((resolve, reject) => {
    const finish = (url) => {
      clearTimeout(timer);
      pending.delete(tabId);
      if (sameListing(expected, url)) resolve(url);
      else reject(new Error("The original tab redirected or did not load. Check it for a queue or login."));
    };
    const timer = setTimeout(() => finish(""), 25e3);
    pending.set(tabId, finish);
    void chrome.tabs.sendMessage(tabId, { type: "CONTENT_PING" }).then((reply) => {
      if (reply?.url) finish(reply.url);
    }).catch(() => {
    });
  });
}
async function ensureContent(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "CONTENT_PING" });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  }
}
async function prepareListing(wish, current, immediate, onOpening) {
  const urls = [...new Set([wish.listingUrl, ...wish.altListingUrls ?? []].filter(Boolean))];
  if (!urls.length && current?.url) urls.push(current.url);
  if (!urls.length) throw new Error("Save an official listing URL first.");
  const matcher = compileWishMatcher(wish);
  for (const [index, link] of urls.entries()) {
    if (!validateOriginForWish(link, wish).ok) throw new Error("Listing origin does not match this wish.");
    const parsed = new URL(link);
    if (parsed.username || parsed.password || (wish.platform === "bookmyshow" ? !/^\/(cinemas|movies)\/[^/]+\/.+\/buytickets\//.test(parsed.pathname) : parsed.pathname !== "/listing")) {
      throw new Error("Use a public cinema listing URL for this wish.");
    }
    let tab = current?.url && sameListing(link, current.url) ? current : void 0;
    if (!tab) {
      const tabs = await chrome.tabs.query({ url: parsed.protocol + "//" + parsed.hostname + "/*" });
      tab = tabs.find((item) => sameListing(link, item.pendingUrl || item.url || ""));
      if (!tab && wish.platform === "bookmyshow" && tabs.some((item) => /\/(?:seat-layout|order-summary|payment|queue|waiting-room)(?:\/|$)/i.test(item.url ?? ""))) {
        throw new Error("Check the existing booking or queue tab before opening a new listing.");
      }
    }
    const created = !tab;
    tab ??= await chrome.tabs.create({ url: link, active: true });
    const id = tab.id;
    if (id === void 0) throw new Error("Could not open the listing.");
    if (created && urls.length === 1) onOpening(link);
    const url = created || tab.status === "loading" || !tab.url ? await waitForPage(id, link) : tab.url;
    if (!sameListing(link, url)) throw new Error("Booking tab changed before arming.");
    if (!created && tab.status === "complete" && wish.platform === "bookmyshow") await ensureContent(id);
    if (immediate && index < urls.length - 1 && !wish.screeningPath) {
      const response = await chrome.tabs.sendMessage(
        id,
        { type: "CONTENT_READ_LISTING" }
      );
      const listing = response?.listing;
      if (listing?.shows.length && listing.url === url && !matchShows(listing.shows, matcher, url).matched) continue;
    }
    if (wish.platform === "bookmyshow" && !tab.active) await chrome.tabs.update(id, { active: true });
    return { tabId: id, url };
  }
  throw new Error("No supported cinema listings available.");
}

// src/background/handoff.ts
async function emitDeckHandoff(run, deckOrigin) {
  const cleanOrigin = deckOrigin.replace(/\/$/, "");
  const runPath = `/runs/${encodeURIComponent(run.runId)}/takeover`;
  if (run.handoff.emittedOnce) {
    return run.handoff;
  }
  const payload = {
    schemaVersion: 1,
    run_id: run.runId,
    version: run.version,
    mode: run.mode,
    state: "HUMAN_CONTROL",
    venue: run.matchedShow?.venue ?? "",
    title: run.matchedShow?.title ?? "",
    time_text: run.matchedShow?.timeText ?? "",
    seats: run.selectedSeats.length > 0 ? run.selectedSeats : run.suggestedSeats,
    subtotal_paise: run.subtotalPaise,
    fees_paise: run.feesPaise,
    total_paise: run.totalPaise,
    fees_included: run.feesIncluded,
    expires_at: run.expiresAtIso,
    takeover_path: runPath
  };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${cleanOrigin}/api/handoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (res.ok) {
      return {
        status: "SENT",
        deckUrl: `${cleanOrigin}${runPath}`,
        runPath,
        sentAtIso: (/* @__PURE__ */ new Date()).toISOString(),
        emittedOnce: true,
        lastError: null
      };
    }
    return {
      status: "FAILED",
      deckUrl: `${cleanOrigin}${runPath}`,
      runPath,
      sentAtIso: null,
      emittedOnce: false,
      lastError: `Deck receiver returned HTTP ${res.status}.`
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: "DISCONNECTED",
      deckUrl: `${cleanOrigin}${runPath}`,
      runPath,
      sentAtIso: null,
      emittedOnce: false,
      lastError: `Deck receiver unavailable at ${cleanOrigin} (${message}).`
    };
  }
}

// src/background/edgeProbe.ts
var NATIVE_HOST = "com.bookmywish.edge_bridge";
var nativePort = null;
var nativeAvailable = null;
var nativeSequence = 0;
var nativePending = /* @__PURE__ */ new Map();
function connectNative() {
  if (nativePort) return nativePort;
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST);
    port.onMessage.addListener((raw) => {
      const message = raw;
      if (message.type === "pong") {
        const pending3 = nativePending.get(message.requestId ?? -1);
        if (pending3) {
          clearTimeout(pending3.timer);
          nativePending.delete(message.requestId);
          pending3.resolve({ ok: true, reason: "Native bridge connected." });
        }
        return;
      }
      if (message.type !== "probe_result") return;
      if (typeof message?.requestId !== "number") return;
      const pending2 = nativePending.get(message.requestId);
      if (!pending2) return;
      clearTimeout(pending2.timer);
      nativePending.delete(message.requestId);
      pending2.resolve(message.result ?? { ok: false, reason: "Unexpected native bridge response." });
    });
    port.onDisconnect.addListener(() => {
      nativePort = null;
      nativeAvailable = false;
      void chrome.runtime.lastError;
      for (const pending2 of nativePending.values()) {
        clearTimeout(pending2.timer);
        pending2.resolve({ ok: false, reason: "Native bridge disconnected." });
      }
      nativePending.clear();
    });
    nativePort = port;
    nativeAvailable = null;
    return port;
  } catch {
    nativeAvailable = false;
    return null;
  }
}
async function nativeBridgeAvailable() {
  if (nativePort && nativeAvailable) return true;
  const port = connectNative();
  if (!port) return false;
  const requestId = ++nativeSequence;
  const reply = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      nativePending.delete(requestId);
      resolve(false);
    }, 700);
    nativePending.set(requestId, { resolve: (r) => resolve(r.ok), timer });
    try {
      port.postMessage({ type: "ping", requestId });
    } catch {
      clearTimeout(timer);
      nativePending.delete(requestId);
      resolve(false);
    }
  });
  nativeAvailable = reply;
  return reply;
}
function probeNative(wish, url) {
  const port = connectNative();
  if (!port) return Promise.resolve({ ok: false, reason: "Native bridge unavailable." });
  const requestId = ++nativeSequence;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      nativePending.delete(requestId);
      resolve({ ok: false, reason: "Native bridge probe timed out." });
    }, 12e3);
    nativePending.set(requestId, { resolve, timer });
    port.postMessage({ type: "probe", requestId, url, markers: {
      title: wish.movieTitle,
      venues: [wish.venue, ...wish.altVenues].filter(Boolean),
      showtime: wish.timeFrom || wish.timeTo ? "" : wish.showtime
    } });
  });
}
async function checkBridgeHealth(settings) {
  const origin = normalizeEdgeBridgeOrigin(settings.edgeBridgeOrigin);
  if (!origin) return { ok: false };
  try {
    const response = await fetch(`${origin}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(1500)
    });
    if (!response.ok) return { ok: false };
    return await response.json();
  } catch {
    return { ok: false };
  }
}
async function probeListing(settings, wish, url) {
  if (wish.platform === "bookmyshow" && settings.useNativeBridge && await nativeBridgeAvailable()) {
    return probeNative(wish, url);
  }
  const origin = normalizeEdgeBridgeOrigin(settings.edgeBridgeOrigin);
  if (!origin || !settings.edgeBridgeToken) {
    return { ok: false, reason: "Configure the local Edge bridge in Timing." };
  }
  return probeHttp(origin, settings, wish, url);
}
async function probeHttp(origin, settings, wish, url) {
  try {
    const response = await fetch(`${origin}/probe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.edgeBridgeToken}`
      },
      body: JSON.stringify({ url, markers: {
        title: wish.movieTitle,
        venues: [wish.venue, ...wish.altVenues].filter(Boolean),
        showtime: wish.timeFrom || wish.timeTo ? "" : wish.showtime
      } }),
      signal: AbortSignal.timeout(12e3)
    });
    const result = await response.json();
    return {
      ok: response.ok && result.ok === true && result.status === 200 && Number.isFinite(result.http_ms),
      reason: typeof result.reason === "string" ? result.reason : "Unexpected bridge response.",
      http_ms: Number.isFinite(result.http_ms) ? result.http_ms : void 0,
      dns_ms: Number.isFinite(result.dns_ms) ? result.dns_ms : void 0,
      connect_ms: Number.isFinite(result.connect_ms) ? result.connect_ms : void 0,
      ttfb_ms: Number.isFinite(result.ttfb_ms) ? result.ttfb_ms : void 0,
      tls_ms: Number.isFinite(result.tls_ms) ? result.tls_ms : void 0,
      total_ms: Number.isFinite(result.total_ms) ? result.total_ms : void 0,
      connections: typeof result.connections === "number" ? result.connections : void 0,
      content_bytes: typeof result.content_bytes === "number" ? result.content_bytes : void 0,
      http_version: result.http_version ?? null,
      retry_after: result.retry_after ?? null,
      etag: result.etag ?? null,
      last_modified: result.last_modified ?? null,
      bridge_started_ms: Number.isFinite(result.bridge_started_ms) ? result.bridge_started_ms : void 0,
      bridge_finished_ms: Number.isFinite(result.bridge_finished_ms) ? result.bridge_finished_ms : void 0,
      status: typeof result.status === "number" ? result.status : void 0
    };
  } catch {
    return { ok: false, reason: "Edge bridge unavailable. Check that the local bridge is running." };
  }
}

// src/core/seatSelector.ts
function seatKey(id) {
  const len = id.length;
  if (len === 0) return "";
  let i = 0;
  let needsRegex = false;
  while (i < len) {
    const c = id.charCodeAt(i);
    if (c >= 65 && c <= 90) i++;
    else break;
  }
  if (i > 0 && i < len) {
    const firstDigit = id.charCodeAt(i);
    if (firstDigit >= 49 && firstDigit <= 57) {
      let j = i + 1;
      while (j < len) {
        const c = id.charCodeAt(j);
        if (c >= 48 && c <= 57) j++;
        else {
          needsRegex = true;
          break;
        }
      }
      if (!needsRegex) return id;
    }
  }
  return id.trim().toUpperCase().replace(/^([A-Z]+)0+(?=\d)/, "$1");
}

// src/background/runManager.ts
function createRunRecord(wish, tabId, pageUrl) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    schemaVersion: 1,
    runId,
    version: 1,
    tabId,
    wishId: wish.id,
    preset: wish,
    listingUrl: pageUrl,
    actions: [],
    platform: wish.platform,
    mode: wish.platform === "simulator" ? "SIMULATOR" : "LIVE_ASSIST",
    phase: "RUNNING",
    pageKind: "UNKNOWN",
    outcome: null,
    matchedShow: null,
    candidateShows: [],
    suggestedSeats: [],
    selectedSeats: [],
    seatReason: null,
    subtotalPaise: null,
    feesPaise: null,
    totalPaise: null,
    feesIncluded: false,
    expiresAtIso: null,
    pageUrl,
    statusMessage: "Watching active tab for matching screening...",
    lastError: null,
    startedAtIso: nowIso,
    updatedAtIso: nowIso,
    handoff: {
      status: "IDLE",
      deckUrl: "",
      runPath: null,
      sentAtIso: null,
      emittedOnce: false,
      lastError: null
    },
    rejectedSeatIds: [],
    pendingActionKey: null
  };
}
function sameSeatSet(a, b) {
  if (a.length !== b.length || a.length === 0) return false;
  const sa = a.map(seatKey).sort();
  const sb = b.map(seatKey).sort();
  for (let i = 0; i < sa.length; i++) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}
function applyPageStateToRun(run, wish, snapshot) {
  const prevPhase = run.phase;
  const prevKind = run.pageKind;
  run.version += 1;
  run.updatedAtIso = (/* @__PURE__ */ new Date()).toISOString();
  run.pageUrl = snapshot.url;
  run.pageKind = snapshot.kind;
  run.lastError = null;
  if (snapshot.kind !== "LISTING" && snapshot.kind !== "SHOWTIMES") run.candidateShows = [];
  const originCheck = validateOriginForWish(snapshot.url, wish);
  if (!originCheck.ok) {
    run.phase = "WAITING_USER";
    run.statusMessage = originCheck.reason ?? "Tab origin does not match wish.";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }
  if (snapshot.kind === "ACCESS_DENIED") {
    run.phase = "WAITING_USER";
    run.statusMessage = snapshot.message || "Access denied (403). Continue manually in Chrome.";
    run.lastError = "ACCESS_DENIED";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }
  if (snapshot.kind === "RATE_LIMITED") {
    run.phase = "PAUSED";
    run.cooldownUntilMs = Date.now() + (snapshot.retryAfterSeconds ?? 0) * 1e3;
    const wait = snapshot.retryAfterSeconds ? ` Wait ${snapshot.retryAfterSeconds}s.` : "";
    run.statusMessage = `Rate limited by site.${wait}`;
    run.lastError = "RATE_LIMITED";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }
  if (snapshot.kind === "WAITING_ROOM") {
    run.phase = "WAITING_USER";
    run.statusMessage = "In waiting room. Keep this original tab open so the site advances it.";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }
  if (snapshot.kind === "LOGIN") {
    run.phase = "WAITING_USER";
    run.statusMessage = "Sign in on the official page, then resume.";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }
  if (snapshot.kind === "UNKNOWN") {
    if (prevPhase === "RUNNING") {
      run.phase = "WAITING_USER";
    }
    run.statusMessage = "Unknown page layout. Paused for safety \u2014 check the active tab.";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }
  if (snapshot.kind === "QUANTITY") {
    run.statusMessage = run.mode === "SIMULATOR" ? `Confirming ${wish.quantity} ticket(s) in simulator.` : `Select ${wish.quantity} ticket(s) on the page.`;
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }
  if (snapshot.kind === "SEAT_MAP") {
    if (run.mode === "LIVE_ASSIST" && run.actions?.includes(run.runId + "/proceed")) {
      run.statusMessage = "Waiting for the site to confirm the selected seats.";
      return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
    }
    const group = run.liveGroup ? { ...run.liveGroup, reason: run.seatReason } : snapshot.ranking;
    run.suggestedSeats = group?.seatIds ?? [];
    run.selectedSeats = snapshot.selectedSeatIds;
    run.seatReason = group?.reason ?? snapshot.rejection ?? null;
    run.subtotalPaise = group?.subtotalPaise ?? null;
    run.feesIncluded = false;
    run.statusMessage = group ? `Suggested ${group.seatIds.join(" + ")} \u2014 ${group.reason}.` : snapshot.rejection ?? "Waiting for a complete seat map.";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }
  if (snapshot.kind === "TERMS") {
    run.phase = "WAITING_USER";
    run.statusMessage = "Approval boundary: accept the cinema terms directly on the page.";
    return {
      enteredCheckout: false,
      enteredTerms: prevKind !== "TERMS",
      needsAttention: true
    };
  }
  if (snapshot.kind === "CONFIRMING") {
    run.statusMessage = "Site is confirming your selected seats...";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }
  if (snapshot.kind === "FOOD") {
    run.statusMessage = snapshot.hasFoodSkip ? "Optional food step detected. Skip food to reach checkout." : "Optional food step detected.";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }
  if (snapshot.kind === "CONTACT") {
    run.handoffReady = false;
    run.statusMessage = "Contact details required in the original tab. Payment options are not ready yet.";
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }
  if (snapshot.kind === "CHECKOUT") {
    const entering = prevPhase !== "HUMAN_CONTROL" && prevPhase !== "COMPLETED";
    run.phase = "HUMAN_CONTROL";
    if (snapshot.checkout) {
      if (snapshot.checkout.seatIds.length > 0) {
        run.selectedSeats = snapshot.checkout.seatIds;
      }
      run.subtotalPaise = snapshot.checkout.subtotalPaise ?? run.subtotalPaise;
      run.feesPaise = snapshot.checkout.feesPaise;
      run.totalPaise = snapshot.checkout.totalPaise;
      run.feesIncluded = snapshot.checkout.feesIncluded;
      run.expiresAtIso = snapshot.checkout.expiresAtIso;
    }
    const overBudget = run.totalPaise !== null && wish.budgetPaise > 0 && run.totalPaise > wish.budgetPaise;
    run.handoffReady = !overBudget && !!snapshot.checkout && (run.mode === "LIVE_ASSIST" ? verifiedPayment(run, wish, snapshot.checkout) : run.hold === "confirmed" && snapshot.checkout.quantity === wish.quantity && sameSeatSet(snapshot.checkout.seatIds, run.suggestedSeats) && run.totalPaise !== null && run.subtotalPaise !== null && run.feesPaise !== null && Number.isSafeInteger(run.totalPaise) && run.feesPaise >= 0 && run.totalPaise === run.subtotalPaise + run.feesPaise);
    run.statusMessage = overBudget ? "Checkout total exceeds your saved budget. Review the amount before continuing." : !run.handoffReady ? "Verify checkout details and reservation before continuing." : "Payment ready. Review the final amount and pay in this tab.";
    return { enteredCheckout: entering, enteredTerms: false, needsAttention: entering };
  }
  return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
}
function reconcile(run, reason) {
  run.phase = "RECONCILING";
  run.outcome = "STILL_CHECKING";
  run.statusMessage = reason;
  run.handoffReady = false;
  if (run.hold === "pending") run.hold = "uncertain";
}
function hasReservationRisk(run) {
  return run.phase === "RECONCILING" || run.phase === "HUMAN_CONTROL" || run.hold === "pending" || run.hold === "confirmed" || run.hold === "uncertain" || run.pageKind === "CONTACT" || run.pageKind === "CONFIRMING" || run.pageKind === "CHECKOUT";
}
function acceptListing(run, wish, report) {
  const { state, event } = report;
  const result = matchShows(state.shows, compileWishMatcher(wish), state.url);
  const show = result.candidates.find((candidate) => candidate.id === event?.showId);
  if (run.event && !run.confirmedShowId) {
    if (!result.ambiguous || !result.duplicateShowIds.includes(run.event.showId)) {
      run.candidateShows = [];
      run.statusMessage = "Screenings changed. Stop and rearm on the current listing.";
    }
    return;
  }
  if (!run.event) {
    if (run.phase !== "ARMED" || !event || !show || eventError(event, wish, Date.now()) || !sameScreening(event, show) || state.url !== run.listingUrl || !result.ambiguous && result.matched?.id !== show.id) {
      if (event) throw new Error("Signal no longer matches the armed listing.");
      run.statusMessage = "Armed and waiting for matching availability.";
      return;
    }
    run.event = event;
    run.eventAtMs = report.events.find((e) => e.stage === "event_received")?.timestampMs;
    if (result.ambiguous) {
      run.candidateShows = result.candidates;
      run.phase = "WAITING_USER";
      run.statusMessage = result.reason;
      return;
    }
    run.confirmedShowId = show.id;
    run.phase = "RUNNING";
  }
  const chosen = result.candidates.find((candidate) => candidate.id === run.confirmedShowId);
  if (!chosen || state.url !== run.listingUrl || !sameScreening(run.event, chosen)) {
    run.phase = "WAITING_USER";
    run.statusMessage = "Screening changed. Verify the listing before continuing.";
    return;
  }
  run.matchedShow = chosen;
  run.candidateShows = [];
  run.statusMessage = `Matched ${chosen.title} at ${chosen.timeText}. ${chosen.screenLabel ?? ""}`;
}
function observeHold(run, state, events) {
  const action = run.actions?.slice().reverse().find((id) => id.includes("/seats/"));
  const result = action && action === state.actionId ? state.hold : "uncertain";
  const time = events.find((e) => e.stage === "page_detect")?.timestampMs ?? Date.now();
  events.push({
    runId: run.runId,
    stage: "confirmation",
    bucket: "external",
    timestampMs: time,
    durationMs: 0,
    ok: result === "confirmed",
    note: result ?? "uncertain"
  });
  if (result === "confirmed" && state.kind === "FOOD") {
    run.hold = "confirmed";
  } else if (result === "conflict" && state.kind === "SEAT_MAP") {
    run.hold = "conflict";
    const known = new Set(run.rejectedSeatIds);
    for (const id of run.suggestedSeats) {
      if (!known.has(id)) {
        run.rejectedSeatIds.push(id);
        known.add(id);
      }
    }
  } else {
    reconcile(run, "Reservation status uncertain. Verify the original attempt before retrying.");
  }
}
function liveScreeningMatches(run, state) {
  const show = run.matchedShow;
  const route = state.screeningId;
  if (!show || !route || !run.confirmedShowId) return false;
  if (run.liveRoute && route !== run.liveRoute) return false;
  if (show.id.includes("/seat-layout/") && show.id !== route) return false;
  const parts = route.match(/\/seat-layout\/([^/]+)\/([^/]+)\/([^/]+)\/(\d{8})\/?$/i);
  if (!parts || show.movieId && parts[1] !== show.movieId || show.venueId && parts[2] !== show.venueId || show.date && parts[4] !== show.date.replaceAll("-", "")) return false;
  if (/^\d+$/.test(show.id) && parts[3] !== show.id) return false;
  run.liveRoute = route;
  return true;
}
function matchesOrder(run, summary) {
  const show = run.matchedShow;
  const route = run.liveRoute?.match(/\/seat-layout\/([^/]+)\/([^/]+)\//);
  if (!route || !show || !run.liveGroup) return false;
  return (!summary.showTitle || filmTitle(summary.showTitle) === filmTitle(show.title)) && (!summary.movieId || summary.movieId === route[1]) && (!summary.venueId || summary.venueId === route[2]) && (!summary.timeText || normalizeTimeToken(summary.timeText) === normalizeTimeToken(show.timeText)) && (!summary.date || summary.date === show.date) && (!summary.seatIds.length || sameSeatSet(summary.seatIds, run.liveGroup.seatIds)) && (summary.subtotalPaise === null || summary.subtotalPaise === run.liveGroup.subtotalPaise);
}
function verifiedPayment(run, wish, summary) {
  const group = run.liveGroup;
  if (!group || !summary.movieId || !summary.venueId || !run.actions?.includes(run.runId + "/proceed") || !matchesOrder(run, summary) || !sameSeatSet(summary.seatIds, group.seatIds) || summary.quantity !== wish.quantity) return false;
  const total = summary.totalPaise;
  if (total === null || !Number.isSafeInteger(total) || total < group.subtotalPaise || summary.feesPaise !== null && total !== group.subtotalPaise + summary.feesPaise || summary.expiresAtIso && !(Date.parse(summary.expiresAtIso) > Date.now())) return false;
  return true;
}
function advanceRun(run, wish, report, auto, liveOpts = {}) {
  const { state, events, request } = report;
  const simulator = run.mode === "SIMULATOR";
  const liveAuto = !simulator && liveOpts.autoAdvanceLive === true;
  const liveAcceptTerms = liveAuto && liveOpts.autoAcceptTermsLive === true && run.liveConsent?.terms !== false;
  const submitted = run.actions?.includes(run.runId + "/proceed");
  const previousKind = run.pageKind;
  if (run.phase === "PAUSED") return;
  if (!simulator && state.isLoading && state.kind === "UNKNOWN") return;
  if (!simulator && submitted && run.phase === "WAITING_USER") {
    if (["LOGIN", "ACCESS_DENIED", "RATE_LIMITED", "WAITING_ROOM"].includes(state.kind)) {
      run.awaitingTerms = false;
    } else if (run.awaitingTerms && ["SEAT_MAP", "UNKNOWN"].includes(state.kind)) {
      return;
    } else if (run.awaitingTerms && ["CONFIRMING", "FOOD", "CONTACT", "CHECKOUT"].includes(state.kind) || previousKind === "CONTACT" && ["CONTACT", "CHECKOUT"].includes(state.kind)) {
      run.awaitingTerms = false;
      run.phase = "RUNNING";
    }
  }
  const listing = state.kind === "LISTING" || state.kind === "SHOWTIMES";
  const bookingStep = ["QUANTITY", "SEAT_MAP", "CONFIRMING", "FOOD", "CHECKOUT"].includes(state.kind);
  const now = Date.now();
  if (run.approvalSinceMs && state.kind !== run.pageKind) {
    events.push({
      runId: run.runId,
      stage: "human_wait",
      timestampMs: now,
      durationMs: now - run.approvalSinceMs,
      bucket: "human",
      ok: true,
      note: run.pageKind
    });
    delete run.approvalSinceMs;
  }
  if (simulator && bookingStep && (!run.matchedShow || state.screeningId !== run.confirmedShowId)) {
    reconcile(run, "Unexpected screening. Check the original booking tab.");
    run.version++;
    return;
  }
  if (simulator && run.hold === "pending" && (bookingStep || listing || state.kind === "UNKNOWN")) {
    observeHold(run, state, events);
    if (run.phase === "RECONCILING") {
      run.version++;
      return;
    }
  }
  if (!simulator && ["QUANTITY", "SEAT_MAP", "TERMS"].includes(state.kind) && run.matchedShow && !liveScreeningMatches(run, state)) {
    if (hasReservationRisk(run)) reconcile(run, "Screening changed during reservation. Verify this tab.");
    else {
      run.phase = "WAITING_USER";
      run.statusMessage = "The seat layout does not match the chosen screening.";
    }
    run.version++;
    return;
  }
  const subtotal = run.subtotalPaise;
  applyPageStateToRun(run, wish, state);
  if (listing) acceptListing(run, wish, report);
  if (state.kind === "TERMS" && liveAcceptTerms && submitted && run.liveGroup && run.matchedShow) {
    run.phase = "RUNNING";
    run.statusMessage = "Pre-approved cinema terms detected \u2014 accepting once to reach checkout.";
  }
  if (!simulator && state.kind === "TERMS") run.awaitingTerms = run.phase === "WAITING_USER";
  if (state.kind === "CONTACT") {
    const summary = state.checkout;
    if (summary && (!matchesOrder(run, summary) || summary.quantity > 0 && summary.quantity !== wish.quantity || wish.budgetPaise && summary.totalPaise !== null && summary.totalPaise > wish.budgetPaise)) {
      reconcile(run, "Contact page order details do not match your booking or budget.");
      return;
    }
    if (!summary?.movieId || !summary.venueId || !submitted || !liveAuto || !liveOpts.autoContinueContactLive || !run.liveConsent?.contact || !state.contactReady || run.phase !== "RUNNING") {
      run.phase = "WAITING_USER";
    } else {
      run.statusMessage = "Continuing with the contact details already on the site.";
    }
  }
  if (["TERMS", "LOGIN", "CONTACT"].includes(state.kind) && run.phase === "WAITING_USER" || run.candidateShows.length) {
    run.approvalSinceMs ??= now;
  }
  if (state.kind === "CHECKOUT") {
    if (simulator && (subtotal !== run.subtotalPaise || !run.actions?.includes(run.runId + "/food") || state.actionId !== run.actions?.slice().reverse().find((id) => id.includes("/seats/")))) {
      reconcile(run, "Checkout differs from the reserved group. Verify the original order.");
    }
    if (!simulator && run.handoffReady) {
      events.push({
        runId: run.runId,
        stage: "payment_ready",
        timestampMs: now,
        durationMs: now - (run.eventAtMs ?? now),
        bucket: "external",
        ok: true
      });
    }
    const checkout = events.find((e) => e.stage === "checkout_ready");
    if (checkout) {
      checkout.ok = !!run.handoffReady;
      if (run.eventAtMs) events.push({
        ...checkout,
        stage: "event_to_checkout",
        bucket: "external",
        durationMs: checkout.timestampMs - run.eventAtMs
      });
    }
    return;
  }
  if (run.phase !== "RUNNING" || !run.matchedShow || !run.confirmedShowId) return;
  const actions = run.actions ??= [];
  let step;
  if (listing && (simulator || !state.isLoading) && (simulator && auto || liveAuto || request === "SELECT_SHOW")) {
    step = "show";
  } else if (state.kind === "QUANTITY" && (simulator && auto || liveAuto) && actions.includes(run.runId + "/show")) {
    if (!simulator && state.quantitySelected === wish.quantity) {
      if (!state.quantityReady) return;
      step = "confirm_quantity";
    } else step = "quantity";
  } else if (state.kind === "SEAT_MAP" && (simulator && auto || liveAuto || request === "ACCEPT_SUGGESTION")) {
    if (state.isLoading) return;
    if (!simulator && (submitted || !actions.includes(run.runId + "/confirm_quantity") || state.quantitySelected != null && state.quantitySelected !== wish.quantity)) return;
    if (!simulator && liveAuto && state.pickerStep && !run.liveGroup) {
      step = "picker/" + encodeURIComponent(state.pickerStep);
    } else if (!simulator && liveAuto && !run.liveGroup && !state.ranking && state.hasAccessibleSeatPicker && !actions.includes(run.runId + "/open_accessible")) {
      if (!liveScreeningMatches(run, state)) return;
      step = "open_accessible";
    } else {
      const group = state.ranking;
      if (!group || group.seatIds.length !== wish.quantity || new Set(group.seatIds).size !== wish.quantity || group.seatIds.some((id) => run.rejectedSeatIds.includes(id)) || !Number.isSafeInteger(group.subtotalPaise) || group.subtotalPaise <= 0 || wish.budgetPaise > 0 && group.subtotalPaise > wish.budgetPaise || state.selectedSeatIds.some((id) => !group.seatIds.includes(id))) return;
      if (simulator && (!actions.includes(run.runId + "/quantity") || state.quantitySelected !== wish.quantity)) return;
      if (simulator) step = "seats/" + run.rejectedSeatIds.length;
      else {
        run.liveGroup ??= { seatIds: group.seatIds, subtotalPaise: group.subtotalPaise };
        if (!sameSeatSet(group.seatIds, run.liveGroup.seatIds) || group.subtotalPaise !== run.liveGroup.subtotalPaise) {
          run.phase = "WAITING_USER";
          run.statusMessage = "Seat selection or price changed. Check the original map.";
          return;
        }
        const remaining = group.seatIds.filter((id) => !state.selectedSeatIds.includes(id));
        if (remaining.length) step = "select/" + encodeURIComponent(remaining[0]);
        else if (state.proceedReady && sameSeatSet(state.selectedSeatIds, group.seatIds)) step = "proceed";
      }
    }
  } else if (state.kind === "TERMS" && liveAcceptTerms && state.hasTermsModal) {
    if (!submitted || !run.liveGroup) return;
    step = "terms";
  } else if (state.kind === "CONTACT" && state.contactReady && submitted) {
    step = "contact";
  } else if (state.kind === "FOOD" && state.hasFoodSkip && (simulator && auto || liveAuto || request === "SKIP_FOOD")) {
    if (simulator ? run.hold !== "confirmed" : !submitted) return;
    step = "food";
  }
  if (!step) return;
  const action = run.runId + "/" + step;
  if (actions.includes(action)) return;
  actions.push(action);
  if (simulator && step.startsWith("seats/") || !simulator && step === "proceed") {
    run.hold = "pending";
  }
  return action;
}

// src/background/storage.ts
var cache;
var initializing;
var writes = Promise.resolve();
var timingFlushTimer = null;
var timingDirty = false;
var pendingTimings = [];
function cloneActiveRuns(activeRuns, onlyDeepCloneKey) {
  const copy = { ...activeRuns };
  if (onlyDeepCloneKey !== void 0 && activeRuns[onlyDeepCloneKey]) {
    copy[onlyDeepCloneKey] = structuredClone(activeRuns[onlyDeepCloneKey]);
  } else if (onlyDeepCloneKey === void 0) {
    for (const [k, v] of Object.entries(activeRuns)) {
      copy[k] = structuredClone(v);
    }
  }
  return copy;
}
async function read() {
  if (cache) return cache;
  initializing ??= chrome.storage.local.get([STORAGE_KEY, ACTIVE_KEY, TIMINGS_KEY]).then((result) => {
    const base = result[STORAGE_KEY];
    const active = result[ACTIVE_KEY];
    const coldTimings = result[TIMINGS_KEY];
    const mergedTimings = [];
    if (Array.isArray(coldTimings)) {
      mergedTimings.push(...coldTimings);
    } else {
      if (Array.isArray(base?.timings)) mergedTimings.push(...base.timings);
      if (Array.isArray(active?.timings)) mergedTimings.push(...active.timings);
    }
    if (pendingTimings.length > 0) {
      mergedTimings.push(...pendingTimings);
      pendingTimings = [];
      timingDirty = true;
    }
    cache = validateStoreData({
      ...base,
      activeRuns: active?.activeRuns ?? base?.activeRuns ?? {},
      seenEventIds: active?.seenEventIds ?? base?.seenEventIds ?? [],
      lastSequenceByKey: active?.lastSequenceByKey ?? base?.lastSequenceByKey ?? {},
      timings: mergedTimings
    });
    return cache;
  }).finally(() => {
    initializing = void 0;
  });
  return initializing;
}
async function loadStore() {
  await writes;
  return read();
}
function appendTimings(events) {
  if (!events || events.length === 0) return;
  if (cache) {
    cache.timings.push(...events);
    if (cache.timings.length > MAX_TIMINGS) {
      cache.timings.splice(0, cache.timings.length - MAX_TIMINGS);
    }
  } else {
    pendingTimings.push(...events);
    if (pendingTimings.length > MAX_TIMINGS) {
      pendingTimings.splice(0, pendingTimings.length - MAX_TIMINGS);
    }
  }
  timingDirty = true;
  if (timingFlushTimer === null) {
    timingFlushTimer = setTimeout(() => {
      timingFlushTimer = null;
      void flushTimings();
    }, 120);
  }
}
function flushTimings() {
  if (timingFlushTimer !== null) {
    clearTimeout(timingFlushTimer);
    timingFlushTimer = null;
  }
  if (!timingDirty && pendingTimings.length === 0) {
    return writes;
  }
  const op = writes.then(async () => {
    const store = await read();
    if (!timingDirty) return;
    timingDirty = false;
    await chrome.storage.local.set({ [TIMINGS_KEY]: store.timings });
  });
  writes = op.then(() => {
  }, () => {
  });
  return op;
}
function clearStoredTimings() {
  if (timingFlushTimer !== null) {
    clearTimeout(timingFlushTimer);
    timingFlushTimer = null;
  }
  pendingTimings = [];
  timingDirty = false;
  const op = writes.then(async () => {
    const store = await read();
    store.timings = [];
    await chrome.storage.local.set({
      [TIMINGS_KEY]: [],
      [STORAGE_KEY]: { ...store, timings: [] }
    });
    return store;
  });
  writes = op.then(() => {
  }, () => {
  });
  return op;
}
function updateStore(mutate, options = false) {
  const activeOnly = typeof options === "boolean" ? options : Boolean(options.activeOnly);
  const cloneTabKey = typeof options === "boolean" ? void 0 : options.cloneTabKey;
  const operation = writes.then(async () => {
    const previous = await read();
    const draft = {
      ...previous,
      settings: activeOnly ? previous.settings : { ...previous.settings },
      wishes: activeOnly ? previous.wishes : previous.wishes.slice(),
      activeRuns: cloneActiveRuns(previous.activeRuns, cloneTabKey),
      runHistory: activeOnly ? previous.runHistory : previous.runHistory.slice(),
      timings: previous.timings,
      // Updated separately via TIMINGS_KEY; avoid cloning per step.
      seenEventIds: (previous.seenEventIds ?? []).slice(),
      lastSequenceByKey: { ...previous.lastSequenceByKey ?? {} }
    };
    const prevTimingsLen = previous.timings.length;
    if (mutate(draft) === false) return previous;
    if (draft.timings.length !== prevTimingsLen) {
      if (draft.timings.length > MAX_TIMINGS) {
        draft.timings.splice(0, draft.timings.length - MAX_TIMINGS);
      }
      timingDirty = true;
    }
    if (!activeOnly && draft.runHistory.length > 50) {
      draft.runHistory.length = 50;
    }
    const items = {
      [ACTIVE_KEY]: {
        activeRuns: draft.activeRuns,
        seenEventIds: draft.seenEventIds ?? [],
        lastSequenceByKey: draft.lastSequenceByKey ?? {}
      }
    };
    if (!activeOnly) {
      items[STORAGE_KEY] = { ...draft, timings: [] };
      if (timingDirty) {
        timingDirty = false;
        items[TIMINGS_KEY] = draft.timings;
      }
    }
    await chrome.storage.local.set(items);
    cache = draft;
    return draft;
  });
  writes = operation.then(() => {
  }, () => {
  });
  return operation;
}

// src/background/index.ts
var REMINDER_ALARM_PREFIX = "bmw-reminder:";
var EDGE_PROBE_PENDING = "edge-listing-probe";
var EVENT_CLAIM_PREFIX = "event:";
async function syncReminderAlarm(wish) {
  const name = `${REMINDER_ALARM_PREFIX}${wish.id}`;
  await chrome.alarms.clear(name);
  if (!wish.reminderAtIso) return;
  const when = Date.parse(wish.reminderAtIso);
  if (Number.isNaN(when) || when <= Date.now()) return;
  await chrome.alarms.create(name, { when });
}
async function notifyUser(id, title, message, enabled) {
  const shouldNotify = enabled ?? (await loadStore()).settings.desktopNotifications;
  if (!shouldNotify) return;
  try {
    await chrome.notifications.create(id, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title,
      message,
      priority: 2
    });
  } catch {
  }
}
var epoch = () => performance.timeOrigin + performance.now();
var coldWorkerStartMs = epoch() - performance.timeOrigin;
var coldWorkerStartReported = false;
function takeWorkerStartMs() {
  if (coldWorkerStartReported) return 0;
  coldWorkerStartReported = true;
  return coldWorkerStartMs;
}
async function dispatch(tabId, msg) {
  return chrome.tabs.sendMessage(tabId, msg).catch(() => ({ ok: false, error: "The booking page changed. Check the original tab." }));
}
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
  });
  void loadStore().then(async (store) => {
    for (const run of Object.values(store.activeRuns)) {
      if (run.tabId == null || !run.preset || !["RUNNING", "ARMED", "WAITING_USER"].includes(run.phase)) continue;
      const tab = await chrome.tabs.get(run.tabId).catch(() => null);
      if (tab?.status === "complete" && tab.url === run.pageUrl && validateOriginForWish(tab.url, run.preset).ok) {
        await ensureContent(run.tabId).catch(() => {
        });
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
    const label = wish ? `${wish.venue} \xB7 ${wish.movieTitle || "Movie"}` : "Saved wish";
    await notifyUser(
      `bmw-rem-${wishId}-${Date.now()}`,
      "Time to check",
      `${label} \u2014 open your official listing to check status.`,
      store.settings.desktopNotifications
    );
  })();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void updateStore((store) => {
    const key = String(tabId);
    const run = store.activeRuns[key];
    if (!run) return false;
    if (run.phase !== "COMPLETED") {
      if (hasReservationRisk(run)) {
        run.phase = "RECONCILING";
        run.outcome = "STILL_CHECKING";
        run.statusMessage = "Checkout tab closed before confirmation \u2014 outcome uncertain.";
      } else if (run.phase === "RUNNING" || run.phase === "WAITING_USER" || run.phase === "ARMED") {
        run.phase = "STOPPED";
        run.statusMessage = "Booking tab closed.";
      }
      run.updatedAtIso = (/* @__PURE__ */ new Date()).toISOString();
      store.runHistory.unshift(run);
    }
    delete store.activeRuns[key];
  });
});
chrome.webNavigation.onHistoryStateUpdated.addListener(
  (details) => {
    if (details.frameId !== 0) return;
    void (async () => {
      const store = await loadStore();
      const run = store.activeRuns[String(details.tabId)];
      if (!run) return;
      await dispatch(details.tabId, { type: "SW_COMMAND", command: "REFRESH_STATE", run });
    })();
  },
  { url: [{ hostEquals: "in.bookmyshow.com" }, { hostEquals: "127.0.0.1" }, { hostEquals: "localhost" }] }
);
chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
  const msg = rawMessage;
  if (!msg || typeof msg !== "object") return false;
  if (msg.type === "CONTENT_PING") {
    sendResponse({ ok: true, probe: msg.probe, ts: performance.now() });
    return false;
  }
  void handleAsyncMessage(msg, sender).then((res) => sendResponse(res)).catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  return true;
});
async function handleAsyncMessage(msg, sender) {
  switch (msg.type) {
    case "CONTENT_GET_RUN": {
      if (sender.tab?.id === void 0) return { ok: false };
      if (sender.frameId === 0) contentReady(sender.tab.id, sender.url ?? "");
      const store = await loadStore();
      const run = store.activeRuns[String(sender.tab.id)];
      const wish = run?.preset ?? (run && store.wishes.find((item) => item.id === run.wishId));
      if (!wish || !validateOriginForWish(sender.url ?? "", wish).ok) return { ok: false };
      if (run.listingUrl && new URL(sender.url).origin !== new URL(run.listingUrl).origin) return { ok: false };
      return { ok: true, run: { ...run, preset: wish }, workerStart: takeWorkerStartMs() };
    }
    case "PANEL_BRIDGE_STATUS": {
      const { settings } = await loadStore();
      const native = settings.useNativeBridge && await nativeBridgeAvailable();
      const http = !native && Boolean(settings.edgeBridgeToken);
      const connected = native || http && (await checkBridgeHealth(settings)).ok;
      return { ok: true, connected, http };
    }
    case "PANEL_GET_STATE": {
      const includeTimings = msg.includeTimings !== false;
      if (includeTimings) await flushTimings();
      const store = await loadStore();
      const tabId = msg.tabId ?? sender.tab?.id;
      const activeRun = tabId !== void 0 ? store.activeRuns[String(tabId)] ?? null : null;
      return {
        ok: true,
        store: includeTimings ? store : { ...store, timings: [] },
        timingCount: store.timings.length,
        activeRun
      };
    }
    case "PANEL_READ_LISTING": {
      try {
        const tab = await chrome.tabs.get(msg.tabId);
        if (tab.status === "complete" && tab.url?.startsWith("https://in.bookmyshow.com/")) await ensureContent(msg.tabId);
        return await chrome.tabs.sendMessage(msg.tabId, { type: "CONTENT_READ_LISTING" });
      } catch {
        return { ok: false, error: "Open or refresh a supported ticket listing, then try again." };
      }
    }
    case "PANEL_SAVE_WISH": {
      const clean = sanitizeWish(msg.wish);
      if (!clean) return { ok: false, error: "Invalid wish data." };
      const store = await updateStore((draft) => {
        const idx = draft.wishes.findIndex((w) => w.id === clean.id);
        if (idx >= 0) draft.wishes[idx] = clean;
        else draft.wishes.push(clean);
        draft.settings.selectedWishId = clean.id;
      });
      await syncReminderAlarm(clean);
      return { ok: true, wish: clean, store };
    }
    case "PANEL_DELETE_WISH": {
      await chrome.alarms.clear(`${REMINDER_ALARM_PREFIX}${msg.wishId}`);
      const store = await updateStore((draft) => {
        draft.wishes = draft.wishes.filter((w) => w.id !== msg.wishId);
        if (draft.settings.selectedWishId === msg.wishId) {
          draft.settings.selectedWishId = draft.wishes[0]?.id ?? null;
        }
      });
      return { ok: true, store };
    }
    case "PANEL_DUPLICATE_WISH": {
      let duplicated = null;
      const store = await updateStore((draft) => {
        const orig = draft.wishes.find((w) => w.id === msg.wishId);
        if (!orig) return;
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        duplicated = {
          ...orig,
          id: `wish-${crypto.randomUUID()}`,
          label: `${orig.label} (Copy)`,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        draft.wishes.push(duplicated);
        draft.settings.selectedWishId = duplicated.id;
      });
      return { ok: Boolean(duplicated), wish: duplicated, store };
    }
    case "PANEL_SELECT_WISH": {
      const store = await updateStore((draft) => {
        if (draft.wishes.some((w) => w.id === msg.wishId)) {
          draft.settings.selectedWishId = msg.wishId;
        }
      });
      return { ok: true, store };
    }
    case "PANEL_UPDATE_SETTINGS": {
      const bridgeOrigin = msg.settings.edgeBridgeOrigin;
      if (bridgeOrigin !== void 0 && !normalizeEdgeBridgeOrigin(bridgeOrigin)) {
        return { ok: false, error: "Bridge origin must be an HTTP address on 127.0.0.1 with a port." };
      }
      const store = await updateStore((draft) => {
        if (typeof msg.settings.deckOrigin === "string") {
          draft.settings.deckOrigin = msg.settings.deckOrigin.trim().replace(/\/$/, "");
        }
        if (typeof msg.settings.autoAdvanceSimulator === "boolean") {
          draft.settings.autoAdvanceSimulator = msg.settings.autoAdvanceSimulator;
        }
        if (typeof msg.settings.autoAdvanceLive === "boolean") {
          draft.settings.autoAdvanceLive = msg.settings.autoAdvanceLive;
          if (!msg.settings.autoAdvanceLive) {
            draft.settings.autoAcceptTermsLive = false;
            draft.settings.autoContinueContactLive = false;
          }
        }
        if (typeof msg.settings.useNativeBridge === "boolean") draft.settings.useNativeBridge = msg.settings.useNativeBridge;
        if (typeof msg.settings.autoContinueContactLive === "boolean") {
          draft.settings.autoContinueContactLive = draft.settings.autoAdvanceLive && msg.settings.autoContinueContactLive;
        }
        if (typeof msg.settings.autoAcceptTermsLive === "boolean") {
          draft.settings.autoAcceptTermsLive = draft.settings.autoAdvanceLive && msg.settings.autoAcceptTermsLive;
        }
        if (typeof msg.settings.desktopNotifications === "boolean") {
          draft.settings.desktopNotifications = msg.settings.desktopNotifications;
        }
        if (msg.settings.selectedWishId !== void 0) {
          draft.settings.selectedWishId = msg.settings.selectedWishId;
        }
        if (bridgeOrigin !== void 0) draft.settings.edgeBridgeOrigin = normalizeEdgeBridgeOrigin(bridgeOrigin);
        if (typeof msg.settings.edgeBridgeToken === "string") draft.settings.edgeBridgeToken = msg.settings.edgeBridgeToken.trim();
      });
      return { ok: true, store };
    }
    case "PANEL_RUN_CONTROL":
      return control(msg);
    case "AVAILABILITY_EVENT":
      return ingestAvailabilityEvent(msg, sender);
    case "CONTENT_PAGE_STATE":
      return processPage(msg, sender);
    case "CONTENT_ACTION_RESULT": {
      appendTimings(msg.events);
      if (msg.ok) return { ok: true };
      const key = String(sender.tab?.id);
      await updateStore(
        (store) => {
          const run = store.activeRuns[key];
          if (run?.runId !== msg.runId || !run.actions?.includes(msg.action)) return false;
          if (run.phase === "RUNNING") {
            if (hasReservationRisk(run)) reconcile(run, "Action interrupted. Verify the original attempt.");
            else {
              run.phase = "WAITING_USER";
              run.statusMessage = "The page changed before the action. Check the original tab.";
            }
            run.version++;
          }
        },
        { activeOnly: true, cloneTabKey: key }
      );
      void flushTimings();
      return { ok: true };
    }
    case "PANEL_SEND_HANDOFF":
      return deliver(msg.tabId);
    case "PANEL_RECORD_OUTCOME": {
      const key = String(msg.tabId);
      const store = await updateStore((draft) => {
        const run = draft.activeRuns[key];
        if (!run || run.phase === "COMPLETED") return false;
        run.outcome = msg.outcome;
        run.version += 1;
        run.updatedAtIso = (/* @__PURE__ */ new Date()).toISOString();
        if (msg.outcome === "CONFIRMED" || msg.outcome === "UNSUCCESSFUL") {
          run.phase = "COMPLETED";
          run.statusMessage = msg.outcome === "CONFIRMED" ? "Outcome recorded: Confirmed in Your Orders." : "Outcome recorded: Verified unsuccessful.";
          draft.runHistory.unshift(run);
        } else {
          run.phase = "RECONCILING";
          run.statusMessage = "Still checking \u2014 verify in Your Orders before retrying.";
        }
      });
      void flushTimings();
      return { ok: true, activeRun: store.activeRuns[key] ?? null, store };
    }
    case "PANEL_CLEAR_TIMINGS": {
      const store = await clearStoredTimings();
      return { ok: true, store };
    }
    case "PANEL_EXPORT_TIMINGS": {
      await flushTimings();
      const store = await loadStore();
      const content = msg.format === "csv" ? exportTimingsCsv(store.timings) : exportTimingsJson(store.timings);
      return { ok: true, content, format: msg.format };
    }
    case "PANEL_RECORD_TIMING": {
      if (msg.event && typeof msg.event.stage === "string" && Number.isFinite(msg.event.durationMs)) {
        appendTimings([msg.event]);
      }
      return { ok: true };
    }
    default:
      return { ok: false, error: "Unsupported message type." };
  }
}
async function ingestAvailabilityEvent(msg, sender) {
  const received = epoch();
  if (sender.id !== chrome.runtime.id || sender.url?.startsWith("http") && sender.tab?.id !== msg.tabId) {
    return { ok: false, error: "Unauthorized event sender." };
  }
  const normalized = normalizeIncomingEvent(msg.event);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }
  const event = normalized.event;
  const key = String(msg.tabId);
  let rejectReason = null;
  let claimedRunVersion = 0;
  await updateStore(
    (draft) => {
      const run = draft.activeRuns[key];
      if (!run?.preset || run.runId !== msg.runId || run.wishId !== msg.wishId) {
        rejectReason = "Event is outside the armed run.";
        return false;
      }
      if (run.phase !== "ARMED" || run.event || run.pendingActionKey) {
        rejectReason = "Armed run already claimed or not ready.";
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
    { activeOnly: true, cloneTabKey: key }
  );
  if (rejectReason) {
    return { ok: false, error: rejectReason };
  }
  const response = await chrome.tabs.sendMessage(msg.tabId, {
    ...msg,
    event,
    received,
    claimedVersion: claimedRunVersion
  }).catch(() => ({ ok: false, error: "Booking tab did not respond to availability event." }));
  if (!response?.ok) {
    await updateStore(
      (draft) => {
        const run = draft.activeRuns[key];
        if (run?.runId === msg.runId && run.pendingActionKey === `${EVENT_CLAIM_PREFIX}${event.eventId}`) {
          run.pendingActionKey = null;
          run.version++;
        }
      },
      { activeOnly: true, cloneTabKey: key }
    );
  }
  return response;
}
var preparing = false;
async function arm(requestedId, intent, armOnly = false) {
  if (preparing) throw new Error("A booking is already starting.");
  preparing = true;
  try {
    return await prepareAndArm(requestedId, intent, armOnly);
  } finally {
    preparing = false;
  }
}
async function prepareAndArm(requestedId, intent, armOnly = false) {
  const wishId = intent?.wishId;
  const started = epoch();
  const [tab, store] = await Promise.all([chrome.tabs.get(requestedId).catch(() => null), loadStore()]);
  const wish = store.wishes.find((item) => item.id === (wishId ?? store.settings.selectedWishId));
  if (!wish) throw new Error("Choose a saved wish.");
  if (Object.values(store.activeRuns).some((r) => !["COMPLETED", "STOPPED"].includes(r.phase)) || store.runHistory.some((r) => r.phase === "RECONCILING" && r.outcome === "STILL_CHECKING")) {
    throw new Error("Finish or reconcile the current run before starting another.");
  }
  const shouldWaitForEvent = armOnly || wish.waitForEvent === true;
  const bridgeReady = Promise.resolve(Boolean(store.settings.edgeBridgeToken) || wish.platform === "bookmyshow" && store.settings.useNativeBridge && nativeBridgeAvailable());
  const check = async (url2) => {
    const probeStart = epoch();
    const result = await probeListing(store.settings, wish, url2).catch(() => ({
      ok: false,
      reason: "Listing check interrupted.",
      status: void 0,
      http_ms: void 0,
      ttfb_ms: void 0,
      tls_ms: void 0
    }));
    return { probeStart, result, end: epoch() };
  };
  let earlyCheck;
  const [{ tabId, url }, hasBridge] = await Promise.all([
    prepareListing(wish, tab, !shouldWaitForEvent, (link) => {
      void bridgeReady.then((available) => {
        if (available) earlyCheck = check(link);
      });
    }),
    bridgeReady
  ]);
  const key = String(tabId);
  const run = createRunRecord(shouldWaitForEvent ? { ...wish, waitForEvent: true } : wish, tabId, url);
  run.startRequestedAtMs = started;
  if (run.mode === "LIVE_ASSIST") {
    run.liveConsent = {
      terms: !intent?.reviewTerms && store.settings.autoAcceptTermsLive,
      contact: intent?.continueContact ?? store.settings.autoContinueContactLive
    };
  }
  if (hasBridge) {
    run.phase = "PAUSED";
    run.statusMessage = "Preparing the listing\u2026";
    run.pendingActionKey = EDGE_PROBE_PENDING;
    run.edgeProbe = { state: "CHECKING" };
  } else {
    run.phase = "ARMED";
    run.statusMessage = "Armed and waiting for availability.";
  }
  const initial = await updateStore(
    (draft) => {
      if (Object.values(draft.activeRuns).some((r) => !["COMPLETED", "STOPPED"].includes(r.phase)) || draft.runHistory.some((r) => r.phase === "RECONCILING" && r.outcome === "STILL_CHECKING")) {
        throw new Error("Finish or reconcile the current run before starting another.");
      }
      run.handoff.deckUrl = `${draft.settings.deckOrigin}/runs/${run.runId}/takeover`;
      if (!hasBridge) {
        run.armedAtMs = epoch();
      }
      draft.activeRuns[key] = run;
      if (run.liveConsent?.terms) draft.settings.autoAcceptTermsLive = false;
    },
    run.liveConsent?.terms ? false : { activeOnly: true, cloneTabKey: key }
  );
  let ready = initial.activeRuns[key];
  const armTimings = [];
  if (hasBridge) {
    const { probeStart, result, end } = await (earlyCheck ?? check(url));
    const currentTab = await chrome.tabs.get(tabId).catch(() => null);
    const domOnly = wish.platform === "bookmyshow" && !result.ok && result.status === 200 && result.reason.startsWith("Expected listing text is absent");
    const ok = currentTab?.url === url && (result.ok || domOnly);
    const prepared = await updateStore(
      (draft) => {
        const target = draft.activeRuns[key];
        if (target?.runId !== run.runId || target.pendingActionKey !== EDGE_PROBE_PENDING) return false;
        target.pendingActionKey = null;
        target.phase = ok ? "ARMED" : "WAITING_USER";
        target.statusMessage = ok ? "Armed and waiting for availability." : currentTab?.url !== url ? "Tab changed during arming." : result.reason;
        target.version++;
        target.edgeProbe = {
          state: ok ? domOnly ? "DOM_ONLY" : "MATCHED" : "FAILED",
          httpMs: result.http_ms,
          ttfbMs: result.ttfb_ms,
          tlsMs: result.tls_ms,
          bridgeWaitMs: end - probeStart,
          httpStatus: result.status,
          detail: result.reason
        };
        if (ok) target.armedAtMs = epoch();
      },
      { activeOnly: true, cloneTabKey: key }
    );
    const pushExt = (stage, durationMs) => {
      if (durationMs === void 0) return;
      armTimings.push({ runId: run.runId, stage, bucket: "external", durationMs, timestampMs: end, ok });
    };
    pushExt("edge_bridge_wait", end - probeStart);
    pushExt("edge_http_probe", result.http_ms);
    pushExt("edge_ttfb", result.ttfb_ms);
    pushExt("edge_tls", result.tls_ms);
    if (result.http_ms !== void 0) {
      pushExt("bridge_overhead", Math.max(0, end - probeStart - result.http_ms));
    }
    ready = prepared.activeRuns[key];
    if (ready?.runId !== run.runId || ready.phase !== "ARMED") {
      appendTimings(armTimings);
      void flushTimings();
      return { ok: false, error: ready?.statusMessage ?? "Arming canceled." };
    }
  }
  armTimings.push({
    runId: run.runId,
    stage: "armed",
    bucket: "extension",
    timestampMs: ready.armedAtMs ?? epoch(),
    durationMs: (ready.armedAtMs ?? epoch()) - started,
    ok: true
  });
  appendTimings(armTimings);
  const response = await dispatch(tabId, { type: "SW_COMMAND", command: "EXECUTE_STEP", run: ready });
  if (!response.ok) return response;
  const latest = await loadStore();
  return { ok: true, activeRun: latest.activeRuns[key] };
}
async function control({ tabId, command, payload }) {
  if (command === "START") return arm(tabId, payload, false);
  if (command === "ARM") return arm(tabId, payload, true);
  const key = String(tabId);
  const coldWrite = command === "STOP";
  const store = await updateStore(
    (draft) => {
      const run2 = draft.activeRuns[key];
      if (!run2) throw new Error("No active run.");
      if (command === "STOP") {
        if (run2.phase !== "COMPLETED" && hasReservationRisk(run2)) {
          reconcile(run2, "Verify the outcome before starting another booking.");
          run2.version++;
          return;
        }
        if (run2.phase !== "COMPLETED") {
          run2.phase = "STOPPED";
          run2.pendingActionKey = null;
          draft.runHistory.unshift(run2);
        }
        delete draft.activeRuns[key];
        return;
      }
      if (["COMPLETED", "RECONCILING", "HUMAN_CONTROL"].includes(run2.phase) || run2.pendingActionKey) {
        throw new Error("This run requires review.");
      }
      run2.version++;
      run2.updatedAtIso = (/* @__PURE__ */ new Date()).toISOString();
      if (command === "TAKE_OVER") {
        run2.phase = "HUMAN_CONTROL";
        run2.statusMessage = "User took control of the booking tab.";
      } else if (command === "PAUSE") {
        run2.phase = "PAUSED";
        run2.statusMessage = "Paused by user.";
      } else if (command === "RESUME") {
        if (run2.edgeProbe?.state === "FAILED" || !run2.armedAtMs || run2.candidateShows.length || (run2.cooldownUntilMs ?? 0) > Date.now()) {
          throw new Error("Check the listing, screening or cooldown first.");
        }
        run2.phase = run2.event ? "RUNNING" : "ARMED";
      } else if (command === "SELECT_SHOW" && run2.candidateShows.length) {
        const chosen = run2.candidateShows.find((s) => s.id === payload?.showId);
        if (!chosen || !run2.event || run2.event.status === "verified" && run2.event.showId !== chosen.id) {
          throw new Error("Choose the screening with verified availability.");
        }
        if (chosen.id !== run2.event.showId) run2.event = listingEvent(chosen, Date.now());
        run2.confirmedShowId = chosen.id;
        run2.phase = "RUNNING";
        if (run2.approvalSinceMs) {
          appendTimings([
            {
              runId: run2.runId,
              stage: "human_wait",
              bucket: "human",
              timestampMs: epoch(),
              durationMs: Date.now() - run2.approvalSinceMs,
              ok: true,
              note: "screen choice"
            }
          ]);
          delete run2.approvalSinceMs;
        }
      } else if (run2.phase !== "RUNNING") {
        throw new Error("Resume the run first.");
      }
    },
    coldWrite ? false : { activeOnly: true, cloneTabKey: key }
  );
  const run = store.activeRuns[key];
  const next = command === "SELECT_SHOW" || command === "ACCEPT_SUGGESTION" || command === "SKIP_FOOD" ? command : "REFRESH_STATE";
  const response = await dispatch(tabId, { type: "SW_COMMAND", command: run ? next : "STOP", run });
  if (command === "STOP") void flushTimings();
  if (!response.ok && run) return response;
  const latest = await loadStore();
  return { ok: true, activeRun: latest.activeRuns[key] ?? null };
}
async function processPage(msg, sender) {
  const tabId = sender.tab?.id;
  if (tabId === void 0 || sender.frameId !== 0) return { ok: false };
  const key = String(tabId);
  let action;
  let accepted = false;
  let notifyEnabled = false;
  let shouldDeliver = false;
  let shouldFlush = false;
  const store = await updateStore(
    (draft) => {
      const run2 = draft.activeRuns[key];
      const matchesEventClaim = Boolean(
        msg.event && run2?.pendingActionKey === `${EVENT_CLAIM_PREFIX}${msg.event.eventId}`
      );
      if (!run2 || run2.runId !== msg.runId || run2.version !== msg.version || ["COMPLETED", "RECONCILING", "HUMAN_CONTROL"].includes(run2.phase) || run2.pendingActionKey && !matchesEventClaim) {
        return false;
      }
      const wish = run2.preset ?? draft.wishes.find((item) => item.id === run2.wishId);
      if (!wish || msg.state.platform !== wish.platform || !validateOriginForWish(msg.state.url, wish).ok || new URL(msg.state.url).origin !== new URL(run2.listingUrl ?? run2.pageUrl).origin) {
        return false;
      }
      if (matchesEventClaim) {
        run2.pendingActionKey = null;
      }
      action = advanceRun(run2, wish, msg, draft.settings.autoAdvanceSimulator, {
        autoAdvanceLive: draft.settings.autoAdvanceLive,
        autoAcceptTermsLive: run2.liveConsent?.terms === true,
        autoContinueContactLive: run2.liveConsent?.contact === true
      });
      notifyEnabled = draft.settings.desktopNotifications;
      accepted = true;
      if (run2.handoffReady && (run2.mode === "SIMULATOR" || /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(draft.settings.deckOrigin))) {
        shouldDeliver = true;
      }
      if (run2.pageKind === "CHECKOUT" || run2.phase === "RECONCILING" || run2.phase === "WAITING_USER" || run2.phase === "HUMAN_CONTROL") {
        shouldFlush = true;
      }
    },
    { activeOnly: true, cloneTabKey: key }
  );
  const run = store.activeRuns[key];
  if (!accepted) return { ok: false, run, error: "Run changed before the action." };
  appendTimings(msg.events);
  if (run.pageKind === "TERMS" && run.phase === "WAITING_USER") {
    void notifyUser("bmw-terms-" + run.runId, "Approval required", "Review cinema terms directly on the page.", notifyEnabled);
  }
  if (run.pageKind === "CHECKOUT" && run.phase === "HUMAN_CONTROL" || run.phase === "WAITING_USER" || run.phase === "RECONCILING") {
    void chrome.tabs.update(tabId, { active: true }).then((tab) => {
      if (tab?.windowId !== void 0 && chrome.windows?.update) {
        return chrome.windows.update(tab.windowId, { focused: true });
      }
    }).catch(() => {
    });
  }
  if (run.handoffReady) {
    void notifyUser(
      "bmw-checkout-" + run.runId,
      "Payment ready",
      "Review seats and the total, then pay in the original tab.",
      notifyEnabled
    );
  }
  if (shouldDeliver) {
    void deliver(tabId, run.runId);
  } else if (shouldFlush) {
    void flushTimings();
  }
  return { ok: true, run, action };
}
async function deliver(tabId, expectedId) {
  const key = String(tabId);
  const claimed = await updateStore(
    (draft) => {
      const run2 = draft.activeRuns[key];
      if (!run2 || expectedId && expectedId !== run2.runId || run2.phase !== "HUMAN_CONTROL" || run2.pageKind !== "CHECKOUT" || run2.handoffReady === false || run2.handoff.status !== "IDLE" || run2.handoff.emittedOnce) {
        throw new Error("Handoff unavailable or already attempted.");
      }
      run2.handoff.status = "SENDING";
      run2.version++;
    },
    { activeOnly: true, cloneTabKey: key }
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
    { activeOnly: true, cloneTabKey: key }
  );
  const end = epoch();
  appendTimings([
    {
      runId: run.runId,
      stage: "handoff_emit",
      bucket: "external",
      durationMs: end - start,
      timestampMs: end,
      ok: handoff.status === "SENT",
      note: handoff.status
    }
  ]);
  void flushTimings();
  return { ok: handoff.status === "SENT", handoff, activeRun: updated.activeRuns[key] };
}
//# sourceMappingURL=background.js.map
