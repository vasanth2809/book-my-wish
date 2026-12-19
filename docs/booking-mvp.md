# Book My Wish • Booking and return plan

**First demo** — Reach a simulated payment page on the Mac, alert a locked iPhone, resume the same browser on the phone, complete a mock payment and return to the deck to record the result. BookMyShow movies in Hyderabad come first. District and IPL follow.

## Stack decision • 19 December 2026

Proceed with the deck and simulator. The unattended BookMyShow checkout requirement remains unmet. A simulator pass provides no evidence of production access.

| Component | Choose now | Revisit when |
| --- | --- | --- |
| Live browser | Existing Chrome on the Mac, operated by the user | An approved platform integration documents access to booking actions. |
| Test browser | Standard Playwright and Chromium for synthetic pages | A reproducible simulator failure needs another engine. |
| Backend | Python 3.13 in a project environment, FastAPI, Pydantic v2, SQLite WAL, SSE | A second worker or host is needed. |
| Interface | React, TypeScript, Vite and a Home Screen PWA | Physical iPhone checks reveal a missing capability. |
| Alerts | iOS Web Push with an explicit test alert and a saved private run link | A locked-phone test shows unreliable delivery. Evaluate ntfy or Telegram then, using generic messages. |
| Deck access | [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) with private HTTPS, authenticated app and restricted devices | Verify reachability on cellular before real use. |
| Viewer | Trial [Chrome Remote Desktop](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DiOS&hl=en) on a separate test desktop | If a PIN, device picker or full desktop access is unacceptable, trial an isolated browser desktop with [Apache Guacamole touch controls](https://guacamole.apache.org/doc/gug/using-guacamole.html#mobile-or-touch-devices). |
| Packaging | Native Mac processes for the first demo | Introduce Docker only for a component needing isolation or a Linux environment. |

**Evaluation of other candidates from the original plan.** Patchright and Camoufox were not installed in the Python environments checked. They were not tested against BookMyShow. Neither supplies an authorized booking integration. The proposed `curl_cffi` watcher also lacks an approved inventory source, so start with reminders. Direct KasmVNC is a poor first choice for Safari because of its documented authentication limitation. Keep the payment session off public tunnels.

**Backend test.** A temporary FastAPI 0.128.0 and Pydantic 2.12.5 test on Python 3.13.5 with SQLite 3.45.3 rejected an incomplete request. Two simultaneous commands against one version produced one success, one conflict and one pending alert row. A new app instance reopened the database with the same handoff state. This was an in-process test with a temporary database. It did not send a push, launch a viewer or exercise an actual payment.

**Viewer decision test.** Run three simulated checkouts on cellular from the iPhone lock screen. The direct-handoff target is one notification tap after device unlock, the original checkout visible and usable, and no new booking page. Record extra prompts separately. If the viewer requires choosing a host or entering a PIN, report the added steps and keep one-tap access unverified. Never store a remote desktop PIN in the alert.

## Terra comparison on local fixtures • 19 December 2026

Three Terra agents ran the following tests in temporary directories. No requests went to BookMyShow during this comparison.

| Candidate | Test | Observed result |
| --- | --- | --- |
| Playwright 1.66.0 with Chromium 160.0.8195.19 | Five synthetic seat layouts | 5/5 passed |
| Selenium 4.36.0 with Chrome 159.0.8154.110 and ChromeDriver 159.0.8154.112 | Equivalent five synthetic layouts | 5/5 passed. The temporary Python environment emitted a LibreSSL compatibility warning. |
| curl_cffi 0.17.1 with Python 3.12.12 | One JSON success and one simulated denial from a loopback server | Both statuses and bodies parsed correctly. The server observed one request per route. |

Both browsers chose K14 and K15 on the preferred layout. They chose K13 and K14 when an aisle split the preferred pair or K15 was unavailable. They selected nothing when K14 or both neighbours were unavailable. These cases exercise a fixed K14 preference, not the complete seat ranking algorithm.

Keep Playwright for the simulator because the existing tests already cover these cases. Selenium is a working alternative. The HTTP client test only covers response handling. Patchright and Camoufox were excluded from the comparison. No result here establishes live access or checkout compatibility.

**Follow-up checkout rehearsal.** A short-lived localhost fixture offered one fictional film, one AMB show and one seat pair. Selenium 4.36.0 clicked the three choices and reached the mock checkout with G7 + G8 at ₹760. curl_cffi 0.17.1 retrieved the four HTML responses and verified their expected contents. This tested a static path only. It did not test the planned frontend, inventory, a real hold, an iPhone alert or payment.

## Checkout speed measurements • 19 December 2026

The [HTTP speed benchmark](../frontend/tests/booking_speed.py) uses `curl_cffi` 0.17.1 with `impersonate="chrome"`. Four dependent requests retrieve the listing and seat map, submit a simulated hold and verify the checkout with G7 + G8 at ₹760. The loopback server uses HTTP/1.1 keep-alive.

| Connection strategy | Median / p95, no added delay (100 trials) | Median / p95, 100 ms delay per request (25 trials) | New connections during checkout |
| --- | --- | --- | --- |
| Fresh connection per step | 3.87 / 10.30 ms | 425.52 / 431.00 ms | 4 |
| Shared session | 2.47 / 9.78 ms | 424.10 / 431.55 ms | 1 |
| Prewarmed shared session | 1.90 / 7.66 ms | 421.58 / 428.49 ms | 0 |

All 375 measured synthetic checkouts passed validation. Prewarming excludes one preliminary health request from the measured checkout. Once 100 ms of server processing is added to each step, server wait accounts for most of the elapsed time.

Two individual GETs of the [public AMB Cinemas listing](https://in.bookmyshow.com/cinemas/hyderabad/amb-cinemas-gachibowli/buytickets/AMBH/20261220) returned HTTP 200 over HTTP/2 in 250.19 ms and 287.28 ms. The second response contained the expected cinema and film text. This measures retrieval of public listings. The HTTP client's live seat-map, hold and checkout timings remain unverified.

### HTTP impersonation profile comparison

An additional `curl_cffi` 0.17.1 comparison ran 30 trials per connection strategy per profile on the same local checkout fixture. It then made one public AMB Cinemas listing GET per profile, sequentially. Every public request returned HTTP 200 over HTTP/2 with the expected cinema and film text.

| Profile | Local prewarmed p50 / p95 | Public listing wall time | Public listing time to first byte |
| --- | --- | --- | --- |
| `chrome` (Chrome 154) | 1.74 / 1.84 ms | 299.43 ms | 294.52 ms |
| `safari` (Safari 27.0) | 1.61 / 1.76 ms | 209.58 ms | 206.06 ms |
| `firefox` (Firefox 160) | 1.65 / 1.79 ms | 219.76 ms | 215.74 ms |
| `edge` (Edge 101) | 1.64 / 1.93 ms | 173.59 ms | 170.80 ms |

All 360 local flows passed validation. The local HTTP client overhead was comparable between the profiles. The four live measurements are individual samples, affected by connection and service latency. The installed library has no dedicated Brave target. Its browser profiles configure network behavior. Actual browser and extension performance requires a separate browser test. [Supported curl_cffi impersonation targets](https://curl-cffi.readthedocs.io/en/latest/impersonate/targets.html)

### Edge profile checkout follow-up

The Edge profile completed 300 additional synthetic checkouts, 100 per connection strategy. Median/p95 times were 2.38/2.72 ms for fresh connections per step, 1.66/1.89 ms for a shared session and 1.49/1.67 ms for a prewarmed session. In the prewarmed case, median stage times were 0.36 ms listing, 0.35 ms seat map, 0.40 ms simulated hold and 0.36 ms checkout.

One persistent Edge-impersonated HTTP session then fetched the live [INOX GSM Mall listing](https://in.bookmyshow.com/cinemas/hyderabad/inox-gsm-mall-hyderabad/buytickets/IGMH/20261220) and the [previously observed 3:40 PM seat-layout page](https://in.bookmyshow.com/movies/hyderabad/seat-layout/ET00439706/IGMH/90715/20261220), for the English 2D screening of Avengers: Doomsday on 20 December.

| Step | HTTP status | Wall time | Verified result |
| --- | --- | --- | --- |
| Listing GET | 200 | 192.03 ms | Cinema, film and 3:40 PM show text present in static HTML |
| Seat-layout GET, reused connection | 200 | 75.98 ms | Initial loading page, 29,549 bytes. Film name, Executive category, ₹295 and H04 were absent in the response. |

The two GETs and local verification took 280.63 ms. The seat-layout response contained the message “Please wait, while we load the seats”. Seat inventory, real hold and checkout readiness still require browser execution or an authorized booking integration. The test ended at the loading page, without a new reservation.

### Chrome extension timing

The [extension speed benchmark](../frontend/tests/extension_speed.py) installs a temporary Manifest V3 extension in an isolated Chrome 159 profile. Both HTTP clients made four sequential GET requests with JSON parsing on the same loopback server, following ten warm-up trials. The 100 measured trials yielded these timings.

| Operation | Median | p95 |
| --- | --- | --- |
| curl_cffi, four requests | 1.45 ms | 1.53 ms |
| Extension content script, four requests | 2.90 ms | 4.00 ms |
| Content script and service worker message round trip | 0.50 ms | 1.20 ms |
| DOM mutation to observer callback | 0.00 ms (below timer resolution) | 0.10 ms |

These warm loopback results exclude browser startup, TLS, real website rendering and queue time. Both clients can process small payloads in milliseconds under these conditions.

### Hybrid Edge HTTP and Chrome extension

The [local Edge bridge](../extension/edge_bridge.py) now sends the extension a listing check using a persistent `curl_cffi` session. The extension checks the open official listing once when the user starts a run, then uses the existing Chrome tab to validate the rendered screening and seat map. The bridge is optional, loopback-only and authenticated by a local token.

Ten complete local hybrid checkouts selected G7 + G8 and emitted one distinct handoff per trial. Median public-listing fixture retrieval was 0.92 ms (p95 3.48 ms). Start to simulated checkout was 121 ms median and 1,277 ms p95, including one slower trial. See the [hybrid test](../extension/tests/test_hybrid.py).

On real BookMyShow, the configured extension and bridge matched the INOX GSM Mall listing in 203.3 ms. The extension recognized two English 2D screenings for 3:40 PM, suggested H04 at ₹295 from the accessible seat map, detected the terms approval boundary, and its Skip food button opened the contact-details checkout. The regular Chrome operator selected the confirmed screening and seat, and the cinema terms were accepted with the user's approval. The extension then displayed `HUMAN_CONTROL`, H04 and the ₹295 preliminary subtotal. Final payable amount, hold expiry and payment outcome were unverified. The complete live timing includes troubleshooting, manual UI operations and approval time, so a real end-to-end speed figure is unavailable.

A [timing-only extension probe](../frontend/tests/extension_listing_probe.py) attempted one ordinary navigation to the same public AMB listing using a disposable headless Chrome profile. The site responded with HTTP 403. The extension began running at 99.2 ms after navigation, and the denial page was visible by 152.2 ms. No showtimes appeared. This measures the denial response, so the extension's real listing speed remains unverified.

### Real browser checkout timing

With the user's confirmation, the ordinary Chrome session proceeded through *Avengers: Doomsday* (English, 2D), INOX GSM Mall, Hyderabad, Sunday 20 December at 3:40 PM, for one ticket. The screening's first 3:40 PM entry had Executive seat H04 available at ₹295. The user approved the displayed cinema terms, the site showed seat confirmation, and checkout reached the contact-details form after skipping food.

| Observed action | Time until observation |
| --- | --- |
| Enter cinema listing | 4.41 s |
| Select 3:40 PM screening, seat layout loading | 2.29 s |
| Open quantity dialog | 0.63 s |
| Choose one ticket | 0.77 s |
| Open seat map | 0.83 s |
| Open accessible seat selection | 0.84 s |
| Select H04 | 0.85 s |
| Accept approved terms, confirmation message visible | 1.34 s |
| Accept terms, next page first observed | 6.41 s |
| Skip food, contact details visible | 1.76 s |

These are observed interaction and UI-read durations from an assistant-operated regular browser. They include observation overhead and some elapsed time between checks. The terms approval pause and row/category selection make a full-flow duration incomparable with the HTTP benchmark. The checkout handoff occurred in the same browser. Final payable amount, hold expiry, actual payment and ticket confirmation were unverified.

### Extension capabilities for the booking deck

- A content script can observe DOM changes, read rendered showtimes and seat information, highlight preferred seats, verify selection and time browser milestones. [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- A side panel can display saved wishes, timing and current checkout state beside the official site. A worker can relay state and show a desktop notification. [Side panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel), [notifications](https://developer.chrome.com/docs/extensions/reference/api/notifications)
- Store preferences and timing records locally. Persist essential state because Chrome can suspend an idle extension service worker. [Storage](https://developer.chrome.com/docs/extensions/reference/api/storage), [service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
- Keep the existing Chrome booking tab for session continuity. Host permissions allow certain network requests from extension contexts. Server authorization, inventory and queue behavior still govern booking, and mobile handoff requires the existing viewer and alert channel. [Network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests)

Run the benchmarks using the commands in the [rehearsal README](../frontend/tests/README.md).


## Confirmed preferences and limits

- **Venue** — Any movie at AMB, AAA, Allu Cinemas or Prasad’s in Hyderabad. Treat the four venues as equal alternatives. Confirm the exact branch and screening before starting a real attempt. Ticket count, row preference and budget remain open.
- **Session** — Keep the Mac browser open. The iPhone controls the same page through an authenticated viewer. The operator completes payment and records the outcome.
- **Account** — Regular customer access. Automatic progression to checkout currently runs against the simulator. On the real site the operator navigates to checkout and explicitly triggers the alert.

## iPhone handoff

1. Install the deck as a Home Screen web app and tap **Enable alerts**. Try [iOS Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) first. Test delivery on cellular with the iPhone locked. Keep a private bookmark for missed alerts.
2. In rehearsal, wait until the mock checkout is visible and all automated input has stopped. In live mode the user chooses **Send checkout to iPhone** from the Mac deck with the booking page still open. Keep the booking tab visible in the remote desktop. A scheduled reminder alone cannot trigger a checkout alert.
3. Send one generic notification per handoff. Target the authenticated deck route `/runs/{id}/takeover`. Never include payment URLs, cookies, credentials or screenshots. After authentication and a current-state check, open the viewer directly when supported. Otherwise show **Continue on Mac**. Measure sign-in prompts and extra taps on the phone.
4. If an alert is late, the run has ended or the viewer is unavailable, show current status and recovery instructions. Never reopen the booking link automatically. During payment app switching, preserve the remote tab and return to the same run.

## What the user sees

1. **Prepare.** Save the official listing link with title, city, venue, showtime, language, format, seat preferences, quantity and maximum total including fees. Schedule the sale reminder separately. Show a compact card with the exact show, first and second choices, and budget. Keep the card available on return.
2. **Prepare the Mac.** Check login manually, verify the viewer connection and test the iPhone alert before the sale.
3. **Enter.** Open the saved listing on the Mac. Leave the queue in that tab. From the phone, resume the same desktop through the viewer.
4. **Choose and pay.** On the real site the user handles login, queue, seat selection, seat hold and payment. The deck keeps the preference card handy. In rehearsal the simulator can rank and hold seats, then relinquish control before a mock payment. Keep this difference visible throughout.
5. **Return.** Switch back to the deck tab or reopen the saved run. Restore its latest version. Ask **Did the order appear in Your Orders?** Offer **Confirmed**, **Verified unsuccessful** and **Still checking**. Keep the attempt open if the user is unsure. Allow cancellation before checkout when the user confirms no payment was attempted.

The deck cannot read the contents of a separate BookMyShow tab through an ordinary link under the [browser same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy). Returning to the app, closing a tab and expiry are all inconclusive. For a real order, follow [BookMyShow's confirmation guidance](https://support.bookmyshow.com/support/solutions/articles/4000188287-my-amount-was-charged-but-i-haven-t-received-the-sms-email-confirmation-) before recording an outcome. A verified partner callback could automate this step later.

## Browser decision

| Option | Where it helps | Decision |
| --- | --- | --- |
| Normal browser on the booking device | Fewest dependencies. The user stays in the site's own flow. | Baseline for live use. Keep a separate deck tab. |
| Mac browser with a remote viewer | Preserves the open page while the operator changes devices, provided the host and session survive. | Test with a synthetic checkout on a physical phone before building an embedded viewer. |
| [Playwright](https://playwright.dev/python/docs/browser-contexts) | Isolated test sessions, reproducible browser flows and recovery tests. | Use only against the local deck and simulator. |
| [Selenium WebDriver](https://www.selenium.dev/documentation/webdriver/) | Alternative for a browser or driver requirement Playwright cannot cover. | Reconsider if a specific simulator compatibility test fails. Avoid maintaining two suites now. |
| Patchright and Camoufox from the brainstorm | Neither is required for the simulator or a user-operated browser. | Exclude from the build. Changing drivers cannot authorize a hold or provide a booking callback. |
| Approved platform integration | Could provide inventory, reservation or order status, depending on scope. | Verify each capability separately from partner documentation, including limits and a test environment. |

BookMyShow [describes randomized admission for some high-demand sales](https://support.bookmyshow.com/support/solutions/articles/4000232931-why-am-i-in-the-queue-). Keep the original queue tab open and let the site advance it. A scheduled reminder says **Time to check**, never **Seats available**.

BookMyShow's [7–8 minute estimate](https://support.bookmyshow.com/support/solutions/articles/4000159867-transaction-didn-t-go-thru-and-seats-appeared-to-be-blocked) concerns seats blocked after an incomplete transaction. Use the actual checkout deadline when supplied. Otherwise show **Deadline unavailable**. Never infer a future release wave or a payment result from that estimate.

## What to prove first

| Step | Deliverable | Pass condition |
| --- | --- | --- |
| 1. Local round trip | A synthetic listing and checkout, a minimal deck, one persisted run, and a mock payment with an uncertain outcome. | Kill the worker after submission. Reopen the run and see **Still checking**. A duplicate tap creates no second attempt. |
| 2. Physical iPhone | Start in a fake waiting room, advance to mock checkout and send a lock-screen alert. Tap it and verify a visible session marker and a partially filled field. Switch to another app for 30 seconds, disconnect and reconnect over cellular. | The same marker and field survive, touch and keyboard work, and there is one queue entry. Record alert delivery time and time from tap to usable input and any login prompts. Repeat three times. |
| 3. Seat rules | Add a synthetic map with aisles, prices, fees, tier choices and a conflict. | Pick the same valid block on replay. An explicit conflict fetches a fresh map. An ambiguous hold stops further attempts. |
| 4. Live rehearsal | Manually follow one saved official listing and return to the deck without holding seats or paying. | Correct listing or clear mismatch, original run restored, no invented inventory or order status. |
| 5. District and IPL | Add stand priorities, price bands and separate assigned seating from general admission. | Reuse the return tests with event fixtures. Keep attendee and identity details on the official site. |

For the phone experiment, try [Chrome Remote Desktop on Mac](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DDesktop&hl=en) with a separate test desktop if full desktop access is acceptable. This grants broad access and uses an external service. For a private browser-only setup, test an isolated desktop behind authenticated private access. [KasmVNC documents a direct Safari authentication limitation](https://kasm.com/kasmvnc/docs/latest/serverside.html#authentication). Do not commit to a direct Safari embed. If the viewer fails, finish on the original device. A phone-only session cannot resume the existing Mac checkout.

**Local setup observed** — Apple Silicon, Chrome, Antigravity and Node 22.14. The default Python is 3.9.6, with 3.11, 3.12 and 3.13 also available. Docker and Tailscale commands were absent from PATH. Keep the runtime free of model calls. Verify costs and mobile access before promising a zero-cost remote setup.

See [agent briefs and sample data](booking-handoffs.md) for the implementation split.
