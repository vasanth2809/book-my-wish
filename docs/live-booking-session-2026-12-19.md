# Live booking session · 19 December 2026

## Goal

Test whether the assistant could reach a real ticket checkout for one screening in Hyderabad on 20 December and hand payment to the user. The user requested a `curl_cffi` test with `impersonate="chrome"` and later chose INOX at GSM Mall. Payment was not authorized as part of this test.

## What happened

1. A single `curl_cffi` request using Chrome impersonation reached the public AMB Cinemas listing with HTTP 200. The request did not select a seat or exercise checkout. The client was available in `frontend/.venv-demo`, although it was absent from the default Python environment. The request initially failed in the restricted environment because DNS was unavailable; it succeeded with network access enabled.
2. In Chrome, an attempt to open the 4:05 PM English 2D screening of *Avengers: Doomsday* at AMB changed the address to a seat-layout route, but the listing remained visible and the seat picker did not load during that attempt. No AMB seat was selected.
3. The user requested a fresh attempt at INOX: GSM Mall, Hyderabad. In Chrome, the assistant selected *Avengers: Doomsday*, English 2D, Sunday 20 December at 3:40 PM, for one ticket. The accessible seat picker showed Executive seat H04 available at ₹295, and it was selected. This was the ticket price before any additional fees.
4. After the user explicitly approved accepting the displayed cinema terms, the assistant accepted them. The site displayed “Confirming your seats!” and proceeded to the optional food page. The assistant skipped food and reached the order-summary contact-details form.
5. The contact form requested an email address and mobile number. The session was handed back to the user at that point. No final payable total, hold deadline, payment methods, completed payment or ticket confirmation was observed. The site’s confirmation message and transition alone do not establish how long the seat was held or whether the hold remained active.

## Results and limits

- The live checkout interaction used Chrome through computer control; `curl_cffi` was used only for the public listing request. This session does not establish that `curl_cffi` can book seats or reach payment.
- The [order-summary route](https://in.bookmyshow.com/order-summary/ET00439706/IGMH) was visible in the original Chrome session. It may depend on session state and may not restore the same booking in another browser or device.
- The attempt was not timed with a stopwatch. There were several browser actions, page loads and conversational pauses, including a pause for terms approval; no reliable elapsed time or latency breakdown was recorded.
- No high-traffic conditions, queue performance, competing seat requests or repeated success rate were measured. The result does not demonstrate reliability during a ticket drop.
- The local `curl_cffi` HTTP rehearsal passed after the simulated 403 check was removed. This local test verifies the simulator's HTML routes and artwork, not access to a live checkout.

For a future performance evaluation, record timestamps for show selection, seat-map load, seat selection, hold confirmation and a usable payment page. Record actual expiry, failures and seat conflicts, and distinguish site delays from operator and tool delays. Do not record credentials, contact details, payment information or session tokens in test results.
