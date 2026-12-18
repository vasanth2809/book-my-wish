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
