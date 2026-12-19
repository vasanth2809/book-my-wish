import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { advanceRun, applyPageStateToRun, createRunRecord } from '../src/background/runManager';
import {
  checkAndRecordEventDedup,
  eventError,
  normalizeIncomingEvent,
  sameScreening,
} from '../src/core/availability';
import { compileSeatPreferences, rankSeats } from '../src/core/seatSelector';
import { compileWishMatcher, matchShows, validateOriginForWish } from '../src/core/showMatcher';
import {
  createSyntheticAvailabilityEvent,
  createSyntheticHeliumEventV1,
} from '../src/core/syntheticEvents';
import {
  createEmptyStore,
  exportTimingsCsv,
  exportTimingsJson,
  MAX_SEEN_EVENT_IDS,
  sanitizeWish,
  validateStoreData,
} from '../src/shared/schema';
import type { NormalizedSeat, PageStateSnapshot, ShowCandidate } from '../src/shared/types';
import { createWishDraft } from '../src/shared/wishDraft';

function createTestWishes() {
  return [
    {
      ...createWishDraft('simulator', 'http://127.0.0.1:4177/listing'),
      id: 'wish-sim-amb',
      movieTitle: 'They Call Him OG',
      venue: 'AMB',
      city: 'Hyderabad',
      branch: 'Gachibowli',
      date: '2027-01-10',
      showtime: '7:00 PM',
      language: 'Telugu',
      format: '2D',
      quantity: 2,
      budgetPaise: 85000,
    },
    { ...createWishDraft('bookmyshow'), id: 'wish-bms-inox', venue: 'INOX' },
  ];
}

function makeRowSeats(
  row: string,
  category: string,
  count: number,
  pricePaise: number,
  opts: { unavailable?: number[]; aislesAfter?: number[]; section?: string } = {},
): NormalizedSeat[] {
  const unavailable = new Set(opts.unavailable ?? []);
  const aisles = new Set(opts.aislesAfter ?? []);
  const seats: NormalizedSeat[] = [];
  for (let i = 1; i <= count; i++) {
    seats.push({
      id: `${row}${i}`,
      row,
      ordinal: i,
      category,
      pricePaise,
      available: !unavailable.has(i),
      section: opts.section ?? 'main',
      aisleAfter: aisles.has(i),
    });
  }
  return seats;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

test('fresh and emptied stores contain no generated movie presets', () => {
  assert.deepEqual(createEmptyStore().wishes, []);
  assert.deepEqual(validateStoreData({ wishes: [] }).wishes, []);
  assert.equal(validateStoreData({ wishes: [] }).settings.selectedWishId, null);
});

test('preset ranks theatre priority, respects inclusive and overnight windows, venueId, and altListingUrls', () => {
  const wish = {
    ...createWishDraft(),
    movieTitle: 'Sample film',
    venue: 'Theatre A',
    venueId: 'THA',
    altVenues: ['Theatre B'],
    altVenueIds: ['THB'],
    listingUrl: 'https://in.bookmyshow.com/cinemas/hyderabad/theatre-a/buytickets/THA/20270110',
    altListingUrls: [''],
    timeFrom: '22:30',
    timeTo: '01:30',
    quantity: 2,
    budgetPaise: 90000,
  };
  const base: ShowCandidate = {
    id: 'a-late',
    title: 'Sample film',
    venue: 'Theatre A',
    venueId: 'THA',
    timeText: '11:45 PM',
    available: true,
    selectorKey: 'a-late',
  };
  const shows: ShowCandidate[] = [
    { ...base, id: 'b-early', venue: 'Theatre B', venueId: 'THB', timeText: '10:30 PM' },
    { ...base, id: 'outside', timeText: '9:30 PM' },
    { ...base, id: 'a-after-mid', timeText: '1:00 AM' },
    base,
  ];
  const matcher = compileWishMatcher(wish);
  // Primary venue matches its listing URL
  const match = matchShows(shows, matcher, wish.listingUrl);
  assert.equal(match.matched?.id, 'a-late');
  assert.equal(match.ambiguous, false);
  assert.equal(match.candidates.some((s) => s.id === 'outside'), false);
  // After-midnight show sorts after 11:45 PM inside overnight window; alt theatre B follows at lower priority
  assert.deepEqual(match.candidates.map((s) => s.id), ['a-late', 'a-after-mid', 'b-early']);

  // Alt theatre with empty altListingUrls MUST NOT be wrongly rejected against primary URL
  const altListingUrl = 'https://in.bookmyshow.com/cinemas/hyderabad/theatre-b/buytickets/THB/20270110';
  const altMatch = matchShows([shows[0]], matcher, altListingUrl);
  assert.equal(altMatch.matched?.id, 'b-early');

  // Alt theatre matched purely via venueId even if display name differs slightly
  const byId = matchShows(
    [{ ...base, id: 'b-id', venue: 'Theatre B Flagship', venueId: 'THB', timeText: '10:30 PM' }],
    matcher,
    altListingUrl,
  );
  assert.equal(byId.matched?.id, 'b-id');

  // Stable price tie-breaking for equally ranked same-time screenings still surfaces ambiguity
  const priced = matchShows(
    [
      { ...base, id: 'z-cheap', priceFromPaise: 25000, screenLabel: 'Screen 2' },
      { ...base, id: 'a-dear', priceFromPaise: 40000, screenLabel: 'Screen 1' },
      { ...base, id: 'over-budget', priceFromPaise: 50000, screenLabel: 'Screen 3' },
    ],
    matcher,
  );
  assert.equal(priced.ambiguous, true);
  assert.deepEqual(priced.duplicateShowIds, ['z-cheap', 'a-dear']);
  assert.equal(priced.matched?.id, 'z-cheap');
});

test('checkout reports a known total above the wish budget and handles seat ordering cleanly', () => {
  const [defaultWish] = createTestWishes();
  const wish = { ...defaultWish, budgetPaise: 80000 };
  const run = createRunRecord(wish, 1, wish.listingUrl);
  run.suggestedSeats = ['G7', 'G8'];
  run.hold = 'confirmed';
  const snapshot: PageStateSnapshot = {
    platform: 'simulator',
    mode: 'SIMULATOR',
    kind: 'CHECKOUT',
    origin: 'http://127.0.0.1:4177',
    url: 'http://127.0.0.1:4177/checkout',
    title: 'Checkout',
    shows: [],
    seats: [],
    selectedSeatIds: ['G8', 'G7'],
    detectedAtMs: 0,
    checkout: {
      showTitle: wish.movieTitle,
      venue: wish.venue,
      timeText: wish.showtime,
      seatIds: ['G8', 'G7'],
      quantity: 2,
      subtotalPaise: 76000,
      feesPaise: 6000,
      totalPaise: 82000,
      feesIncluded: true,
      expiresAtIso: null,
      orderSummaryUrl: null,
    },
  };
  applyPageStateToRun(run, wish, snapshot);
  assert.equal(run.phase, 'HUMAN_CONTROL');
  assert.equal(run.totalPaise, 82000);
  assert.equal(run.handoffReady, false);
  assert.match(run.statusMessage, /exceeds your saved budget/);

  // Same seats in reversed order pass when total fits budget
  const okWish = { ...defaultWish, budgetPaise: 85000 };
  const okRun = createRunRecord(okWish, 1, okWish.listingUrl);
  okRun.suggestedSeats = ['G7', 'G8'];
  okRun.hold = 'confirmed';
  applyPageStateToRun(okRun, okWish, snapshot);
  assert.equal(okRun.handoffReady, true);
});

test('wish schema validation preserves fields and handles interrupted worker restart state', () => {
  const wish = sanitizeWish({
    id: 'w1',
    platform: 'bookmyshow',
    venue: 'INOX',
    branch: 'GSM Mall',
    venueId: 'IGMH',
    altVenues: ['AMB'],
    altVenueIds: ['AMBH'],
    altListingUrls: ['https://in.bookmyshow.com/cinemas/hyderabad/amb/buytickets/AMBH/20261220'],
    minNewSeats: 2,
    waitForEvent: true,
    movieTitle: 'Avengers: Doomsday',
    quantity: 1,
    budgetPaise: 40000,
    preferredRows: ['h', 'g'],
    preferredSeatIds: ['h04'],
  });
  assert.ok(wish);
  assert.equal(wish.venueId, 'IGMH');
  assert.equal(wish.minNewSeats, 2);
  assert.equal(wish.waitForEvent, true);
  assert.deepEqual(wish.preferredRows, ['H', 'G']);
  assert.deepEqual(wish.preferredSeatIds, ['H04']);

  const store = validateStoreData({
    wishes: [wish],
    settings: { deckOrigin: 'http://127.0.0.1:5173/' },
    seenEventIds: ['e1', 'e2'],
    lastSequenceByKey: { 'synthetic::k': 4, bad: -1 },
    activeRuns: {
      '10': {
        ...createRunRecord(wish, 10, 'https://in.bookmyshow.com/listing'),
        pendingActionKey: 'edge-listing-probe',
      },
      '11': {
        ...createRunRecord(wish, 11, 'https://in.bookmyshow.com/listing'),
        handoff: {
          status: 'SENDING',
          deckUrl: 'http://127.0.0.1:5173/runs/r/takeover',
          runPath: '/runs/r/takeover',
          sentAtIso: null,
          emittedOnce: false,
          lastError: null,
        },
      },
    },
  });
  assert.equal(store.wishes.length, 1);
  assert.equal(store.settings.deckOrigin, 'http://127.0.0.1:5173');
  assert.deepEqual(store.seenEventIds, ['e1', 'e2']);
  assert.deepEqual(store.lastSequenceByKey, { 'synthetic::k': 4 });
  assert.equal(store.activeRuns['10'].phase, 'WAITING_USER');
  assert.equal(store.activeRuns['10'].pendingActionKey, null);
  assert.equal(store.activeRuns['11'].handoff.status, 'FAILED');
  assert.equal(store.activeRuns['11'].handoff.emittedOnce, true);
});

test('show matcher matches exact show and flags duplicate same-time screenings', () => {
  const [ambWish] = createTestWishes();
  const matcher = compileWishMatcher(ambWish);
  const shows: ShowCandidate[] = [
    {
      id: 's1',
      title: 'They Call Him OG',
      venue: 'AMB',
      branch: 'Gachibowli',
      city: 'Hyderabad',
      date: '2027-01-10',
      timeText: '7:00 PM',
      screenLabel: 'Screen 1 (Dolby)',
      language: 'Telugu',
      format: '2D',
      available: true,
      selectorKey: 's1',
    },
    {
      id: 's2',
      title: 'They Call Him OG',
      venue: 'AMB',
      branch: 'Gachibowli',
      city: 'Hyderabad',
      date: '2027-01-10',
      timeText: '7:00 PM',
      screenLabel: 'Screen 4 (Standard)',
      language: 'Telugu',
      format: '2D',
      available: true,
      selectorKey: 's2',
    },
    {
      id: 's3',
      title: 'They Call Him OG',
      venue: 'AMB',
      branch: 'Gachibowli',
      city: 'Hyderabad',
      date: '2027-01-10',
      timeText: '10:15 PM',
      language: 'Telugu',
      format: '2D',
      available: true,
      selectorKey: 's3',
    },
  ];

  const dup = matchShows(shows, matcher);
  assert.equal(dup.ambiguous, true);
  assert.equal(dup.duplicateShowIds.length, 2);

  const unique = matchShows([shows[0], shows[2]], matcher);
  assert.equal(unique.ambiguous, false);
  assert.equal(unique.matched?.id, 's1');
});

test('origin validator accepts exact platforms and rejects mismatches', () => {
  const [simWish, bmsWish] = createTestWishes();
  assert.equal(validateOriginForWish('http://127.0.0.1:4177/listing', simWish).ok, true);
  assert.equal(validateOriginForWish('https://example.com/listing', simWish).ok, false);
  assert.equal(validateOriginForWish('https://in.bookmyshow.com/cinemas/hyderabad/amb', bmsWish).ok, true);
  assert.equal(validateOriginForWish('https://evil.example/bookmyshow', bmsWish).ok, false);
});

test('availability boundary normalizes Helium v1, enforces freshness, dedup, sequence, and never invents seats', () => {
  const [simWish, bmsWish] = createTestWishes();
  const show: ShowCandidate = {
    id: 'amb-1900-s1',
    title: 'They Call Him OG',
    venue: 'AMB',
    branch: 'Gachibowli',
    city: 'Hyderabad',
    date: '2027-01-10',
    timeText: '7:00 PM',
    language: 'Telugu',
    format: '2D',
    available: true,
    selectorKey: 'amb-1900-s1',
  };
  const now = Date.now();

  // Valid Helium v1 envelope -> normalized & verified
  const h1 = createSyntheticHeliumEventV1(show, simWish.id, {
    eventId: 'he-1',
    sequence: 1,
    observedAtMs: now - 50,
    availableSeatIds: ['G7', 'G8'],
  });
  const n1 = normalizeIncomingEvent(h1);
  assert.equal(n1.ok, true);
  if (!n1.ok) return;
  assert.equal(eventError(n1.event, simWish, now), null);
  assert.equal(sameScreening(n1.event, show), true);
  // Synthetic rejected on live bookmyshow wish
  assert.ok(eventError(n1.event, bmsWish, now));

  // PARTIAL_LISTING_ONLY leaves seats null and rejects minNewSeats > 0
  const partial = createSyntheticHeliumEventV1(show, simWish.id, {
    eventId: 'he-partial',
    sequence: 2,
    observedAtMs: now - 20,
    verificationState: 'PARTIAL_LISTING_ONLY',
    availableSeatIds: ['G7', 'G8'], // even if upstream leaked seats, normalizer clears them!
  });
  const np = normalizeIncomingEvent(partial);
  assert.equal(np.ok, true);
  if (!np.ok) return;
  assert.equal(np.event.status, 'selectable');
  assert.equal(np.event.seatIds, null);
  assert.equal(np.event.availableCount, null);
  assert.equal(eventError(np.event, simWish, now), null);
  assert.ok(eventError(np.event, { ...simWish, minNewSeats: 1 }, now));

  // Rejected invalid states
  assert.equal(normalizeIncomingEvent({ ...h1, holdClaimed: true }).ok, false);
  assert.equal(normalizeIncomingEvent({ ...h1, freshness: 'STALE' }).ok, false);
  assert.equal(
    normalizeIncomingEvent(createSyntheticHeliumEventV1(show, simWish.id, { showStatus: 'SOLD_OUT' })).ok,
    false,
  );
  assert.equal(
    normalizeIncomingEvent(createSyntheticHeliumEventV1(show, simWish.id, { verificationState: 'CONFLICT' })).ok,
    false,
  );
  assert.equal(
    normalizeIncomingEvent(createSyntheticHeliumEventV1(show, simWish.id, { verificationState: 'UNVERIFIED_LOADING' })).ok,
    false,
  );

  // Stale & future & inconsistent counts rejected
  assert.ok(eventError(createSyntheticAvailabilityEvent(show, { observedAtMs: now - 10_000, maxAgeMs: 5000 }), simWish, now));
  assert.ok(eventError(createSyntheticAvailabilityEvent(show, { observedAtMs: now + 500 }), simWish, now));
  assert.ok(eventError(createSyntheticAvailabilityEvent(show, { seatIds: ['G7', 'G8'], availableCount: 1 }), simWish, now));
  assert.ok(eventError(createSyntheticAvailabilityEvent(show, { seatIds: ['G7', 'g7'], availableCount: 2 }), simWish, now));

  // Dedup + monotonic sequence + bounded ring
  const seen: string[] = [];
  const lastSeq: Record<string, number> = {};
  assert.equal(checkAndRecordEventDedup(n1.event, seen, lastSeq), null);
  assert.match(checkAndRecordEventDedup(n1.event, seen, lastSeq) ?? '', /Duplicate/);
  const outOfOrder = createSyntheticAvailabilityEvent(show, { eventId: 'he-old', sequence: 1, observedAtMs: now });
  assert.match(checkAndRecordEventDedup(outOfOrder, seen, lastSeq) ?? '', /Out-of-order/);
  const newer = createSyntheticAvailabilityEvent(show, { eventId: 'he-2', sequence: 2, observedAtMs: now });
  assert.equal(checkAndRecordEventDedup(newer, seen, lastSeq), null);
  for (let i = 3; i < MAX_SEEN_EVENT_IDS + 20; i++) {
    assert.equal(
      checkAndRecordEventDedup(createSyntheticAvailabilityEvent(show, { eventId: `ring-${i}`, sequence: i, observedAtMs: now }), seen, lastSeq),
      null,
    );
  }
  assert.equal(seen.length, MAX_SEEN_EVENT_IDS);
});

test('event receipt to preset match benchmark stays well under 10 ms p95 over 100 warm runs', () => {
  const [simWish] = createTestWishes();
  const matcher = compileWishMatcher(simWish);
  const shows: ShowCandidate[] = Array.from({ length: 40 }, (_, i) => ({
    id: i === 17 ? 'amb-1900-s1' : `other-${i}`,
    title: i === 17 ? 'They Call Him OG' : `Movie ${i}`,
    venue: i === 17 ? 'AMB' : 'Other',
    branch: i === 17 ? 'Gachibowli' : 'Branch',
    city: 'Hyderabad',
    date: '2027-01-10',
    timeText: i === 17 ? '7:00 PM' : '6:00 PM',
    language: 'Telugu',
    format: '2D',
    available: true,
    selectorKey: String(i),
  }));
  const raw = createSyntheticHeliumEventV1(shows[17], simWish.id, { sequence: 1, availableSeatIds: ['G7', 'G8'] });
  const now = Date.now();
  for (let i = 0; i < 15; i++) {
    const n = normalizeIncomingEvent(raw);
    if (n.ok) {
      eventError(n.event, simWish, now);
      const m = matchShows(shows, matcher);
      if (m.matched) sameScreening(n.event, m.matched);
    }
  }
  const durations: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const n = normalizeIncomingEvent(raw);
    assert.equal(n.ok, true);
    if (!n.ok) continue;
    assert.equal(eventError(n.event, simWish, now), null);
    const m = matchShows(shows, matcher);
    assert.equal(m.matched?.id, 'amb-1900-s1');
    assert.equal(sameScreening(n.event, m.matched!), true);
    durations.push(performance.now() - t0);
  }
  durations.sort((a, b) => a - b);
  const p50 = percentile(durations, 0.5);
  const p95 = percentile(durations, 0.95);
  const p99 = percentile(durations, 0.99);
  const max = durations[durations.length - 1];
  console.log(`Event->match benchmark: n=100 p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms p99=${p99.toFixed(3)} ms max=${max.toFixed(3)} ms`);
  assert.ok(p95 < 10, `Expected p95 < 10 ms, got ${p95.toFixed(3)} ms`);
});

test('seat selector picks preferred G7+G8 and INOX-style single H04 and rejects duplicate IDs', () => {
  const seats = [
    ...makeRowSeats('G', 'Recliner', 12, 38000, { aislesAfter: [4, 8] }),
    ...makeRowSeats('H', 'Executive', 12, 29500, { aislesAfter: [4, 8] }),
  ];

  const two = rankSeats(seats, {
    quantity: 2,
    budgetPaise: 80000,
    preferredCategories: ['Recliner', 'Executive'],
    preferredRows: ['G', 'H'],
    preferredSeatIds: ['G7', 'G8'],
    allowFallbackRows: true,
    allowFallbackCategories: true,
  });
  assert.equal(two.ok, true);
  assert.deepEqual(two.selected?.seatIds, ['G7', 'G8']);
  assert.equal(two.selected?.subtotalPaise, 76000);

  const one = rankSeats(seats, {
    quantity: 1,
    budgetPaise: 40000,
    preferredCategories: ['Executive'],
    preferredRows: ['H'],
    preferredSeatIds: ['H04'],
    allowFallbackRows: true,
    allowFallbackCategories: true,
  });
  assert.equal(one.ok, true);
  assert.deepEqual(one.selected?.seatIds, ['H4']);
  assert.equal(one.selected?.subtotalPaise, 29500);

  // Duplicate seat IDs mark that seat unusable
  const withDup = [...seats, { ...seats[6] }];
  const dupRes = rankSeats(withDup, {
    quantity: 2,
    budgetPaise: 80000,
    preferredCategories: ['Recliner', 'Executive'],
    preferredRows: ['G', 'H'],
    preferredSeatIds: ['G7', 'G8'],
    allowFallbackRows: true,
    allowFallbackCategories: true,
  });
  assert.equal(dupRes.ok, true);
  assert.ok(!dupRes.selected?.seatIds.includes('G7'));
});

test('seat selector respects aisles, budget caps, unavailable seats, fallback flags, and explicit conflicts', () => {
  const seats = makeRowSeats('G', 'Executive', 12, 35000, {
    aislesAfter: [6],
    unavailable: [5],
  });

  const result = rankSeats(seats, {
    quantity: 2,
    budgetPaise: 80000,
    preferredCategories: ['Executive'],
    preferredRows: ['G'],
    preferredSeatIds: ['G6', 'G7'],
    allowFallbackRows: false,
    allowFallbackCategories: false,
  });
  assert.equal(result.ok, true);
  assert.notDeepEqual(result.selected?.seatIds, ['G6', 'G7']);
  assert.ok(!result.selected?.seatIds.includes('G5'));

  const noCatFallback = rankSeats(seats, {
    quantity: 2,
    budgetPaise: 80000,
    preferredCategories: ['Recliner'],
    preferredRows: ['G'],
    preferredSeatIds: [],
    allowFallbackRows: true,
    allowFallbackCategories: false,
  });
  assert.equal(noCatFallback.ok, false);
  assert.match(noCatFallback.rejectionReason ?? '', /categories/i);

  const noRowFallback = rankSeats(seats, {
    quantity: 2,
    budgetPaise: 80000,
    preferredCategories: ['Executive'],
    preferredRows: ['A'],
    preferredSeatIds: [],
    allowFallbackRows: false,
    allowFallbackCategories: true,
  });
  assert.equal(noRowFallback.ok, false);
  assert.match(noRowFallback.rejectionReason ?? '', /rows/i);

  const overBudget = rankSeats(seats, {
    quantity: 2,
    budgetPaise: 50000,
    preferredCategories: ['Executive'],
    preferredRows: ['G'],
    preferredSeatIds: [],
    allowFallbackRows: true,
    allowFallbackCategories: true,
  });
  assert.equal(overBudget.ok, false);
  assert.match(overBudget.rejectionReason ?? '', /budget/i);

  const firstPick = result.selected!.seatIds;
  const reranked = rankSeats(
    seats,
    {
      quantity: 2,
      budgetPaise: 80000,
      preferredCategories: ['Executive'],
      preferredRows: ['G'],
      preferredSeatIds: [],
      allowFallbackRows: true,
      allowFallbackCategories: true,
    },
    { rejectedSeatIds: firstPick },
  );
  assert.equal(reranked.ok, true);
  assert.notDeepEqual(reranked.selected?.seatIds, firstPick);
});

test('seat selector rejects isolated-single-seat gaps when enabled', () => {
  const seats = makeRowSeats('G', 'Executive', 5, 25000, { unavailable: [4, 5] });
  const strict = rankSeats(
    seats,
    {
      quantity: 2,
      budgetPaise: 80000,
      preferredCategories: ['Executive'],
      preferredRows: ['G'],
      preferredSeatIds: [],
      allowFallbackRows: false,
      allowFallbackCategories: false,
    },
    { enforceNoIsolatedGap: true },
  );
  assert.equal(strict.ok, false);
  assert.match(strict.rejectionReason ?? '', /isolated/i);

  const relaxed = rankSeats(
    seats,
    {
      quantity: 2,
      budgetPaise: 80000,
      preferredCategories: ['Executive'],
      preferredRows: ['G'],
      preferredSeatIds: [],
      allowFallbackRows: false,
      allowFallbackCategories: false,
    },
    { enforceNoIsolatedGap: false },
  );
  assert.equal(relaxed.ok, true);
});

test('advanceRun handles conflict retry with distinct action ID, uncertain hold reconciliation, and fee change', () => {
  const [wish] = createTestWishes();
  const run = createRunRecord(wish, 1, wish.listingUrl);
  run.confirmedShowId = 'amb-1900-s1';
  run.matchedShow = {
    id: 'amb-1900-s1',
    title: wish.movieTitle,
    venue: wish.venue,
    branch: wish.branch,
    city: wish.city,
    date: wish.date,
    timeText: wish.showtime,
    language: wish.language,
    format: wish.format,
    available: true,
    selectorKey: 'amb-1900-s1',
  };
  run.actions = [`${run.runId}/show`, `${run.runId}/quantity`, `${run.runId}/seats/0`];
  run.hold = 'pending';
  run.suggestedSeats = ['G7', 'G8'];
  run.subtotalPaise = 76000;

  const conflictState: PageStateSnapshot = {
    platform: 'simulator',
    mode: 'SIMULATOR',
    kind: 'SEAT_MAP',
    origin: 'http://127.0.0.1:4177',
    url: 'http://127.0.0.1:4177/seats',
    title: 'Seats',
    shows: [],
    seats: [],
    selectedSeatIds: [],
    quantitySelected: 2,
    screeningId: 'amb-1900-s1',
    actionId: `${run.runId}/seats/0`,
    hold: 'conflict',
    ranking: { seatIds: ['G5', 'G6'], subtotalPaise: 76000, reason: 'Fallback' },
    detectedAtMs: 0,
  };
  const retryAction = advanceRun(run, wish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, state: conflictState, events: [] }, true);
  assert.equal(retryAction, `${run.runId}/seats/2`);
  assert.deepEqual(run.rejectedSeatIds, ['G7', 'G8']);
  assert.equal(run.hold, 'pending');

  // Uncertain response stops further retries
  const uncertainState: PageStateSnapshot = { ...conflictState, hold: 'uncertain', actionId: retryAction };
  const afterUncertain = advanceRun(run, wish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, state: uncertainState, events: [] }, true);
  assert.equal(afterUncertain, undefined);
  assert.equal(run.phase, 'RECONCILING');
  assert.equal(run.outcome, 'STILL_CHECKING');
});

test('advanceRun supports opt-in zero-LLM live BMS progression and enforces every safety stop', () => {
  const bmsWish = {
    ...createWishDraft('bookmyshow', 'https://in.bookmyshow.com/cinemas/hyderabad/amb-cinemas-gachibowli/buytickets/AMBH/20261221'),
    id: 'wish-dune-live',
    movieTitle: 'Dune: Part Three',
    venue: 'AMB Cinemas',
    venueId: 'AMBH',
    city: 'Hyderabad',
    date: '2026-12-21',
    timeFrom: '12:00',
    timeTo: '16:59',
    language: 'English',
    format: '2D',
    quantity: 2,
    budgetPaise: 70000,
  };
  const show: ShowCandidate = {
    id: '/movies/hyderabad/seat-layout/ET00491771/AMBH/124183/20261221',
    title: 'Dune: Part Three',
    venue: 'AMB Cinemas',
    venueId: 'AMBH',
    city: 'Hyderabad',
    date: '2026-12-21',
    timeText: '1:30 PM',
    language: 'English',
    format: '2D',
    available: true,
    selectorKey: '/movies/hyderabad/seat-layout/ET00491771/AMBH/124183/20261221',
  };
  const now = Date.now();
  const baseEvent = {
    eventId: 'ev-dune-1',
    source: 'dom' as const,
    observedAtMs: now,
    expiresAtMs: now + 5000,
    showId: show.id,
    title: show.title,
    venue: show.venue,
    branch: null,
    venueId: 'AMBH',
    city: show.city ?? null,
    date: show.date ?? null,
    timeText: show.timeText,
    language: show.language ?? null,
    format: show.format ?? null,
    status: 'selectable' as const,
    seatIds: null,
    availableCount: null,
    newlyAvailable: null,
  };

  // Default (autoAdvanceLive=false): listing does NOT auto-click
  const manualRun = createRunRecord(bmsWish, 1, bmsWish.listingUrl);
  manualRun.phase = 'ARMED';
  const listingState: PageStateSnapshot = {
    platform: 'bookmyshow',
    mode: 'LIVE_ASSIST',
    kind: 'LISTING',
    origin: 'https://in.bookmyshow.com',
    url: bmsWish.listingUrl,
    title: 'AMB',
    shows: [show],
    seats: [],
    selectedSeatIds: [],
    detectedAtMs: 0,
  };
  assert.equal(
    advanceRun(manualRun, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: manualRun.runId, version: manualRun.version, state: listingState, events: [], event: baseEvent }, true),
    undefined,
  );

  // Opt-in autoAdvanceLive=true, autoAcceptTermsLive=false -> pauses at TERMS
  const run = createRunRecord(bmsWish, 1, bmsWish.listingUrl);
  run.phase = 'ARMED';
  const liveNoTerms = { autoAdvanceLive: true, autoAcceptTermsLive: false };
  const liveWithTerms = { autoAdvanceLive: true, autoAcceptTermsLive: true };
  assert.equal(
    advanceRun(run, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, state: listingState, events: [], event: baseEvent }, true, liveNoTerms),
    `${run.runId}/show`,
  );
  assert.equal(
    advanceRun(run, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, state: { ...listingState, kind: 'QUANTITY', shows: [], url: 'https://in.bookmyshow.com' + show.id, screeningId: show.id }, events: [] }, true, liveNoTerms),
    `${run.runId}/quantity`,
  );
  const reportLive = (kind: PageStateSnapshot['kind'], extra: Partial<PageStateSnapshot> = {}) =>
    advanceRun(run, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version,
      state: { ...listingState, kind, shows: [], url: listingState.origin + show.id, screeningId: show.id, ...extra },
      events: [] }, true, liveNoTerms);
  assert.equal(reportLive('QUANTITY', { quantitySelected: 1, quantityReady: true }), undefined);
  assert.equal(reportLive('QUANTITY', { quantitySelected: 2, quantityReady: false }), undefined);
  assert.equal(reportLive('QUANTITY', { quantitySelected: 2, quantityReady: true }), run.runId + '/confirm_quantity');
  assert.equal(
    advanceRun(run, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, state: { ...listingState, kind: 'SEAT_MAP', shows: [], isLoading: true, url: 'https://in.bookmyshow.com' + show.id, screeningId: show.id }, events: [] }, true, liveNoTerms),
    undefined,
  );
  assert.equal(
    advanceRun(run, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, state: { ...listingState, kind: 'SEAT_MAP', shows: [], hasAccessibleSeatPicker: true, url: 'https://in.bookmyshow.com' + show.id, screeningId: show.id }, events: [] }, true, liveNoTerms),
    `${run.runId}/open_accessible`,
  );
  assert.equal(
    advanceRun(run, bmsWish, {
      type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, events: [],
      state: {
        ...listingState, kind: 'SEAT_MAP', shows: [], hasAccessibleSeatPicker: true,
        url: 'https://in.bookmyshow.com' + show.id, screeningId: show.id,
        ranking: { seatIds: ['K6', 'K7'], subtotalPaise: 59000, reason: 'Row K · GOLD' },
      },
    }, true, liveNoTerms),
    run.runId + '/select/K6',
  );
  const ranking = { seatIds: ['K6', 'K7'], subtotalPaise: 59000, reason: 'Row K' };
  assert.equal(reportLive('SEAT_MAP', { ranking, selectedSeatIds: ['K6'] }), run.runId + '/select/K7');
  assert.equal(reportLive('SEAT_MAP', { ranking, selectedSeatIds: ranking.seatIds }), undefined);
  const ready = { ranking, selectedSeatIds: ranking.seatIds, proceedReady: true };
  assert.equal(reportLive('SEAT_MAP', ready), run.runId + '/proceed');
  assert.equal(reportLive('SEAT_MAP', ready), undefined);
  assert.equal(run.hold, 'pending');
  // Default terms boundary MUST pause even with autoAdvanceLive=true
  assert.equal(
    advanceRun(run, bmsWish, {
      type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, events: [],
      state: { ...listingState, kind: 'TERMS', shows: [], hasTermsModal: true, url: 'https://in.bookmyshow.com' + show.id, screeningId: show.id },
    }, true, liveNoTerms),
    undefined,
  );
  assert.equal(run.phase, 'WAITING_USER');

  const manualTerms = structuredClone(run);
  const transition = (kind: PageStateSnapshot['kind'], fields: Partial<PageStateSnapshot> = {}) =>
    advanceRun(manualTerms, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: run.runId, version: manualTerms.version,
      state: { ...listingState, kind, shows: [], screeningId: show.id, ...fields }, events: [] }, true, liveNoTerms);
  assert.equal(transition('SEAT_MAP'), undefined);
  assert.equal(transition('UNKNOWN'), undefined);
  assert.equal(manualTerms.phase, 'WAITING_USER');
  assert.equal(transition('CONFIRMING'), undefined);
  assert.equal(transition('FOOD', { hasFoodSkip: true }), run.runId + '/food');
  assert.equal(transition('FOOD', { hasFoodSkip: true }), undefined);

  // With explicit autoAcceptTermsLive=true -> accepts terms once, skips food, stops at CHECKOUT
  assert.equal(
    advanceRun(run, bmsWish, {
      type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, events: [],
      state: { ...listingState, kind: 'TERMS', shows: [], hasTermsModal: true, url: 'https://in.bookmyshow.com' + show.id, screeningId: show.id },
    }, true, liveWithTerms),
    `${run.runId}/terms`,
  );
  assert.equal(run.hold, 'pending');
  assert.equal(
    advanceRun(run, bmsWish, {
      type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, events: [],
      state: { ...listingState, kind: 'FOOD', shows: [], hasFoodSkip: true, url: 'https://in.bookmyshow.com' + show.id, screeningId: show.id },
    }, true, liveWithTerms),
    `${run.runId}/food`,
  );
  assert.equal(run.hold, 'pending', 'A food page is not proof of a hold');
  assert.equal(reportLive('CONTACT', { contactReady: true }), undefined);
  assert.equal(run.handoffReady, false);
  assert.equal(run.phase, 'WAITING_USER');
  const beforePayment = structuredClone(run);
  assert.equal(
    advanceRun(run, bmsWish, {
      type: 'CONTENT_PAGE_STATE', runId: run.runId, version: run.version, events: [],
      state: {
        ...listingState, kind: 'CHECKOUT', shows: [], url: 'https://in.bookmyshow.com/order-summary/ET00491771/AMBH',
        checkout: { showTitle: show.title, venue: show.venue, timeText: show.timeText, seatIds: [], quantity: 2, subtotalPaise: null, feesPaise: null, totalPaise: null, feesIncluded: false, expiresAtIso: null, orderSummaryUrl: null },
      },
    }, true, liveWithTerms),
    undefined,
  );
  assert.equal(run.phase, 'HUMAN_CONTROL');

  assert.equal(run.handoffReady, false, 'Missing seat and amount evidence must not trigger handoff');
  for (const [seatIds, totalPaise, expected] of [
    [['K06', 'K07'], 65000, true], [['K6','K9'], 65000, false], [['K6','K7'], 71000, false],
  ] as const) {
    const trial = structuredClone(beforePayment);
    advanceRun(trial, bmsWish, { type: 'CONTENT_PAGE_STATE', runId: trial.runId, version: trial.version, events: [],
      state: { ...listingState, kind: 'CHECKOUT', shows: [], checkout: {
        movieId: 'ET00491771', venueId: 'AMBH', showTitle: show.title, venue: show.venue, timeText: show.timeText, seatIds: [...seatIds], quantity: 2,
        subtotalPaise: 59000, feesPaise: totalPaise - 59000, totalPaise, feesIncluded: true,
        expiresAtIso: null, orderSummaryUrl: null,
      } } }, true, liveWithTerms);
    assert.equal(trial.handoffReady, expected);
  }
  // Hard stops even when both toggles are enabled
  for (const kind of ['LOGIN', 'WAITING_ROOM', 'ACCESS_DENIED', 'RATE_LIMITED'] as const) {
    const blockedRun = createRunRecord(bmsWish, 2, bmsWish.listingUrl);
    blockedRun.matchedShow = show;
    blockedRun.confirmedShowId = show.id;
    assert.equal(
      advanceRun(blockedRun, bmsWish, {
        type: 'CONTENT_PAGE_STATE', runId: blockedRun.runId, version: blockedRun.version, events: [],
        state: { ...listingState, kind, shows: [] },
      }, true, liveWithTerms),
      undefined,
    );
    assert.notEqual(blockedRun.phase, 'RUNNING');
  }
});

test('seat selector picks middle-of-middle automatically when rows and favorites are unset', () => {
  const rows = ['F', 'G', 'H', 'I', 'J', 'K', 'L'];
  const seats = rows.flatMap((r) => makeRowSeats(r, 'Gold', 10, 29500));
  const res = rankSeats(seats, {
    quantity: 2,
    budgetPaise: 70000,
    preferredCategories: ['Gold'],
    preferredRows: [],
    preferredSeatIds: [],
    allowFallbackRows: true,
    allowFallbackCategories: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.selected?.row, 'I');
  assert.deepEqual(res.selected?.seatIds, ['I5', 'I6']);
});

test('ranking 1,000 seats stays well below 10 ms p95 over 100 warm runs (compiled prefs)', () => {
  const rows = 'ABCDEFGHIJKLMNOPQRSTUVWX'.split('').slice(0, 20);
  const seats: NormalizedSeat[] = [];
  for (let r = 0; r < rows.length; r++) {
    seats.push(
      ...makeRowSeats(rows[r], r < 8 ? 'Recliner' : 'Executive', 50, r < 8 ? 38000 : 28000, {
        aislesAfter: [12, 38],
        unavailable: r % 3 === 0 ? [10, 25, 26] : [5],
      }),
    );
  }
  assert.equal(seats.length, 1000);

  const prefs = compileSeatPreferences({
    quantity: 2,
    budgetPaise: 90000,
    preferredCategories: ['Recliner', 'Executive'],
    preferredRows: ['G', 'H'],
    preferredSeatIds: [],
    allowFallbackRows: true,
    allowFallbackCategories: true,
  });

  for (let i = 0; i < 15; i++) rankSeats(seats, prefs);

  const durations: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const res = rankSeats(seats, prefs);
    durations.push(performance.now() - t0);
    assert.equal(res.ok, true);
  }
  durations.sort((a, b) => a - b);
  const p50 = percentile(durations, 0.5);
  const p95 = percentile(durations, 0.95);
  const p99 = percentile(durations, 0.99);
  const max = durations[durations.length - 1];
  console.log(`1,000-seat rank benchmark: n=100 p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms p99=${p99.toFixed(3)} ms max=${max.toFixed(3)} ms`);
  assert.ok(p95 < 10, `Expected p95 < 10 ms, got ${p95.toFixed(3)} ms`);
});

test('timing exports sanitize emails, phone numbers, and query tokens', () => {
  const sample = [
    {
      runId: 'r1',
      stage: 'checkout_ready' as const,
      bucket: 'extension' as const,
      durationMs: 1.234,
      timestampMs: 1700000000000,
      ok: true,
      note: 'user=test@example.com phone=9876543210 ?token=secret123',
    },
  ];
  const json = exportTimingsJson(sample);
  const csv = exportTimingsCsv(sample);
  for (const out of [json, csv]) {
    assert.ok(!out.includes('test@example.com'));
    assert.ok(!out.includes('9876543210'));
    assert.ok(!out.includes('secret123'));
  }
});

test('film aliases, rating suffixes, venue IDs and pinned screening paths stay exact', () => {
  const wish = { ...createWishDraft('bookmyshow'), movieTitle: 'Dune 3', venue: 'AMB Cinemas: Gachibowli',
    venueId: 'AMBH', movieAliases: ['Dune: Part Three'], screeningPath: '/seat-layout/ET123/AMBH/456/20261221' };
  const show = { title: 'Dune Part Three (UA16+)', id: wish.screeningPath, timeText: '10:15 AM',
    venue: 'amb cinemas gachibowli', venueId: 'AMBH', available: true, selectorKey: 'example' };
  const match = (changes: Partial<ShowCandidate>) => matchShows([{ ...show, ...changes }], compileWishMatcher(wish)).matched;
  assert.equal(match({})?.id, show.id);
  assert.equal(match({ id: show.id + '-other' }), null);
  assert.equal(match({ title: 'Dune: Part Two' }), null);
  assert.equal(match({ venueId: 'AMBX' }), null);
  assert.equal(matchShows([show], compileWishMatcher({ ...wish, movieAliases: [] })).matched, null);
});
