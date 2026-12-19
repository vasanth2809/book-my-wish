# Full-Automation Audit & End-to-End Seamless Hybrid Prompt (Book My Wish)

Act as a senior Chrome Manifest V3, TypeScript, and Python systems engineer with full access to this repository and the user's browser test environment. Your job is to **find and fix every remaining bug**, make the **tool ↔ extension ↔ browser connection truly seamless**, and make the **entire preset-to-checkout-handoff workflow automatic with zero manual listing opening and zero LLM calls in the runtime loop**.

Do not push the user into manual setup loops (re-pasting tokens, manually opening/refreshing listing tabs, manually fixing title punctuation). Automate everything that can safely and legitimately be automated, verify every stage end-to-end, and report exact measured timings and honest remaining limits.

---

## Current Repository Architecture & Working State

### Files
- `extension/edge_bridge.py` — Authenticated loopback HTTP server (`http://127.0.0.1:4188`, `TCP_NODELAY`, `GET /health`, `POST /probe`, `--impersonate`, persistent `curl_cffi` Edge session). Checks static listing HTML markers (title, venues, showtime) once during arming/start and returns HTTP/TLS/TTFB/cache-header telemetry.
- `extension/manifest.json` / `extension/build.mjs` / `extension/dist/` — MV3 extension (`activeTab`, `storage`, `sidePanel`, `notifications`, `webNavigation`, `alarms`, `tabs`, `scripting`; host permissions for `https://in.bookmyshow.com/*`, `http://127.0.0.1/*`, `http://localhost/*`).
- `extension/src/shared/` — `types.ts`, `schema.ts` (versioned storage keys `STORAGE_KEY`, `ACTIVE_KEY`, cold `TIMINGS_KEY`), `chrome.d.ts`, `format.ts`, `venues.ts`, `wishDraft.ts`.
- `extension/src/core/` — `availability.ts` (accepts compact `AvailabilityEvent` and Helium's `AvailabilityEvent` v1 envelope, strips seats from partial events, enforces `holdClaimed: false`, freshness, durable `seenEventIds` + monotonic `(sourceType, dedupKey, sequence)`), `showMatcher.ts` (theatre priority, `venueId`/`altVenueIds`, `altListingUrls`, overnight windows, price tie-breaking, ambiguity detection), `seatSelector.ts` (single-pass contiguous sliding window, aisle/gap/budget/conflict rules, vertical+horizontal center bias when rows/seats unset), `syntheticEvents.ts`.
- `extension/src/adapters/` — `types.ts`, `registry.ts`, `simulator.ts`, `bookmyshow.ts` (live assist + opt-in auto-advance using semantic roles/labels).
- `extension/src/background/` — `index.ts` (service worker, `ARM` vs `START`, single-claim `AVAILABILITY_EVENT`, `edgeProbe`, async `deliver()`, auto tab+window focus on `CHECKOUT`), `runManager.ts` (state machine + durable single-action IDs), `storage.ts` (tiny `ACTIVE_KEY`, deferred cold `TIMINGS_KEY`), `edgeProbe.ts`, `handoff.ts`.
- `extension/src/content/` — `index.ts` (`selfMutating` + `awaitingAction` guards for simulator navigation, SPA `dirty` re-evaluation for live BMS, targeted pre-proceed seat revalidation), `observer.ts` (microtask-coalesced `MutationObserver`), `highlight.ts`.
- `extension/src/sidepanel/main.ts` — Run / Wishes / Timing UI, `Use current listing`, **Arm** / **Start**, coalesced `storage.onChanged` sync, `Timing` table + sanitized JSON/CSV export, opt-in toggles `autoAdvanceLive` and `autoAcceptTermsLive` (both default `false`).
- `extension/tests/` — `unit.test.ts` (16 tests), `simulator_server.py`, `synthetic_producer.py`, `test_extension.py`, `test_hybrid.py`, `test_recovery.py` (12 real-Chrome recovery & bridge tests).
- Docs — `docs/astra-benchmark-report.md`, `docs/astra-watcher-integration.md`, `docs/booking-mvp.md`, `extension/README.md`. Leave `docs/helium/` untouched unless asked.

### Verified Baseline (19 Dec 2026)
- `npm --prefix extension run typecheck` + `build` + `test:unit` (16/16), `test:recovery` (12/12), `test:integration`: **all pass**.
- Local simulator benchmarks (`extension/dist/`, disposable profiles, 0 failures):
  - **Chrome 159 warm hybrid (n=100, 0 ms delay):** Start→checkout **p50 103.2 ms / p95 123.4 ms / max 264.6 ms**; post-edit check (n=20): **p50 99.25 ms / p95 107.00 ms / max 116.30 ms**.
  - **Chrome 159 event-driven (`ARM` + Helium v1, n=50):** Event→checkout **p50 99.0 ms / p95 153.8 ms**; end-to-end event→match **p50 1.1 ms / p95 2.4 ms**.
  - **1,000-seat rank (n=100):** **p50 0.311 ms / p95 0.834 ms**.
  - **Brave 147 warm hybrid (n=25):** **p50 219.8 ms / p95 256.2 ms**.
  - **Single cold public BMS GET (`AMBH/20261221`):** HTTP 200 HTTP/2 in **275–484 ms** (`Cache-Control: no-cache, max-age=0, must-revalidate, no-store`, no `ETag`/`Last-Modified`).
- Live BookMyShow rehearsal (Dune: Part Three, Mon 21 Dec 2026, `AMBH/20261221`):
  - **Manual browser-agent run (`01:30 PM`):** Reached `/order-summary/ET00491771/AMBH` (`Contact Details`) with **`GOLD K6, K7` (₹590 pre-fee)**; estimated active BMS site time ~4–6 s (excluding LLM pauses).
  - **Live extension run (`10:15 AM`, `AUTO LIVE`):** `edge_bridge.py` matched in **297.3 ms** (TTFB **280.6 ms**), extension automatically clicked `10:15 AM` and entered `/seat-layout/ET00491771/AMBH/124182/20261221`, then paused at the `"How many seats?"` modal. That modal cutoff bug was just patched in `bookmyshow.ts` and rebuilt, **but has NOT been re-tested live yet**.

---

## Known Bugs, Gaps, and Friction Points to Fix

1. **Extension refuses to open the listing itself (must be automated):**
   - `arm()` in `extension/src/background/index.ts` currently rejects with `"Open a saved listing in the booking tab."` if the user doesn't manually open the wish's `listingUrl`.
   - **Fix:** When the user clicks **Start** or **Arm** (or triggers via a saved preset / future watcher event), automatically reuse an existing tab matching the wish's `listingUrl` / `altListingUrls` (preserving any live queue/waiting-room/checkout tab!) or open it via `chrome.tabs.create({ url: wish.listingUrl, active: true })`, wait for `webNavigation.onCompleted` / `content.js` handshake, and immediately arm/run. Support ordered fallback to `altListingUrls` when the primary venue has no matching screening (never abandoning a live queue/hold!).
2. **Clunky bridge ↔ extension connection (make it seamless):**
   - Today the user must start `edge_bridge.py` in a terminal, copy a new random token on every restart, paste it into **Timing → Edge HTTP bridge**, and click **Save bridge**.
   - **Fix:** Add **Chrome Native Messaging** (or a single-command macOS launcher/installer registering a local Native Messaging host manifest pointing to `edge_bridge.py`) so the extension auto-launches/checks the bridge with **zero token copy-pasting** and displays a live **Bridge: Connected / Starting / Unavailable** indicator. Keep loopback-only security and fail gracefully to browser-only mode when absent.
   - Also allow optional local **command/deck integration** (or local control panel) so an external script/watcher or the Book My Wish deck can start/arm/inspect a run and pull timing JSON without fighting Chrome's docked Side Panel.
3. **Wish matching & venue parsing friction:**
   - Users naturally enter `"Dune 3"` and `"AMB"` while BMS displays **`Dune: Part Three (UA16+)`** and **`AMB Cinemas: Gachibowli`**.
   - `bookmyshow.ts` `readBmsVenueFromUrl()` checks `<h1>` (absent on BMS's AMB cinema page!), so it falls back to the URL slug `amb cinemas gachibowli` (no colon `:`).
   - `edge_bridge.py` `normalized()` was just fixed to strip punctuation (`amb cinemas gachibowli` now matches `AMB Cinemas: Gachibowli`), **but** `showMatcher.ts` still uses strict equality for `movieTitle` and `venue` (only `venueId` matches loosely). Add smart, conservative normalization/alias matching (strip age ratings like `(UA16+)`, punctuation, `"cinemas"` noise, optional exact-title aliases) while keeping **strict ambiguity detection** for duplicate same-time screenings and never matching an unrelated film!
   - Also double-check `Use current listing` so it picks the exact showtime the user selects and cleans `"Book"` suffixes/noise cleanly.
4. **Live BookMyShow DOM stages — audit & verify EVERY step end-to-end (zero LLM):**
   - **Stage 1 (`LISTING` → `QUANTITY`):** Just patched `getBodySample()` to prepend visible dialog text + `findOverlayContainer()` for `"How many seats?"` and `"Terms & Conditions"` modals mounted past char 16,000 at the bottom of `<body>` (even without `role="dialog"`). **Re-verify live**!
   - **Stage 2 (`QUANTITY` → `SEAT_MAP`):** Verify `selectQuantity()` reliably selects `1..6` (pill buttons / `<li>` / `<input type="range">`) and clicks `Select Seats`, dismissing the modal cleanly.
   - **Stage 3 (`SEAT_MAP` loading & accessible picker vs full seat grid):**
     - `bookmyshow.ts` clicks `Open accessibility seat selection` (a circular `♿` icon with `aria-label="Open accessibility seat selection"`).
     - **Critical bug risk:** BMS's accessibility seat picker modal may display **only one category/row at a time** behind `<select>` dropdowns! If `readBmsSeats()` only inspects the currently visible row, `seatSelector.ts` cannot pick the true `"middle of middle"` across rows `A..Q` (e.g., `K6–K7` or `I10–I11`). Either parse the rendered BMS seat grid directly (including aisle gaps & row alignment!) **or** deterministically iterate/select the middle category/row inside the accessibility modal, always verifying availability, pre-fee price, and budget!
   - **Stage 4 (`selectSeats` → `proceedFromSeatMap`):** Verify clicking `Pay ₹ 295` / `Pay ₹ 590` triggers the Terms modal (and verify `run.actions` prevents double-clicking).
   - **Stage 5 (`TERMS` → `CONFIRMING` → `FOOD` → `CHECKOUT`):**
     - Verify `findTermsModal()` + `acceptTerms()` works cleanly when `autoAcceptTermsLive` is checked (and pauses cleanly with `Approval required` when unchecked!).
     - Verify `CONFIRMING` (`Confirming your seats!`) waits silently without clicking or timing out into `RECONCILING`.
     - Verify `FOOD` (`Skip`) clicks once and transitions to `/order-summary/...`.
     - Verify `CHECKOUT` (`Contact Details` / `Payments & Order Summary`) sets `HUMAN_CONTROL`, shows the banner, brings the tab & window straight to the front (`chrome.tabs.update` + `chrome.windows.update`), emits at most one deck handoff, and **stops strictly before filling contact details or payment**.
5. **UI / debugging / testability gaps:**
   - `sidepanel/main.ts` `resolveActiveTab()` uses `chrome.tabs.query({ active: true, currentWindow: true })`, which fails if the extension UI is opened in a regular tab instead of the docked Side Panel. Fall back cleanly to the tracked/most-recent supported booking tab when opened as a standalone tab.
   - Add a **realistic BookMyShow-style SPA fixture** in `extension/tests/` (including seat grid > 20,000 chars ahead of portal modals `"How many seats?"` and `"Terms & Conditions"`, no `role="dialog"`, accessible picker with category/row `<select>`, `Pay ₹ 590`, `Confirming your seats!`, F&B `Skip`, and `Contact Details` modal) so **every live BMS DOM path** is regression-tested and benchmarked automatically in Chrome!
   - Note that `chrome_devtools` MCP in Antigravity cannot see docked Side Panels, blocks `chrome://` URLs, and may deny `evaluate_script`. Work around this cleanly in testing via ChromeDriver/Playwright with `--user-data-dir` + `enable_webextensions` on local fixtures, and by exposing sanitized timing export / optional loopback debug status from the extension/bridge when running dev tests.
6. **Hard safety & performance constraints (preserve strictly):**
   - **Zero LLM/API calls** in the runtime decision loop.
   - Keep `ACTIVE_KEY` tiny and durable (`runId`, `version`, `actions`, `hold`, `seenEventIds`, `lastSequenceByKey`), and keep timing telemetry in cold deferred `TIMINGS_KEY`.
   - Maintain **at-most-one reservation/hold/handoff per run**; reconcile conservatively on uncertain status or price change.
   - **Always hard-stop** at `LOGIN`, `WAITING_ROOM` (queue), `ACCESS_DENIED` (403 / CAPTCHA / Turnstile / verify you are human), `RATE_LIMITED` (429), ambiguous duplicate showtimes, over-budget totals, `UNKNOWN` layouts, contact details, and payment. Never bypass anti-bot/CAPTCHA/403/queue controls or collect/enter credentials or payment details.
   - Targets: event→match p95 < 10 ms, 1,000-seat rank p95 < 10 ms, seat map→action-ready group p95 < 50 ms, warm simulator hybrid p95 < 500 ms (currently 107–123 ms), live BMS preset-to-checkout-handoff as fast as site latency allows (aim 1–3 s active site time + zero operator clicks before checkout handoff).

---

## Deliverables Expected
1. Seamless auto-open/reuse of listing tabs from **Start** / **Arm** / watcher event (no manual tab opening required).
2. Zero-friction bridge integration (Native Messaging or local auto-discovery/health status, no token re-pasting across restarts) with graceful browser-only fallback.
3. Fixed smart matching (`Dune 3` / `AMB` / `AMBH` / `(UA16+)` / colon normalization) while keeping exact-screening safety and ambiguity prompts.
4. Fully verified `bookmyshow.ts` live SPA flow (tested on both a >20 KB BMS-style SPA fixture in ChromeDriver AND one clean live BMS rehearsal up to `/order-summary/...` with zero LLM calls and payment left to the user).
5. Updated `extension/dist/`, passing `typecheck`, `test:unit`, `test:integration`, `test:recovery`, new BMS-SPA E2E test, and before/after millisecond stage timings (including real end-to-end live extension `Timing → Export JSON`).
6. Concise updated `extension/README.md` with single-step setup.
