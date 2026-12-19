# Book My Wish • Local rehearsal

Run from the repository root with Node.js, npm, Python 3.12 and Google Chrome installed.

```sh
./frontend/tests/run.sh
```

The first run prepares an isolated Python environment in `frontend/.venv-demo`, installs dependencies and lets Selenium Manager locate ChromeDriver. Downloads may need internet access. The runner builds the app and starts its own temporary server on a random loopback port. You can leave the preview open. Tests use fresh profiles, synthetic bookings and local routes. Nothing is submitted to an external ticketing service.

| Command | Coverage |
| --- | --- |
| `./frontend/tests/run.sh selenium --headed` | Watch Chrome select RRR, open the simulated alert, verify seats and amount, reload an unresolved result, then record confirmation. |
| `./frontend/tests/run.sh playwright` | Check all five films, three cricket slides, playback controls, mobile and desktop sizing, and unsuccessful checkout. A controlled clock advances the slideshow. |
| `./frontend/tests/run.sh http` | Check both routes and compare served artwork to the build using curl_cffi. This client does not render the UI. |

## Booking speed

After the first rehearsal has installed the Python dependencies, run from the repository root:

```sh
frontend/.venv-demo/bin/python frontend/tests/booking_speed.py --trials 100
frontend/.venv-demo/bin/python frontend/tests/booking_speed.py --trials 25 --delay-ms 100
frontend/.venv-demo/bin/python frontend/tests/extension_speed.py --trials 100
```

The benchmark uses Chrome impersonation and compares fresh connections, one shared session and a prewarmed session on a local HTTP/1.1 server. Each trial checks the show, seat map, simulated hold and checkout. It reports median and 95th-percentile latency, new connections, validation counts and individual stage timings. The optional delay simulates server processing time per request.

Compare supported curl_cffi browser profiles on the same local checkout fixture:

```sh
for profile in chrome safari firefox edge; do
  frontend/.venv-demo/bin/python frontend/tests/booking_speed.py --trials 30 --impersonate "$profile"
done
```

The `--impersonate` option also applies to the public listing probe. With curl_cffi 0.17.1, these aliases resolve to Chrome 154, Safari 27.0, Firefox 160 and Edge 101. The installed library has no dedicated Brave profile. Inspect `--help` for supported targets. These are HTTP client profiles; browser rendering and extension behavior require separate browser measurements.

The extension benchmark creates a temporary Manifest V3 extension and Chrome profile using Selenium. It measures four identical JSON requests using both clients, content-script messaging to the extension service worker, and DOM mutation detection. Chrome and ChromeDriver must be installed or discoverable by Selenium Manager. Pass `--driver /path/to/chromedriver` to supply an existing driver.

To time one public listing response (including DNS, connection, TLS and download), use a current public HTTPS listing URL:

```sh
frontend/.venv-demo/bin/python frontend/tests/booking_speed.py --listing-url 'https://in.bookmyshow.com/cinemas/hyderabad/amb-cinemas-gachibowli/buytickets/AMBH/20261220' --expect 'AMB Cinemas' --expect 'Avengers: Doomsday'
frontend/.venv-demo/bin/python frontend/tests/extension_listing_probe.py
```

The curl listing probe issues a single GET and reports its status, timings and optional expected text markers. The extension listing probe opens the same public listing once using a disposable Chrome profile and observes page-rendering milestones. The live extension probe previously received HTTP 403. Both probes measure public listing responses; actual seat availability, hold and checkout access remain unverified in these clients.

Screenshots go to `frontend/test-results/` and are replaced on the next run. To restart the interactive preview, run `npm run preview --prefix frontend -- --host 127.0.0.1 --port 4173` after a build and open [the deck](http://127.0.0.1:4173/runs/demo-01). Choose **Demo → Reset demo** to restore the initial state and restart the simulated timer. The slideshow pauses when the tab is hidden. With reduced motion enabled, use the play button to start it.

[Artwork and photo credits](../public/art/credits.txt)
