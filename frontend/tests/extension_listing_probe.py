"""Time one ordinary public AMB listing navigation with a disposable MV3 extension."""

import argparse
import json
import tempfile
import time
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.support.ui import WebDriverWait


LISTING = "https://in.bookmyshow.com/cinemas/hyderabad/amb-cinemas-gachibowli/buytickets/AMBH/20261220"
CONTENT_SCRIPT = r"""
(() => {
  const timings = {
    scriptStart: performance.now(), title: null,
    venue: null, showtime: null, blocked: null
  };

  function check() {
    if (!document.body) return;
    const text = document.body.innerText;
    const now = performance.now();
    if (timings.title === null && document.title) {
      timings.title = {ms: now, text: document.title};
    }
    if (timings.venue === null && /AMB Cinemas/i.test(text)) timings.venue = now;
    if (timings.showtime === null && /\b(?:[1-9]|1[0-2]):[0-5]\d\s?(?:AM|PM)\b/i.test(text)) {
      timings.showtime = now;
    }
    if (timings.blocked === null && /you have been blocked|access denied/i.test(text)) {
      timings.blocked = now;
    }
    document.documentElement.setAttribute('data-bmw-probe-timings', JSON.stringify(timings));
    if (timings.blocked !== null || (timings.venue !== null && timings.showtime !== null)) {
      observer.disconnect();
    }
  }

  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      check();
    });
  });
  observer.observe(document, {subtree: true, childList: true, characterData: true});
  document.addEventListener('DOMContentLoaded', check, {once: true});
  check();
})();
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--headed", action="store_true", help="Show the disposable Chrome window")
    parser.add_argument("--driver", help="Optional path to an existing ChromeDriver executable")
    args = parser.parse_args()

    with tempfile.TemporaryDirectory(prefix="bmw-listing-probe-") as directory:
        root = Path(directory)
        extension = root / "extension"
        extension.mkdir()
        manifest = {
            "manifest_version": 3,
            "name": "Book My Wish public listing timing probe",
            "version": "1.0",
            "content_scripts": [{
                "matches": [LISTING],
                "js": ["content.js"],
                "run_at": "document_start",
            }],
        }
        (extension / "manifest.json").write_text(json.dumps(manifest))
        (extension / "content.js").write_text(CONTENT_SCRIPT)

        options = webdriver.ChromeOptions()
        if not args.headed:
            options.add_argument("--headless")
        options.add_argument("--window-size=1440,1000")
        options.add_argument(f"--user-data-dir={root / 'profile'}")
        options.enable_webextensions = True
        options.enable_bidi = True
        options.page_load_strategy = "eager"
        service = Service(args.driver) if args.driver else Service()

        with webdriver.Chrome(options=options, service=service) as browser:
            browser.webextension.install(path=str(extension))
            browser.set_page_load_timeout(30)
            started = time.perf_counter()
            try:
                browser.get(LISTING)
                print(f"Eager navigation: {(time.perf_counter() - started) * 1000:.2f} ms")
            except TimeoutException:
                print("Eager navigation timed out")
            try:
                WebDriverWait(browser, 15).until(lambda driver: driver.execute_script("""
                    const navigation = performance.getEntriesByType('navigation')[0];
                    const t = JSON.parse(document.documentElement.getAttribute('data-bmw-probe-timings') || '{}');
                    return navigation?.responseStatus >= 400 || t.blocked != null ||
                        (t.venue != null && t.showtime != null);
                """))
            except TimeoutException:
                print("Venue and showtime were not both visible during the observation window.")

            result = browser.execute_script("""
                const navigation = performance.getEntriesByType('navigation')[0];
                const timings = JSON.parse(document.documentElement.getAttribute('data-bmw-probe-timings') || '{}');
                return {
                    title: document.title,
                    readyState: document.readyState,
                    timings,
                    navigation: navigation ? {
                        responseStatus: navigation.responseStatus,
                        requestStart: navigation.requestStart,
                        responseStart: navigation.responseStart,
                        responseEnd: navigation.responseEnd,
                        domInteractive: navigation.domInteractive,
                        domContentLoadedEventEnd: navigation.domContentLoadedEventEnd,
                        loadEventEnd: navigation.loadEventEnd
                    } : null
                };
            """)
            print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
