import { seatKey } from '../core/seatSelector';
import { normalizeTimeToken } from '../shared/format';
import { eventError, sameScreening } from '../core/availability';
import { compileWishMatcher, filmTitle, matchShows, validateOriginForWish } from '../core/showMatcher';
import type {
  BookingWish,
  PageStateSnapshot,
  RunRecord, RuntimeMessage, TimingEvent,
} from '../shared/types';

export function createRunRecord(wish: BookingWish, tabId: number, pageUrl: string): RunRecord {
  const nowIso = new Date().toISOString();
  const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    schemaVersion: 1,
    runId,
    version: 1,
    tabId,
    wishId: wish.id,
    preset: wish,
    listingUrl: pageUrl,
    actions: [],
    platform: wish.platform,
    mode: wish.platform === 'simulator' ? 'SIMULATOR' : 'LIVE_ASSIST',
    phase: 'RUNNING',
    pageKind: 'UNKNOWN',
    outcome: null,
    matchedShow: null,
    candidateShows: [],
    suggestedSeats: [],
    selectedSeats: [],
    seatReason: null,
    subtotalPaise: null,
    feesPaise: null,
    totalPaise: null,
    feesIncluded: false,
    expiresAtIso: null,
    pageUrl,
    statusMessage: 'Watching active tab for matching screening...',
    lastError: null,
    startedAtIso: nowIso,
    updatedAtIso: nowIso,
    handoff: {
      status: 'IDLE',
      deckUrl: '',
      runPath: null,
      sentAtIso: null,
      emittedOnce: false,
      lastError: null,
    },
    rejectedSeatIds: [],
    pendingActionKey: null,
  };
}

function sameSeatSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const sa = a.map(seatKey).sort();
  const sb = b.map(seatKey).sort();
  for (let i = 0; i < sa.length; i++) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}

export function applyPageStateToRun(
  run: RunRecord,
  wish: BookingWish,
  snapshot: PageStateSnapshot,
): { enteredCheckout: boolean; enteredTerms: boolean; needsAttention: boolean } {
  const prevPhase = run.phase;
  const prevKind = run.pageKind;

  run.version += 1;
  run.updatedAtIso = new Date().toISOString();
  run.pageUrl = snapshot.url;
  run.pageKind = snapshot.kind;
  run.lastError = null;
  if (snapshot.kind !== 'LISTING' && snapshot.kind !== 'SHOWTIMES') run.candidateShows = [];

  const originCheck = validateOriginForWish(snapshot.url, wish);
  if (!originCheck.ok) {
    run.phase = 'WAITING_USER';
    run.statusMessage = originCheck.reason ?? 'Tab origin does not match wish.';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }

  // Stop automated input on terminal/boundary pages
  if (snapshot.kind === 'ACCESS_DENIED') {
    run.phase = 'WAITING_USER';
    run.statusMessage = snapshot.message || 'Access denied (403). Continue manually in Chrome.';
    run.lastError = 'ACCESS_DENIED';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }

  if (snapshot.kind === 'RATE_LIMITED') {
    run.phase = 'PAUSED';
    run.cooldownUntilMs = Date.now() + (snapshot.retryAfterSeconds ?? 0) * 1000;
    const wait = snapshot.retryAfterSeconds ? ` Wait ${snapshot.retryAfterSeconds}s.` : '';
    run.statusMessage = `Rate limited by site.${wait}`;
    run.lastError = 'RATE_LIMITED';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }

  if (snapshot.kind === 'WAITING_ROOM') {
    run.phase = 'WAITING_USER';
    run.statusMessage = 'In waiting room. Keep this original tab open so the site advances it.';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }

  if (snapshot.kind === 'LOGIN') {
    run.phase = 'WAITING_USER';
    run.statusMessage = 'Sign in on the official page, then resume.';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }

  if (snapshot.kind === 'UNKNOWN') {
    if (prevPhase === 'RUNNING') {
      run.phase = 'WAITING_USER';
    }
    run.statusMessage = 'Unknown page layout. Paused for safety — check the active tab.';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }

  if (snapshot.kind === 'QUANTITY') {
    run.statusMessage =
      run.mode === 'SIMULATOR'
        ? `Confirming ${wish.quantity} ticket(s) in simulator.`
        : `Select ${wish.quantity} ticket(s) on the page.`;
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }

  if (snapshot.kind === 'SEAT_MAP') {
    if (run.mode === 'LIVE_ASSIST' && run.actions?.includes(run.runId + '/proceed')) {
      run.statusMessage = 'Waiting for the site to confirm the selected seats.';
      return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
    }
    const group = run.liveGroup ? { ...run.liveGroup, reason: run.seatReason } : snapshot.ranking;
    run.suggestedSeats = group?.seatIds ?? [];
    run.selectedSeats = snapshot.selectedSeatIds;
    run.seatReason = group?.reason ?? snapshot.rejection ?? null;
    run.subtotalPaise = group?.subtotalPaise ?? null;
    run.feesIncluded = false;
    run.statusMessage = group
      ? `Suggested ${group.seatIds.join(' + ')} — ${group.reason}.`
      : snapshot.rejection ?? 'Waiting for a complete seat map.';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }

  if (snapshot.kind === 'TERMS') {
    run.phase = 'WAITING_USER';
    run.statusMessage = 'Approval boundary: accept the cinema terms directly on the page.';
    return {
      enteredCheckout: false,
      enteredTerms: prevKind !== 'TERMS',
      needsAttention: true,
    };
  }

  if (snapshot.kind === 'CONFIRMING') {
    run.statusMessage = 'Site is confirming your selected seats...';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }

  if (snapshot.kind === 'FOOD') {
    run.statusMessage = snapshot.hasFoodSkip
      ? 'Optional food step detected. Skip food to reach checkout.'
      : 'Optional food step detected.';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
  }

  if (snapshot.kind === 'CONTACT') {
    run.handoffReady = false;
    run.statusMessage = 'Contact details required in the original tab. Payment options are not ready yet.';
    return { enteredCheckout: false, enteredTerms: false, needsAttention: true };
  }

  if (snapshot.kind === 'CHECKOUT') {
    const entering = prevPhase !== 'HUMAN_CONTROL' && prevPhase !== 'COMPLETED';
    run.phase = 'HUMAN_CONTROL';
    if (snapshot.checkout) {
      if (snapshot.checkout.seatIds.length > 0) {
        run.selectedSeats = snapshot.checkout.seatIds;
      }
      run.subtotalPaise = snapshot.checkout.subtotalPaise ?? run.subtotalPaise;
      run.feesPaise = snapshot.checkout.feesPaise;
      run.totalPaise = snapshot.checkout.totalPaise;
      run.feesIncluded = snapshot.checkout.feesIncluded;
      run.expiresAtIso = snapshot.checkout.expiresAtIso;
    }
    const overBudget = run.totalPaise !== null && wish.budgetPaise > 0 && run.totalPaise > wish.budgetPaise;
    run.handoffReady = !overBudget && !!snapshot.checkout && (run.mode === 'LIVE_ASSIST'
      ? verifiedPayment(run, wish, snapshot.checkout)
      :
      run.hold === 'confirmed' && snapshot.checkout.quantity === wish.quantity &&
      sameSeatSet(snapshot.checkout.seatIds, run.suggestedSeats) &&
      run.totalPaise !== null && run.subtotalPaise !== null && run.feesPaise !== null &&
      Number.isSafeInteger(run.totalPaise) && run.feesPaise >= 0 && run.totalPaise === run.subtotalPaise + run.feesPaise);
    run.statusMessage = overBudget
      ? 'Checkout total exceeds your saved budget. Review the amount before continuing.'
      : !run.handoffReady ? 'Verify checkout details and reservation before continuing.'
      : 'Payment ready. Review the final amount and pay in this tab.';
    return { enteredCheckout: entering, enteredTerms: false, needsAttention: entering };
  }

  return { enteredCheckout: false, enteredTerms: false, needsAttention: false };
}

type PageReport = Extract<RuntimeMessage, { type: 'CONTENT_PAGE_STATE' }>;

export function reconcile(run: RunRecord, reason: string): void {
  run.phase = 'RECONCILING';
  run.outcome = 'STILL_CHECKING';
  run.statusMessage = reason;
  run.handoffReady = false;
  if (run.hold === 'pending') run.hold = 'uncertain';
}

export function hasReservationRisk(run: RunRecord): boolean {
  return run.phase === 'RECONCILING' || run.phase === 'HUMAN_CONTROL' ||
    run.hold === 'pending' || run.hold === 'confirmed' || run.hold === 'uncertain' ||
    run.pageKind === 'CONTACT' || run.pageKind === 'CONFIRMING' || run.pageKind === 'CHECKOUT';
}

function acceptListing(run: RunRecord, wish: BookingWish, report: PageReport): void {
  const { state, event } = report;
  const result = matchShows(state.shows, compileWishMatcher(wish), state.url);
  const show = result.candidates.find(candidate => candidate.id === event?.showId);
  if (run.event && !run.confirmedShowId) {
    if (!result.ambiguous || !result.duplicateShowIds.includes(run.event.showId)) {
      run.candidateShows = [];
      run.statusMessage = 'Screenings changed. Stop and rearm on the current listing.';
    }
    return;
  }
  if (!run.event) {
    if (run.phase !== 'ARMED' || !event || !show || eventError(event, wish, Date.now()) ||
        !sameScreening(event, show) || state.url !== run.listingUrl ||
        (!result.ambiguous && result.matched?.id !== show.id)) {
      if (event) throw new Error('Signal no longer matches the armed listing.');
      run.statusMessage = 'Armed and waiting for matching availability.';
      return;
    }
    run.event = event;
    run.eventAtMs = report.events.find(e => e.stage === 'event_received')?.timestampMs;
    if (result.ambiguous) {
      run.candidateShows = result.candidates;
      run.phase = 'WAITING_USER';
      run.statusMessage = result.reason;
      return;
    }
    run.confirmedShowId = show.id;
    run.phase = 'RUNNING';
  }
  const chosen = result.candidates.find(candidate => candidate.id === run.confirmedShowId);
  if (!chosen || state.url !== run.listingUrl || !sameScreening(run.event, chosen)) {
    run.phase = 'WAITING_USER';
    run.statusMessage = 'Screening changed. Verify the listing before continuing.';
    return;
  }
  run.matchedShow = chosen;
  run.candidateShows = [];
  run.statusMessage = `Matched ${chosen.title} at ${chosen.timeText}. ${chosen.screenLabel ?? ''}`;
}

function observeHold(run: RunRecord, state: PageStateSnapshot, events: TimingEvent[]): void {
  const action = run.actions?.slice().reverse().find(id => id.includes('/seats/'));
  const result = action && action === state.actionId ? state.hold : 'uncertain';
  const time = events.find(e => e.stage === 'page_detect')?.timestampMs ?? Date.now();
  events.push({ runId: run.runId, stage: 'confirmation', bucket: 'external',
    timestampMs: time, durationMs: 0, ok: result === 'confirmed', note: result ?? 'uncertain' });
  if (result === 'confirmed' && state.kind === 'FOOD') {
    run.hold = 'confirmed';
  } else if (result === 'conflict' && state.kind === 'SEAT_MAP') {
    run.hold = 'conflict';
    const known = new Set(run.rejectedSeatIds);
    for (const id of run.suggestedSeats) {
      if (!known.has(id)) {
        run.rejectedSeatIds.push(id);
        known.add(id);
      }
    }
  } else {
    reconcile(run, 'Reservation status uncertain. Verify the original attempt before retrying.');
  }
}

export interface AdvanceOptions {
  autoAdvanceLive?: boolean;
  autoAcceptTermsLive?: boolean;
  autoContinueContactLive?: boolean;
}

function liveScreeningMatches(run: RunRecord, state: PageStateSnapshot): boolean {
  const show = run.matchedShow;
  const route = state.screeningId;
  if (!show || !route || !run.confirmedShowId) return false;
  if (run.liveRoute && route !== run.liveRoute) return false;
  if (show.id.includes('/seat-layout/') && show.id !== route) return false;
  const parts = route.match(/\/seat-layout\/([^/]+)\/([^/]+)\/([^/]+)\/(\d{8})\/?$/i);
  if (!parts || (show.movieId && parts[1] !== show.movieId) ||
      (show.venueId && parts[2] !== show.venueId) ||
      (show.date && parts[4] !== show.date.replaceAll('-', ''))) return false;
  if (/^\d+$/.test(show.id) && parts[3] !== show.id) return false;
  run.liveRoute = route;
  return true;
}

function matchesOrder(run: RunRecord, summary: NonNullable<PageStateSnapshot['checkout']>): boolean {
  const show = run.matchedShow;
  const route = run.liveRoute?.match(/\/seat-layout\/([^/]+)\/([^/]+)\//);
  if (!route || !show || !run.liveGroup) return false;
  return (!summary.showTitle || filmTitle(summary.showTitle) === filmTitle(show.title)) &&
    (!summary.movieId || summary.movieId === route[1]) &&
    (!summary.venueId || summary.venueId === route[2]) &&
    (!summary.timeText || normalizeTimeToken(summary.timeText) === normalizeTimeToken(show.timeText)) &&
    (!summary.date || summary.date === show.date) &&
    (!summary.seatIds.length || sameSeatSet(summary.seatIds, run.liveGroup.seatIds)) &&
    (summary.subtotalPaise === null || summary.subtotalPaise === run.liveGroup.subtotalPaise);
}

function verifiedPayment(run: RunRecord, wish: BookingWish, summary: NonNullable<PageStateSnapshot['checkout']>): boolean {
  const group = run.liveGroup;
  if (!group || !summary.movieId || !summary.venueId || !run.actions?.includes(run.runId + '/proceed') || !matchesOrder(run, summary) ||
      !sameSeatSet(summary.seatIds, group.seatIds) || summary.quantity !== wish.quantity) return false;
  const total = summary.totalPaise;
  if (total === null || !Number.isSafeInteger(total) || total < group.subtotalPaise ||
      (summary.feesPaise !== null && total !== group.subtotalPaise + summary.feesPaise) ||
      (summary.expiresAtIso && !(Date.parse(summary.expiresAtIso) > Date.now()))) return false;
  return true;
}

// The worker serializes this decision and persists its action ID before the DOM can click.
export function advanceRun(
  run: RunRecord,
  wish: BookingWish,
  report: PageReport,
  auto: boolean,
  liveOpts: AdvanceOptions = {},
): string | undefined {
  const { state, events, request } = report;
  const simulator = run.mode === 'SIMULATOR';
  const liveAuto = !simulator && liveOpts.autoAdvanceLive === true;
  const liveAcceptTerms = liveAuto && liveOpts.autoAcceptTermsLive === true && run.liveConsent?.terms !== false;
  const submitted = run.actions?.includes(run.runId + '/proceed');
  const previousKind = run.pageKind;
  if (run.phase === 'PAUSED') return;
  if (!simulator && state.isLoading && state.kind === 'UNKNOWN') return;
  // After an on-site approval the modal can unmount to the old seat map,
  // followed by an empty SPA shell. Keep the approval boundary until the site
  // actually advances. Dismissing the modal must never resubmit the seat action.
  if (!simulator && submitted && run.phase === 'WAITING_USER') {
    if (['LOGIN', 'ACCESS_DENIED', 'RATE_LIMITED', 'WAITING_ROOM'].includes(state.kind)) {
      run.awaitingTerms = false;
    } else if (run.awaitingTerms && ['SEAT_MAP', 'UNKNOWN'].includes(state.kind)) {
      return;
    } else if ((run.awaitingTerms && ['CONFIRMING', 'FOOD', 'CONTACT', 'CHECKOUT'].includes(state.kind)) ||
        (previousKind === 'CONTACT' && ['CONTACT', 'CHECKOUT'].includes(state.kind))) {
      run.awaitingTerms = false;
      run.phase = 'RUNNING';
    }
  }
  const listing = state.kind === 'LISTING' || state.kind === 'SHOWTIMES';
  const bookingStep = ['QUANTITY', 'SEAT_MAP', 'CONFIRMING', 'FOOD', 'CHECKOUT'].includes(state.kind);
  const now = Date.now();
  if (run.approvalSinceMs && state.kind !== run.pageKind) {
    events.push({ runId: run.runId, stage: 'human_wait', timestampMs: now, durationMs: now - run.approvalSinceMs,
      bucket: 'human', ok: true, note: run.pageKind });
    delete run.approvalSinceMs;
  }
  if (simulator && bookingStep && (!run.matchedShow || state.screeningId !== run.confirmedShowId)) {
    reconcile(run, 'Unexpected screening. Check the original booking tab.');
    run.version++;
    return;
  }
  if (simulator && run.hold === 'pending' && (bookingStep || listing || state.kind === 'UNKNOWN')) {
    observeHold(run, state, events);
    if (run.phase === 'RECONCILING') {
      run.version++;
      return;
    }
  }
  // A food or contact page alone is not independent proof of a reservation.
  if (!simulator && ['QUANTITY', 'SEAT_MAP', 'TERMS'].includes(state.kind) &&
      run.matchedShow && !liveScreeningMatches(run, state)) {
    if (hasReservationRisk(run)) reconcile(run, 'Screening changed during reservation. Verify this tab.');
    else {
      run.phase = 'WAITING_USER';
      run.statusMessage = 'The seat layout does not match the chosen screening.';
    }
    run.version++;
    return;
  }
  const subtotal = run.subtotalPaise;
  applyPageStateToRun(run, wish, state);
  if (listing) acceptListing(run, wish, report);
  // Pre-approved live cinema terms stay in RUNNING phase so the extension can click Accept once.
  if (state.kind === 'TERMS' && liveAcceptTerms && submitted && run.liveGroup && run.matchedShow) {
    run.phase = 'RUNNING';
    run.statusMessage = 'Pre-approved cinema terms detected — accepting once to reach checkout.';
  }
  if (!simulator && state.kind === 'TERMS') run.awaitingTerms = run.phase === 'WAITING_USER';
  if (state.kind === 'CONTACT') {
    const summary = state.checkout;
    if (summary && (!matchesOrder(run, summary) || (summary.quantity > 0 && summary.quantity !== wish.quantity) ||
        (wish.budgetPaise && summary.totalPaise !== null && summary.totalPaise > wish.budgetPaise))) {
      reconcile(run, 'Contact page order details do not match your booking or budget.');
      return;
    }
    if (!summary?.movieId || !summary.venueId || !submitted || !liveAuto || !liveOpts.autoContinueContactLive || !run.liveConsent?.contact ||
        !state.contactReady || run.phase !== 'RUNNING') {
      run.phase = 'WAITING_USER';
    } else {
      run.statusMessage = 'Continuing with the contact details already on the site.';
    }
  }
  if ((['TERMS', 'LOGIN', 'CONTACT'].includes(state.kind) && run.phase === 'WAITING_USER') || run.candidateShows.length) {
    run.approvalSinceMs ??= now;
  }
  if (state.kind === 'CHECKOUT') {
    if (simulator && (subtotal !== run.subtotalPaise || !run.actions?.includes(run.runId + '/food') ||
        state.actionId !== run.actions?.slice().reverse().find(id => id.includes('/seats/')))) {
      reconcile(run, 'Checkout differs from the reserved group. Verify the original order.');
    }
    if (!simulator && run.handoffReady) {
      events.push({ runId: run.runId, stage: 'payment_ready', timestampMs: now,
        durationMs: now - (run.eventAtMs ?? now), bucket: 'external', ok: true });
    }
    const checkout = events.find(e => e.stage === 'checkout_ready');
    if (checkout) {
      checkout.ok = !!run.handoffReady;
      if (run.eventAtMs) events.push({ ...checkout, stage: 'event_to_checkout', bucket: 'external',
        durationMs: checkout.timestampMs - run.eventAtMs });
    }
    return;
  }
  if (run.phase !== 'RUNNING' || !run.matchedShow || !run.confirmedShowId) return;
  const actions = run.actions ??= [];
  let step: string | undefined;
  if (listing && (simulator || !state.isLoading) && ((simulator && auto) || liveAuto || request === 'SELECT_SHOW')) {
    step = 'show';
  } else if (state.kind === 'QUANTITY' && ((simulator && auto) || liveAuto) && actions.includes(run.runId + '/show')) {
    if (!simulator && state.quantitySelected === wish.quantity) {
      if (!state.quantityReady) return;
      step = 'confirm_quantity';
    } else step = 'quantity';
  } else if (state.kind === 'SEAT_MAP' && ((simulator && auto) || liveAuto || request === 'ACCEPT_SUGGESTION')) {
    if (state.isLoading) return;
    if (!simulator && (submitted || !actions.includes(run.runId + '/confirm_quantity') ||
        (state.quantitySelected != null && state.quantitySelected !== wish.quantity))) return;
    if (!simulator && liveAuto && state.pickerStep && !run.liveGroup) {
      step = 'picker/' + encodeURIComponent(state.pickerStep);
    } else if (!simulator && liveAuto && !run.liveGroup && !state.ranking && state.hasAccessibleSeatPicker && !actions.includes(run.runId + '/open_accessible')) {
      if (!liveScreeningMatches(run, state)) return;
      step = 'open_accessible';
    } else {
      const group = state.ranking;
      if (!group || group.seatIds.length !== wish.quantity || new Set(group.seatIds).size !== wish.quantity ||
          group.seatIds.some(id => run.rejectedSeatIds.includes(id)) ||
          !Number.isSafeInteger(group.subtotalPaise) || group.subtotalPaise <= 0 ||
          wish.budgetPaise > 0 && group.subtotalPaise > wish.budgetPaise ||
          state.selectedSeatIds.some(id => !group.seatIds.includes(id))) return;
      if (simulator && (!actions.includes(run.runId + '/quantity') || state.quantitySelected !== wish.quantity)) return;
      if (simulator) step = 'seats/' + run.rejectedSeatIds.length;
      else {
        // Pin the offer across asynchronous selection renders. Never substitute another
        // group or price while processing the browser's response to our own clicks.
        run.liveGroup ??= { seatIds: group.seatIds, subtotalPaise: group.subtotalPaise };
        if (!sameSeatSet(group.seatIds, run.liveGroup.seatIds) || group.subtotalPaise !== run.liveGroup.subtotalPaise) {
          run.phase = 'WAITING_USER';
          run.statusMessage = 'Seat selection or price changed. Check the original map.';
          return;
        }
        const remaining = group.seatIds.filter(id => !state.selectedSeatIds.includes(id));
        if (remaining.length) step = 'select/' + encodeURIComponent(remaining[0]);
        else if (state.proceedReady && sameSeatSet(state.selectedSeatIds, group.seatIds)) step = 'proceed';
      }
    }
  } else if (state.kind === 'TERMS' && liveAcceptTerms && state.hasTermsModal) {
    if (!submitted || !run.liveGroup) return;
    step = 'terms';
  } else if (state.kind === 'CONTACT' && state.contactReady && submitted) {
    step = 'contact';
  } else if (state.kind === 'FOOD' && state.hasFoodSkip && ((simulator && auto) || liveAuto || request === 'SKIP_FOOD')) {
    if (simulator ? run.hold !== 'confirmed' : !submitted) return;
    step = 'food';
  }
  if (!step) return;
  const action = run.runId + '/' + step;
  if (actions.includes(action)) return;
  actions.push(action);
  if ((simulator && step.startsWith('seats/')) || (!simulator && step === 'proceed')) {
    run.hold = 'pending';
  }
  return action;
}
