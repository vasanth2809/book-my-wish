import type { BookingWish, PlatformId, ShowCandidate } from './types';

/** Create a neutral draft, optionally from a screening observed on the current page. */
export function createWishDraft(platform: PlatformId = 'bookmyshow', listingUrl = '', show?: ShowCandidate): BookingWish {
  const now = new Date().toISOString();
  return {
    id: `wish-${crypto.randomUUID()}`,
    schemaVersion: 1,
    label: show ? `${show.title} · ${show.timeText}` : '',
    platform,
    movieTitle: show?.title ?? '',
    screeningPath: show?.seatLayoutUrl ? new URL(show.seatLayoutUrl, listingUrl).pathname : '',
    city: show?.city ?? '',
    listingUrl,
    venue: show?.venue ?? '',
    branch: show?.branch ?? '',
    venueId: show?.venueId ?? '',
    altVenues: [],
    altVenueIds: [],
    altListingUrls: [],
    minNewSeats: 0,
    waitForEvent: false,
    date: show?.date ?? '',
    showtime: show?.timeText ?? '',
    timeFrom: '',
    timeTo: '',
    language: show?.language ?? '',
    format: show?.format ?? '',
    quantity: 1,
    budgetPaise: 0,
    preferredCategories: [],
    preferredRows: [],
    preferredSeatIds: [],
    allowFallbackRows: true,
    allowFallbackCategories: true,
    reminderAtIso: null,
    createdAt: now,
    updatedAt: now,
  };
}
