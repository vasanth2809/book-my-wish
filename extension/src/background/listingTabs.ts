import { compileWishMatcher, matchShows, sameListing, validateOriginForWish } from '../core/showMatcher';
import type { BookingWish, ShowCandidate } from '../shared/types';

const pending = new Map<number, (url: string) => void>();

export function contentReady(tabId: number, url: string) {
  pending.get(tabId)?.(url);
}

// CONTENT_GET_RUN is sent at document_end, often before the load event. A
// ping covers a document which became ready between tabs.create and registration.
async function waitForPage(tabId: number, expected: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const finish = (url: string) => {
      clearTimeout(timer);
      pending.delete(tabId);
      if (sameListing(expected, url)) resolve(url);
      else reject(new Error('The original tab redirected or did not load. Check it for a queue or login.'));
    };
    const timer = setTimeout(() => finish(''), 25000);
    pending.set(tabId, finish);
    void chrome.tabs.sendMessage<{ url?: string }>(tabId, { type: 'CONTENT_PING' })
      .then(reply => { if (reply?.url) finish(reply.url); }).catch(() => {});
  });
}

export async function ensureContent(tabId: number) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'CONTENT_PING' });
  } catch {
    // Reloading an unpacked extension detaches content scripts in existing tabs.
    // Inject the bundled script in place, preserving the original browser session.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  }
}

export async function prepareListing(
  wish: BookingWish,
  current: chrome.tabs.Tab | null,
  immediate: boolean,
  onOpening: (url: string) => void,
) {
  const urls = [...new Set([wish.listingUrl, ...(wish.altListingUrls ?? [])].filter(Boolean))];
  if (!urls.length && current?.url) urls.push(current.url);
  if (!urls.length) throw new Error('Save an official listing URL first.');
  const matcher = compileWishMatcher(wish);
  for (const [index, link] of urls.entries()) {
    if (!validateOriginForWish(link, wish).ok) throw new Error('Listing origin does not match this wish.');
    const parsed = new URL(link);
    if (parsed.username || parsed.password || (wish.platform === 'bookmyshow'
        ? !/^\/(cinemas|movies)\/[^/]+\/.+\/buytickets\//.test(parsed.pathname)
        : parsed.pathname !== '/listing')) {
      throw new Error('Use a public cinema listing URL for this wish.');
    }
    let tab = current?.url && sameListing(link, current.url) ? current : undefined;
    if (!tab) {
      const tabs = await chrome.tabs.query({ url: parsed.protocol + '//' + parsed.hostname + '/*' });
      tab = tabs.find(item => sameListing(link, item.pendingUrl || item.url || ''));
      if (!tab && wish.platform === 'bookmyshow' &&
          tabs.some(item => /\/(?:seat-layout|order-summary|payment|queue|waiting-room)(?:\/|$)/i.test(item.url ?? ''))) {
        throw new Error('Check the existing booking or queue tab before opening a new listing.');
      }
    }
    const created = !tab;
    tab ??= await chrome.tabs.create({ url: link, active: true });
    const id = tab.id;
    if (id === undefined) throw new Error('Could not open the listing.');
    // Only overlap a single unambiguous listing. Alternative theatres still
    // require a browser decision before issuing the one public listing check.
    if (created && urls.length === 1) onOpening(link);
    const url = created || tab.status === 'loading' || !tab.url ? await waitForPage(id, link) : tab.url;
    if (!sameListing(link, url)) throw new Error('Booking tab changed before arming.');
    if (!created && tab.status === 'complete' && wish.platform === 'bookmyshow') await ensureContent(id);
    if (immediate && index < urls.length - 1 && !wish.screeningPath) {
      const response = await chrome.tabs.sendMessage<{ listing?: { url: string; shows: ShowCandidate[] } }>(
        id, { type: 'CONTENT_READ_LISTING' },
      );
      const listing = response?.listing;
      // A missing/empty snapshot could be a queue, login or a loading shell.
      // Only a populated listing can rule out a higher priority theatre.
      if (listing?.shows.length && listing.url === url && !matchShows(listing.shows, matcher, url).matched) continue;
    }
    // Chrome throttles callbacks in background tabs. Keep the live checkout
    // foregrounded, including when Start was pressed in a standalone panel.
    if (wish.platform === 'bookmyshow' && !tab.active) await chrome.tabs.update(id, { active: true });
    return { tabId: id, url };
  }
  throw new Error('No supported cinema listings available.');
}
