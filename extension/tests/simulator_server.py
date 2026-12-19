"""Deterministic synthetic booking simulator for Book My Wish extension testing."""

import json
import socket
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit, urlencode


def render_page(page_type: str, title: str, body: str, attrs: dict | None = None) -> bytes:
    attr_str = " ".join(f'{k}="{v}"' for k, v in (attrs or {}).items())
    html = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{title}</title>
  <style>
    body {{ font-family: system-ui, sans-serif; background: #101112; color: #faf8ef; margin: 24px; }}
    .card {{ background: #1d1f21; border: 1px solid #333; border-radius: 10px; padding: 16px; max-width: 680px; }}
    button, a.btn {{ background: #25282b; color: #faf8ef; border: 1px solid #444; border-radius: 6px; padding: 8px 12px; margin: 4px; cursor: pointer; text-decoration: none; display: inline-block; }}
    button[data-bmw-selected="true"] {{ background: #c1ff49; color: #101112; font-weight: 700; }}
    button[disabled] {{ opacity: 0.35; cursor: not-allowed; }}
    .row {{ margin: 8px 0; }}
  </style>
</head>
<body>
  <div class="card" data-bmw-page="{page_type}" {attr_str}>
    {body}
  </div>
</body>
</html>"""
    return html.encode("utf-8")


def build_amb_seats(conflict: bool = False, soldout: bool = False) -> str:
    rows = []
    for row, cat, price in [("G", "Recliner", 38000), ("H", "Executive", 29500)]:
        btns = []
        for n in range(1, 13):
            sid = f"{row}{n}"
            avail = True
            if soldout:
                avail = row == "G" and n == 5  # Only 1 seat total -> insufficient for qty=2
            elif row == "G" and n in (1, 2):
                avail = False
            if conflict and sid in ("G7", "G8"):
                avail = False
            aisle = ' data-bmw-aisle-after="true"' if n in (4, 8) else ""
            disabled = "" if avail else " disabled"
            btns.append(
                f'<button type="button" data-bmw-seat-id="{sid}" data-bmw-row="{row}" '
                f'data-bmw-ordinal="{n}" data-bmw-category="{cat}" data-bmw-price-paise="{price}" '
                f'data-bmw-available="{"true" if avail else "false"}" data-bmw-selected="false" '
                f'data-bmw-section="main"{aisle}{disabled}>{sid}</button>'
            )
        rows.append(f'<div class="row"><strong>{row} ({cat})</strong> {"".join(btns)}</div>')
    return "\n".join(rows)


def build_inox_seats() -> str:
    btns = []
    for n in range(1, 9):
        sid = f"H0{n}"
        avail = n == 4 or n in (5, 6)
        disabled = "" if avail else " disabled"
        btns.append(
            f'<button type="button" data-bmw-seat-id="{sid}" data-bmw-row="H" '
            f'data-bmw-ordinal="{n}" data-bmw-category="Executive" data-bmw-price-paise="29500" '
            f'data-bmw-available="{"true" if avail else "false"}" data-bmw-selected="false" '
            f'data-bmw-section="main"{disabled}>{sid}</button>'
        )
    return f'<div class="row" data-bmw-accessible-seats="true"><strong>H (Executive)</strong> {"".join(btns)}</div>'


class SimulatorState:
    def __init__(self):
        self.handoffs: list[dict] = []
        self.lock = threading.Lock()
        self.attempts = []
        self.holds = {}
        self.listing_requests = 0
        self.stage_delay_ms = 0
        self.price_change_paise = 0

    def record_handoff(self, payload: dict):
        with self.lock:
            self.handoffs.append(payload)

    def reset_stats(self):
        with self.lock:
            self.handoffs.clear()
            self.attempts.clear()
            self.holds.clear()
            self.listing_requests = 0
            self.price_change_paise = 0


def make_handler(state: SimulatorState):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def setup(self):
            super().setup()
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

        def log_message(self, *_):
            pass

        def send_bytes(self, body: bytes, content_type: str = "text/html; charset=utf-8", status: int = 200):
            if state.stage_delay_ms > 0:
                time.sleep(state.stage_delay_ms / 1000.0)
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            path = urlsplit(self.path).path
            if path == "/hold":
                fields = parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
                params = {k: v[0] for k, v in fields.items()}
                seats = params.get("seats", "").split(",")
                action = params.get("action", "")
                run = action.split("/")[0]
                scenario = params.get("scenario")
                qty = int(params.get("qty", 0))
                if (not re.fullmatch(r"run-[a-z0-9-]+/seats/\d+", action)
                        or len(set(seats)) != qty or len(seats) != qty
                        or any(not re.fullmatch(r"[GH]0?[1-9]|[GH]1[0-2]", seat) for seat in seats)):
                    self.send_error(400)
                    return
                params["sub"] = sum(38000 if seat.startswith("G") else 29500 for seat in seats)
                with state.lock:
                    state.attempts.append(action)
                    if scenario == "reject" and "G7" in seats:
                        params["hold"] = "conflict"
                    elif run in state.holds:
                        params = state.holds[run]
                    else:
                        params["hold"] = "uncertain" if scenario == "uncertain" else "confirmed"
                        params["heldAt"] = time.time_ns() / 1e6
                        state.holds[run] = params
                route = "/seats" if params["hold"] == "conflict" else "/food"
                self.path = route + "?" + urlencode(params)
                self.do_GET()
                return
            if path == "/api/handoff":
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                payload = json.loads(raw.decode("utf-8"))
                state.record_handoff(payload)
                self.send_bytes(json.dumps({"ok": True}).encode("utf-8"), "application/json")
                return
            self.send_error(404)

        def do_GET(self):
            parsed = urlsplit(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)
            scenario = qs.get("scenario", ["amb"])[0]
            show = qs.get("show", [""])[0]
            action = qs.get("action", [""])[0]
            hold = qs.get("hold", [""])[0]
            if not re.fullmatch("[a-z0-9-]+", scenario) or not re.fullmatch("[a-z0-9-]*", show) or not re.fullmatch("[a-z0-9/-]*", action):
                self.send_error(400)
                return
            attrs = {"data-bmw-screening": show, "data-bmw-action": action}
            if hold in ("conflict", "confirmed", "uncertain"):
                attrs["data-bmw-hold"] = hold
            delay_qs = qs.get("delay_ms", [None])[0]
            if delay_qs is not None:
                time.sleep(max(0, int(delay_qs)) / 1000.0)

            if path == "/health":
                self.send_bytes(json.dumps({"ok": True}).encode("utf-8"), "application/json")
                return

            if path == "/api/handoffs":
                with state.lock:
                    self.send_bytes(json.dumps({"handoffs": state.handoffs}).encode("utf-8"), "application/json")
                return

            if path == "/listing":
                state.listing_requests += 1
                dup = scenario == "duplicate"
                extra = ""
                if dup:
                    extra = (
                        '<button type="button" data-bmw-show-id="amb-1900-s2" data-bmw-title="They Call Him OG" '
                        'data-bmw-venue="AMB" data-bmw-branch="Gachibowli" data-bmw-city="Hyderabad" '
                        'data-bmw-date="2027-01-10" data-bmw-time="7:00 PM" data-bmw-screen="Screen 2" '
                        'data-bmw-language="Telugu" data-bmw-format="2D" data-bmw-available="true" onclick="location.href=&quot;/quantity?scenario=duplicate&show=amb-1900-s2&quot;">7:00 PM (Screen 2)</button>'
                    )
                if scenario == "inox":
                    body = """
                    <h1>INOX GSM Mall · Hyderabad</h1>
                    <p>Avengers: Doomsday · English · 2D</p>
                    <button type="button" data-bmw-show-id="inox-1540" data-bmw-title="Avengers: Doomsday"
                      data-bmw-venue="INOX" data-bmw-branch="GSM Mall" data-bmw-city="Hyderabad"
                      data-bmw-date="2026-12-20" data-bmw-time="3:40 PM" data-bmw-screen="Audi 1"
                      data-bmw-language="English" data-bmw-format="2D" data-bmw-available="true"
                      onclick="location.href='/quantity?scenario=inox&show=inox-1540'">3:40 PM</button>
                    """
                else:
                    body = f"""
                    <h1>AMB Cinemas · Gachibowli, Hyderabad</h1>
                    <p>They Call Him OG · Telugu · 2D</p>
                    <button type="button" data-bmw-show-id="amb-1900-s1" data-bmw-title="They Call Him OG"
                      data-bmw-venue="AMB" data-bmw-branch="Gachibowli" data-bmw-city="Hyderabad"
                      data-bmw-date="2027-01-10" data-bmw-time="7:00 PM" data-bmw-screen="Screen 1"
                      data-bmw-language="Telugu" data-bmw-format="2D" data-bmw-available="true"
                      onclick="location.href='/quantity?scenario={scenario}&show=amb-1900-s1'">7:00 PM</button>
                    {extra}
                    <button type="button" data-bmw-show-id="amb-2215" data-bmw-title="They Call Him OG"
                      data-bmw-venue="AMB" data-bmw-branch="Gachibowli" data-bmw-city="Hyderabad"
                      data-bmw-date="2027-01-10" data-bmw-time="10:15 PM" data-bmw-screen="Screen 1"
                      data-bmw-language="Telugu" data-bmw-format="2D" data-bmw-available="true" onclick="location.href='/quantity?scenario={scenario}&show=amb-2215'">10:15 PM</button>
                    """
                self.send_bytes(render_page("LISTING", "Synthetic Listing", body))
                return

            if path == "/quantity":
                if scenario == "wrong":
                    attrs["data-bmw-screening"] = "wrong-screen"
                body = f"""
                <h2>How many seats?</h2>
                <button type="button" data-bmw-qty="1" onclick="document.querySelector('[data-bmw-qty-confirm]').dataset.qty='1'">1</button>
                <button type="button" data-bmw-qty="2" onclick="document.querySelector('[data-bmw-qty-confirm]').dataset.qty='2'">2</button>
                <button type="button" data-bmw-qty="3" onclick="document.querySelector('[data-bmw-qty-confirm]').dataset.qty='3'">3</button>
                <button type="button" data-bmw-qty-confirm data-qty="2"
                  onclick="location.href='/seats?scenario={scenario}&show={show}&qty=' + this.dataset.qty">Select Seats</button>
                """
                self.send_bytes(render_page("QUANTITY", "Select Quantity", body, attrs))
                return

            if path == "/seats":
                qty = int(qs.get("qty", ["1" if scenario == "inox" else "2"])[0])
                conflict = scenario == "conflict" or hold == "conflict"
                soldout = scenario == "soldout"
                seat_html = build_inox_seats() if scenario == "inox" else build_amb_seats(conflict=conflict, soldout=soldout)
                body = f"""
                <h2>Select Seats ({qty})</h2>
                <div id="seat-grid">{seat_html}</div>
                <form action="/hold" method="post">
                  <input type="hidden" name="show" value="{show}">
                  <input type="hidden" name="scenario" value="{scenario}">
                  <input type="hidden" name="qty" value="{qty}">
                  <input type="hidden" name="action">
                  <input type="hidden" name="seats">
                  <button type="submit" id="proceed" data-bmw-proceed-seats>Proceed</button>
                </form>
                <script>
                  document.querySelector('form').onsubmit = function() {{
                    this.elements.action.value = document.querySelector('#proceed').dataset.bmwAction;
                    const selected = document.querySelectorAll('[data-bmw-selected="true"]');
                    this.elements.seats.value = [...selected].map(s => s.dataset.bmwSeatId).join(',');
                  }};
                  document.querySelectorAll('[data-bmw-seat-id]').forEach(btn => {{
                    btn.addEventListener('click', () => {{
                      if (btn.dataset.bmwAvailable !== 'true') return;
                      const sel = btn.dataset.bmwSelected === 'true';
                      btn.dataset.bmwSelected = sel ? 'false' : 'true';
                    }});
                  }});
                </script>
                """
                self.send_bytes(render_page("SEAT_MAP", "Select Seats", body, {**attrs, "data-bmw-quantity-selected": str(qty)}))
                return

            if path == "/food":
                seats = qs.get("seats", [""])[0]
                if not re.fullmatch("[GH0-9,]*", seats):
                    self.send_error(400)
                    return
                sub = int(qs.get("sub", ["0"])[0])
                body = f"""
                <h2>Grab a Bite!</h2>
                <p>Optional snacks before checkout.</p>
                <button type="button" data-bmw-skip-food
                  onclick="location.href='/checkout?scenario={scenario}&show={show}&action={action}&seats={seats}&sub={sub}'">Skip</button>
                """
                self.send_bytes(render_page("FOOD", "Optional Food", body, attrs))
                return

            if path == "/checkout":
                seats = qs.get("seats", ["G7,G8"])[0]
                sub = int(qs.get("sub", ["76000"])[0])
                if not re.fullmatch("[GH0-9,]*", seats):
                    self.send_error(400)
                    return
                count = len([s for s in seats.split(",") if s])
                if scenario == "pricechange":
                    sub += 5000
                fees = count * (6000 if scenario == "fees" else 3000)
                total = sub + fees
                body = f"""
                <div data-bmw-checkout data-bmw-seats="{seats}" data-bmw-quantity="{count}"
                     data-bmw-subtotal-paise="{sub}" data-bmw-fees-paise="{fees}"
                     data-bmw-total-paise="{total}" data-bmw-expires-at="">
                  <h2>Contact Details</h2>
                  <p>Seats: <strong>{seats}</strong></p>
                  <p>Subtotal: ₹{sub // 100} · Fees: ₹{fees // 100} · Total: ₹{total // 100}</p>
                  <label>Email <input type="email" placeholder="you@example.com" /></label>
                  <label>Mobile <input type="tel" placeholder="9876543210" /></label>
                </div>
                """
                self.send_bytes(render_page("CHECKOUT", "Order Summary", body, attrs))
                return

            if path == "/waiting":
                self.send_bytes(render_page("WAITING_ROOM", "Queue", "<h2>You are in the waiting room</h2>", {"data-bmw-message": "Queue position 42"}))
                return

            if path == "/login":
                self.send_bytes(render_page("LOGIN", "Sign In", "<h2>Sign in required</h2>"))
                return

            if path == "/terms":
                self.send_bytes(render_page("TERMS", "Terms", "<h2>Cinema Terms & Conditions</h2><button>Accept</button>"))
                return

            if path == "/denied":
                self.send_bytes(render_page("ACCESS_DENIED", "Access Denied", "<h2>Access Denied (403)</h2>", {"data-bmw-http-status": "403"}), status=403)
                return

            if path == "/rate-limit":
                self.send_bytes(render_page("RATE_LIMITED", "Rate Limited", "<h2>Too Many Requests</h2>", {"data-bmw-retry-after": "30"}), status=429)
                return

            if path == "/unknown":
                self.send_bytes(b"<!doctype html><html><head><title>Mystery</title></head><body><p>Unrecognized markup</p></body></html>")
                return

            self.send_error(404)

    return Handler


def start_simulator_server(port: int = 0):
    state = SimulatorState()
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(state))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    origin = f"http://127.0.0.1:{server.server_port}"
    return server, thread, state, origin


if __name__ == "__main__":
    srv, th, _st, org = start_simulator_server(4177)
    print(f"Book My Wish simulator listening at {org}/listing")
    try:
        th.join()
    except KeyboardInterrupt:
        srv.shutdown()
