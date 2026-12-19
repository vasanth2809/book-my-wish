import { ACTIVE_KEY, MAX_TIMINGS, STORAGE_KEY, TIMINGS_KEY, validateStoreData } from '../shared/schema';
import type { ExtensionStoreData, RunRecord, TimingEvent } from '../shared/types';

// Keep cold wishes, run history, and timing telemetry completely out of the
// critical booking-decision write path. ACTIVE_KEY holds only the live run
// state and bounded event deduplication state (~1-2 KB).
type ActiveSnapshot = {
  activeRuns: Record<string, RunRecord>;
  seenEventIds: string[];
  lastSequenceByKey: Record<string, number>;
};

let cache: ExtensionStoreData | undefined;
let initializing: Promise<ExtensionStoreData> | undefined;
let writes = Promise.resolve();
let timingFlushTimer: ReturnType<typeof setTimeout> | null = null;
let timingDirty = false;
let pendingTimings: TimingEvent[] = [];

function cloneActiveRuns(
  activeRuns: Record<string, RunRecord>,
  onlyDeepCloneKey?: string,
): Record<string, RunRecord> {
  const copy: Record<string, RunRecord> = { ...activeRuns };
  if (onlyDeepCloneKey !== undefined && activeRuns[onlyDeepCloneKey]) {
    copy[onlyDeepCloneKey] = structuredClone(activeRuns[onlyDeepCloneKey]);
  } else if (onlyDeepCloneKey === undefined) {
    for (const [k, v] of Object.entries(activeRuns)) {
      copy[k] = structuredClone(v);
    }
  }
  return copy;
}

async function read(): Promise<ExtensionStoreData> {
  if (cache) return cache;
  initializing ??= chrome.storage.local
    .get([STORAGE_KEY, ACTIVE_KEY, TIMINGS_KEY])
    .then((result) => {
      const base = result[STORAGE_KEY] as ExtensionStoreData | undefined;
      const active = result[ACTIVE_KEY] as (Partial<ActiveSnapshot> & { timings?: TimingEvent[] }) | undefined;
      const coldTimings = result[TIMINGS_KEY] as TimingEvent[] | undefined;

      // Seamlessly migrate legacy timings stored inside ACTIVE_KEY or STORAGE_KEY.
      const mergedTimings: TimingEvent[] = [];
      if (Array.isArray(coldTimings)) {
        mergedTimings.push(...coldTimings);
      } else {
        if (Array.isArray(base?.timings)) mergedTimings.push(...base.timings);
        if (Array.isArray(active?.timings)) mergedTimings.push(...active.timings);
      }
      if (pendingTimings.length > 0) {
        mergedTimings.push(...pendingTimings);
        pendingTimings = [];
        timingDirty = true;
      }

      cache = validateStoreData({
        ...base,
        activeRuns: active?.activeRuns ?? base?.activeRuns ?? {},
        seenEventIds: active?.seenEventIds ?? base?.seenEventIds ?? [],
        lastSequenceByKey: active?.lastSequenceByKey ?? base?.lastSequenceByKey ?? {},
        timings: mergedTimings,
      });
      return cache;
    })
    .finally(() => {
      initializing = undefined;
    });
  return initializing;
}

export async function loadStore(): Promise<ExtensionStoreData> {
  await writes;
  return read();
}

export function appendTimings(events: TimingEvent[]): void {
  if (!events || events.length === 0) return;
  if (cache) {
    cache.timings.push(...events);
    if (cache.timings.length > MAX_TIMINGS) {
      cache.timings.splice(0, cache.timings.length - MAX_TIMINGS);
    }
  } else {
    pendingTimings.push(...events);
    if (pendingTimings.length > MAX_TIMINGS) {
      pendingTimings.splice(0, pendingTimings.length - MAX_TIMINGS);
    }
  }
  timingDirty = true;
  if (timingFlushTimer === null) {
    timingFlushTimer = setTimeout(() => {
      timingFlushTimer = null;
      void flushTimings();
    }, 120);
  }
}

export function flushTimings(): Promise<void> {
  if (timingFlushTimer !== null) {
    clearTimeout(timingFlushTimer);
    timingFlushTimer = null;
  }
  if (!timingDirty && pendingTimings.length === 0) {
    return writes;
  }
  const op = writes.then(async () => {
    const store = await read();
    if (!timingDirty) return;
    timingDirty = false;
    await chrome.storage.local.set({ [TIMINGS_KEY]: store.timings });
  });
  writes = op.then(() => {}, () => {});
  return op;
}

export function clearStoredTimings(): Promise<ExtensionStoreData> {
  if (timingFlushTimer !== null) {
    clearTimeout(timingFlushTimer);
    timingFlushTimer = null;
  }
  pendingTimings = [];
  timingDirty = false;
  const op = writes.then(async () => {
    const store = await read();
    store.timings = [];
    await chrome.storage.local.set({
      [TIMINGS_KEY]: [],
      [STORAGE_KEY]: { ...store, timings: [] },
    });
    return store;
  });
  writes = op.then(() => {}, () => {});
  return op;
}

export function updateStore(
  mutate: (draft: ExtensionStoreData) => void | false,
  options: boolean | { activeOnly?: boolean; cloneTabKey?: string } = false,
): Promise<ExtensionStoreData> {
  const activeOnly = typeof options === 'boolean' ? options : Boolean(options.activeOnly);
  const cloneTabKey = typeof options === 'boolean' ? undefined : options.cloneTabKey;
  const operation = writes.then(async () => {
    const previous = await read();
    const draft: ExtensionStoreData = {
      ...previous,
      settings: activeOnly ? previous.settings : { ...previous.settings },
      wishes: activeOnly ? previous.wishes : previous.wishes.slice(),
      activeRuns: cloneActiveRuns(previous.activeRuns, cloneTabKey),
      runHistory: activeOnly ? previous.runHistory : previous.runHistory.slice(),
      timings: previous.timings, // Updated separately via TIMINGS_KEY; avoid cloning per step.
      seenEventIds: (previous.seenEventIds ?? []).slice(),
      lastSequenceByKey: { ...(previous.lastSequenceByKey ?? {}) },
    };
    const prevTimingsLen = previous.timings.length;
    if (mutate(draft) === false) return previous;
    if (draft.timings.length !== prevTimingsLen) {
      if (draft.timings.length > MAX_TIMINGS) {
        draft.timings.splice(0, draft.timings.length - MAX_TIMINGS);
      }
      timingDirty = true;
    }
    if (!activeOnly && draft.runHistory.length > 50) {
      draft.runHistory.length = 50;
    }
    const items: Record<string, unknown> = {
      [ACTIVE_KEY]: {
        activeRuns: draft.activeRuns,
        seenEventIds: draft.seenEventIds ?? [],
        lastSequenceByKey: draft.lastSequenceByKey ?? {},
      } satisfies ActiveSnapshot,
    };
    if (!activeOnly) {
      // Cold writes persist wishes, settings, and runHistory without duplicating timings twice.
      items[STORAGE_KEY] = { ...draft, timings: [] };
      if (timingDirty) {
        timingDirty = false;
        items[TIMINGS_KEY] = draft.timings;
      }
    }
    await chrome.storage.local.set(items);
    cache = draft;
    return draft;
  });
  // A failed write must neither grant permission to act nor poison subsequent writes.
  writes = operation.then(() => {}, () => {});
  return operation;
}
