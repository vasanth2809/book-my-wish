"""Rehearse and benchmark browser-only, hybrid, and event-driven flows on localhost.

Supports warm and cold runs, injected per-stage delays, Chrome and Brave browsers,
JSON report export, and full per-stage timing breakdown retaining slow/failing trials.
"""

import argparse
import json
import secrets
import sys
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from selenium.webdriver.support.ui import WebDriverWait

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from edge_bridge import start_bridge
from simulator_server import start_simulator_server
from synthetic_producer import make_helium_v1_event
from test_extension import build_driver, describe, wait_for_banner

BRAVE_PATH = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"


def reset_extension_runs(browser, extension_id: str, tab_url_prefix: str) -> None:
    """Stop any leftover active run and clear stored timings/runHistory before a fresh trial."""
    browser.execute_async_script("""
        const prefix = arguments[0];
        const done = arguments[arguments.length - 1];
        (async () => {
            const tabs = await chrome.tabs.query({});
            for (const tab of tabs) {
                if (tab.url && tab.url.startsWith(prefix)) {
                    const st = await chrome.runtime.sendMessage({type: 'PANEL_GET_STATE', tabId: tab.id, includeTimings: false});
                    if (st?.activeRun) {
                        if (st.activeRun.phase === 'HUMAN_CONTROL' || st.activeRun.phase === 'RECONCILING') {
                            await chrome.runtime.sendMessage({type: 'PANEL_RECORD_OUTCOME', tabId: tab.id, outcome: 'CONFIRMED'});
                        }
                        await chrome.runtime.sendMessage({type: 'PANEL_RUN_CONTROL', tabId: tab.id, command: 'STOP'});
                    }
                }
            }
            done({ok: true});
        })().catch(e => done({ok: false, error: String(e)}));
    """, tab_url_prefix)


def run_single_checkout(
    browser,
    extension_id: str,
    origin: str,
    state,
    *,
    trial_index: int,
    event_seq: int = 1,
    bridge_origin: str = "",
    bridge_token: str = "",
    event_driven: bool = False,
    clear_timings: bool = False,
) -> dict:
    handoffs_before = len(state.handoffs)
    attempts_before = len(state.attempts)
    wall_start = time.perf_counter()

    browser.get(f"{origin}/listing")
    booking_tab = browser.current_window_handle
    browser.switch_to.new_window("tab")
    panel_tab = browser.current_window_handle
    browser.get(f"chrome-extension://{extension_id}/sidepanel/index.html")

    if clear_timings:
        browser.execute_async_script("""
            const done = arguments[arguments.length - 1];
            chrome.runtime.sendMessage({type: 'PANEL_CLEAR_TIMINGS'}).then(done);
        """)

    command = "ARM" if event_driven else "START"
    started = browser.execute_async_script("""
        const origin = arguments[0];
        const bridgeOrigin = arguments[1];
        const bridgeToken = arguments[2];
        const command = arguments[3];
        const waitForEvent = arguments[4];
        const done = arguments[arguments.length - 1];
        (async () => {
            const tab = (await chrome.tabs.query({})).find(t => t.url === origin + '/listing');
            if (!tab) throw new Error('Listing tab missing');
            const st = await chrome.runtime.sendMessage({type: 'PANEL_GET_STATE', tabId: tab.id, includeTimings: false});
            if (st?.activeRun) {
                if (st.activeRun.phase === 'HUMAN_CONTROL' || st.activeRun.phase === 'RECONCILING') {
                    await chrome.runtime.sendMessage({type: 'PANEL_RECORD_OUTCOME', tabId: tab.id, outcome: 'CONFIRMED'});
                }
                await chrome.runtime.sendMessage({type: 'PANEL_RUN_CONTROL', tabId: tab.id, command: 'STOP'});
            }
            const response = await chrome.runtime.sendMessage({type: 'PANEL_READ_LISTING', tabId: tab.id});
            if (!response.ok || !response.listing?.shows.length) throw new Error(response.error || 'Could not read current listing');
            const show = response.listing.shows.find(s => s.id === 'amb-1900-s1');
            if (!show) throw new Error('Expected synthetic show was not discovered');
            const wish = {
                id: 'test-amb-run', platform: 'simulator', movieTitle: show.title, city: show.city,
                venue: show.venue, branch: show.branch, date: show.date, showtime: show.timeText,
                language: show.language, format: show.format, quantity: 2, preferredCategories: ['Recliner'],
                preferredRows: ['G', 'H'], preferredSeatIds: ['G7', 'G8'],
                budgetPaise: 85000, listingUrl: origin + '/listing', waitForEvent
            };
            const saved = await chrome.runtime.sendMessage({type: 'PANEL_SAVE_WISH', wish});
            if (!saved.ok) throw new Error('Could not save test wish');
            const settings = {deckOrigin: origin, desktopNotifications: false, edgeBridgeToken: bridgeToken};
            if (bridgeOrigin) settings.edgeBridgeOrigin = bridgeOrigin;
            const sr = await chrome.runtime.sendMessage({type: 'PANEL_UPDATE_SETTINGS', settings});
            if (!sr.ok) throw new Error(sr.error || 'Could not save test settings');
            const t0 = performance.timeOrigin + performance.now();
            const run = await chrome.runtime.sendMessage({
                type: 'PANEL_RUN_CONTROL', tabId: tab.id, command, payload: {wishId: wish.id}
            });
            done({ok: run.ok, tabId: tab.id, error: run.error, run: run.activeRun, show, t0});
        })().catch(error => done({ok: false, error: String(error)}));
    """, origin, bridge_origin, bridge_token, command, event_driven)

    if not started.get("ok"):
        browser.close()
        browser.switch_to.window(booking_tab)
        return {"trial": trial_index, "ok": False, "error": started.get("error")}

    event_sent_ms = None
    if event_driven:
        show = started["show"]
        run_id = started["run"]["runId"]
        event_payload = make_helium_v1_event(
            show,
            "test-amb-run",
            event_id=f"bench-{run_id}-seq-{event_seq}",
            sequence=event_seq,
            available_seat_ids=["G7", "G8"],
        )
        ev_res = browser.execute_async_script("""
            const tabId = arguments[0];
            const runId = arguments[1];
            const event = arguments[2];
            const done = arguments[arguments.length - 1];
            const sentMs = performance.timeOrigin + performance.now();
            chrome.runtime.sendMessage({
                type: 'AVAILABILITY_EVENT', tabId, runId, wishId: 'test-amb-run', event
            }).then(res => done({res, sentMs})).catch(e => done({res: {ok: false, error: String(e)}, sentMs}));
        """, started["tabId"], run_id, event_payload)
        event_sent_ms = ev_res["sentMs"]
        if not ev_res["res"].get("ok"):
            browser.close()
            browser.switch_to.window(booking_tab)
            return {"trial": trial_index, "ok": False, "error": f"Event rejected: {ev_res['res']}"}

    browser.switch_to.window(booking_tab)
    WebDriverWait(browser, 15, poll_frequency=0.05).until(
        lambda driver: driver.execute_script("""
            const checkout = document.querySelector('[data-bmw-checkout]');
            return checkout && checkout.dataset.bmwSeats === 'G7,G8' && checkout.dataset.bmwTotalPaise === '82000';
        """)
    )
    wait_for_banner(browser, "human control")
    WebDriverWait(browser, 5, poll_frequency=0.02).until(lambda _: len(state.handoffs) == handoffs_before + 1)

    browser.switch_to.window(panel_tab)
    result = browser.execute_async_script("""
        const done = arguments[arguments.length - 1];
        chrome.runtime.sendMessage({type: 'PANEL_GET_STATE', tabId: arguments[0], includeTimings: true}).then(done);
    """, started["tabId"])
    run = result["activeRun"]
    assert run["phase"] == "HUMAN_CONTROL", run
    assert run["selectedSeats"] == ["G7", "G8"] and run["totalPaise"] == 82000, run
    assert len(state.handoffs) == handoffs_before + 1, state.handoffs
    assert len(state.attempts) == attempts_before + 1, state.attempts

    timings = [e for e in result["store"]["timings"] if e["runId"] == run["runId"]]
    by_stage = defaultdict(list)
    for ev in timings:
        by_stage[ev["stage"]].append(ev)

    ready_events = by_stage["checkout_ready"]
    assert ready_events, "Missing checkout_ready timing"
    checkout_ts = min(e["timestampMs"] for e in ready_events)
    start_ms = run.get("startRequestedAtMs") or datetime.fromisoformat(run["startedAtIso"]).timestamp() * 1000
    total_ms = checkout_ts - start_ms
    event_to_checkout_ms = None
    if by_stage["event_to_checkout"]:
        event_to_checkout_ms = by_stage["event_to_checkout"][0]["durationMs"]
    elif event_sent_ms is not None:
        event_to_checkout_ms = checkout_ts - event_sent_ms

    probe_ms = None
    bridge_wait_ms = None
    if bridge_token:
        assert run.get("edgeProbe", {}).get("state") == "MATCHED", run
        assert run["edgeProbe"]["httpStatus"] == 200, run
        probe_ms = run["edgeProbe"]["httpMs"]
        bridge_wait_ms = run["edgeProbe"].get("bridgeWaitMs")

    stages_summary = {}
    for stage, evs in by_stage.items():
        stages_summary[stage] = round(evs[0]["durationMs"], 3)

    browser.close()
    browser.switch_to.window(booking_tab)

    return {
        "trial": trial_index,
        "ok": True,
        "run_id": run["runId"],
        "total_ms": round(total_ms, 3),
        "event_to_checkout_ms": round(event_to_checkout_ms, 3) if event_to_checkout_ms is not None else None,
        "edge_http_ms": probe_ms,
        "bridge_wait_ms": round(bridge_wait_ms, 3) if bridge_wait_ms is not None else None,
        "wall_driver_ms": round((time.perf_counter() - wall_start) * 1000, 3),
        "stages": stages_summary,
    }


def run_suite(
    label: str,
    *,
    trials: int,
    warmups: int,
    delay_ms: int,
    use_bridge: bool,
    event_driven: bool,
    cold: bool,
    binary_location: str | None,
    headed: bool,
    slow_threshold_ms: float,
) -> dict:
    server, thread, state, origin = start_simulator_server(0)
    state.stage_delay_ms = delay_ms
    bridge = bridge_thread = probe = None
    bridge_origin = ""
    token = ""
    if use_bridge:
        token = secrets.token_urlsafe(24)
        bridge, bridge_thread, probe = start_bridge(0, token, origin)
        bridge_origin = f"http://127.0.0.1:{bridge.server_port}"

    records = []
    failures = []
    slow_trials = []
    try:
        if cold:
            # Cold test: fresh disposable Chrome profile per trial (no warmups).
            for i in range(trials):
                with TemporaryDirectory(prefix="bmw-cold-") as directory:
                    browser, extension_id = build_driver(Path(directory), headed, binary_location)
                    with browser:
                        rec = run_single_checkout(
                            browser, extension_id, origin, state,
                            trial_index=i, event_seq=i + 1, bridge_origin=bridge_origin, bridge_token=token,
                            event_driven=event_driven, clear_timings=True,
                        )
                records.append(rec)
                if not rec["ok"]:
                    failures.append(rec)
                elif rec["total_ms"] > slow_threshold_ms:
                    slow_trials.append(rec)
        else:
            with TemporaryDirectory(prefix="bmw-bench-") as directory:
                browser, extension_id = build_driver(Path(directory), headed, binary_location)
                with browser:
                    seq = 1
                    for w in range(warmups):
                        wrec = run_single_checkout(
                            browser, extension_id, origin, state,
                            trial_index=-1 - w, event_seq=seq, bridge_origin=bridge_origin, bridge_token=token,
                            event_driven=event_driven, clear_timings=(w == warmups - 1),
                        )
                        seq += 1
                        if not wrec["ok"]:
                            print(f"  [WARN] Warmup {w} failed: {wrec}", flush=True)
                    for i in range(trials):
                        rec = run_single_checkout(
                            browser, extension_id, origin, state,
                            trial_index=i, event_seq=seq, bridge_origin=bridge_origin, bridge_token=token,
                            event_driven=event_driven, clear_timings=False,
                        )
                        seq += 1
                        records.append(rec)
                        if not rec["ok"]:
                            failures.append(rec)
                        elif rec["total_ms"] > slow_threshold_ms:
                            slow_trials.append(rec)
                        if (i + 1) % 25 == 0 or i + 1 == trials:
                            print(f"  [{label}] completed {i + 1}/{trials}", flush=True)
    finally:
        if bridge:
            bridge.shutdown()
            bridge_thread.join()
            bridge.server_close()
            probe.session.close()
        server.shutdown()
        thread.join()
        server.server_close()

    ok_records = [r for r in records if r["ok"]]
    print(f"\n=== {label} (delay={delay_ms} ms/stage, cold={cold}, event_driven={event_driven}) ===", flush=True)
    totals = [r["total_ms"] for r in ok_records]
    ev_totals = [r["event_to_checkout_ms"] for r in ok_records if r["event_to_checkout_ms"] is not None]
    edge_ms = [r["edge_http_ms"] for r in ok_records if r["edge_http_ms"] is not None]
    bridge_ms = [r["bridge_wait_ms"] for r in ok_records if r["bridge_wait_ms"] is not None]

    summary = {
        "label": label,
        "delay_ms": delay_ms,
        "cold": cold,
        "event_driven": event_driven,
        "use_bridge": use_bridge,
        "trials": trials,
        "passed": len(ok_records),
        "failed": len(failures),
        "handoffs": len(state.handoffs),
        "attempts": len(state.attempts),
        "start_to_checkout_ms": describe("Start/Arm to checkout", totals),
        "event_to_checkout_ms": describe("Event to checkout", ev_totals),
        "edge_http_ms": describe("Edge HTTP listing", edge_ms) if edge_ms else None,
        "bridge_wait_ms": describe("Bridge round-trip", bridge_ms) if bridge_ms else None,
        "stages": {},
        "slow_trials": slow_trials,
        "failures": failures,
    }

    stage_buckets = defaultdict(list)
    for r in ok_records:
        for stage, dur in r["stages"].items():
            stage_buckets[stage].append(dur)
    for stage in sorted(stage_buckets):
        summary["stages"][stage] = describe(f"  stage:{stage}", stage_buckets[stage])

    print(f"Verified {len(ok_records)}/{trials} checkouts | failures={len(failures)} | slow(>{slow_threshold_ms:.0f}ms)={len(slow_trials)}", flush=True)
    if slow_trials:
        print("  Slow trials:", [(s["trial"], s["total_ms"], s.get("event_to_checkout_ms")) for s in slow_trials], flush=True)
    if failures:
        print("  Failed trials:", failures, flush=True)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=10)
    parser.add_argument("--warmups", type=int, default=3)
    parser.add_argument("--delay-ms", type=int, default=0)
    parser.add_argument("--mode", choices=("hybrid", "browser", "both"), default="hybrid")
    parser.add_argument("--browser", choices=("chrome", "brave"), default="chrome")
    parser.add_argument("--event-driven", action="store_true")
    parser.add_argument("--cold", action="store_true")
    parser.add_argument("--headed", action="store_true")
    parser.add_argument("--slow-ms", type=float, default=250.0)
    parser.add_argument("--report-json", type=Path)
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("Trials must be positive")

    binary = BRAVE_PATH if args.browser == "brave" else None
    results = []
    modes = ["browser", "hybrid"] if args.mode == "both" else [args.mode]
    for mode in modes:
        label = f"{args.browser}-{mode}{'-event' if args.event_driven else ''}"
        res = run_suite(
            label,
            trials=args.trials,
            warmups=0 if args.cold else args.warmups,
            delay_ms=args.delay_ms,
            use_bridge=(mode == "hybrid"),
            event_driven=args.event_driven,
            cold=args.cold,
            binary_location=binary,
            headed=args.headed,
            slow_threshold_ms=args.slow_ms if args.delay_ms == 0 else args.delay_ms * 7,
        )
        results.append(res)

    if args.report_json:
        args.report_json.parent.mkdir(parents=True, exist_ok=True)
        args.report_json.write_text(json.dumps(results, indent=2))
        print(f"Wrote JSON report -> {args.report_json}", flush=True)


if __name__ == "__main__":
    main()
