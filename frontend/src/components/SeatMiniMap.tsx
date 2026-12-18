import { MOCK_ADAPTER_META } from '../lib/mockAdapter';

interface SeatMiniMapProps {
  selectedSeats?: string[];
  preferredRows?: string[];
  onToggleRow?: (row: string) => void;
  compact?: boolean;
}

const SEAT_COLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function SeatMiniMap({
  selectedSeats = [],
  preferredRows = [],
  onToggleRow,
  compact = false,
}: SeatMiniMapProps) {
  const rows = compact ? ['F', 'G', 'H'] : MOCK_ADAPTER_META.rowOptions;

  return (
    <div
      className={`seat-map ${compact ? 'seat-map--compact' : ''}`}
      aria-label={onToggleRow ? 'Preferred rows seat map' : 'Assigned seats preview'}
    >
      <div className="seat-screen" aria-hidden="true">
        SCREEN THIS WAY
      </div>
      <div className="seat-grid" role="group" aria-label="Theater rows">
        {rows.map((row) => {
          const isRowPreferred = preferredRows.includes(row);
          const rowContent = (
            <>
              <span className="seat-row-label">{row}</span>
              <span className="seat-row-dots" aria-hidden="true">
                {SEAT_COLS.map((col) => {
                  const seatId = `${row}${col}`;
                  const isAssigned = selectedSeats.includes(seatId);
                  const isGap = col === 5;
                  return (
                    <span
                      key={seatId}
                      className={`seat-dot ${isAssigned ? 'is-assigned' : ''} ${
                        isRowPreferred ? 'is-preferred' : ''
                      } ${isGap ? 'has-aisle' : ''}`}
                    />
                  );
                })}
              </span>
            </>
          );

          if (onToggleRow) {
            return (
              <button
                key={row}
                type="button"
                className={`seat-row-btn ${isRowPreferred ? 'is-selected' : ''}`}
                onClick={() => onToggleRow(row)}
                aria-pressed={isRowPreferred}
                aria-label={`Row ${row} ${isRowPreferred ? 'preferred' : 'not preferred'}`}
              >
                {rowContent}
              </button>
            );
          }

          return (
            <div key={row} className="seat-row">
              {rowContent}
            </div>
          );
        })}
      </div>
    </div>
  );
}
