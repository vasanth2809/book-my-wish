"""Measure browser-impersonated HTTP progress to a simulated checkout."""

import argparse
import json
import math
import statistics
import time
from contextlib import nullcontext
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from typing import get_args
from urllib.parse import urlsplit
from uuid import uuid4

from curl_cffi import CurlHttpVersion, CurlInfo, requests
from curl_cffi.requests.impersonate import BrowserTypeLiteral

SNAPSHOT = json.loads((Path(__file__).resolve().parents[1] / "src/data/run.json").read_text())
SHOW_ID = SNAPSHOT["run_id"]
EXPECTED_SEATS = SNAPSHOT["seats"]
EXPECTED_TOTAL = SNAPSHOT["total_paise"]
STAGES = ("listing", "seat map", "hold", "checkout")
TIMING_INFOS = [
    CurlInfo.NAMELOOKUP_TIME_T,
    CurlInfo.CONNECT_TIME_T,
    CurlInfo.APPCONNECT_TIME_T,
    CurlInfo.STARTTRANSFER_TIME_T,
    CurlInfo.TOTAL_TIME_T,
    CurlInfo.NUM_CONNECTS,
]


class BookingHandler(BaseHTTPRequestHandler):
    """Synthetic JSON flow with HTTP/1.1 keep-alive and no external dependencies."""

    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True

    def reply(self, status, payload):
        if self.server.delay_seconds:
            time.sleep(self.server.delay_seconds)
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self.reply(200, {"ready": True})
        elif self.path == "/shows":
            self.reply(200, {"show_id": SHOW_ID, "preset": SNAPSHOT["preset"]})
        elif self.path == f"/shows/{SHOW_ID}/seats":
            self.reply(200, {"show_id": SHOW_ID, "available": EXPECTED_SEATS, "total_paise": EXPECTED_TOTAL})
        elif self.path.startswith("/holds/") and self.path.endswith("/checkout"):
            hold_id = self.path.split("/")[2]
            hold = self.server.holds.pop(hold_id, None)
            if hold is None:
                self.reply(404, {"error": "Unknown hold"})
                return
            self.reply(200, {"state": "CHECKOUT_READY", "hold_id": hold_id, **hold})
        else:
            self.reply(404, {"error": "Unknown route"})

    def do_POST(self):
        if self.path != "/holds":
            self.reply(404, {"error": "Unknown route"})
            return
        try:
            selection = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        except (TypeError, ValueError, KeyError):
            self.reply(400, {"error": "Invalid selection"})
            return
        if selection != {"show_id": SHOW_ID, "seats": EXPECTED_SEATS}:
            self.reply(409, {"error": "Seats unavailable"})
            return
        hold_id = uuid4().hex
        self.server.holds[hold_id] = {**selection, "total_paise": EXPECTED_TOTAL}
        self.reply(201, {"state": "HELD", "hold_id": hold_id})

    def log_message(self, *_):
        pass


def new_session(local=True, impersonate="chrome"):
    return requests.Session(
        impersonate=impersonate,
        timeout=15,
        allow_redirects=False,
        trust_env=not local,
        curl_infos=TIMING_INFOS,
    )


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def fetch_json(origin, path, session=None, payload=None, expected_status=200, impersonate="chrome"):
    started = time.perf_counter()
    with (nullcontext(session) if session is not None else new_session(impersonate=impersonate)) as client:
        response = client.get(origin + path) if payload is None else client.post(origin + path, json=payload)
        require(response.status_code == expected_status, f"{path}: HTTP {response.status_code}")
        require(response.headers.get("Content-Type") == "application/json", f"{path}: expected JSON")
        body = response.json()
        require(isinstance(body, dict), f"{path}: expected JSON object")
        require(isinstance(response.infos[CurlInfo.NUM_CONNECTS], int), "Missing connection count")
    return body, {
        "wall_ms": (time.perf_counter() - started) * 1000,
        "ttfb_ms": response.infos[CurlInfo.STARTTRANSFER_TIME_T] / 1000,
        "connections": response.infos[CurlInfo.NUM_CONNECTS],
    }


def booking_flow(origin, mode, impersonate):
    with new_session(impersonate=impersonate) as shared:
        session = None if mode == "fresh-per-step" else shared
        if mode == "prewarmed":
            ready, _ = fetch_json(origin, "/health", session)
            require(ready.get("ready") is True, "Warm-up failed")

        started = time.perf_counter()
        listing, listing_time = fetch_json(origin, "/shows", session, impersonate=impersonate)
        require(listing.get("show_id") == SHOW_ID and listing.get("preset") == SNAPSHOT["preset"], "Show mismatch")
        seat_map, map_time = fetch_json(origin, f"/shows/{SHOW_ID}/seats", session, impersonate=impersonate)
        require(seat_map.get("show_id") == SHOW_ID, "Seat-map show mismatch")
        require(seat_map.get("available") == EXPECTED_SEATS, "Expected seats unavailable")
        require(seat_map.get("total_paise") == EXPECTED_TOTAL, "Unexpected price")
        hold, hold_time = fetch_json(
            origin, "/holds", session, {"show_id": SHOW_ID, "seats": EXPECTED_SEATS},
            expected_status=201, impersonate=impersonate
        )
        require(hold.get("state") == "HELD" and hold.get("hold_id"), "Hold failed")
        checkout, checkout_time = fetch_json(origin, f"/holds/{hold['hold_id']}/checkout", session, impersonate=impersonate)
        require(checkout == {
            "state": "CHECKOUT_READY", "hold_id": hold["hold_id"], "show_id": SHOW_ID,
            "seats": EXPECTED_SEATS, "total_paise": EXPECTED_TOTAL,
        }, "Checkout verification failed")
        total_ms = (time.perf_counter() - started) * 1000
        return total_ms, [listing_time, map_time, hold_time, checkout_time]


def p95(values):
    return sorted(values)[math.ceil(0.95 * len(values)) - 1]


def benchmark(trials, delay_ms, impersonate):
    modes = ("fresh-per-step", "shared-session", "prewarmed")
    results = {mode: [] for mode in modes}
    with ThreadingHTTPServer(("127.0.0.1", 0), BookingHandler) as server:
        server.delay_seconds = delay_ms / 1000
        server.holds = {}
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        try:
            for mode in modes:
                booking_flow(origin, mode, impersonate)  # Discard initialization effects for each mode.
            for trial in range(trials):
                for offset in range(len(modes)):
                    mode = modes[(trial + offset) % len(modes)]
                    results[mode].append(booking_flow(origin, mode, impersonate))
        finally:
            server.shutdown()
            thread.join()

    print(f"SIMULATED checkout | {impersonate} | {trials} trials/mode | {delay_ms:g} ms injected server delay/request")
    print("Four dependent JSON requests; all runs validate show, seats, hold and checkout.")
    print("Prewarmed mode excludes the one untimed /health request in each trial.")
    print(f"{'Mode':<18} {'p50 ms':>9} {'p95 ms':>9} {'Connections/trial':>20} {'Verified':>10}")
    for mode, runs in results.items():
        totals = [total for total, _ in runs]
        connections = [sum(stage['connections'] for stage in stages) for _, stages in runs]
        print(f"{mode:<18} {statistics.median(totals):9.2f} {p95(totals):9.2f} "
              f"{statistics.mean(connections):20.2f} {len(runs):>4}/{trials:<5}")
    print("\nPer-stage median wall time / time to first byte (ms)")
    print(f"{'Mode':<18}" + "".join(f"{stage:>19}" for stage in STAGES))
    for mode, runs in results.items():
        print(f"{mode:<18}" + "".join(
            f"{statistics.median(s[index]['wall_ms'] for _, s in runs):9.2f}/"
            f"{statistics.median(s[index]['ttfb_ms'] for _, s in runs):8.2f} "
            for index in range(len(STAGES))
        ))


def public_listing_probe(url, expected_text, impersonate):
    """Time a single public GET. No live seat or checkout requests are made."""
    parsed = urlsplit(url)
    require(parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password,
            "Use a public HTTPS listing URL without credentials")
    with new_session(local=False, impersonate=impersonate) as session:
        start = time.perf_counter()
        response = session.get(url)
        wall_ms = (time.perf_counter() - start) * 1000
    print(f"Public listing GET | {impersonate} | HTTP {response.status_code} | {len(response.content):,} response bytes")
    print(f"Wall time: {wall_ms:.2f} ms | Protocol: {CurlHttpVersion(response.http_version).name}")
    print(f"Content-Type: {response.headers.get('Content-Type', 'unknown')}")
    for label, info in (
        ("DNS complete", CurlInfo.NAMELOOKUP_TIME_T),
        ("TCP connected", CurlInfo.CONNECT_TIME_T),
        ("TLS complete", CurlInfo.APPCONNECT_TIME_T),
        ("First byte", CurlInfo.STARTTRANSFER_TIME_T),
        ("Transfer complete", CurlInfo.TOTAL_TIME_T),
    ):
        print(f"{label:<20} {response.infos[info] / 1000:9.2f} ms")
    markers_found = True
    if expected_text:
        page = response.text.casefold()
        for marker in expected_text:
            found = marker.casefold() in page
            markers_found = markers_found and found
            print(f"Expected text {marker!r}: {'present' if found else 'missing'}")
    print("One response measurement; checkout and inventory are unverified.")
    return response.status_code == 200 and markers_found


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=30, help="Local trials per mode (default: 30)")
    parser.add_argument("--delay-ms", type=float, default=0, help="Simulated server latency per local request")
    parser.add_argument("--listing-url", help="Time a single public HTTPS listing GET instead of the local flow")
    parser.add_argument("--expect", action="append", default=[], help="Check expected text in the public response; repeatable")
    parser.add_argument("--impersonate", default="chrome", choices=get_args(BrowserTypeLiteral),
                        help="Browser impersonation target (default: chrome)")
    args = parser.parse_args()
    if args.trials < 1 or not math.isfinite(args.delay_ms) or args.delay_ms < 0:
        parser.error("Trials must be positive and delay must be finite and non-negative")
    if args.listing_url:
        if not public_listing_probe(args.listing_url, args.expect, args.impersonate):
            raise SystemExit(1)
    else:
        if args.expect:
            parser.error("--expect requires --listing-url")
        benchmark(args.trials, args.delay_ms, args.impersonate)


if __name__ == "__main__":
    main()
