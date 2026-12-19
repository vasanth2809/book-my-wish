# Book My Wish — Chrome Extension (Manifest V3)

A fast, user-controlled Manifest V3 Chrome extension for BookMyShow Hyderabad movie checkout assistance, paired with an automated local rehearsal simulator.

## Architecture

```text
extension/
├── manifest.json            # Manifest V3 config (activeTab, storage, sidePanel, notifications, webNavigation, alarms, tabs, scripting)
├── build.mjs                # Reproducible esbuild script -> extension/dist/
├── icons/                   # Generated PNG icons (16, 48, 128)
├── dist/                    # Unpacked build ready for Chrome "Load unpacked"
├── src/
│   ├── shared/              # Types, versioned storage schema, INR/IST formatting, seeded venues, Chrome API types
│   ├── core/                # Pure deterministic show matcher & contiguous-seat ranker (zero network/model calls)
│   ├── adapters/            # PlatformAdapter interface + BookMyShow (live assist) + local simulator adapters
│   ├── content/             # Coalesced MutationObserver, local matching/ranking, highlight banners
│   ├── background/          # Service worker: serialized run store, tab state machine, alarms, notifications, deck handoff
│   └── sidepanel/           # Compact Book My Wish side panel (Run, Wishes, Timing tabs)
└── tests/
    ├── unit.test.ts         # Deterministic unit tests + 1,000-seat benchmark
    ├── simulator_server.py  # Dynamic synthetic booking site (AMB 2-ticket, INOX 1-ticket, boundary & error pages)
    └── test_extension.py    # Selenium BiDi integration & latency benchmark suite
```

## Build & Install in Chrome

1. **Build the unpacked extension** (uses the existing `esbuild` and `typescript` installed in `frontend/node_modules`):
   ```bash
   cd extension
   npm run typecheck
   npm run build
   ```
   This outputs the unpacked bundle to `extension/dist/`.

2. **Load unpacked in Chrome**:
   - Open `chrome://extensions`.
   - Enable **Developer mode** (top right).
   - Click **Load unpacked**.
   - Select `extension/dist/`.
   - Pin **Book My Wish** in the toolbar and click its icon to open the side panel.

## Permissions & Security Boundaries

- **Host permissions**: `https://in.bookmyshow.com/*`, `http://127.0.0.1/*`, `http://localhost/*`.
- **APIs**: `activeTab`, `storage`, `sidePanel`, `notifications`, `webNavigation`, `alarms`, `tabs`, `scripting`.
- **Human-control boundaries**: By default in live BookMyShow mode (`LIVE_ASSIST`), the extension reads visible state, highlights matched shows and suggested seats, and stops at cinema terms, login, waiting room, access denied (403), rate limit (429), CAPTCHA, unknown markup, and order-summary / contact-details checkout. In the **Timing** tab you can optionally enable **Auto-advance live BookMyShow through checkout handoff** (and separately **Pre-approve displayed cinema terms modal for this run**), which runs show → quantity → accessible picker → seat selection → proceed → skip food locally with zero LLM calls. Login, waiting room/queue, 403/429, CAPTCHA, ambiguous duplicate showtimes, over-budget totals, contact details, and payment always remain strictly under user control.
- **Note on live BMS selectors**: Live `quantity`, `open_accessible`, `proceedFromSeatMap`, and `acceptTerms` rely on accessible roles/text (`How many seats?`, `Select Seats`, `Open accessibility seat selection`, `Pay ₹…`, `Accept`, `Skip`) rather than obfuscated CSS classes; verify them once in your ordinary Chrome session after reloading `extension/dist/`.
- **Sanitized exports**: Timing exports (JSON/CSV) strip email addresses, phone numbers, and query tokens.

## Configuring a Wish

Open the **Wishes** tab in the side panel to create, edit, duplicate, select, or delete presets. A fresh installation has no built-in screenings.
- Open a dated theatre listing and click **Use current listing**. Select a detected screening to fill the title, venue, city, date, time, language, format and listing URL from the page. Edit the preset as needed.
- Set one preferred theatre (and optional platform **Venue ID**, e.g. `AMBH` / `IGMH`), then enter alternative theatres, optional **Alt venue IDs**, and optional **Alt listing URLs** in priority order. Use the exact showtime or an inclusive From/To time window, including overnight windows. Enter ticket quantity, preferred categories, rows, seat numbers and maximum total budget. A budget of zero leaves the monetary cap unset.
- Configure optional watcher trigger fields: **Min newly available seats** and **Wait for availability event**. Use **Arm** in the Run tab to compile the preset, prepare the tab, and run the optional one-shot Edge bridge listing preflight without firing booking clicks until an `AVAILABILITY_EVENT` arrives. See [astra-watcher-integration.md](../docs/astra-watcher-integration.md) for connecting Helium's proposed watcher.
- Theatre name suggestions are available for Hyderabad and custom theatres are supported. The extension uses the current listing URL and recorded preset, with no preconfigured dated cinema links.
- Previous unused generated sample presets are removed on storage migration. Previously used presets and current checkout runs are retained.
- Monetary values are stored in **integer paise** and formatted as INR.
- Optional sale reminders use `chrome.alarms` and always show **"Time to check"**, never *"Seats available"*.

## Local Simulator Demo & Testing

Run the deterministic unit tests and 1,000-seat ranking benchmark:
```bash
cd extension
npm run test:unit
```

Start the local synthetic booking site:
```bash
frontend/.venv-demo/bin/python extension/tests/simulator_server.py
```
Then open `http://127.0.0.1:4177/listing` (or `?scenario=inox`, `?scenario=duplicate`, `?scenario=conflict`) in Chrome with the extension side panel open. Import the fixture screening using **Wishes → Use current listing**, select the desired show, set quantity two, preferred seats G7 and G8, budget ₹850, then save and start the run. Synthetic titles and showtimes come from the local test fixture.

Run the Selenium BiDi Chrome extension integration and latency suite:
```bash
cd extension
npm run test:integration
```

Run the comprehensive functional, recovery, deduplication, and Edge-bridge suite in Chrome:
```bash
cd extension
npm run test:recovery
```

## Edge HTTP bridge + extension

From the repository root, start the local HTTP client:

```bash
frontend/.venv-demo/bin/python extension/edge_bridge.py
```

The bridge listens on `http://127.0.0.1:4188` and prints a local authentication token. Open the extension's **Timing** tab, paste the token under **Edge HTTP bridge**, and click **Save bridge**. Choose your wish, open the corresponding public listing in the original browser tab, then click **Start**. Clear the token to use the browser-only workflow again. If the bridge restarts, enter its new token.

The bridge makes a single read-only listing request per Start using a persistent `curl_cffi` session with `impersonate="edge"`. It checks the movie, venue and time text in the returned HTML before the extension continues. The extension validates actual show and seat information in the browser. The local simulator runs its complete booking rehearsal; live mode assists with the official site's ordinary controls. Cinema terms, contact details and payment stay in the user's browser. The bridge reports HTTP status, request time and time to first byte, and the extension records the HTTP and bridge round-trip timings separately.

To benchmark browser-only, hybrid, event-driven (`ARM` + Helium v1 `AVAILABILITY_EVENT`), cold, delayed, and Brave runs with disposable profiles and temporary simulator/bridge servers:

```bash
# 100 warm trials each: browser-only vs. hybrid (0 ms injected delay)
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --trials 100 --warmups 5 --delay-ms 0 --slow-ms 200

# 50 warm event-driven trials (ARM + Helium v1 producer)
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode hybrid --event-driven --trials 50 --warmups 3 --delay-ms 0 --slow-ms 200

# Cold, delayed (100 ms / 500 ms), and Brave comparison
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --cold --trials 10 --delay-ms 0 --slow-ms 300
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --delay-ms 100 --trials 15 --warmups 2
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --mode both --delay-ms 500 --trials 5 --warmups 1
frontend/.venv-demo/bin/python -u extension/tests/test_hybrid.py --browser brave --mode both --trials 25 --warmups 3 --delay-ms 0 --slow-ms 250
```

In the optimized suite, **360/360** real-browser checkouts succeeded with **0 failures** (Chrome 159: 310/310, Brave 147: 50/50) and `edge_bridge.py` supports `--impersonate` (default `edge`) plus a loopback `GET /health` endpoint with `TCP_NODELAY`. See [astra-benchmark-report.md](../docs/astra-benchmark-report.md) for the full before/after report, per-stage timings, slow trials, and HTTP impersonation comparison.

## Deck Handoff Setup

Configure the **Book My Wish deck origin** in the **Timing** tab (default `http://127.0.0.1:5173`).
- On simulator checkout (or when clicking **Send checkout to deck**), the extension emits one sanitized handoff `POST` to `<deckOrigin>/api/handoff` targeting `/runs/{runId}/takeover`.
- No cookies, payment URLs, credentials, or contact details are transmitted.
- If the receiver is unreachable, the side panel clearly displays **DISCONNECTED**.

## Live Compatibility & Limits

- **Verified in unit and synthetic Chrome extension tests**: Schema validation, show matching, duplicate showtime detection, aisle/budget/isolated-gap/conflict seat ranking, boundary page classification (`WAITING_ROOM`, `ACCESS_DENIED`, `RATE_LIMITED`, `TERMS`, `CHECKOUT`, `UNKNOWN`), sanitized JSON/CSV export, and 1,000-seat ranking speed. The full-flow regression test starts a run through the extension's normal run-control message, survives full-page navigations, selects G7 + G8, reaches the simulated ₹820 checkout (₹760 subtotal + ₹60 fees, with a ₹850 test budget), and verifies a single handoff to the local receiver.
- **Unverified on live BookMyShow production**: End-to-end live automated seat-hold/checkout via the extension has not been executed. Earlier baseline tests observed HTTP 403 for a headless Chrome probe and HTTP 200 for `curl_cffi` public listing GETs (250–287 ms), while an ordinary user-operated Chrome session reached the real INOX GSM Mall contact-details form after user-approved terms.
- **Platform extensibility**: `PlatformAdapter` supports adding District and IPL adapters without changing the run manager, storage schema, or side panel.

## Measured Results (19 December 2026)

See the complete report in [astra-benchmark-report.md](../docs/astra-benchmark-report.md).

| Metric | Measured | Target | Baseline reference |
| --- | --- | --- | --- |
| Event → preset match (unit, n=100 warm) | p50 **0.019 ms** / p95 **0.025 ms** / max **0.316 ms** | p95 < 10 ms | — |
| Event → preset match (Chrome IPC + claim, n=50) | p50 **1.100 ms** / p95 **2.400 ms** / max **4.400 ms** | p95 < 10 ms | — |
| 1,000-seat deterministic ranking (n=100 warm) | p50 **0.309 ms** / p95 **0.837 ms** / max **1.973 ms** | p95 < 10 ms | p50 1.276 ms / p95 1.438 ms |
| Seat map ready → validated group (Chrome, n=100) | p50 **0.500 ms** / p95 **0.500 ms** / max **0.600 ms** | p95 < 50 ms | — |
| DOM mutation detection callback (n=50 warm) | p50 **0.000 ms** / p95 **0.000 ms** / max **0.100 ms** | p95 < 20 ms | < 0.1 ms |
| Warm Chrome hybrid checkout, 0 ms delay (n=100) | p50 **103.2 ms** / p95 **123.4 ms** / max **264.6 ms** | p95 < 500 ms | Orig. 121 / 1,277 ms; preset 98 / 201 ms |
| Warm Chrome event-driven checkout, 0 ms delay (n=50) | Event→checkout p50 **99.0 ms** / p95 **153.8 ms** / max **316.4 ms** | p95 < 500 ms | — |
| Warm Brave 147 hybrid checkout, 0 ms delay (n=25) | p50 **219.8 ms** / p95 **256.2 ms** / max **256.6 ms** | p95 < 500 ms | — |
| Edge HTTP listing (warm loopback, n=100) | p50 **0.647 ms** / p95 **0.843 ms** / max **1.301 ms** | — | p50 0.92 ms / p95 3.48 ms |
| Live public AMB listing (single cold GET, HTTP/2) | **275.423 ms** (TTFB **211.281 ms**, HTTP 200, `no-store`) | — | 174–203 ms warm samples |

`npm run typecheck` checks the production browser source, `npm run test:unit` builds and runs the 14 Node unit/contract tests, `npm run test:integration` runs the Chrome boundary/checkout/observer suite, and `npm run test:recovery` runs the 12-case recovery, deduplication, and Edge-bridge suite.
