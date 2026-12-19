"use strict";
(() => {
  // src/shared/format.ts
  function parseRupeeTextToPaise(text) {
    const match = text.replace(/,/g, "").match(/(?:₹|Rs\.?|INR)?\s*(\d+(?:\.\d{1,2})?)/i);
    if (!match) return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(value * 100);
  }
  function normalizeText(value) {
    return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  }
  function normalizeTimeToken(value) {
    const raw = (value ?? "").trim().toUpperCase().replace(/\./g, "");
    if (!raw) return "";
    const m12 = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
    if (m12) {
      let h = Number(m12[1]);
      const min = m12[2];
      if (h < 1 || h > 12 || Number(min) > 59) return "invalid";
      const ampm = m12[3];
      if (ampm === "PM" && h < 12) h += 12;
      if (ampm === "AM" && h === 12) h = 0;
      return `${String(h).padStart(2, "0")}:${min}`;
    }
    const m24 = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (m24) {
      if (Number(m24[1]) > 23 || Number(m24[2]) > 59) return "invalid";
      return `${String(Number(m24[1])).padStart(2, "0")}:${m24[2]}`;
    }
    return raw;
  }

  // src/adapters/bookmyshow.ts
  var TIME_REGEX = /\b(?:0?[1-9]|1[0-2]):[0-5]\d\s?(?:AM|PM)\b/i;
  function readExplicitPrice(text) {
    const amount = text.match(/(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d{1,2})?/i);
    return amount ? parseRupeeTextToPaise(amount[0]) : null;
  }
  var IGNORED_TAGS = /* @__PURE__ */ new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
  function getModalTextSample(doc) {
    const dialogs = doc.querySelectorAll('[role="dialog"], [aria-modal="true"]');
    if (dialogs.length === 0) return "";
    const parts = [];
    for (let i = 0; i < dialogs.length; i++) {
      const dlg = dialogs[i];
      if (dlg.getClientRects().length === 0) continue;
      const txt = (dlg.textContent ?? "").trim();
      if (txt) parts.push(txt.slice(0, 2e3));
    }
    return parts.join(" ");
  }
  function getBodySample(doc) {
    const body = doc.body;
    if (!body) return "";
    const banner = doc.getElementById("bmw-ext-status-banner");
    const modalSample = getModalTextSample(doc);
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (IGNORED_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (banner && (parent === banner || banner.contains(parent))) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const chunks = modalSample ? [modalSample] : [];
    let total = modalSample.length;
    let current = walker.nextNode();
    while (current && total < 16e3) {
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
    return chunks.join(" ");
  }
  function findOverlayContainer(doc, buttonRegex, headingRegex) {
    const buttons = doc.querySelectorAll('button, a, [role="button"]');
    for (const btn of buttons) {
      const txt = (btn.getAttribute("aria-label") || btn.textContent || "").trim();
      if (!txt || !buttonRegex.test(txt) || !usable(btn)) continue;
      let node = btn.parentElement;
      for (let depth = 0; node && node !== doc.body && depth < 10; depth++, node = node.parentElement) {
        const nodeText = node.textContent ?? "";
        if (nodeText.length > 4e3) break;
        if (headingRegex.test(nodeText)) return node;
      }
    }
    return null;
  }
  function findQuantityModal(doc) {
    return findOverlayContainer(doc, /^select seats$/i, /how many seats/i);
  }
  function findTermsModal(doc) {
    const dialogs = doc.querySelectorAll('[role="dialog"], [aria-modal="true"]');
    for (const dlg of dialogs) {
      if (/terms\s*(&|and)\s*conditions/i.test(dlg.textContent ?? "") && dlg.getClientRects().length > 0) {
        return dlg;
      }
    }
    return findOverlayContainer(doc, /^(accept|agree|i agree)$/i, /terms\s*(&|and)\s*conditions/i);
  }
  function classifyBmsPage(doc, url, bodyText) {
    const path = url.pathname.toLowerCase();
    if (/you have been blocked|access denied|attention required.*cloudflare|verify you are human|captcha|turnstile/i.test(bodyText)) {
      return "ACCESS_DENIED";
    }
    if (/too many requests|rate limit|please wait a few minutes/i.test(bodyText)) {
      return "RATE_LIMITED";
    }
    if (/waiting room|you are in.*queue|queue position/i.test(bodyText)) {
      return "WAITING_ROOM";
    }
    if (/continue with google|continue with email|verify otp/i.test(bodyText)) return "LOGIN";
    if (contactFields(doc)) return "CONTACT";
    if (/order-summary|payment/.test(path) && paymentControls(doc).length) return "CHECKOUT";
    if (/order-summary|payment/.test(path) && /contact details/i.test(bodyText)) return "CONTACT";
    if (/confirming your seats/i.test(bodyText)) {
      return "CONFIRMING";
    }
    if (findTermsAcceptButton(doc)) {
      return "TERMS";
    }
    if (/grab a bite|food\s*&\s*beverages|popcorn|ticket\(s\)\s*price/i.test(bodyText) && findButtonByText(doc, /^skip$/i)) {
      return "FOOD";
    }
    if (/how many seats/i.test(bodyText) || findQuantityModal(doc)) {
      return "QUANTITY";
    }
    if (path.includes("/seat-layout") || /select seats/i.test(bodyText) || doc.querySelector('[data-seat], [aria-label*="Seat "]')) {
      return "SEAT_MAP";
    }
    if (/sign in|continue with google|continue with email|verify otp/i.test(bodyText) && !TIME_REGEX.test(bodyText)) {
      return "LOGIN";
    }
    if (path.includes("/buytickets") || TIME_REGEX.test(bodyText)) {
      return "LISTING";
    }
    return "UNKNOWN";
  }
  function findButtonByText(doc, regex, scope = doc) {
    const candidates = scope.querySelectorAll('button, a, [role="button"], li[role="option"]');
    for (const el of candidates) {
      const txt = (el.getAttribute("aria-label") || el.textContent || "").trim();
      if (txt && regex.test(txt) && usable(el)) {
        return el;
      }
    }
    return null;
  }
  function findTermsAcceptButton(doc) {
    const modal = findTermsModal(doc);
    if (!modal) return null;
    return findButtonByText(doc, /^(accept|agree|i agree)$/i, modal);
  }
  function findQuantityDialog(doc) {
    const dialogs = doc.querySelectorAll('[role="dialog"], [aria-modal="true"]');
    for (const dlg of dialogs) {
      if (/how many seats/i.test(dlg.textContent ?? "") && dlg.getClientRects().length > 0) {
        return dlg;
      }
    }
    return findQuantityModal(doc) ?? doc;
  }
  function readBmsQuantitySelected(bodyText) {
    const m = bodyText.match(/\b(10|[1-9])\s+tickets?\b/i);
    return m ? Number(m[1]) : null;
  }
  function readBmsVenueFromUrl(url, doc) {
    const h1 = doc.querySelector("h1")?.textContent?.trim();
    if (h1) return h1;
    const parts = url.pathname.split("/").filter(Boolean);
    const cinemasIdx = parts.indexOf("cinemas");
    if (cinemasIdx >= 0 && parts[cinemasIdx + 2]) {
      return parts[cinemasIdx + 2].replace(/-/g, " ");
    }
    return "";
  }
  function cityFromListing(url) {
    const parts = url.pathname.split("/").filter(Boolean);
    const city = parts[1];
    return city ? decodeURIComponent(city).replace(/-/g, " ") : "";
  }
  function readVenueIdFromUrl(url) {
    const parts = url.pathname.split("/").filter(Boolean);
    const btIdx = parts.indexOf("buytickets");
    if (btIdx >= 0 && parts[btIdx + 1] && /^[A-Z0-9]{3,8}$/i.test(parts[btIdx + 1])) {
      return parts[btIdx + 1].toUpperCase();
    }
    const slIdx = Math.max(parts.indexOf("seat-layout"), parts.indexOf("order-summary"));
    if (slIdx >= 0 && parts[slIdx + 2] && /^[A-Z0-9]{3,8}$/i.test(parts[slIdx + 2])) {
      return parts[slIdx + 2].toUpperCase();
    }
    return void 0;
  }
  function readBmsShows(doc, url, venue, venueId) {
    const shows = [];
    const elements = doc.querySelectorAll(
      'a[href*="seat-layout"], [data-showtime], button, [role="button"]'
    );
    const occurrences = /* @__PURE__ */ new Map();
    for (const el of elements) {
      const text = (el.getAttribute("aria-label") || el.textContent || "").trim();
      if (!text || text.length > 96 || !visible(el)) continue;
      const m = text.match(TIME_REGEX);
      if (!m) continue;
      if (el.querySelector('a[href*="seat-layout"], button')) continue;
      const timeText = m[0].replace(/\s+/g, " ").toUpperCase();
      let rowContainer = el.parentElement;
      let title = "";
      let movieId;
      for (let depth = 0; rowContainer && depth < 8; depth++, rowContainer = rowContainer.parentElement) {
        const links = Array.from(rowContainer.querySelectorAll('a[href*="/movies/"]')).filter((link) => /\/ET\d+(?:[/?#]|$)/.test(link.getAttribute("href") ?? ""));
        const titles = [...new Set(links.map((link) => link.textContent?.trim()).filter(Boolean))];
        if (titles.length === 1) {
          title = (titles[0] ?? "").replace(/\s+\bBook\s*$/i, "").replace(/\s*\((?:U|A|U\/?A(?:\s*(?:7|13|16)\+)?)\)\s*$/i, "").trim();
          movieId = links[0]?.getAttribute("href")?.match(/\bET\d+\b/i)?.[0]?.toUpperCase();
          break;
        }
        if (titles.length > 1) break;
      }
      if (!title || !rowContainer || !movieId) continue;
      const containerText = (rowContainer.innerText || "").slice(0, 800).replace(/\s+/g, " ");
      const formatMatch = containerText.match(/\b(IMAX 3D|IMAX 2D|IMAX|4DX|PCX|3D|2D|DOLBY ATMOS)\b/i);
      const langMatch = containerText.match(/\b(Telugu|English|Hindi|Tamil|Malayalam|Kannada)\b/i);
      const dateMatch = url.pathname.match(/\/(\d{4})(\d{2})(\d{2})\/?$/);
      const href = el.getAttribute("href");
      const fullHref = href && href.includes("/seat-layout/") ? new URL(href, url) : null;
      if (fullHref && fullHref.origin !== url.origin) continue;
      const route = fullHref ? fullHref.pathname : "";
      if (route) {
        const layout = route.match(/\/seat-layout\/([^/]+)\/([^/]+)\/[^/]+\/(\d{8})\/?$/);
        if (!layout || layout[1] !== movieId || venueId && layout[2] !== venueId || dateMatch && layout[3] !== dateMatch[0].replaceAll("/", "")) continue;
      }
      const rawLabel = el.getAttribute("data-screen") || text.replace(TIME_REGEX, "").trim();
      const screenLabel = /^book$/i.test(rawLabel) ? "" : rawLabel;
      const statusMatch = text.match(/\b(fast filling|almost full|sold out|awaiting|coming soon)\b/i);
      const identity2 = [title, timeText, langMatch?.[1], formatMatch?.[1], screenLabel].join("|");
      const occurrence = (occurrences.get(identity2) ?? 0) + 1;
      occurrences.set(identity2, occurrence);
      const id = route || el.getAttribute("data-showtime-id") || identity2 + "#" + occurrence;
      if (el.getAttribute("data-bmw-live-show-key") !== id) {
        el.setAttribute("data-bmw-live-show-key", id);
      }
      const disabled = el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true" || /sold out|awaiting|coming soon|unavailable/i.test(text);
      shows.push({
        id,
        title,
        movieId,
        venue,
        venueId,
        city: cityFromListing(url),
        date: dateMatch ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}` : void 0,
        timeText,
        screenLabel,
        statusLabel: statusMatch?.[1],
        seatLayoutUrl: fullHref?.href,
        language: langMatch?.[1],
        format: formatMatch?.[1],
        available: !disabled,
        soldOut: /sold out/i.test(text),
        selectorKey: id
      });
    }
    return shows;
  }
  function readBmsSeats(doc) {
    const seats = [];
    const categorySelect = doc.querySelector('select[aria-label*="category" i]');
    const categoryText = categorySelect?.selectedOptions[0]?.textContent ?? "";
    const selectedRow = doc.querySelector('select[aria-label*="row" i]');
    const expectedRow = selectedRow && visible(selectedRow) ? selectedRow.selectedOptions[0]?.text.trim().match(/^(?:(?:.+\s+)?row\s+)?([a-z]{1,3})$/i)?.[1]?.toUpperCase() : void 0;
    const nodes = doc.querySelectorAll('[data-seat], [aria-label*="seat" i], button[id^="A_"], button[id^="B_"]');
    nodes.forEach((el) => {
      if (!visible(el)) return;
      const label = el.getAttribute("aria-label") || el.textContent || "";
      const accessibleMatch = label.match(/\bseat\s+(\d{1,2})\s+in row\s+([A-Z]{1,2})\b/i);
      const seatMatch = label.match(/\b([A-Z]{1,2})\s*-?\s*(\d{1,2})\b/i);
      if (!accessibleMatch && !seatMatch) return;
      const row = (accessibleMatch?.[2] ?? seatMatch[1]).toUpperCase();
      if (expectedRow && expectedRow !== row) return;
      const numStr = accessibleMatch?.[1] ?? seatMatch[2];
      const ordinal = Number(numStr);
      const id = `${row}${numStr}`;
      const unavailable = el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true" || /sold|booked|unavailable|blocked/i.test(label);
      const selected = el.matches('[aria-pressed="true"],[aria-selected="true"],[aria-checked="true"]') || /\b(?:selected|deselect|unselect)\b/i.test(label) && !/\bnot selected\b/i.test(label);
      const pricePaise = readExplicitPrice(label) ?? readExplicitPrice(categoryText);
      const catMatch = `${label} ${categoryText}`.match(/\b(Recliner|Executive|Club|Gold|Silver|Prime|Classic|Royal|Loungers?|Platinum|PCX)\b/i);
      if (pricePaise === null || !catMatch) return;
      const explicitlyAvailable = /\bselect seat\b|\bavailable\b/i.test(label) || selected;
      if (el.getAttribute("data-bmw-live-seat-key") !== id) {
        el.setAttribute("data-bmw-live-seat-key", id);
      }
      seats.push({
        id,
        row,
        ordinal,
        category: catMatch[1],
        pricePaise,
        available: !unavailable && explicitlyAvailable,
        selected,
        aisleAfter: el.dataset.aisleAfter === "true" || el.nextElementSibling?.matches("[data-aisle], .aisle"),
        section: el.closest("[data-section]")?.dataset.section,
        selectorKey: id
      });
    });
    return seats;
  }
  function readBmsCheckout(doc, url, bodyText, venue) {
    const totalMatch = bodyText.match(/\b(?:amount payable|grand total|total payable|total amount|you pay)\s*[:]?\s*((?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?)/i);
    const amountPaise = totalMatch ? readExplicitPrice(totalMatch[1]) : readExplicitPrice(bodyText.match(/(?<!sub )\btotal\s*:?\s*(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/i)?.[0] ?? "");
    const timeMatch = bodyText.match(TIME_REGEX);
    const seatText = bodyText.match(/(?:(?:seats?|tickets?)\s*[:#]\s*|(?:gold|silver|executive|recliner|classic|club|prime)\s*[-:]?\s+)((?:[A-Z]{1,2}\s*-?\s*\d{1,2})(?:\s*[,/]\s*[A-Z]{1,2}\s*-?\s*\d{1,2})*)/i)?.[1] ?? "";
    const uniqueSeats = [...new Set((seatText.match(/[A-Z]{1,2}\s*-?\s*\d{1,2}/gi) ?? []).map((s) => s.replace(/[\s-]/g, "").toUpperCase()))];
    const expiry = doc.querySelector('time[datetime][aria-label*="expir" i], [data-hold-expiry] time[datetime]')?.dateTime;
    return {
      showTitle: doc.querySelector("[data-movie-title]")?.textContent?.trim() ?? "",
      venue,
      timeText: timeMatch?.[0] ?? "",
      seatIds: uniqueSeats,
      quantity: Number(bodyText.match(/\b(\d+)\s+tickets?\b/i)?.[1] ?? uniqueSeats.length),
      subtotalPaise: readExplicitPrice(bodyText.match(/\b(?:sub\s?total|ticket price)\s*:?\s*(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/i)?.[0] ?? ""),
      feesPaise: readExplicitPrice(bodyText.match(/(?:convenience fee|booking fee|fees?)\s*[:]?\s*(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/i)?.[0] ?? ""),
      totalPaise: amountPaise,
      feesIncluded: amountPaise !== null,
      expiresAtIso: expiry && Number.isFinite(Date.parse(expiry)) ? new Date(expiry).toISOString() : null,
      orderSummaryUrl: url.href,
      movieId: url.pathname.match(/\bET\d+\b/i)?.[0]?.toUpperCase(),
      venueId: readVenueIdFromUrl(url),
      date: bodyText.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]
    };
  }
  function contactFields(doc) {
    const email = doc.querySelector('input[type="email"], input[name*="email" i], input[autocomplete="email"]');
    const phone = doc.querySelector('input[type="tel"], input[name*="phone" i], input[name*="mobile" i], input[autocomplete="tel"]');
    return email && phone && visible(email) && visible(phone) ? [email, phone] : null;
  }
  function visible(el) {
    return el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible" && getComputedStyle(el).display !== "none";
  }
  function paymentControls(doc) {
    return Array.from(doc.querySelectorAll('input[type="radio"], button, [role="radio"], [role="button"]')).filter((el) => {
      const label = el.getAttribute("aria-label") || el.closest("label")?.textContent || el.textContent || "";
      return /\b(upi|credit card|debit card|net banking|wallet|paytm)\b/i.test(label) && visible(el) && !el.matches(':disabled, [aria-disabled="true"]');
    });
  }
  function selectedQuantity(doc) {
    const dialog = findQuantityDialog(doc);
    const nodes = dialog.querySelectorAll('[aria-pressed="true"], [aria-selected="true"], input:checked, .selected, .active');
    for (const node of nodes) {
      const text = node instanceof HTMLInputElement ? node.value : node.textContent ?? "";
      if (/^(?:10|[1-9])(?:\s+tickets?)?$/i.test(text.trim())) return parseInt(text, 10);
    }
    const slider = dialog.querySelector('input[type="range"]');
    return slider && visible(slider) ? Number(slider.value) : null;
  }
  function seatPay(doc, seats) {
    const selected = seats.filter((s) => s.selected);
    if (!selected.length) return null;
    let scope = doc;
    const picker = doc.querySelector('select[aria-label*="category" i]');
    if (picker && visible(picker)) {
      const region = doc.querySelector('[aria-label="Proceed to pay for selected seats" i]');
      if (region && visible(region)) scope = region;
      else {
        let node = picker.parentElement;
        while (node && node !== doc.body) {
          if (node.querySelector("[data-bmw-live-seat-key]") && findButtonByText(doc, /^pay\s*(?:₹|rs\.?|inr)/i, node)) {
            scope = node;
            break;
          }
          node = node.parentElement;
        }
      }
    }
    const buttons = Array.from(scope.querySelectorAll('button, a, [role="button"]')).filter((el) => /^pay\s*(?:₹|rs\.?|inr)\s*[\d,.]+$/i.test((el.textContent || "").trim()) && usable(el));
    if (buttons.length !== 1) return null;
    return readExplicitPrice(buttons[0].textContent || "") === selected.reduce((n, s) => n + s.pricePaise, 0) ? buttons[0] : null;
  }
  function contactContinueButton(doc) {
    const fields = contactFields(doc);
    if (!fields) return null;
    const [email, phone] = fields;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()) || !/^(?:\+?91)?[6-9]\d{9}$/.test(phone.value.replace(/[\s()-]/g, "")) || !email.validity.valid || !phone.validity.valid || email.disabled || phone.disabled) return null;
    if (paymentControls(doc).length || doc.querySelector('input[type="password"],input[autocomplete^="cc-"],input[autocomplete="one-time-code"]')) return null;
    let scope = email.parentElement;
    while (scope && scope !== doc.body) {
      if (scope.contains(phone)) {
        const buttons = Array.from(scope.querySelectorAll('button, [role="button"]')).filter((el) => /^(continue|proceed|submit)$/i.test((el.textContent || "").trim()) && usable(el));
        if (buttons.length > 1) return null;
        if (buttons.length === 1) {
          const submit = /^submit$/i.test((buttons[0].textContent ?? "").trim());
          return !submit || /contact details/i.test(scope.textContent ?? "") ? buttons[0] : null;
        }
      }
      scope = scope.parentElement;
    }
    return null;
  }
  function pickerStep(doc, wish) {
    if (!wish) return void 0;
    const category = doc.querySelector('select[aria-label*="category" i]');
    if (category && visible(category) && !category.disabled) {
      const choices2 = Array.from(category.options).filter((option) => {
        const price = readExplicitPrice(option.text);
        return !option.disabled && !!option.value && !/^select\b/i.test(option.text.trim()) && (!wish.budgetPaise || price === null || price * wish.quantity <= wish.budgetPaise);
      });
      const preferred2 = wish.preferredCategories.map((name) => choices2.find((option) => option.text.split(/(?:₹|rs\.?|inr)/i)[0].replace(/\s*[-–(]?\s*$/, "").toLowerCase() === name.toLowerCase() || option.value.toLowerCase() === name.toLowerCase())).find(Boolean);
      const fallback2 = !wish.preferredCategories.length || wish.allowFallbackCategories;
      const next2 = preferred2 ?? (fallback2 ? choices2.find((o) => o.selected) ?? choices2[0] : void 0);
      if (next2 && next2.value !== category.value) return "category:" + next2.value;
    }
    const row = doc.querySelector('select[aria-label*="row" i]');
    if (!row || !visible(row) || row.disabled) return void 0;
    const rowName = (option) => option.text.trim().match(/^(?:(?:.+\s+)?row\s+)?([a-z]{1,3})$/i)?.[1]?.toUpperCase();
    const choices = Array.from(row.options).filter((o) => !o.disabled && o.value && rowName(o));
    const requested = [...wish.preferredSeatIds.map((id) => id.match(/^[A-Za-z]+/)?.[0]), ...wish.preferredRows];
    const preferred = requested.map((name) => choices.find((o) => rowName(o) === name?.toUpperCase())).find(Boolean);
    const fallback = !wish.preferredRows.length || wish.allowFallbackRows;
    const next = preferred ?? (fallback ? choices[Math.floor(choices.length / 2)] : void 0);
    return next && next.value !== row.value ? "row:" + next.value : void 0;
  }
  function usable(button) {
    if (!button.matches('button, a, [role="button"], li[role="option"]')) return false;
    if (button.matches(':disabled, [aria-disabled="true"]')) return false;
    if (button.getClientRects().length === 0) return false;
    return getComputedStyle(button).visibility === "visible";
  }
  var bookMyShowAdapter = {
    id: "bookmyshow",
    mode: "LIVE_ASSIST",
    matchesUrl(url) {
      return url.hostname === "in.bookmyshow.com" || url.hostname.endsWith(".bookmyshow.com");
    },
    readPageState(doc, url, wish) {
      const detectedAtMs = performance.now();
      const bodyText = getBodySample(doc);
      const kind = classifyBmsPage(doc, url, bodyText);
      const venue = readBmsVenueFromUrl(url, doc);
      const venueId = readVenueIdFromUrl(url);
      const shows = kind === "LISTING" || kind === "SHOWTIMES" ? readBmsShows(doc, url, venue, venueId) : [];
      const seats = kind === "SEAT_MAP" ? readBmsSeats(doc) : [];
      const isLoading = (kind === "LISTING" || kind === "SHOWTIMES") && doc.readyState !== "complete" || kind === "UNKNOWN" && (/order-summary|payment/.test(url.pathname) || !bodyText.trim()) || kind === "SEAT_MAP" && seats.length === 0 && /please wait,?\s+while we load the seats|loading seats/i.test(bodyText);
      const layoutFingerprint = seats.length > 0 ? `${seats.length}:${seats[0].id}:${seats[seats.length - 1].id}` : null;
      const selectedSeatIds = [];
      for (let i = 0; i < seats.length; i++) {
        if (seats[i].selected) selectedSeatIds.push(seats[i].id);
      }
      return {
        platform: "bookmyshow",
        mode: "LIVE_ASSIST",
        kind,
        origin: url.origin,
        url: url.href,
        title: doc.title,
        city: cityFromListing(url) || void 0,
        venue: venue || void 0,
        shows,
        seats,
        selectedSeatIds,
        quantitySelected: kind === "QUANTITY" ? selectedQuantity(doc) : kind === "SEAT_MAP" ? readBmsQuantitySelected(bodyText) : null,
        quantityReady: kind === "QUANTITY" && selectedQuantity(doc) !== null && Boolean(findButtonByText(doc, /^select seats$/i, findQuantityDialog(doc))),
        proceedReady: kind === "SEAT_MAP" && Boolean(seatPay(doc, seats)),
        contactReady: kind === "CONTACT" && !!contactContinueButton(doc),
        pickerStep: kind === "SEAT_MAP" ? pickerStep(doc, wish) : void 0,
        isLoading,
        layoutFingerprint,
        hasAccessibleSeatPicker: Boolean(findButtonByText(doc, /accessib(?:ility|le)(?:\s+seat)?/i)),
        hasTermsModal: kind === "TERMS",
        hasFoodSkip: kind === "FOOD" && Boolean(findButtonByText(doc, /^skip$/i)),
        checkout: kind === "CHECKOUT" || kind === "CONTACT" ? readBmsCheckout(doc, url, bodyText, venue) : null,
        screeningId: url.pathname.includes("/seat-layout/") ? url.pathname : void 0,
        detectedAtMs
      };
    },
    selectShow(doc, showId) {
      const matches = doc.querySelectorAll(`[data-bmw-live-show-key="${CSS.escape(showId)}"]`);
      const button = matches[0];
      if (matches.length !== 1 || !usable(button) || button.closest('a[target="_blank"]')) return false;
      button.click();
      return true;
    },
    selectQuantity(doc, quantity) {
      const dialog = findQuantityDialog(doc);
      const qtyPattern = new RegExp(`^${quantity}(?:\\s+tickets?)?$`, "i");
      let qtyEl = findButtonByText(doc, qtyPattern, dialog);
      if (!qtyEl && dialog !== doc) {
        const candidates = dialog.querySelectorAll("li, span, div, label");
        for (const el of candidates) {
          if (el.children.length === 0 && qtyPattern.test((el.textContent ?? "").trim()) && el.getClientRects().length > 0) {
            qtyEl = el;
            break;
          }
        }
      }
      const slider = dialog.querySelector('input[type="range"]');
      if (qtyEl) {
        qtyEl.click();
      } else if (slider) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(slider, String(quantity));
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        return false;
      }
      return true;
    },
    confirmQuantity(doc, quantity) {
      if (selectedQuantity(doc) !== quantity) return false;
      const btn = findButtonByText(doc, /^select seats$/i, findQuantityDialog(doc));
      if (!btn) return false;
      btn.click();
      return true;
    },
    adjustPicker(doc, step) {
      const kind = step.slice(0, step.indexOf(":"));
      const value = step.slice(kind.length + 1);
      if (!value || !/^(category|row)$/.test(kind)) return false;
      const select = doc.querySelector(`select[aria-label*="${kind}" i]`);
      if (!select || !visible(select) || select.disabled) return false;
      const option = Array.from(select.options).find((o) => !o.disabled && (o.value === value || o.text.trim().toLowerCase() === value.toLowerCase()));
      if (!option || select.value === option.value) return false;
      select.value = option.value;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    continueContact(doc) {
      const button = contactContinueButton(doc);
      if (!button) return false;
      button.click();
      return true;
    },
    openAccessibleSeats(doc) {
      const btn = findButtonByText(doc, /accessib(?:ility|le)(?:\s+seat)?/i);
      if (!btn) return false;
      btn.click();
      return true;
    },
    selectSeats(doc, seatIds) {
      for (const id of seatIds) {
        const matches = doc.querySelectorAll(`[data-bmw-live-seat-key="${CSS.escape(id)}"]`);
        const button = matches[0];
        if (matches.length !== 1 || !usable(button)) return false;
        if (button.getAttribute("aria-pressed") !== "true" && !/\bselected\b/i.test(button.getAttribute("aria-label") || "")) {
          button.click();
        }
      }
      return true;
    },
    proceedFromSeatMap(doc) {
      const btn = seatPay(doc, readBmsSeats(doc));
      if (!btn) return false;
      btn.click();
      return true;
    },
    acceptTerms(doc) {
      const btn = findTermsAcceptButton(doc);
      if (!btn) return false;
      btn.click();
      return true;
    },
    skipFood(doc) {
      const btn = findButtonByText(doc, /^skip$/i);
      if (!btn) return false;
      btn.click();
      return true;
    },
    findShowElement(doc, show) {
      return doc.querySelector(`[data-bmw-live-show-key="${CSS.escape(show.selectorKey)}"]`);
    },
    findSeatElement(doc, seatId) {
      return doc.querySelector(`[data-bmw-live-seat-key="${CSS.escape(seatId)}"]`);
    }
  };

  // src/adapters/simulator.ts
  function readText(el) {
    return (el?.textContent ?? "").trim();
  }
  function parseShows(doc) {
    const nodes = doc.querySelectorAll("[data-bmw-show-id]");
    const shows = [];
    nodes.forEach((el) => {
      const id = el.dataset.bmwShowId ?? "";
      if (!id) return;
      const priceAttr = el.dataset.bmwPricePaise;
      shows.push({
        id,
        title: el.dataset.bmwTitle ?? readText(el.querySelector('[data-bmw-field="title"]')),
        venue: el.dataset.bmwVenue ?? "",
        branch: el.dataset.bmwBranch ?? "",
        city: el.dataset.bmwCity ?? "Hyderabad",
        date: el.dataset.bmwDate ?? "",
        timeText: el.dataset.bmwTime ?? readText(el),
        screenLabel: el.dataset.bmwScreen ?? "",
        language: el.dataset.bmwLanguage ?? "",
        format: el.dataset.bmwFormat ?? "",
        priceFromPaise: priceAttr ? Number(priceAttr) : null,
        available: el.dataset.bmwAvailable !== "false" && el.getAttribute("aria-disabled") !== "true",
        soldOut: el.dataset.bmwSoldOut === "true",
        selectorKey: id
      });
    });
    return shows;
  }
  function parseSeats(doc) {
    const nodes = doc.querySelectorAll("[data-bmw-seat-id]");
    const seats = new Array(nodes.length);
    const selectedSeatIds = [];
    let writeIdx = 0;
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const rawId = el.dataset.bmwSeatId;
      if (!rawId) continue;
      const id = rawId.toUpperCase();
      const row = el.dataset.bmwRow ? el.dataset.bmwRow.toUpperCase() : id.match(/^[A-Z]+/)?.[0] ?? "";
      const ordinal = el.dataset.bmwOrdinal ? Number(el.dataset.bmwOrdinal) : Number(id.match(/(\d+)$/)?.[1] ?? 0);
      const pricePaise = el.dataset.bmwPricePaise ? Number(el.dataset.bmwPricePaise) : parseRupeeTextToPaise(el.dataset.bmwPrice ?? "") ?? 0;
      const available = el.dataset.bmwAvailable === "true" && !el.hasAttribute("disabled");
      const selected = el.dataset.bmwSelected === "true" || el.getAttribute("aria-pressed") === "true";
      if (selected) selectedSeatIds.push(id);
      seats[writeIdx++] = {
        id,
        row,
        ordinal,
        category: el.dataset.bmwCategory ?? "Standard",
        pricePaise,
        available,
        selected,
        section: el.dataset.bmwSection ?? "main",
        aisleAfter: el.dataset.bmwAisleAfter === "true",
        selectorKey: id
      };
    }
    seats.length = writeIdx;
    return { seats, selectedSeatIds };
  }
  function parseCheckout(doc) {
    const root = doc.querySelector("[data-bmw-checkout]");
    if (!root) return null;
    const seatList = (root.dataset.bmwSeats ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
    const subtotalPaise = root.dataset.bmwSubtotalPaise ? Number(root.dataset.bmwSubtotalPaise) : null;
    const feesPaise = root.dataset.bmwFeesPaise ? Number(root.dataset.bmwFeesPaise) : null;
    const totalPaise = root.dataset.bmwTotalPaise ? Number(root.dataset.bmwTotalPaise) : null;
    return {
      showTitle: root.dataset.bmwTitle ?? "",
      venue: root.dataset.bmwVenue ?? "",
      timeText: root.dataset.bmwTime ?? "",
      seatIds: seatList,
      quantity: Number(root.dataset.bmwQuantity ?? seatList.length) || seatList.length,
      subtotalPaise,
      feesPaise,
      totalPaise,
      feesIncluded: feesPaise !== null && totalPaise !== null,
      expiresAtIso: root.dataset.bmwExpiresAt || null,
      orderSummaryUrl: doc.location?.href ?? null
    };
  }
  var VALID_PAGE_KINDS = /* @__PURE__ */ new Set([
    "UNKNOWN",
    "LISTING",
    "SHOWTIMES",
    "WAITING_ROOM",
    "LOGIN",
    "QUANTITY",
    "SEAT_MAP",
    "TERMS",
    "CONFIRMING",
    "FOOD",
    "CHECKOUT",
    "ACCESS_DENIED",
    "RATE_LIMITED"
  ]);
  function classifySimulatorPage(metaEl, url) {
    const marker = metaEl?.dataset.bmwPage?.toUpperCase();
    if (marker && VALID_PAGE_KINDS.has(marker)) {
      return marker;
    }
    const path = url.pathname.toLowerCase();
    if (path.includes("queue") || path.includes("waiting")) return "WAITING_ROOM";
    if (path.includes("login")) return "LOGIN";
    if (path.includes("denied") || path.includes("403")) return "ACCESS_DENIED";
    if (path.includes("rate-limit") || path.includes("429")) return "RATE_LIMITED";
    if (path.includes("checkout") || path.includes("order-summary")) return "CHECKOUT";
    if (path.includes("food")) return "FOOD";
    if (path.includes("terms")) return "TERMS";
    if (path.includes("confirming")) return "CONFIRMING";
    if (path.includes("seat")) return "SEAT_MAP";
    if (path.includes("quantity")) return "QUANTITY";
    if (path.includes("listing") || path.includes("buytickets")) return "LISTING";
    return "UNKNOWN";
  }
  var simulatorAdapter = {
    id: "simulator",
    mode: "SIMULATOR",
    matchesUrl(url) {
      return url.hostname === "127.0.0.1" || url.hostname === "localhost";
    },
    readPageState(doc, url) {
      const detectedAtMs = performance.now();
      const metaEl = doc.querySelector("[data-bmw-page]");
      const kind = classifySimulatorPage(metaEl, url);
      const shows = kind === "LISTING" || kind === "SHOWTIMES" ? parseShows(doc) : [];
      const parsedSeats = kind === "SEAT_MAP" ? parseSeats(doc) : { seats: [], selectedSeatIds: [] };
      const qtyAttr = metaEl?.dataset.bmwQuantitySelected;
      const retryAfterAttr = metaEl?.dataset.bmwRetryAfter;
      const httpStatusAttr = metaEl?.dataset.bmwHttpStatus;
      return {
        platform: "simulator",
        mode: "SIMULATOR",
        kind,
        origin: url.origin,
        url: url.href,
        title: doc.title,
        city: metaEl?.dataset.bmwCity ?? "Hyderabad",
        venue: metaEl?.dataset.bmwVenue ?? void 0,
        showTitle: metaEl?.dataset.bmwTitle ?? void 0,
        showtime: metaEl?.dataset.bmwTime ?? void 0,
        date: metaEl?.dataset.bmwDate ?? void 0,
        language: metaEl?.dataset.bmwLanguage ?? void 0,
        format: metaEl?.dataset.bmwFormat ?? void 0,
        httpStatus: httpStatusAttr ? Number(httpStatusAttr) : null,
        retryAfterSeconds: retryAfterAttr ? Number(retryAfterAttr) : null,
        message: metaEl?.dataset.bmwMessage ?? (readText(doc.querySelector("[data-bmw-status]")) || void 0),
        shows,
        quantitySelected: qtyAttr ? Number(qtyAttr) : null,
        seats: parsedSeats.seats,
        selectedSeatIds: parsedSeats.selectedSeatIds,
        hasAccessibleSeatPicker: kind === "SEAT_MAP" && Boolean(doc.querySelector("[data-bmw-accessible-seats]")),
        hasTermsModal: kind === "TERMS" || Boolean(doc.querySelector("[data-bmw-terms-modal]")),
        hasFoodSkip: kind === "FOOD" && Boolean(doc.querySelector("[data-bmw-skip-food]")),
        checkout: kind === "CHECKOUT" ? parseCheckout(doc) : null,
        errorCode: metaEl?.dataset.bmwErrorCode ?? null,
        screeningId: metaEl?.dataset.bmwScreening,
        actionId: metaEl?.dataset.bmwAction,
        hold: metaEl?.dataset.bmwHold,
        detectedAtMs
      };
    },
    selectShow(doc, showId) {
      const el = doc.querySelector(`[data-bmw-show-id="${CSS.escape(showId)}"]`);
      if (!el || el.getAttribute("aria-disabled") === "true") return false;
      el.click();
      return true;
    },
    selectQuantity(doc, quantity) {
      const btn = doc.querySelector(`[data-bmw-qty="${quantity}"]`);
      if (!btn) return false;
      btn.click();
      const confirm = doc.querySelector("[data-bmw-qty-confirm]");
      if (confirm) confirm.click();
      return true;
    },
    selectSeats(doc, seatIds) {
      if (seatIds.length === 0) return false;
      for (const id of seatIds) {
        const btn = doc.querySelector(`[data-bmw-seat-id="${CSS.escape(id)}"]`);
        if (!btn || btn.dataset.bmwAvailable !== "true") return false;
        if (btn.dataset.bmwSelected !== "true") {
          btn.click();
        }
      }
      return true;
    },
    proceedFromSeatMap(doc, actionId) {
      const btn = doc.querySelector("[data-bmw-proceed-seats]");
      if (!btn || btn.hasAttribute("disabled")) return false;
      btn.dataset.bmwAction = actionId;
      btn.click();
      return true;
    },
    skipFood(doc) {
      const btn = doc.querySelector("[data-bmw-skip-food]");
      if (!btn) return false;
      btn.click();
      return true;
    },
    findShowElement(doc, show) {
      return doc.querySelector(`[data-bmw-show-id="${CSS.escape(show.selectorKey)}"]`);
    },
    findSeatElement(doc, seatId) {
      return doc.querySelector(`[data-bmw-seat-id="${CSS.escape(seatId)}"]`);
    }
  };

  // src/adapters/registry.ts
  var adapters = [simulatorAdapter, bookMyShowAdapter];
  function resolveAdapter(url) {
    for (const adapter of adapters) {
      if (adapter.matchesUrl(url)) return adapter;
    }
    return null;
  }

  // src/shared/schema.ts
  var STORAGE_KEY = "bmw_extension_store_v1";
  var ACTIVE_KEY = STORAGE_KEY + "_active";
  var TIMINGS_KEY = STORAGE_KEY + "_timings";

  // src/core/availability.ts
  var MAX_EVENT_AGE_MS = 5e3;
  var COMPACT_SOURCES = /* @__PURE__ */ new Set(["dom", "feed", "synthetic"]);
  function listingEvent(show, now) {
    return {
      source: "dom",
      eventId: crypto.randomUUID(),
      observedAtMs: now,
      expiresAtMs: now + MAX_EVENT_AGE_MS,
      showId: show.id,
      title: show.title,
      venue: show.venue,
      branch: show.branch || null,
      venueId: show.venueId || null,
      date: show.date || null,
      city: show.city || null,
      timeText: show.timeText,
      language: show.language || null,
      format: show.format || null,
      status: "selectable",
      seatIds: null,
      availableCount: null,
      newlyAvailable: null,
      freshness: "FRESH",
      holdClaimed: false
    };
  }
  function count(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  }
  function nonempty(value) {
    return typeof value === "string" && value.trim().length > 0 && value.length <= 512;
  }
  function optionalNonempty(value) {
    return value === null || value === void 0 || nonempty(value);
  }
  function eventError(event, wish, now) {
    if (!event || !COMPACT_SOURCES.has(event.source) || event.source === "synthetic" && wish.platform !== "simulator" || event.holdClaimed !== void 0 && event.holdClaimed !== false || event.freshness === "STALE" || ![event.eventId, event.showId, event.title, event.venue, event.timeText].every(nonempty) || ![event.branch, event.venueId, event.city, event.date, event.language, event.format].every(optionalNonempty)) {
      return "Invalid event identity.";
    }
    if (!Number.isFinite(event.observedAtMs) || !Number.isFinite(event.expiresAtMs) || event.observedAtMs > now || now - event.observedAtMs > MAX_EVENT_AGE_MS || event.expiresAtMs <= now) {
      return "Expired or future event.";
    }
    if (event.sequence !== void 0 && (!Number.isSafeInteger(event.sequence) || event.sequence < 1)) {
      return "Invalid event sequence.";
    }
    const { availableCount, newlyAvailable, seatIds } = event;
    if (event.status === "selectable") {
      if (availableCount !== null || newlyAvailable !== null || seatIds !== null) {
        return "Unverified inventory.";
      }
      return wish.minNewSeats ? "Waiting for verified new seats." : null;
    }
    if (event.status !== "verified" || event.source === "dom") return "Availability unverified.";
    if (seatIds !== null && (!Array.isArray(seatIds) || !seatIds.every(nonempty) || new Set(seatIds.map(normalizeText)).size !== seatIds.length)) {
      return "Invalid seat IDs.";
    }
    if (newlyAvailable !== null && !count(newlyAvailable)) return "Invalid seat delta.";
    if (availableCount !== null && (!count(availableCount) || availableCount < (newlyAvailable ?? 0) || availableCount < (seatIds?.length ?? 0))) {
      return "Inconsistent inventory.";
    }
    const known = availableCount ?? Math.max(seatIds?.length ?? 0, newlyAvailable ?? 0);
    if (known < wish.quantity || (newlyAvailable ?? 0) < (wish.minNewSeats ?? 0)) {
      return "Insufficient inventory.";
    }
    return null;
  }
  function sameScreening(event, show) {
    if (event.venueId && show.venueId && normalizeText(event.venueId) !== normalizeText(show.venueId)) {
      return false;
    }
    return event.showId === show.id && event.date === (show.date || null) && normalizeTimeToken(event.timeText) === normalizeTimeToken(show.timeText) && normalizeText(event.title) === normalizeText(show.title) && normalizeText(event.venue) === normalizeText(show.venue) && normalizeText(event.branch) === normalizeText(show.branch) && normalizeText(event.city) === normalizeText(show.city) && normalizeText(event.language) === normalizeText(show.language) && normalizeText(event.format) === normalizeText(show.format);
  }

  // src/core/seatSelector.ts
  function seatKey(id) {
    const len = id.length;
    if (len === 0) return "";
    let i = 0;
    let needsRegex = false;
    while (i < len) {
      const c = id.charCodeAt(i);
      if (c >= 65 && c <= 90) i++;
      else break;
    }
    if (i > 0 && i < len) {
      const firstDigit = id.charCodeAt(i);
      if (firstDigit >= 49 && firstDigit <= 57) {
        let j = i + 1;
        while (j < len) {
          const c = id.charCodeAt(j);
          if (c >= 48 && c <= 57) j++;
          else {
            needsRegex = true;
            break;
          }
        }
        if (!needsRegex) return id;
      }
    }
    return id.trim().toUpperCase().replace(/^([A-Z]+)0+(?=\d)/, "$1");
  }
  function compileSeatPreferences(wish) {
    const preferred = new Set(wish.preferredSeatIds.map(seatKey));
    return {
      wish,
      preferred,
      hasPreferred: preferred.size > 0,
      categories: new Map(wish.preferredCategories.map((cat, index) => [normalizeText(cat), index])),
      rows: new Map(wish.preferredRows.map((row, index) => [row.trim().toUpperCase(), index]))
    };
  }
  function rankSeats(seats, input, options = {}) {
    const started = performance.now();
    const { wish, preferred, hasPreferred, categories, rows } = "wish" in input ? input : compileSeatPreferences(input);
    const qty = wish.quantity;
    const budgetPaise = wish.budgetPaise;
    const enforceGap = options.enforceNoIsolatedGap !== false;
    const maxAlternatives = Math.max(0, options.maxAlternatives ?? 4);
    const maxCandidates = maxAlternatives + 1;
    let rejected = null;
    if (options.rejectedSeatIds) {
      for (const id of options.rejectedSeatIds) {
        if (!rejected) rejected = /* @__PURE__ */ new Set();
        rejected.add(seatKey(id));
      }
    }
    const rowGroups = /* @__PURE__ */ new Map();
    const seen = /* @__PURE__ */ new Set();
    const catCache = /* @__PURE__ */ new Map();
    const rowCache = /* @__PURE__ */ new Map();
    for (let i = 0; i < seats.length; i++) {
      const seat = seats[i];
      const key = seatKey(seat.id);
      if (seen.has(key)) {
        if (!rejected) rejected = /* @__PURE__ */ new Set();
        rejected.add(key);
      } else {
        seen.add(key);
      }
      let catNorm = catCache.get(seat.category);
      if (catNorm === void 0) {
        catNorm = normalizeText(seat.category);
        catCache.set(seat.category, catNorm);
      }
      let rowNorm = rowCache.get(seat.row);
      if (rowNorm === void 0) {
        rowNorm = seat.row.trim().toUpperCase();
        rowCache.set(seat.row, rowNorm);
      }
      const rowKey = `${catNorm}::${rowNorm}::${seat.section ?? ""}`;
      let group = rowGroups.get(rowKey);
      if (!group) {
        group = { seats: [], keys: [], catNorm, rowNorm };
        rowGroups.set(rowKey, group);
      }
      group.seats.push(seat);
      group.keys.push(key);
    }
    const candidates = [];
    let sawAnyAvailable = false;
    let sawContiguous = false;
    let sawAllowedCategory = false;
    let sawAllowedRow = false;
    let sawWithinBudget = false;
    let sawOnlyIsolatedGap = false;
    const invQty10 = 10 / qty;
    const useVerticalCenter = rows.size === 0 && !hasPreferred;
    let rowOrderMap = null;
    let middleRowIdx = 0;
    if (useVerticalCenter) {
      const uniqueRows = Array.from(rowCache.values()).sort();
      if (uniqueRows.length > 1) {
        rowOrderMap = /* @__PURE__ */ new Map();
        for (let i = 0; i < uniqueRows.length; i++) rowOrderMap.set(uniqueRows[i], i);
        middleRowIdx = (uniqueRows.length - 1) * 0.5;
      }
    }
    for (const groupEntry of rowGroups.values()) {
      const rowSeats = groupEntry.seats;
      const len = rowSeats.length;
      if (len === 0) continue;
      const category = rowSeats[0].category;
      const row = groupEntry.rowNorm;
      const cRank = categories.get(groupEntry.catNorm);
      if (categories.size && cRank === void 0 && !wish.allowFallbackCategories) continue;
      sawAllowedCategory = true;
      const rRank = rows.get(row);
      if (rows.size && rRank === void 0 && !wish.allowFallbackRows) continue;
      sawAllowedRow = true;
      let needsSort = false;
      for (let i = 1; i < len; i++) {
        if (rowSeats[i].ordinal < rowSeats[i - 1].ordinal) {
          needsSort = true;
          break;
        }
      }
      const keys = groupEntry.keys;
      if (needsSort) {
        const order = new Array(len);
        for (let i = 0; i < len; i++) order[i] = i;
        order.sort((a, b) => rowSeats[a].ordinal - rowSeats[b].ordinal);
        const sortedSeats = new Array(len);
        const sortedKeys = new Array(len);
        for (let i = 0; i < len; i++) {
          sortedSeats[i] = rowSeats[order[i]];
          sortedKeys[i] = keys[order[i]];
        }
        for (let i = 0; i < len; i++) {
          rowSeats[i] = sortedSeats[i];
          keys[i] = sortedKeys[i];
        }
      }
      const center = (rowSeats[0].ordinal + rowSeats[len - 1].ordinal) * 0.5;
      const verticalCenterPenalty = rowOrderMap !== null ? Math.abs((rowOrderMap.get(row) ?? middleRowIdx) - middleRowIdx) * 10 : 0;
      const baseScore = (rRank === void 0 ? 0 : 1e4 - rRank * 500) + (cRank === void 0 ? 0 : 5e3 - cRank * 300) - verticalCenterPenalty;
      const isValidSeat = (idx) => {
        const s = rowSeats[idx];
        return s.available && !(rejected !== null && rejected.has(keys[idx])) && s.id.length > 0 && Number.isSafeInteger(s.pricePaise) && s.pricePaise > 0 && Number.isInteger(s.ordinal) && s.ordinal > 0;
      };
      let left = 0;
      while (left < len) {
        if (!isValidSeat(left)) {
          left++;
          continue;
        }
        sawAnyAvailable = true;
        let right = left + 1;
        while (right < len && !rowSeats[right - 1].aisleAfter && rowSeats[right].ordinal === rowSeats[right - 1].ordinal + 1 && isValidSeat(right)) {
          right++;
        }
        if (right - left >= qty) {
          let subtotalPaise = 0;
          let distance = 0;
          let favorites = 0;
          for (let end = left; end < right; end++) {
            const sEnd = rowSeats[end];
            subtotalPaise += sEnd.pricePaise;
            distance += sEnd.centerDistance ?? Math.abs(sEnd.ordinal - center);
            if (hasPreferred && preferred.has(keys[end])) favorites++;
            const start = end + 1 - qty;
            if (start < left) continue;
            if (start > left) {
              const sOld = rowSeats[start - 1];
              subtotalPaise -= sOld.pricePaise;
              distance -= sOld.centerDistance ?? Math.abs(sOld.ordinal - center);
              if (hasPreferred && preferred.has(keys[start - 1])) favorites--;
            }
            sawContiguous = true;
            if (!Number.isSafeInteger(subtotalPaise) || budgetPaise > 0 && subtotalPaise > budgetPaise) continue;
            sawWithinBudget = true;
            if (enforceGap && (start - left === 1 || right - end === 2)) {
              sawOnlyIsolatedGap = true;
              continue;
            }
            const score = favorites * 1e5 + baseScore - distance * invQty10 - subtotalPaise * 1e-4;
            const tail = candidates.length === maxCandidates ? candidates[maxCandidates - 1] : null;
            if (tail !== null && (score < tail.score || score === tail.score && rowSeats[start].id >= tail.seatIds[0])) {
              continue;
            }
            let index = candidates.length;
            for (let ci = 0; ci < candidates.length; ci++) {
              const other = candidates[ci];
              if (score > other.score || score === other.score && rowSeats[start].id < other.seatIds[0]) {
                index = ci;
                break;
              }
            }
            const group = rowSeats.slice(start, end + 1);
            const seatIds = new Array(qty);
            for (let gi = 0; gi < qty; gi++) seatIds[gi] = group[gi].id;
            const reason = [
              favorites === qty ? "Exact preferred seat match" : favorites ? "Includes preferred seats" : "",
              (rRank === void 0 ? "Row " : "Preferred row ") + row,
              category
            ].filter(Boolean).join(" \xB7 ");
            candidates.splice(index, 0, {
              seats: group,
              seatIds,
              subtotalPaise,
              category,
              row,
              score,
              reason
            });
            if (candidates.length > maxCandidates) candidates.pop();
          }
        }
        left = right;
      }
    }
    const elapsedMs = performance.now() - started;
    if (candidates.length === 0) {
      let rejectionReason = "No valid contiguous seat block matches your criteria.";
      if (!sawAllowedCategory) {
        rejectionReason = "No seats match your permitted categories (fallback disabled).";
      } else if (!sawAllowedRow) {
        rejectionReason = "No seats match your preferred rows (fallback disabled).";
      } else if (!sawAnyAvailable) {
        rejectionReason = "No available seats remain in the eligible rows/categories.";
      } else if (!sawContiguous) {
        rejectionReason = `No contiguous block of ${qty} seat(s) without crossing an aisle or gap.`;
      } else if (!sawWithinBudget) {
        rejectionReason = `Available contiguous blocks exceed your budget cap.`;
      } else if (sawOnlyIsolatedGap) {
        rejectionReason = `Every valid block would violate the isolated-single-seat gap rule.`;
      }
      return {
        ok: false,
        selected: null,
        alternatives: [],
        rejectionReason,
        consideredSeats: seats.length,
        elapsedMs
      };
    }
    return {
      ok: true,
      selected: candidates[0],
      alternatives: candidates.slice(1, 1 + maxAlternatives),
      rejectionReason: null,
      consideredSeats: seats.length,
      elapsedMs
    };
  }

  // src/core/showMatcher.ts
  function identity(value) {
    return normalizeText(value).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  }
  function filmTitle(value) {
    return identity(value?.replace(/\s*\((?:U|A|U\/?A(?:\s*(?:7|13|16)\+)?)\)\s*$/i, ""));
  }
  var VALID_TIME_RE = /^\d{2}:\d{2}$/;
  function compileWishMatcher(wish) {
    const venueNeedles = [wish.venue, ...wish.altVenues].map(identity);
    const venueIdNeedles = [wish.venueId ?? "", ...wish.altVenueIds ?? []].map((v) => normalizeText(v));
    const windowStart = normalizeTimeToken(wish.timeFrom);
    const windowEnd = normalizeTimeToken(wish.timeTo);
    return {
      wishId: wish.id,
      titleNeedle: filmTitle(wish.movieTitle),
      titleAliases: (wish.movieAliases ?? []).map(filmTitle).filter(Boolean),
      screeningPath: wish.screeningPath,
      cityNeedle: normalizeText(wish.city),
      primaryVenueNeedle: normalizeText(wish.venue),
      branchNeedle: identity(wish.branch),
      venueNeedles,
      venueIdNeedles,
      listingUrls: [wish.listingUrl, ...wish.altListingUrls ?? []],
      dateToken: wish.date.trim(),
      timeToken: normalizeTimeToken(wish.showtime),
      windowStart,
      windowEnd,
      hasWindow: Boolean(windowStart || windowEnd),
      isOvernightWindow: Boolean(windowStart && windowEnd && windowStart > windowEnd),
      languageNeedle: normalizeText(wish.language),
      formatNeedle: normalizeText(wish.format),
      budgetPaise: wish.budgetPaise,
      quantity: wish.quantity
    };
  }
  function venuePriority(candidateVenue, candidateBranch, candidateVenueId, matcher2) {
    const hasVenueIds = matcher2.venueIdNeedles.some(Boolean);
    if (!matcher2.venueNeedles.some(Boolean) && !hasVenueIds) return 0;
    const venueId = normalizeText(candidateVenueId);
    if (venueId && hasVenueIds) {
      const idIdx = matcher2.venueIdNeedles.findIndex((id) => id && id === venueId);
      if (idIdx >= 0) return idIdx;
    }
    const venue = identity(candidateVenue);
    const branch = identity(candidateBranch);
    const full = branch ? `${venue} ${branch}` : venue;
    return matcher2.venueNeedles.findIndex((needle, index) => {
      if (venueId && matcher2.venueIdNeedles[index] && venueId !== matcher2.venueIdNeedles[index]) return false;
      if (!needle || needle !== venue && needle !== full && !(index === 0 && matcher2.branchNeedle && venue === needle + " " + matcher2.branchNeedle)) return false;
      return index !== 0 || !matcher2.branchNeedle || branch === matcher2.branchNeedle || !branch && venue.includes(matcher2.branchNeedle);
    });
  }
  function timeMatches(time, matcher2) {
    if (!VALID_TIME_RE.test(time)) return false;
    const { windowStart, windowEnd, timeToken, isOvernightWindow, hasWindow } = matcher2;
    if (windowStart && !VALID_TIME_RE.test(windowStart) || windowEnd && !VALID_TIME_RE.test(windowEnd)) return false;
    if (isOvernightWindow) return time >= windowStart || time <= windowEnd;
    if (hasWindow) return (!windowStart || time >= windowStart) && (!windowEnd || time <= windowEnd);
    return !timeToken || time === timeToken;
  }
  function sameListing(expected, actual) {
    try {
      const a = new URL(expected);
      const b = new URL(actual);
      return a.origin === b.origin && a.pathname.replace(/\/$/, "") === b.pathname.replace(/\/$/, "") && (a.hostname === "in.bookmyshow.com" || a.search === b.search);
    } catch {
      return false;
    }
  }
  function matchShows(shows, matcher2, listingUrl) {
    const eligible = [];
    for (let i = 0; i < shows.length; i++) {
      const show = shows[i];
      if (!show.available || show.soldOut || !show.id || !show.title || !show.venue) continue;
      if (matcher2.screeningPath && show.id !== matcher2.screeningPath) continue;
      if (matcher2.titleNeedle) {
        const title = filmTitle(show.title);
        if (title !== matcher2.titleNeedle && !matcher2.titleAliases.includes(title)) continue;
      }
      if (matcher2.cityNeedle && normalizeText(show.city) !== matcher2.cityNeedle) continue;
      if (matcher2.dateToken && show.date !== matcher2.dateToken) continue;
      if (matcher2.languageNeedle && normalizeText(show.language) !== matcher2.languageNeedle) continue;
      if (matcher2.formatNeedle && normalizeText(show.format) !== matcher2.formatNeedle) continue;
      const priority = venuePriority(show.venue, show.branch, show.venueId, matcher2);
      if (priority < 0) continue;
      const expected = matcher2.listingUrls[priority];
      if (listingUrl && expected && !sameListing(expected, listingUrl)) continue;
      const token = normalizeTimeToken(show.timeText);
      if (!timeMatches(token, matcher2)) continue;
      if (show.priceFromPaise != null) {
        if (!Number.isSafeInteger(show.priceFromPaise) || show.priceFromPaise < 0) continue;
        if (matcher2.budgetPaise > 0 && show.priceFromPaise * matcher2.quantity > matcher2.budgetPaise) continue;
      }
      const overnight = matcher2.isOvernightWindow && token < matcher2.windowStart;
      eligible.push({
        show,
        priority,
        token,
        order: (overnight ? "1" : "0") + token,
        price: show.priceFromPaise ?? Number.MAX_SAFE_INTEGER
      });
    }
    eligible.sort(
      (a, b) => a.priority - b.priority || (a.order < b.order ? -1 : a.order > b.order ? 1 : 0) || a.price - b.price || (a.show.id < b.show.id ? -1 : a.show.id > b.show.id ? 1 : 0)
    );
    if (eligible.length === 0) {
      return {
        matched: null,
        candidates: [],
        duplicateShowIds: [],
        ambiguous: false,
        reason: "No available screening matches your title, venue, date, time, language, and format."
      };
    }
    const best = eligible[0];
    const tied = [];
    for (let i = 0; i < eligible.length; i++) {
      const item = eligible[i];
      if (item.priority === best.priority && item.token === best.token) {
        tied.push(item.show);
      }
    }
    if (tied.length === 1) {
      return {
        matched: best.show,
        candidates: eligible.map((item) => item.show),
        duplicateShowIds: [],
        ambiguous: false,
        reason: `Matched ${best.show.title} at ${best.show.timeText}${best.show.screenLabel ? ` (${best.show.screenLabel})` : ""}.`
      };
    }
    return {
      matched: best.show,
      candidates: tied,
      duplicateShowIds: tied.map((s) => s.id),
      ambiguous: true,
      reason: `${tied.length} matching screenings share this showtime. Confirm the screen before continuing.`
    };
  }

  // src/content/highlight.ts
  function clearHighlights(doc) {
    doc.querySelectorAll(".bmw-ext-highlight-show").forEach((el) => {
      el.classList.remove("bmw-ext-highlight-show");
    });
    doc.querySelectorAll(".bmw-ext-highlight-seat").forEach((el) => {
      el.classList.remove("bmw-ext-highlight-seat");
    });
  }
  function highlightElements(doc, showEls, seatEls) {
    clearHighlights(doc);
    for (const el of showEls) {
      if (el) el.classList.add("bmw-ext-highlight-show");
    }
    for (const el of seatEls) {
      if (el) el.classList.add("bmw-ext-highlight-seat");
    }
  }
  function showStatusBanner(doc, title, detail, tone = "ok") {
    let banner = doc.getElementById("bmw-ext-status-banner");
    if (!banner) {
      banner = doc.createElement("div");
      banner.id = "bmw-ext-status-banner";
      banner.className = "bmw-ext-banner";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      doc.body?.appendChild(banner);
    }
    banner.setAttribute("data-tone", tone);
    banner.textContent = "";
    const strong = doc.createElement("strong");
    strong.textContent = title;
    banner.appendChild(strong);
    if (detail) {
      banner.appendChild(doc.createElement("br"));
      banner.appendChild(doc.createTextNode(detail));
    }
  }
  function removeStatusBanner(doc) {
    doc.getElementById("bmw-ext-status-banner")?.remove();
  }

  // src/content/observer.ts
  function createCoalescedObserver(doc, onChange, rootSelector, shouldSuppress) {
    let observer2 = null;
    let scheduled = false;
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (shouldSuppress?.()) return;
        onChange();
      });
    };
    const getTarget = () => {
      if (rootSelector) {
        const scoped = doc.querySelector(rootSelector);
        if (scoped) return scoped;
      }
      return doc.body || doc.documentElement;
    };
    return {
      start() {
        if (observer2) return;
        const target = getTarget();
        if (!target) return;
        observer2 = new MutationObserver((mutations) => {
          if (shouldSuppress?.()) return;
          const banner = doc.getElementById("bmw-ext-status-banner");
          let relevant = false;
          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (banner && (m.target === banner || banner.contains(m.target))) continue;
            if (m.type === "attributes" && m.attributeName === "class") {
              const withoutHighlight = (v) => (v ?? "").split(/\s+/).filter((c) => c && !c.startsWith("bmw-ext-highlight-")).join(" ");
              if (withoutHighlight(m.oldValue) === withoutHighlight(m.target.getAttribute("class"))) continue;
            }
            if (m.type === "childList" && [...m.addedNodes, ...m.removedNodes].every(
              (node) => node instanceof Element && node.id === "bmw-ext-status-banner"
            )) continue;
            relevant = true;
            break;
          }
          if (relevant) schedule();
        });
        observer2.observe(target, {
          childList: true,
          characterData: true,
          subtree: true,
          attributes: true,
          attributeOldValue: true,
          attributeFilter: [
            "data-bmw-page",
            "data-bmw-available",
            "data-bmw-sold-out",
            "data-bmw-price-paise",
            "data-bmw-time",
            "data-bmw-show-id",
            "data-bmw-total-paise",
            "aria-label",
            "aria-selected",
            "aria-checked",
            "aria-hidden",
            "aria-busy",
            "href",
            "class",
            "selected",
            "checked",
            "value",
            "data-showtime",
            "data-showtime-id",
            "data-seat",
            "data-price",
            "data-status",
            "data-screen",
            "hidden",
            "data-bmw-selected",
            "data-bmw-quantity-selected",
            "data-bmw-seats",
            "aria-disabled",
            "aria-pressed",
            "disabled"
          ]
        });
      },
      stop() {
        observer2?.disconnect();
        observer2 = null;
        scheduled = false;
      },
      triggerNow() {
        if (shouldSuppress?.()) return;
        onChange();
      }
    };
  }

  // src/content/index.ts
  var epoch = () => performance.timeOrigin + performance.now();
  var run;
  var matcher;
  var preferences;
  var signature = "";
  var restoring = true;
  var inFlight = false;
  var dirty = false;
  var selfMutating = false;
  var navigationPending = true;
  var restoreMs = 0;
  var workerStart = 0;
  var awaitingAction = null;
  var awaitingFromKind = null;
  var awaitingFromUrl = null;
  function connected() {
    try {
      if (chrome.runtime.id) return true;
    } catch {
    }
    observer.stop();
    run = void 0;
    return false;
  }
  async function reportToWorker(message) {
    try {
      if (connected()) return await chrome.runtime.sendMessage(message);
    } catch {
      if (connected()) {
        showStatusBanner(document, "Connection lost", "Check this tab before resuming the booking.", "warn");
      }
    }
    return { ok: false };
  }
  function bind(next) {
    if (next?.preset && run?.runId !== next.runId) {
      matcher = compileWishMatcher(next.preset);
      preferences = compileSeatPreferences(next.preset);
      signature = "";
      awaitingAction = null;
      awaitingFromKind = null;
      awaitingFromUrl = null;
    }
    run = next;
  }
  function buildSignature(state) {
    const showSig = state.shows.length ? state.shows.map((s) => `${s.id}:${s.available ? 1 : 0}:${s.soldOut ? 1 : 0}:${s.timeText}:${s.priceFromPaise ?? ""}`).join("|") : "";
    const rankSig = state.ranking ? `${state.ranking.seatIds.join(",")}:${state.ranking.subtotalPaise}` : "";
    const co = state.checkout;
    const coSig = co ? `${co.seatIds.join(",")}:${co.subtotalPaise ?? ""}:${co.feesPaise ?? ""}:${co.totalPaise ?? ""}:${co.expiresAtIso ?? ""}` : "";
    return [
      state.url,
      state.kind,
      state.screeningId ?? "",
      state.isLoading ? "1" : "0",
      state.quantitySelected ?? "",
      state.quantityReady,
      state.proceedReady,
      state.contactReady,
      state.pickerStep,
      state.hasAccessibleSeatPicker,
      state.hasTermsModal,
      state.selectedSeatIds.join(","),
      state.hasFoodSkip ? "1" : "0",
      state.hold ?? "",
      state.actionId ?? "",
      state.errorCode ?? "",
      state.rejection ?? "",
      rankSig,
      coSig,
      showSig
    ].join("#");
  }
  function showBoundary(state) {
    switch (state.kind) {
      case "ACCESS_DENIED":
      case "RATE_LIMITED":
        showStatusBanner(
          document,
          state.kind === "ACCESS_DENIED" ? "Access denied" : "Rate limited",
          state.message || "Wait for the site to allow access.",
          "danger"
        );
        break;
      case "LOGIN":
        showStatusBanner(document, "Sign in", "Use the official page, then resume.", "warn");
        break;
      case "WAITING_ROOM":
        showStatusBanner(document, "Waiting room", "Keep this tab open for the queue.", "warn");
        break;
      case "TERMS":
        showStatusBanner(document, "Approval required", "Review the cinema terms directly on the page.", "warn");
        break;
      case "CONTACT":
        showStatusBanner(document, "Contact details", "Complete the official form to see payment options.", "warn");
        break;
      case "CHECKOUT":
        showStatusBanner(document, "Human control", "Review the seats and final amount in this tab.", "ok");
        break;
      default:
        removeStatusBanner(document);
    }
  }
  function rank(state, current) {
    const result = rankSeats(state.seats, preferences, {
      maxAlternatives: 0,
      rejectedSeatIds: current.rejectedSeatIds
    });
    const group = result.selected;
    state.ranking = group && { seatIds: group.seatIds, subtotalPaise: group.subtotalPaise, reason: group.reason };
    state.rejection = result.rejectionReason;
    return result;
  }
  function verifySimulatorSeatsBeforeProceed(doc, ids, expectedSubtotalPaise, expectedQty) {
    const meta = doc.querySelector("[data-bmw-page]");
    if (!meta) return false;
    if (Number(meta.dataset.bmwQuantitySelected ?? 0) !== expectedQty) return false;
    if (doc.querySelector("[data-bmw-terms-modal]")) return false;
    const selectedNodes = doc.querySelectorAll('[data-bmw-selected="true"]');
    if (selectedNodes.length !== ids.length) return false;
    const idSet = new Set(ids);
    let subtotal = 0;
    for (let i = 0; i < selectedNodes.length; i++) {
      const el = selectedNodes[i];
      const sid = (el.dataset.bmwSeatId ?? "").toUpperCase();
      if (!idSet.has(sid) || el.dataset.bmwAvailable !== "true" || el.hasAttribute("disabled")) {
        return false;
      }
      const price = Number(el.dataset.bmwPricePaise ?? 0);
      if (!Number.isSafeInteger(price) || price <= 0) return false;
      subtotal += price;
    }
    return subtotal === expectedSubtotalPaise;
  }
  function perform(adapter, state, current, action) {
    if (location.href !== state.url || !current.preset || !current.matchedShow) return false;
    selfMutating = true;
    try {
      const live = current.mode === "LIVE_ASSIST";
      const fresh = live ? adapter.readPageState(document, new URL(location.href), current.preset) : void 0;
      if (fresh && (fresh.kind !== state.kind || fresh.screeningId !== state.screeningId || fresh.isLoading)) return false;
      if (action.endsWith("/confirm_quantity")) {
        return !!fresh?.quantityReady && !!adapter.confirmQuantity?.(document, current.preset.quantity);
      }
      if (action.includes("/picker/")) {
        return !!fresh?.pickerStep && fresh.pickerStep === state.pickerStep && !!adapter.adjustPicker?.(document, fresh.pickerStep);
      }
      if (action.endsWith("/contact")) {
        return !!fresh?.contactReady && buildSignature(fresh) === buildSignature(state) && !!adapter.continueContact?.(document);
      }
      if (action.endsWith("/quantity")) {
        const meta = document.querySelector("[data-bmw-page]");
        if (meta && meta.dataset.bmwPage && meta.dataset.bmwPage.toUpperCase() !== "QUANTITY") return false;
        if (meta && (meta.dataset.bmwScreening || void 0) !== state.screeningId) return false;
        return Boolean(adapter.selectQuantity?.(document, current.preset.quantity));
      }
      if (action.endsWith("/food")) {
        if (document.querySelector("[data-bmw-terms-modal]")) return false;
        return state.hasFoodSkip === true && Boolean(adapter.skipFood?.(document));
      }
      if (action.endsWith("/open_accessible")) {
        return state.hasAccessibleSeatPicker === true && Boolean(adapter.openAccessibleSeats?.(document));
      }
      if (action.endsWith("/terms")) {
        return state.kind === "TERMS" && state.hasTermsModal === true && Boolean(adapter.acceptTerms?.(document));
      }
      if (action.endsWith("/show")) {
        const latest2 = fresh ?? adapter.readPageState(document, new URL(location.href));
        if (latest2.kind !== state.kind || latest2.hasTermsModal) return false;
        const chosen = matchShows(latest2.shows, matcher, latest2.url).candidates.filter(
          (s) => s.id === current.confirmedShowId
        );
        if (chosen.length !== 1 || !current.event || !sameScreening(current.event, chosen[0])) return false;
        return Boolean(adapter.selectShow?.(document, chosen[0].id));
      }
      const ids = current.suggestedSeats;
      if (ids.length !== current.preset.quantity || current.subtotalPaise === null) return false;
      const latest = fresh ?? adapter.readPageState(document, new URL(location.href));
      if (latest.kind !== state.kind || latest.screeningId !== state.screeningId || latest.hasTermsModal) return false;
      const group = rank(latest, current).selected;
      if (!group || group.subtotalPaise !== current.subtotalPaise || ids.join() !== group.seatIds.join() || latest.quantitySelected !== state.quantitySelected || latest.selectedSeatIds.some((id) => !ids.includes(id))) {
        return false;
      }
      const needed = ids.filter((id) => !latest.selectedSeatIds.includes(id));
      if (live) {
        if (action.endsWith("/proceed")) {
          return !!latest.proceedReady && !needed.length && latest.selectedSeatIds.length === ids.length && !!adapter.proceedFromSeatMap?.(document, action);
        }
        return !!needed.length && action === current.runId + "/select/" + encodeURIComponent(needed[0]) && !!adapter.selectSeats?.(document, [needed[0]]);
      }
      if (needed.length && !adapter.selectSeats?.(document, needed)) return false;
      if (current.platform === "simulator" && !verifySimulatorSeatsBeforeProceed(document, ids, group.subtotalPaise, current.preset.quantity)) {
        return false;
      }
      return Boolean(adapter.proceedFromSeatMap?.(document, action));
    } finally {
      queueMicrotask(() => {
        selfMutating = false;
      });
    }
  }
  function highlight(adapter, state, current) {
    if (current.phase === "RECONCILING" || current.pageKind === "CHECKOUT" && !current.handoffReady) {
      showStatusBanner(document, "Review required", current.statusMessage, "warn");
    } else if (state.kind === "SEAT_MAP" && state.seats.length) {
      const ids = current.suggestedSeats;
      highlightElements(document, [], ids.map((id) => adapter.findSeatElement?.(document, id) ?? null));
      showStatusBanner(
        document,
        ids.length ? `Suggested ${ids.join(" + ")}` : "No valid seats",
        current.seatReason ?? "",
        ids.length ? "ok" : "warn"
      );
    } else if (state.shows.length) {
      const shows = current.candidateShows.length ? current.candidateShows : current.matchedShow ? [current.matchedShow] : [];
      highlightElements(document, shows.map((s) => adapter.findShowElement?.(document, s) ?? null), []);
      if (shows.length) {
        showStatusBanner(document, shows.length > 1 ? "Choose a screening" : "Show matched", current.statusMessage);
      }
    } else {
      clearHighlights(document);
      showBoundary(state);
    }
  }
  async function evaluate(force = false, incoming, received = epoch(), request, claimedVersion) {
    if (!connected()) return { ok: false };
    const url = new URL(location.href);
    const adapter = resolveAdapter(url);
    if (!adapter) return { ok: false };
    const current = run;
    if (inFlight) {
      if (!incoming) dirty = true;
      return incoming ? { ok: false, error: "Evaluation already in flight." } : { ok: true };
    }
    const start = epoch();
    const state = adapter.readPageState(document, url, current?.preset);
    const detected = epoch();
    if (awaitingAction && !incoming) {
      const responseArrived = state.url !== awaitingFromUrl || state.kind !== awaitingFromKind || state.actionId === awaitingAction;
      if (!responseArrived) {
        return { ok: true };
      }
      awaitingAction = null;
      awaitingFromKind = null;
      awaitingFromUrl = null;
    }
    if (!current?.preset || ["COMPLETED", "HUMAN_CONTROL", "RECONCILING"].includes(current.phase)) {
      if (!current) showBoundary(state);
      return { ok: !incoming };
    }
    const wish = current.preset;
    const events = [];
    const trace = (stage, timestampMs, durationMs = 0, bucket = "extension", note, ok = true) => {
      events.push({ runId: current.runId, stage, timestampMs, durationMs, bucket, note, ok });
    };
    trace("page_detect", detected, detected - start, "extension", state.kind);
    const listing = state.kind === "LISTING" || state.kind === "SHOWTIMES";
    if (incoming && (!listing || current.phase !== "ARMED" || current.listingUrl !== state.url)) {
      return { ok: false, error: "Armed listing does not match current tab." };
    }
    let event = incoming;
    if (listing) {
      const result = matchShows(state.shows, matcher, state.url);
      if (!event && current.phase === "ARMED" && !wish.waitForEvent && !wish.minNewSeats && result.matched) {
        event = listingEvent(result.matched, Date.now());
      }
      if (event) {
        trace("event_received", received);
        const error = eventError(event, wish, Date.now());
        const candidate = result.candidates.find((s) => s.id === event.showId);
        if (error || !candidate || !sameScreening(event, candidate) || !result.ambiguous && candidate.id !== result.matched?.id) {
          return { ok: false, error: error ?? "Signal differs from the preferred visible screening." };
        }
        const validated = epoch();
        trace("event_validated", validated, validated - received);
        trace("preset_match", validated, validated - detected);
        trace("event_to_match", validated, validated - received);
      }
    }
    if (state.kind === "SEAT_MAP" && state.seats.length && current.matchedShow) {
      trace("seat_map_ready", start);
      const ranked = rank(state, current);
      const rankedAt = epoch();
      trace("seat_score", rankedAt, ranked.elapsedMs, "extension", void 0, ranked.ok);
      if (ranked.ok) trace("group_ready", rankedAt, rankedAt - start);
    }
    const next = buildSignature(state);
    if (!force && signature === next) return { ok: true };
    signature = next;
    if (navigationPending) {
      navigationPending = false;
      trace("msg_roundtrip", start, restoreMs);
      if (workerStart > 0) {
        trace("worker_start", start, workerStart);
      }
      const nav = performance.getEntriesByType("navigation")[0];
      if (nav && !listing) {
        trace("navigation", start, start - performance.timeOrigin, "external", state.kind);
        trace(
          "response_wait",
          performance.timeOrigin + nav.responseStart,
          Math.max(0, nav.responseStart - nav.requestStart),
          "external",
          state.kind
        );
        trace(
          "tls",
          performance.timeOrigin + nav.connectEnd,
          nav.secureConnectionStart ? Math.max(0, nav.connectEnd - nav.secureConnectionStart) : 0,
          "external",
          state.kind
        );
      }
    }
    if (state.kind === "TERMS") trace("terms_prompt", detected);
    if (state.kind === "CONFIRMING") trace("confirmation", detected, 0, "external", "confirming");
    if (state.kind === "CONTACT") trace("contact_details", detected);
    if (state.kind === "CHECKOUT" && state.checkout) {
      trace("checkout_ready", detected, detected - start);
    }
    const report = {
      type: "CONTENT_PAGE_STATE",
      runId: current.runId,
      version: claimedVersion ?? current.version,
      event,
      request,
      events,
      state: { ...state, seats: [] }
    };
    inFlight = true;
    try {
      const sent = epoch();
      const reply = await reportToWorker(report);
      if (!connected()) return { ok: false };
      if (run !== current || !reply.run || reply.run.runId !== current.runId) {
        return { ok: false, error: reply.error };
      }
      bind(reply.run);
      if (!reply.ok) return reply;
      if (reply.action) {
        const actionEvents = [];
        const pushAction = (stage2, ts, dur, ok2 = true) => {
          actionEvents.push({ runId: current.runId, stage: stage2, timestampMs: ts, durationMs: dur, bucket: "extension", ok: ok2 });
        };
        const actionStart = epoch();
        pushAction("msg_roundtrip", actionStart, actionStart - sent);
        if (state.kind === "SEAT_MAP") pushAction("action_start", actionStart, actionStart - start);
        if (current.mode === "SIMULATOR") {
          awaitingAction = reply.action;
          awaitingFromKind = state.kind;
          awaitingFromUrl = state.url;
        }
        let ok = false;
        try {
          ok = perform(adapter, state, reply.run, reply.action);
        } catch {
        }
        if (!ok && current.mode === "SIMULATOR") {
          awaitingAction = null;
          awaitingFromKind = null;
          awaitingFromUrl = null;
        }
        const stage = state.kind === "CONTACT" ? "contact_continue" : reply.action.endsWith("/proceed") ? "seat_proceed" : state.kind === "SEAT_MAP" ? "seat_select" : state.kind === "QUANTITY" ? "quantity_ready" : state.kind === "FOOD" ? "food_skip" : state.kind === "TERMS" ? "confirmation" : "show_nav";
        const actionEnd = epoch();
        pushAction(stage, actionEnd, actionEnd - actionStart, ok);
        void reportToWorker({
          type: "CONTENT_ACTION_RESULT",
          runId: current.runId,
          action: reply.action,
          ok,
          events: actionEvents
        });
        if (ok && current.mode === "SIMULATOR") {
          dirty = false;
          return { ok: true };
        }
        if (ok && current.mode === "LIVE_ASSIST") {
          dirty = true;
          return { ok: true };
        }
      }
      highlight(adapter, state, reply.run);
      return { ok: true };
    } finally {
      inFlight = false;
      if (dirty && !awaitingAction) {
        dirty = false;
        void evaluate();
      } else {
        dirty = false;
      }
    }
  }
  chrome.runtime.onMessage.addListener((raw, _sender, respond) => {
    const msg = raw;
    if (msg.type === "CONTENT_PING") {
      respond({ ok: true, probe: msg.probe, ts: performance.now(), url: location.href });
    } else if (msg.type === "CONTENT_READ_LISTING") {
      const url = new URL(location.href);
      const state = resolveAdapter(url)?.readPageState(document, url);
      if (state && (state.kind === "LISTING" || state.kind === "SHOWTIMES")) {
        respond({ ok: true, listing: { url: state.url, platform: state.platform, shows: state.shows } });
      } else {
        respond({ ok: false, error: "Open a cinema or movie listing first." });
      }
    } else if (msg.type === "AVAILABILITY_EVENT") {
      if (msg.runId !== run?.runId || msg.wishId !== run.wishId || msg.tabId !== run.tabId) {
        respond({ ok: false, error: "Run binding mismatch." });
        return;
      }
      const extra = raw;
      void evaluate(true, msg.event, extra.received, void 0, extra.claimedVersion).then(
        respond,
        () => respond({ ok: false, error: "Event evaluation failed." })
      );
      return true;
    } else if (msg.type === "SW_COMMAND") {
      restoring = false;
      if (msg.command === "STOP") {
        bind(void 0);
        clearHighlights(document);
        removeStatusBanner(document);
        respond({ ok: true });
        return;
      }
      if (run && run.runId === msg.run?.runId && msg.run.version < run.version) {
        respond({ ok: false });
        return;
      }
      if (inFlight && msg.command === "REFRESH_STATE" && run && run.runId === msg.run?.runId && msg.run.phase === run.phase) {
        dirty = true;
        respond({ ok: true });
        return;
      }
      bind(msg.run);
      const request = msg.command === "SELECT_SHOW" || msg.command === "SKIP_FOOD" || msg.command === "ACCEPT_SUGGESTION" ? msg.command : void 0;
      void evaluate(true, void 0, epoch(), request).then(respond, () => respond({ ok: false }));
      return true;
    }
  });
  var observer = createCoalescedObserver(
    document,
    () => {
      if (run && !restoring && !awaitingAction) void evaluate();
    },
    "[data-bmw-page]",
    () => selfMutating
  );
  observer.start();
  for (const eventName of ["input", "change"]) {
    document.addEventListener(eventName, () => {
      if (run?.mode === "LIVE_ASSIST" && !restoring && !selfMutating) void evaluate();
    }, true);
  }
  window.addEventListener("popstate", () => {
    awaitingAction = null;
    void evaluate();
  });
  window.addEventListener("hashchange", () => {
    awaitingAction = null;
    void evaluate();
  });
  if (document.readyState !== "complete") {
    window.addEventListener("load", () => {
      if (run && !restoring && !awaitingAction) void evaluate();
    }, { once: true });
  }
  async function restore() {
    const start = epoch();
    const context = await reportToWorker({ type: "CONTENT_GET_RUN" });
    restoreMs = epoch() - start;
    workerStart = context.workerStart ?? 0;
    if (!restoring || !connected()) return;
    restoring = false;
    bind(context.run);
    await evaluate(true);
  }
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      restoring = true;
      awaitingAction = null;
      void restore();
    }
  });
  void restore();
})();
//# sourceMappingURL=content.js.map
