# Live Theatre & Seat Availability Monitoring — Research & Feasibility Report

**Author:** Gemini Helium (Research & Feasibility)  
**Date checked:** 19 December 2026 (UTC observations recorded at `2026-12-19T06:38:57Z`)  
**Handoff consumer:** GPT Astra (booking engine & Manifest V3 extension optimization)  
**Scope boundary:** Research, feasibility verification, offline detector prototype (`docs/helium/research/`), and handoff contract. Production `extension/` files were **not** modified; no live watcher was deployed; no repeated production queries were sent.

---

## Evidence Classification Legend

Every claim below is tagged so official guarantees are never conflated with observations or hypotheses:

- **`[OFFICIAL]`** — Documented in official provider docs, support articles, IETF RFCs, MDN, or Chrome developer specifications.
- **`[OBSERVED]`** — Directly measured or observed in this workspace (dated, reproducible) or recorded in `docs/booking-mvp.md` / `docs/live-booking-session-2026-12-19.md`.
- **`[LOCAL]`** — Measured strictly against offline/loopback fixtures (`simulator_server.py`, `validate_detector.py`, in-memory Playwright). Provides **no** evidence of production access or live latency.
- **`[HYPOTHESIS]`** — General industry pattern or secondary report not officially documented for BookMyShow specifically; treat as **unverified**.
- **`[UNAVAILABLE]` / `[DENIED]`** — No public authorized capability exists, or an access control denied the request.

---

## 1. Executive Conclusion

1. **No public, authorized programmatic inventory API exists for BookMyShow `[UNAVAILABLE]`.** BookMyShow (operated by Big Tree Entertainment Pvt. Ltd.) does not publish an open developer API, self-service partner sandbox, or outbound seat-availability webhook for individual users. The same is true for District (by Zomato), PVR INOX, and Cinépolis India. In Hyderabad, all four user-preferred venues — **AMB Cinemas (Gachibowli)**, **AAA Cinemas (Ameerpet)**, **Allu Cinemas (Kokapet)**, and **Prasad's Multiplex (Necklace Road)** — sell online tickets primarily through **BookMyShow**.
2. **Automated unauthenticated HTTP access to BookMyShow is actively gated `[DENIED]` / `[OBSERVED]`.** On `2026-12-19T06:38:57Z`, a single read-only `curl` request to `https://in.bookmyshow.com/robots.txt` returned **`HTTP/2 403`** from `server: cloudflare` (`cf-ray: a6c46846696ba76a-BOM`, setting `__cf_bm` with `cache-control: private, max-age=0, no-store, no-cache, must-revalidate`). A disposable headless Chrome probe previously also received **`HTTP 403`** (`docs/booking-mvp.md`). While `curl_cffi` (`impersonate="edge"`) retrieved public `buytickets` listing HTML in 173.59–203.3 ms in individual samples `[OBSERVED]`, its seat-layout GET (`75.98 ms` reused connection) returned only a `29,549`-byte JavaScript loading shell (`"Please wait, while we load the seats"`), with zero film, category, price, or seat-ID data `[OBSERVED]`.
3. **Best feasible architecture today (regular user, zero B2B contract):** A **narrow Hybrid (Option 5)** built strictly on permitted sources:
   - **Coarse pre-opening wakeup:** Official **BookMyShow / District "Notify Me"** alerts plus Book My Wish's local `chrome.alarms` **`"Time to check"`** reminders (Option 4). Never treat a reminder or movie-level alert as verified seat availability.
   - **Live in-session monitoring & delta verification:** The user's **ordinary, foreground/pinned Mac Chrome session** running the upgraded **Manifest V3 extension** watching the open cinema listing(s) and accessible seat map (Option 2), feeding a strict `AvailabilityDetector` before handing matching events to Astra's booking engine.
   - **Optional one-shot arming/start preflight:** Keep the existing `edge_bridge.py` HTTP check strictly as a *single read-only preflight at Run Start* (not a continuous background poller — continuous polling lacks documented provider permission, rate budget, and caching validators).
   - **Future swap-in slot:** Keep the `AvailabilityEvent` v1 contract source-agnostic so an **approved partner feed (Option 1)** — such as a commercial Vista OCAPI or B2B BookMyShow/District agreement — can plug in later without modifying Astra's matcher, ranker, or single-run lock.
4. **Verified data coverage right now:**
   - **Reliable (inside ordinary Chrome, once rendered):** Showtime appearance, selectable vs. disabled/sold-out text on the visible listing, duplicate-time screening disambiguation, accessible seat IDs, category, pre-fee ticket price, and exact seat-ID deltas (`current − prior`) *when* the layout fingerprint is verified unchanged.
   - **Unverified / unavailable without partner access:** Authoritative aggregate seat counts on listing pages, seat-release causes (cancelled order vs. expired hold vs. newly released block), exact latency of BookMyShow's "Notify Me" pushes, exact occupancy thresholds for `"Fast Filling"` / `"Almost Full"`, and whether an *idle* open BookMyShow listing tab self-updates without reload.

---

## 2. Source Landscape, Policies & Standards

### 2.1 Official Ticketing Platforms & Cinema Feeds

| Source / Provider | Authorized Programmatic API / Webhooks | Access & Eligibility | Pricing / Rate Limits / Sandbox | Key Evidence & Date Checked (19 Dec 2026) |
| --- | --- | --- | --- | --- |
| **BookMyShow** (`in.bookmyshow.com`, Big Tree Entertainment) | **None publicly documented** `[UNAVAILABLE]`. `api.bookmyshow.com` is not a public developer portal. Venue management uses the closed *BookMyShow Partner* app; event organizers use DIY *"List Your Show"*. | B2B contractual only (cinema chains, promoters, corporate partners). Normal consumers are **not eligible**. | No public rate limits, pricing, or developer sandbox `[UNAVAILABLE]`. On-site `"Rate limit exceeded"` popup is documented only as a temporary high-demand traffic control `[OFFICIAL]`. | Search index of [terms-and-conditions](https://in.bookmyshow.com/terms-and-conditions) (personal "Limited User" use; wholesale/commercial copying prohibited — direct fetch not attempted after `robots.txt` 403); [BookMyShow Support Centre](https://support.bookmyshow.com); [BigTree corporate site](https://bigtree.in). |
| **BookMyShow `robots.txt`** (`https://in.bookmyshow.com/robots.txt`) | Automated crawl rules unreadable via plain HTTP client `[DENIED]`. | Blocked at CDN/WAF edge for plain `curl`. | N/A | **`[OBSERVED]` `2026-12-19T06:38:57Z`**: `curl -sS -D -` returned `HTTP/2 403`, `server: cloudflare`, `cache-control: private, max-age=0, no-store, no-cache, must-revalidate`, `set-cookie: __cf_bm=...`. Treated as a feasibility denial; no bypass attempted. |
| **BookMyShow Official Support Docs** (`support.bookmyshow.com`) | User-facing rules for queues, holds, rate limits, sold-out errors, confirmations `[OFFICIAL]`. | Public help docs. | Randomized admission queue (Queue-it); 4 min proceed / 5 min captcha windows reported in high-demand queue docs `[OFFICIAL]`/`[HYPOTHESIS]`; **7–8 min** estimate for blocked seats after incomplete transaction `[OFFICIAL]`. | [Queue article](https://support.bookmyshow.com/support/solutions/articles/4000232931-why-am-i-in-the-queue-), [Blocked seats (7–8 min)](https://support.bookmyshow.com/support/solutions/articles/4000159867-transaction-didn-t-go-thru-and-seats-appeared-to-be-blocked), [Confirmation guidance](https://support.bookmyshow.com/support/solutions/articles/4000188287-my-amount-was-charged-but-i-haven-t-received-the-sms-email-confirmation-) (linked in `docs/booking-mvp.md`). |
| **District by Zomato** (`district.in`; movies via Orbgen Technologies Pvt. Ltd.) | **None publicly documented** `[UNAVAILABLE]`. Partner portals (*District for Partners*) cover B2B merchant/event onboarding only. | B2B contractual only. Normal consumers are **not eligible**. | No public API pricing, limits, or sandbox. | [District](https://www.district.in) (search-verified 19 Dec 2026). App offers movie "Notify Me" / reminder alerts at city/movie level `[OFFICIAL]`/`[HYPOTHESIS]` — not verified theatre-specific. |
| **PVR INOX / Cinépolis India** | **None publicly documented** `[UNAVAILABLE]`. | B2B corporate integration only. | Undisclosed. | Search-verified 19 Dec 2026. No open REST/webhook portal found. |
| **Hyderabad Preferred Venues** (AMB, AAA, Allu, Prasad's) | Official sites list venue info/branding; online booking routes to **BookMyShow** `[OBSERVED]`/`[OFFICIAL]`. | No public venue-direct seat-inventory API found. | N/A | Official domains: `ambcinemas.in`, `aaacinemas.in`, `allucinemas.com`, `prasadz.com` (all redirect/partner with BookMyShow for ticketing — search-verified 19 Dec 2026). |
| **Vista Digital Platform — OCAPI v1** (`developer.vista.co`) | **Official REST API** `[OFFICIAL]`: `GET /ocapi/v1/showtimes/{showtimeId}/seat-availability`, `GET /ocapi/v1/orders/{orderId}/showtimes/{showtimeId}/seat-availability`, `GET /ocapi/v1/seat-layouts/{seatLayoutId}`. **Polling-first**; no standard outbound seat-diff webhook documented in public summaries (tenant-specific events require partner docs). | **Closed B2B**: requires Vista cinema-tenant / partner credentials issued by a Vista representative. Normal consumers are **not eligible**. | Tenant/API-key rate limits (`HTTP 429 Too Many Requests`); recommends caching static `seatLayoutId` maps locally `[OFFICIAL]`. OpenAPI portal & mocks behind auth. | [Vista Developer Portal](https://developer.vista.co) (search-verified 19 Dec 2026). Strong reference model if partnering directly with a Vista-powered cinema chain later. |
| **MovieGlu API** (`api-gate2.movieglu.com`) | **Official showtime metadata API** (`GET cinemaShowTimes`, `GET filmShowTimes`, `GET closestShowing`) + deep links (`purchaseConfirmation`) `[OFFICIAL]`. **Explicitly does NOT provide seat availability or booking** `[UNAVAILABLE]`. | Commercial registration; covers India (`territory: IN`). | Free sandbox (10,000 reqs, Namibia/desert fixture data); eval key (~75 live reqs); custom tiered commercial pricing per request volume `[OFFICIAL]`. Mandatory headers: `client`, `x-api-key`, `authorization`, `territory`, `api-version`, `device-datetime`. | Search-verified `movieglu.com` docs (19 Dec 2026). Useful only to detect *new showtime schedules* (not seat counts/IDs), subject to caching restrictions and commercial cost. |
| **Reference Contrast: Ticketmaster / SeatGeek / Eventbrite** | Eventbrite offers native webhooks (`/v3/webhooks/`, `order.placed`, `event.updated`, `ticket_class` via `api_url` callback) `[OFFICIAL]`. Ticketmaster uses REST polling (Inventory Status / Commerce APIs) `[OFFICIAL]`. SeatGeek uses REST marketplace search `[OFFICIAL]`. | Not applicable to Hyderabad cinemas. | Illustrates why Book My Wish must normalize **both push (`api_url`/event) and pull (snapshot diff)** behind one `AvailabilityEvent` v1 contract. | Search-verified 19 Dec 2026. |

> **Important legal & operational note:** The search summary for `https://in.bookmyshow.com/terms-and-conditions` cites a "Limited User" personal/non-commercial clause prohibiting reverse engineering, wholesale copying, and commercial exploitation, and BookMyShow enforces Cloudflare bot/WAF gating and `"Rate limit exceeded"` throttling. Because plain HTTP access to `in.bookmyshow.com/robots.txt` returned `403`, **exact verbatim Terms clauses should be reviewed directly by the user in an ordinary browser** before any ongoing automated HTTP polling is considered. Private/undocumented internal endpoints are explicitly **excluded** from this design.

### 2.2 Official Notification Features ("Notify Me" / "Interested")

- **Scope `[OFFICIAL]`/`[HYPOTHESIS]`:** BookMyShow and District expose movie/event-level **"Notify Me" / "Interested"** controls on pre-release or `"Coming Soon"` titles to trigger app push, SMS, or email alerts once bookings go live in the user's selected city. They do **not** offer granular per-theatre-branch, per-time-window, per-contiguous-seat-block, or seat-reopening alerts.
- **Granularity mismatch:** Cinemas release schedules piecemeal `[HYPOTHESIS]` — one multiplex in Hyderabad can open hours or days before another. A city-wide movie alert can fire before AMB/AAA/Allu/Prasad's open, or after another chain opens.
- **Practical delivery lag `[HYPOTHESIS — unmeasured]`:** Secondary user reports describe staggered push fan-out lagging minutes to tens of minutes during blockbuster drops. BookMyShow publishes **no latency SLA** for `"Notify Me"`. Treat these alerts strictly as **coarse wakeup hints**, never as a seat-level availability source.

### 2.3 Browser & HTTP Standards Governing Live Watching

| Standard / API | Documented Constraint / Behavior `[OFFICIAL]` | Impact on Live Watcher Design |
| --- | --- | --- |
| **Chrome MV3 Service Worker Lifecycle** (`https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle`) | Ephemeral; terminates after **~30 s idle** (or if a single fetch stalls >30 s, or a single event exceeds **5 min**). In-memory globals are wiped on termination. Listeners must register synchronously at top level. | Never store watcher baselines, `seenEventIds`, or `activeClaim` solely in JS globals. Persist compact watcher state in `chrome.storage.local` (or `storage.session` for tab-session state). |
| **`chrome.alarms` API** (`https://developer.chrome.com/docs/extensions/reference/api/alarms`) | Since **Chrome 120**, minimum period/delay is **30 s** (`0.5` min); smaller values clamp to 30 s. Survives service worker termination. | Suitable for `"Time to check"` reminders and periodic reconciliation checks — **not** for sub-second polling. |
| **`chrome.offscreen` API** (`https://developer.chrome.com/docs/extensions/reference/api/offscreen`) | `AUDIO_PLAYBACK` auto-closes after 30 s silence; other reasons (`DOM_PARSER`, `DOM_SCRAPING`, etc.) stay open until explicitly closed or extension reloads. | Not needed for user-operated tab watching; avoid abusing offscreen docs to scrape hidden cross-origin frames (still blocked by WAF/SOP/cookies and against policy). |
| **Chromium Background Tab Timer Throttling** (`developer.chrome.com/blog`, Intensive Wake Up Throttling) | Hidden tabs throttle JS timers to **1×/sec** (standard) and **1×/min** after **5 min hidden** when timer chain depth ≥ 5 and page is silent/non-WebRTC. | Keep watched cinema tabs **visible/unthrottled** during active drops (or rely on push/DOM events rather than `setTimeout` chains). `MutationObserver` reacts to DOM changes when scripts execute, rather than polling. |
| **Chrome Memory Saver / Tab Discarding** | Inactive background tabs may be **discarded**, unloading DOM and content scripts and dropping `runtime.connect` ports. Re-focusing triggers a full reload. | Handle `chrome.tabs.onDiscarded` and `port.onDisconnect`; mark tab watcher status `UNKNOWN`/`STALE` immediately until reloaded and re-verified. |
| **MDN `MutationObserver`** (`developer.mozilla.org/en-US/docs/Web/API/MutationObserver`) | Event-driven DOM observation (microtask batched). Only fires for configured mutation types (`childList`, `characterData`, `attributes` + `attributeFilter`). | Current `extension/src/content/observer.ts` misses **4 of 6** synthetic status mutations (proven locally in §4.3). |
| **MDN `EventSource` / `WebSocket` / Same-Origin Policy** (`developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy`) | Separate deck tab cannot read `in.bookmyshow.com` DOM. SSE supports `Last-Event-ID` reconnect over HTTP; WebSocket supports bidirectional frames. | Use extension content script (with user-granted host permission) or approved partner APIs; for Astra ↔ deck handoff, SSE with increasing event IDs is already planned (`docs/booking-handoffs.md`). |
| **RFC 9110 & RFC 6585 (Authorized Polling Only)** (`ETag`, `If-None-Match`, `If-Modified-Since`, `304`, `429`, `Retry-After`) | `If-None-Match` takes precedence over `If-Modified-Since`. `304 Not Modified` avoids transferring unchanged bodies. `429 Too Many Requests` MUST NOT be shared-cached and may include `Retry-After` (delta-seconds or HTTP-date). | Mandatory contract for **Option 1/3 authorized APIs** (e.g., Vista OCAPI or future partner API). BookMyShow exposes no documented request budget or conditional caching SLA for public polling. |

---

## 3. Capability Matrix & Availability Semantics

### 3.1 What Each Candidate Source Can Actually Detect

| Source | New Published Show | Tickets Opened (`UNAVAILABLE → SELECTABLE`) | Authoritative Available Seat Count | Individual Seats Opened (ID, Row, Cat, Price, Section, Seq) | Reliable Delta (`current − prior`) | Seat Release Cause |
| --- | --- | --- | --- | --- | --- | --- |
| **BookMyShow Public Partner API** | `[UNAVAILABLE]` — no public API | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` |
| **Vista OCAPI v1** *(if B2B partner access obtained)* | `[OFFICIAL]` Yes (showtimes endpoint, stable `showtimeId`) | `[OFFICIAL]` Yes (`isSoldOut` / sales flags) | `[OFFICIAL]` Yes (`areaCategorySummaries` + seat list) | `[OFFICIAL]` Yes (`seat-availability` + `seat-layout` joined by `seatLayoutId`; no native webhook timestamp/seq documented) | `[OFFICIAL]` Yes, by diffing consecutive verified snapshots for same `showtimeId` + `seatLayoutId` | `[UNAVAILABLE]` — shows status (`Available`/`Sold`/`Broken`/`House`), not cancellation vs. expired hold |
| **MovieGlu API** *(commercial)* | `[OFFICIAL]` Yes (`cinemaShowTimes` / `filmShowTimes`, `03:00–02:59` cinema day) | `[PARTIAL]` Deep link / schedule presence only | `[UNAVAILABLE]` | `[UNAVAILABLE]` | Schedule diff only | `[UNAVAILABLE]` |
| **District / PVR INOX / Cinépolis** | `[UNAVAILABLE]` — no public API | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` |
| **BookMyShow Public Listing HTML (`edge_bridge.py`)** | `[OBSERVED]` Text markers present (cinema, title, time). **No structured parser yet** — false-positives on sold-out text! | `[UNVERIFIED]` Only if structured status/link markup is present in SSR HTML | `[UNAVAILABLE]` | `[UNAVAILABLE]` — seat-layout GET returned loading shell (`29,549 B`) | Only coarse show-text diff (not seat delta) | `[UNAVAILABLE]` |
| **Ordinary Chrome DOM — Cinema Listing Page** | `[OBSERVED]` Visible film row & show button/link (stable `data-showtime-id` or seat-layout URL ID needed; current fallback `bms-show-${idx++}` is positional!) | `[OBSERVED]` Enabled vs. `disabled`/`aria-disabled`/`"Sold Out"` text | `[UNAVAILABLE]` — listings expose qualitative labels, not counts | `[UNAVAILABLE]` | Coarse show-status diff (once `observer.ts` & `stateSignature` are fixed) | `[UNAVAILABLE]` |
| **Ordinary Chrome DOM — Accessible Seat Map** *(after show clicked & loaded)* | N/A (already inside show) | N/A | `[OBSERVED]` Computable **only** if full map is rendered & verified non-loading (beware 200-seat truncation in `content/index.ts`!) | `[OBSERVED]` Accessible label/control exposes seat ID (e.g. `H04`), row, category (`Executive`), pre-fee price (`₹295`), available/disabled; **section & aisle flags not yet parsed in `bookmyshow.ts`** | `[LOCAL]`/`[OBSERVED]` Yes via `current − prior` on identical `layoutFingerprint` & `screeningId` | `[UNAVAILABLE]` — never infer cancelled order vs. expired hold |
| **Official "Notify Me" (BMS / District)** | `[OFFICIAL]` Coarse movie/city push only | `[PARTIAL]` City-wide opening hint; not theatre-branch accurate | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` | `[UNAVAILABLE]` |
| **Venue Direct Sites** (`ambcinemas.in`, `aaacinemas.in`, `allucinemas.com`, `prasadz.com`) | `[HYPOTHESIS]` May display upcoming schedules earlier or in sync with BMS | Routes to BookMyShow for booking | `[UNAVAILABLE]` | `[UNAVAILABLE]` | Schedule presence only | `[UNAVAILABLE]` |

### 3.2 Meaning of Visible BookMyShow Listing States

| Visible Label | Operational Meaning | Seat Count / Block Proof? | Evidence Tag |
| --- | --- | --- | --- |
| **Available** | Screening accepts ticket selection; exact seat count undisclosed. | **No** — may still lack *N* contiguous seats or exceed budget. | `[OFFICIAL]` / `[OBSERVED]` |
| **Fast Filling / Filling Fast** | High demand / rapid bookings; preferred blocks may already be taken. Exact occupancy threshold is **undisclosed** (commonly hypothesized as ~60–75% or high velocity). | **No** — never infer remaining seat count or percentage. | `[OFFICIAL]` label; thresholds `[UNAVAILABLE]`/`[HYPOTHESIS]` |
| **Almost Full** | Near capacity; often scattered single seats remain. Exact threshold **undisclosed**. | **No** — quantity ≥ 2 contiguous likely scarce, must verify on seat map. | `[OFFICIAL]` label; thresholds `[UNAVAILABLE]`/`[HYPOTHESIS]` |
| **Sold Out** | No bookable seats remain *for that showtime, requested ticket count, or category*. Unconfirmed/cancelled holds may later return. | **No** — does not reveal whether a single seat or a released block will return, or when. | `[OFFICIAL]` |
| **Awaiting Sales / Coming Soon** | Title/event listed ahead of inventory release or virtual waiting-room launch; tickets cannot be selected yet. | **No** (`0` selectable). | `[OFFICIAL]` |
| **Seat-layout loading shell** (`"Please wait, while we load the seats"`) | Dynamic JS shell (`29,549 B` observed on `IGMH/90715`). **Not** an empty auditorium. | **Strictly `UNVERIFIED_LOADING`** — never emit availability or zero-count delta. | `[OBSERVED]` |

### 3.3 Exact Reopening & Comparability Rules

1. **Seat-level reopening (`SEATS_NEWLY_AVAILABLE`):**  
   Compute `newly_available = current_available_ids − prior_available_ids` **only if ALL hold**:
   - Both snapshots have `verificationState == "VERIFIED"`.
   - Both refer to the identical canonical `screeningId` (never positional `bms-show-${idx}`).
   - Both share the identical non-null `layoutFingerprint` (SHA-256 hash of sorted full-layout seat IDs, or provider `seatLayoutId` + version).
   - Both are `FRESH` (`0 <= (now − refTime) <= maxAgeMs`, using `sourceTimestampIso` when provided, else `observedAtIso`, with small clock-skew guard).
2. **Count-only delta (`COUNT_CHANGED`):** When an authorized source supplies an authoritative integer count without seat IDs, emit `COUNT_CHANGED` with `countDelta = current − prior`, set `availableSeatIds: null`, `newlyAvailableSeatIds: null`, `contiguousBlockVerified: null`, `releaseCause: "UNKNOWN"`, and `requiresSeatMapCheck: true`.
3. **Invalidation / Unknown states:** A missing prior snapshot records a baseline (`BASELINE_RECORDED`) with no false reopening delta. A loading shell (`UNVERIFIED_LOADING`), stale snapshot (`STALE`), explicit conflict (`CONFLICT`), or changed `layoutFingerprint` (`LAYOUT_CHANGED`) **must emit `SNAPSHOT_INVALIDATED` / `CONFLICT_DETECTED` and refuse set subtraction**.
4. **Never infer from visual proxies:** Color swatches, CSS fills, booking-button existence, or BookMyShow's **7–8 minute** incomplete-transaction estimate must **never** be converted into seat counts, seat blocks, release causes, or future wave predictions.
5. **Quantity & contiguous-block verification boundary:**
   - **Watch stage (listing / MovieGlu / Notify Me):** Can verify title, venue branch, date, time window, language, format, and `UNAVAILABLE → SELECTABLE` transition. Cannot verify quantity ≥ 2, aisle boundaries, orphan-gap rules, exact category price, or fees. Emit with `requiresSeatMapCheck: true` and `thresholdMet: false` when `minAvailableSeats > 1` or `requireContiguousVerified == true` (partial wakeup signal for Astra).
   - **Seat-map stage (ordinary Chrome accessible seat map or future Vista OCAPI):** Only here can `availableSeatIds`, `newlyAvailableSeatIds`, category, pre-fee price, and contiguous blocks be verified locally via `seatSelector.ts` (note: Astra still needs aisle/section parsing in `bookmyshow.ts` to guarantee no aisle splits on real BMS maps).

### 3.4 Does an Ordinary Open BookMyShow Page Self-Update?

- **Seat-layout page (`[OBSERVED]` + `[OFFICIAL]`):** The initial HTTP GET returns a loading shell; actual seats render asynchronously in the browser afterward (`docs/booking-mvp.md`). BookMyShow's support article states inventory updates in real time during sales (`"Sold Out"` error when another user finishes payment first). Whether an *already-rendered idle* seat map updates live via WebSocket, SSE, or periodic XHR polling without user clicks/navigation has **not yet been verified** via direct browser network inspection `[UNVERIFIED]`.
- **Cinema listing page (`[UNVERIFIED]`):** Whether an open `/cinemas/.../buytickets/...` tab automatically polls/pushes newly added shows or `Sold Out → Available` flips while sitting untouched has **not yet been demonstrated** (also explicitly noted in the prompt context). Do **not** assume self-update without running the read-only protocol in §6.3!
- **Observable DOM signals when a page *does* update:** Added/removed show buttons or `<a>` links (`childList`), text changes (`"Sold Out"` → `"Fast Filling"` via `characterData`), `disabled`/`aria-disabled`/`aria-pressed` flips, `aria-label` updates, `href` mutations, CSS `class` flips, or SPA route changes (`webNavigation.onHistoryStateUpdated` / `popstate`).

---

## 4. Architecture Comparison & Current Code Audit

### 4.1 Five Candidate Architectures Compared

| Criterion | 1. Approved Platform Push / Inventory Feed | 2. Chrome MV3 Extension Observing Open Tab(s) | 3. Persistent `curl_cffi` Polling (Public HTML) | 4. Official "Notify Me" + `chrome.alarms` | 5. **Recommended Hybrid** (4 + 2 + one-shot Start preflight) |
| --- | --- | --- | --- | --- | --- |
| **Eligibility / Access** | B2B only — **unavailable** for regular user | Available now in user's own Chrome session | **No documented permission**; `robots.txt` returned `403` to plain `curl`; ToS risk | Available now to all users | Available now to all users |
| **Detection Latency** | Provider push/poll cadence (typically sub-second to seconds — `[HYPOTHESIS]`, no BMS SLA) | **0.1–0.6 ms DOM-to-callback** `[LOCAL]` *once DOM updates*; gated by whether page self-updates or needs user refresh | ~174–203 ms per GET `[OBSERVED]` *if* allowed; **plus** unknown poll interval & CDN cache age | Unspecified; secondary reports say **minutes to tens of minutes** `[HYPOTHESIS]` | Minutes for cold drop wakeup (Option 4); **<1 ms local detection** on live open-tab transitions (Option 2) |
| **Breadth (4 HYD Theatres)** | All contracted cinemas via one feed | 1 tab per theatre branch (user keeps 1–4 open tabs visible/pinned) | Multiple URLs feasible technically, **blocked by policy/WAF risk** | Movie/city-level only (no branch filter) | Multi-branch via 1–4 open tabs + one-shot Start check on active branch |
| **Data Quality** | Authoritative counts/IDs (varies: Vista yes, MovieGlu no) | High once seat map loads (subject to `observer.ts` & aisle gaps) | **Low**: HTML markers only; false-positives on sold-out text; no seat map | **Very low**: hint only | High inside active Chrome session; honest `PARTIAL_LISTING_ONLY` / `UNKNOWN` elsewhere |
| **Session / Auth / Queue** | API key / OAuth / mTLS | Preserves user login, cookies, Queue-it waiting room | Stateless; **cannot** hold seat or share browser queue | Platform account / iOS/Android push | Preserves user login, cookies, Queue-it waiting room |
| **False Positives** | Low (typed schema) | Low after parser & loading-shell fixes | **High** currently (substring match hits sold-out shows) | High for branch-specific wishes | Low (strict comparability + `requiresSeatMapCheck`) |
| **Network Load & Cost** | Low (webhooks) or bounded (RFC 9110 `304`/poll budget) | Zero extra polling load (passive observation) | Continuous requests risk `429`/IP block/WAF ban | Zero local load | Zero continuous background polling; 1 optional GET on Start |
| **Background-Tab Reliability** | High (server/daemon independent of Chrome) | **Degrades** if tab hidden >5 min (timer throttling) or discarded (Memory Saver) | N/A (external daemon) | Mobile OS push independent of Mac Chrome | Good when armed tab is kept open/pinned; degrades on Mac sleep |
| **Complexity / Verdict** | **Best long-term** if B2B access ever granted | **Core live detector today** | **Reject as continuous poller**; keep only as optional 1-shot Start check | **Keep as coarse wakeup layer** | **Recommended Build Target Now** |

> **Latency honesty rule:** Never compare a 1 ms `MutationObserver` callback or 174 ms HTTP GET against end-to-end "drop-to-alert" latency. End-to-end detection time = `source_publish_delay + cache_ttl + (poll_interval/2 or push_transit) + client_render_time + observer_to_matcher_ms`. Today, `source_publish_delay`, `cache_ttl`, and BookMyShow's push lag are **unmeasured unknowns**.

### 4.2 Multi-Branch Coordination, Deduplication & Resilience

1. **Canonical identity & cross-source dedup:** Every watcher emits `dedupKey = "{platform}|{city}|{venueId}|{canonicalScreeningKey}"` (lowercased, normalized). If two sources report the same screening (e.g., an extension tab *and* a future partner feed or Start preflight), they resolve to the **same** `dedupKey`.
2. **Single active booking claim per `presetId`:** When a user ranks `AMB > AAA > Allu > Prasad's` in one preset and opens 4 cinema tabs:
   - Passive **watching** runs across all 4 tabs simultaneously.
   - Astra's service worker holds **at most one `activeClaim` per `presetId`** (persisted atomically in `chrome.storage.local` under `ACTIVE_KEY`).
   - Once the highest-priority qualifying event claims the run, lower-priority (or even later higher-priority) branch events return `SUPPRESSED_BY_ACTIVE_RUN` instead of opening parallel seat holds or entering a second queue. They may be shown passively in the side panel as `"Alternate available"`.
   - On explicit `CONFLICT_DETECTED` or user `STOP` / verified `UNSUCCESSFUL`, `activeClaim` is cleared so the next qualifying event can proceed cleanly.
   - **Never** clear `activeClaim` automatically on timeout, tab disconnect, or unknown outcome (`RECONCILING` / `STILL_CHECKING` must keep the lock until reconciled!).
3. **Failure & continuity handling:**
   - **Service worker restart (~30 s idle):** Rehydrate `perSourceSeq`, bounded `seenEventIds` ring buffer (e.g., last 500 IDs), `lastVerifiedSnapshot` fingerprints (not full DOM), and `activeClaim` from `chrome.storage.local`. Register listeners synchronously at top level.
   - **Tab discard (Memory Saver) / crash:** Listen to `chrome.tabs.onDiscarded` and `onRemoved`; emit `SNAPSHOT_INVALIDATED` (`verificationState: "UNKNOWN"`), preserve `HUMAN_CONTROL` runs as `RECONCILING`/`STILL_CHECKING` (matching `background/index.ts` line 75–78), never silently auto-reopen checkout links.
   - **Sleeping Mac / offline:** Watcher pauses completely; on wake/reconnect, mark all cached snapshots `STALE` until a fresh verified snapshot arrives (zero stale triggers!). Remind users to disable Mac sleep during live ticket drops (`caffeinate -d` is a user-controlled option; do not force).
   - **Rate limits (`429`) & access denied (`403`):** Immediately pause any authorized poller or preflight; honor RFC 6585 `Retry-After` (delta-seconds or HTTP-date); show user-visible banner; **never** retry aggressively or rotate fingerprints to defeat denials.
   - **Waiting room (`Queue-it`):** Keep original tab intact, halt refreshes/navigations, keep `activeClaim` held so a second tab cannot spawn a duplicate queue entry.

### 4.3 Code-Level Read-Only Audit of Existing `extension/` (Gaps for Astra)

Inspected without modifying any production file:

| File & Lines | Gap Found | Impact on Live Watching |
| --- | --- | --- |
| `extension/src/content/observer.ts:48, 54-68` | `class` attribute mutations are skipped; `characterData: true` is **not** set; `attributeFilter` omits `aria-label`, `href`, `data-showtime*`, `data-seat`, `title`, `hidden`. | **Proven locally (§4.3 below):** 4 of 6 realistic status mutations fire **0 callbacks**. |
| `extension/src/content/index.ts:34-37` | `stateSignature` hashes `shows.length:matchedShowId` and `seats.length:selectedSeatIds:availableCount`. | Seat swap with unchanged count (`H04` booked + `H05` released in one tick) is **silently dropped**! |
| `extension/src/content/index.ts:186-188` | `compactSnapshot` truncates `snapshot.seats.slice(0, 200)` before sending to the service worker. | Auditoriums >200 seats lose seats past index 200 — deltas must run on full seat set *before* truncation (or emit compact diff + layout fingerprint). |
| `extension/src/adapters/bookmyshow.ts:125` | `id = el.getAttribute('data-showtime-id') \|\| 'bms-show-' + idx++`. | Positional ID shifts if an earlier show is inserted — breaks `screeningId` continuity & delta computation. |
| `extension/src/adapters/bookmyshow.ts:127-143` | Captures only `available`/`soldOut`; no `statusLabel` (`Fast Filling`, `Almost Full`, `Awaiting`), no `seatLayoutUrl`, no `eventId`/`venueCode`. | Loses qualitative status transitions and cross-source dedup identity. |
| `extension/src/adapters/bookmyshow.ts:52, 149-186` | `classifyBmsPage` returns `SEAT_MAP` on `/seat-layout` even during `"Please wait, while we load the seats"`, and `readBmsSeats` returns `[]` with no `isLoading` or `layoutFingerprint` flag; no `aisleAfter`/`section` parsing. | Loading shell looks identical to zero seats; cannot distinguish layout change from reopening; contiguity risks crossing aisles. |
| `extension/src/adapters/bookmyshow.ts:18-22` | `getBodySample` reads `doc.body?.innerText` on every coalesced mutation tick. | Forces synchronous layout/reflow on busy SPA pages (hot-path latency cost). |
| `extension/edge_bridge.py:105` | Substring check `title in text and venue_matches and time_present(showtime, text)`. | Returns `ok: True` even if the matching show is **Sold Out** or **Awaiting Sales**. Also ignores `ETag`, `Last-Modified`, `Cache-Control`, and `Retry-After`. |
| `extension/src/background/runManager.ts` / `storage.ts` | `activeRuns` keyed per `tabId`, no cross-tab `activeClaim` lock per `wishId`. | Opening 4 theatre tabs can run concurrent attempts for one wish. |
| `extension/src/core/showMatcher.ts:82` | Filters out `!show.available \|\| show.soldOut`. | Good for booking readiness; watcher must separately track unavailable shows to observe `UNAVAILABLE → SELECTABLE`. |

#### Local Headless Chrome `observer.ts` Gap Verification `[LOCAL]`

Executed `frontend/.venv-demo/bin/python docs/helium/research/validate_detector.py` against local **Google Chrome `159.0.8154.110`** with an in-memory HTML listing (zero external network):

| Synthetic Mutation Applied to `#show-1` | Fired Current `observer.ts` Filter? | Fire Count | Callback Latency |
| --- | --- | --- | --- |
| `class_sold_out_removed` (`sold-out` → `available`) | **NO (`false`)** | 0 | — |
| `aria_label_updated` (`"7:00 PM Sold Out"` → `"7:00 PM Available"`) | **NO (`false`)** | 0 | — |
| `href_changed` (seat-layout URL ID swapped) | **NO (`false`)** | 0 | — |
| `character_data_text_node` (`"7:00 PM Fast Filling"`) | **NO (`false`)** | 0 | — |
| `aria_disabled_removed` | **YES (`true`)** | 1 | `0.600 ms` |
| `new_show_child_added` (new `<a>7:30 PM</a>`) | **YES (`true`)** | 1 | `0.100 ms` |

---

## 5. Handoff Contract for GPT Astra (`AvailabilityEvent` v1)

Formal machine-readable schema: **[availability_schema.json](research/availability_schema.json)** (JSON Schema Draft 2020-12, `additionalProperties: false`, `schemaVersion: 1`, `holdClaimed: const false`).  
Reference Python implementation: **[detector.py](research/detector.py)**.

### 5.1 Field Semantics Summary

- **Envelope & ordering:** `eventId` (unique idempotency key), `dedupKey` (`platform|city|venueId|screeningKey`), `sequence` (strictly increasing integer per `(sourceType, dedupKey)`), `priorEventId` (previous comparable snapshot or `null`).
- **Event taxonomy (`eventType`):** `NEW_SHOW`, `SHOW_SELECTABLE`, `COUNT_CHANGED`, `SEATS_NEWLY_AVAILABLE`, `SNAPSHOT_INVALIDATED`, `CONFLICT_DETECTED`, `SOURCE_STATUS`.
- **Source & freshness:** `sourceType` (`APPROVED_PUSH_FEED | APPROVED_POLLING_API | BROWSER_EXTENSION_DOM | PUBLIC_LISTING_HTTP_PREFLIGHT | OFFICIAL_USER_ALERT | SYNTHETIC_SIMULATOR`), `sourceTimestampIso` (`null` if absent), `observedAtIso` (UTC), `freshness` (`FRESH | STALE | UNKNOWN`), `maxAgeMs`.
- **Identity:** `platform`, `city`, `venue.{venueId, name, branch}`, `movie.{movieId, title}`, `screening.{screeningId, date, timeText, time24h, language, format, screenLabel, layoutFingerprint}`.
- **Availability:** `verificationState` (`VERIFIED | PARTIAL_LISTING_ONLY | UNVERIFIED_LOADING | LAYOUT_CHANGED | STALE | CONFLICT | ACCESS_DENIED | RATE_LIMITED | UNKNOWN`), `showStatus`, `previousShowStatus`, `previousAvailableCount`, `currentAvailableCount`, `countDelta`, `availableSeatIds` (`string[] | null`), `newlyAvailableSeatIds` (`string[] | null`), optional `seatMetadata[]`, `releaseCause` (`CANCELLED_ORDER | EXPIRED_HOLD | RELEASED_BLOCK | NEW_SHOW_OPENED | UNKNOWN`), `contiguousBlockVerified` (`boolean | null`), `priceMinPaise`, `feesIncluded` (`false` until authoritative total shown), `unknownFields[]`, `retryAfterSeconds`, `httpStatus`.
- **Preset evaluation:** `presetMatch.{presetId, matched, venuePriorityIndex, ambiguousShowCount, thresholdMet, requiresSeatMapCheck, reason}`. *(Note: in a single-event detector `ambiguousShowCount` is `1` when matched; when ingesting a full listing snapshot, Astra must compute `ambiguousShowCount` across all matching shows sharing `(venuePriorityIndex, time24h)`.)*
- **Official target & safety:** `officialRef.{listingUrl, showUrl, externalId}` and **`holdClaimed: false`** (hard schema invariant).

### 5.2 Example JSON Payloads

#### Example A — Verified seat-ID reopening on identical layout (emitted by `validate_detector.py`)

```json
{
  "schemaVersion": 1,
  "eventId": "s-2",
  "dedupKey": "simulator|hyderabad|ambh|amb-1900-s1",
  "sequence": 2,
  "priorEventId": "s-1",
  "eventType": "SEATS_NEWLY_AVAILABLE",
  "sourceType": "SYNTHETIC_SIMULATOR",
  "sourceTimestampIso": "2026-12-19T06:39:59.500Z",
  "observedAtIso": "2026-12-19T06:40:00.000Z",
  "freshness": "FRESH",
  "maxAgeMs": 10000,
  "platform": "simulator",
  "city": "Hyderabad",
  "venue": { "venueId": "AMBH", "name": "AMB Cinemas", "branch": "Gachibowli" },
  "movie": { "movieId": "ET000001", "title": "They Call Him OG" },
  "screening": {
    "screeningId": "amb-1900-s1",
    "date": "2027-01-10",
    "timeText": "7:00 PM",
    "time24h": "19:00",
    "language": "Telugu",
    "format": "2D",
    "screenLabel": "Screen 1",
    "layoutFingerprint": "9a55023dd3dd36ca"
  },
  "availability": {
    "verificationState": "VERIFIED",
    "showStatus": "SELECTABLE",
    "previousShowStatus": "SELECTABLE",
    "previousAvailableCount": 2,
    "currentAvailableCount": 4,
    "countDelta": 2,
    "availableSeatIds": ["G5", "G6", "H1", "H2"],
    "newlyAvailableSeatIds": ["G5", "G6"],
    "releaseCause": "UNKNOWN",
    "contiguousBlockVerified": true,
    "priceMinPaise": null,
    "feesIncluded": false,
    "unknownFields": ["releaseCause"],
    "retryAfterSeconds": null,
    "httpStatus": null
  },
  "presetMatch": {
    "presetId": "wish-hyderabad-demo",
    "matched": true,
    "venuePriorityIndex": 0,
    "ambiguousShowCount": 1,
    "thresholdMet": true,
    "requiresSeatMapCheck": false,
    "reason": "Matches preset identity"
  },
  "officialRef": {
    "listingUrl": "http://127.0.0.1:4177/listing",
    "showUrl": "http://127.0.0.1:4177/seats?scenario=amb",
    "externalId": "amb-1900-s1"
  },
  "holdClaimed": false
}
```

#### Example B — Authoritative count change only (seat IDs & release cause remain `UNKNOWN`)

```json
{
  "schemaVersion": 1,
  "eventId": "c-2",
  "dedupKey": "simulator|hyderabad|ambh|amb-1900-s1",
  "sequence": 2,
  "priorEventId": "c-1",
  "eventType": "COUNT_CHANGED",
  "sourceType": "SYNTHETIC_SIMULATOR",
  "sourceTimestampIso": "2026-12-19T06:39:59.500Z",
  "observedAtIso": "2026-12-19T06:40:00.000Z",
  "freshness": "FRESH",
  "maxAgeMs": 10000,
  "platform": "simulator",
  "city": "Hyderabad",
  "venue": { "venueId": "AMBH", "name": "AMB Cinemas", "branch": "Gachibowli" },
  "movie": { "movieId": "ET000001", "title": "They Call Him OG" },
  "screening": {
    "screeningId": "amb-1900-s1",
    "date": "2027-01-10",
    "timeText": "7:00 PM",
    "time24h": "19:00",
    "language": "Telugu",
    "format": "2D",
    "screenLabel": "Screen 1",
    "layoutFingerprint": null
  },
  "availability": {
    "verificationState": "VERIFIED",
    "showStatus": "SELECTABLE",
    "previousShowStatus": "SOLD_OUT",
    "previousAvailableCount": 0,
    "currentAvailableCount": 3,
    "countDelta": 3,
    "availableSeatIds": null,
    "newlyAvailableSeatIds": null,
    "releaseCause": "UNKNOWN",
    "contiguousBlockVerified": null,
    "priceMinPaise": null,
    "feesIncluded": false,
    "unknownFields": ["availableSeatIds", "newlyAvailableSeatIds", "releaseCause"],
    "retryAfterSeconds": null,
    "httpStatus": null
  },
  "presetMatch": {
    "presetId": "wish-hyderabad-demo",
    "matched": true,
    "venuePriorityIndex": 0,
    "ambiguousShowCount": 1,
    "thresholdMet": true,
    "requiresSeatMapCheck": true,
    "reason": "Matches preset identity"
  },
  "officialRef": {
    "listingUrl": "http://127.0.0.1:4177/listing",
    "showUrl": "http://127.0.0.1:4177/seats?scenario=amb",
    "externalId": "amb-1900-s1"
  },
  "holdClaimed": false
}
```

#### Example C — Partial BookMyShow DOM listing wakeup (needs seat-map check)

```json
{
  "schemaVersion": 1,
  "eventId": "dom-ambh-20261220-1900-2",
  "dedupKey": "bookmyshow|hyderabad|ambh|et00439706-90715",
  "sequence": 2,
  "priorEventId": "dom-ambh-20261220-1900-1",
  "eventType": "SHOW_SELECTABLE",
  "sourceType": "BROWSER_EXTENSION_DOM",
  "sourceTimestampIso": null,
  "observedAtIso": "2026-12-19T06:40:00.000Z",
  "freshness": "FRESH",
  "maxAgeMs": 5000,
  "platform": "bookmyshow",
  "city": "Hyderabad",
  "venue": { "venueId": "AMBH", "name": "AMB Cinemas", "branch": "Gachibowli" },
  "movie": { "movieId": "ET00439706", "title": "Example Film" },
  "screening": {
    "screeningId": "ET00439706-90715",
    "date": "2026-12-20",
    "timeText": "7:00 PM",
    "time24h": "19:00",
    "language": "Telugu",
    "format": "2D",
    "screenLabel": null,
    "layoutFingerprint": null
  },
  "availability": {
    "verificationState": "PARTIAL_LISTING_ONLY",
    "showStatus": "FAST_FILLING",
    "previousShowStatus": "SOLD_OUT",
    "previousAvailableCount": null,
    "currentAvailableCount": null,
    "countDelta": null,
    "availableSeatIds": null,
    "newlyAvailableSeatIds": null,
    "releaseCause": "UNKNOWN",
    "contiguousBlockVerified": null,
    "priceMinPaise": null,
    "feesIncluded": false,
    "unknownFields": ["availableCount", "availableSeatIds", "newlyAvailableSeatIds", "releaseCause"],
    "retryAfterSeconds": null,
    "httpStatus": null
  },
  "presetMatch": {
    "presetId": "wish-hyd-01",
    "matched": true,
    "venuePriorityIndex": 0,
    "ambiguousShowCount": 1,
    "thresholdMet": false,
    "requiresSeatMapCheck": true,
    "reason": "Listing flipped SOLD_OUT -> FAST_FILLING; open seat map to verify quantity/contiguity/price."
  },
  "officialRef": {
    "listingUrl": "https://in.bookmyshow.com/cinemas/hyderabad/amb-cinemas-gachibowli/buytickets/AMBH/20261220",
    "showUrl": null,
    "externalId": "ET00439706-90715"
  },
  "holdClaimed": false
}
```

### 5.3 Clean Component Boundaries & Astra Validation Steps

```text
[Source: BMS DOM / Future Partner Feed / Official Alert / Simulator]
        │
        ▼
[Watcher & Normalizer] ── assigns eventId, seq, observedAtIso, layoutFingerprint, verificationState
        │                  (drops unverified loading shells; never claims hold)
        ▼
[AvailabilityDetector] ── dedupKey, idempotency, monotonic seq, freshness check, delta math
        │                  (emits AvailabilityEvent v1)
        ▼
[Astra Entry Point: ingestAvailabilityEvent(evt)]
        │  1. Validate schemaVersion === 1, holdClaimed === false, origin allowlist
        │  2. Drop duplicate eventId or sequence <= lastSeen[(sourceType, dedupKey)]
        │  3. Reject STALE / UNKNOWN / UNVERIFIED_LOADING / LAYOUT_CHANGED
        │  4. Re-run deterministic compileWishMatcher + rankSeats (never trust watcher pre-match alone)
        │  5. Acquire single activeClaim for presetId atomically in chrome.storage.local
        │  6. If ambiguousShowCount > 1 -> WAITING_USER (confirm screen)
        │  7. If requiresSeatMapCheck === true -> open/focus seat map in original tab & wait for VERIFIED map
        │  8. On live BookMyShow -> LIVE_ASSIST (highlight + stop at TERMS / LOGIN / CHECKOUT)
        │  9. On CONFLICT_DETECTED / ACCESS_DENIED / RATE_LIMITED -> release or pause safely; never spam retries
        ▼
[Single Active Booking Run] ── original Chrome tab + sanitized deck handoff (HUMAN_CONTROL)
```

**Idempotency & out-of-order rules:**
- Key deduplication on `eventId` (bounded persisted set ≥ 500 IDs per preset).
- Key monotonic ordering on `(sourceType, dedupKey, sequence)`: drop `sequence <= lastSeen`.
- Compute age locally against `sourceTimestampIso ?? observedAtIso`; reject if `age > maxAgeMs` or `age < -5000 ms` (clock skew guard).
- **Important performance note:** Computing SHA-256 over 1,000 sorted seat IDs on every tick measured `1.48 ms` median in Python (§7.1). Cache `layoutFingerprint` whenever the static seat topology is unchanged so hot-path delta calculation stays well below `0.2 ms`.

---

## 6. Phased Prototype Plan & Deterministic Validation Protocol

### 6.1 Phases

1. **Phase 0 — Offline Contract & Detector Prototype (`DONE`):**  
   `docs/helium/research/availability_schema.json`, `detector.py`, `validate_detector.py` — **14/14 assertions passed** + headless Chrome `observer.ts` gap matrix reproduced.
2. **Phase 1 — Extension Live-DOM Readiness (Astra, `extension/`):**  
   Update `observer.ts` (`characterData: true`, add `aria-label`, `href`, `data-showtime*`, `data-seat`, `title`, `hidden`, stop blindly ignoring `class` on show/seat nodes — scope narrowly to show/seat containers to limit noise), fix `stateSignature` (hash full show status + available seat set or emit pre-truncation diff), add explicit `UNVERIFIED_LOADING` detection for `"Please wait, while we load the seats"`, parse stable show IDs from seat-layout `href`, and avoid synchronous `doc.body.innerText` on every mutation.
3. **Phase 2 — Typed Watcher Entry Point & Cross-Tab Single-Claim Lock (Astra):**  
   Add `ingestAvailabilityEvent(event: AvailabilityEvent)` in `extension/src/background/` reusing `showMatcher.ts`, `seatSelector.ts`, and `storage.ts`. Add synthetic producer feeding `simulator_server.py` dynamic mutations (delayed show insertion, sold-out→selectable flip, seat-release block, zero-delta seat swap, loading shell, layout swap, conflict). Enforce one `activeClaim` per `wishId` across multiple open tabs.
4. **Phase 3 — One-Time Read-Only Live Page Behavior Check (User-operated ordinary Chrome):**  
   With user consent on one chosen public BookMyShow cinema listing (e.g., `AMBH` or `IGMH` in Hyderabad), observe the page passively for 10–15 minutes without clicking/booking/refreshing: record timestamped DOM mutations and whether `Sold Out`/`Fast Filling`/new shows update automatically or require reload. Repeat only once on an already user-opened seat map (stop before terms/reservation/payment) to verify whether the accessible grid updates live and to map exact aisle/section DOM attributes.
5. **Phase 4 — Extensible Adapter Rollout:**  
   - Add **District** adapter behind `PlatformAdapter` + `AvailabilityEvent` v1 once user-selected target pages are inspected.
   - Add **Authorized Partner API Adapter** (e.g., Vista OCAPI or B2B BookMyShow/District webhook receiver) implementing RFC 9110 `ETag`/`If-None-Match` + RFC 6585 `Retry-After` if commercial credentials are obtained.

### 6.2 Deterministic Test Fixtures Implemented (`validate_detector.py`)

Run command: `frontend/.venv-demo/bin/python docs/helium/research/validate_detector.py`

| # | Fixture Case | Result | Verified Behavior |
| --- | --- | --- | --- |
| 1 | `new_show_window_match` | PASS | `7:00 PM` inside `18:00–21:30` emits `NEW_SHOW`, `matched=True`, `thresholdMet=True` |
| 2 | `new_show_outside_window` | PASS | `10:15 PM` outside `18:00–21:30` emits `NEW_SHOW`, `matched=False`, `thresholdMet=False` |
| 3 | `overnight_window` | PASS | `12:45 AM` matches `23:30–01:30`; `7:00 PM` rejected |
| 4 | `sold_out_to_selectable` | PASS | `SOLD_OUT → FAST_FILLING` (`PARTIAL_LISTING_ONLY`) emits `SHOW_SELECTABLE`, `requiresSeatMapCheck=True`, `thresholdMet=False` (qty 2 unverified) |
| 5 | `count_changed_only` | PASS | Authoritative count `0 → 3` emits `COUNT_CHANGED`, `countDelta=3`, seat IDs & `releaseCause` stay `UNKNOWN` |
| 6 | `seat_ids_reopened` | PASS | Same-layout `{"H1","H2"} → {"H1","H2","G5","G6"}` emits `SEATS_NEWLY_AVAILABLE: ["G5","G6"]`, `thresholdMet=True` |
| 7 | `zero_count_delta_seat_swap` | PASS | `H1` booked + `G7` opened (`countDelta=0`) still emits `SEATS_NEWLY_AVAILABLE: ["G7"]` |
| 8 | `loading_shell_rejected` | PASS | `UNVERIFIED_LOADING` emits `SNAPSHOT_INVALIDATED`, never clears baseline or triggers |
| 9 | `layout_change_invalidates_delta` | PASS | Changed `layoutFingerprint` refuses set subtraction, emits `LAYOUT_CHANGED`, resets baseline |
| 10 | `duplicate_dropped` | PASS | Repeated `eventId` `s-3` dropped idempotently |
| 11 | `out_of_order_dropped` | PASS | Sequence `4 <= 5` dropped |
| 12 | `stale_snapshot_flagged` | PASS | `60.2 s` old snapshot (`>10 s maxAgeMs`) flagged `STALE`, `thresholdMet=False` |
| 13 | `conflict_clears_claim` | PASS | `CONFLICT_DETECTED` clears `activeClaim` for fresh retry |
| 14 | `multi_branch_single_active_claim` | PASS | Lower-priority `AAAH` event suppressed (`SUPPRESSED_BY_ACTIVE_RUN`) while `AMBH` holds claim |

Additional fixtures Astra should add in Phase 2 (browser-in-the-loop): **Mac sleep/wake staleness**, **Memory Saver tab discard**, **service worker restart mid-watch**, **250–400 seat auditorium (>200 truncation regression)**, and **simulated `429 Retry-After: 30` backoff**.

---

## 7. Measured Latency & Real-Site Limits

### 7.1 Local Fixture Measurements `[LOCAL]` *(excludes network, TLS, WAF, server publish lag, and real DOM size)*

| Operation | Sample / Conditions | Measured | Source |
| --- | --- | --- | --- |
| 1,000-seat availability delta + layout SHA-256 (Python) | Cold first snapshot (n=1) | **0.768 ms** | `validate_detector.py` (19 Dec 2026) |
| 1,000-seat availability delta + layout SHA-256 (Python) | Warm (n=100) | p50 **1.481 ms** / p95 **1.681 ms** / p99 **1.763 ms** / max **1.775 ms** | `validate_detector.py` (19 Dec 2026) |
| `MutationObserver` callback (`aria_disabled` / `childList`) | Chrome 159.0.8154.110 headless in-memory | **0.100 – 0.600 ms** | `validate_detector.py` (19 Dec 2026) |
| 1,000-seat deterministic ranking (Node/TS) | Warm (n=100) | p50 **1.439 ms** / p95 **1.905 ms** / max **2.874 ms** | `extension/README.md` |
| Extension SW round trip | Warm loopback (n=100) | p50 **0.50 ms** / p95 **1.20 ms** | `docs/booking-mvp.md` |
| Hybrid Start-to-checkout (local simulator) | Original n=10 / Preset-import n=5 | Original: p50 **121 ms** / p95 **1,277 ms**; Import: p50 **98 ms** / p95 **201 ms** | `docs/booking-mvp.md`, `docs/astra-hybrid-optimization-prompt.md` |

### 7.2 Real-Site Observations `[OBSERVED]` *(individual samples — NOT SLA or drop-day guarantees)*

| Observation | Result | Timestamp / Source |
| --- | --- | --- |
| Plain `curl` GET `https://in.bookmyshow.com/robots.txt` | **`HTTP/2 403`** (`server: cloudflare`, `__cf_bm` cookie, `no-store`) | `2026-12-19T06:38:57Z` (this report) |
| Headless Chrome navigation to `AMBH/20261220` | **`HTTP 403`**, blocked visible by **152.2 ms** | `docs/booking-mvp.md`, `frontend/tests/extension_listing_probe.py` |
| `curl_cffi` (`impersonate="edge"`) public listing GET (`AMBH` / `IGMH`) | `HTTP 200`, **173.59 – 203.3 ms** (single samples) | `docs/booking-mvp.md` |
| `curl_cffi` reused conn. to seat-layout (`IGMH/90715`) | `HTTP 200`, **75.98 ms**, `29,549 B` loading shell only (no seats!) | `docs/booking-mvp.md` |
| Ordinary Chrome live session (`IGMH`, 3:40 PM, 1 ticket `H04`) | Listing **4.41 s**, show→loading **2.29 s**, seat map→H04 **0.83–0.85 s**, terms→next **6.41 s**, food skip→checkout **1.76 s** | `docs/booking-mvp.md` (includes manual/observation overhead) |

**Unmeasured real-world bottlenecks:** BookMyShow CDN/origin publish lag, `"Notify Me"` fan-out lag, Queue-it admission wait during blockbuster drops, idle listing self-refresh behavior, and multi-tab CPU/memory throttling under Memory Saver.

---

## 8. Prioritized Implementation Tasks for Astra & Open Questions

| Priority | Task | Owner | Depends On | Effort | Target / Exit Criterion |
| --- | --- | --- | --- | --- | --- |
| **P0** | Define TS `AvailabilityEvent` v1 types matching `availability_schema.json` + `ingestAvailabilityEvent` entry point with dedup/seq/staleness validation | Astra | This report | **0.5 day** | Rejects stale, duplicate, out-of-order, `holdClaimed: true`, `UNVERIFIED_LOADING`, `LAYOUT_CHANGED` |
| **P0** | Fix `observer.ts` filters (`characterData`, `aria-label`, `href`, `data-showtime*`, `data-seat`, scoped class watching) & replace positional `bms-show-${idx}` IDs + `doc.body.innerText` hot-path reflow | Astra | Phase 0 gap matrix | **0.5–1 day** | All 6/6 synthetic mutations in `validate_detector.py` fire; stable IDs on row insertion |
| **P0** | Fix `stateSignature` zero-delta seat-swap blind spot + compute deltas before 200-seat truncation + add explicit `UNVERIFIED_LOADING` & `layoutFingerprint` | Astra | P0 types | **0.5 day** | Passes seat-swap (`countDelta=0`) and 350-seat auditorium tests |
| **P1** | Add cross-tab single `activeClaim` per `wishId` in `storage.ts` + handle `tabs.onDiscarded` & SW wake rehydration | Astra | P0 entry point | **0.5–1 day** | 4 simulated branch tabs produce at most 1 active booking run & 1 handoff |
| **P1** | Parse BookMyShow qualitative status labels (`Fast Filling`, `Almost Full`, `Awaiting`, `Sold Out`), `seatLayoutUrl`, and seat `section`/`aisleAfter` flags (once live DOM inspected) | Astra | Phase 3 live check | **0.5 day** | No aisle-crossing suggestions; `edge_bridge.py` stops reporting `ok: True` on sold-out text |
| **P1** | Read-only 10–15 min passive open-tab check on one Hyderabad cinema listing + user-approved seat map | User + researcher | User consent & target URL | **30 min** | Confirms whether BMS listing & seat map self-update while idle |
| **P2** | Upgrade `edge_bridge.py` (optional Start preflight only) to emit structured `PUBLIC_LISTING_HTTP_PREFLIGHT` events and parse `ETag`/`Last-Modified`/`Retry-After` | Astra | Legal/ToS check if used beyond 1-shot Start | **0.5 day** | Never claims seat availability or passes on sold-out text; stops on `403`/`429` |
| **P2** | Add `District` adapter + Venue schedule watcher plug-in (for showtime discovery only, routing back to official checkout) | Astra | Target District page samples | **1–2 days** | Shares `AvailabilityEvent` v1 & single-claim lock |
| **P3** | Approved Partner API adapter (Vista OCAPI / B2B BookMyShow / District webhook receiver) | Future | Commercial B2B partnership | **2–4 days** | Authorized polling/push with `304`, `429 Retry-After`, and sandbox parity |

### Unresolved Questions Requiring Provider Access or User Approval

1. **Commercial B2B access:** Is Book My Wish strictly a personal-use Chrome assistant, or will it pursue a registered B2B partnership with Big Tree Entertainment (BookMyShow), Orbgen/Zomato (District), or Vista-powered cinema chains (which would unlock official `seat-availability` APIs or webhooks)?
2. **Terms of Service sign-off:** Will the user review the verbatim BookMyShow Terms & Conditions (`https://in.bookmyshow.com/terms-and-conditions`) in ordinary Chrome before keeping even the one-shot `edge_bridge.py` HTTP preflight enabled?
3. **Phase 3 live observation target:** Which exact Hyderabad cinema listing URL and date (and optionally an already-opened seat-map session) may be passively observed for 10–15 minutes to determine if ordinary BMS listing/seat-map pages self-update without reload?
4. **MovieGlu commercial budget:** Is paying for MovieGlu (`territory: IN`) worthwhile solely for earlier *showtime-schedule* detection (remember: **zero** seat availability), given AMB/AAA/Allu/Prasad's still require BMS for seats?
5. **Refresh policy during idle watching:** If Phase 3 proves an open BookMyShow listing tab stays completely static, what user-approved manual/periodic refresh cadence (if any) is acceptable without triggering Queue-it loss or rate limits? *(Never refresh inside a waiting room!)*
