import { normalizeText, normalizeTimeToken } from '../shared/format';
import type { BookingWish, ShowCandidate } from '../shared/types';

export interface CompiledWishMatcher {
  wishId: string;
  titleNeedle: string; // empty means any movie
  titleAliases: string[];
  screeningPath?: string;
  cityNeedle: string;
  venueNeedles: string[];
  venueIdNeedles: string[];
  listingUrls: string[]; // primary + altVenues
  primaryVenueNeedle: string;
  branchNeedle: string;
  dateToken: string;
  timeToken: string;
  windowStart: string;
  windowEnd: string;
  hasWindow: boolean;
  isOvernightWindow: boolean;
  languageNeedle: string;
  formatNeedle: string;
  budgetPaise: number;
  quantity: number;
}

export interface ShowMatchResult {
  matched: ShowCandidate | null;
  candidates: ShowCandidate[];
  duplicateShowIds: string[];
  ambiguous: boolean;
  reason: string;
}

// Preserve sequel numbers, branch names and non-Latin letters. Aliases are explicit.
export function identity(value?: string | null): string {
  return normalizeText(value).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

export function filmTitle(value?: string): string {
  return identity(value?.replace(/\s*\((?:U|A|U\/?A(?:\s*(?:7|13|16)\+)?)\)\s*$/i, ''));
}

const VALID_TIME_RE = /^\d{2}:\d{2}$/;

/** Compile wish matching predicates once for fast repeated event evaluation. */
export function compileWishMatcher(wish: BookingWish): CompiledWishMatcher {
  const venueNeedles = [wish.venue, ...wish.altVenues]
    .map(identity);
  const venueIdNeedles = [wish.venueId ?? '', ...(wish.altVenueIds ?? [])]
    .map((v) => normalizeText(v));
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
    listingUrls: [wish.listingUrl, ...(wish.altListingUrls ?? [])],
    dateToken: wish.date.trim(),
    timeToken: normalizeTimeToken(wish.showtime),
    windowStart,
    windowEnd,
    hasWindow: Boolean(windowStart || windowEnd),
    isOvernightWindow: Boolean(windowStart && windowEnd && windowStart > windowEnd),
    languageNeedle: normalizeText(wish.language),
    formatNeedle: normalizeText(wish.format),
    budgetPaise: wish.budgetPaise,
    quantity: wish.quantity,
  };
}

function venuePriority(
  candidateVenue: string,
  candidateBranch: string | undefined,
  candidateVenueId: string | undefined,
  matcher: CompiledWishMatcher,
): number {
  const hasVenueIds = matcher.venueIdNeedles.some(Boolean);
  if (!matcher.venueNeedles.some(Boolean) && !hasVenueIds) return 0;
  const venueId = normalizeText(candidateVenueId);
  if (venueId && hasVenueIds) {
    const idIdx = matcher.venueIdNeedles.findIndex((id) => id && id === venueId);
    if (idIdx >= 0) return idIdx;
  }
  const venue = identity(candidateVenue);
  const branch = identity(candidateBranch);
  const full = branch ? `${venue} ${branch}` : venue;
  return matcher.venueNeedles.findIndex((needle, index) => {
    if (venueId && matcher.venueIdNeedles[index] && venueId !== matcher.venueIdNeedles[index]) return false;
    if (!needle || (needle !== venue && needle !== full &&
        !(index === 0 && matcher.branchNeedle && venue === needle + ' ' + matcher.branchNeedle))) return false;
    return index !== 0 || !matcher.branchNeedle || branch === matcher.branchNeedle ||
      (!branch && venue.includes(matcher.branchNeedle));
  });
}

function timeMatches(time: string, matcher: CompiledWishMatcher): boolean {
  if (!VALID_TIME_RE.test(time)) return false;
  const { windowStart, windowEnd, timeToken, isOvernightWindow, hasWindow } = matcher;
  if ((windowStart && !VALID_TIME_RE.test(windowStart)) || (windowEnd && !VALID_TIME_RE.test(windowEnd))) return false;
  if (isOvernightWindow) return time >= windowStart || time <= windowEnd;
  if (hasWindow) return (!windowStart || time >= windowStart) && (!windowEnd || time <= windowEnd);
  return !timeToken || time === timeToken;
}

export function sameListing(expected: string, actual: string): boolean {
  try {
    const a = new URL(expected);
    const b = new URL(actual);
    return a.origin === b.origin && a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '') &&
      (a.hostname === 'in.bookmyshow.com' || a.search === b.search);
  } catch {
    return false;
  }
}

export function matchShows(shows: ShowCandidate[], matcher: CompiledWishMatcher, listingUrl?: string): ShowMatchResult {
  const eligible: Array<{ show: ShowCandidate; priority: number; token: string; order: string; price: number }> = [];
  for (let i = 0; i < shows.length; i++) {
    const show = shows[i];
    if (!show.available || show.soldOut || !show.id || !show.title || !show.venue) continue;
    if (matcher.screeningPath && show.id !== matcher.screeningPath) continue;
    if (matcher.titleNeedle) {
      const title = filmTitle(show.title);
      if (title !== matcher.titleNeedle && !matcher.titleAliases.includes(title)) continue;
    }
    if (matcher.cityNeedle && normalizeText(show.city) !== matcher.cityNeedle) continue;
    if (matcher.dateToken && show.date !== matcher.dateToken) continue;
    if (matcher.languageNeedle && normalizeText(show.language) !== matcher.languageNeedle) continue;
    if (matcher.formatNeedle && normalizeText(show.format) !== matcher.formatNeedle) continue;
    const priority = venuePriority(show.venue, show.branch, show.venueId, matcher);
    if (priority < 0) continue;
    // Only validate listing URL against the matched venue's own configured URL;
    // never fall back to the primary venue's URL for an alt theatre with no URL set.
    const expected = matcher.listingUrls[priority];
    if (listingUrl && expected && !sameListing(expected, listingUrl)) continue;
    const token = normalizeTimeToken(show.timeText);
    if (!timeMatches(token, matcher)) continue;
    if (show.priceFromPaise != null) {
      if (!Number.isSafeInteger(show.priceFromPaise) || show.priceFromPaise < 0) continue;
      if (matcher.budgetPaise > 0 && show.priceFromPaise * matcher.quantity > matcher.budgetPaise) continue;
    }
    const overnight = matcher.isOvernightWindow && token < matcher.windowStart;
    eligible.push({
      show,
      priority,
      token,
      order: (overnight ? '1' : '0') + token,
      price: show.priceFromPaise ?? Number.MAX_SAFE_INTEGER,
    });
  }
  eligible.sort((a, b) =>
    a.priority - b.priority ||
    (a.order < b.order ? -1 : a.order > b.order ? 1 : 0) ||
    a.price - b.price ||
    (a.show.id < b.show.id ? -1 : a.show.id > b.show.id ? 1 : 0),
  );

  if (eligible.length === 0) {
    return {
      matched: null,
      candidates: [],
      duplicateShowIds: [],
      ambiguous: false,
      reason: 'No available screening matches your title, venue, date, time, language, and format.',
    };
  }

  const best = eligible[0];
  const tied: ShowCandidate[] = [];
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
      reason: `Matched ${best.show.title} at ${best.show.timeText}${best.show.screenLabel ? ` (${best.show.screenLabel})` : ''}.`,
    };
  }

  // Only equally ranked screenings at the same time need disambiguation.
  return {
    matched: best.show,
    candidates: tied,
    duplicateShowIds: tied.map((s) => s.id),
    ambiguous: true,
    reason: `${tied.length} matching screenings share this showtime. Confirm the screen before continuing.`,
  };
}

export function validateOriginForWish(url: string, wish: BookingWish): { ok: boolean; reason?: string } {
  try {
    const parsed = new URL(url);
    if (wish.platform === 'simulator') {
      if (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `Simulator wish expects localhost/127.0.0.1, but active tab is ${parsed.origin}.`,
      };
    }
    if (wish.platform === 'bookmyshow') {
      if (parsed.origin === 'https://in.bookmyshow.com') {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `BookMyShow wish expects in.bookmyshow.com, but active tab is ${parsed.origin}.`,
      };
    }
    return { ok: false, reason: "Unsupported platform." };
  } catch {
    return { ok: false, reason: 'Invalid tab URL.' };
  }
}
