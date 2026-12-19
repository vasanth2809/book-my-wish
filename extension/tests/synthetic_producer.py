"""Deterministic synthetic availability-event producer for Astra tests & benchmarks.

Produces both compact internal AvailabilityEvent payloads and full Helium
AvailabilityEvent v1 envelopes matching docs/helium/research/availability_schema.json.
"""

from datetime import datetime, timezone
import json


def iso_utc(epoch_ms: float) -> str:
    return datetime.fromtimestamp(epoch_ms / 1000.0, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def make_compact_event(
    show: dict,
    *,
    event_id: str | None = None,
    sequence: int = 1,
    observed_at_ms: float | None = None,
    max_age_ms: int = 5000,
    status: str = "verified",
    seat_ids: list[str] | None = None,
    available_count: int | None = None,
    newly_available: int | None = None,
    freshness: str = "FRESH",
    source: str = "synthetic",
) -> dict:
    now_ms = observed_at_ms if observed_at_ms is not None else datetime.now(timezone.utc).timestamp() * 1000.0
    if status == "verified":
        resolved_seats = list(seat_ids) if seat_ids is not None else None
        resolved_count = available_count if available_count is not None else (len(resolved_seats) if resolved_seats is not None else None)
        resolved_delta = newly_available if newly_available is not None else (len(resolved_seats) if resolved_seats is not None else None)
    else:
        resolved_seats = None
        resolved_count = None
        resolved_delta = None
    city = show.get("city") or "Hyderabad"
    venue = show["venue"]
    venue_id = show.get("venueId") or None
    return {
        "eventId": event_id or f"syn-{show['id']}-{sequence}-{int(now_ms)}",
        "dedupKey": f"simulator|{city.lower()}|{(venue_id or venue).lower()}|{show['id']}",
        "sequence": sequence,
        "source": source,
        "sourceType": "SYNTHETIC_SIMULATOR" if source == "synthetic" else "APPROVED_PUSH_FEED",
        "observedAtMs": now_ms,
        "expiresAtMs": now_ms + max_age_ms,
        "freshness": freshness,
        "showId": show["id"],
        "title": show["title"],
        "venue": venue,
        "branch": show.get("branch") or None,
        "venueId": venue_id,
        "city": city,
        "date": show.get("date") or None,
        "timeText": show["timeText"],
        "language": show.get("language") or None,
        "format": show.get("format") or None,
        "status": status,
        "seatIds": resolved_seats,
        "availableCount": resolved_count,
        "newlyAvailable": resolved_delta,
        "holdClaimed": False,
    }


def make_helium_v1_event(
    show: dict,
    preset_id: str,
    *,
    event_id: str | None = None,
    sequence: int = 1,
    observed_at_ms: float | None = None,
    max_age_ms: int = 5000,
    time_24h: str = "19:00",
    source_type: str = "SYNTHETIC_SIMULATOR",
    verification_state: str = "VERIFIED",
    show_status: str = "SELECTABLE",
    available_seat_ids: list[str] | None = None,
    newly_available_seat_ids: list[str] | None = None,
    current_available_count: int | None = None,
    count_delta: int | None = None,
    freshness: str = "FRESH",
    hold_claimed: bool = False,
) -> dict:
    now_ms = observed_at_ms if observed_at_ms is not None else datetime.now(timezone.utc).timestamp() * 1000.0
    city = show.get("city") or "Hyderabad"
    venue = show["venue"]
    venue_id = show.get("venueId") or None
    seats = available_seat_ids if available_seat_ids is not None else (["G7", "G8"] if verification_state == "VERIFIED" else None)
    new_seats = newly_available_seat_ids if newly_available_seat_ids is not None else seats
    cur_count = current_available_count if current_available_count is not None else (len(seats) if seats is not None else None)
    delta = count_delta if count_delta is not None else (len(new_seats) if new_seats is not None else None)
    platform = "simulator" if source_type == "SYNTHETIC_SIMULATOR" else "bookmyshow"
    return {
        "schemaVersion": 1,
        "eventId": event_id or f"helium-{show['id']}-{sequence}-{int(now_ms)}",
        "dedupKey": f"{platform}|{city.lower()}|{(venue_id or venue).lower()}|{show['id']}",
        "sequence": sequence,
        "priorEventId": None,
        "eventType": "SEATS_NEWLY_AVAILABLE" if verification_state == "VERIFIED" else "SHOW_SELECTABLE",
        "sourceType": source_type,
        "sourceTimestampIso": iso_utc(now_ms),
        "observedAtIso": iso_utc(now_ms),
        "freshness": freshness,
        "maxAgeMs": max_age_ms,
        "platform": platform,
        "city": city,
        "venue": {
            "venueId": venue_id,
            "name": venue,
            "branch": show.get("branch") or None,
        },
        "movie": {
            "movieId": None,
            "title": show["title"],
        },
        "screening": {
            "screeningId": show["id"],
            "date": show.get("date") or "2027-01-10",
            "timeText": show["timeText"],
            "time24h": time_24h,
            "language": show.get("language") or None,
            "format": show.get("format") or None,
            "screenLabel": show.get("screenLabel") or None,
            "layoutFingerprint": "sim-layout-v1" if verification_state == "VERIFIED" else None,
        },
        "availability": {
            "verificationState": verification_state,
            "showStatus": show_status,
            "previousShowStatus": "AWAITING_SALES",
            "previousAvailableCount": 0,
            "currentAvailableCount": cur_count,
            "countDelta": delta,
            "availableSeatIds": seats,
            "newlyAvailableSeatIds": new_seats,
            "releaseCause": "RELEASED_BLOCK",
            "contiguousBlockVerified": True if verification_state == "VERIFIED" else None,
            "priceMinPaise": show.get("priceFromPaise"),
            "feesIncluded": False,
            "unknownFields": [],
        },
        "presetMatch": {
            "presetId": preset_id,
            "matched": True,
            "venuePriorityIndex": 0,
            "ambiguousShowCount": 1,
            "thresholdMet": verification_state == "VERIFIED",
            "requiresSeatMapCheck": verification_state != "VERIFIED",
            "reason": "Deterministic synthetic producer match.",
        },
        "officialRef": {
            "listingUrl": None,
            "showUrl": None,
            "externalId": show["id"],
        },
        "holdClaimed": hold_claimed,
    }


if __name__ == "__main__":
    sample_show = {
        "id": "amb-1900-s1",
        "title": "They Call Him OG",
        "venue": "AMB",
        "branch": "Gachibowli",
        "city": "Hyderabad",
        "date": "2027-01-10",
        "timeText": "7:00 PM",
        "screenLabel": "Screen 1",
        "language": "Telugu",
        "format": "2D",
    }
    print(json.dumps(make_helium_v1_event(sample_show, "wish-demo"), indent=2))
