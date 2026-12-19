import { parseRupeeTextToPaise } from '../shared/format';
import type {
  BookingWish,
  CheckoutSummary,
  NormalizedSeat,
  PageKind,
  PageStateSnapshot,
  ShowCandidate,
} from '../shared/types';
import type { PlatformAdapter } from './types';

const TIME_REGEX = /\b(?:0?[1-9]|1[0-2]):[0-5]\d\s?(?:AM|PM)\b/i;

function readExplicitPrice(text: string): number | null {
  const amount = text.match(/(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d{1,2})?/i);
  return amount ? parseRupeeTextToPaise(amount[0]) : null;
}

const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

function getModalTextSample(doc: Document): string {
  const dialogs = doc.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]');
  if (dialogs.length === 0) return '';
  const parts: string[] = [];
  for (let i = 0; i < dialogs.length; i++) {
    const dlg = dialogs[i];
    if (dlg.getClientRects().length === 0) continue;
    const txt = (dlg.textContent ?? '').trim();
    if (txt) parts.push(txt.slice(0, 2000));
  }
  return parts.join(' ');
}

function getBodySample(doc: Document): string {
  // Read visible dialog/portal text FIRST (modals mount at the bottom of <body>,
  // often beyond the 16,000-char prefix of a rendered seat map grid).
  const body = doc.body;
  if (!body) return '';
  const banner = doc.getElementById('bmw-ext-status-banner');
  const modalSample = getModalTextSample(doc);
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (IGNORED_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      if (banner && (parent === banner || banner.contains(parent))) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const chunks: string[] = modalSample ? [modalSample] : [];
  let total = modalSample.length;
  let current = walker.nextNode();
  while (current && total < 16000) {
    const val = current.nodeValue;
    if (val) {
      const trimmed = val.trim();
      if (trimmed) {
        chunks.push(trimmed);
        total += trimmed.length + 1;
      }
    }
    current = walker.nextNode();
  }
  return chunks.join(' ');
}

function findOverlayContainer(doc: Document, buttonRegex: RegExp, headingRegex: RegExp): HTMLElement | null {
  const buttons = doc.querySelectorAll<HTMLElement>('button, a, [role="button"]');
  for (const btn of buttons) {
    const txt = (btn.getAttribute('aria-label') || btn.textContent || '').trim();
    if (!txt || !buttonRegex.test(txt) || !usable(btn)) continue;
    let node: HTMLElement | null = btn.parentElement;
    for (let depth = 0; node && node !== doc.body && depth < 10; depth++, node = node.parentElement) {
      const nodeText = node.textContent ?? '';
      if (nodeText.length > 4000) break;
      if (headingRegex.test(nodeText)) return node;
    }
  }
  return null;
}

function findQuantityModal(doc: Document): HTMLElement | null {
  return findOverlayContainer(doc, /^select seats$/i, /how many seats/i);
}

function findTermsModal(doc: Document): HTMLElement | null {
  const dialogs = doc.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]');
  for (const dlg of dialogs) {
    if (/terms\s*(&|and)\s*conditions/i.test(dlg.textContent ?? '') && dlg.getClientRects().length > 0) {
      return dlg;
    }
  }
  return findOverlayContainer(doc, /^(accept|agree|i agree)$/i, /terms\s*(&|and)\s*conditions/i);
}

function classifyBmsPage(doc: Document, url: URL, bodyText: string): PageKind {
  const path = url.pathname.toLowerCase();

  if (/you have been blocked|access denied|attention required.*cloudflare|verify you are human|captcha|turnstile/i.test(bodyText)) {
    return 'ACCESS_DENIED';
  }
  if (/too many requests|rate limit|please wait a few minutes/i.test(bodyText)) {
    return 'RATE_LIMITED';
  }
  if (/waiting room|you are in.*queue|queue position/i.test(bodyText)) {
    return 'WAITING_ROOM';
  }
  if (/continue with google|continue with email|verify otp/i.test(bodyText)) return 'LOGIN';
  if (contactFields(doc)) return 'CONTACT';
  if (/order-summary|payment/.test(path) && paymentControls(doc).length) return 'CHECKOUT';
  if (/order-summary|payment/.test(path) && /contact details/i.test(bodyText)) return 'CONTACT';
  if (/confirming your seats/i.test(bodyText)) {
    return 'CONFIRMING';
  }
  // Detect portal modals directly by button + ancestor heading (works even if mounted past 16k chars without role="dialog").
  if (findTermsAcceptButton(doc)) {
    return 'TERMS';
  }
  if (/grab a bite|food\s*&\s*beverages|popcorn|ticket\(s\)\s*price/i.test(bodyText) && findButtonByText(doc, /^skip$/i)) {
    return 'FOOD';
  }
  if (/how many seats/i.test(bodyText) || findQuantityModal(doc)) {
    return 'QUANTITY';
  }
  if (path.includes('/seat-layout') || /select seats/i.test(bodyText) || doc.querySelector('[data-seat], [aria-label*="Seat "]')) {
    return 'SEAT_MAP';
  }
  if (/sign in|continue with google|continue with email|verify otp/i.test(bodyText) && !TIME_REGEX.test(bodyText)) {
    return 'LOGIN';
  }
  if (path.includes('/buytickets') || TIME_REGEX.test(bodyText)) {
    return 'LISTING';
  }
  return 'UNKNOWN';
}

function findButtonByText(doc: Document, regex: RegExp, scope: ParentNode = doc): HTMLElement | null {
  const candidates = scope.querySelectorAll<HTMLElement>('button, a, [role="button"], li[role="option"]');
  for (const el of candidates) {
    const txt = (el.getAttribute('aria-label') || el.textContent || '').trim();
    if (txt && regex.test(txt) && usable(el)) {
      return el;
    }
  }
  return null;
}

function findTermsAcceptButton(doc: Document): HTMLElement | null {
  const modal = findTermsModal(doc);
  if (!modal) return null;
  return findButtonByText(doc, /^(accept|agree|i agree)$/i, modal);
}

function findQuantityDialog(doc: Document): ParentNode {
  const dialogs = doc.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]');
  for (const dlg of dialogs) {
    if (/how many seats/i.test(dlg.textContent ?? '') && dlg.getClientRects().length > 0) {
      return dlg;
    }
  }
  return findQuantityModal(doc) ?? doc;
}

function readBmsQuantitySelected(bodyText: string): number | null {
  const m = bodyText.match(/\b(10|[1-9])\s+tickets?\b/i);
  return m ? Number(m[1]) : null;
}

function readBmsVenueFromUrl(url: URL, doc: Document): string {
  const h1 = doc.querySelector('h1')?.textContent?.trim();
  if (h1) return h1;
  const parts = url.pathname.split('/').filter(Boolean);
  const cinemasIdx = parts.indexOf('cinemas');
  if (cinemasIdx >= 0 && parts[cinemasIdx + 2]) {
    return parts[cinemasIdx + 2].replace(/-/g, ' ');
  }
  return '';
}

function cityFromListing(url: URL): string {
  const parts = url.pathname.split('/').filter(Boolean);
  const city = parts[1];
  return city ? decodeURIComponent(city).replace(/-/g, ' ') : '';
}

function readVenueIdFromUrl(url: URL): string | undefined {
  const parts = url.pathname.split('/').filter(Boolean);
  const btIdx = parts.indexOf('buytickets');
  if (btIdx >= 0 && parts[btIdx + 1] && /^[A-Z0-9]{3,8}$/i.test(parts[btIdx + 1])) {
    return parts[btIdx + 1].toUpperCase();
  }
  const slIdx = Math.max(parts.indexOf('seat-layout'), parts.indexOf('order-summary'));
  if (slIdx >= 0 && parts[slIdx + 2] && /^[A-Z0-9]{3,8}$/i.test(parts[slIdx + 2])) {
    return parts[slIdx + 2].toUpperCase();
  }
  return undefined;
}

function readBmsShows(doc: Document, url: URL, venue: string, venueId?: string): ShowCandidate[] {
  const shows: ShowCandidate[] = [];
  const elements = doc.querySelectorAll<HTMLElement>(
    'a[href*="seat-layout"], [data-showtime], button, [role="button"]',
  );
  const occurrences = new Map<string, number>();
  for (const el of elements) {
    const text = (el.getAttribute('aria-label') || el.textContent || '').trim();
    if (!text || text.length > 96 || !visible(el)) continue;
    const m = text.match(TIME_REGEX);
    if (!m) continue;
    // Skip duplicate nested elements
    if (el.querySelector('a[href*="seat-layout"], button')) continue;
    const timeText = m[0].replace(/\s+/g, ' ').toUpperCase();
    // The cinema listing contains separate rows for each movie and language/format.
    // Resolve a unique film link in the nearest shared ancestor of the show button.
    let rowContainer = el.parentElement;
    let title = '';
    let movieId: string | undefined;
    for (let depth = 0; rowContainer && depth < 8; depth++, rowContainer = rowContainer.parentElement) {
      const links = Array.from(rowContainer.querySelectorAll<HTMLAnchorElement>('a[href*="/movies/"]'))
        .filter(link => /\/ET\d+(?:[/?#]|$)/.test(link.getAttribute('href') ?? ''));
      const titles = [...new Set(links.map(link => link.textContent?.trim()).filter(Boolean))];
      if (titles.length === 1) {
        title = (titles[0] ?? '').replace(/\s+\bBook\s*$/i, '').replace(/\s*\((?:U|A|U\/?A(?:\s*(?:7|13|16)\+)?)\)\s*$/i, '').trim();
        movieId = links[0]?.getAttribute('href')?.match(/\bET\d+\b/i)?.[0]?.toUpperCase();
        break;
      }
      if (titles.length > 1) break;
    }
    if (!title || !rowContainer || !movieId) continue;
    const containerText = (rowContainer.innerText || '').slice(0, 800).replace(/\s+/g, ' ');
    const formatMatch = containerText.match(/\b(IMAX 3D|IMAX 2D|IMAX|4DX|PCX|3D|2D|DOLBY ATMOS)\b/i);
    const langMatch = containerText.match(/\b(Telugu|English|Hindi|Tamil|Malayalam|Kannada)\b/i);
    const dateMatch = url.pathname.match(/\/(\d{4})(\d{2})(\d{2})\/?$/);
    const href = el.getAttribute('href');
    const fullHref = href && href.includes('/seat-layout/') ? new URL(href, url) : null;
    if (fullHref && fullHref.origin !== url.origin) continue;
    const route = fullHref ? fullHref.pathname : '';
    if (route) {
      const layout = route.match(/\/seat-layout\/([^/]+)\/([^/]+)\/[^/]+\/(\d{8})\/?$/);
      if (!layout || layout[1] !== movieId || (venueId && layout[2] !== venueId) ||
          (dateMatch && layout[3] !== dateMatch[0].replaceAll('/', ''))) continue;
    }
    const rawLabel = el.getAttribute('data-screen') || text.replace(TIME_REGEX, '').trim();
    const screenLabel = /^book$/i.test(rawLabel) ? '' : rawLabel;
    const statusMatch = text.match(/\b(fast filling|almost full|sold out|awaiting|coming soon)\b/i);
    const identity = [title, timeText, langMatch?.[1], formatMatch?.[1], screenLabel].join('|');
    const occurrence = (occurrences.get(identity) ?? 0) + 1;
    occurrences.set(identity, occurrence);
    const id = route || el.getAttribute('data-showtime-id') || identity + '#' + occurrence;
    // Only write the attribute when absent/changed to avoid unnecessary style invalidation.
    if (el.getAttribute('data-bmw-live-show-key') !== id) {
      el.setAttribute('data-bmw-live-show-key', id);
    }
    const disabled =
      el.hasAttribute('disabled') ||
      el.getAttribute('aria-disabled') === 'true' ||
      /sold out|awaiting|coming soon|unavailable/i.test(text);
    shows.push({
      id,
      title,
      movieId,
      venue,
      venueId,
      city: cityFromListing(url),
      date: dateMatch ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}` : undefined,
      timeText,
      screenLabel,
      statusLabel: statusMatch?.[1],
      seatLayoutUrl: fullHref?.href,
      language: langMatch?.[1],
      format: formatMatch?.[1],
      available: !disabled,
      soldOut: /sold out/i.test(text),
      selectorKey: id,
    });
  }
  return shows;
}

function readBmsSeats(doc: Document): NormalizedSeat[] {
  const seats: NormalizedSeat[] = [];
  const categorySelect = doc.querySelector<HTMLSelectElement>('select[aria-label*="category" i]');
  const categoryText = categorySelect?.selectedOptions[0]?.textContent ?? '';
  const selectedRow = doc.querySelector<HTMLSelectElement>('select[aria-label*="row" i]');
  const expectedRow = selectedRow && visible(selectedRow) ?
    selectedRow.selectedOptions[0]?.text.trim().match(/^(?:(?:.+\s+)?row\s+)?([a-z]{1,3})$/i)?.[1]?.toUpperCase() : undefined;
  // Support accessible seat controls (e.g. aria-label="Executive H04 ₹295 available")
  const nodes = doc.querySelectorAll<HTMLElement>('[data-seat], [aria-label*="seat" i], button[id^="A_"], button[id^="B_"]');
  nodes.forEach((el) => {
    if (!visible(el)) return;
    const label = el.getAttribute('aria-label') || el.textContent || '';
    const accessibleMatch = label.match(/\bseat\s+(\d{1,2})\s+in row\s+([A-Z]{1,2})\b/i);
    const seatMatch = label.match(/\b([A-Z]{1,2})\s*-?\s*(\d{1,2})\b/i);
    if (!accessibleMatch && !seatMatch) return;
    const row = (accessibleMatch?.[2] ?? seatMatch![1]).toUpperCase();
    if (expectedRow && expectedRow !== row) return; // previous row during an async render
    const numStr = accessibleMatch?.[1] ?? seatMatch![2];
    const ordinal = Number(numStr);
    const id = `${row}${numStr}`;
    const unavailable =
      el.hasAttribute('disabled') ||
      el.getAttribute('aria-disabled') === 'true' ||
      /sold|booked|unavailable|blocked/i.test(label);
    const selected = el.matches('[aria-pressed="true"],[aria-selected="true"],[aria-checked="true"]') ||
      (/\b(?:selected|deselect|unselect)\b/i.test(label) && !/\bnot selected\b/i.test(label));
    const pricePaise = readExplicitPrice(label) ?? readExplicitPrice(categoryText);
    const catMatch = `${label} ${categoryText}`.match(/\b(Recliner|Executive|Club|Gold|Silver|Prime|Classic|Royal|Loungers?|Platinum|PCX)\b/i);
    if (pricePaise === null || !catMatch) return;
    const explicitlyAvailable = /\bselect seat\b|\bavailable\b/i.test(label) || selected;
    if (el.getAttribute('data-bmw-live-seat-key') !== id) {
      el.setAttribute('data-bmw-live-seat-key', id);
    }
    seats.push({
      id,
      row,
      ordinal,
      category: catMatch[1],
      pricePaise,
      available: !unavailable && explicitlyAvailable,
      selected,
      aisleAfter: el.dataset.aisleAfter === 'true' || el.nextElementSibling?.matches('[data-aisle], .aisle'),
      section: el.closest<HTMLElement>('[data-section]')?.dataset.section,
      selectorKey: id,
    });
  });
  return seats;
}

function readBmsCheckout(doc: Document, url: URL, bodyText: string, venue: string): CheckoutSummary {
  const totalMatch = bodyText.match(/\b(?:amount payable|grand total|total payable|total amount|you pay)\s*[:]?\s*((?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?)/i);
  const amountPaise = totalMatch ? readExplicitPrice(totalMatch[1]) :
    readExplicitPrice(bodyText.match(/(?<!sub )\btotal\s*:?\s*(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/i)?.[0] ?? '');
  const timeMatch = bodyText.match(TIME_REGEX);
  const seatText = bodyText.match(/(?:(?:seats?|tickets?)\s*[:#]\s*|(?:gold|silver|executive|recliner|classic|club|prime)\s*[-:]?\s+)((?:[A-Z]{1,2}\s*-?\s*\d{1,2})(?:\s*[,/]\s*[A-Z]{1,2}\s*-?\s*\d{1,2})*)/i)?.[1] ?? '';
  const uniqueSeats = [...new Set((seatText.match(/[A-Z]{1,2}\s*-?\s*\d{1,2}/gi) ?? []).map(s => s.replace(/[\s-]/g, '').toUpperCase()))];
  const expiry = doc.querySelector<HTMLTimeElement>('time[datetime][aria-label*="expir" i], [data-hold-expiry] time[datetime]')?.dateTime;
  return {
    showTitle: doc.querySelector('[data-movie-title]')?.textContent?.trim() ?? '',
    venue,
    timeText: timeMatch?.[0] ?? '',
    seatIds: uniqueSeats,
    quantity: Number(bodyText.match(/\b(\d+)\s+tickets?\b/i)?.[1] ?? uniqueSeats.length),
    subtotalPaise: readExplicitPrice(bodyText.match(/\b(?:sub\s?total|ticket price)\s*:?\s*(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/i)?.[0] ?? ''),
    feesPaise: readExplicitPrice(bodyText.match(/(?:convenience fee|booking fee|fees?)\s*[:]?\s*(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/i)?.[0] ?? ''),
    totalPaise: amountPaise,
    feesIncluded: amountPaise !== null,
    expiresAtIso: expiry && Number.isFinite(Date.parse(expiry)) ? new Date(expiry).toISOString() : null,
    orderSummaryUrl: url.href,
    movieId: url.pathname.match(/\bET\d+\b/i)?.[0]?.toUpperCase(),
    venueId: readVenueIdFromUrl(url),
    date: bodyText.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0],
  };
}

function contactFields(doc: Document): [HTMLInputElement, HTMLInputElement] | null {
  const email = doc.querySelector<HTMLInputElement>('input[type="email"], input[name*="email" i], input[autocomplete="email"]');
  const phone = doc.querySelector<HTMLInputElement>('input[type="tel"], input[name*="phone" i], input[name*="mobile" i], input[autocomplete="tel"]');
  return email && phone && visible(email) && visible(phone) ? [email, phone] : null;
}
function visible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).display !== 'none';
}
function paymentControls(doc: Document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>('input[type="radio"], button, [role="radio"], [role="button"]')).filter(el => {
    const label = el.getAttribute('aria-label') || el.closest('label')?.textContent || el.textContent || '';
    return /\b(upi|credit card|debit card|net banking|wallet|paytm)\b/i.test(label) && visible(el) && !el.matches(':disabled, [aria-disabled="true"]');
  });
}
function selectedQuantity(doc: Document): number | null {
  const dialog = findQuantityDialog(doc);
  const nodes = dialog.querySelectorAll<HTMLElement>('[aria-pressed="true"], [aria-selected="true"], input:checked, .selected, .active');
  for (const node of nodes) {
    const text = node instanceof HTMLInputElement ? node.value : node.textContent ?? '';
    if (/^(?:10|[1-9])(?:\s+tickets?)?$/i.test(text.trim())) return parseInt(text, 10);
  }
  const slider = dialog.querySelector<HTMLInputElement>('input[type="range"]');
  return slider && visible(slider) ? Number(slider.value) : null;
}
function seatPay(doc: Document, seats: NormalizedSeat[]): HTMLElement | null {
  const selected = seats.filter(s => s.selected);
  if (!selected.length) return null;
  // AMB renders identical Pay buttons on the grid and the accessible
  // overlay. Only the overlay's own control may act on its selected seats.
  let scope: ParentNode = doc;
  const picker = doc.querySelector<HTMLSelectElement>('select[aria-label*="category" i]');
  if (picker && visible(picker)) {
    const region = doc.querySelector<HTMLElement>('[aria-label="Proceed to pay for selected seats" i]');
    if (region && visible(region)) scope = region;
    else {
      let node = picker.parentElement;
      while (node && node !== doc.body) {
        if (node.querySelector('[data-bmw-live-seat-key]') && findButtonByText(doc, /^pay\s*(?:₹|rs\.?|inr)/i, node)) {
          scope = node;
          break;
        }
        node = node.parentElement;
      }
    }
  }
  const buttons = Array.from(scope.querySelectorAll<HTMLElement>('button, a, [role="button"]')).filter(el =>
    /^pay\s*(?:₹|rs\.?|inr)\s*[\d,.]+$/i.test((el.textContent || '').trim()) && usable(el));
  if (buttons.length !== 1) return null;
  return readExplicitPrice(buttons[0].textContent || '') === selected.reduce((n, s) => n + s.pricePaise, 0) ? buttons[0] : null;
}
function contactContinueButton(doc: Document): HTMLElement | null {
  const fields = contactFields(doc);
  if (!fields) return null;
  const [email, phone] = fields;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()) ||
      !/^(?:\+?91)?[6-9]\d{9}$/.test(phone.value.replace(/[\s()-]/g, '')) ||
      !email.validity.valid || !phone.validity.valid || email.disabled || phone.disabled) return null;
  // The official contact page labels the action Submit. Only allow that generic
  // label inside the exact contact form, with no payment or login controls.
  if (paymentControls(doc).length || doc.querySelector('input[type="password"],input[autocomplete^="cc-"],input[autocomplete="one-time-code"]')) return null;
  let scope = email.parentElement;
  while (scope && scope !== doc.body) {
    if (scope.contains(phone)) {
      const buttons = Array.from(scope.querySelectorAll<HTMLElement>('button, [role="button"]')).filter(el =>
        /^(continue|proceed|submit)$/i.test((el.textContent || '').trim()) && usable(el));
      if (buttons.length > 1) return null;
      if (buttons.length === 1) {
        const submit = /^submit$/i.test((buttons[0].textContent ?? '').trim());
        return !submit || /contact details/i.test(scope.textContent ?? '') ? buttons[0] : null;
      }
    }
    scope = scope.parentElement;
  }
  return null;
}

function pickerStep(doc: Document, wish?: BookingWish): string | undefined {
  if (!wish) return undefined;
  const category = doc.querySelector<HTMLSelectElement>('select[aria-label*="category" i]');
  if (category && visible(category) && !category.disabled) {
    const choices = Array.from(category.options).filter(option => {
      const price = readExplicitPrice(option.text);
      return !option.disabled && !!option.value && !/^select\b/i.test(option.text.trim()) &&
        (!wish.budgetPaise || price === null || price * wish.quantity <= wish.budgetPaise);
    });
    const preferred = wish.preferredCategories.map(name => choices.find(option =>
      option.text.split(/(?:₹|rs\.?|inr)/i)[0].replace(/\s*[-–(]?\s*$/, '').toLowerCase() === name.toLowerCase() ||
      option.value.toLowerCase() === name.toLowerCase())).find(Boolean);
    const fallback = !wish.preferredCategories.length || wish.allowFallbackCategories;
    const next = preferred ?? (fallback ? choices.find(o => o.selected) ?? choices[0] : undefined);
    if (next && next.value !== category.value) return 'category:' + next.value;
  }
  const row = doc.querySelector<HTMLSelectElement>('select[aria-label*="row" i]');
  if (!row || !visible(row) || row.disabled) return undefined;
  const rowName = (option: HTMLOptionElement) => option.text.trim().match(/^(?:(?:.+\s+)?row\s+)?([a-z]{1,3})$/i)?.[1]?.toUpperCase();
  const choices = Array.from(row.options).filter(o => !o.disabled && o.value && rowName(o));
  const requested = [...wish.preferredSeatIds.map(id => id.match(/^[A-Za-z]+/)?.[0]), ...wish.preferredRows];
  const preferred = requested.map(name => choices.find(o =>
    rowName(o) === name?.toUpperCase())).find(Boolean);
  const fallback = !wish.preferredRows.length || wish.allowFallbackRows;
  const next = preferred ?? (fallback ? choices[Math.floor(choices.length / 2)] : undefined);
  return next && next.value !== row.value ? 'row:' + next.value : undefined;
}

function usable(button: HTMLElement): boolean {
  if (!button.matches('button, a, [role="button"], li[role="option"]')) return false;
  if (button.matches(':disabled, [aria-disabled="true"]')) return false;
  if (button.getClientRects().length === 0) return false;
  return getComputedStyle(button).visibility === 'visible';
}

export const bookMyShowAdapter: PlatformAdapter = {
  id: 'bookmyshow',
  mode: 'LIVE_ASSIST',

  matchesUrl(url: URL): boolean {
    return url.hostname === 'in.bookmyshow.com' || url.hostname.endsWith('.bookmyshow.com');
  },

  readPageState(doc: Document, url: URL, wish?: BookingWish): PageStateSnapshot {
    const detectedAtMs = performance.now();
    const bodyText = getBodySample(doc);
    const kind = classifyBmsPage(doc, url, bodyText);
    const venue = readBmsVenueFromUrl(url, doc);
    const venueId = readVenueIdFromUrl(url);
    const shows = kind === 'LISTING' || kind === 'SHOWTIMES' ? readBmsShows(doc, url, venue, venueId) : [];
    const seats = kind === 'SEAT_MAP' ? readBmsSeats(doc) : [];
    const isLoading =
      ((kind === 'LISTING' || kind === 'SHOWTIMES') && doc.readyState !== 'complete') ||
      (kind === 'UNKNOWN' && (/order-summary|payment/.test(url.pathname) || !bodyText.trim())) ||
      kind === 'SEAT_MAP' &&
      seats.length === 0 &&
      /please wait,?\s+while we load the seats|loading seats/i.test(bodyText);
    const layoutFingerprint =
      seats.length > 0
        ? `${seats.length}:${seats[0].id}:${seats[seats.length - 1].id}`
        : null;
    const selectedSeatIds: string[] = [];
    for (let i = 0; i < seats.length; i++) {
      if (seats[i].selected) selectedSeatIds.push(seats[i].id);
    }

    return {
      platform: 'bookmyshow',
      mode: 'LIVE_ASSIST',
      kind,
      origin: url.origin,
      url: url.href,
      title: doc.title,
      city: cityFromListing(url) || undefined,
      venue: venue || undefined,
      shows,
      seats,
      selectedSeatIds,
      quantitySelected: kind === 'QUANTITY' ? selectedQuantity(doc) : kind === 'SEAT_MAP' ? readBmsQuantitySelected(bodyText) : null,
      quantityReady: kind === 'QUANTITY' && selectedQuantity(doc) !== null && Boolean(findButtonByText(doc, /^select seats$/i, findQuantityDialog(doc))),
      proceedReady: kind === 'SEAT_MAP' && Boolean(seatPay(doc, seats)),
      contactReady: kind === 'CONTACT' && !!contactContinueButton(doc),
      pickerStep: kind === 'SEAT_MAP' ? pickerStep(doc, wish) : undefined,
      isLoading,
      layoutFingerprint,
      hasAccessibleSeatPicker: Boolean(findButtonByText(doc, /accessib(?:ility|le)(?:\s+seat)?/i)),
      hasTermsModal: kind === 'TERMS',
      hasFoodSkip: kind === 'FOOD' && Boolean(findButtonByText(doc, /^skip$/i)),
      checkout: kind === 'CHECKOUT' || kind === 'CONTACT' ? readBmsCheckout(doc, url, bodyText, venue) : null,
      screeningId: url.pathname.includes('/seat-layout/') ? url.pathname : undefined,
      detectedAtMs,
    };
  },

  selectShow(doc: Document, showId: string): boolean {
    const matches = doc.querySelectorAll<HTMLElement>(`[data-bmw-live-show-key="${CSS.escape(showId)}"]`);
    const button = matches[0];
    if (matches.length !== 1 || !usable(button) || button.closest('a[target="_blank"]')) return false;
    button.click();
    return true;
  },

  selectQuantity(doc: Document, quantity: number): boolean {
    const dialog = findQuantityDialog(doc);
    const qtyPattern = new RegExp(`^${quantity}(?:\\s+tickets?)?$`, 'i');
    let qtyEl = findButtonByText(doc, qtyPattern, dialog);
    // BMS sometimes renders quantity pills as clickable <li>/<span>/<div> inside the modal.
    if (!qtyEl && dialog !== doc) {
      const candidates = dialog.querySelectorAll<HTMLElement>('li, span, div, label');
      for (const el of candidates) {
        if (el.children.length === 0 && qtyPattern.test((el.textContent ?? '').trim()) && el.getClientRects().length > 0) {
          qtyEl = el;
          break;
        }
      }
    }
    const slider = dialog.querySelector<HTMLInputElement>('input[type="range"]');
    if (qtyEl) {
      qtyEl.click();
    } else if (slider) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(slider, String(quantity));
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      return false;
    }
    return true;
  },

  confirmQuantity(doc: Document, quantity: number): boolean {
    if (selectedQuantity(doc) !== quantity) return false;
    const btn = findButtonByText(doc, /^select seats$/i, findQuantityDialog(doc));
    if (!btn) return false;
    btn.click();
    return true;
  },

  adjustPicker(doc: Document, step: string): boolean {
    const kind = step.slice(0, step.indexOf(':'));
    const value = step.slice(kind.length + 1);
    if (!value || !/^(category|row)$/.test(kind)) return false;
    const select = doc.querySelector<HTMLSelectElement>(`select[aria-label*="${kind}" i]`);
    if (!select || !visible(select) || select.disabled) return false;
    const option = Array.from(select.options).find(o => !o.disabled && (o.value === value || o.text.trim().toLowerCase() === value.toLowerCase()));
    if (!option || select.value === option.value) return false;
    select.value = option.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  },

  continueContact(doc: Document): boolean {
    const button = contactContinueButton(doc);
    if (!button) return false;
    button.click();
    return true;
  },

  openAccessibleSeats(doc: Document): boolean {
    const btn = findButtonByText(doc, /accessib(?:ility|le)(?:\s+seat)?/i);
    if (!btn) return false;
    btn.click();
    return true;
  },

  selectSeats(doc: Document, seatIds: string[]): boolean {
    for (const id of seatIds) {
      const matches = doc.querySelectorAll<HTMLElement>(`[data-bmw-live-seat-key="${CSS.escape(id)}"]`);
      const button = matches[0];
      if (matches.length !== 1 || !usable(button)) return false;
      if (button.getAttribute('aria-pressed') !== 'true' && !/\bselected\b/i.test(button.getAttribute('aria-label') || '')) {
        button.click();
      }
    }
    return true;
  },

  proceedFromSeatMap(doc: Document): boolean {
    const btn = seatPay(doc, readBmsSeats(doc));
    if (!btn) return false;
    btn.click();
    return true;
  },

  acceptTerms(doc: Document): boolean {
    const btn = findTermsAcceptButton(doc);
    if (!btn) return false;
    btn.click();
    return true;
  },

  skipFood(doc: Document): boolean {
    const btn = findButtonByText(doc, /^skip$/i);
    if (!btn) return false;
    btn.click();
    return true;
  },

  findShowElement(doc: Document, show: ShowCandidate): HTMLElement | null {
    return doc.querySelector<HTMLElement>(`[data-bmw-live-show-key="${CSS.escape(show.selectorKey)}"]`);
  },

  findSeatElement(doc: Document, seatId: string): HTMLElement | null {
    return doc.querySelector<HTMLElement>(`[data-bmw-live-seat-key="${CSS.escape(seatId)}"]`);
  },
};
