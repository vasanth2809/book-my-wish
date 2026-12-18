"""Exercise the built Book My Wish simulator on a disposable loopback port."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "test-results"
DECK = "/runs/demo-01"
VIEWER = DECK + "/takeover"
FILMS = ["They Call Him OG", "RRR", "Kalki 2898 AD", "Baahubali 2: The Conclusion", "Pushpa 2: The Rule"]


class DemoHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path in (DECK, VIEWER):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *_):
        pass


def http_check(origin, headed):
    from curl_cffi import requests

    for path in (DECK, VIEWER):
        page = requests.get(origin + path, timeout=5, allow_redirects=False)
        assert page.status_code == 200 and 'id="root"' in page.text, path
    images = sorted((ROOT / "dist/art").glob("*.jpg"))
    assert len(images) >= 8, "Expected five posters and three cricket photos"
    for file in images:
        response = requests.get(origin + "/art/" + file.name, timeout=5)
        assert response.status_code == 200 and response.content == file.read_bytes(), file.name
    print("PASS curl_cffi · both HTML routes and artwork")


def desktop_check(origin, headed):
    from selenium import webdriver
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import WebDriverWait

    options = webdriver.ChromeOptions()
    if not headed:
        options.add_argument("--headless")
    options.add_argument("--window-size=1440,1000")
    with webdriver.Chrome(options=options) as browser:
        wait = WebDriverWait(browser, 8)
        def element(css):
            return wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, css)))

        browser.get(origin + DECK)
        assert "SIMULATION" in element(".sim-badge").text.upper()
        element('.film-picker [aria-label="RRR"]').click()
        element(".stub-actions .btn-secondary").click()
        element(".alert-toast-open").click()
        assert element(".viewer-title").text == "RRR"
        assert browser.current_url == origin + VIEWER
        assert "G7 + G8" in element(".viewer-ticket-card").text
        assert element(".viewer-amount").text == "₹760"
        browser.save_screenshot(str(RESULTS / "selenium-checkout.png"))
        element(".panel-actions .btn-primary").click()
        element(".verify-btn--reconcile").click()
        wait.until(EC.text_to_be_present_in_element((By.CSS_SELECTOR, ".viewer-state-label"), "RECONCILING"))
        browser.refresh()
        assert element(".viewer-state-label").text == "RECONCILING"
        element(".panel-actions .btn-primary").click()
        element(".verify-btn--ok").click()
        element(".inline-notice--ok")
        element(".btn-back").click()
        assert element(".status-pill").text == "CONFIRMED"
        assert not element(".stub-actions .btn-secondary").is_enabled()
    print("PASS Selenium · simulated RRR checkout, pending result, reload, explicit confirmation")


def responsive_check(origin, headed):
    from playwright.sync_api import sync_playwright, expect

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=not headed)
        for width, height in [(375, 812), (390, 844), (768, 1024), (1440, 900)]:
            page = browser.new_page(viewport={"width": width, "height": height}, reduced_motion="no-preference")
            page.set_default_timeout(5000)
            page.clock.install()
            page.goto(origin + DECK)
            page.evaluate("document.fonts.ready")
            for title in FILMS:
                page.get_by_role("button", name=title, exact=True).click()
                image = page.locator(".feature-poster")
                expect(image).to_have_attribute("alt", title + " film poster")
                image.evaluate("image => image.decode()")
                assert page.evaluate("document.body.scrollWidth <= innerWidth"), width
                page.wait_for_timeout(220)
                name = page.locator(".ticket-shell").get_attribute("data-art")
                page.screenshot(path=RESULTS / f"{width}-{name}.png")

            page.get_by_role("tab", name="Cricket").click()
            page.wait_for_timeout(220)
            image = page.locator(".feature-poster:visible")
            for name in ["virat-kohli", "rcb-srh", "kohli-shot"]:
                expect(image).to_have_attribute("data-photo", name)
                image.evaluate("image => image.decode()")
                assert image.evaluate("image => getComputedStyle(image).filter") == "none"
                page.screenshot(path=RESULTS / f"{width}-{name}.png")
                page.clock.fast_forward(3000)
            expect(image).to_have_attribute("data-photo", "virat-kohli")
            page.get_by_role("button", name="Pause slideshow").click()
            page.clock.fast_forward(3500)
            expect(image).to_have_attribute("data-photo", "virat-kohli")
            page.get_by_role("tab", name="Movies").click()
            label = "Open checkout" if width >= 1024 else "Continue on Mac"
            page.get_by_role("button", name=label).click()
            expect(page.locator(".viewer-title")).to_have_text("PUSHPA 2: THE RULE")
            page.reload()
            page.get_by_role("button", name="Check result").click()
            page.locator(".verify-btn--fail").click()
            expect(page.locator(".inline-notice--warn")).to_contain_text("UNSUCCESSFUL")
            page.close()
            print(f"PASS Playwright · {width}×{height} posters, rotation, pause, checkout and failed result")
        browser.close()


def main():
    checks = {"http": http_check, "selenium": desktop_check, "playwright": responsive_check}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tool", nargs="?", choices=["all", *checks], default="all")
    parser.add_argument("--headed", action="store_true", help="Show Chrome during the tests")
    args = parser.parse_args()
    RESULTS.mkdir(exist_ok=True)
    handler = partial(DemoHandler, directory=str(ROOT / "dist"))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            for name, check in checks.items():
                if args.tool in ("all", name):
                    check(f"http://127.0.0.1:{server.server_port}", args.headed)
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
