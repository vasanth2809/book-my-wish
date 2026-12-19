export interface CoalescedObserver {
  start(): void;
  stop(): void;
  triggerNow(): void;
}

/**
 * Narrowly scoped MutationObserver that coalesces bursts of DOM mutations
 * onto a single microtask turn without polling or fixed sleeps.
 */
export function createCoalescedObserver(
  doc: Document,
  onChange: () => void,
  rootSelector?: string,
  shouldSuppress?: () => boolean,
): CoalescedObserver {
  let observer: MutationObserver | null = null;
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

  const getTarget = (): Node | null => {
    if (rootSelector) {
      const scoped = doc.querySelector(rootSelector);
      if (scoped) return scoped;
    }
    return doc.body || doc.documentElement;
  };

  return {
    start() {
      if (observer) return;
      const target = getTarget();
      if (!target) return;
      observer = new MutationObserver((mutations) => {
        if (shouldSuppress?.()) return;
        const banner = doc.getElementById('bmw-ext-status-banner');
        let relevant = false;
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (banner && (m.target === banner || banner.contains(m.target))) continue;
          if (m.type === 'attributes' && m.attributeName === 'class') {
            const withoutHighlight = (v: string | null) =>
              (v ?? '').split(/\s+/).filter(c => c && !c.startsWith('bmw-ext-highlight-')).join(' ');
            if (withoutHighlight(m.oldValue) === withoutHighlight((m.target as Element).getAttribute('class'))) continue;
          }
          if (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every(
            node => node instanceof Element && node.id === 'bmw-ext-status-banner',
          )) continue;
          relevant = true;
          break;
        }
        if (relevant) schedule();
      });
      observer.observe(target, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeOldValue: true,
        attributeFilter: [
          'data-bmw-page',
          'data-bmw-available',
          'data-bmw-sold-out',
          'data-bmw-price-paise',
          'data-bmw-time',
          'data-bmw-show-id',
          'data-bmw-total-paise',
          'aria-label', 'aria-selected', 'aria-checked', 'aria-hidden', 'aria-busy',
          'href', 'class', 'selected', 'checked', 'value', 'data-showtime', 'data-showtime-id',
          'data-seat', 'data-price', 'data-status', 'data-screen',
          'hidden',
          'data-bmw-selected',
          'data-bmw-quantity-selected',
          'data-bmw-seats',
          'aria-disabled',
          'aria-pressed',
          'disabled',
        ],
      });
    },
    stop() {
      observer?.disconnect();
      observer = null;
      scheduled = false;
    },
    triggerNow() {
      if (shouldSuppress?.()) return;
      onChange();
    },
  };
}
