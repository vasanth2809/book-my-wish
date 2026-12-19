# Gemini Helium — Research real-time theatre and seat availability monitoring

Act as a senior web systems researcher. Use the Gemini Helium agent to investigate how Book My Wish can reliably detect changes in movie ticket availability across a user-selected list of theatres. This assignment is research and feasibility evaluation. GPT Astra is independently implementing and optimizing the booking engine; your findings must provide the evidence and integration contract it needs, without editing or duplicating Astra's implementation.

## Research goal

The user sets a preset once containing ranked theatre branches, movie, date, timing range, language/format, quantity, preferred seats or zones, and budget. They want a live watch that detects:

1. A newly published matching screening or newly opened ticket sales.
2. An existing screening changing from sold out or unavailable to selectable.
3. A verified increase in available seat count or newly available individual seats, potentially from a previously unavailable block.
4. An availability event meeting the preset's minimum seat threshold, ticket quantity and preferred venue/showtime.

Find the most reliable supported way to detect these changes with low latency and deliver a verified availability event to the existing hybrid booking engine. Begin with BookMyShow cinema listings in Hyderabad. Consider how the design could later support District or an official theatre partner feed.

## Read existing project context

- `docs/booking-mvp.md` — real-site observations, availability limitations, browser session and checkout handoff decisions.
- `extension/README.md` and `extension/edge_bridge.py` — existing authenticated local bridge and HTTP listing preflight.
- `extension/src/adapters/bookmyshow.ts`, `extension/src/content/observer.ts` and `extension/src/core/showMatcher.ts` — how the extension reads rendered pages and applies a preset.
- `extension/src/shared/types.ts`, `extension/src/shared/wishDraft.ts` — current preset and show candidate types.
- `docs/astra-hybrid-optimization-prompt.md` — the optimization agent's separate task and required handoff boundary.

Established observations on the user's Mac:

- Edge-impersonated `curl_cffi` retrieved BookMyShow public theatre listing HTML in roughly 174–203 ms in individual samples.
- A real seat-layout URL returned in 76 ms on a reused HTTP connection, but its response only said seats were loading. The actual seat inventory appeared afterward in the normal browser.
- A real user-operated Chrome hybrid session matched two duplicate-time screenings, detected a visible accessible seat map, suggested H04, and reached the official contact-details checkout.
- A disposable headless Chrome probe previously received HTTP 403.
- Existing extension logic can observe currently rendered DOM changes. Its ability to receive future updates while a theatre listing stays open has not yet been demonstrated. The project lacks a verified authorized programmatic production inventory endpoint.

## 1. Research available inventory sources and how they update

Use current official documentation, terms of use, provider support pages and relevant browser standards; cite exact URLs and the date checked. Clearly distinguish an official documented capability, an observation, a hypothesis, and an unavailable capability. Research:

- Whether BookMyShow offers official inventory, showtime, seat-availability, partner or event-notification APIs, approved integration programs or supported webhooks. Identify access requirements and whether a normal user is eligible. Include information about any approved rates, authentication, pricing and test environment where documented.
- Official BookMyShow features that notify users when a film or event opens bookings, and whether they support a specific theatre or screening. Investigate how quickly those notifications can practically reach a user and what information they contain.
- Public theatre listing pages and ordinary Chrome-rendered seat maps. Determine the meaning of available, fast filling, sold out, awaiting sales, and similar visible states. Distinguish screening availability from exact inventory counts and seat identities.
- Whether an ordinary open listing or seat-map page updates itself when availability changes. If it does, determine which *observed public page behavior* can signal a change to an extension (for example, DOM changes, navigation, a visible new show, or an accessible grid update). If it stays static, explain what a permitted refresh/check or authorized inventory source would be needed to learn about changes.
- Documented push, WebSocket, SSE, webhook or other event capabilities if offered through an authorized interface. Identify whether they contain exact show or seat availability, their freshness, delivery semantics and applicable limits.
- Where an approved inventory interface supports reads, compare provider-approved polling and conditional caching. Check the documented request budget, response fields, error semantics, rate limits, `Retry-After`, authentication and freshness requirements. Do not invent a polling interval or claim that a private endpoint is an available API.

Investigate equivalent official theatre or ticket-provider feeds if BookMyShow lacks the needed capability. A venue listing may expose future showtimes while the booking platform holds the current seat inventory; explain what can be learned from each source.

## 2. Establish what can actually be detected

Build a capability matrix for the candidate sources. Answer separately for each source:

| Signal | What to establish |
| --- | --- |
| New published show | Stable show identity, film, theatre, date, time, format, language and status. |
| Tickets opened | Evidence that the previously unavailable matching screening has become selectable. |
| Available seat count | Whether the source supplies an authoritative count and what it includes. |
| Individual seats opened | Whether the source provides seat ID, row, category, price, availability, section, and timestamp or sequence. |
| Newly available delta | Whether two comparable verified snapshots or an official change event can establish the difference reliably. |
| Seat release cause | Whether the source indicates a cancelled/expired hold, released block or simply an observed availability change. |

For a seat reopening event, define `newly_available = current_available_ids − prior_available_ids` only when both snapshots refer to the same screening, layout and comparable verified inventory state. If only comparable counts are supplied, label the event a change in count; the actual seat IDs and release cause remain unknown. Treat changes in layout, a stale or missing snapshot, or an unverified loading screen as unknown. Do not infer a new seat block from visual color, temporary blocking estimates or the existence of a booking button alone.

Investigate whether the seat quantity and contiguous-block requirements can be verified at the watch stage, or only after the official seat map is ready. Explain how to pass a useful partial availability signal to Astra without claiming a reservation or availability that the source cannot establish.

## 3. Determine a suitable architecture

Compare feasible approaches with evidence and explicit coverage/limitations:

1. An approved platform push or inventory feed, if available.
2. Standard browser extension observing the user's original open theatre listing and relevant accessible seat map as it changes.
3. Authorized read-only listing or inventory checks with a persistent `curl_cffi` HTTP connection, documented limits and caching.
4. Official user booking-alert/reminder features or supported venue notifications.
5. A hybrid that uses approved source events to wake the existing browser booking flow.

For each feasible option estimate or measure detection latency, supported breadth across selected theatres, data quality, session/auth requirements, false positives, infrastructure/network load, background-tab reliability, operational cost and complexity. Compare event-driven timing and polling timing under a documented cadence. Do not claim millisecond production detection when the source itself publishes late or only exposes stale snapshots.

Address multiple theatre branches in a single preset. Explain how to deduplicate the same show across sources and maintain one prioritized booking candidate without multiple simultaneous seat reservations or duplicate queue entries. Cover browser tab/session continuity, extension service-worker restarts, sleeping Mac, offline connectivity, rate limits, queues, access-denied pages and stale/unknown inventory states. Follow normal browser behavior and documented provider access. If a source denies access, record the denial and treat it as a feasibility result.

## 4. Research and validation protocol

Read the repository and research current public official documentation. Where useful, perform limited read-only observations of a public theatre listing in ordinary Chrome or the local synthetic simulator. Inspect the visible listing/show controls and whether permitted page events occur. Record timestamps, expected page markers, source and results. If verifying seat inventory requires live interaction, use an already user-authorized official seat-map session or ask for an exact target first. End the read-only research before reservation, payment or new holds.

Use the simulator to prove a detector can distinguish:

- A matching new show versus a show outside the preset time window.
- A known availability count increasing by one or more seats.
- A changed set of available seat IDs on the same synthetic map.
- Stale/unknown inventory, duplicated or delayed events, explicit conflicts and a changed seat layout.

If you develop a disposable test harness, keep it under a research/test directory and keep it separate from the production extension. Do not modify Astra's booking engine, deploy a live watcher, or repeatedly query production without a verified permitted access method. Record what was measured in local fixtures separately from what was observed on real sites.

## 5. Handoff contract for Astra

Design a typed availability-event schema that a watcher can emit to the existing hybrid. Include example payloads and the semantics of each field. Cover at minimum:

- Event ID and type (new show, selectable show, count changed, seats newly available).
- Source type, source timestamp, observation timestamp and freshness/staleness state.
- Platform, theatre/branch, city, movie or event ID, screening ID, date, time, language and format.
- Verified status, previous/current counts or available and newly available seat IDs when provided, and confidence/unknown markers.
- Preset ID, matching/fallback priority, and whether the threshold is met or requires a seat-map check.
- Official listing/show URL or authorized identifier suitable for the existing original-browser workflow.
- Idempotency and sequencing rules, including duplicate and out-of-order delivery.

Suggest how Astra should validate this event locally and invoke the armed preset. Describe the boundaries between source, watcher, deterministic matcher/ranker and single active booking run. Include failure handling without promising a seat hold from an availability event alone.

## Deliverables

Write a concise but detailed `docs/helium/live-watch-research.md` containing:

1. Executive conclusion with the best feasible source/architecture, required access and verified data coverage.
2. Comparison matrix of actual candidates, with source links and evidence for each important claim.
3. Findings on opening new screenings, newly selectable shows, reopened seat counts and exact seat IDs. Identify unknowns explicitly.
4. Proposed event schema with example JSON, data contracts and integration steps for GPT Astra.
5. A practical phased prototype plan and deterministic test fixtures for availability deltas, threshold triggers, cold/warm latency and source failure handling.
6. Measured or evidence-based detection latency and limits, including the real-site versus local distinction.
7. Prioritized implementation tasks, dependencies, effort estimate and unresolved questions requiring provider access or user approval.

Research thoroughly and give concrete, reproducible evidence. Keep conclusions actionable for the separate Astra implementation agent. The objective is a reliable supported live watcher for the user's actual configured theatres, with accurate availability semantics and measurable detection speed.
