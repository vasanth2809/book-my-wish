# Astra — Optimize the Book My Wish hybrid booking engine

Act as a senior performance engineer specializing in Python, `curl_cffi`, Chrome Manifest V3 and TypeScript. Work in the existing Book My Wish repository. Implement, profile, test and rebuild the hybrid until its verified booking reaction path is as fast and reliable as possible.

Inventory-monitoring research is assigned to Gemini Helium. Your task is the **booking engine after an availability signal arrives**. Define an integration boundary for the research results and use deterministic synthetic availability events while testing. Keep live-watcher research and implementation outside this assignment.

## Goal

The user saves a preset ahead of a ticket release. When a matching screening or verified seat availability is detected, the hybrid should immediately use the preset to rank it, prepare the correct seats, and progress through supported booking actions in the original Chrome session. In an authorized reservation integration, obtain a verified hold and reach checkout. For the ordinary live site, use its visible controls, observe the applicable user approval boundaries, and stop at the checkout handoff for payment. The local simulator must exercise the entire automated workflow.

Aim for **millisecond-scale local decisions, under 500 ms p95 for the warm synthetic checkout, and a real hold/checkout within 1–2 seconds when server latency, supported operations and required user actions permit**. Verify those goals through measurements. Preserve the original browser session and reserve at most one intended booking at a time.

## Read the repository and baseline

- `extension/README.md` — setup, hybrid behavior and measurements.
- `extension/edge_bridge.py` — authenticated local bridge using a reusable Edge-impersonated HTTP session.
- `extension/src/core/showMatcher.ts` and `extension/src/core/seatSelector.ts` — deterministic preset matching and seat ranking.
- `extension/src/content/`, `extension/src/adapters/`, `extension/src/background/` — DOM observer, platform adapters, storage and run control.
- `extension/src/shared/` and `extension/src/sidepanel/main.ts` — preset data and UI.
- `extension/tests/test_hybrid.py`, `test_extension.py`, `simulator_server.py`, `unit.test.ts` — functional and performance tests.
- `frontend/tests/booking_speed.py`, `extension_speed.py` — previous HTTP versus browser benchmarks.
- `docs/booking-mvp.md` — observed production behavior and checkout handoff.

| Existing measurement | Observed result |
| --- | --- |
| Edge profile, public BMS listing | 174–203 ms in individual samples |
| Edge profile, reused connection to real seat-layout route | 76 ms, returning the JavaScript loading page |
| Browser-only simulated full checkout | 123–126 ms in two runs |
| Original hybrid simulated full checkout | 121 ms p50, 1,277 ms p95, 10/10 successes |
| Preset-import hybrid simulated full checkout | 98 ms p50, 201 ms p95, 5/5 successes |
| Live hybrid rehearsal | Listing matched in 203 ms, correct show detected, H04 suggested at ₹295, contact-details checkout reached with operator interaction |

`curl_cffi` has verified public listing retrieval. The seat layout loads dynamically, and a supported production reservation API remains unverified. The real Chrome extension has demonstrated live booking assistance. Use these distinctions when measuring and reporting results.

## 1. Preset-driven execution

Use and improve the existing preset data model. The user configures it once before a release:

- Ordered theatre branches, with their current official listing links or verified platform identifiers.
- Movie or event, city, eligible date, time window, language and format.
- Ticket quantity, maximum total budget, preferred categories/rows, favorite seats, and allowed fallback preferences.
- Availability trigger threshold from the future watcher, including minimum newly available seats when verified.

Import current listing data. Keep movie names, fixed showtimes and fictional seat maps in tests. Respect venue priority, inclusive time windows, exact screening distinctions, price and requested quantity. Define a stable ranking order for equally eligible candidates. Surface an ambiguous same-time screening for user confirmation. Reuse the existing UI and run model instead of introducing unrelated workflows.

## 2. Integrate the future availability watcher

Provide a typed entry point that accepts a validated availability event from Helium's proposed watcher. Agree on a minimal payload including event ID, source, observation timestamp, theatre/branch and show identity, movie/date/time, availability status, known seat IDs or count/delta when verified, and freshness information. Leave unavailable fields explicitly unknown.

Deduplicate events, reject stale or mismatched events, and bind the chosen event to the active preset and original browser tab. For benchmarks, create a deterministic synthetic event source that feeds this same entry point. Keep the integration independent of whether the eventual source uses an approved feed, polling within provider limits, or browser DOM observations. Do not assume that a showtime being selectable establishes exact individual seat availability.

## 3. Optimize the critical reaction path

Profile and optimize the actual existing code. In particular, investigate the original 1.277-second p95 outlier and why the real assisted flow feels slower than a person clicking manually.

- Separate arming/preparation from action execution. Compile the preset and prepare the existing browser tab plus reusable HTTP session before a release. Run permitted public-listing preflight during arming where appropriate. A confirmed fresh availability event should use the prepared state without a redundant serial preflight.
- Make the relevant DOM or authorized inventory event drive the next state transition. Avoid fixed waits, repeated whole-document scans, redundant navigations and unnecessary network round trips. Preserve website waiting-room behavior.
- Keep matching, seat normalization, adjacency checks and ranking deterministic and local. Precompute stable preferences, rank valid contiguous groups in a single pass where practical, and avoid model/API calls in the runtime decision loop.
- Prioritize the selected theatre and show before inspecting seats. Revalidate the selected seats and price against the current known inventory before proceeding. Account for aisle boundaries, category priorities, seat conflicts and the maximum total. Clearly distinguish a preliminary ticket subtotal from final fees and payable amount.
- Measure and reduce message transit, service-worker startup, duplicate state writes and side-panel rendering costs. Keep essential state durable with run IDs, versions and action identifiers so worker suspension, retries and navigation cannot create duplicate reservations or lose checkout context.
- Keep noncritical UI rendering, diagnostic export, screenshots and notifications outside the hot path. Add stage traces with minimal overhead. Identify and retain every slow or failed trial.
- Compare browser-only and hybrid on identical fixtures, data, connection conditions and Chrome profiles. If installed, compare actual Brave and Edge browsers using the shared extension and normal browser protections. Compare the HTTP impersonation profiles separately from real browser execution.

For live use, interact through supported site controls and authorized reservation operations. Preserve the site's original queue, session and cooldown behavior. The user supplies the selected preset and activates the live flow. Handle actual login and cinema terms at their appropriate approval boundaries. Keep checkout in the original browser and hand payment to the user. If access or reservation status is uncertain, reconcile before further attempts.

## 4. Instrument and benchmark

For each run record aligned timestamps across Python and JavaScript for:

1. Preset armed and ready.
2. Availability event received and validated.
3. Matching screening identified.
4. Seat map or supported inventory response available.
5. Preferred valid seat group ranked and validated.
6. Supported seat selection or reservation action started.
7. Reservation confirmation, conflict or uncertain response observed.
8. Checkout visible and handoff ready.

Measure extension processing, HTTP/TLS/navigation and website response wait, local bridge overhead, and human approval separately. Include event-to-checkout wall time. Report p50, p95, p99, maximum, sample size, correctness and failed attempts. Run warm and cold tests.

| Local performance target | Goal |
| --- | --- |
| Event receipt to preset match | p95 < 10 ms |
| Rank 1,000 seats | p95 < 10 ms |
| Available seat map to action-ready validated group | p95 < 50 ms |
| Warm complete hybrid simulation, zero injected delay | p95 < 500 ms |
| Supported verified seat hold or checkout after availability event | Aim for 1–2 seconds where website response and approvals allow |
| Correctness | Exact screening, valid quantity and budget, at most one reservation/handoff per attempt |

Use the actual installed extension in disposable Chrome profiles and the standard Start flow. Test at least 100 warm synthetic runs with zero injected delay and representative runs with 100 ms and 500 ms per-stage delay. Measure browser-only versus hybrid under the same conditions, including actual navigation. A raw HTTP fixture benchmark or generic DOM observer microbenchmark cannot establish complete booking speed.

Test multiple eligible theatres and time windows, wrong screenings, duplicate showtimes, insufficient availability, interrupted navigation, unavailable preferred seats, fee changes, explicit conflicts, reservation uncertainty, login/queue transitions, worker restart and a single handoff. Verify no duplicate actions on repeated events or button presses.

After a passing local suite, validate the real user-opened BookMyShow listing through supported access. A real seat-selection/checkout rehearsal requires a confirmed screening and applicable user approval. Measure only the actual observed stages, leave payment under user control, and report any unavailable capability precisely.

## Deliverables

- Rebuilt installable extension in `extension/dist/`, optimized source and the existing local Edge bridge.
- Typed availability-event interface with a synthetic test producer and concise integration notes for Helium's research handoff.
- Automated functional, recovery and performance tests with reproducible commands.
- A before/after benchmark report containing sample counts, all slow/failing trials, p50/p95/p99, actual stage timings and real compatibility results.
- Updated `extension/README.md` with setup, preset arming, benchmark commands and how to connect the researched watcher when available.

Implement the optimizations in the repository, preserve the user's saved presets and current checkout sessions, run the typecheck, build and tests, diagnose any regressions, and retest. Deliver measurements and working code. Keep the watcher itself outside this assignment.
