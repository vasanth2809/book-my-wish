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

Screenshots go to `frontend/test-results/` and are replaced on the next run. To restart the interactive preview, run `npm run preview --prefix frontend -- --host 127.0.0.1 --port 4173` after a build and open [the deck](http://127.0.0.1:4173/runs/demo-01). Choose **Demo → Reset demo** to restore the initial state and restart the simulated timer. The slideshow pauses when the tab is hidden. With reduced motion enabled, use the play button to start it.

[Artwork and photo credits](../public/art/credits.txt)
