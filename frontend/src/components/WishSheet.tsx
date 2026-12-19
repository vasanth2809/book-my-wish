import { useEffect, useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import { formatINR } from '../lib/format';
import { MOCK_ADAPTER_META } from '../lib/mockAdapter';
import type {
  CricketWishDraft,
  MovieWishDraft,
  StandName,
  VenueName,
  WishCategory,
} from '../types';
import { SeatMiniMap } from './SeatMiniMap';

interface WishSheetProps {
  open: boolean;
  category: WishCategory;
  movieWish: MovieWishDraft;
  cricketWish: CricketWishDraft;
  onClose: () => void;
  onSaveMovieWish: (draft: Omit<MovieWishDraft, 'saved_at'>) => void;
  onSaveCricketWish: (draft: Omit<CricketWishDraft, 'saved_at'>) => void;
}

export function WishSheet({
  open,
  category,
  movieWish,
  cricketWish,
  onClose,
  onSaveMovieWish,
  onSaveCricketWish,
}: WishSheetProps) {
  const [venue, setVenue] = useState<VenueName>(movieWish.venue);
  const [movieQty, setMovieQty] = useState<number>(movieWish.quantity);
  const [movieBudgetRupees, setMovieBudgetRupees] = useState<number>(
    Math.round(movieWish.budget_paise / 100)
  );
  const [preferredRows, setPreferredRows] = useState<string[]>(movieWish.preferred_rows);

  const [cricketQty, setCricketQty] = useState<number>(cricketWish.quantity);
  const [cricketBudgetRupees, setCricketBudgetRupees] = useState<number>(
    Math.round(cricketWish.budget_paise / 100)
  );
  const [preferredStands, setPreferredStands] = useState<StandName[]>(
    cricketWish.preferred_stands
  );
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    if (open) {
      setVenue(movieWish.venue);
      setMovieQty(movieWish.quantity);
      setMovieBudgetRupees(Math.round(movieWish.budget_paise / 100));
      setPreferredRows(movieWish.preferred_rows);
      setCricketQty(cricketWish.quantity);
      setCricketBudgetRupees(Math.round(cricketWish.budget_paise / 100));
      setPreferredStands(cricketWish.preferred_stands);
      setSavedFeedback(false);
    }
  }, [open, movieWish, cricketWish, category]);

  if (!open) return null;

  const toggleRow = (row: string) => {
    setPreferredRows((prev) =>
      prev.includes(row) ? prev.filter((r) => r !== row) : [...prev, row].sort()
    );
  };

  const toggleStand = (stand: StandName) => {
    setPreferredStands((prev) =>
      prev.includes(stand) ? prev.filter((s) => s !== stand) : [...prev, stand]
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (category === 'movies') {
      onSaveMovieWish({
        venue,
        quantity: movieQty,
        budget_paise: Math.max(200, movieBudgetRupees) * 100,
        preferred_rows: preferredRows.length ? preferredRows : ['G'],
      });
    } else {
      onSaveCricketWish({
        match: cricketWish.match,
        city: cricketWish.city,
        quantity: cricketQty,
        budget_paise: Math.max(500, cricketBudgetRupees) * 100,
        preferred_stands: preferredStands.length ? preferredStands : ['North Pavilion'],
      });
    }
    setSavedFeedback(true);
    window.setTimeout(() => {
      onClose();
    }, 350);
  };

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wish-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="sheet-panel" onSubmit={handleSave}>
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div>
            <span className="meta-label">
              {category === 'movies' ? 'NEXT WISH · LOCAL DRAFT' : 'CRICKET PREFERENCES'}
            </span>
            <h2 id="wish-sheet-title" className="sheet-title">
              {category === 'movies' ? 'Plan next movie wish' : 'Hyderabad v Bengaluru'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close wish editor"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <p className="sheet-note">
          Saved locally in this browser. Your active <strong>AMB · G7 + G8</strong> ticket is never mutated.
        </p>

        {category === 'movies' ? (
          <div className="sheet-body">
            <fieldset className="field-group">
              <legend className="field-label">Venue</legend>
              <div className="chip-grid">
                {MOCK_ADAPTER_META.venues.map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`chip-btn ${venue === v ? 'is-selected is-amber' : ''}`}
                    onClick={() => setVenue(v)}
                    aria-pressed={venue === v}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="field-row">
              <div className="field-group">
                <span className="field-label">Quantity</span>
                <div className="stepper">
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => setMovieQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease ticket quantity"
                  >
                    <Minus size={16} aria-hidden="true" />
                  </button>
                  <span className="stepper-val tabular">{movieQty}</span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => setMovieQty((q) => Math.min(6, q + 1))}
                    aria-label="Increase ticket quantity"
                  >
                    <Plus size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <label className="field-group" htmlFor="movie-budget">
                <span className="field-label">Total budget (₹)</span>
                <input
                  id="movie-budget"
                  type="number"
                  className="num-input tabular"
                  min={200}
                  max={10000}
                  step={50}
                  value={movieBudgetRupees}
                  onChange={(e) => setMovieBudgetRupees(Number(e.target.value) || 0)}
                />
              </label>
            </div>

            <fieldset className="field-group">
              <legend className="field-label">
                Preferred rows ({preferredRows.join(', ') || 'None'})
              </legend>
              <SeatMiniMap
                preferredRows={preferredRows}
                onToggleRow={toggleRow}
              />
            </fieldset>
          </div>
        ) : (
          <div className="sheet-body">
            <fieldset className="field-group">
              <legend className="field-label">Preferred stands</legend>
              <div className="stand-list">
                {MOCK_ADAPTER_META.standOptions.map((stand) => {
                  const selected = preferredStands.includes(stand);
                  return (
                    <button
                      key={stand}
                      type="button"
                      className={`stand-btn ${selected ? 'is-selected' : ''}`}
                      onClick={() => toggleStand(stand)}
                      aria-pressed={selected}
                    >
                      <span>{stand}</span>
                      {selected && <Check size={16} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="field-row">
              <div className="field-group">
                <span className="field-label">Seats</span>
                <div className="stepper">
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => setCricketQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease cricket seat quantity"
                  >
                    <Minus size={16} aria-hidden="true" />
                  </button>
                  <span className="stepper-val tabular">{cricketQty}</span>
                  <button
                    type="button"
                    className="stepper-btn"
                    onClick={() => setCricketQty((q) => Math.min(6, q + 1))}
                    aria-label="Increase cricket seat quantity"
                  >
                    <Plus size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <label className="field-group" htmlFor="cricket-budget">
                <span className="field-label">Total budget (₹)</span>
                <input
                  id="cricket-budget"
                  type="number"
                  className="num-input tabular"
                  min={500}
                  max={50000}
                  step={250}
                  value={cricketBudgetRupees}
                  onChange={(e) => setCricketBudgetRupees(Number(e.target.value) || 0)}
                />
              </label>
            </div>

            <div className="summary-strip tabular">
              <span>Match cap</span>
              <strong>{formatINR(Math.max(500, cricketBudgetRupees) * 100)}</strong>
            </div>
          </div>
        )}

        <div className="sheet-footer">
          <button type="submit" className="btn btn-primary">
            {savedFeedback ? (
              <>
                <Check size={17} aria-hidden="true" />
                Saved locally
              </>
            ) : category === 'movies' ? (
              'Save next wish'
            ) : (
              'Save stand preferences'
            )}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
