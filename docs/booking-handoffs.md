# Book My Wish • Implementation briefs

Read the [MVP plan](booking-mvp.md) and [control deck](booking-control-deck.md) first. These are proposed assignments. Only the two Terra planning reviews have run. Keep automated browser traffic on localhost with synthetic data. Test notifications and private viewer access separately on a physical iPhone with a simulated checkout. 

## Shared example

Use this fictional fixture to work in parallel. Any film at AMB, AAA, Allu Cinemas or Prasad’s in Hyderabad fits the requested demo. The fixture picks AMB for illustration only. Treat all preferences here as editable demo values. The reminder and the screening occur on different days. The two adjacent tickets cost ₹350 each plus ₹60 in combined fees, within the ₹800 total budget.

```json
{
  "run_id": "demo-01",
  "version": 6,
  "mode": "SIMULATOR",
  "state": "HUMAN_CONTROL",
  "outcome": null,
  "preset": {
    "title": "They Call Him OG",
    "city": "Hyderabad",
    "venue": "AMB",
    "language": "Telugu",
    "format": "2D",
    "show_at": "2027-01-10T13:30:00Z",
    "remind_at": "2027-01-08T04:30:00Z",
    "quantity": 2,
    "budget_paise": 80000,
    "preferred_rows": ["G", "H"]
  },
  "seats": ["G7", "G8"],
  "total_paise": 76000,
  "server_now": "2027-01-08T04:31:00Z",
  "expires_at": "2027-01-08T04:36:00Z",
  "allowed_actions": ["OPEN_VIEWER", "CHECK_RESULT"]
}
```

Use a controlled clock for this example. Display the show as 10 Jan 2027, 7 PM IST. Five minutes remain at the example server time. Unknown seats, total and expiry are nullable. In manual mode the deck does not claim a hold. A run's preset is immutable.

## Integration agreement

| Interface | Expected behavior |
| --- | --- |
| `POST /api/runs` | Start the preconfigured demo. Require an idempotency key. Return the initial snapshot. Reserve one active attempt per profile. |
| `GET /api/runs/{id}` | Return the current snapshot and allowed actions. Refresh after a reconnect, page restore or stale command. |
| `GET /api/runs/{id}/events` | Read-only SSE. Use a per-run increasing event ID, handle replay and duplicates, and fetch a snapshot on gaps. |
| `POST /api/runs/{id}/commands` | Send `expected_version`, action and optional outcome, plus an `Idempotency-Key` header. Replay identical submissions once. Return 409 for stale versions or a reused key with different input. |

Opening the viewer is navigation only. In the simulator emit a checkout alert after verified handoff to human control. For a regular customer run expose an explicit `SEND_TO_IPHONE` command for the operator, with no implied claim about the booking. Deduplicate alerts per handoff. Never send a checkout link or queue token.

- **Gemini** implements Home Screen installation guidance, alert opt-in and `/runs/:id/takeover`. On notification tap, revalidate the run and open the authenticated viewer if available. Show **Continue on Mac** when another tap is needed. Provide **Return to deck**.
- **Sol** stores the alert event with the state transition, uses a mock sender in development and separates notification status from order status.
- **Terra** verifies a locked iPhone on cellular reaches the existing Mac mock checkout, including after app switching. Record delivery delay, tap count and time to usable input.
- **Luna** tests stale notifications, duplicate delivery, denied permissions and viewer failure. No alert may start another booking or report payment success.

 A mock submission or **Check result** enters `RECONCILING`. **Still checking** leaves it there. Only explicit verification can finish a possible payment with outcome `CONFIRMED` or `VERIFIED_UNSUCCESSFUL`. A pre-checkout cancellation can finish with `CANCELLED`. Store state and event together. The backend enforces transitions even when an old tab still displays buttons.

## Gemini in Antigravity • Frontend

> Own `frontend/` only. Use the [Helium build brief](helium/build.md) for distinct desktop web and mobile PWA layouts in one React, TypeScript and Vite project with a shared mock API. Start with one run at `/runs/:id`. Show the film and showtime, quantity, all-in budget, seats, payable amount and next action. Give rehearsal a persistent “Simulation” label. Provide views for waiting, human control, reconnecting, unresolved payment and confirmed result. Keep **Still checking** easy to choose. Derive countdowns from server time, resync on return and suppress stale actions while disconnected. With an unavailable deadline show text instead of a default timer. Never submit a command on focus or countdown expiry. Verify at 375 px and desktop widths, with keyboard navigation and a screen reader label for each action. Return the build command, test results and screenshots from fictional data only.

## Sol • Backend

> Own `backend/` and publish the API schema. Use an isolated Python 3.13 environment. Start with one FastAPI worker, Pydantic, SQLite WAL, a clock you can replace in tests and an immutable demo preset. Implement the integration agreement. Persist an outstanding request before dispatch. Serialize input and revoke pending commands before enabling human control. An uncertain request, restart during checkout or missing outcome must preserve the attempt and prevent a duplicate. Use authenticated same-origin writes and CSRF protection before remote access. Return startup instructions, API examples and restart and concurrency test results.

## Terra • Simulator and browser tests

> Own `simulator/` and `tests/e2e/`. Use standard Playwright with a dedicated test profile. Allow only explicit local test origins, including redirects and pop-ups. Create a synthetic listing, queue, seat picker and mock checkout with a visible session marker. Test admission, explicit conflict, timeout after submission, tab restore, viewer disconnect and duplicate taps. Assert one queue entry, no automatic browser input after takeover, and no second hold on uncertainty. Keep the physical phone checklist separate from automated results. Return the test command, observed failures and any untested device combinations.

## Luna • Independent acceptance tests

> Own `tests/acceptance/`. Exercise the public API and synthetic fixtures. Cover an aisle splitting a preferred pair, existing and newly created orphan seats, unknown fees, over-budget total, exact show mismatch, a stale map, duplicate events and a stale command. Verify that a five-minute timer expiring during disconnection leaves payment unresolved. Confirm that demo screenshots, logs and notifications contain no credentials, payment data or session URLs. Report reproducible failures without changing production code.

## Integration order

1. Sol publishes the snapshot and command schema. Gemini can work from the example while Terra builds the independent fake site. Luna writes acceptance cases against the contract.
2. Connect the UI to the backend and run the happy path and interrupted checkout with a mock notification before adding the seat solver.
3. Trial iOS Web Push and Chrome Remote Desktop on a physical iPhone using the viewer decision test in the MVP plan. Tailscale Serve is for private deck access. The viewer has separate authentication. Record device, browser, network, elapsed time to first usable input and whether the same session survived. No public tunnel or production purchase is part of this test.
