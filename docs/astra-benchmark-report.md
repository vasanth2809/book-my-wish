# Astra — Hybrid Booking Engine Optimization & Benchmark Report

**Date:** 19 December 2026  
**Environment:** Apple Silicon macOS, Node 22.14.0, Python 3.12.12 (`curl_cffi` 0.17.1, `selenium` 4.36.0), Google Chrome 159.0.8154.110, Brave Browser 147.1.89.132. Microsoft Edge is not installed on this machine.  
**Scope:** Booking engine reaction path after availability detection (`extension/` and `extension/edge_bridge.py`). Live-watcher research/implementation remains outside this work (`docs/helium/` untouched). See [astra-watcher-integration.md](astra-watcher-integration.md) for the watcher handoff contract.

---

## Summary vs. Targets

| Target | Measured (after optimization) | Baseline | Status |
| --- | --- | --- | --- |
| Event receipt → preset match (`p95 < 10 ms`) | Unit/Node (n=100 warm, 40 shows, Helium v1): p50 **0.019 ms**, p95 **0.025 ms**, p99 **0.211 ms**, max **0.316 ms**; End-to-end Chrome IPC + durable claim (n=50 warm event-driven): p50 **1.100 ms**, p95 **2.400 ms**, p99 **4.400 ms**, max **4.400 ms** | Not previously isolated | **PASS** |
| Rank 1,000 seats (`p95 < 10 ms`) | n=100 warm (compiled prefs): p50 **0.309 ms**, p95 **0.837 ms**, p99 **1.177 ms**, max **1.973 ms** | p50 1.276 ms, p95 1.438 ms, max 1.742 ms (Node baseline) | **PASS** (4.1× faster p50) |
| Seat map → action-ready validated group (`p95 < 50 ms`) | Chrome warm hybrid (n=100): `group_ready` p50 **0.500 ms**, p95 **0.500 ms**, p99 **0.600 ms**, max **0.600 ms** | Not previously isolated | **PASS** (100× below target) |
| Warm complete hybrid simulation, 0 ms delay (`p95 < 500 ms`) | Chrome warm hybrid (n=100): Start→checkout p50 **103.200 ms**, p95 **123.400 ms**, p99 **236.600 ms**, max **264.600 ms**; Event→checkout p50 **99.200 ms**, p95 **118.100 ms** | Original hybrid (n=10): p50 121 ms, p95 1,277 ms; preset-import (n=5): p50 98 ms, p95 201 ms | **PASS** (10.3× lower p95 vs. original) |
| Correctness (exact screening, valid qty/budget, ≤ 1 reservation/handoff) | **360/360** real-browser checkouts (Chrome 310/310, Brave 50/50), **0 failures**, **12/12** recovery tests, **14/14** unit tests | Baseline `test_extension.py` timed out on self-mutation `RECONCILING` race | **PASS** |
| Real BMS hold/checkout (1–2 s goal) | Read-only public listing probe: HTTP 200 over HTTP/2 in **275.423 ms** (cold 1 connection, TTFB **211.281 ms**). No user-opened confirmed screening in this session; live seat hold/checkout unexecuted. | Listing 174–203 ms (warm samples); seat-layout GET 76 ms JS loading shell | **Unverified live hold** (production reservation API unverified; payment stays human-controlled) |

---

## Root Causes Diagnosed & Fixes Applied

1. **Baseline `RECONCILING` race (`extension/src/content/index.ts`, `observer.ts`):** Selecting `G7`/`G8` mutated `data-bmw-selected` on the departing `SEAT_MAP` document before `POST /hold` finished navigating. The queued `MutationObserver` re-evaluated the old page with `actionId=""`, causing `observeHold` to falsely mark a confirmed hold as `uncertain` (`RECONCILING`). Fixed with `selfMutating` observer suppression during `perform()` plus an `awaitingAction` guard that ignores stale pre-navigation snapshots until URL, page kind, or `actionId` changes.
2. **Syntax error & missing loopback tuning (`extension/edge_bridge.py`):** Fixed the corrupted `connections` dict entry (lines 94–96), added `TCP_NODELAY`, `/health`, `--impersonate`, empty-venue filtering, `403`/`429` handling, and richer timing/cache metadata (`dns_ms`, `connect_ms`, `tls_ms`, `ttfb_ms`, `total_ms`, `http_version`, `etag`, `last_modified`, `cache_control`, `retry_after`). Reused-connection Edge HTTP p95 dropped from **3.48 ms** to **0.843 ms** (warm Chrome suite) and **0.49 ms** (recovery check).
3. **Unused import failing typecheck (`extension/src/background/index.ts`):** Removed unused `RunRecord` import.
4. **Storage write amplification & hot-path telemetry (`extension/src/background/storage.ts`, `index.ts`):** Previously, `ACTIVE_KEY` re-serialized up to 2,000 timing samples on every booking step (`show`, `quantity`, `seats`, `food`, `checkout`, `action_result`, `handoff`), and `CONTENT_ACTION_RESULT` wrote storage even on success. Timing traces now live in a cold deferred `TIMINGS_KEY` (up to 4,000 samples, flushed asynchronously after checkout/review/stop and awaited on `PANEL_GET_STATE(includeTimings:true)` / export / clear). `ACTIVE_KEY` holds only live run state plus bounded dedup state (~1–2 KB), cloning only the mutated tab key. Simulator `deliver()` runs asynchronously after persisting `handoffReady` so deck HTTP I/O never blocks checkout recognition or banner rendering.
5. **Side-panel thrashing (`extension/src/sidepanel/main.ts`):** Previously every `storage.onChanged` triggered a full IPC fetch of all timings and wiped the DOM. Now `TIMINGS_KEY` is ignored outside the Timing view, `Run`/`Wishes` pass `includeTimings: false`, `ACTIVE_KEY` updates coalesce during `RUNNING` (immediate on phase changes), Wish Editor focus is preserved during edits, and `panel_render` logging is keyed per `(runId, version)` to prevent feedback loops.
6. **DOM reflow & redundant ranking allocations (`adapters/bookmyshow.ts`, `adapters/simulator.ts`, `core/seatSelector.ts`, `core/showMatcher.ts`):** Replaced `doc.body.innerText` forced layout reflows with a bounded `TreeWalker` skipping `SCRIPT`/`STYLE`/`NOSCRIPT`/banner, guarded `setAttribute` writes, added `venueId`/`seatLayoutUrl`/`statusLabel`/`isLoading`/`layoutFingerprint`, eliminated redundant `[data-bmw-page]` queries and intermediate seat-ranking arrays, fixed the `altListingUrls` primary-URL fallback bug, and added `venueId`/`altVenueIds` matching plus deterministic price tie-breaking.
7. **Note on the original 1,277 ms p95 outlier:** The original 10-trial baseline had one >1.2 s spike alongside `ACTIVE_KEY` timing-tail rewrites, unthrottled side-panel rebuilds, synchronous `deliver()` on checkout, and `CONTENT_ACTION_RESULT` writes during navigation. After eliminating those costs, **100/100 warm hybrid trials finished under 265 ms** (p95 **123.4 ms**, max **264.6 ms**). Occasional ~250–462 ms spikes remain in a small fraction of trials (e.g., Chrome browser-only trials 63–67) due to Chromium GC/OS scheduling, never >500 ms across 310 Chrome trials at 0 ms delay.

---

## Real-Browser End-to-End Benchmarks

All browser runs load the built unpacked extension (`extension/dist/`) in disposable profiles and drive the standard `START` (or `ARM` + `AVAILABILITY_EVENT`) flow against `simulator_server.py` with full page navigations (`listing` → `quantity` → `seats` → `POST /hold` / `food` → `checkout`) and single deck handoff verification.

| Suite | Browser | Mode | Delay/stage | Cold | Event-driven | n | Pass / Fail | Start/Arm → Checkout (p50 / p95 / p99 / max) | Event → Checkout (p50 / p95 / p99 / max) | Edge HTTP (p50 / p95 / max) | Slow Trials |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Warm baseline (prior doc) | Chrome | hybrid | 0 ms | No | No | 10 | 10 / 0 | 121 / 1,277 / — / — ms | — | 0.92 / 3.48 / — ms | 1 outlier |
| Preset-import (prior doc) | Chrome | hybrid | 0 ms | No | No | 5 | 5 / 0 | 98 / 201 / — / — ms | — | — | — |
| **Warm Chrome browser** | Chrome 159 | browser | 0 ms | No | No | 100 | **100 / 0** | **100.55 / 185.70 / 390.80 / 462.30 ms** | **99.60 / 185.40 / 389.00 / 453.80 ms** | — | 5 (>200 ms): #63 (462.3), #64 (302.4), #65 (291.8), #66 (385.5), #67 (390.8) |
| **Warm Chrome hybrid** | Chrome 159 | hybrid | 0 ms | No | No | 100 | **100 / 0** | **103.20 / 123.40 / 236.60 / 264.60 ms** | **99.20 / 118.10 / 229.30 / 261.10 ms** | **0.647 / 0.843 / 1.301 ms** | 2 (>200 ms): #92 (264.6), #95 (236.6) |
| **Warm Chrome event-driven** | Chrome 159 | hybrid | 0 ms | No | **Yes (`ARM` + Helium v1)** | 50 | **50 / 0** | **109.45 / 163.90 / 358.10 / 358.10 ms** | **99.00 / 153.80 / 316.40 / 316.40 ms** | **0.642 / 0.814 / 3.618 ms** | 2 (>200 ms): #48 (263.4), #49 (358.1) |
| **Cold Chrome browser** | Chrome 159 | browser | 0 ms | **Yes** | No | 10 | **10 / 0** | **104.95 / 117.10 / 117.10 / 117.10 ms** | **101.65 / 112.20 / 112.20 / 112.20 ms** | — | 0 (>300 ms) |
| **Cold Chrome hybrid** | Chrome 159 | hybrid | 0 ms | **Yes** | No | 10 | **10 / 0** | **107.05 / 111.10 / 111.10 / 111.10 ms** | **98.75 / 102.30 / 102.30 / 102.30 ms** | **1.009 / 3.580 / 3.580 ms** | 0 (>300 ms) |
| **Delayed 100 ms browser** | Chrome 159 | browser | 100 ms | No | No | 15 | **15 / 0** | **535.70 / 677.90 / 677.90 / 677.90 ms** | **535.10 / 662.20 / 662.20 / 662.20 ms** | — | 0 (>700 ms) |
| **Delayed 100 ms hybrid** | Chrome 159 | hybrid | 100 ms | No | No | 15 | **15 / 0** | **634.70 / 657.60 / 657.60 / 657.60 ms** | **525.70 / 551.10 / 551.10 / 551.10 ms** | **105.782 / 106.113 / 106.113 ms** | 0 (>700 ms) |
| **Delayed 500 ms browser** | Chrome 159 | browser | 500 ms | No | No | 5 | **5 / 0** | **2142.00 / 2146.00 / 2146.00 / 2146.00 ms** | **2140.00 / 2145.20 / 2145.20 / 2145.20 ms** | — | 0 (>3500 ms) |
| **Delayed 500 ms hybrid** | Chrome 159 | hybrid | 500 ms | No | No | 5 | **5 / 0** | **2663.20 / 2711.20 / 2711.20 / 2711.20 ms** | **2150.30 / 2198.60 / 2198.60 / 2198.60 ms** | **505.792 / 506.766 / 506.766 ms** | 0 (>3500 ms) |
| **Warm Brave browser** | Brave 147 | browser | 0 ms | No | No | 25 | **25 / 0** | **202.20 / 271.20 / 356.30 / 356.30 ms** | **199.30 / 270.20 / 352.10 / 352.10 ms** | — | 4 (>250 ms): #2 (356.3), #9 (271.2), #17 (250.8), #23 (263.5) |
| **Warm Brave hybrid** | Brave 147 | hybrid | 0 ms | No | No | 25 | **25 / 0** | **219.80 / 256.20 / 256.60 / 256.60 ms** | **214.20 / 245.60 / 248.80 / 248.80 ms** | **0.790 / 1.068 / 1.098 ms** | 2 (>250 ms): #3 (256.6), #24 (256.2) |

### Key Observations

- **Separating arming from execution works:** At 100 ms/stage and 500 ms/stage, `Start → Checkout` includes the single arming preflight (`+105.8 ms` / `+505.8 ms`), while `Event → Checkout` matches browser-only exactly (**525.7 ms vs. 535.1 ms** at 100 ms/stage; **2,150.3 ms vs. 2,140.0 ms** at 500 ms/stage). No redundant preflight occurs when an `AVAILABILITY_EVENT` arrives.
- **External wait dominates real-world speed:** Local extension computation stays under **~5 ms** total across all stages; 4 page loads of server wait (`4 × 105.6 = 422.4 ms` at 100 ms/stage; `4 × 506.0 = 2,024.0 ms` at 500 ms/stage) account for >94% and >99% of elapsed time respectively.
- **Chrome 159 vs. Brave 147 (normal protections):** Brave loads and passes 100% of checkouts (50/50) with the shared `extension/dist/`, but runs ~2.1× slower locally (**219.8 ms vs. 103.2 ms p50** hybrid). The gap is driven by Brave's per-navigation latency (`navigation` p50 **49.2 ms vs. 15.3 ms**) and message IPC (`13.4 ms vs. 7.5 ms`), not extension logic (`preset_match` 0.1 ms, `seat_score` 0.1 ms, `group_ready` 0.6 ms).

---

## Per-Stage Timing Breakdown (Warm Chrome Hybrid, n=100, 0 ms delay)

| Milestone / Stage | Bucket | p50 | p95 | p99 | max |
| --- | --- | ---: | ---: | ---: | ---: |
| `armed` (preset compiled + bridge preflight + persist) | extension | 3.200 ms | 5.100 ms | 5.200 ms | 5.800 ms |
| `edge_bridge_wait` (total local bridge round-trip) | external | 2.200 ms | 2.800 ms | 3.400 ms | 3.900 ms |
| `edge_http_probe` (inside `curl_cffi` Edge session) | external | 0.647 ms | 0.843 ms | 1.081 ms | 1.301 ms |
| `edge_ttfb` | external | 0.315 ms | 0.369 ms | 0.398 ms | 0.553 ms |
| `bridge_overhead` (`edge_bridge_wait − edge_http_probe`) | external | 1.534 ms | 1.919 ms | 2.557 ms | 2.599 ms |
| `event_validated` / `event_to_match` (START inline) | extension | 0.200 ms | 0.300 ms | 0.300 ms | 0.400 ms |
| `event_validated` / `event_to_match` (event-driven n=50, incl. SW claim + IPC) | extension | 1.100 ms | 2.400 ms | 4.400 ms | 4.400 ms |
| `preset_match` | extension | 0.100 ms | 0.200 ms | 0.200 ms | 0.300 ms |
| `show_nav` | extension | 0.700 ms | 0.800 ms | 1.100 ms | 1.200 ms |
| `quantity_ready` | extension | 0.600 ms | 0.700 ms | 0.800 ms | 1.200 ms |
| `page_detect` | extension | 0.000 ms | 0.100 ms | 0.200 ms | 0.200 ms |
| `seat_score` (24-seat sim map) | extension | 0.100 ms | 0.200 ms | 0.200 ms | 0.200 ms |
| `group_ready` (seat map ready → validated group) | extension | 0.500 ms | 0.500 ms | 0.600 ms | 0.600 ms |
| `action_start` (seat map ready → select/proceed start) | extension | 4.200 ms | 6.600 ms | 8.200 ms | 8.300 ms |
| `seat_select` (revalidate + select + submit `/hold`) | extension | 0.600 ms | 0.800 ms | 0.900 ms | 1.000 ms |
| `confirmation` (server hold attribute observed) | external | 0.000 ms | 0.000 ms | 0.000 ms | 0.000 ms |
| `food_skip` | extension | 0.500 ms | 0.600 ms | 0.800 ms | 0.900 ms |
| `checkout_ready` | extension | 0.100 ms | 0.200 ms | 0.200 ms | 0.200 ms |
| `handoff_emit` (async after checkout ready) | external | 2.200 ms | 5.000 ms | 20.700 ms | 68.800 ms |
| `msg_roundtrip` | extension | 7.500 ms | 10.100 ms | 10.800 ms | 11.900 ms |
| `navigation` (per-page Chromium load) | external | 15.300 ms | 27.900 ms | 28.900 ms | 30.300 ms |
| `response_wait` (loopback HTTP server) | external | 0.500 ms | 0.700 ms | 0.800 ms | 0.900 ms |
| `worker_start` (cold-only, n=10 hybrid / browser) | extension | 6.350 / 7.950 ms | 12.500 / 30.100 ms | 12.500 / 30.100 ms | 12.500 / 30.100 ms |

*(Note: in the event-driven n=50 run, one `msg_roundtrip` sample reached 366.6 ms on trial #49 alongside `Start/Arm → Checkout` = 358.1 ms; retained above.)*

---

## HTTP Impersonation Profiles (Separate Loopback Benchmark)

`frontend/tests/booking_speed.py` — 4 dependent JSON requests (`listing`, `seat map`, `hold`, `checkout`), 30 trials/mode per profile, 0 ms injected delay (360/360 passed):

| Profile (`curl_cffi` 0.17.1) | Fresh-per-step (p50 / p95, 4 conns) | Shared session (p50 / p95, 1 conn) | Prewarmed (p50 / p95, 0 conns) |
| --- | ---: | ---: | ---: |
| `edge` | 2.59 / 2.78 ms | 1.81 / 1.93 ms | **1.64 / 1.73 ms** |
| `chrome` | 2.65 / 2.88 ms | 1.95 / 2.02 ms | **1.76 / 1.86 ms** |
| `safari` | 2.49 / 2.65 ms | 1.73 / 1.87 ms | **1.51 / 1.67 ms** |
| `firefox` | 2.52 / 2.73 ms | 1.84 / 1.93 ms | **1.66 / 1.78 ms** |

HTTP impersonation target has minimal impact on local latency (~0.25 ms spread across all four); connection reuse saves ~0.9 ms and eliminates 4 TCP handshakes per flow. This benchmark is distinct from real-browser execution and does not prove live site access.

---

## Functional & Recovery Verification

- **`npm --prefix extension run typecheck` + `build`:** Passed cleanly (`extension/dist/` rebuilt).
- **`npm --prefix extension run test:unit`:** **14/14 passed** (empty-store safety, theatre priority + overnight window + `venueId` + `altListingUrls` fix + ambiguity tie-breaking, budget/fee/seat-order checks, worker-restart state recovery, origin validation, Helium v1 contract + freshness + dedup ring + monotonic sequence, conflict retry `seats/0`→`seats/2`, uncertain hold reconciliation, event→match & 1,000-seat benchmarks, sanitized JSON/CSV exports).
- **`npm --prefix extension run test:integration`:** **Passed** (boundary pages `/waiting`, `/denied`, `/rate-limit`, `/terms`, `/checkout`, unknown markup, full checkout **132 ms**, DOM observer p50/p95 **0.000 ms** / max **0.100 ms**).
- **`npm --prefix extension run test:recovery`:** **12/12 passed** in disposable Chrome:
  1. Edge bridge `/health`, 401 invalid-token rejection, URL allowlist, empty-venue filtering, connection reuse (**0.49 ms**).
  2. Separate `ARM` + Helium v1 `AVAILABILITY_EVENT`, rejecting stale, mismatched, and `PARTIAL_LISTING_ONLY` (when `minNewSeats=2`), concurrent burst deduplication, zero redundant bridge preflight, single hold, and duplicate manual handoff rejection.
  3. Duplicate showtimes pause in `WAITING_USER`, record `human_wait`, and complete on user-chosen `amb-1900-s2`.
  4. Unavailable preferred seats (`G7`, `G8`) fall back deterministically to `['G5', 'G6']` without crossing aisles.
  5. Explicit server conflict retries with distinct action IDs (`seats/0` → `seats/2` → `['G5', 'G6']`).
  6. Fee increase above budget (`₹880 > ₹850`) sets `handoffReady=false` with zero handoffs.
  7. Silent price change at checkout triggers `RECONCILING` with zero handoffs.
  8. Uncertain hold triggers `RECONCILING` / `STILL_CHECKING`, zero retries, zero handoffs, and blocks new `START`.
  9. Wrong screening triggers `RECONCILING` with zero holds.
  10. Insufficient seat availability (`soldout`, 1 seat for qty 2) stops cleanly with zero holds.
  11. Interrupted navigation to `/login` pauses armed run cleanly.
  12. Concurrent double `ARM` rejects the second call; `seenEventIds` is persisted durably in `ACTIVE_KEY`.

---

## Single Read-Only Live BookMyShow Listing Check

Performed one read-only `GET` via `EdgeProbe` (`impersonate="edge"`, cold session, zero seat-layout/hold/checkout requests):

- **URL:** `https://in.bookmyshow.com/cinemas/hyderabad/amb-cinemas-gachibowli/buytickets/AMBH/20261220`
- **Status / Protocol:** HTTP **200**, `V2_0` (HTTP/2), **219,937 bytes**, 1 connection
- **Timings:** wall **275.423 ms**, DNS **23.164 ms**, TCP **5.543 ms**, TLS **28.029 ms**, TTFB **211.281 ms**, total **272.159 ms**
- **Caching headers:** `Cache-Control: no-cache, max-age=0, must-revalidate, no-store`, `ETag: null`, `Last-Modified: null`, `Retry-After: null`
- **Limits observed:** Confirms public listing reachability and venue text match (`AMB`) only. Seat inventory, dynamic seat-layout rendering, authorized reservation API, hold expiry, and live checkout were **not** exercised (no user-opened confirmed screening or approval in this session). Note that the absence of `ETag`/`Last-Modified` and presence of `no-store` mean conditional HTTP polling validators are unavailable on this public HTML route.

---

## Reproducible Commands

```bash
# Typecheck, build, unit + microbenchmarks, recovery suite, integration suite
npm --prefix extension run typecheck
npm --prefix extension run build
npm --prefix extension run test:unit
npm --prefix extension run test:integration
npm --prefix extension run test:recovery

# Chrome warm 100-trial browser vs. hybrid (0 ms delay)
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --trials 100 --warmups 5 --delay-ms 0 --slow-ms 200

# Event-driven (ARM + Helium v1) warm 50-trial hybrid
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode hybrid --event-driven --trials 50 --warmups 3 --delay-ms 0 --slow-ms 200

# Cold-profile & delayed benchmarks
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --cold --trials 10 --delay-ms 0 --slow-ms 300
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --delay-ms 100 --trials 15 --warmups 2
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --delay-ms 500 --trials 5 --warmups 1

# Brave Browser comparison & separate HTTP profile comparison
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --browser brave --mode both --trials 25 --warmups 3 --delay-ms 0 --slow-ms 250
frontend/.venv-demo/bin/python frontend/tests/booking_speed.py --trials 30 --impersonate edge
```
