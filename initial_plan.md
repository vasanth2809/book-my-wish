This blueprint defines a **100% deterministic, zero-LLM, ₹0-cost** ticket booking and human-takeover system hosted on your local machine (preserving a clean Indian residential IP) and accessible seamlessly from **iOS, Android, and any laptop**.

## 1. High-Level Architecture Diagram

The system separates **fast low-overhead radar (`L2`)**, **deterministic browser execution (`L3–L4`)**, **live browser streaming (`L5–L6`)**, and a **mobile-first Control Deck (`L7`)**. Click any node or switch between the **Normal Drop**, **Queue/Traffic Spike**, and **Payment Takeover** flows in the interactive diagram below to inspect contracts and failure boundaries.

---

## 2. Technical Design Document (TDD)

### 2.1 System Goals, Non-Goals & Core Invariants

* **Goals:** Reliably detect flash movie showtimes on BookMyShow (BMS) and IPL/event drops on District by Zomato; survive high-traffic failures (`429`, `5xx`, stale caches, virtual queues); lock preferred seats using tiered fallback rules; stream the exact live browser session to Android, iOS, or any laptop for manual payment at **₹0 infrastructure cost**.
* **Non-Goals:** No automated UPI/card payment or OTP entry; no bypassing signed server-side virtual queue tokens (District hardened its QueueFair pass validation and replay protection in early 2026); no cloud VPS hosting (datacenter IPs trigger instant WAF blocks, forcing paid proxies).
* **Non-Negotiable Invariants:**
1. **Single Lock Ownership:** At most one active booking attempt per event job; the moment `HUMAN_TAKEOVER` is entered, all automated clicks, refreshes, and navigations are **hard-locked off** until manual resume.
2. **Zero Blind Payment Retries:** Never refresh or click Back once payment is initiated; always check platform Purchase History before re-attempting after a timeout to prevent double debits.
3. **Residential IP Continuity:** Watcher (`L2`) and Browser (`L3`) share the host's residential egress IP, and the human pays inside the exact same container session—eliminating cookie/IP mismatch invalidation.



### 2.2 Stack & Component Contracts (100% ₹0, Zero LLM)

| Layer | Component | Stack / Primitive | Input Contract | Output Contract |
| --- | --- | --- | --- | --- |
| **L1** | Preset & State Store | Python 3.11+, Pydantic v2, SQLite (WAL mode) | User preset form / JSON | Validated `BookingJobConfig`, persisted `RunState` |
| **L2** | Availability Watcher | `asyncio`, `curl_cffi` (v0.14+, Python 3.10+) | `WatchTarget` (event/movie ID, city, venue list, poll bounds) | `InventoryLiveEvent(url, platform, detected_at, wave_type)` |
| **L3** | Stealth Browser Runtime | Docker + **Patchright** (Chromium) or **Camoufox** (Firefox fallback), `--shm-size=2g`, persistent `user_data_dir` | Target URL + route blocklist (`image`, `media`, `font`, trackers) | Pre-authenticated `Page` handle + intercepted XHR JSON bus |
| **L4** | Deterministic FSM & Adapters | Pure Python `asyncio` FSM + `SiteAdapter` ABC (`BMSAdapter`, `DistrictAdapter`) | `BookingJobConfig` + `InventoryLiveEvent` + `Page` | `CheckoutReadyEvent(seats, amount, lock_expires_at)` or `HumanRescueEvent(reason, screenshot)` |
| **L5** | Remote Viewport | **KasmVNC** (`arm64` / `amd64` native Docker image) | Virtual display (`DISPLAY=:1`) | Authenticated HTML5 / WebRTC viewport on `localhost:6901` |
| **L6** | Private Network Bridge | **Tailscale Personal** (primary) + Cloudflare Quick Tunnel (guest backup) | Local ports (`8000` PWA + `6901` KasmVNC) | Private encrypted HTTPS/HTTP endpoint across iOS, Android, laptops |
| **L7** | Control Deck & Alerts | FastAPI + SSE + React/Vite/Tailwind PWA + `ntfy.sh` / Telegram Bot | FSM events + telemetry stream | Urgent mobile push with 1-tap War Room link + live UI state |

### 2.3 Deterministic Finite State Machine (FSM)

Every booking job executes inside a bounded `asyncio` state loop with strict per-state watchdogs (e.g., max 8 seconds for an intermediate spinner before recovery):

* `IDLE` → `PRE_WARM` (T-45 min: verify logged-in cookies, refresh profile quietly, check Tailscale + `ntfy.sh` health)
* `PRE_WARM` → `WATCHING` (run `curl_cffi` radar with jitter + wave timers)
* `WATCHING` → `WAITING_ROOM` (if Queue-it or QueueFair detected: **freeze reloads**, monitor DOM/URL/cookie passively, alert user with queue depth)
* `WATCHING` / `WAITING_ROOM` → `SELECTING` (intercept seat-layout JSON or parse DOM grid; run deterministic Tier 1 → Tier 2 → Tier 3 seat solver)
* `SELECTING` → `LOCKING` (submit seat hold; handle `SEAT_CONFLICT` by excluding failed seat IDs in memory and re-running solver **without reloading the page**)
* `LOCKING` → `HUMAN_TAKEOVER` (start local countdown synced to 7–8 min lock TTL, disable all bot input, fire `Priority: 5` push alert)
* `HUMAN_TAKEOVER` → `POST_VERIFY` (after user taps "Paid" or timer ends, read Purchase History status without reloading active payment gateway)
* Any state hitting `CAPTCHA` / `OTP_EXPIRED` / `UNKNOWN_MODAL` → `HUMAN_RESCUE` (pause automation immediately, capture screenshot, push urgent alert so you intervene in 5 seconds via KasmVNC and click Resume).

### 2.4 Researched Indian Ticketing Failure Taxonomy & Exact Mitigations

Based on documented real-world failures across BookMyShow (Coldplay/concert crashes, FDFS movie drops, Hyderabad cinema drops), District by Zomato (IPL drops), and Indian ticketing/payment gateways:

| Failure Category | Real-World Behavior on BMS / District / Indian Sites | Deterministic Engineering Mitigation in Our Tool |
| --- | --- | --- |
| **1. Server Crashes & Edge Timeouts** | Website and app collapse at T=0 under thundering herd traffic; Cloudflare returns `520`/`521`/`522`/`524` origin timeouts. | Never fail linearly on `5xx`. Use `domcontentloaded` + XHR response listeners (never `networkidle`). Block images/fonts/ads via `page.route()`. Retry `5xx` with 300–700 ms jittered backoff while reusing TCP/TLS pools. |
| **2. WAF & Rate-Limit Blocks (`429` / `1020`)** | Cloudflare and Akamai issue `429 Too Many Requests` or `1020` access denied when polling exceeds per-IP thresholds. | Enforce jittered polling floors (never sub-second bursts), honor `Retry-After` headers (default 5–10s cooldown on Akamai/Cloudflare `429`), and validate JSON body schema on `200 OK` so silent HTML challenge pages aren't misread as "sold out." |
| **3. Virtual Queue Resets & Depths** | BMS queues reach 200k–800k+ users; District uses QueueFair with signed pass cookies. Refreshing or opening multiple tabs on one account can kick you to the back of the queue. | Strict `WAITING_ROOM` state: the instant a queue URL/DOM signature appears, **disable all page reloads and navigations**, enforce single-tab lock per account, and wait passively for the native redirect. |
| **4. Login / OTP Gateway Collapse** | Simultaneous drop-time logins cause OTP delays and 10+ minute login errors. | Mandatory **T-45 min Pre-Warm phase** via KasmVNC with persistent `user_data_dir` cookies and a gentle 10-min profile keep-alive. Trigger `HUMAN_RESCUE` immediately if a mid-drop re-login prompt appears. |
| **5. Stale Seat Map & Lock Race Conditions** | Read-cache shows seats green, but Redis `SETNX` grants the lock to another user milliseconds earlier, returning *"Seats no longer available"*. | Maintain a local `blacklisted_seat_ids` set for the current attempt. On conflict modal, dismiss modal, exclude failed seats, and immediately click the next highest-scored block from the **already-loaded seat map** (zero page reload). |
| **6. Orphan-Seat & Cap Rejections** | Theatres reject seat picks leaving an isolated 1-seat gap; IPL sales enforce strict 2–6 ticket per-booking caps and require attendee photo-ID names before payment. | Build an **orphan-seat penalty filter** directly into the deterministic contiguous-seat scorer (avoid leaving 1-seat gaps on either edge). Store attendee names/IDs and per-event quantity caps in `BookingJobConfig` so the District adapter auto-fills attendee fields in less than 100 ms. |
| **7. Wrong Show / Language / Format Clicks** | Panicked UI reloads or dynamic DOM re-ordering can select the wrong language, 2D vs IMAX, or city. | **Hard Assertion Gate** right before locking: assert exact `city`, `venue_name`, `language`, `format`, `show_date`, `show_time`, and `ticket_count` against `BookingJobConfig`. Abort and re-navigate on any mismatch. |
| **8. Flash "Sold Out" Illusion & Staggered Waves** | (a) BMS holds failed/abandoned checkouts locked for **7–8 minutes** before auto-releasing them; (b) Hyderabad theatres (e.g., ALLU Cinemas, multiplexes) hold prime middle/top rows for VIP/corporate quotas and unblock them row-by-row every 2–5 minutes starting **40–90 minutes before showtime**; (c) IPL tickets drop in phased waves or partner pre-sales. | Don't give up when T=0 shows sold out! Automatically shift the watcher into **Re-Release Wave Sniper Mode**: intensify polling around **T+7 to T+10 minutes** (expired-lock wave) and optionally schedule a **T-90 to T-25 min pre-show sniper** for blocked middle-row drops (stopping before BMS's ~15–20 min cutoff). |
| **9. Payment Gateway, UPI Timeout & Offer Quota Traps** | UPI collect requests time out under heavy load; bank card BOGO offers silently hit daily quotas and fail checkout; slow payment callbacks can race past the 7–10 min lock TTL, deducting money without confirming seats (refund takes 2–7 working days). | Hand off immediately after seat lock with a visible **T-minus countdown** (warn aggressively at less than 2 minutes left). Keep **pre-saved backup payment option** (UPI + backup card, skip flaky BOGO promos during mega drops). Never auto-retry checkout; surface a direct "Check Purchase History" shortcut before allowing a second attempt. |
| **10. Host / Container Crashes Under Load** | Chromium crashes on heavy SVG/Canvas stadium maps inside Docker's default 64 MB `/dev/shm`; laptop sleeps mid-watch. | Mount `--shm-size=2g`, use native ARM64/AMD64 KasmVNC images, run host caffeinate/prevent-sleep during active watch windows, and persist `RunState` in SQLite WAL so a crash recovers without losing config. |

### 2.5 Deterministic Seat-Scoring Algorithm (No LLM)

For movie grids (BMS), normalize every available seat into `(row_index, col_index, price_band)` and evaluate every contiguous block of length `N` matching your preset:

* **Hard filters:** Exclude `blacklisted_seat_ids`, exclude blocks exceeding `max_price`, reject blocks creating a 1-seat orphan gap (unless `allow_orphan_fallback=true` in Tier 3).
* **Deterministic Score Formula:**

$$\text{Score}(B) = w_{\text{tier}} \cdot \text{TierBonus}(B) - w_{\text{row}} \cdot |r - r_{\text{ideal}}| - w_{\text{col}} \cdot |\bar{c} - c_{\text{center}}|$$



Pick the highest-scoring block $B^*$; on lock conflict, add $B^*$ to `blacklisted_seat_ids` and pop the next highest-scoring block instantly.
* For stadium events (District IPL), replace grid scoring with a **strict priority-ordered list of `(stand_name / price_band, max_price)`** plus automated quantity selection and attendee-detail auto-fill.

---

## 3. Step-by-Step Build Plan (Atomic Milestones)

Build from the **outside shell inward** so you validate mobile takeover first and can test every layer independently before touching live drops.

### Phase 0: Repository & Local Dev Environment (Day 1)

1. Initialize mono-repo layout:
* `/backend` (FastAPI, `asyncio` orchestrator, `curl_cffi` watcher, Patchright runner, FSM, adapters, SQLite WAL)
* `/frontend` (React + TypeScript + Vite + Tailwind PWA)
* `/docker` (`Dockerfile` for Patchright + KasmVNC, `docker-compose.yml`, persistent `./volumes/browser_profile`)
* `/fixtures` (saved real HTML/JSON snapshots from BMS and District for deterministic offline testing)


2. Verify native CPU architecture (`arm64` vs `amd64`) so Docker pulls native KasmVNC and Chromium/Patchright binaries with zero emulation lag.
3. **DoD:** `docker compose up` starts cleanly with `--shm-size=2g` and zero OOM warnings.

### Phase 1: Remote Handoff Shell (`L5` + `L6` + `L7` Alerts) (Days 2–3)

1. Configure the **KasmVNC** container with a mounted `/profile` volume (`user_data_dir`) and authentication password.
2. Install **Tailscale** on your laptop, Android phone, and iOS device; verify you can reach the container over **4G/5G cellular data** with Wi-Fi turned off.
3. Build `notifier.py` supporting **ntfy.sh** (`Priority: 5`, clickable Action URL, screenshot attachment) and **Telegram Bot** fallback.
4. **DoD:** Run `python test_handoff.py` → phone rings loud over mobile data → 1 tap opens KasmVNC in iOS Safari / Android Chrome → you log into BMS/District once, restart Docker, and confirm the login session survives intact.

### Phase 2: Preset Engine, SQLite Store & Deterministic FSM (`L1` + `L4` Core) (Days 4–6)

1. Define Pydantic v2 schemas: `BMSMoviePreset`, `DistrictEventPreset`, `TierRule`, `AttendeeInfo`, `RunEvent`.
2. Set up SQLite in **WAL mode** (`jobs`, `job_events`, `selector_overrides`, `telemetry_ticks`).
3. Implement the pure-Python `asyncio` **FSM engine** with watchdog timeouts, hard-lock on `HUMAN_TAKEOVER`, and the **contiguous seat-scoring algorithm** (including orphan-seat avoidance and in-memory conflict blacklisting).
4. **DoD:** Unit test suite passes 100% against mock seat maps—simulating Tier 1 conflict → instant Tier 2 pick, orphan-seat rejection, `503` recovery, and hard-stop on `HUMAN_TAKEOVER`.

### Phase 3: Stealth Browser Runtime & Offline Site Adapters (`L3` + `L4` Adapters) (Days 7–10)

1. Wrap **Patchright** (`launch_persistent_context`) with `page.route()` blocking images, media, fonts, and ad/analytics domains while allow-listing payment gateways, Cloudflare/Akamai scripts, and Queue-it/QueueFair domains.
2. Capture real DOM + XHR JSON fixtures from BMS (showtimes + seat layout + lock modal) and District (event page + stand selector + attendee form + QueueFair waiting page) via Chrome DevTools.
3. Implement `BMSAdapter` and `DistrictAdapter` using a **multi-strategy locator chain** (XHR JSON hook first → ARIA/data-testid locators → structural CSS fallback) and the **Hard Assertion Gate** (city/venue/language/date/time verification).
4. **DoD:** Replay saved fixtures through a local mock server with injected chaos (`503`, slow spinners, *"seats taken"* modal, fake QueueFair page) and verify zero crashes and sub-2-second seat selection.

### Phase 4: High-Speed Availability Watcher & Wave Snipers (`L2`) (Days 11–13)

1. Build the async `curl_cffi` watcher (`AsyncSession(impersonate="chrome")`) with persistent connections, jittered intervals, `Retry-After` handling on `429`, and strict JSON schema validation.
2. Add the two specialized Indian drop modes:
* **Expired-Lock Wave Sniper:** Automatically shifts into heightened polling 6.5–10 minutes after an initial sell-out to grab released BMS holds.
* **Pre-Show VIP Unblock Sniper:** Polls Hyderabad theatre showtimes starting T-90 minutes before showtime to catch staggered middle-row releases.


3. Wire `InventoryLiveEvent` from `L2` directly to `L4` via an in-process `asyncio.Queue` so the browser jumps straight to the deep link.
4. **DoD:** Run a live passive dry-run on an upcoming movie release (stop right before clicking Proceed to Pay) and measure end-to-end latency from showtime detection to seat selection.

### Phase 5: Frontend Control Deck & End-to-End Dry Run (Days 14–17)

1. Build the React + Vite + Tailwind PWA served by FastAPI over Tailscale (giving you one unified bookmark on iOS, Android, and laptops).
2. Connect real-time SSE telemetry, visual seat-zone picker, and the embedded KasmVNC War Room view.
3. Run 3 full end-to-end dry runs (normal movie showtime, mock high-traffic chaos drop, mobile 5G takeover test).
4. **DoD:** From a locked phone screen on 5G, tap the alert, land in the War Room with live countdown + one-tap UPI copy, and complete a real low-cost movie booking smoothly with more than 4 minutes left on the lock timer.

---

## 4. Cool Frontend Suggestions (Mobile-First PWA Control Deck)

Since FastAPI already runs locally and is exposed privately over Tailscale, serving a lightweight **React + TypeScript + Vite PWA** (installable to iOS/Android Home Screen via "Add to Home Screen") turns your CLI script into a serious personal command center:

1. **The "War Room" Takeover Screen (Killer Feature for Mobile Payments)**
* Instead of opening a bare VNC window on your phone, tapping the push alert opens `/war-room/:jobId`.
* **Top Sticky Action Strip (64 px):** Shows the live **7:00 red/amber countdown timer**, exact **locked seats & total ₹**, a **1-tap "Copy UPI ID"** button (so you just paste inside the browser stream), a **"Pause / Resume Bot"** kill-switch, and a **"Verify in Purchase History"** link.
* **Main Viewport:** Embeds the live **KasmVNC** stream right underneath with touch-pan and mobile keyboard toggle ready—no app switching until UPI approval.


2. **Visual Seat-Zone Painter (Zero JSON Editing)**
* For **BMS Movies**, render a clean 10×12 normalized cinema grid (`Screen` at top) where you tap-and-drag to paint **Tier 1 (Gold)**, **Tier 2 (Blue)**, and **Avoid (Red)** zones, plus toggles for *"No orphan 1-seat gaps"* and *"Enable T+7 min re-release sniper"*.
* For **District IPL**, provide a simple **drag-and-drop Stand / Price-Band priority stack** with pre-filled attendee name/ID cards so IPL drop setup takes 20 seconds.


3. **Pre-Flight Readiness Lights (Before Every Big Drop)**
* A live green/amber/red status header checked automatically 45 minutes before drop time:
* `Host Awake` (sleep inhibitor active)
* `Tailscale Reachable` (external ping ok)
* `BMS / District Session Fresh` (cookies validated less than 30 min ago)
* `KasmVNC Live` (frame heartbeat ok)
* `Alert Ping Tested` (one-click "Ring My Phone" test button)




4. **Live SSE Telemetry Strip & Failure Filmstrip**
* Real-time state-machine progress pills (`PRE_WARM` → `WATCHING` → `WAITING_ROOM` → `LOCKING` → `TAKEOVER`), a compact sparkline of **poll latency (`ms`)** and HTTP status codes (`200` / `429` / `5xx`), plus a clickable **Auto-Screenshot Filmstrip** showing the exact browser frame whenever a `HUMAN_RESCUE` or `SEAT_CONFLICT` fires.


5. **Chaos Replay Switch (Safe Offline Testing)**
* A toggleable **"Chaos Sandbox"** drawer in the UI that lets you pick a saved BMS/District fixture and check failure boxes (*Inject 503 burst*, *Simulate QueueFair 15s wait*, *Force Tier-1 seats taken*) to watch your state machine recover live before risking a real drop.