"""Deterministic validation suite & local DOM observer gap probe.

Runs completely offline (in-memory fixtures + local Playwright set_content).
Never contacts BookMyShow or modifies production extension/ files.
"""

from __future__ import annotations

import json
import statistics
import time
from typing import Any

from detector import AvailabilityDetector, Snapshot, WatchPreset


def make_preset(**overrides: Any) -> WatchPreset:
    base = dict(
        preset_id="wish-hyderabad-demo",
        platform="simulator",
        city="Hyderabad",
        movie_title="They Call Him OG",
        venues_ranked=("AMBH", "AAAH", "ALLU", "PRAS"),
        date="2027-01-10",
        time_from="18:00",
        time_to="21:30",
        exact_time="",
        language="Telugu",
        format="2D",
        quantity=2,
        budget_paise=85000,
        min_available_seats=2,
        min_newly_available_seats=1,
        require_contiguous_verified=False,
    )
    base.update(overrides)
    return WatchPreset(**base)


def base_snap(**overrides: Any) -> Snapshot:
    base = dict(
        event_id="evt-001",
        sequence=1,
        source_type="SYNTHETIC_SIMULATOR",
        platform="simulator",
        city="Hyderabad",
        venue_id="AMBH",
        venue_name="AMB Cinemas",
        branch="Gachibowli",
        movie_id="ET000001",
        movie_title="They Call Him OG",
        screening_id="amb-1900-s1",
        date="2027-01-10",
        time_text="7:00 PM",
        language="Telugu",
        format="2D",
        screen_label="Screen 1",
        observed_at_iso="2026-12-19T06:40:00.000Z",
        source_timestamp_iso="2026-12-19T06:39:59.500Z",
        max_age_ms=10_000,
        verification_state="VERIFIED",
        show_status="SELECTABLE",
        listing_url="http://127.0.0.1:4177/listing",
        show_url="http://127.0.0.1:4177/seats?scenario=amb",
    )
    base.update(overrides)
    return Snapshot(**base)


def percentile(values: list[float], p: float) -> float:
    s = sorted(values)
    idx = min(len(s) - 1, max(0, int(round((p / 100.0) * (len(s) - 1)))))
    return s[idx]


def run_detector_fixtures() -> dict[str, Any]:
    now = "2026-12-19T06:40:00.200Z"
    results: list[dict[str, Any]] = []

    def check(name: str, cond: bool, detail: str) -> None:
        if not cond:
            raise AssertionError(f"FAIL [{name}]: {detail}")
        results.append({"case": name, "ok": True, "detail": detail})

    # 1. Matching new show inside preset window vs outside window
    det = AvailabilityDetector(make_preset())
    r_in = det.process(base_snap(event_id="e-in", screening_id="amb-1900-s1", time_text="7:00 PM", available_count=12), now)
    r_out = det.process(base_snap(event_id="e-out", screening_id="amb-2215-s1", time_text="10:15 PM", available_count=12), now)
    check(
        "new_show_window_match",
        r_in.disposition == "EMIT" and r_in.event["eventType"] == "NEW_SHOW" and r_in.event["presetMatch"]["matched"] is True and r_in.event["presetMatch"]["thresholdMet"] is True,
        f"7:00 PM emitted NEW_SHOW matched=True thresholdMet=True",
    )
    check(
        "new_show_outside_window",
        r_out.disposition == "EMIT" and r_out.event["eventType"] == "NEW_SHOW" and r_out.event["presetMatch"]["matched"] is False and r_out.event["presetMatch"]["thresholdMet"] is False,
        f"10:15 PM matched=False reason={r_out.event['presetMatch']['reason']}",
    )

    # 2. Overnight time window (23:30 to 01:30)
    det_ov = AvailabilityDetector(make_preset(time_from="23:30", time_to="01:30"))
    r_ov1 = det_ov.process(base_snap(event_id="e-ov1", screening_id="s-0045", time_text="12:45 AM", available_count=6), now)
    r_ov2 = det_ov.process(base_snap(event_id="e-ov2", screening_id="s-1900", time_text="7:00 PM", available_count=6), now)
    check(
        "overnight_window",
        r_ov1.event["presetMatch"]["matched"] is True and r_ov2.event["presetMatch"]["matched"] is False,
        "12:45 AM inside 23:30-01:30; 7:00 PM outside",
    )

    # 3. Sold out -> selectable transition
    det_so = AvailabilityDetector(make_preset())
    b_so = det_so.process(base_snap(event_id="so-1", sequence=1, show_status="SOLD_OUT", verification_state="PARTIAL_LISTING_ONLY", available_count=None), now)
    r_sel = det_so.process(base_snap(event_id="so-2", sequence=2, show_status="FAST_FILLING", verification_state="PARTIAL_LISTING_ONLY", available_count=None), now)
    check(
        "sold_out_to_selectable",
        b_so.disposition == "BASELINE_RECORDED" and r_sel.disposition == "EMIT" and r_sel.event["eventType"] == "SHOW_SELECTABLE" and r_sel.event["presetMatch"]["requiresSeatMapCheck"] is True and r_sel.event["presetMatch"]["thresholdMet"] is False,
        "PARTIAL_LISTING_ONLY flip triggers SHOW_SELECTABLE with requiresSeatMapCheck=True and thresholdMet=False (quantity 2 unverified)",
    )

    # 4. Known authoritative count increase (no seat IDs)
    det_cnt = AvailabilityDetector(make_preset())
    det_cnt.process(base_snap(event_id="c-1", sequence=1, show_status="SOLD_OUT", available_count=0), now)
    r_cnt = det_cnt.process(base_snap(event_id="c-2", sequence=2, show_status="SELECTABLE", available_count=3), now)
    check(
        "count_changed_only",
        r_cnt.disposition == "EMIT"
        and r_cnt.event["eventType"] == "COUNT_CHANGED"
        and r_cnt.event["availability"]["countDelta"] == 3
        and r_cnt.event["availability"]["newlyAvailableSeatIds"] is None
        and r_cnt.event["availability"]["releaseCause"] == "UNKNOWN"
        and "newlyAvailableSeatIds" in r_cnt.event["availability"]["unknownFields"]
        and r_cnt.event["presetMatch"]["requiresSeatMapCheck"] is True,
        "Count 0->3 emits COUNT_CHANGED, countDelta=3, seat IDs & releaseCause remain UNKNOWN",
    )

    # 5. Same-layout seat ID reopening (including previously unavailable block G5,G6)
    layout = tuple(f"{r}{n}" for r in ("G", "H") for n in range(1, 13))
    det_seat = AvailabilityDetector(make_preset(require_contiguous_verified=True))
    det_seat.process(
        base_snap(event_id="s-1", sequence=1, available_seat_ids=frozenset({"H1", "H2"}), layout_seat_ids=layout, contiguous_block_verified=True),
        now,
    )
    r_seat = det_seat.process(
        base_snap(event_id="s-2", sequence=2, available_seat_ids=frozenset({"H1", "H2", "G5", "G6"}), layout_seat_ids=layout, contiguous_block_verified=True),
        now,
    )
    check(
        "seat_ids_reopened",
        r_seat.event["eventType"] == "SEATS_NEWLY_AVAILABLE"
        and r_seat.event["availability"]["newlyAvailableSeatIds"] == ["G5", "G6"]
        and r_seat.event["availability"]["countDelta"] == 2
        and r_seat.event["presetMatch"]["thresholdMet"] is True
        and r_seat.event["presetMatch"]["requiresSeatMapCheck"] is False,
        "Exact set delta ['G5', 'G6'] computed on identical layout fingerprint",
    )

    # 6. Zero-net-count seat swap (H1 booked while G7 released; count delta == 0)
    r_swap = det_seat.process(
        base_snap(event_id="s-3", sequence=3, available_seat_ids=frozenset({"H2", "G5", "G6", "G7"}), layout_seat_ids=layout, contiguous_block_verified=True),
        now,
    )
    check(
        "zero_count_delta_seat_swap",
        r_swap.disposition == "EMIT"
        and r_swap.event["eventType"] == "SEATS_NEWLY_AVAILABLE"
        and r_swap.event["availability"]["countDelta"] == 0
        and r_swap.event["availability"]["newlyAvailableSeatIds"] == ["G7"],
        "Seat swap with countDelta=0 still detects newly available ['G7']",
    )

    # 7. Unverified loading screen ("Please wait, while we load the seats")
    r_load = det_seat.process(
        base_snap(event_id="s-load", sequence=4, verification_state="UNVERIFIED_LOADING", available_seat_ids=None, layout_seat_ids=None, available_count=None),
        now,
    )
    check(
        "loading_shell_rejected",
        r_load.event["eventType"] == "SNAPSHOT_INVALIDATED"
        and r_load.event["availability"]["verificationState"] == "UNVERIFIED_LOADING"
        and r_load.event["presetMatch"]["thresholdMet"] is False,
        "Loading shell never clears prior state or triggers false availability",
    )

    # 8. Changed seat layout invalidates delta and resets baseline
    alt_layout = tuple(f"{r}{n}" for r in ("A", "B", "C") for n in range(1, 10))
    r_layout = det_seat.process(
        base_snap(event_id="s-layout", sequence=5, available_seat_ids=frozenset({"A1", "A2"}), layout_seat_ids=alt_layout, contiguous_block_verified=True),
        now,
    )
    check(
        "layout_change_invalidates_delta",
        r_layout.event["eventType"] == "SNAPSHOT_INVALIDATED"
        and r_layout.event["availability"]["verificationState"] == "LAYOUT_CHANGED"
        and r_layout.event["availability"]["newlyAvailableSeatIds"] is None
        and r_layout.event["presetMatch"]["thresholdMet"] is False,
        "Changed layout fingerprint refuses set subtraction and resets baseline",
    )

    # 9. Duplicate event_id & delayed/out-of-order sequence
    r_dup = det_seat.process(base_snap(event_id="s-3", sequence=6), now)
    r_ooo = det_seat.process(base_snap(event_id="s-ooo", sequence=4), now)
    check("duplicate_dropped", r_dup.disposition == "DROP_DUPLICATE", "Repeated event_id s-3 dropped idempotently")
    check("out_of_order_dropped", r_ooo.disposition == "DROP_OUT_OF_ORDER", "Sequence 4 <= 5 dropped")

    # 10. Stale snapshot rejected
    r_stale = det_seat.process(
        base_snap(event_id="s-stale", sequence=7, source_timestamp_iso="2026-12-19T06:39:00.000Z", max_age_ms=10_000),
        now,
    )
    check(
        "stale_snapshot_flagged",
        r_stale.event["freshness"] == "STALE" and r_stale.event["eventType"] == "SNAPSHOT_INVALIDATED" and r_stale.event["presetMatch"]["thresholdMet"] is False,
        "60.2s old snapshot (>10s maxAgeMs) rejected as STALE",
    )

    # 11. Explicit server conflict clears active claim
    r_conf = det_seat.process(base_snap(event_id="s-conf", sequence=8, verification_state="CONFLICT"), now)
    check(
        "conflict_clears_claim",
        r_conf.event["eventType"] == "CONFLICT_DETECTED" and det_seat.active_claim is None,
        "CONFLICT_DETECTED released active claim for fresh retry",
    )

    # 12. Multi-branch priority & single-active-booking-run exclusivity
    det_multi = AvailabilityDetector(make_preset())
    r_amb = det_multi.process(base_snap(event_id="m-amb", sequence=1, venue_id="AMBH", venue_name="AMB Cinemas", screening_id="amb-1900", available_count=5), now)
    r_aaa = det_multi.process(base_snap(event_id="m-aaa", sequence=1, venue_id="AAAH", venue_name="AAA Cinemas", screening_id="aaa-1900", available_count=10), now)
    check(
        "multi_branch_single_active_claim",
        r_amb.disposition == "EMIT"
        and r_amb.event["presetMatch"]["thresholdMet"] is True
        and r_aaa.disposition == "SUPPRESSED_BY_ACTIVE_RUN"
        and r_aaa.event["presetMatch"]["thresholdMet"] is False
        and det_multi.active_claim.dedup_key == r_amb.event["dedupKey"],
        "Second branch suppressed while AMB booking claim is active (no parallel holds/queues)",
    )

    # 13. Cold + warm latency benchmark (1,000 seats, pure local Python)
    seats_1k = tuple(f"R{r:02d}S{c:02d}" for r in range(25) for c in range(40))
    prior_1k = frozenset(seats_1k[:200])
    curr_1k = frozenset(seats_1k[:205])
    bench_det = AvailabilityDetector(make_preset(require_contiguous_verified=True))
    t0 = time.perf_counter()
    bench_det.process(base_snap(event_id="b-cold", sequence=1, available_seat_ids=prior_1k, layout_seat_ids=seats_1k, contiguous_block_verified=True), now)
    cold_ms = (time.perf_counter() - t0) * 1000.0
    warm_samples: list[float] = []
    for i in range(1, 101):
        snap_set = curr_1k if i % 2 == 1 else prior_1k
        t1 = time.perf_counter()
        bench_det.process(base_snap(event_id=f"b-{i}", sequence=i + 1, available_seat_ids=snap_set, layout_seat_ids=seats_1k, contiguous_block_verified=True), now)
        warm_samples.append((time.perf_counter() - t1) * 1000.0)

    return {
        "passed": len(results),
        "cases": results,
        "latency_local_python_1000_seats": {
            "cold_first_snapshot_ms": round(cold_ms, 3),
            "warm_n": len(warm_samples),
            "warm_p50_ms": round(statistics.median(warm_samples), 3),
            "warm_p95_ms": round(percentile(warm_samples, 95), 3),
            "warm_p99_ms": round(percentile(warm_samples, 99), 3),
            "warm_max_ms": round(max(warm_samples), 3),
        },
        "example_seat_reopen_event": r_seat.event,
        "example_count_only_event": r_cnt.event,
    }


def run_dom_observer_gap_probe() -> dict[str, Any]:
    """Test the exact MutationObserver config from extension/src/content/observer.ts
    against a local synthetic HTML page in headless Playwright Chromium.
    Zero external network requests.
    """
    from playwright.sync_api import sync_playwright

    html = """<!doctype html>
    <html><body>
      <div id="listing">
        <a id="show-1" href="/movies/seat-layout/ET1/AMBH/1/20261220" class="sold-out" aria-label="7:00 PM Sold Out">7:00 PM</a>
      </div>
      <script>
        window.__fired = 0;
        window.__lastCallbackMs = null;
        window.__startMs = null;
        const observer = new MutationObserver((mutations) => {
          let relevant = false;
          for (const m of mutations) {
            const el = m.target instanceof Element ? m.target : m.target.parentElement;
            if (el && el.id === 'bmw-ext-status-banner') continue;
            if (el && el.closest('#bmw-ext-status-banner')) continue;
            if (m.type === 'attributes' && m.attributeName === 'class') continue;
            relevant = true;
            break;
          }
          if (relevant) {
            window.__fired += 1;
            window.__lastCallbackMs = window.__startMs === null ? null : (performance.now() - window.__startMs);
          }
        });
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: [
            'data-bmw-page',
            'data-bmw-available',
            'data-bmw-selected',
            'data-bmw-quantity-selected',
            'data-bmw-seats',
            'aria-disabled',
            'aria-pressed',
            'disabled',
          ],
        });
      </script>
    </body></html>"""

    tests = [
        ("class_sold_out_removed", "const el = document.getElementById('show-1'); el.classList.remove('sold-out'); el.classList.add('available');"),
        ("aria_label_updated", "document.getElementById('show-1').setAttribute('aria-label', '7:00 PM Available');"),
        ("href_changed", "document.getElementById('show-1').setAttribute('href', '/movies/seat-layout/ET1/AMBH/2/20261220');"),
        ("character_data_text_node", "document.getElementById('show-1').firstChild.nodeValue = '7:00 PM Fast Filling';"),
        ("aria_disabled_removed", "const el = document.getElementById('show-1'); el.setAttribute('aria-disabled', 'true'); el.removeAttribute('aria-disabled');"),
        ("new_show_child_added", "const a = document.createElement('a'); a.textContent = '7:30 PM'; document.getElementById('listing').appendChild(a);"),
    ]

    out: list[dict[str, Any]] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            headless=True,
        )
        chrome_version = browser.version
        page = browser.new_page()
        page.set_content(html)
        for name, js in tests:
            before = page.evaluate("window.__fired")
            res = page.evaluate("""async ([code, prev]) => {
                window.__lastCallbackMs = null;
                window.__startMs = performance.now();
                eval(code);
                await new Promise(r => setTimeout(r, 10));
                return {
                    delta: window.__fired - prev,
                    callbackLatencyMs: window.__lastCallbackMs,
                };
            }""", [js, before])
            out.append({
                "mutation": name,
                "fired_current_observer": res["delta"] > 0,
                "fire_count": res["delta"],
                "callback_latency_ms": round(res["callbackLatencyMs"], 4) if res["callbackLatencyMs"] is not None else None,
            })
        browser.close()
    return {"chrome_version": chrome_version, "local_observer_gap_matrix": out}


if __name__ == "__main__":
    report = run_detector_fixtures()
    report.update(run_dom_observer_gap_probe())
    print(json.dumps(report, indent=2))
