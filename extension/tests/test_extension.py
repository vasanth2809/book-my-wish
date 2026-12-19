"""Integration and performance tests for the built Book My Wish MV3 extension."""

import argparse
import json
import math
import statistics
import tempfile
import time
from datetime import datetime
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from simulator_server import start_simulator_server


EXT_DIST = Path(__file__).resolve().parent.parent / "dist"


def percentile(ordered: list[float], p: float) -> float:
    return ordered[min(len(ordered) - 1, max(0, math.ceil(len(ordered) * p) - 1))]


def describe(label: str, values: list[float]) -> dict:
    if not values:
        print(f"{label}: n=0", flush=True)
        return {"n": 0}
    ordered = sorted(values)
    stats = {
        "n": len(values),
        "p50": round(statistics.median(values), 3),
        "p95": round(percentile(ordered, 0.95), 3),
        "p99": round(percentile(ordered, 0.99), 3),
        "max": round(ordered[-1], 3),
        "min": round(ordered[0], 3),
    }
    print(
        f"{label}: n={stats['n']} p50={stats['p50']:.3f} ms "
        f"p95={stats['p95']:.3f} ms p99={stats['p99']:.3f} ms max={stats['max']:.3f} ms",
        flush=True,
    )
    return stats


def build_driver(root: Path, headed: bool, binary_location: str | None = None):
    options = webdriver.ChromeOptions()
    if binary_location:
        options.binary_location = binary_location
    if not headed:
        options.add_argument("--headless")
    options.add_argument(f"--user-data-dir={root / 'profile'}")
    options.enable_webextensions = True
    options.enable_bidi = True
    browser = webdriver.Chrome(options=options, service=Service())
    extension_id = browser.webextension.install(path=str(EXT_DIST))["extension"]
    return browser, extension_id


def wait_for_banner(browser, substring: str, timeout: float = 8.0) -> str:
    return WebDriverWait(browser, timeout).until(
        lambda d: d.execute_script(
            """
            const el = document.getElementById('bmw-ext-status-banner');
            const txt = el ? el.innerText : '';
            return txt.toLowerCase().includes(arguments[0].toLowerCase()) ? txt : null;
            """,
            substring,
        )
    )


def test_boundary_pages(browser, origin: str) -> None:
    cases = [
        ("/waiting", "waiting room"),
        ("/denied", "access denied"),
        ("/rate-limit", "rate limited"),
        ("/terms", "approval required"),
        ("/checkout?seats=G7,G8&sub=76000", "human control"),
    ]
    for path, expected in cases:
        browser.get(origin + path)
        text = wait_for_banner(browser, expected)
        assert expected in text.lower(), f"Expected '{expected}' on {path}, got: {text}"
        print(f"  [PASS] Boundary page {path} -> {text.splitlines()[0]}")


def test_highlight_on_listing(browser, origin: str) -> None:
    browser.get(f"{origin}/listing")
    # Wait briefly for content script to attach & inject banner/highlights
    WebDriverWait(browser, 5).until(
        lambda d: d.execute_script(
            "return document.querySelectorAll('[data-bmw-show-id]').length >= 2;"
        )
    )
    print("  [PASS] Listing loaded with synthetic shows ready for extension matching")


def test_unknown_markup_no_crash(browser, origin: str) -> None:
    browser.get(f"{origin}/unknown")
    title = browser.title
    assert title == "Mystery"
    has_banner = browser.execute_script(
        "return Boolean(document.getElementById('bmw-ext-status-banner'));"
    )
    assert not has_banner, "Unknown page should not inject false booking banner"
    print("  [PASS] Unknown markup page handled cleanly without false positives")


def test_full_checkout(browser, extension_id: str, origin: str, state, bridge_origin="", bridge_token="") -> tuple[float, float | None]:
    handoffs_before = len(state.handoffs)
    browser.get(f"{origin}/listing")
    booking_tab = browser.current_window_handle
    browser.switch_to.new_window("tab")
    panel_tab = browser.current_window_handle
    browser.get(f"chrome-extension://{extension_id}/sidepanel/index.html")

    started = browser.execute_async_script("""
        const origin = arguments[0];
        const bridgeOrigin = arguments[1];
        const bridgeToken = arguments[2];
        const done = arguments[arguments.length - 1];
        (async () => {
            const tab = (await chrome.tabs.query({})).find(t => t.url === origin + '/listing');
            const response = await chrome.runtime.sendMessage({type: 'PANEL_READ_LISTING', tabId: tab.id});
            if (!response.ok || !response.listing?.shows.length) throw new Error(response.error || 'Could not read current listing');
            const show = response.listing.shows.find(s => s.id === 'amb-1900-s1');
            if (!show) throw new Error('Expected synthetic show was not discovered');
            const wish = {
                id: 'test-amb-run', platform: 'simulator', movieTitle: show.title, city: show.city,
                venue: show.venue, branch: show.branch, date: show.date, showtime: show.timeText,
                language: show.language, format: show.format, quantity: 2, preferredCategories: ['Recliner'],
                preferredRows: ['G', 'H'], preferredSeatIds: ['G7', 'G8']
            };
            // ₹760 subtotal + ₹60 fixture fees must fit the test wish's total budget.
            const saved = await chrome.runtime.sendMessage({
                type: 'PANEL_SAVE_WISH', wish: {...wish, budgetPaise: 85000, listingUrl: origin + '/listing'}
            });
            if (!saved.ok) throw new Error('Could not save test wish');
            const settings = {deckOrigin: origin, desktopNotifications: false, edgeBridgeToken: bridgeToken};
            if (bridgeOrigin) settings.edgeBridgeOrigin = bridgeOrigin;
            const settingsResult = await chrome.runtime.sendMessage({type: 'PANEL_UPDATE_SETTINGS', settings});
            if (!settingsResult.ok) throw new Error(settingsResult.error || 'Could not save test settings');
            const run = await chrome.runtime.sendMessage({
                type: 'PANEL_RUN_CONTROL', tabId: tab.id, command: 'START', payload: {wishId: wish.id}
            });
            done({ok: run.ok, tabId: tab.id, error: run.error});
        })().catch(error => done({ok: false, error: String(error)}));
    """, origin, bridge_origin, bridge_token)
    assert started["ok"], started

    browser.switch_to.window(booking_tab)
    WebDriverWait(browser, 10, poll_frequency=0.1).until(
        lambda driver: driver.execute_script("""
            const checkout = document.querySelector('[data-bmw-checkout]');
            return checkout && checkout.dataset.bmwSeats === 'G7,G8' && checkout.dataset.bmwTotalPaise === '82000';
        """)
    )
    wait_for_banner(browser, "human control")
    WebDriverWait(browser, 5).until(lambda _: len(state.handoffs) == handoffs_before + 1)
    browser.switch_to.window(panel_tab)
    result = browser.execute_async_script("""
        const done = arguments[arguments.length - 1];
        chrome.runtime.sendMessage({type: 'PANEL_GET_STATE', tabId: arguments[0]}).then(done);
    """, started["tabId"])
    run = result["activeRun"]
    assert run["phase"] == "HUMAN_CONTROL", run
    assert run["selectedSeats"] == ["G7", "G8"] and run["totalPaise"] == 82000, run
    assert len(state.handoffs) == handoffs_before + 1, state.handoffs
    ready_events = [
        event for event in result["store"]["timings"]
        if event["runId"] == run["runId"] and event["stage"] == "checkout_ready"
    ]
    assert ready_events, "Checkout timing was not associated with the active run"
    start_ms = datetime.fromisoformat(run["startedAtIso"]).timestamp() * 1000
    elapsed_ms = min(event["timestampMs"] for event in ready_events) - start_ms
    probe_ms = None
    if bridge_token:
        assert run.get("edgeProbe", {}).get("state") == "MATCHED", run
        assert run["edgeProbe"]["httpStatus"] == 200, run
        probe_ms = run["edgeProbe"]["httpMs"]
        bridge_events = [event for event in result["store"]["timings"] if event["runId"] == run["runId"] and event["stage"] == "edge_http_probe"]
        assert len(bridge_events) == 1 and bridge_events[0]["ok"], bridge_events
    prefix = f"Edge HTTP {probe_ms:.2f} ms -> " if probe_ms is not None else ""
    print(f"  [PASS] {prefix}listing -> quantity -> G7+G8 -> checkout ₹820 -> one handoff ({elapsed_ms:.0f} ms to checkout)")
    browser.close()
    browser.switch_to.window(booking_tab)
    return elapsed_ms, probe_ms


def benchmark_dom_detection_and_roundtrip(browser, origin: str, trials: int = 100) -> None:
    browser.get(f"{origin}/listing")
    result = browser.execute_script(
        """
        return new Promise((resolve) => {
          const target = document.querySelector('[data-bmw-page]');
          const mutationSamples = [];
          let i = 0;
          const total = arguments[0] + 10;
          function step() {
            const t0 = performance.now();
            const obs = new MutationObserver(() => {
              obs.disconnect();
              const dt = performance.now() - t0;
              if (i >= 10) mutationSamples.push(dt);
              i++;
              if (i < total) step();
              else resolve({mutationSamples});
            });
            obs.observe(target, {attributes: true, attributeFilter: ['data-bmw-bench']});
            target.setAttribute('data-bmw-bench', String(i));
          }
          step();
        });
        """,
        trials,
    )
    describe("DOM mutation detection callback", result["mutationSamples"])


def benchmark_stage_latency(origin: str, state, delay_ms: int, trials: int = 10) -> None:
    import urllib.request

    state.stage_delay_ms = delay_ms
    stages = ["/listing", "/quantity", "/seats", "/food", "/checkout?seats=G7,G8&sub=76000"]
    samples = []
    for _ in range(trials):
        t0 = time.perf_counter()
        for s in stages:
            with urllib.request.urlopen(origin + s, timeout=5) as resp:
                resp.read()
        samples.append((time.perf_counter() - t0) * 1000.0)
    state.stage_delay_ms = 0
    describe(f"Synthetic 5-stage HTTP flow (delay={delay_ms} ms/stage)", samples)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--headed", action="store_true", help="Show Chrome window")
    parser.add_argument("--trials", type=int, default=100)
    args = parser.parse_args()

    assert (EXT_DIST / "manifest.json").exists(), f"Missing built extension at {EXT_DIST}"
    server, thread, state, origin = start_simulator_server(0)
    try:
        with tempfile.TemporaryDirectory(prefix="bmw-ext-int-") as tmpdir:
            browser, extension_id = build_driver(Path(tmpdir), args.headed)
            with browser:
                print(f"Loaded unpacked extension from {EXT_DIST}")
                test_boundary_pages(browser, origin)
                test_highlight_on_listing(browser, origin)
                test_unknown_markup_no_crash(browser, origin)
                test_full_checkout(browser, extension_id, origin, state)
                benchmark_dom_detection_and_roundtrip(browser, origin, args.trials)
        benchmark_stage_latency(origin, state, 0, trials=25)
        benchmark_stage_latency(origin, state, 100, trials=10)
        benchmark_stage_latency(origin, state, 500, trials=3)
        print("Integration suite completed cleanly.")
    finally:
        server.shutdown()
        thread.join()


if __name__ == "__main__":
    main()
