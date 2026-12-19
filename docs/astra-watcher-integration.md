# Astra — Watcher Integration Contract (`AvailabilityEvent`)

This note defines the typed ingestion boundary between Gemini Helium's proposed availability watcher and the Book My Wish hybrid booking engine (`extension/`). Live watcher research and implementation remain outside this engine; the engine accepts validated events through a single source-agnostic message path and tests it with deterministic synthetic producers.

## Entry Point

Send a Chrome extension runtime message (`chrome.runtime.sendMessage`) to the MV3 service worker:

```ts
interface AvailabilityMessage {
  type: 'AVAILABILITY_EVENT';
  tabId: number;   // original prepared browser tab ID
  runId: string;   // active ARMED run ID
  wishId: string;  // preset ID bound to that run
  event: AvailabilityEvent | HeliumAvailabilityEventV1;
}
```

The entry point (`ingestAvailabilityEvent` in `extension/src/background/index.ts`) normalizes the payload via `normalizeIncomingEvent` (`extension/src/core/availability.ts`), so callers can send either:

1. **Compact internal `AvailabilityEvent`** (`extension/src/shared/types.ts`), or
2. **Full `HeliumAvailabilityEventV1` envelope** matching `docs/helium/research/availability_schema.json` (`schemaVersion: 1`, `dedupKey`, `sequence`, `sourceType`, `observedAtIso`, `freshness`, `maxAgeMs`, `venue`, `movie`, `screening`, `availability`, `presetMatch`, `officialRef`, `holdClaimed: false`).

## Required Fields & Unknown Semantics

- **Identity & provenance:** `eventId` (unique idempotency ID), `source` / `sourceType`, `observedAtMs` / `observedAtIso`, `expiresAtMs` / `maxAgeMs`, `freshness`, optional `dedupKey` + strictly increasing `sequence`.
- **Screening identity:** `showId` / `screening.screeningId`, `title`, `venue`, `branch` (`null` if unknown), optional `venueId`, `city`, `date` (`YYYY-MM-DD`), `timeText`, `language`, `format`.
- **Inventory & explicit unknowns:**
  - Unavailable fields must remain `null` — never synthesize seat IDs, counts, deltas, or hold deadlines.
  - `PARTIAL_LISTING_ONLY` / `selectable` **never** asserts individual seat availability. Even if an upstream payload accidentally includes seat IDs on a partial event, `normalizeIncomingEvent` clears `seatIds`, `availableCount`, and `newlyAvailable` to `null`.
  - When `wish.minNewSeats > 0`, `selectable` / partial events are rejected until a verified event meets both `quantity` and `minNewSeats`.
  - `holdClaimed` must be `false` (or omitted on compact events); an availability signal never claims a hold.

## Validation, Deduplication & Single-Claim Locking

Every incoming event passes these checks before touching the prepared browser tab:

1. **Sender & run binding:** Must originate from the extension context (or the bound `tabId`) and match the active run's `runId`, `wishId`, and `phase === 'ARMED'`.
2. **Source policy:** `SYNTHETIC_SIMULATOR` / `source: 'synthetic'` is rejected on non-simulator (`bookmyshow`) presets. `BROWSER_EXTENSION_DOM` and `PUBLIC_LISTING_HTTP_PREFLIGHT` cannot assert `verified` seat inventory without in-browser seat-map validation.
3. **Freshness & status:** Rejects `STALE`, expired (`expiresAtMs <= now` or `now - observedAtMs > 5000 ms`), future (`observedAtMs > now`), `SOLD_OUT`, `UNAVAILABLE`, `AWAITING_SALES`, `COMING_SOON`, `CONFLICT`, `ACCESS_DENIED`, `RATE_LIMITED`, `LAYOUT_CHANGED`, and `UNVERIFIED_LOADING`.
4. **Inventory consistency:** Rejects duplicate `seatIds`, negative deltas, `availableCount < newlyAvailable`, `availableCount < seatIds.length`, or `known < wish.quantity`.
5. **Durable deduplication & ordering:** `seenEventIds` (bounded ring of 500) and `lastSequenceByKey` (`sourceType::dedupKey -> seq`, bounded to 250 keys) are persisted in `chrome.storage.local` under `ACTIVE_KEY` (`bmw_extension_store_v1_active`) so duplicate IDs and out-of-order replays (`sequence <= lastSeen`) are rejected across service-worker restarts.
6. **Atomic single-claim lock:** `updateStore` claims `run.pendingActionKey = 'event:<eventId>'` before forwarding to the content script. Concurrent duplicate bursts result in at most one accepted event and zero redundant preflight HTTP requests to `edge_bridge.py`.

## Separate Arming From Execution

1. Open the official listing in the target Chrome tab.
2. Invoke `PANEL_RUN_CONTROL` with `command: 'ARM'` (or click **Arm** in the side panel, or set `waitForEvent: true` on the wish).
   - Compiles `CompiledWishMatcher` and `CompiledSeatPreferences` once.
   - Runs the single permitted public-listing preflight via `edge_bridge.py` if configured.
   - Moves the run to `ARMED` with `armedAtMs` persisted.
3. When the watcher emits `AVAILABILITY_EVENT`, Astra uses the prepared tab and compiled state directly without running another serial preflight.
4. The content script validates the event against the live DOM (`sameScreening`, exact screening distinction, ambiguity check), then proceeds to seat-map ranking/revalidation and stops at human-control boundaries (`TERMS`, `LOGIN`, `WAITING_ROOM`, `ACCESS_DENIED`, `RATE_LIMITED`, `CHECKOUT`).

## Deterministic Synthetic Producers

- **TypeScript (unit & Node tests):** `extension/src/core/syntheticEvents.ts` — `createSyntheticAvailabilityEvent(...)` and `createSyntheticHeliumEventV1(...)`.
- **Python (browser integration & benchmarks):** `extension/tests/synthetic_producer.py` — `make_compact_event(...)` and `make_helium_v1_event(...)`.
