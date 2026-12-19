import { formatCountdownFromIso, formatINR, formatTimeShort, rupeesToPaise } from '../shared/format';
import { ACTIVE_KEY, STORAGE_KEY, summarizeTimings, TIMINGS_KEY } from '../shared/schema';
import type {
  BookingWish,
  ExtensionStoreData,
  PlatformId,
  RunOutcome,
  RunRecord,
  ShowCandidate,
} from '../shared/types';
import { SEEDED_VENUES } from '../shared/venues';
import { createWishDraft } from '../shared/wishDraft';

type TabView = 'run' | 'wishes' | 'timing';

let currentTabId: number | null = null;
let currentView: TabView = 'run';
let store: ExtensionStoreData | null = null;
let timingCount = 0;
let activeRun: RunRecord | null = null;
let editingWish: BookingWish | null = null;
let listingChoices: { url: string; platform: PlatformId; shows: ShowCandidate[] } | null = null;
let toastMsg: string | null = null;
let toastTimer: number | null = null;
let countdownTimer: number | null = null;
let refreshTimer: number | null = null;
let lastRenderMs = 0;
let lastPanelRenderKey = '';

function showToast(message: string): void {
  toastMsg = message;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMsg = null;
    render();
  }, 2800);
  render();
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  children: Array<Node | string | null | undefined> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

async function resolveActiveTab(): Promise<number | null> {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const active = tabs.find(t => t.active);
  const supported = tabs.filter(t => /^https:\/\/in\.bookmyshow\.com\/|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(t.url ?? ''));
  supported.sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  return supported[0]?.id ?? active?.id ?? null;
}

async function refreshState(forceRender = true): Promise<void> {
  const tabId = await resolveActiveTab();
  if (tabId !== currentTabId) listingChoices = null;
  currentTabId = tabId;
  const includeTimings = currentView === 'timing';
  const res = (await chrome.runtime.sendMessage({
    type: 'PANEL_GET_STATE',
    tabId: currentTabId ?? undefined,
    includeTimings,
  })) as { ok: boolean; store?: ExtensionStoreData; timingCount?: number; activeRun?: RunRecord | null };
  if (res?.ok && res.store) {
    store = res.store;
    timingCount = typeof res.timingCount === 'number' ? res.timingCount : res.store.timings.length;
    activeRun = Object.values(store.activeRuns).find(r => !['COMPLETED', 'STOPPED'].includes(r.phase)) ?? res.activeRun ?? null;
    if (activeRun?.tabId != null) currentTabId = activeRun.tabId;
    if (forceRender && !(currentView === 'wishes' && editingWish !== null)) {
      render();
    }
  }
}

function scheduleRefresh(immediate = false): void {
  if (immediate) {
    if (refreshTimer !== null) {
      window.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    void refreshState();
    return;
  }
  if (refreshTimer !== null) return;
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void refreshState();
  }, 60);
}

function selectedWish(): BookingWish | null {
  if (!store) return null;
  if (activeRun?.preset && !['COMPLETED', 'STOPPED'].includes(activeRun.phase)) return activeRun.preset;
  const id = activeRun?.wishId ?? store.settings.selectedWishId;
  return store.wishes.find((w) => w.id === id) ?? store.wishes[0] ?? null;
}

function wishTime(wish: BookingWish): string {
  if (wish.timeFrom || wish.timeTo) return `${wish.timeFrom || 'Any time'} – ${wish.timeTo || 'Any time'}`;
  return wish.showtime || 'Any time';
}

function wishBudget(wish: BookingWish): string {
  return wish.budgetPaise > 0 ? formatINR(wish.budgetPaise) : 'No cap';
}

function toneForPhase(phase: RunRecord['phase'] | undefined): string {
  switch (phase) {
    case 'RUNNING':
    case 'COMPLETED':
      return 'lime';
    case 'HUMAN_CONTROL':
      return 'lilac';
    case 'WAITING_USER':
    case 'PAUSED':
    case 'RECONCILING':
      return 'amber';
    case 'ERROR':
      return 'danger';
    default:
      return '';
  }
}

async function runControl(
  command: 'START' | 'ARM' | 'PAUSE' | 'RESUME' | 'STOP' | 'TAKE_OVER' | 'SKIP_FOOD' | 'SELECT_SHOW',
  payload?: { showId?: string; wishId?: string; reviewTerms?: boolean; continueContact?: boolean },
): Promise<void> {
  if (currentTabId === null) {
    showToast('No active Chrome tab found.');
    return;
  }
  const res = (await chrome.runtime.sendMessage({
    type: 'PANEL_RUN_CONTROL',
    tabId: currentTabId,
    command,
    payload,
  })) as { ok: boolean; error?: string; activeRun?: RunRecord | null; store?: ExtensionStoreData };
  if (res?.ok) {
    if (res.store) store = res.store;
    activeRun = res.activeRun ?? null;
    if (activeRun?.tabId != null) currentTabId = activeRun.tabId;
    render();
  } else {
    showToast(res?.error || 'Could not update run.');
  }
}

async function recordOutcome(outcome: Exclude<RunOutcome, null>): Promise<void> {
  if (currentTabId === null) return;
  const res = (await chrome.runtime.sendMessage({
    type: 'PANEL_RECORD_OUTCOME',
    tabId: currentTabId,
    outcome,
  })) as { ok: boolean; activeRun?: RunRecord | null; store?: ExtensionStoreData };
  if (res?.ok) {
    if (res.store) store = res.store;
    activeRun = res.activeRun ?? null;
    showToast(`Outcome recorded: ${outcome.replace('_', ' ')}`);
  }
}

async function sendHandoff(): Promise<void> {
  if (currentTabId === null) return;
  const res = (await chrome.runtime.sendMessage({
    type: 'PANEL_SEND_HANDOFF',
    tabId: currentTabId,
  })) as { ok: boolean; activeRun?: RunRecord | null; handoff?: { status: string; lastError?: string } };
  if (res?.activeRun) activeRun = res.activeRun;
  if (res?.ok) showToast('Handoff sent to Book My Wish deck.');
  else showToast(res?.handoff?.lastError || 'Deck receiver disconnected.');
  render();
}

async function exportTimings(format: 'json' | 'csv'): Promise<void> {
  const res = (await chrome.runtime.sendMessage({
    type: 'PANEL_EXPORT_TIMINGS',
    format,
  })) as { ok: boolean; content?: string };
  if (!res?.ok || !res.content) return;
  const blob = new Blob([res.content], {
    type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bmw-timings-${Date.now()}.${format}`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported sanitized ${format.toUpperCase()} timing report.`);
}

function renderRunView(): HTMLElement {
  const wrap = el('div', { class: 'content' });
  const wish = selectedWish();

  // Active Wish summary card
  const wishCard = el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('span', { class: 'card-title' }, ['Selected wish']),
      el(
        'span',
        { class: 'mode-badge', 'data-mode': wish?.platform === 'simulator' ? 'SIMULATOR' : 'LIVE_ASSIST' },
        [
          wish?.platform === 'simulator'
            ? 'Simulator'
            : store?.settings.autoAdvanceLive
              ? 'Auto live'
              : 'Live assist',
        ],
      ),
    ]),
  ]);

  if (wish) {
    wishCard.appendChild(
      el('div', { class: 'kv-grid' }, [
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Movie']),
          el('div', { class: 'kv-value' }, [wish.movieTitle || 'Any compatible movie']),
        ]),
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Venue']),
          el('div', { class: 'kv-value' }, [`${wish.venue}${wish.branch ? ` · ${wish.branch}` : ''}`]),
        ]),
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Showtime']),
          el('div', { class: 'kv-value tabular' }, [[wish.date, wishTime(wish)].filter(Boolean).join(' · ')]),
        ]),
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Qty / Cap']),
          el('div', { class: 'kv-value tabular' }, [`${wish.quantity} · ${wishBudget(wish)}`]),
        ]),
      ]),
    );
    if (wish.preferredRows.length > 0 || wish.preferredSeatIds.length > 0) {
      wishCard.appendChild(
        el('div', { class: 'hint' }, [
          `Prefs: ${[
            wish.preferredSeatIds.length ? `seats ${wish.preferredSeatIds.join(', ')}` : '',
            wish.preferredRows.length ? `rows ${wish.preferredRows.join(', ')}` : '',
            wish.preferredCategories.length ? wish.preferredCategories.join(' > ') : '',
          ]
            .filter(Boolean)
            .join(' · ')}`,
        ]),
      );
    }
  } else {
    wishCard.appendChild(el('div', { class: 'hint' }, ['Create a wish first in the Wishes tab.']));
  }
  wrap.appendChild(wishCard);

  // Run status & controls
  const runCard = el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('span', { class: 'card-title' }, ['Run status']),
      el(
        'span',
        { class: 'status-pill', 'data-tone': toneForPhase(activeRun?.phase) },
        [activeRun ? activeRun.phase.replace('_', ' ') : 'IDLE'],
      ),
    ]),
    el('div', {}, [activeRun?.statusMessage ?? 'Start opens your saved listing and books the best matching show. Arm waits for an event.']),
  ]);

  if (activeRun) {
    if (activeRun.edgeProbe) {
      const probe = activeRun.edgeProbe;
      const elapsed = probe.httpMs !== undefined ? ` · HTTP ${formatTimeShort(probe.httpMs)}` : '';
      const ttfb = probe.ttfbMs !== undefined ? ` · TTFB ${formatTimeShort(probe.ttfbMs)}` : '';
      runCard.appendChild(el('div', { class: 'hint' }, [`Edge listing check: ${probe.state.toLowerCase()}${elapsed}${ttfb}`]));
      if (probe.detail) runCard.appendChild(el('div', { class: 'hint' }, [probe.detail]));
    }
    const seatsLabel =
      activeRun.selectedSeats.length > 0
        ? activeRun.selectedSeats.join(' + ')
        : activeRun.suggestedSeats.length > 0
          ? `${activeRun.suggestedSeats.join(' + ')} (suggested)`
          : 'None yet';

    const amountLabel = activeRun.totalPaise !== null
      ? `${formatINR(activeRun.totalPaise)} total`
      : activeRun.subtotalPaise !== null
        ? `${formatINR(activeRun.subtotalPaise)} (prelim. subtotal)`
        : 'Unavailable';

    runCard.appendChild(
      el('div', { class: 'kv-grid' }, [
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Page']),
          el('div', { class: 'kv-value' }, [activeRun.pageKind.replace('_', ' ')]),
        ]),
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Seats']),
          el('div', { class: 'kv-value tabular' }, [seatsLabel]),
        ]),
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Amount']),
          el('div', { class: 'kv-value tabular' }, [amountLabel]),
        ]),
        el('div', {}, [
          el('div', { class: 'kv-label' }, ['Deadline']),
          el('div', { class: 'kv-value tabular', id: 'bmw-countdown' }, [
            formatCountdownFromIso(activeRun.expiresAtIso),
          ]),
        ]),
      ]),
    );

    if (activeRun.candidateShows.length > 1) {
      const list = el('div', { class: 'card' }, [
        el('div', { class: 'card-title' }, ['Disambiguate duplicate showtimes']),
      ]);
      for (const s of activeRun.candidateShows) {
        const pick = el('button', { class: 'btn btn-sm btn-primary' }, ['Choose']);
        pick.onclick = () => void runControl('SELECT_SHOW', { showId: s.id });
        list.appendChild(
          el('div', { class: 'show-option' }, [
            el('div', {}, [
              el('div', { class: 'kv-value' }, [`${s.timeText} · ${s.screenLabel || s.id}`]),
              el('div', { class: 'hint' }, [`${s.language || ''} ${s.format || ''}`.trim()]),
            ]),
            pick,
          ]),
        );
      }
      runCard.appendChild(list);
    }
  }

  const controls = el('div', { class: 'btn-row' });
  const armBtn = el(
    'button',
    {
      class: 'btn',
      disabled: !wish || Boolean(activeRun && !['COMPLETED', 'STOPPED'].includes(activeRun.phase)),
    },
    ['Arm'],
  );
  armBtn.onclick = () => void runControl('ARM', { wishId: wish?.id });

  const startBtn = el(
    'button',
    { class: 'btn btn-primary', disabled: armBtn.disabled },
    ['Start'],
  );
  if (wish?.platform === 'bookmyshow' && store?.settings.autoAdvanceLive && !startBtn.disabled) {
    const contact = el('input', { type: 'checkbox', checked: store.settings.autoContinueContactLive });
    const review = el('input', { type: 'checkbox', checked: !store.settings.autoAcceptTermsLive });
    runCard.append(
      el('label', { class: 'checkbox-row' }, [review, 'Review cinema terms on the site for this run']),
      el('label', { class: 'checkbox-row' }, [contact, 'Continue with prefilled contact details for this run']),
    );
    if (!store.settings.autoAcceptTermsLive) review.disabled = true;
    const start = (command: 'START' | 'ARM') => runControl(command, {
      wishId: wish.id, reviewTerms: review.checked, continueContact: contact.checked,
    });
    armBtn.onclick = () => void start('ARM');
    startBtn.onclick = () => void start('START');
  } else startBtn.onclick = () => void runControl('START', { wishId: wish?.id });

  const pauseBtn = el(
    'button',
    { class: 'btn', disabled: !activeRun || activeRun.phase !== 'RUNNING' },
    ['Pause'],
  );
  pauseBtn.onclick = () => void runControl('PAUSE');

  const resumeBtn = el(
    'button',
    {
      class: 'btn',
      disabled: !activeRun || activeRun.edgeProbe?.state === 'CHECKING' || (activeRun.phase !== 'PAUSED' && activeRun.phase !== 'WAITING_USER'),
    },
    ['Resume'],
  );
  resumeBtn.onclick = () => void runControl('RESUME');

  const takeoverBtn = el(
    'button',
    { class: 'btn btn-warn', disabled: !activeRun || activeRun.phase === 'HUMAN_CONTROL' },
    ['Take over'],
  );
  takeoverBtn.onclick = () => void runControl('TAKE_OVER');

  const stopBtn = el(
    'button',
    { class: 'btn btn-danger', disabled: !activeRun },
    ['Stop'],
  );
  stopBtn.onclick = () => void runControl('STOP');

  controls.append(armBtn, startBtn, pauseBtn, resumeBtn, takeoverBtn, stopBtn);

  if (activeRun?.pageKind === 'FOOD') {
    const skipFoodBtn = el('button', { class: 'btn btn-primary' }, ['Skip food']);
    skipFoodBtn.onclick = () => void runControl('SKIP_FOOD');
    controls.appendChild(skipFoodBtn);
  }
  runCard.appendChild(controls);
  wrap.appendChild(runCard);

  // Handoff & Outcome card
  const handoffCard = el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('span', { class: 'card-title' }, ['Deck handoff & outcome']),
      el(
        'span',
        {
          class: 'status-pill',
          'data-tone':
            activeRun?.handoff.status === 'SENT'
              ? 'lime'
              : activeRun?.handoff.status === 'DISCONNECTED'
                ? 'amber'
                : '',
        },
        [activeRun?.handoff.status ?? 'IDLE'],
      ),
    ]),
    el('div', { class: 'hint' }, [
      activeRun?.handoff.lastError ??
        `Target: ${store?.settings.deckOrigin ?? 'http://127.0.0.1:5173'}`,
    ]),
  ]);

  const sendHandoffBtn = el(
    'button',
    { class: 'btn btn-sm', disabled: !activeRun?.handoffReady || activeRun.handoff.status !== 'IDLE' },
    ['Send checkout to deck'],
  );
  sendHandoffBtn.onclick = () => void sendHandoff();

  const outRow = el('div', { class: 'btn-row' });
  const cBtn = el('button', { class: 'btn btn-sm btn-primary', disabled: !activeRun }, ['Confirmed']);
  cBtn.onclick = () => void recordOutcome('CONFIRMED');
  const uBtn = el('button', { class: 'btn btn-sm btn-danger', disabled: !activeRun }, ['Unsuccessful']);
  uBtn.onclick = () => void recordOutcome('UNSUCCESSFUL');
  const sBtn = el('button', { class: 'btn btn-sm btn-warn', disabled: !activeRun }, ['Still checking']);
  sBtn.onclick = () => void recordOutcome('STILL_CHECKING');
  outRow.append(sendHandoffBtn, cBtn, uBtn, sBtn);
  handoffCard.appendChild(outRow);
  wrap.appendChild(handoffCard);

  return wrap;
}

function renderWishesView(): HTMLElement {
  const wrap = el('div', { class: 'content' });

  const newBtn = el('button', { class: 'btn btn-primary btn-sm' }, ['+ New wish']);
  newBtn.onclick = () => {
    editingWish = createWishDraft();
    listingChoices = null;
    render();
  };

  const importBtn = el('button', { class: 'btn btn-sm' }, ['Use current listing']);
  importBtn.onclick = async () => {
    const tabId = await resolveActiveTab();
    if (tabId === null) return showToast('Open a ticket listing first.');
    const response = await chrome.runtime.sendMessage({ type: 'PANEL_READ_LISTING', tabId }) as {
      ok: boolean; listing?: typeof listingChoices; error?: string;
    };
    if (!response.ok || !response.listing) return showToast(response.error ?? 'No listing detected.');
    listingChoices = response.listing;
    editingWish = null;
    render();
  };

  wrap.appendChild(
    el('div', { class: 'card-header' }, [
      el('span', { class: 'card-title' }, [`Saved wishes (${store?.wishes.length ?? 0})`]),
      el('div', { class: 'btn-row' }, [importBtn, newBtn]),
    ]),
  );

  if (listingChoices) {
    const listing = listingChoices;
    const card = el('div', { class: 'card' }, [el('div', { class: 'card-title' }, ['Screenings on current page'])]);
    const selectable = listing.shows.filter(show => show.available && !show.soldOut);
    if (!selectable.length) card.append(el('div', { class: 'hint' }, ['No selectable showtimes detected. Try another listing or create a preset manually.']));
    for (const show of selectable) {
      const use = el('button', { class: 'btn btn-sm btn-primary' }, ['Use']);
      use.onclick = () => {
        editingWish = createWishDraft(listing.platform, listing.url, show);
        listingChoices = null;
        render();
      };
      card.append(el('div', { class: 'show-option' }, [
        el('div', {}, [el('strong', {}, [show.title]), el('div', { class: 'hint' }, [[show.venue, show.timeText, show.language, show.format, show.screenLabel].filter(Boolean).join(' · ')])]),
        use,
      ]));
    }
    wrap.append(card);
  }

  if (editingWish) {
    wrap.appendChild(renderWishEditor(editingWish));
  }

  for (const w of store?.wishes ?? []) {
    const isSel = w.id === store?.settings.selectedWishId;
    const selectBtn = el('button', { class: 'btn btn-sm btn-primary', disabled: isSel }, [
      isSel ? 'Selected' : 'Select',
    ]);
    selectBtn.onclick = async () => {
      const res = (await chrome.runtime.sendMessage({
        type: 'PANEL_SELECT_WISH',
        wishId: w.id,
      })) as { ok: boolean; store?: ExtensionStoreData };
      if (res?.store) store = res.store;
      render();
    };

    const editBtn = el('button', { class: 'btn btn-sm' }, ['Edit']);
    editBtn.onclick = () => {
      editingWish = { ...w };
      render();
    };

    const dupBtn = el('button', { class: 'btn btn-sm' }, ['Duplicate']);
    dupBtn.onclick = async () => {
      const res = (await chrome.runtime.sendMessage({
        type: 'PANEL_DUPLICATE_WISH',
        wishId: w.id,
      })) as { ok: boolean; store?: ExtensionStoreData };
      if (res?.store) store = res.store;
      showToast('Wish duplicated.');
    };

    const delBtn = el('button', { class: 'btn btn-sm btn-danger' }, ['Delete']);
    delBtn.onclick = async () => {
      const res = (await chrome.runtime.sendMessage({
        type: 'PANEL_DELETE_WISH',
        wishId: w.id,
      })) as { ok: boolean; store?: ExtensionStoreData };
      if (res?.store) store = res.store;
      showToast('Wish deleted.');
    };

    wrap.appendChild(
      el('div', { class: `wish-item${isSel ? ' selected' : ''}` }, [
        el('div', { class: 'wish-item-top' }, [
          el('strong', {}, [w.label]),
          el('span', { class: 'mode-badge', 'data-mode': w.platform === 'simulator' ? 'SIMULATOR' : 'LIVE_ASSIST' }, [
            w.platform,
          ]),
        ]),
        el('div', { class: 'wish-meta tabular' }, [
          `${w.venue || 'Any theatre'}${w.branch ? ` (${w.branch})` : ''}${w.altVenues.length ? ` → ${w.altVenues.join(' → ')}` : ''} · ${w.movieTitle || 'Any movie'} · ${wishTime(w)} · ${w.quantity} seat(s) · ${wishBudget(w)}`,
        ]),
        el('div', { class: 'btn-row' }, [selectBtn, editBtn, dupBtn, delBtn]),
      ]),
    );
  }

  return wrap;
}

function renderWishEditor(wish: BookingWish): HTMLElement {
  const form = el('form', { class: 'card' });
  const labelInput = el('input', { type: 'text', value: wish.label, placeholder: 'e.g. INOX GSM Mall 3:40 PM' });
  const platformSel = el('select', {}, [
    el('option', { value: 'bookmyshow', selected: wish.platform === 'bookmyshow' }, ['BookMyShow (Live Assist)']),
    el('option', { value: 'simulator', selected: wish.platform === 'simulator' }, ['Local Simulator']),
  ]);
  const aliasInput = el('input', { type: 'text', value: (wish.movieAliases ?? []).join(', '), placeholder: 'Exact alternate titles, comma separated' });
  const movieInput = el('input', { type: 'text', value: wish.movieTitle, placeholder: 'Leave blank for any' });
  const venueInput = el('input', { type: 'text', value: wish.venue, list: 'bmw-venues' });
  const venueList = el(
    'datalist',
    { id: 'bmw-venues' },
    SEEDED_VENUES.map((v) => el('option', { value: v.name }, [`${v.name} · ${v.branch ?? ''}`])),
  );
  const branchInput = el('input', { type: 'text', value: wish.branch, placeholder: 'e.g. GSM Mall' });
  const venueIdInput = el('input', { type: 'text', value: wish.venueId ?? '', placeholder: 'e.g. AMBH / IGMH' });
  const cityInput = el('input', { type: 'text', value: wish.city, placeholder: 'City' });
  const altVenuesInput = el('input', { type: 'text', value: wish.altVenues.join(', '), placeholder: 'AAA, Allu Cinemas' });
  const altVenueIdsInput = el('input', { type: 'text', value: (wish.altVenueIds ?? []).join(', '), placeholder: 'Optional platform IDs' });
  const altUrlsInput = el('input', { type: 'text', value: (wish.altListingUrls ?? []).join(', '), placeholder: 'Optional alt URLs (same order)' });
  const urlInput = el('input', { type: 'url', value: wish.listingUrl, placeholder: 'https://in.bookmyshow.com/...' });
  const minNewInput = el('input', { type: 'number', min: '0', max: '100', value: String(wish.minNewSeats ?? 0) });
  const waitForEventCb = el('input', { type: 'checkbox', checked: wish.waitForEvent === true });
  const dateInput = el('input', { type: 'date', value: wish.date });
  const timeInput = el('input', { type: 'text', value: wish.showtime, placeholder: '3:40 PM' });
  const fromInput = el('input', { type: 'time', value: wish.timeFrom ?? '' });
  const toInput = el('input', { type: 'time', value: wish.timeTo ?? '' });
  const langInput = el('input', { type: 'text', value: wish.language, placeholder: 'Telugu' });
  const formatInput = el('input', { type: 'text', value: wish.format, placeholder: '2D' });
  const qtyInput = el('input', { type: 'number', min: '1', max: '10', value: String(wish.quantity) });
  const budgetInput = el('input', {
    type: 'number',
    min: '0',
    step: '0.01',
    value: String(wish.budgetPaise / 100),
  });
  const rowsInput = el('input', { type: 'text', value: wish.preferredRows.join(', '), placeholder: 'G, H' });
  const seatsInput = el('input', { type: 'text', value: wish.preferredSeatIds.join(', '), placeholder: 'G7, G8' });
  const catsInput = el('input', {
    type: 'text',
    value: wish.preferredCategories.join(', '),
    placeholder: 'Recliner, Executive',
  });
  const fbRows = el('input', { type: 'checkbox', checked: wish.allowFallbackRows });
  const fbCats = el('input', { type: 'checkbox', checked: wish.allowFallbackCategories });

  const saveBtn = el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, ['Save wish']);
  const cancelBtn = el('button', { type: 'button', class: 'btn btn-sm' }, ['Cancel']);
  cancelBtn.onclick = () => {
    editingWish = null;
    render();
  };

  form.append(
    el('div', { class: 'card-title' }, ['Edit wish']),
    el('div', { class: 'field' }, [el('label', {}, ['Label']), labelInput]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Platform']), platformSel]),
      el('div', { class: 'field' }, [el('label', {}, ['Movie title']), movieInput]),
    ]),
    el('div', { class: 'field' }, [el('label', {}, ['Confirmed movie aliases']), aliasInput]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Venue']), venueInput, venueList]),
      el('div', { class: 'field' }, [el('label', {}, ['Branch']), branchInput]),
    ]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['City']), cityInput]),
      el('div', { class: 'field' }, [el('label', {}, ['Venue ID (optional)']), venueIdInput]),
    ]),
    el('div', { class: 'field' }, [el('label', {}, ['Other theatres in priority order (comma separated)']), altVenuesInput]),
    el('div', { class: 'field' }, [el('label', {}, ['Alt venue IDs (same order, optional)']), altVenueIdsInput]),
    el('div', { class: 'field' }, [el('label', {}, ['Listing URL']), urlInput]),
    el('div', { class: 'field' }, [el('label', {}, ['Alt listing URLs (same order, optional)']), altUrlsInput]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Date']), dateInput]),
      el('div', { class: 'field' }, [el('label', {}, ['Exact showtime (optional)']), timeInput]),
    ]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['From time']), fromInput]),
      el('div', { class: 'field' }, [el('label', {}, ['To time']), toInput]),
    ]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Language']), langInput]),
      el('div', { class: 'field' }, [el('label', {}, ['Format']), formatInput]),
    ]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Quantity']), qtyInput]),
      el('div', { class: 'field' }, [el('label', {}, ['Max total (₹, 0 = no cap)']), budgetInput]),
    ]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Preferred rows']), rowsInput]),
      el('div', { class: 'field' }, [el('label', {}, ['Preferred seats']), seatsInput]),
    ]),
    el('div', { class: 'field' }, [el('label', {}, ['Category priority']), catsInput]),
    el('div', { class: 'field-row' }, [
      el('div', { class: 'field' }, [el('label', {}, ['Min newly available seats (watcher)']), minNewInput]),
      el('label', { class: 'checkbox-row' }, [waitForEventCb, 'Wait for availability event']),
    ]),
    el('label', { class: 'checkbox-row' }, [fbRows, 'Allow fallback rows']),
    el('label', { class: 'checkbox-row' }, [fbCats, 'Allow fallback categories']),
    el('div', { class: 'btn-row' }, [saveBtn, cancelBtn]),
  );

  function readDraft(): BookingWish {
    return {
      ...wish,
      label: labelInput.value.trim(),
      platform: platformSel.value as PlatformId,
      movieTitle: movieInput.value.trim(),
      movieAliases: aliasInput.value.split(',').map(s => s.trim()).filter(Boolean),
      screeningPath: movieInput.value.trim() === wish.movieTitle && dateInput.value === wish.date &&
        timeInput.value.trim() === wish.showtime && !fromInput.value && !toInput.value &&
        urlInput.value.trim() === wish.listingUrl && formatInput.value.trim() === wish.format &&
        langInput.value.trim() === wish.language && !altVenuesInput.value.trim() ? wish.screeningPath : '',
      venue: venueInput.value.trim(),
      branch: branchInput.value.trim(),
      venueId: venueIdInput.value.trim(),
      city: cityInput.value.trim(),
      altVenues: altVenuesInput.value.split(',').map((s) => s.trim()).filter(Boolean),
      altVenueIds: altVenueIdsInput.value.split(',').map((s) => s.trim()),
      altListingUrls: altUrlsInput.value.split(',').map((s) => s.trim()),
      listingUrl: urlInput.value.trim(),
      minNewSeats: Math.max(0, Math.round(Number(minNewInput.value) || 0)),
      waitForEvent: waitForEventCb.checked,
      date: dateInput.value.trim(),
      showtime: fromInput.value || toInput.value ? '' : timeInput.value.trim(),
      timeFrom: fromInput.value,
      timeTo: toInput.value,
      language: langInput.value.trim(),
      format: formatInput.value.trim(),
      quantity: Math.max(1, Number(qtyInput.value) || 1),
      budgetPaise: rupeesToPaise(budgetInput.value),
      preferredRows: rowsInput.value.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
      preferredSeatIds: seatsInput.value.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
      preferredCategories: catsInput.value.split(',').map((s) => s.trim()).filter(Boolean),
      allowFallbackRows: fbRows.checked,
      allowFallbackCategories: fbCats.checked,
      updatedAt: new Date().toISOString(),
    };
  }
  form.oninput = () => { editingWish = readDraft(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const updated = readDraft();
    const res = (await chrome.runtime.sendMessage({
      type: 'PANEL_SAVE_WISH',
      wish: updated,
    })) as { ok: boolean; store?: ExtensionStoreData };
    if (res?.ok && res.store) {
      store = res.store;
      editingWish = null;
      showToast('Wish saved.');
    }
  };

  return form;
}

function renderTimingView(): HTMLElement {
  const wrap = el('div', { class: 'content' });
  const rows = summarizeTimings(store?.timings ?? []);

  const exportJsonBtn = el('button', { class: 'btn btn-sm btn-primary' }, ['Export JSON']);
  exportJsonBtn.onclick = () => void exportTimings('json');
  const exportCsvBtn = el('button', { class: 'btn btn-sm' }, ['Export CSV']);
  exportCsvBtn.onclick = () => void exportTimings('csv');
  const clearBtn = el('button', { class: 'btn btn-sm btn-danger' }, ['Clear']);
  clearBtn.onclick = async () => {
    const res = (await chrome.runtime.sendMessage({ type: 'PANEL_CLEAR_TIMINGS' })) as {
      ok: boolean;
      store?: ExtensionStoreData;
    };
    if (res?.store) {
      store = res.store;
      timingCount = 0;
    }
    showToast('Timing log cleared.');
  };

  const card = el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('span', { class: 'card-title' }, [`Timings (${timingCount} samples · last render ${formatTimeShort(lastRenderMs)})`]),
    ]),
    el('div', { class: 'btn-row' }, [exportJsonBtn, exportCsvBtn, clearBtn]),
  ]);

  if (activeRun?.startRequestedAtMs) {
    const milestones = new Map<string, number>();
    for (const ev of store?.timings ?? []) {
      if (ev.runId !== activeRun.runId || !ev.ok) continue;
      const name = ev.stage === 'page_detect' ? ev.note : ev.stage;
      if (!name || !/^(armed|event_to_match|show_nav|QUANTITY|SEAT_MAP|group_ready|seat_proceed|TERMS|CONFIRMING|FOOD|CONTACT|payment_ready)$/.test(name)) continue;
      const offset = ev.timestampMs - activeRun.startRequestedAtMs;
      milestones.set(name, Math.min(milestones.get(name) ?? Infinity, offset));
    }
    card.append(el('div', { class: 'hint' }, ['This run · elapsed from Start']));
    for (const [name, offset] of milestones) {
      card.append(el('div', { class: 'hint tabular' }, [name + ' · ' + offset.toFixed(1) + ' ms']));
    }
  }
  if (rows.length === 0) {
    card.appendChild(el('div', { class: 'hint' }, ['No timing samples yet. Run a booking flow to record milestones.']));
  } else {
    const table = el('table', { class: 'timing-table' }, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', {}, ['Stage']),
          el('th', { class: 'num' }, ['n']),
          el('th', { class: 'num' }, ['p50']),
          el('th', { class: 'num' }, ['p95']),
          el('th', { class: 'num' }, ['max']),
        ]),
      ]),
      el(
        'tbody',
        {},
        rows.map((r) =>
          el('tr', {}, [
            el('td', {}, [`${r.stage} (${r.bucket[0]})`]),
            el('td', { class: 'num' }, [String(r.count)]),
            el('td', { class: 'num' }, [formatTimeShort(r.p50Ms)]),
            el('td', { class: 'num' }, [formatTimeShort(r.p95Ms)]),
            el('td', { class: 'num' }, [formatTimeShort(r.maxMs)]),
          ]),
        ),
      ),
    ]);
    card.appendChild(table);
  }
  wrap.appendChild(card);

  // Settings card
  const deckInput = el('input', {
    type: 'url',
    value: store?.settings.deckOrigin ?? 'http://127.0.0.1:5173',
  });
  const saveDeckBtn = el('button', { class: 'btn btn-sm' }, ['Save origin']);
  saveDeckBtn.onclick = async () => {
    const res = (await chrome.runtime.sendMessage({
      type: 'PANEL_UPDATE_SETTINGS',
      settings: { deckOrigin: deckInput.value.trim() },
    })) as { ok: boolean; store?: ExtensionStoreData };
    if (res?.store) store = res.store;
    showToast('Deck origin saved.');
  };

  wrap.appendChild(
    el('div', { class: 'card' }, [
      el('div', { class: 'card-title' }, ['Handoff receiver']),
      el('div', { class: 'field' }, [el('label', {}, ['Book My Wish deck origin']), deckInput]),
      el('div', { class: 'btn-row' }, [saveDeckBtn]),
    ]),
  );

  const native = el('input', { type: 'checkbox', checked: store?.settings.useNativeBridge !== false });
  const bridgeStatus = el('div', { class: 'hint' }, ['Starting bridge…']);
  void chrome.runtime.sendMessage<{ connected: boolean; http: boolean }>({ type: 'PANEL_BRIDGE_STATUS' }).then(info => {
    bridgeStatus.textContent = info.connected ? (info.http ? 'Connected · HTTP bridge' : 'Connected · Chrome native bridge')
      : info.http ? 'HTTP bridge unavailable. Clear the token to use native or browser mode.'
      : native.checked ? 'Native bridge unavailable · Browser only' : 'Browser only';
  }).catch(() => { bridgeStatus.textContent = 'Bridge unavailable'; });
  const bridgeOrigin = el('input', { type: 'url', value: store?.settings.edgeBridgeOrigin ?? 'http://127.0.0.1:4188' });
  const bridgeToken = el('input', { type: 'password', value: store?.settings.edgeBridgeToken ?? '', placeholder: 'Token from edge_bridge.py' });
  const saveBridge = el('button', { class: 'btn btn-sm' }, ['Save bridge']);
  saveBridge.onclick = async () => {
    const res = await chrome.runtime.sendMessage({
      type: 'PANEL_UPDATE_SETTINGS', settings: { useNativeBridge: native.checked, edgeBridgeOrigin: bridgeOrigin.value.trim(), edgeBridgeToken: bridgeToken.value.trim() },
    }) as { ok: boolean; error?: string; store?: ExtensionStoreData };
    if (res?.store) store = res.store;
    showToast(res.ok ? 'Edge bridge settings saved.' : res.error ?? 'Could not save bridge settings.');
  };
  wrap.appendChild(el('div', { class: 'card' }, [
    el('div', { class: 'card-title' }, ['Listing bridge']),
    bridgeStatus,
    el('label', { class: 'checkbox-row' }, [native, 'Prefer the installed Chrome native bridge']),
    el('div', { class: 'hint' }, ['The HTTP bridge is a fallback. Disable native mode and clear the token for browser-only mode.']),
    el('div', { class: 'field' }, [el('label', {}, ['Local bridge origin']), bridgeOrigin]),
    el('div', { class: 'field' }, [el('label', {}, ['Bridge token']), bridgeToken]),
    el('div', { class: 'btn-row' }, [saveBridge]),
  ]));

  const autoLiveCb = el('input', {
    type: 'checkbox',
    checked: store?.settings.autoAdvanceLive === true,
  });
  const autoContactCb = el('input', {
    type: 'checkbox', checked: store?.settings.autoContinueContactLive === true,
    disabled: store?.settings.autoAdvanceLive !== true,
  });
  const autoTermsCb = el('input', {
    type: 'checkbox',
    checked: store?.settings.autoAdvanceLive === true && store?.settings.autoAcceptTermsLive === true,
    disabled: store?.settings.autoAdvanceLive !== true,
  });
  const saveAuto = async () => {
    const res = (await chrome.runtime.sendMessage({
      type: 'PANEL_UPDATE_SETTINGS',
      settings: {
        autoAdvanceLive: autoLiveCb.checked,
        autoContinueContactLive: autoLiveCb.checked && autoContactCb.checked,
        autoAcceptTermsLive: autoLiveCb.checked && autoTermsCb.checked,
      },
    })) as { ok: boolean; error?: string; store?: ExtensionStoreData };
    if (res?.store) store = res.store;
    showToast(res.ok ? 'Live automation settings saved.' : res.error ?? 'Could not save settings.');
  };
  autoLiveCb.onchange = () => {
    if (!autoLiveCb.checked) autoTermsCb.checked = autoContactCb.checked = false;
    autoContactCb.disabled = !autoLiveCb.checked;
    autoTermsCb.disabled = !autoLiveCb.checked;
    void saveAuto();
  };
  autoContactCb.onchange = () => void saveAuto();
  autoTermsCb.onchange = () => void saveAuto();
  wrap.appendChild(el('div', { class: 'card' }, [
    el('div', { class: 'card-title' }, ['BookMyShow automation']),
    el('div', { class: 'hint' }, [
      'Runs locally with zero model calls. Always stops at login, waiting room, 403/429, CAPTCHA, ambiguous shows, and checkout/payment.',
    ]),
    el('label', { class: 'checkbox-row' }, [autoLiveCb, 'Auto-advance live BookMyShow through checkout handoff']),
    el('label', { class: 'checkbox-row' }, [autoContactCb, 'Continue with valid contact details already filled in by the site']),
    el('label', { class: 'checkbox-row' }, [autoTermsCb, 'Accept cinema terms for the next booking I start']),
  ]));

  return wrap;
}

function render(): void {
  const started = performance.now();
  const root = document.getElementById('app');
  if (!root) return;
  root.textContent = '';

  const navRun = el('button', { class: `nav-btn${currentView === 'run' ? ' active' : ''}` }, ['Run']);
  navRun.onclick = () => {
    currentView = 'run';
    render();
  };
  const navWishes = el('button', { class: `nav-btn${currentView === 'wishes' ? ' active' : ''}` }, ['Wishes']);
  navWishes.onclick = () => {
    currentView = 'wishes';
    render();
  };
  const navTiming = el('button', { class: `nav-btn${currentView === 'timing' ? ' active' : ''}` }, ['Timing']);
  navTiming.onclick = () => {
    currentView = 'timing';
    void refreshState();
  };

  const wish = selectedWish();
  const header = el('header', { class: 'header' }, [
    el('div', { class: 'brand-row' }, [
      el('div', { class: 'brand' }, [el('span', { class: 'brand-dot' }), 'Book My Wish']),
      el(
        'span',
        { class: 'mode-badge', 'data-mode': wish?.platform === 'simulator' ? 'SIMULATOR' : 'LIVE_ASSIST' },
        [wish?.platform === 'simulator' ? 'SIM' : 'LIVE'],
      ),
    ]),
    el('nav', { class: 'nav' }, [navRun, navWishes, navTiming]),
  ]);

  const body =
    currentView === 'run'
      ? renderRunView()
      : currentView === 'wishes'
        ? renderWishesView()
        : renderTimingView();

  root.append(header, body);
  if (toastMsg) {
    root.appendChild(el('div', { class: 'toast', role: 'status' }, [toastMsg]));
  }
  lastRenderMs = performance.now() - started;
  if (activeRun && currentView === 'timing') {
    const renderKey = `${activeRun.runId}:${activeRun.version}`;
    if (renderKey !== lastPanelRenderKey) {
      lastPanelRenderKey = renderKey;
      void chrome.runtime.sendMessage({
        type: 'PANEL_RECORD_TIMING',
        event: {
          runId: activeRun.runId,
          stage: 'panel_render',
          bucket: 'extension',
          durationMs: lastRenderMs,
          timestampMs: performance.timeOrigin + performance.now(),
          ok: true,
        },
      }).catch(() => {});
    }
  }
}

// Selective, coalesced UI sync keeps side-panel rendering outside the hot path.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const changedTiming = TIMINGS_KEY in changes;
  const changedActive = ACTIVE_KEY in changes;
  const changedBase = STORAGE_KEY in changes;
  if (changedTiming && !changedActive && !changedBase) {
    if (currentView === 'timing') scheduleRefresh(false);
    return;
  }
  if (changedActive && !changedBase) {
    const nextRuns = (changes[ACTIVE_KEY]?.newValue as { activeRuns?: Record<string, RunRecord> } | undefined)?.activeRuns;
    const nextPhase = currentTabId !== null ? nextRuns?.[String(currentTabId)]?.phase : undefined;
    const urgent = nextPhase && nextPhase !== 'RUNNING';
    scheduleRefresh(Boolean(urgent));
    return;
  }
  scheduleRefresh(true);
});

// Keep countdown ticking without polling storage.
countdownTimer = window.setInterval(() => {
  const node = document.getElementById('bmw-countdown');
  if (node && activeRun) {
    node.textContent = formatCountdownFromIso(activeRun.expiresAtIso);
  }
}, 1000);

window.addEventListener('unload', () => {
  if (countdownTimer) window.clearInterval(countdownTimer);
  if (refreshTimer !== null) window.clearTimeout(refreshTimer);
});

void refreshState();
