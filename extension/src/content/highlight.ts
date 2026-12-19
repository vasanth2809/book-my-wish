export function clearHighlights(doc: Document): void {
  doc.querySelectorAll('.bmw-ext-highlight-show').forEach((el) => {
    el.classList.remove('bmw-ext-highlight-show');
  });
  doc.querySelectorAll('.bmw-ext-highlight-seat').forEach((el) => {
    el.classList.remove('bmw-ext-highlight-seat');
  });
}

export function highlightElements(
  doc: Document,
  showEls: Array<HTMLElement | null>,
  seatEls: Array<HTMLElement | null>,
): void {
  clearHighlights(doc);
  for (const el of showEls) {
    if (el) el.classList.add('bmw-ext-highlight-show');
  }
  for (const el of seatEls) {
    if (el) el.classList.add('bmw-ext-highlight-seat');
  }
}

export function showStatusBanner(
  doc: Document,
  title: string,
  detail: string,
  tone: 'ok' | 'warn' | 'danger' = 'ok',
): void {
  let banner = doc.getElementById('bmw-ext-status-banner');
  if (!banner) {
    banner = doc.createElement('div');
    banner.id = 'bmw-ext-status-banner';
    banner.className = 'bmw-ext-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    doc.body?.appendChild(banner);
  }
  banner.setAttribute('data-tone', tone);
  banner.textContent = '';
  const strong = doc.createElement('strong');
  strong.textContent = title;
  banner.appendChild(strong);
  if (detail) {
    banner.appendChild(doc.createElement('br'));
    banner.appendChild(doc.createTextNode(detail));
  }
}

export function removeStatusBanner(doc: Document): void {
  doc.getElementById('bmw-ext-status-banner')?.remove();
}
