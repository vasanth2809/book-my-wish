import { ArrowUpRight, BellRing, Share, SquarePlus, X } from 'lucide-react';
import { formatINR } from '../lib/format';
import type { RunSnapshot } from '../types';

interface AlertsSheetProps {
  open: boolean;
  run: RunSnapshot;
  canSend: boolean;
  onClose: () => void;
  onOpenTakeover: () => void;
}

export function AlertsSheet({
  open,
  run,
  canSend,
  onClose,
  onOpenTakeover,
}: AlertsSheetProps) {
  if (!open) return null;

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="alerts-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-panel">
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div>
            <span className="meta-label">ALERTS &amp; INSTALL</span>
            <h2 id="alerts-sheet-title" className="sheet-title">
              iPhone Handoff Preview
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close alerts guidance"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="sheet-body">
          {canSend ? <div className="alert-sim-card">
            <div className="alert-sim-head">
              <span className="alert-sim-badge">
                <BellRing size={13} aria-hidden="true" />
                SIMULATED ALERT
              </span>
              <span className="tabular">now</span>
            </div>
            <strong className="alert-sim-title">
              Checkout open · {run.preset.venue} {run.seats.join(' + ')}
            </strong>
            <p className="alert-sim-copy">
              {formatINR(run.total_paise)} held in simulator. Tap to control the open checkout on your Mac.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onClose();
                onOpenTakeover();
              }}
            >
              Open takeover alert
              <ArrowUpRight size={17} aria-hidden="true" />
            </button>
          </div> : <p>Alerts require an active, connected checkout.</p>}

          <div className="guide-box">
            <span className="meta-label">IPHONE HOME SCREEN</span>
            <ol className="guide-steps">
              <li>
                <Share size={16} aria-hidden="true" />
                <span>Open this demo in Safari and tap the <strong>Share</strong> button.</span>
              </li>
              <li>
                <SquarePlus size={16} aria-hidden="true" />
                <span>Choose <strong>Add to Home Screen</strong> to install Book My Wish.</span>
              </li>
              <li>
                <BellRing size={16} aria-hidden="true" />
                <span>Launch from your Home Screen. No real push notifications are sent in simulation mode.</span>
              </li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
