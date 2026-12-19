"""Measure a disposable Chrome extension and curl_cffi on a loopback fixture."""

import argparse
import json
import math
import socket
import statistics
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from curl_cffi.requests import Session
from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.support.ui import WebDriverWait


STAGES = ("/listing", "/show", "/seats", "/checkout")
WARMUPS = 10

CONTENT_SCRIPT = """
(async function () {
  const marker = document.querySelector('#marker');
  try {
    const stages = ['/listing', '/show', '/seats', '/checkout'];
    const params = new URLSearchParams(location.search);
    const trials = Number(params.get('trials'));
    const warmups = Number(params.get('warmups'));
    const results = {fetch: [], message: [], mutation: []};

    for (let trial = 0; trial < trials + warmups; trial++) {
      let start = performance.now();
      for (const stage of stages) {
        const response = await fetch(stage, {cache: 'no-store'});
        const data = await response.json();
        if (!response.ok || !data.ok || data.stage !== stage) {
          throw new Error(`Unexpected response at ${stage}`);
        }
      }
      const fetchTime = performance.now() - start;

      start = performance.now();
      const reply = await chrome.runtime.sendMessage({probe: trial});
      const messageTime = performance.now() - start;
      if (!reply.ok) throw new Error('Message failed');

      const mutationTime = await new Promise(resolve => {
        const observer = new MutationObserver(() => {
          observer.disconnect();
          resolve(performance.now() - start);
        });
        observer.observe(marker, {attributes: true});
        start = performance.now();
        marker.setAttribute('data-probe', String(trial));
      });

      if (trial >= warmups) {
        results.fetch.push(fetchTime);
        results.message.push(messageTime);
        results.mutation.push(mutationTime);
      }
    }

    marker.setAttribute('data-results', JSON.stringify(results));
  } catch (error) {
    marker.setAttribute('data-error', String(error));
  }
})();
"""


class FixtureHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def setup(self):
        super().setup()
        self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/":
            body = b'<!doctype html><html><body><div id="marker"></div></body></html>'
            content_type = "text/html"
        elif path in STAGES:
            body = json.dumps({"stage": path, "ok": True}).encode()
            content_type = "application/json"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def describe(label, values):
    ordered = sorted(values)
    p95 = ordered[math.ceil(len(ordered) * 0.95) - 1]
    print(
        f"{label}: n={len(values)} p50={statistics.median(values):.3f} ms "
        f"p95={p95:.3f} ms max={ordered[-1]:.3f} ms",
        flush=True,
    )


def curl_benchmark(origin, trials):
    samples = []
    with Session(impersonate="chrome") as session:
        for trial in range(trials + WARMUPS):
            start = time.perf_counter()
            for stage in STAGES:
                response = session.get(origin + stage, timeout=5)
                data = response.json()
                assert response.ok and data == {"stage": stage, "ok": True}
            if trial >= WARMUPS:
                samples.append((time.perf_counter() - start) * 1000)
    describe("curl_cffi four sequential GET + JSON", samples)


def extension_benchmark(origin, trials, root, driver_path, headed):
    extension = root / "extension"
    extension.mkdir()
    manifest = {
        "manifest_version": 3,
        "name": "Book My Wish fixture timing reference",
        "version": "1.0",
        "host_permissions": ["http://127.0.0.1/*"],
        "background": {"service_worker": "worker.js"},
        "content_scripts": [{
            "matches": ["http://127.0.0.1/*"],
            "js": ["content.js"],
            "run_at": "document_end",
        }],
    }
    (extension / "manifest.json").write_text(json.dumps(manifest))
    (extension / "worker.js").write_text(
        "chrome.runtime.onMessage.addListener((message, sender, respond) => "
        "respond({ok: true}));"
    )
    (extension / "content.js").write_text(CONTENT_SCRIPT)

    options = webdriver.ChromeOptions()
    if not headed:
        options.add_argument("--headless")
    options.add_argument(f"--user-data-dir={root / 'profile'}")
    options.enable_webextensions = True
    options.enable_bidi = True

    service = Service(driver_path) if driver_path else Service()
    with webdriver.Chrome(options=options, service=service) as browser:
        browser.webextension.install(path=str(extension))
        browser.get(f"{origin}/?trials={trials}&warmups={WARMUPS}")
        result = WebDriverWait(browser, max(20, trials * 0.1)).until(
            lambda driver: driver.execute_script("""
                const marker = document.querySelector('#marker');
                const result = marker.getAttribute('data-results');
                const error = marker.getAttribute('data-error');
                if (result) return {results: JSON.parse(result)};
                if (error) return {error};
                return null;
            """)
        )
        if "error" in result:
            raise RuntimeError(result["error"])
        samples = result["results"]

    assert all(len(values) == trials for values in samples.values())
    describe("Extension content script four sequential GET + JSON", samples["fetch"])
    describe("Extension content script to service worker round trip", samples["message"])
    describe("Extension same-script DOM mutation to observer callback", samples["mutation"])


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be positive")
    return number


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=positive_int, default=100)
    parser.add_argument("--driver", help="Optional path to an existing ChromeDriver executable")
    parser.add_argument("--headed", action="store_true", help="Show Chrome during the benchmark")
    args = parser.parse_args()

    print(f"Loopback only, {WARMUPS} warm-ups and {args.trials} measured trials per client.")
    with tempfile.TemporaryDirectory(prefix="bmw-extension-") as directory:
        with ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            origin = f"http://127.0.0.1:{server.server_port}"
            try:
                curl_benchmark(origin, args.trials)
                extension_benchmark(origin, args.trials, Path(directory), args.driver, args.headed)
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    main()
