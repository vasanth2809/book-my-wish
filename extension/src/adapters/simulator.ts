import { parseRupeeTextToPaise } from '../shared/format';
import type {
  CheckoutSummary,
  NormalizedSeat,
  PageKind,
  PageStateSnapshot,
  ShowCandidate,
} from '../shared/types';
import type { PlatformAdapter } from './types';

function readText(el: Element | null | undefined): string {
  return (el?.textContent ?? '').trim();
}

function parseShows(doc: Document): ShowCandidate[] {
  const nodes = doc.querySelectorAll<HTMLElement>('[data-bmw-show-id]');
  const shows: ShowCandidate[] = [];
  nodes.forEach((el) => {
    const id = el.dataset.bmwShowId ?? '';
    if (!id) return;
    const priceAttr = el.dataset.bmwPricePaise;
    shows.push({
      id,
      title: el.dataset.bmwTitle ?? readText(el.querySelector('[data-bmw-field="title"]')),
      venue: el.dataset.bmwVenue ?? '',
      branch: el.dataset.bmwBranch ?? '',
      city: el.dataset.bmwCity ?? 'Hyderabad',
      date: el.dataset.bmwDate ?? '',
      timeText: el.dataset.bmwTime ?? readText(el),
      screenLabel: el.dataset.bmwScreen ?? '',
      language: el.dataset.bmwLanguage ?? '',
      format: el.dataset.bmwFormat ?? '',
      priceFromPaise: priceAttr ? Number(priceAttr) : null,
      available: el.dataset.bmwAvailable !== 'false' && el.getAttribute('aria-disabled') !== 'true',
      soldOut: el.dataset.bmwSoldOut === 'true',
      selectorKey: id,
    });
  });
  return shows;
}

function parseSeats(doc: Document): { seats: NormalizedSeat[]; selectedSeatIds: string[] } {
  const nodes = doc.querySelectorAll<HTMLElement>('[data-bmw-seat-id]');
  const seats: NormalizedSeat[] = new Array(nodes.length);
  const selectedSeatIds: string[] = [];
  let writeIdx = 0;
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const rawId = el.dataset.bmwSeatId;
    if (!rawId) continue;
    const id = rawId.toUpperCase();
    const row = el.dataset.bmwRow
      ? el.dataset.bmwRow.toUpperCase()
      : (id.match(/^[A-Z]+/)?.[0] ?? '');
    const ordinal = el.dataset.bmwOrdinal
      ? Number(el.dataset.bmwOrdinal)
      : Number(id.match(/(\d+)$/)?.[1] ?? 0);
    const pricePaise = el.dataset.bmwPricePaise
      ? Number(el.dataset.bmwPricePaise)
      : (parseRupeeTextToPaise(el.dataset.bmwPrice ?? '') ?? 0);
    const available = el.dataset.bmwAvailable === 'true' && !el.hasAttribute('disabled');
    const selected =
      el.dataset.bmwSelected === 'true' || el.getAttribute('aria-pressed') === 'true';
    if (selected) selectedSeatIds.push(id);
    seats[writeIdx++] = {
      id,
      row,
      ordinal,
      category: el.dataset.bmwCategory ?? 'Standard',
      pricePaise,
      available,
      selected,
      section: el.dataset.bmwSection ?? 'main',
      aisleAfter: el.dataset.bmwAisleAfter === 'true',
      selectorKey: id,
    };
  }
  seats.length = writeIdx;
  return { seats, selectedSeatIds };
}

function parseCheckout(doc: Document): CheckoutSummary | null {
  const root = doc.querySelector<HTMLElement>('[data-bmw-checkout]');
  if (!root) return null;
  const seatList = (root.dataset.bmwSeats ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const subtotalPaise = root.dataset.bmwSubtotalPaise ? Number(root.dataset.bmwSubtotalPaise) : null;
  const feesPaise = root.dataset.bmwFeesPaise ? Number(root.dataset.bmwFeesPaise) : null;
  const totalPaise = root.dataset.bmwTotalPaise ? Number(root.dataset.bmwTotalPaise) : null;
  return {
    showTitle: root.dataset.bmwTitle ?? '',
    venue: root.dataset.bmwVenue ?? '',
    timeText: root.dataset.bmwTime ?? '',
    seatIds: seatList,
    quantity: Number(root.dataset.bmwQuantity ?? seatList.length) || seatList.length,
    subtotalPaise,
    feesPaise,
    totalPaise,
    feesIncluded: feesPaise !== null && totalPaise !== null,
    expiresAtIso: root.dataset.bmwExpiresAt || null,
    orderSummaryUrl: doc.location?.href ?? null,
  };
}

const VALID_PAGE_KINDS = new Set<string>([
  'UNKNOWN',
  'LISTING',
  'SHOWTIMES',
  'WAITING_ROOM',
  'LOGIN',
  'QUANTITY',
  'SEAT_MAP',
  'TERMS',
  'CONFIRMING',
  'FOOD',
  'CHECKOUT',
  'ACCESS_DENIED',
  'RATE_LIMITED',
]);

function classifySimulatorPage(metaEl: HTMLElement | null, url: URL): PageKind {
  const marker = metaEl?.dataset.bmwPage?.toUpperCase();
  if (marker && VALID_PAGE_KINDS.has(marker)) {
    return marker as PageKind;
  }
  const path = url.pathname.toLowerCase();
  if (path.includes('queue') || path.includes('waiting')) return 'WAITING_ROOM';
  if (path.includes('login')) return 'LOGIN';
  if (path.includes('denied') || path.includes('403')) return 'ACCESS_DENIED';
  if (path.includes('rate-limit') || path.includes('429')) return 'RATE_LIMITED';
  if (path.includes('checkout') || path.includes('order-summary')) return 'CHECKOUT';
  if (path.includes('food')) return 'FOOD';
  if (path.includes('terms')) return 'TERMS';
  if (path.includes('confirming')) return 'CONFIRMING';
  if (path.includes('seat')) return 'SEAT_MAP';
  if (path.includes('quantity')) return 'QUANTITY';
  if (path.includes('listing') || path.includes('buytickets')) return 'LISTING';
  return 'UNKNOWN';
}

export const simulatorAdapter: PlatformAdapter = {
  id: 'simulator',
  mode: 'SIMULATOR',

  matchesUrl(url: URL): boolean {
    return url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  },

  readPageState(doc: Document, url: URL): PageStateSnapshot {
    const detectedAtMs = performance.now();
    const metaEl = doc.querySelector<HTMLElement>('[data-bmw-page]');
    const kind = classifySimulatorPage(metaEl, url);
    const shows = kind === 'LISTING' || kind === 'SHOWTIMES' ? parseShows(doc) : [];
    const parsedSeats = kind === 'SEAT_MAP' ? parseSeats(doc) : { seats: [], selectedSeatIds: [] };
    const qtyAttr = metaEl?.dataset.bmwQuantitySelected;
    const retryAfterAttr = metaEl?.dataset.bmwRetryAfter;
    const httpStatusAttr = metaEl?.dataset.bmwHttpStatus;

    return {
      platform: 'simulator',
      mode: 'SIMULATOR',
      kind,
      origin: url.origin,
      url: url.href,
      title: doc.title,
      city: metaEl?.dataset.bmwCity ?? 'Hyderabad',
      venue: metaEl?.dataset.bmwVenue ?? undefined,
      showTitle: metaEl?.dataset.bmwTitle ?? undefined,
      showtime: metaEl?.dataset.bmwTime ?? undefined,
      date: metaEl?.dataset.bmwDate ?? undefined,
      language: metaEl?.dataset.bmwLanguage ?? undefined,
      format: metaEl?.dataset.bmwFormat ?? undefined,
      httpStatus: httpStatusAttr ? Number(httpStatusAttr) : null,
      retryAfterSeconds: retryAfterAttr ? Number(retryAfterAttr) : null,
      message: metaEl?.dataset.bmwMessage ?? (readText(doc.querySelector('[data-bmw-status]')) || undefined),
      shows,
      quantitySelected: qtyAttr ? Number(qtyAttr) : null,
      seats: parsedSeats.seats,
      selectedSeatIds: parsedSeats.selectedSeatIds,
      hasAccessibleSeatPicker: kind === 'SEAT_MAP' && Boolean(doc.querySelector('[data-bmw-accessible-seats]')),
      hasTermsModal: kind === 'TERMS' || Boolean(doc.querySelector('[data-bmw-terms-modal]')),
      hasFoodSkip: kind === 'FOOD' && Boolean(doc.querySelector('[data-bmw-skip-food]')),
      checkout: kind === 'CHECKOUT' ? parseCheckout(doc) : null,
      errorCode: metaEl?.dataset.bmwErrorCode ?? null,
      screeningId: metaEl?.dataset.bmwScreening,
      actionId: metaEl?.dataset.bmwAction,
      hold: metaEl?.dataset.bmwHold as PageStateSnapshot['hold'],
      detectedAtMs,
    };
  },

  selectShow(doc: Document, showId: string): boolean {
    const el = doc.querySelector<HTMLElement>(`[data-bmw-show-id="${CSS.escape(showId)}"]`);
    if (!el || el.getAttribute('aria-disabled') === 'true') return false;
    el.click();
    return true;
  },

  selectQuantity(doc: Document, quantity: number): boolean {
    const btn = doc.querySelector<HTMLElement>(`[data-bmw-qty="${quantity}"]`);
    if (!btn) return false;
    btn.click();
    const confirm = doc.querySelector<HTMLElement>('[data-bmw-qty-confirm]');
    if (confirm) confirm.click();
    return true;
  },

  selectSeats(doc: Document, seatIds: string[]): boolean {
    if (seatIds.length === 0) return false;
    for (const id of seatIds) {
      const btn = doc.querySelector<HTMLElement>(`[data-bmw-seat-id="${CSS.escape(id)}"]`);
      if (!btn || btn.dataset.bmwAvailable !== 'true') return false;
      if (btn.dataset.bmwSelected !== 'true') {
        btn.click();
      }
    }
    return true;
  },

  proceedFromSeatMap(doc: Document, actionId: string): boolean {
    const btn = doc.querySelector<HTMLElement>('[data-bmw-proceed-seats]');
    if (!btn || btn.hasAttribute('disabled')) return false;
    btn.dataset.bmwAction = actionId;
    btn.click();
    return true;
  },

  skipFood(doc: Document): boolean {
    const btn = doc.querySelector<HTMLElement>('[data-bmw-skip-food]');
    if (!btn) return false;
    btn.click();
    return true;
  },

  findShowElement(doc: Document, show: ShowCandidate): HTMLElement | null {
    return doc.querySelector<HTMLElement>(`[data-bmw-show-id="${CSS.escape(show.selectorKey)}"]`);
  },

  findSeatElement(doc: Document, seatId: string): HTMLElement | null {
    return doc.querySelector<HTMLElement>(`[data-bmw-seat-id="${CSS.escape(seatId)}"]`);
  },
};
