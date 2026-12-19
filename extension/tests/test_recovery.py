"""Comprehensive functional, recovery, deduplication, and Edge-bridge test suite.

Exercises the built MV3 extension installed in a disposable Chrome profile via
the standard run-control and AVAILABILITY_EVENT message entry points.
"""

import json
import secrets
import sys
import urllib.error
import urllib.request
from pathlib import Path
from tempfile import TemporaryDirectory

from selenium.webdriver.support.ui import WebDriverWait

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from edge_bridge import start_bridge
from simulator_server import start_simulator_server
from synthetic_producer import make_compact_event, make_helium_v1_event
from test_extension import build_driver, wait_for_banner


def open_panel_and_read(browser, extension_id: str, listing_url: str):
    browser.get(listing_url)
    booking_tab = browser.current_window_handle
    browser.switch_to.new_window("tab")
    panel_tab = browser.current_window_handle
    browser.get(f"chrome-extension://{extension_id}/sidepanel/index.html")
    info = browser.execute_async_script("""
        const url = arguments[0], done = arguments[arguments.length - 1];
        (async () => {
            const tab = (await chrome.tabs.query({})).find(t => t.url === url);
            const r = await chrome.runtime.sendMessage({type: 'PANEL_READ_LISTING', tabId: tab.id});
            done({tabId: tab.id, listing: r});
        })().catch(e => done({error: String(e)}));
    """, listing_url)
    assert info.get("listing", {}).get("ok"), info
    return booking_tab, panel_tab, info["tabId"], info["listing"]["listing"]["shows"]


def cleanup_tab(browser, panel_tab, booking_tab, tab_id):
    browser.switch_to.window(panel_tab)
    browser.execute_async_script("""
        const tabId = arguments[0], done = arguments[arguments.length - 1];
        (async () => {
            const st = await chrome.runtime.sendMessage({type: 'PANEL_GET_STATE', tabId, includeTimings: false});
            if (st?.activeRun) {
                if (['HUMAN_CONTROL', 'RECONCILING'].includes(st.activeRun.phase)) {
                    await chrome.runtime.sendMessage({type: 'PANEL_RECORD_OUTCOME', tabId, outcome: 'UNSUCCESSFUL'});
                }
                await chrome.runtime.sendMessage({type: 'PANEL_RUN_CONTROL', tabId, command: 'STOP'});
            }
            done(true);
        })();
    """, tab_id)
    browser.close()
    browser.switch_to.window(booking_tab)


def save_wish_and_start(browser, tab_id, origin, show, *, wish_overrides=None, command="START", bridge_origin="", bridge_token=""):
    wish = {
        "id": f"rec-{show['id']}",
        "platform": "simulator",
        "movieTitle": show["title"],
        "city": show["city"],
        "venue": show["venue"],
        "branch": show["branch"],
        "date": show["date"],
        "showtime": show["timeText"],
        "language": show["language"],
        "format": show["format"],
        "quantity": 2,
        "preferredCategories": ["Recliner"],
        "preferredRows": ["G", "H"],
        "preferredSeatIds": ["G7", "G8"],
        "budgetPaise": 85000,
        "listingUrl": origin + "/listing",
    }
    if wish_overrides:
        wish.update(wish_overrides)
    return browser.execute_async_script("""
        const tabId = arguments[0], wish = arguments[1], origin = arguments[2], cmd = arguments[3];
        const bOrigin = arguments[4], bToken = arguments[5], done = arguments[arguments.length - 1];
        (async () => {
            await chrome.runtime.sendMessage({type: 'PANEL_SAVE_WISH', wish});
            const settings = {deckOrigin: origin, desktopNotifications: false, edgeBridgeToken: bToken};
            if (bOrigin) settings.edgeBridgeOrigin = bOrigin;
            await chrome.runtime.sendMessage({type: 'PANEL_UPDATE_SETTINGS', settings});
            const res = await chrome.runtime.sendMessage({
                type: 'PANEL_RUN_CONTROL', tabId, command: cmd, payload: {wishId: wish.id}
            });
            done(res);
        })().catch(e => done({ok: false, error: String(e)}));
    """, tab_id, wish, origin, command, bridge_origin, bridge_token)


def get_run(browser, tab_id):
    return browser.execute_async_script("""
        const done = arguments[arguments.length - 1];
        chrome.runtime.sendMessage({type: 'PANEL_GET_STATE', tabId: arguments[0], includeTimings: true})
            .then(r => done({run: r.activeRun, timings: r.store.timings, seen: r.store.seenEventIds, seq: r.store.lastSequenceByKey}));
    """, tab_id)


def test_edge_bridge_security_and_reuse():
    server, thread, state, origin = start_simulator_server(0)
    token = secrets.token_urlsafe(24)
    bridge, bthread, probe = start_bridge(0, token, origin)
    borigin = f"http://127.0.0.1:{bridge.server_port}"
    try:
        with urllib.request.urlopen(borigin + "/health", timeout=3) as resp:
            health = json.loads(resp.read())
            assert health["ok"] is True and health["profile"] == "edge", health

        # Wrong token -> 401
        req = urllib.request.Request(
            borigin + "/probe",
            data=json.dumps({"url": origin + "/listing", "markers": {"title": "OG"}}).encode(),
            headers={"Content-Type": "application/json", "Authorization": "Bearer wrong"},
            method="POST",
        )
        try:
            urllib.request.urlopen(req, timeout=3)
            raise AssertionError("Expected 401")
        except urllib.error.HTTPError as err:
            assert err.code == 401

        # Disallowed URL -> ok=False
        req_bad = urllib.request.Request(
            borigin + "/probe",
            data=json.dumps({"url": "http://example.com/listing", "markers": {"title": "OG"}}).encode(),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
            method="POST",
        )
        with urllib.request.urlopen(req_bad, timeout=3) as resp:
            bad = json.loads(resp.read())
            assert bad["ok"] is False

        # Empty venues list must not match blindly; valid markers match and reuse connection
        body = json.dumps({"url": origin + "/listing", "markers": {"title": "They Call Him OG", "venues": ["AMB", ""], "showtime": "7:00 PM"}}).encode()
        headers = {"Content-Type": "application/json", "Authorization": f"Bearer {token}"}
        with urllib.request.urlopen(urllib.request.Request(borigin + "/probe", data=body, headers=headers, method="POST"), timeout=3) as r1:
            p1 = json.loads(r1.read())
            assert p1["ok"] is True and p1["status"] == 200, p1
        with urllib.request.urlopen(urllib.request.Request(borigin + "/probe", data=body, headers=headers, method="POST"), timeout=3) as r2:
            p2 = json.loads(r2.read())
            assert p2["ok"] is True and p2["connections"] == 0, p2
        print(f"  [PASS] Edge bridge /health, 401 auth, URL allowlist, and connection reuse ({p2['http_ms']:.2f} ms)")
    finally:
        bridge.shutdown()
        bthread.join()
        bridge.server_close()
        probe.session.close()
        server.shutdown()
        thread.join()
        server.server_close()


def main():
    test_edge_bridge_security_and_reuse()

    server, thread, state, origin = start_simulator_server(0)
    token = secrets.token_urlsafe(24)
    bridge, bthread, probe = start_bridge(0, token, origin)
    borigin = f"http://127.0.0.1:{bridge.server_port}"
    try:
        with TemporaryDirectory(prefix="bmw-recovery-") as tmp:
            browser, ext = build_driver(Path(tmp), False)
            with browser:
                # 1. Separate ARM + availability event boundary + dedup + concurrent double burst + zero redundant preflight
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                armed = save_wish_and_start(
                    browser, tid, origin, show,
                    wish_overrides={"waitForEvent": True, "minNewSeats": 2},
                    command="ARM", bridge_origin=borigin, bridge_token=token,
                )
                assert armed["ok"] and armed["activeRun"]["phase"] == "ARMED", armed
                run_id = armed["activeRun"]["runId"]
                probes_after_arm = probe.requests_made
                assert probes_after_arm == 1, probes_after_arm

                stale = make_compact_event(show, event_id="rec-stale", sequence=1, observed_at_ms=1000.0)
                wrong_show = {**show, "id": "amb-2215", "timeText": "10:15 PM"}
                mismatch = make_compact_event(wrong_show, event_id="rec-mismatch", sequence=1)
                selectable = make_helium_v1_event(show, f"rec-{show['id']}", event_id="rec-sel", sequence=1, verification_state="PARTIAL_LISTING_ONLY")
                valid = make_helium_v1_event(show, f"rec-{show['id']}", event_id="rec-valid-1", sequence=2, available_seat_ids=["G7", "G8"])
                dup_valid = make_helium_v1_event(show, f"rec-{show['id']}", event_id="rec-valid-1", sequence=3, available_seat_ids=["G7", "G8"])

                ev_checks = browser.execute_async_script("""
                    const tabId = arguments[0], runId = arguments[1], wishId = arguments[2];
                    const [stale, mismatch, selectable, valid, dupValid] = arguments[3];
                    const done = arguments[arguments.length - 1];
                    (async () => {
                        const rStale = await chrome.runtime.sendMessage({type: 'AVAILABILITY_EVENT', tabId, runId, wishId, event: stale});
                        const rMis = await chrome.runtime.sendMessage({type: 'AVAILABILITY_EVENT', tabId, runId, wishId, event: mismatch});
                        const rSel = await chrome.runtime.sendMessage({type: 'AVAILABILITY_EVENT', tabId, runId, wishId, event: selectable});
                        const burst = await Promise.all([
                            chrome.runtime.sendMessage({type: 'AVAILABILITY_EVENT', tabId, runId, wishId, event: valid}),
                            chrome.runtime.sendMessage({type: 'AVAILABILITY_EVENT', tabId, runId, wishId, event: dupValid}),
                        ]);
                        done({rStale, rMis, rSel, burst});
                    })().catch(e => done({error: String(e)}));
                """, tid, run_id, f"rec-{show['id']}", [stale, mismatch, selectable, valid, dup_valid])
                assert not ev_checks["rStale"]["ok"], ev_checks
                assert not ev_checks["rMis"]["ok"], ev_checks
                assert not ev_checks["rSel"]["ok"], ev_checks
                ok_burst = [x for x in ev_checks["burst"] if x.get("ok")]
                assert len(ok_burst) == 1, ev_checks
                # ZERO redundant edge_bridge probe after event arrival!
                assert probe.requests_made == probes_after_arm, (probe.requests_made, probes_after_arm)
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-checkout]')?.dataset.bmwTotalPaise === '82000';")
                )
                WebDriverWait(browser, 5).until(lambda _: len(state.handoffs) == 1)
                assert len(state.attempts) == 1, state.attempts
                # Duplicate manual handoff button press must be rejected
                browser.switch_to.window(pt)
                dup_ho = browser.execute_async_script("""
                    const done = arguments[arguments.length - 1];
                    chrome.runtime.sendMessage({type: 'PANEL_SEND_HANDOFF', tabId: arguments[0]}).then(done);
                """, tid)
                assert not dup_ho["ok"] and len(state.handoffs) == 1, (dup_ho, state.handoffs)
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Separate ARM + Helium v1 event + stale/mismatch/partial/dup/burst rejection + single handoff")

                # 2. Duplicate showtimes -> pause -> user SELECT_SHOW -> checkout
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=duplicate")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                res = save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=duplicate"})
                assert res["ok"] and res["activeRun"]["phase"] == "WAITING_USER", res
                assert len(res["activeRun"]["candidateShows"]) == 2, res
                assert len(state.attempts) == 0
                pick = browser.execute_async_script("""
                    const tabId = arguments[0], done = arguments[arguments.length - 1];
                    chrome.runtime.sendMessage({
                        type: 'PANEL_RUN_CONTROL', tabId, command: 'SELECT_SHOW', payload: {showId: 'amb-1900-s2'}
                    }).then(done);
                """, tid)
                assert pick["ok"], pick
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-checkout]') !== null;")
                )
                WebDriverWait(browser, 5).until(lambda _: len(state.handoffs) == 1)
                browser.switch_to.window(pt)
                info = get_run(browser, tid)
                assert info["run"]["confirmedShowId"] == "amb-1900-s2", info["run"]
                assert any(t["stage"] == "human_wait" for t in info["timings"]), "Missing human_wait"
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Duplicate showtimes paused for user confirmation and resumed on Screen 2")

                # 3. Unavailable preferred seats -> deterministic fallback (G5+G6, not crossing aisle 4-5/8-9)
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=conflict")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                res = save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=conflict"})
                assert res["ok"], res
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-checkout]') !== null;")
                )
                WebDriverWait(browser, 5).until(lambda _: len(state.handoffs) == 1)
                browser.switch_to.window(pt)
                info = get_run(browser, tid)
                assert "G7" not in info["run"]["selectedSeats"] and "G8" not in info["run"]["selectedSeats"], info["run"]
                assert len(info["run"]["selectedSeats"]) == 2
                cleanup_tab(browser, pt, bt, tid)
                print(f"  [PASS] Unavailable preferred seats fell back to {info['run']['selectedSeats']}")

                # 4. Explicit server conflict -> rejects G7+G8, retries with distinct actionId seats/2
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=reject")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                res = save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=reject"})
                assert res["ok"], res
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-checkout]') !== null;")
                )
                WebDriverWait(browser, 5).until(lambda _: len(state.handoffs) == 1)
                assert len(state.attempts) == 2, state.attempts
                assert state.attempts[0].endswith("/seats/0") and state.attempts[1].endswith("/seats/2"), state.attempts
                browser.switch_to.window(pt)
                info = get_run(browser, tid)
                assert "G7" in info["run"]["rejectedSeatIds"] and "G8" in info["run"]["rejectedSeatIds"], info["run"]
                cleanup_tab(browser, pt, bt, tid)
                print(f"  [PASS] Explicit conflict re-ranked cleanly ({state.attempts} -> {info['run']['selectedSeats']})")

                # 5. Fees push checkout total above budget -> handoffReady=False, 0 handoffs
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=fees")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=fees"})
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-checkout]')?.dataset.bmwTotalPaise === '88000';")
                )
                browser.switch_to.window(pt)
                info = get_run(browser, tid)
                assert info["run"]["phase"] == "HUMAN_CONTROL" and info["run"]["handoffReady"] is False, info["run"]
                assert len(state.handoffs) == 0, state.handoffs
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Fee increase above budget blocked handoff and alerted user")

                # 6. Silent price change at checkout -> RECONCILING, 0 handoffs
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=pricechange")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=pricechange"})
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-checkout]') !== null;")
                )
                browser.switch_to.window(pt)
                info = get_run(browser, tid)
                assert info["run"]["phase"] == "RECONCILING" and info["run"]["handoffReady"] is False, info["run"]
                assert len(state.handoffs) == 0, state.handoffs
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Silent checkout price change triggered RECONCILING with zero handoffs")

                # 7. Reservation uncertainty -> RECONCILING, STILL_CHECKING, 0 retries, blocks new START
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=uncertain")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=uncertain"})
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-hold=\"uncertain\"]') !== null;")
                )
                browser.switch_to.window(pt)
                WebDriverWait(browser, 5).until(lambda _: (get_run(browser, tid)["run"] or {}).get("phase") == "RECONCILING")
                info = get_run(browser, tid)
                assert info["run"]["outcome"] == "STILL_CHECKING", info["run"]
                assert len(state.attempts) == 1 and len(state.handoffs) == 0
                blocked = browser.execute_async_script("""
                    const tabId = arguments[0], wishId = arguments[1], done = arguments[arguments.length - 1];
                    chrome.runtime.sendMessage({type: 'PANEL_RUN_CONTROL', tabId, command: 'START', payload: {wishId}}).then(done);
                """, tid, f"rec-{show['id']}")
                assert not blocked["ok"], blocked
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Uncertain hold reconciled with zero retries and blocked new START")

                # 8. Wrong screening -> RECONCILING, 0 holds
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=wrong")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=wrong"})
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-screening=\"wrong-screen\"]') !== null;")
                )
                browser.switch_to.window(pt)
                WebDriverWait(browser, 5).until(lambda _: (get_run(browser, tid)["run"] or {}).get("phase") == "RECONCILING")
                assert len(state.attempts) == 0 and len(state.handoffs) == 0
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Wrong screening triggered RECONCILING with zero holds")

                # 9. Insufficient availability (soldout: only 1 seat for qty=2) -> zero holds
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing?scenario=soldout")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                save_wish_and_start(browser, tid, origin, show, wish_overrides={"listingUrl": origin + "/listing?scenario=soldout"})
                browser.switch_to.window(bt)
                WebDriverWait(browser, 10, poll_frequency=0.05).until(
                    lambda d: d.execute_script("return document.querySelector('[data-bmw-page=\"SEAT_MAP\"]') !== null;")
                )
                wait_for_banner(browser, "no valid seats")
                assert len(state.attempts) == 0 and len(state.handoffs) == 0
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Insufficient seat availability stopped cleanly with zero holds")

                # 10. Interrupted navigation (leave listing -> /login) stops run cleanly
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                armed2 = save_wish_and_start(browser, tid, origin, show, wish_overrides={"waitForEvent": True}, command="ARM")
                assert armed2["ok"] and armed2["activeRun"]["phase"] == "ARMED"
                browser.switch_to.window(bt)
                browser.get(origin + "/login")
                wait_for_banner(browser, "sign in")
                browser.switch_to.window(pt)
                WebDriverWait(browser, 5).until(lambda _: (get_run(browser, tid)["run"] or {}).get("phase") == "WAITING_USER")
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Interrupted navigation to /login paused armed run cleanly")

                # 11. Persistence verification of dedup ring across storage inspection + duplicate START rejected
                state.reset_stats()
                bt, pt, tid, shows = open_panel_and_read(browser, ext, origin + "/listing")
                show = next(s for s in shows if s["id"] == "amb-1900-s1")
                dup_start = browser.execute_async_script("""
                    const tabId = arguments[0], origin = arguments[1], show = arguments[2], done = arguments[arguments.length - 1];
                    (async () => {
                        const wish = {
                            id: 'dup-start-wish', platform: 'simulator', movieTitle: show.title, city: show.city,
                            venue: show.venue, branch: show.branch, date: show.date, showtime: show.timeText,
                            language: show.language, format: show.format, quantity: 2, preferredCategories: ['Recliner'],
                            preferredRows: ['G'], preferredSeatIds: ['G7', 'G8'], budgetPaise: 85000,
                            listingUrl: origin + '/listing', waitForEvent: true
                        };
                        await chrome.runtime.sendMessage({type: 'PANEL_SAVE_WISH', wish});
                        const both = await Promise.all([
                            chrome.runtime.sendMessage({type: 'PANEL_RUN_CONTROL', tabId, command: 'ARM', payload: {wishId: wish.id}}),
                            chrome.runtime.sendMessage({type: 'PANEL_RUN_CONTROL', tabId, command: 'ARM', payload: {wishId: wish.id}}),
                        ]);
                        const raw = await chrome.storage.local.get(['bmw_extension_store_v1_active']);
                        done({both, active: raw.bmw_extension_store_v1_active});
                    })();
                """, tid, origin, show)
                ok_starts = [x for x in dup_start["both"] if x.get("ok")]
                assert len(ok_starts) == 1, dup_start
                assert "rec-valid-1" in dup_start["active"]["seenEventIds"], dup_start["active"]
                cleanup_tab(browser, pt, bt, tid)
                print("  [PASS] Concurrent double ARM rejected and seenEventIds persisted durably in ACTIVE_KEY")

                # A standalone panel may be the only open page. Opening a listing must
                # wait for content readiness and reuse the next eligible tab exactly once.
                state.reset_stats()
                browser.get(f"chrome-extension://{ext}/sidepanel/index.html")
                panel = browser.current_window_handle
                panel_id = browser.execute_async_script("chrome.tabs.getCurrent().then(t=>arguments[0](t.id))")
                primary = origin + "/listing?scenario=inox"
                alternative = origin + "/listing?scenario=amb"
                saved = {"listingUrl": primary, "venue": "INOX", "branch": "GSM Mall",
                         "altVenues": ["AMB"], "altListingUrls": [alternative]}
                opened = save_wish_and_start(browser, panel_id, origin, show, wish_overrides=saved)
                assert opened.get("ok"), opened
                winning_id = opened["activeRun"]["tabId"]
                assert winning_id != panel_id and opened["activeRun"]["listingUrl"] == alternative, opened
                WebDriverWait(browser, 8).until(lambda _: len(state.handoffs) == 1)
                assert len(state.attempts) == 1 and len(browser.window_handles) == 3, state.attempts
                browser.switch_to.window(panel)
                assert get_run(browser, winning_id)["run"]["selectedSeats"] == ["G7", "G8"]
                print("  [PASS] Standalone Start opens primary and eligible fallback and holds once")

        print("\nAll functional, recovery, deduplication, and Edge bridge tests PASSED.")
    finally:
        bridge.shutdown()
        bthread.join()
        bridge.server_close()
        probe.session.close()
        server.shutdown()
        thread.join()
        server.server_close()


if __name__ == "__main__":
    main()
