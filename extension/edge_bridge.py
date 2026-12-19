"""Local HTTP listing preflight for the Book My Wish Chrome extension."""

import argparse
import hmac
import json
import re
import secrets
import socket
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from time import perf_counter, time_ns
from typing import get_args
from urllib.parse import urlsplit

from curl_cffi import CurlHttpVersion, CurlInfo, requests
from curl_cffi.requests.impersonate import BrowserTypeLiteral


class ListingText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ignored = None
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if self.ignored is None and tag in ("script", "style", "noscript"):
            self.ignored = tag

    def handle_endtag(self, tag):
        if tag == self.ignored:
            self.ignored = None

    def handle_data(self, data):
        if self.ignored is None:
            self.parts.append(data)

    def listing_text(self):
        return " ".join(" ".join(self.parts).split()).casefold()


def normalized(text):
    return re.sub(r"[^a-z0-9]+", " ", str(text).casefold()).strip()


def time_present(showtime, text):
    if not showtime:
        return True
    match = re.fullmatch(r"0?(\d{1,2}):(\d{2})\s*(AM|PM)", showtime.strip(), re.I)
    if not match:
        return normalized(showtime) in normalized(text)
    hour, minute, meridiem = match.groups()
    return re.search(rf"\b0?{int(hour)}:{minute}\s*{meridiem}\b", text, re.I) is not None


class EdgeProbe:
    def __init__(self, simulator_origin, impersonate="edge"):
        self.simulator_origin = simulator_origin.rstrip("/")
        self.impersonate = impersonate
        self.lock = Lock()
        self.requests_made = 0
        self.session = requests.Session(
            impersonate=impersonate, timeout=10, allow_redirects=False, trust_env=False,
            curl_infos=[
                CurlInfo.NAMELOOKUP_TIME_T,
                CurlInfo.CONNECT_TIME_T,
                CurlInfo.APPCONNECT_TIME_T,
                CurlInfo.STARTTRANSFER_TIME_T,
                CurlInfo.TOTAL_TIME_T,
                CurlInfo.NUM_CONNECTS,
            ],
            use_thread_local_curl=False,  # The lock serializes access across handler threads.
        )

    def allowed_listing(self, url):
        parsed = urlsplit(url)
        if parsed.username or parsed.password or parsed.fragment:
            return False
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin == self.simulator_origin:
            return parsed.path == "/listing"
        return (origin == "https://in.bookmyshow.com"
                and parsed.path.startswith(("/cinemas/", "/movies/"))
                and "/buytickets/" in parsed.path)

    def probe(self, payload):
        url = payload.get("url", "")
        markers = payload.get("markers", {})
        if not isinstance(url, str) or not isinstance(markers, dict) or not self.allowed_listing(url):
            return {"ok": False, "reason": "Open a supported public movie or cinema listing first."}
        started_wall_ms = time_ns() / 1e6
        try:
            with self.lock:
                started = perf_counter()
                response = self.session.get(url)
                elapsed_ms = (perf_counter() - started) * 1000
                self.requests_made += 1
        except requests.RequestsError as error:
            return {
                "ok": False,
                "profile": self.impersonate,
                "reason": f"Listing request failed ({type(error).__name__}).",
                "bridge_started_ms": round(started_wall_ms, 3),
                "bridge_finished_ms": round(time_ns() / 1e6, 3),
            }

        finished_wall_ms = time_ns() / 1e6
        dns_t = response.infos[CurlInfo.NAMELOOKUP_TIME_T]
        conn_t = response.infos[CurlInfo.CONNECT_TIME_T]
        tls_t = response.infos[CurlInfo.APPCONNECT_TIME_T]
        ttfb_t = response.infos[CurlInfo.STARTTRANSFER_TIME_T]
        total_t = response.infos[CurlInfo.TOTAL_TIME_T]
        retry_after = response.headers.get("Retry-After")
        http_version = None
        try:
            http_version = CurlHttpVersion(response.http_version).name
        except ValueError:
            pass

        result = {
            "ok": False,
            "profile": self.impersonate,
            "status": response.status_code,
            "http_version": http_version,
            "http_ms": round(elapsed_ms, 3),
            "dns_ms": round(dns_t / 1000, 3),
            "connect_ms": round(max(0, conn_t - dns_t) / 1000, 3),
            "ttfb_ms": round(ttfb_t / 1000, 3),
            "tls_ms": round(max(0, tls_t - conn_t) / 1000, 3),
            "total_ms": round(total_t / 1000, 3),
            "connections": response.infos[CurlInfo.NUM_CONNECTS],
            "content_bytes": len(response.content),
            "etag": response.headers.get("ETag"),
            "last_modified": response.headers.get("Last-Modified"),
            "cache_control": response.headers.get("Cache-Control"),
            "retry_after": retry_after,
            "bridge_started_ms": round(started_wall_ms, 3),
            "bridge_finished_ms": round(finished_wall_ms, 3),
        }
        if response.status_code == 429:
            result["reason"] = f"Public listing rate limited (HTTP 429){f'; retry after {retry_after}s' if retry_after else ''}."
            return result
        if response.status_code == 403:
            result["reason"] = "Public listing access denied (HTTP 403)."
            return result
        if response.status_code != 200:
            result["reason"] = f"Public listing returned HTTP {response.status_code}."
            return result
        parser = ListingText()
        parser.feed(response.text)
        text = parser.listing_text()
        norm_text = normalized(text)
        title = normalized(markers.get("title", ""))
        raw_venues = markers.get("venues")
        if raw_venues is None:
            raw_venues = [markers.get("venue", "")]
        if not isinstance(raw_venues, list):
            result["reason"] = "Invalid theatre preferences."
            return result
        venues = [normalized(v) for v in raw_venues if normalized(v)]
        venue_matches = not venues or any(venue in norm_text for venue in venues)
        showtime = str(markers.get("showtime", ""))
        if not (title in norm_text and venue_matches and time_present(showtime, text)):
            result["reason"] = "Expected listing text is absent; verify the screening in the browser."
            return result
        result.update(
            ok=True,
            reason="Public listing text matched; browser must validate the exact screening and seats.",
        )
        return result


def start_bridge(port, token, simulator_origin, impersonate="edge"):
    probe = EdgeProbe(simulator_origin, impersonate=impersonate)

    class BridgeServer(ThreadingHTTPServer):
        request_queue_size = 32
        allow_reuse_address = True

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def setup(self):
            super().setup()
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

        def log_message(self, *_):
            pass

        def reply(self, status, result):
            body = json.dumps(result).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/health":
                self.reply(200, {
                    "ok": True,
                    "profile": probe.impersonate,
                    "requests_made": probe.requests_made,
                    "server_time_ms": round(time_ns() / 1e6, 3),
                })
                return
            self.reply(404, {"ok": False})

        def do_POST(self):
            if self.path != "/probe":
                self.reply(404, {"ok": False})
                return
            supplied = self.headers.get("Authorization", "")
            if not hmac.compare_digest(supplied, f"Bearer {token}"):
                self.close_connection = True
                self.reply(401, {"ok": False, "reason": "Bridge token invalid."})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 4096:
                    raise ValueError("Invalid request size")
                payload = json.loads(self.rfile.read(length))
                if not isinstance(payload, dict):
                    raise ValueError("Invalid request body")
                self.reply(200, probe.probe(payload))
            except (TypeError, ValueError):
                self.close_connection = True
                self.reply(400, {"ok": False, "reason": "Invalid probe request."})

    server = BridgeServer(("127.0.0.1", port), Handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread, probe


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4188)
    parser.add_argument("--simulator-origin", default="http://127.0.0.1:4177")
    parser.add_argument("--impersonate", default="edge", choices=get_args(BrowserTypeLiteral))
    args = parser.parse_args()
    simulator = urlsplit(args.simulator_origin)
    if simulator.scheme != "http" or simulator.hostname != "127.0.0.1" or simulator.path not in ("", "/"):
        parser.error("Simulator origin must be a loopback HTTP origin")
    token = secrets.token_urlsafe(24)
    server, thread, probe = start_bridge(args.port, token, args.simulator_origin, impersonate=args.impersonate)
    print(f"Edge bridge ({args.impersonate}): http://127.0.0.1:{server.server_port}", flush=True)
    print(f"Paste this local bridge token into the extension Timing tab: {token}", flush=True)
    try:
        thread.join()
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        thread.join()
        server.server_close()
        probe.session.close()


if __name__ == "__main__":
    main()
