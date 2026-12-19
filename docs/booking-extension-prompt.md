# Implementation prompt — Book My Wish Chrome extension

You are a senior Chrome extension engineer and performance engineer. Build the complete Book My Wish Manifest V3 extension inside this repository. Write and test the actual code, produce an unpacked extension that can be installed in Chrome, and document the verified capabilities and installation process.

## Objective

Help a user reach a correct BookMyShow movie checkout quickly in their existing Chrome browser on macOS. Preserve the official browser session and make the selected screening, seats, price and current progress visible. Hand control to the user for login, cinema terms, contact details and payment. For the existing Book My Wish project, support a complete automated local rehearsal of the same flow.

Start with BookMyShow movies in Hyderabad. Design a small adapter interface so District movies and IPL stand selection can be added later. Deliver the BookMyShow flow thoroughly before adding other platforms.

## Existing project context

Read these files before changing the code.

- `docs/booking-mvp.md` contains the agreed booking workflow, real browser measurements and extension timing results.
- `docs/live-booking-session-2026-12-19.md` records the real INOX checkout rehearsal.
- `frontend/tests/extension_speed.py` contains a working temporary Manifest V3 benchmark.
- `frontend/tests/extension_listing_probe.py` contains a timing-only public listing probe.
- `frontend/tests/booking_speed.py` benchmarks the Chrome-impersonated HTTP client and local simulated checkout.
- `frontend/src/types.ts`, `frontend/src/lib/mockAdapter.ts` and `frontend/src/data/run.json` define the existing simulator and must inform integration with the booking deck.

Observed measurements on this Mac provide a baseline.

| Operation | Measured result |
| --- | --- |
| Live public BMS listing, curl_cffi with Chrome impersonation | 250–287 ms |
| Four local JSON fetches, warm curl_cffi | 1.45 ms median |
| Four equivalent local JSON fetches, Chrome extension | 2.90 ms median |
| Extension messaging round trip | 0.50 ms median |
| DOM mutation observer callback | Below 0.1 ms timer resolution in most trials |
| Live Chrome, show selection to seat-layout loading | 2.29 s observed |
| Live Chrome, seat selection | 0.85 s observed |
| Live Chrome, skip food to contact-details form | 1.76 s observed |

The curl client retrieved public listings successfully. Its live reservation and checkout capabilities remain unverified. A disposable headless Chrome extension probe received HTTP 403. An ordinary user Chrome session reached the real contact-details form, following user approval of cinema terms. Use that distinction when selecting an implementation and reporting test results.

## Required architecture

Create a new `extension/` directory with readable TypeScript, a Manifest V3 manifest, and a reproducible build that produces `extension/dist/` for Chrome's Load unpacked action. Reuse the existing project's TypeScript conventions and visual language. Keep dependencies small and use Chrome's native APIs wherever possible.

| Component | Responsibility |
| --- | --- |
| Content script | Observe the current booking page, classify the visible state, read showtimes and seats, highlight the matching option and support user-initiated interaction with the site's ordinary controls. |
| Platform adapters | Translate the visible page into a typed show, seat map and checkout state. Implement BookMyShow and the local simulator first. |
| Seat-selection module | Pure deterministic ranking and budget validation. Runs locally without model or network calls. |
| Side panel | Saved wishes, booking controls, preferred seats, progress, timing, errors and checkout handoff. |
| Service worker | Coordinate one active run, handle permissions and messages, persist state, handle notifications and restore state when restarted. |
| Storage | Validate and persist presets, run metadata and sanitized performance events using versioned schemas. |
| Test harness | Deterministic synthetic booking website, extension integration tests, performance benchmarks and failure cases. |

Use official Chrome developer documentation to verify API behavior. Relevant APIs include content scripts, `chrome.scripting`, `chrome.runtime` messaging, `chrome.storage`, `chrome.sidePanel`, `chrome.notifications`, `chrome.webNavigation` and `chrome.alarms`.

Request permissions for the simulator and the exact official booking origins needed for user-approved live use. Use temporary `activeTab` access or appropriately scoped host permissions. Use a standard Chrome profile with the user's existing site session. Keep payment and contact information in the official site's own UI.

## User experience and booking flow

### 1. Save a wish

Create, edit, duplicate, select and delete wishes. Each wish supports:

- Movie name or any compatible movie, city, official listing URL, venue and branch.
- Preferred date, showtime, language and format (2D, 3D or premium format).
- Ticket quantity, maximum total in rupees, preferred seat category and rows, and optional preferred seat numbers.
- Whether fallback rows and categories are permitted, their priority and an optional sale reminder.

Allow multiple alternative venues with equal priority. Seed the venue list with AMB, AAA, Allu Cinemas and Prasad's in Hyderabad, plus a custom venue field. The user must be able to save an INOX GSM Mall wish as well. Keep all monetary calculations in integer paise and format them for INR display.

Provide a compact side panel in the existing Book My Wish style with the selected wish, actual page status, matching show, suggested seats, price and a timing view. Include Start, Pause, Resume, Stop and Take over controls. Make disabled and unavailable actions understandable.

### 2. Prepare and detect the screening

The user opens or chooses an official listing in the current Chrome tab and selects a wish. Validate the origin, city, venue, title, date, language and format before any booking action. Handle duplicate showtimes by exposing enough distinguishing information for the user to choose the intended screening.

Detect newly rendered showtimes and DOM changes in the open listing. Match the saved wish immediately and present the matching show. In the fully automated simulator, click the matching show and proceed. For the live page, guide the user directly to the matched normal site control and support user-initiated actions permitted by the platform. Verify the selected screening again after navigation.

Handle SPA route changes, listing reloads, delayed rendering and the site's waiting room. Preserve the original queue tab and let the site advance it. Surface access-denied pages, rate limits, authentication prompts and unknown layouts explicitly. Honor server cooldown information when applicable.

### 3. Select tickets and identify seats

Recognize the quantity selector and confirm the requested number of tickets. Read the seat map when it becomes available, including the accessible seat-selection UI if present. Normalize known seats into a typed representation with seat ID, row, ordinal, category, price, availability and aisle or section boundaries.

Implement a deterministic contiguous-seat algorithm.

- Filter by quantity, availability, permitted category and budget. Never infer availability from a missing seat or an unknown layout.
- For multiple tickets, respect aisle boundaries and choose a contiguous group. Prefer requested rows and seats, then proximity to the center and the configured fallback order.
- Respect visible seat-selection rules such as isolated-gap restrictions. If no valid block exists, show the reason and available alternatives.
- Revalidate the proposed group against the current map before the user acts. Use the site's normal selection controls and verify the displayed selected seats and quantity.
- If the server explicitly rejects a seat or it is no longer available, refresh the available map through the ordinary interface and present a newly ranked valid group. An uncertain reservation result requires reconciliation before another attempt.

The simulator must support the complete selection flow automatically, including a two-ticket scenario with adjacent seats G7 + G8 and a one-ticket INOX-style scenario with H04. These are fixture data. Actual live selections derive from the current official page and user preferences.

### 4. Checkout and handoff

Verify the selected show, seats, quantity and visible amount before the user proceeds. Show a preliminary ticket subtotal as such when fees or the payable total are still unavailable.

Detect cinema terms and present the approval boundary. The user accepts the official terms. Recognize the site's seat confirmation message, the optional food page and the order-summary or contact-details form. Offer a user-initiated Skip food action if supported by the ordinary site interface.

Once checkout is visible, enter human-control mode and stop any simulated or permitted booking input. Display the original tab, screening, selected seats, known amount and any actual expiry provided by the site. Display an unknown deadline when none is available. Keep the existing checkout open for the user to provide contact details and complete payment on the official site.

Provide a desktop notification and a user-triggered handoff to the existing Book My Wish deck at a configured, authenticated origin. Reuse its run and takeover routes where integration is available. Implement and test an adapter for the local deck or a local handoff receiver, with a visible disconnected state if the receiver is unavailable. The mobile experience must use the existing authenticated same-browser viewer and alert flow; a URL to a fresh booking session cannot establish session continuity.

Support outcome recording after the user checks the official order status, including Confirmed, Verified unsuccessful and Still checking. An incomplete transfer, expired timer or closed tab leaves the result uncertain until reconciled.

## Speed and reliability requirements

Treat speed as a first-class acceptance criterion. The critical path is the interval from availability or a usable page state appearing in Chrome to recognition, seat matching, user-ready selection and checkout handoff. Optimize the local work and measure the actual time awaiting the website.

- Use event-driven detection with narrowly scoped `MutationObserver` instances, navigation events and small relevant DOM reads. Coalesce bursts of unrelated mutations and avoid repeatedly scanning the whole page.
- Compile the deterministic matching logic once, keep the active preset in memory, and immediately process relevant changes. Perform expensive rendering and analytics outside the booking-critical path.
- Keep content-script decisions local. Send compact state changes across the extension message boundary, rather than sending DOM snapshots. Do not depend on a running service worker for every DOM event.
- Use readiness conditions instead of fixed sleeps. Avoid timers and redundant page navigation where a normal event or already-rendered data can signal the next step.
- Maintain one active run per booking tab with serialized state transitions, version checks and duplicate-action protection. Persist critical milestones before a user leaves the booking flow. Recover the UI from saved state when the worker restarts.
- If a documented, authorized HTTP integration becomes available, design its adapter to reuse a session, validate responses and respect provider limits. The current curl benchmark is a separate performance reference.
- Handle normal site security and queue behavior as observable states. When access is denied, report it and allow the user to continue through Chrome's ordinary interface.

Instrument `performance.now()` milestones for detection, preset match, show navigation, quantity readiness, seat-map readiness, seat scoring, selection, terms prompt, confirmation, food skip and checkout. Record external wait, extension processing time and human interaction separately. Include the end-to-end timestamp, p50, p95, maximum, successful attempts, errors and sample count. Export a sanitized JSON or CSV timing report from the side panel.

Use the following as local engineering targets to measure and refine, rather than as assumptions about production speed.

| Metric | Local target |
| --- | --- |
| Relevant DOM state appearing to identification | p95 below 20 ms |
| Ranking a representative seat map of 1,000 seats | p95 below 10 ms |
| Content script and service worker message round trip | p95 below 10 ms |
| Extension processing across a full synthetic booking | p95 below 100 ms, excluding injected server and human wait |
| Booking validation | 100% correct show, seat count and budget across deterministic fixtures |

Measure with at least 100 warm local repetitions and report cold startup separately. Add 100 ms and 500 ms per-stage delay conditions to show how website latency affects total time. If a performance target is missed, profile the specific bottleneck, improve it, and report the measured result.

### Compare compatible browsers

Keep Chrome as the baseline. Test the same built extension in Brave and, when available, Microsoft Edge. Both use Chromium's extension model, so keep a single shared codebase and feature-detect browser-specific APIs. Provide a compact extension popup or page if the side panel API is unavailable. [Chromium extension compatibility](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/)

Brave's built-in Shields can reduce third-party resource loading, which may improve page readiness. Verify listing, seat map, session continuity and checkout compatibility with the browser's ordinary protections enabled. [Brave Shields](https://brave.com/shields/)

Compare installed browser versions on the same Mac with identical synthetic fixtures, profile conditions, CPU load and network latency. Compare median and p95 times to visible showtimes, seat-map readiness, DOM detection, seat-ranking completion and checkout readiness, along with successful validations. Include memory usage if available. Select the browser that completes the flow reliably with the best measured timing; generic browser speed claims alone are insufficient.

The separate curl_cffi benchmark can compare its supported HTTP impersonation profiles (`chrome`, `edge`, `firefox`, `safari`). Brave lacks a dedicated target in the installed curl_cffi 0.17.1. These profiles represent HTTP/TLS behavior; a real browser comparison requires running the installed browser. Report these two kinds of measurements separately. [curl_cffi targets](https://curl-cffi.readthedocs.io/en/latest/impersonate/targets.html)

## Test and acceptance checklist

Build a realistic synthetic site with dynamic DOM transitions and fixtures that mimic the observable booking flow. Use an actual Chrome extension installation in automated tests. The existing Selenium BiDi extension benchmark demonstrates one working installation approach. Use the existing rehearsal scripts and dependency versions where practical.

The test suite must verify:

1. A new wish saves and survives browser or service-worker restart.
2. Only the intended show matches, including same-time screenings and delayed page loads.
3. One-ticket, multi-ticket, aisles, unavailable seats, category price limits, no valid contiguous block and explicit seat conflicts.
4. The synthetic flow advances from listing to checkout with exact expected seats and amount, without unnecessary delays.
5. Real-mode user approval and control are required at the applicable booking boundaries. Unknown and denied pages pause correctly.
6. Waiting-room, login, unknown markup, timeout, rate-limit, offline and worker-restart scenarios preserve the run and avoid duplicate reservations.
7. Optional food is skipped in the simulator and the checkout handoff is emitted once for the run.
8. The contact-details and payment state stops automated progression. Unverified payment outcomes remain unresolved.
9. Existing frontend build and rehearsal checks still pass.
10. The benchmark produces repeatable performance measurements and retains no sensitive data.

Run a single read-only public BookMyShow listing observation using ordinary Chrome only if live testing is authorized. Validate that expected visible content appears and record any access failure. To verify a real checkout, require the user's exact screening and ticket quantity, let the user handle live booking terms and payment, and measure the permitted progression without additional reservations. A local success is evidence of the extension's local correctness. Report production capabilities according to what was observed.

## Deliverables

- `extension/` with a complete installable Chrome Manifest V3 implementation, TypeScript source, side panel, storage, content scripts, adapters and build configuration.
- An unpacked build in `extension/dist/`, generated by a documented build command.
- A local simulator and automated functional and performance tests with documented run commands.
- `extension/README.md` with Chrome installation, permissions, configuring a wish, booking assistance, local demo, measurement instructions, handoff setup and current live compatibility.
- A concise results summary comparing actual extension timings to the existing curl benchmarks, with a clear record of site behavior, failed tests and unresolved live capabilities.

Work directly in the repository. Preserve the existing changes and use the current booking deck's types and visual conventions where suitable. Implement all required components before ending, run the tests, diagnose failures and verify that the extension actually loads in Chrome. Deliver working code and measured results.
