"""Disposable research prototype: deterministic availability delta detector.

Separate from production extension/ code. Zero network calls.
Implements strict comparability, staleness, idempotency, sequencing,
layout-change invalidation, and single-active-booking-run coordination.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import re
from typing import Optional


def normalize_text(value: str | None) -> str:
    return " ".join((value or "").split()).casefold()


def normalize_time_24h(value: str | None) -> str:
    if not value:
        return ""
    raw = value.strip().upper()
    m24 = re.fullmatch(r"(\d{1,2}):(\d{2})", raw)
    if m24:
        hh, mm = int(m24.group(1)), int(m24.group(2))
        if 0 <= hh <= 23 and 0 <= mm <= 59:
            return f"{hh:02d}:{mm:02d}"
    m12 = re.fullmatch(r"0?(\d{1,2}):(\d{2})\s*(AM|PM)", raw)
    if m12:
        hh, mm, mer = int(m12.group(1)), int(m12.group(2)), m12.group(3)
        if 1 <= hh <= 12 and 0 <= mm <= 59:
            if mer == "AM":
                hh = 0 if hh == 12 else hh
            else:
                hh = 12 if hh == 12 else hh + 12
            return f"{hh:02d}:{mm:02d}"
    return ""


def parse_iso_utc(iso_str: str | None) -> Optional[datetime]:
    if not iso_str:
        return None
    s = iso_str.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def compute_layout_fingerprint(seat_layout_ids: list[str] | tuple[str, ...] | None) -> Optional[str]:
    if seat_layout_ids is None:
        return None
    canonical = ",".join(sorted({s.strip().upper() for s in seat_layout_ids if s.strip()}))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


@dataclass(frozen=True)
class WatchPreset:
    preset_id: str
    platform: str
    city: str
    movie_title: str  # "" matches any movie
    venues_ranked: tuple[str, ...]
    date: str  # YYYY-MM-DD or ""
    time_from: str  # HH:MM or ""
    time_to: str  # HH:MM or ""
    exact_time: str  # HH:MM or ""
    language: str
    format: str
    quantity: int
    budget_paise: int
    min_available_seats: int = 1
    min_newly_available_seats: int = 1
    require_contiguous_verified: bool = False


@dataclass(frozen=True)
class Snapshot:
    event_id: str
    sequence: int
    source_type: str
    platform: str
    city: str
    venue_id: str
    venue_name: str
    branch: str
    movie_id: str
    movie_title: str
    screening_id: str
    date: str
    time_text: str
    language: Optional[str]
    format: Optional[str]
    screen_label: Optional[str]
    observed_at_iso: str
    source_timestamp_iso: Optional[str]
    max_age_ms: int
    verification_state: str  # VERIFIED | PARTIAL_LISTING_ONLY | UNVERIFIED_LOADING | CONFLICT | ACCESS_DENIED | RATE_LIMITED | UNKNOWN
    show_status: str  # SELECTABLE | FAST_FILLING | ALMOST_FULL | SOLD_OUT | AWAITING_SALES | COMING_SOON | UNAVAILABLE | UNKNOWN
    available_count: Optional[int] = None
    available_seat_ids: Optional[frozenset[str]] = None
    layout_seat_ids: Optional[tuple[str, ...]] = None
    layout_fingerprint: Optional[str] = None
    contiguous_block_verified: Optional[bool] = None
    price_min_paise: Optional[int] = None
    listing_url: Optional[str] = None
    show_url: Optional[str] = None
    release_cause: str = "UNKNOWN"
    http_status: Optional[int] = None
    retry_after_seconds: Optional[int] = None

    def dedup_key(self) -> str:
        t24 = normalize_time_24h(self.time_text)
        # Canonical screening identity across sources uses stable screening_id if available,
        # otherwise falls back to venue|date|time|language|format|screen.
        scr = normalize_text(self.screening_id) or (
            f"{self.date}:{t24}:{normalize_text(self.language)}:{normalize_text(self.format)}:{normalize_text(self.screen_label)}"
        )
        return "|".join([
            normalize_text(self.platform),
            normalize_text(self.city),
            normalize_text(self.venue_id or self.venue_name),
            scr,
        ])

    def effective_layout_fp(self) -> Optional[str]:
        if self.layout_fingerprint:
            return self.layout_fingerprint
        return compute_layout_fingerprint(self.layout_seat_ids)


SELECTABLE_STATUSES = {"SELECTABLE", "FAST_FILLING", "ALMOST_FULL"}
UNAVAILABLE_STATUSES = {"SOLD_OUT", "AWAITING_SALES", "COMING_SOON", "UNAVAILABLE"}


def venue_priority(snap: Snapshot, preset: WatchPreset) -> Optional[int]:
    if not preset.venues_ranked:
        return 0
    hay = normalize_text(f"{snap.venue_id} {snap.venue_name} {snap.branch}")
    for idx, needle in enumerate(preset.venues_ranked):
        if normalize_text(needle) in hay:
            return idx
    return None


def time_in_window(time_text: str, preset: WatchPreset) -> bool:
    t = normalize_time_24h(time_text)
    if not t:
        return False
    start = normalize_time_24h(preset.time_from)
    end = normalize_time_24h(preset.time_to)
    exact = normalize_time_24h(preset.exact_time)
    if start or end:
        if start and end and start > end:
            # Overnight inclusive window (e.g., 23:30 .. 01:30)
            return t >= start or t <= end
        if start and t < start:
            return False
        if end and t > end:
            return False
        return True
    if exact:
        return t == exact
    return True


def matches_preset_identity(snap: Snapshot, preset: WatchPreset) -> tuple[bool, Optional[int], str]:
    if normalize_text(snap.platform) != normalize_text(preset.platform):
        return False, None, "Platform mismatch"
    if preset.city and normalize_text(snap.city) != normalize_text(preset.city):
        return False, None, "City mismatch"
    v_prio = venue_priority(snap, preset)
    if v_prio is None:
        return False, None, "Venue not in preset list"
    if preset.movie_title:
        mt = normalize_text(snap.movie_title)
        pt = normalize_text(preset.movie_title)
        if not mt or (pt not in mt and mt not in pt):
            return False, None, "Movie mismatch"
    if preset.date and snap.date != preset.date:
        return False, None, "Date mismatch"
    if not time_in_window(snap.time_text, preset):
        return False, None, "Showtime outside preset window"
    if preset.language and snap.language and normalize_text(preset.language) not in normalize_text(snap.language):
        return False, None, "Language mismatch"
    if preset.format and snap.format:
        pf = normalize_text(preset.format)
        sf = normalize_text(snap.format)
        if pf not in sf and sf not in pf:
            return False, None, "Format mismatch"
    if snap.price_min_paise is not None and preset.budget_paise > 0:
        if snap.price_min_paise * preset.quantity > preset.budget_paise:
            return False, v_prio, "Minimum price exceeds budget"
    return True, v_prio, "Matches preset identity"


@dataclass
class TrackedState:
    last_sequence: int
    last_event_id: str
    last_verified_snapshot: Optional[Snapshot] = None
    last_any_show_status: Optional[str] = None
    last_layout_fp: Optional[str] = None


@dataclass
class ActiveClaim:
    preset_id: str
    dedup_key: str
    venue_priority: int
    event_id: str


@dataclass
class DetectorResult:
    disposition: str  # EMIT | DROP_DUPLICATE | DROP_OUT_OF_ORDER | BASELINE_RECORDED | IGNORED_NO_CHANGE | SUPPRESSED_BY_ACTIVE_RUN
    event: Optional[dict] = None
    reason: str = ""


class AvailabilityDetector:
    def __init__(self, preset: WatchPreset):
        self.preset = preset
        self.seen_event_ids: set[str] = set()
        self.per_source_seq: dict[tuple[str, str], int] = {}
        self.canonical_state: dict[str, TrackedState] = {}
        self.active_claim: Optional[ActiveClaim] = None

    def clear_active_claim(self, dedup_key: Optional[str] = None) -> None:
        if self.active_claim is None:
            return
        if dedup_key is None or self.active_claim.dedup_key == dedup_key:
            self.active_claim = None

    def process(self, snap: Snapshot, now_iso: str) -> DetectorResult:
        # 1. Idempotency deduplication by event_id
        if snap.event_id in self.seen_event_ids:
            return DetectorResult("DROP_DUPLICATE", reason=f"Duplicate event_id {snap.event_id}")
        self.seen_event_ids.add(snap.event_id)

        dkey = snap.dedup_key()
        src_key = (snap.source_type, dkey)

        # 2. Monotonic sequence check per (source_type, dedup_key)
        prev_seq = self.per_source_seq.get(src_key, 0)
        if snap.sequence <= prev_seq:
            return DetectorResult(
                "DROP_OUT_OF_ORDER",
                reason=f"Sequence {snap.sequence} <= last seen {prev_seq} for {src_key}",
            )
        self.per_source_seq[src_key] = snap.sequence

        # 3. Freshness computation (use authoritative source timestamp when available, else observed_at)
        now_dt = parse_iso_utc(now_iso)
        ref_iso = snap.source_timestamp_iso or snap.observed_at_iso
        ref_dt = parse_iso_utc(ref_iso)
        freshness = "UNKNOWN"
        if now_dt is not None and ref_dt is not None:
            age_ms = (now_dt - ref_dt).total_seconds() * 1000.0
            if age_ms < -5000:
                freshness = "UNKNOWN"
            elif age_ms > snap.max_age_ms:
                freshness = "STALE"
            else:
                freshness = "FRESH"

        matched, v_prio, match_reason = matches_preset_identity(snap, self.preset)
        state = self.canonical_state.get(dkey)
        prior_snap = state.last_verified_snapshot if state else None
        prior_event_id = state.last_event_id if state else None
        prior_status = state.last_any_show_status if state else None
        curr_layout_fp = snap.effective_layout_fp()

        # 4. Handle terminal/error/loading/stale/conflict states first — never infer availability.
        if snap.verification_state in ("ACCESS_DENIED", "RATE_LIMITED"):
            evt = self._build_event(
                snap, dkey, prior_event_id, "SOURCE_STATUS", freshness,
                matched, v_prio, match_reason, False, True,
                prev_status=prior_status,
                verification_state=snap.verification_state,
                unknown_fields=["availableSeatIds", "newlyAvailableSeatIds", "availableCount"],
            )
            return DetectorResult("EMIT", event=evt, reason=f"Source status: {snap.verification_state}")

        if snap.verification_state == "CONFLICT":
            self.clear_active_claim(dkey)
            evt = self._build_event(
                snap, dkey, prior_event_id, "CONFLICT_DETECTED", freshness,
                matched, v_prio, match_reason, False, True,
                prev_status=prior_status,
                verification_state="CONFLICT",
                unknown_fields=["availableSeatIds", "newlyAvailableSeatIds", "releaseCause"],
            )
            return DetectorResult("EMIT", event=evt, reason="Explicit server conflict; refresh required.")

        if freshness != "FRESH":
            evt = self._build_event(
                snap, dkey, prior_event_id, "SNAPSHOT_INVALIDATED", freshness,
                matched, v_prio, match_reason, False, True,
                prev_status=prior_status,
                verification_state="STALE" if freshness == "STALE" else "UNKNOWN",
                unknown_fields=["newlyAvailableSeatIds", "countDelta", "releaseCause"],
            )
            return DetectorResult("EMIT", event=evt, reason=f"Snapshot freshness is {freshness}.")

        if snap.verification_state in ("UNVERIFIED_LOADING", "UNKNOWN"):
            evt = self._build_event(
                snap, dkey, prior_event_id, "SNAPSHOT_INVALIDATED", freshness,
                matched, v_prio, match_reason, False, True,
                prev_status=prior_status,
                verification_state=snap.verification_state,
                unknown_fields=["availableCount", "availableSeatIds", "newlyAvailableSeatIds", "releaseCause"],
            )
            return DetectorResult("EMIT", event=evt, reason=f"Unverified inventory state: {snap.verification_state}.")

        # 5. Layout change check: never subtract seat IDs across different layout fingerprints.
        if (
            prior_snap is not None
            and curr_layout_fp is not None
            and prior_snap.effective_layout_fp() is not None
            and curr_layout_fp != prior_snap.effective_layout_fp()
        ):
            self.canonical_state[dkey] = TrackedState(
                last_sequence=snap.sequence,
                last_event_id=snap.event_id,
                last_verified_snapshot=snap if snap.verification_state == "VERIFIED" else None,
                last_any_show_status=snap.show_status,
                last_layout_fp=curr_layout_fp,
            )
            evt = self._build_event(
                snap, dkey, prior_event_id, "SNAPSHOT_INVALIDATED", freshness,
                matched, v_prio, "Seat layout changed; prior delta invalidated and baseline reset.",
                False, True,
                prev_status=prior_status,
                verification_state="LAYOUT_CHANGED",
                unknown_fields=["newlyAvailableSeatIds", "countDelta", "releaseCause"],
            )
            return DetectorResult("EMIT", event=evt, reason="Layout fingerprint changed.")

        # 6. Compute transitions strictly from comparable states.
        event_type: Optional[str] = None
        prev_count: Optional[int] = prior_snap.available_count if prior_snap else None
        curr_count: Optional[int] = snap.available_count
        count_delta: Optional[int] = None
        newly_available_ids: Optional[list[str]] = None
        unknown_fields: list[str] = []
        requires_seat_map_check = True
        threshold_met = False

        if snap.release_cause == "UNKNOWN":
            unknown_fields.append("releaseCause")

        is_first_sighting = state is None
        became_selectable = (
            prior_status in UNAVAILABLE_STATUSES
            and snap.show_status in SELECTABLE_STATUSES
        )

        # Case A: Comparable verified seat-ID snapshots
        if (
            snap.verification_state == "VERIFIED"
            and snap.available_seat_ids is not None
            and prior_snap is not None
            and prior_snap.verification_state == "VERIFIED"
            and prior_snap.available_seat_ids is not None
            and curr_layout_fp is not None
            and curr_layout_fp == prior_snap.effective_layout_fp()
        ):
            curr_count = len(snap.available_seat_ids)
            prev_count = len(prior_snap.available_seat_ids)
            count_delta = curr_count - prev_count
            added = sorted(snap.available_seat_ids - prior_snap.available_seat_ids)
            newly_available_ids = added
            requires_seat_map_check = not bool(snap.contiguous_block_verified) if self.preset.require_contiguous_verified else False

            if added:
                event_type = "SEATS_NEWLY_AVAILABLE"
                threshold_met = (
                    matched
                    and curr_count >= max(self.preset.quantity, self.preset.min_available_seats)
                    and len(added) >= self.preset.min_newly_available_seats
                    and (not self.preset.require_contiguous_verified or snap.contiguous_block_verified is True)
                )
            elif became_selectable:
                event_type = "SHOW_SELECTABLE"
                threshold_met = matched and curr_count >= max(self.preset.quantity, self.preset.min_available_seats)

        # Case B: Comparable authoritative counts only (no seat IDs)
        elif (
            snap.verification_state == "VERIFIED"
            and snap.available_seat_ids is None
            and snap.available_count is not None
            and prior_snap is not None
            and prior_snap.available_count is not None
        ):
            unknown_fields.extend(["availableSeatIds", "newlyAvailableSeatIds"])
            count_delta = snap.available_count - prior_snap.available_count
            requires_seat_map_check = True
            if count_delta > 0:
                event_type = "COUNT_CHANGED"
                threshold_met = (
                    matched
                    and snap.available_count >= max(self.preset.quantity, self.preset.min_available_seats)
                    and count_delta >= self.preset.min_newly_available_seats
                    and not self.preset.require_contiguous_verified
                )
            elif became_selectable:
                event_type = "SHOW_SELECTABLE"
                threshold_met = matched and snap.available_count >= max(self.preset.quantity, self.preset.min_available_seats)

        # Case C: Newly published show or unavailable -> selectable on listing-only / first verified snapshot
        elif is_first_sighting:
            if snap.available_seat_ids is None:
                unknown_fields.extend(["availableSeatIds", "newlyAvailableSeatIds"])
            else:
                curr_count = len(snap.available_seat_ids)
            if curr_count is None:
                unknown_fields.append("availableCount")
            if snap.show_status in SELECTABLE_STATUSES:
                event_type = "NEW_SHOW"
                if snap.verification_state == "PARTIAL_LISTING_ONLY":
                    requires_seat_map_check = True
                    # Partial listing never proves seat quantity or contiguity.
                    threshold_met = matched and not self.preset.require_contiguous_verified and self.preset.min_available_seats <= 1
                else:
                    requires_seat_map_check = not bool(snap.contiguous_block_verified) if self.preset.require_contiguous_verified else False
                    threshold_met = matched and (curr_count is not None and curr_count >= max(self.preset.quantity, self.preset.min_available_seats))
            else:
                # Record baseline without false trigger.
                self._update_state(dkey, snap, curr_layout_fp)
                return DetectorResult("BASELINE_RECORDED", reason=f"Recorded initial non-selectable show ({snap.show_status}).")

        elif became_selectable:
            event_type = "SHOW_SELECTABLE"
            if snap.available_seat_ids is None:
                unknown_fields.extend(["availableSeatIds", "newlyAvailableSeatIds"])
            if curr_count is None:
                unknown_fields.append("availableCount")
            requires_seat_map_check = True
            threshold_met = matched and (
                snap.verification_state == "PARTIAL_LISTING_ONLY"
                and not self.preset.require_contiguous_verified
                and self.preset.min_available_seats <= 1
            )

        # Update canonical state after computing diff
        self._update_state(dkey, snap, curr_layout_fp)

        if event_type is None:
            return DetectorResult("IGNORED_NO_CHANGE", reason="No qualifying availability increase or show transition.")

        # 7. Enforce single active booking run across branches / duplicate feeds.
        if threshold_met and matched and v_prio is not None:
            if self.active_claim is not None and self.active_claim.dedup_key != dkey:
                # Do not launch a parallel reservation/queue entry while one attempt is active.
                evt = self._build_event(
                    snap, dkey, prior_event_id, event_type, freshness,
                    matched, v_prio, f"{match_reason}; suppressed because active run exists for {self.active_claim.dedup_key}",
                    False, requires_seat_map_check,
                    prev_status=prior_status,
                    prev_count=prev_count,
                    curr_count=curr_count,
                    count_delta=count_delta,
                    newly_available_ids=newly_available_ids,
                    unknown_fields=sorted(set(unknown_fields)),
                )
                return DetectorResult("SUPPRESSED_BY_ACTIVE_RUN", event=evt, reason="Another branch/show already holds the active booking claim.")
            if self.active_claim is None:
                self.active_claim = ActiveClaim(self.preset.preset_id, dkey, v_prio, snap.event_id)

        evt = self._build_event(
            snap, dkey, prior_event_id, event_type, freshness,
            matched, v_prio, match_reason,
            threshold_met, requires_seat_map_check,
            prev_status=prior_status,
            prev_count=prev_count,
            curr_count=curr_count,
            count_delta=count_delta,
            newly_available_ids=newly_available_ids,
            unknown_fields=sorted(set(unknown_fields)),
        )
        return DetectorResult("EMIT", event=evt, reason=f"{event_type} (matched={matched}, threshold_met={threshold_met})")

    def _update_state(self, dkey: str, snap: Snapshot, layout_fp: Optional[str]) -> None:
        prev = self.canonical_state.get(dkey)
        self.canonical_state[dkey] = TrackedState(
            last_sequence=snap.sequence,
            last_event_id=snap.event_id,
            last_verified_snapshot=snap if snap.verification_state == "VERIFIED" else (prev.last_verified_snapshot if prev else None),
            last_any_show_status=snap.show_status,
            last_layout_fp=layout_fp or (prev.last_layout_fp if prev else None),
        )

    def _build_event(
        self,
        snap: Snapshot,
        dkey: str,
        prior_event_id: Optional[str],
        event_type: str,
        freshness: str,
        matched: bool,
        v_prio: Optional[int],
        match_reason: str,
        threshold_met: bool,
        requires_seat_map_check: bool,
        prev_status: Optional[str] = None,
        verification_state: Optional[str] = None,
        prev_count: Optional[int] = None,
        curr_count: Optional[int] = None,
        count_delta: Optional[int] = None,
        newly_available_ids: Optional[list[str]] = None,
        unknown_fields: Optional[list[str]] = None,
    ) -> dict:
        return {
            "schemaVersion": 1,
            "eventId": snap.event_id,
            "dedupKey": dkey,
            "sequence": snap.sequence,
            "priorEventId": prior_event_id,
            "eventType": event_type,
            "sourceType": snap.source_type,
            "sourceTimestampIso": snap.source_timestamp_iso,
            "observedAtIso": snap.observed_at_iso,
            "freshness": freshness,
            "maxAgeMs": snap.max_age_ms,
            "platform": snap.platform,
            "city": snap.city,
            "venue": {
                "venueId": snap.venue_id or None,
                "name": snap.venue_name,
                "branch": snap.branch or None,
            },
            "movie": {
                "movieId": snap.movie_id or None,
                "title": snap.movie_title,
            },
            "screening": {
                "screeningId": snap.screening_id or None,
                "date": snap.date,
                "timeText": snap.time_text,
                "time24h": normalize_time_24h(snap.time_text),
                "language": snap.language,
                "format": snap.format,
                "screenLabel": snap.screen_label,
                "layoutFingerprint": snap.effective_layout_fp(),
            },
            "availability": {
                "verificationState": verification_state or snap.verification_state,
                "showStatus": snap.show_status,
                "previousShowStatus": prev_status,
                "previousAvailableCount": prev_count,
                "currentAvailableCount": curr_count,
                "countDelta": count_delta,
                "availableSeatIds": sorted(snap.available_seat_ids) if snap.available_seat_ids is not None else None,
                "newlyAvailableSeatIds": newly_available_ids,
                "releaseCause": snap.release_cause,
                "contiguousBlockVerified": snap.contiguous_block_verified,
                "priceMinPaise": snap.price_min_paise,
                "feesIncluded": False,
                "unknownFields": unknown_fields or [],
                "retryAfterSeconds": snap.retry_after_seconds,
                "httpStatus": snap.http_status,
            },
            "presetMatch": {
                "presetId": self.preset.preset_id,
                "matched": matched,
                "venuePriorityIndex": v_prio,
                "ambiguousShowCount": 1 if matched else 0,
                "thresholdMet": threshold_met,
                "requiresSeatMapCheck": requires_seat_map_check,
                "reason": match_reason,
            },
            "officialRef": {
                "listingUrl": snap.listing_url,
                "showUrl": snap.show_url,
                "externalId": snap.screening_id or None,
            },
            "holdClaimed": False,
        }
