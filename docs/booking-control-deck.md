# Booking Control Deck design

The Control Deck helps one person prepare for a ticket drop, choose seats within a preset, and take over the same browser from a phone or laptop. It runs on an existing Mac with no LLM or paid infrastructure dependency. The first release uses a simulated ticketing site. For live use, the deck schedules reminders and opens the official booking page for manual use. Live inventory alerts require a platform-authorized source with documented usage limits. [BookMyShow purchase policy](https://in.bookmyshow.com/static/terms-and-conditions/) · [District terms](https://www.district.in/policies/terms-of-service/)

## User flow

1. Save a movie preset with city, venue, title, language, format, local showtime, ticket count, all-in budget, and seat preferences. For events, save the event and ticket category preferences instead of a seat grid. Schedule the reminder separately from the showtime.
2. Open the deck to check host, browser, and phone access. Verify the platform login manually in the dedicated browser profile, close extra booking tabs, and send an opt-in test alert once notifications are configured.
3. Open the official listing at the reminder. If an authorized availability source is connected, show its last update and distinguish an available listing from seats or a confirmed hold. The platform's waiting room stays in the existing tab and advances through its normal flow.
4. Open the takeover page on the phone and use the same browser session. Display the selected tickets, payable total, and deadline when confirmed. Complete login challenges, attendee fields, and payment manually in the platform interface.
5. Record the booking result after checking confirmation or order history. An expired timer, missing confirmation, or a user saying they submitted payment keeps the attempt unresolved until checked. BookMyShow directs users to booking history or customer service when payment was submitted and no confirmation arrived. [BookMyShow purchase policy](https://in.bookmyshow.com/static/terms-and-conditions/)

## Runtime and data

| Component | First implementation |
| --- | --- |
| Backend | One FastAPI process, one run worker, Pydantic presets, SQLite WAL, and a pure state reducer with an injected clock. |
| Browser | One visible Chromium instance per run with a dedicated local profile. Use standard Playwright in the simulator. Keep the browser process independent of the worker so a worker failure can leave the page open for the operator. |
| Simulator | A local site with synthetic seat maps, a waiting room, seat conflicts, checkout deadlines, and order outcomes. The browser driver for simulated holds accepts only the simulator origin. |
| Control Deck | Start with a small responsive page showing run state, price, deadline, and the session link. Add the React PWA and visual seat editor after the basic takeover works on real phones. |
| Remote session | Private HTTPS through Tailscale Serve for the deck and an authenticated desktop viewer. Test the viewer on Apple Silicon and phone browsers before choosing a pinned image and proxy configuration. |

Persist `jobs`, `runs`, and `run_events`. A run snapshots the preset so editing a job cannot change an active attempt. Store money as integer paise, timestamps as UTC instants, and display Indian showtimes in `Asia/Kolkata`. Keep browser profile data, runtime databases, and notification secrets outside source control. The app stores the booking preference and outcome, with attendee IDs, OTPs, and payment credentials entered directly in the platform interface.

Each run event records a sequence ID, run ID, timestamp, type, and a small typed payload. Record a state transition and its event together in one database transaction. Use read-only SSE with event IDs, resume from `Last-Event-ID`, and fetch a full snapshot if the cursor is stale. Commands use a separate authenticated endpoint with an idempotency key and expected state version so duplicate taps and stale phone tabs cannot change a newer run. Reject reuse of an idempotency key with a different command. [SSE event IDs and reconnect behavior](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)

## State machine and recovery

| State | Transition rule |
| --- | --- |
| `IDLE` | A scheduled or manual start creates a run and reserves the browser profile for it. |
| `PREPARING` | Confirm a reachable browser and supported preset. Missing login or a failed readiness check requires operator action. |
| `WATCHING` | Await a scheduled reminder or a fresh update from an authorized source. Coalesce duplicates and track update freshness. |
| `WAITING_ROOM` | Yield to the platform's existing tab. A simulator queue advances only on a normal admission event. |
| `RECOMMENDING` | Rank feasible seats from the current simulator map. If there is no match, report the reason and wait for a new revision or revised preferences. |
| `REQUESTING_HOLD` | Simulator only. Store the attempt before submitting it. An explicit conflict permits replanning from a fresh map. An ambiguous response pauses for reconciliation. |
| `HUMAN_CONTROL` | The worker relinquishes browser input before enabling operator control. Keep this state through refreshes and reconnects. |
| `RECONCILING` | Operator checks the platform result. An expired hold or interrupted process leaves a possible order unresolved. |
| `NEEDS_ATTENTION` | Pause on a challenge, unknown page, missing data, or recovery ambiguity. The operator may explicitly resume a pre-checkout simulation after the browser is revalidated. |
| `FINISHED` | Record a confirmed booking, verified unsuccessful attempt, or cancellation before any unresolved checkout, then release the profile. |

All automated browser mutations go through a single serialized command worker. Each command carries the run ID and a generation that changes whenever ownership is revoked. Handoff blocks new actions, cancels queued work, and waits for any in-flight mutation to settle before reporting a safe takeover. If the result is unknown, show `NEEDS_ATTENTION` and keep automation disabled. A timeout alone cannot grant interactive access. Enable mobile input only after the driver has confirmed it can send no further commands. Enforce profile ownership in SQLite so duplicate starts cannot claim the same profile even when they target different shows. On restart, any outstanding mutation or human-owned checkout requires operator review before another attempt.

Read deadlines from the checkout itself when available and store when they were observed. Show “Deadline unavailable” if the source provides none, and mark estimates explicitly if the UI supplied only a relative timer. Use a monotonic clock for elapsed time inside the worker and a UTC expiry for persistence. Reconnects refresh the countdown from the server. A timer reaching zero never sends a browser command or decides the payment outcome. Window lengths and quantity caps vary by listing. [BookMyShow event-specific queue and purchase limits](https://in.bookmyshow.com/events/fred-again-india-tour-2026-mumbai/ET00503975)

For an authorized availability feed, use its documented rate limit and honor `Retry-After`. An unavailable response, invalid payload, stale cache, and a fresh sold-out response each get a distinct status. Repeated transient errors back off and eventually surface a stale state. Fixed rerelease windows and drop-time predictions stay as optional reminders until supported by a verified source.

## Seat and ticket preferences

- Apply hard filters for exact listing identity, requested quantity, actual availability, accessibility requirements, and the maximum payable total. Apply any user-drawn avoid zones as exclusions. Treat undisclosed fees as unknown and require explicit review before any simulated hold with an unverified total.
- For movies, use auditorium row segments with stable seat IDs and explicit aisle boundaries. Enumerate blocks of the requested length within a segment, then rank by preset tier, row distance, center distance, total price, and stable seat IDs in that order. Score proximity against the physical row or screen center for the relevant layout.
- Check for new orphan seats by comparing contiguous available runs before and after selecting a candidate, within the same row segment. A pre-existing single free seat elsewhere cannot invalidate a candidate. Only the explicit orphan fallback can permit a newly isolated single seat.
- On a confirmed simulator conflict, exclude only seats the response identifies as conflicted. If it identifies just the attempted block, mark that block failed for the current map revision. Read a fresh map before suggesting a replacement, and bound the number of attempts. A timeout is an unknown result and blocks further hold attempts.
- For events, match an ordered list of ticket categories with per-category ceilings. Keep assigned-seat stands and general admission distinct. Recheck the listing, count, and all-in price when the choice is shown for review.

## Mobile handoff and privacy

Use Tailscale Serve for private HTTPS. The personal plan can support this single-operator setup. Keep the viewer and app on local listeners, and restrict tailnet access to the operator's devices. Authenticate the deck and viewer sessions, and require same-origin requests and CSRF protection for state changes. Start by opening the viewer from the takeover page as a top-level link. The KasmVNC documentation flags Safari Basic Auth over WebSockets, so a working authenticated WebSocket and touch input on iOS are acceptance tests before choosing KasmVNC. [Tailscale Serve](https://tailscale.com/docs/solutions/host-private-server-docker) · [Tailscale Personal](https://tailscale.com/docs/account/manage-plans/free-plans-discounts) · [KasmVNC server authentication](https://kasm.com/kasmvnc/docs/latest/serverside.html)

On the takeover page, show connection state, ticket summary, deadline, and the next action. Keep the operator's browser page intact during payment app switching and phone reconnects. Generic alerts can carry the private run URL and urgency. Keep screenshots and sensitive booking details out of alerts, and disable screenshot recording for login, identity, and payment screens. Treat notification delivery as best effort. If Web Push is used, iOS requires a Home Screen installation and a permission request triggered by a user action. [WebKit Web Push requirements](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

## Implementation order

| Milestone | Completion check |
| --- | --- |
| 1. Simulated takeover | One synthetic hold shows up in the deck, opens the same browser over the tailnet on iOS Safari and Android Chrome with Wi-Fi off, and survives a phone reconnect. A concurrent input test demonstrates that no automated browser command executes after takeover. |
| 2. Durable job flow | A duplicate start is rejected, restart preserves unresolved status, and a reconnected deck catches up after an SSE disconnect without duplicating transitions. A simulated queue preserves its place during viewer reconnects. Timeouts and explicit conflicts lead to distinct outcomes. |
| 3. Seat and event recommendations | Golden fixtures cover exact listing identity, fees beyond budget, aisle boundaries, existing and newly created orphans, stable ties, stale maps, seat conflict, and quantity limits. Replays produce the same result for the same ordered inputs and clock. |
| 4. Live reminders and readiness | A scheduled alert opens the official listing and verified remote desktop. Check a manual flow and interrupted connection without a real payment. Add an inventory integration only once an authorized source, freshness contract, and rate limits are verified. |

The first coding slice is a FastAPI service, a small simulator with a configurable hold deadline, a read-only run stream, and a takeover page. The main technical question is whether the chosen viewer reliably opens and accepts input on iOS and Android over mobile data. The product choices still open are which movie preset to use for the first demo and whether browser push or a notification app is more convenient on the operator's devices.
