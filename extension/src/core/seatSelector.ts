import { normalizeText } from '../shared/format';
import type {
  BookingWish,
  NormalizedSeat,
  SeatGroupResult,
  SeatRankingResult,
} from '../shared/types';

export interface SeatSelectionOptions {
  /** Reject seat groups that would leave a single isolated available seat on either side. */
  enforceNoIsolatedGap?: boolean;
  /** Maximum number of ranked alternative groups to return alongside the winner. */
  maxAlternatives?: number;
  /** Seat IDs explicitly rejected by the server during this run. */
  rejectedSeatIds?: Iterable<string>;
}

export function seatKey(id: string): string {
  const len = id.length;
  if (len === 0) return '';
  // Fast path for already-trimmed uppercase IDs without leading zeros (e.g. "G7", "H12").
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
        else { needsRegex = true; break; }
      }
      if (!needsRegex) return id;
    }
  }
  return id.trim().toUpperCase().replace(/^([A-Z]+)0+(?=\d)/, '$1');
}

type Preferences = Pick<BookingWish, 'quantity' | 'budgetPaise' | 'preferredCategories' |
  'preferredRows' | 'preferredSeatIds' | 'allowFallbackRows' | 'allowFallbackCategories'>;

export interface CompiledSeatPreferences {
  wish: Preferences;
  preferred: Set<string>;
  hasPreferred: boolean;
  categories: Map<string, number>;
  rows: Map<string, number>;
}

export function compileSeatPreferences(wish: Preferences): CompiledSeatPreferences {
  const preferred = new Set(wish.preferredSeatIds.map(seatKey));
  return {
    wish,
    preferred,
    hasPreferred: preferred.size > 0,
    categories: new Map(wish.preferredCategories.map((cat, index) => [normalizeText(cat), index])),
    rows: new Map(wish.preferredRows.map((row, index) => [row.trim().toUpperCase(), index])),
  };
}

export function rankSeats(
  seats: NormalizedSeat[],
  input: Preferences | CompiledSeatPreferences,
  options: SeatSelectionOptions = {},
): SeatRankingResult {
  const started = performance.now();
  const { wish, preferred, hasPreferred, categories, rows } =
    'wish' in input ? input : compileSeatPreferences(input);
  const qty = wish.quantity;
  const budgetPaise = wish.budgetPaise;
  const enforceGap = options.enforceNoIsolatedGap !== false;
  const maxAlternatives = Math.max(0, options.maxAlternatives ?? 4);
  const maxCandidates = maxAlternatives + 1;

  let rejected: Set<string> | null = null;
  if (options.rejectedSeatIds) {
    for (const id of options.rejectedSeatIds) {
      if (!rejected) rejected = new Set();
      rejected.add(seatKey(id));
    }
  }

  // Group seats by (category, row, section) while normalizing each seat key exactly once.
  const rowGroups = new Map<string, { seats: NormalizedSeat[]; keys: string[]; catNorm: string; rowNorm: string }>();
  const seen = new Set<string>();
  const catCache = new Map<string, string>();
  const rowCache = new Map<string, string>();

  for (let i = 0; i < seats.length; i++) {
    const seat = seats[i];
    const key = seatKey(seat.id);
    if (seen.has(key)) {
      if (!rejected) rejected = new Set();
      rejected.add(key);
    } else {
      seen.add(key);
    }
    let catNorm = catCache.get(seat.category);
    if (catNorm === undefined) {
      catNorm = normalizeText(seat.category);
      catCache.set(seat.category, catNorm);
    }
    let rowNorm = rowCache.get(seat.row);
    if (rowNorm === undefined) {
      rowNorm = seat.row.trim().toUpperCase();
      rowCache.set(seat.row, rowNorm);
    }
    const rowKey = `${catNorm}::${rowNorm}::${seat.section ?? ''}`;
    let group = rowGroups.get(rowKey);
    if (!group) {
      group = { seats: [], keys: [], catNorm, rowNorm };
      rowGroups.set(rowKey, group);
    }
    group.seats.push(seat);
    group.keys.push(key);
  }

  const candidates: SeatGroupResult[] = [];
  let sawAnyAvailable = false;
  let sawContiguous = false;
  let sawAllowedCategory = false;
  let sawAllowedRow = false;
  let sawWithinBudget = false;
  let sawOnlyIsolatedGap = false;
  const invQty10 = 10 / qty;

  // When user leaves rows and favorite seats unset, gently bias toward the vertical
  // middle row ("middle of middle") across all eligible rows in the auditorium.
  const useVerticalCenter = rows.size === 0 && !hasPreferred;
  let rowOrderMap: Map<string, number> | null = null;
  let middleRowIdx = 0;
  if (useVerticalCenter) {
    const uniqueRows = Array.from(rowCache.values()).sort();
    if (uniqueRows.length > 1) {
      rowOrderMap = new Map();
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
    if (categories.size && cRank === undefined && !wish.allowFallbackCategories) continue;
    sawAllowedCategory = true;
    const rRank = rows.get(row);
    if (rows.size && rRank === undefined && !wish.allowFallbackRows) continue;
    sawAllowedRow = true;

    // Sort only if out of order (common seat maps are already ordinal-sorted).
    let needsSort = false;
    for (let i = 1; i < len; i++) {
      if (rowSeats[i].ordinal < rowSeats[i - 1].ordinal) {
        needsSort = true;
        break;
      }
    }
    const keys = groupEntry.keys;
    if (needsSort) {
      const order = new Array<number>(len);
      for (let i = 0; i < len; i++) order[i] = i;
      order.sort((a, b) => rowSeats[a].ordinal - rowSeats[b].ordinal);
      const sortedSeats = new Array<NormalizedSeat>(len);
      const sortedKeys = new Array<string>(len);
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
    const verticalCenterPenalty =
      rowOrderMap !== null ? Math.abs((rowOrderMap.get(row) ?? middleRowIdx) - middleRowIdx) * 10 : 0;
    const baseScore =
      (rRank === undefined ? 0 : 10000 - rRank * 500) +
      (cRank === undefined ? 0 : 5000 - cRank * 300) -
      verticalCenterPenalty;

    // Inline validity & contiguous sliding window — zero intermediate arrays.
    const isValidSeat = (idx: number): boolean => {
      const s = rowSeats[idx];
      return (
        s.available &&
        !(rejected !== null && rejected.has(keys[idx])) &&
        s.id.length > 0 &&
        Number.isSafeInteger(s.pricePaise) &&
        s.pricePaise > 0 &&
        Number.isInteger(s.ordinal) &&
        s.ordinal > 0
      );
    };

    let left = 0;
    while (left < len) {
      if (!isValidSeat(left)) {
        left++;
        continue;
      }
      sawAnyAvailable = true;
      let right = left + 1;
      while (
        right < len &&
        !rowSeats[right - 1].aisleAfter &&
        rowSeats[right].ordinal === rowSeats[right - 1].ordinal + 1 &&
        isValidSeat(right)
      ) {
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
          if (!Number.isSafeInteger(subtotalPaise) || (budgetPaise > 0 && subtotalPaise > budgetPaise)) continue;
          sawWithinBudget = true;
          if (enforceGap && (start - left === 1 || right - end === 2)) {
            sawOnlyIsolatedGap = true;
            continue;
          }
          const score = favorites * 100000 + baseScore - distance * invQty10 - subtotalPaise * 0.0001;
          const tail = candidates.length === maxCandidates ? candidates[maxCandidates - 1] : null;
          if (tail !== null && (score < tail.score || (score === tail.score && rowSeats[start].id >= tail.seatIds[0]))) {
            continue;
          }
          let index = candidates.length;
          for (let ci = 0; ci < candidates.length; ci++) {
            const other = candidates[ci];
            if (score > other.score || (score === other.score && rowSeats[start].id < other.seatIds[0])) {
              index = ci;
              break;
            }
          }
          const group = rowSeats.slice(start, end + 1);
          const seatIds = new Array<string>(qty);
          for (let gi = 0; gi < qty; gi++) seatIds[gi] = group[gi].id;
          const reason = [
            favorites === qty ? 'Exact preferred seat match' : favorites ? 'Includes preferred seats' : '',
            (rRank === undefined ? 'Row ' : 'Preferred row ') + row,
            category,
          ].filter(Boolean).join(' · ');
          candidates.splice(index, 0, {
            seats: group,
            seatIds,
            subtotalPaise,
            category,
            row,
            score,
            reason,
          });
          if (candidates.length > maxCandidates) candidates.pop();
        }
      }
      left = right;
    }
  }

  const elapsedMs = performance.now() - started;

  if (candidates.length === 0) {
    let rejectionReason = 'No valid contiguous seat block matches your criteria.';
    if (!sawAllowedCategory) {
      rejectionReason = 'No seats match your permitted categories (fallback disabled).';
    } else if (!sawAllowedRow) {
      rejectionReason = 'No seats match your preferred rows (fallback disabled).';
    } else if (!sawAnyAvailable) {
      rejectionReason = 'No available seats remain in the eligible rows/categories.';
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
      elapsedMs,
    };
  }

  return {
    ok: true,
    selected: candidates[0],
    alternatives: candidates.slice(1, 1 + maxAlternatives),
    rejectionReason: null,
    consideredSeats: seats.length,
    elapsedMs,
  };
}
