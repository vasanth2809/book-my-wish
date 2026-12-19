import type {
  BookingMode,
  BookingWish,
  PageStateSnapshot,
  PlatformId,
  ShowCandidate,
} from '../shared/types';

export interface PlatformAdapter {
  readonly id: PlatformId;
  readonly mode: BookingMode;
  matchesUrl(url: URL): boolean;
  readPageState(doc: Document, url: URL, wish?: BookingWish): PageStateSnapshot;
  selectShow?(doc: Document, showId: string): boolean;
  selectQuantity?(doc: Document, quantity: number): boolean;
  confirmQuantity?(doc: Document, quantity: number): boolean;
  adjustPicker?(doc: Document, step: string): boolean;
  continueContact?(doc: Document): boolean;
  openAccessibleSeats?(doc: Document): boolean;
  selectSeats?(doc: Document, seatIds: string[]): boolean;
  skipFood?(doc: Document): boolean;
  proceedFromSeatMap?(doc: Document, actionId: string): boolean;
  acceptTerms?(doc: Document): boolean;
  findShowElement?(doc: Document, show: ShowCandidate): HTMLElement | null;
  findSeatElement?(doc: Document, seatId: string): HTMLElement | null;
}
