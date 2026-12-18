import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  HelpCircle,
  RefreshCw,
  ShieldAlert,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  formatCountdown,
  formatINR,
  formatShowtimeIST,
  getTicketBreakdown,
} from '../lib/format';
import type { AppState } from '../types';

interface TakeoverViewProps {
  state: AppState;
  remainingSeconds: number | null;
  onReturnToDeck: () => void;
  onOpenCheckResult: () => void;
  onCloseCheckResult: () => void;
  onResolveResult: (resolution: 'CONFIRMED' | 'UNSUCCESSFUL' | 'RECONCILING') => void;
  onReconnect: () => void;
}

export function TakeoverView({
  state,
  remainingSeconds,
  onReturnToDeck,
  onOpenCheckResult,
  onCloseCheckResult,
  onResolveResult,
  onReconnect,
}: TakeoverViewProps) {
  const { run, connection, check_result_open } = state;
  const breakdown = getTicketBreakdown(run.total_paise, run.preset.quantity);
  const seatsLabel = run.seats.join(' + ');
  const isCompleted = run.state === 'COMPLETED';
  const isReconciling = run.state === 'RECONCILING';
  const isWaiting = run.state === 'WAITING';
  const canCheckResult =
    !connection.disconnected && !isWaiting && !isCompleted;

  return (
    <section className="takeover-layout" aria-label="Simulated checkout takeover">
      <div className="takeover-topbar">
        <button
          type="button"
          className="btn-back"
          onClick={onReturnToDeck}
        >
          <ArrowLeft size={18} aria-hidden="true" />
          <span>Return to deck</span>
        </button>

        <div className="takeover-timer-pill tabular" aria-live="polite">
          <Clock size={14} aria-hidden="true" />
          <span>{formatCountdown(remainingSeconds)}</span>
        </div>
      </div>

      {/* Primary priority on takeover route: mock viewer, amount, seats, actions */}
      <div className="takeover-grid">
        <div className="viewer-frame" role="region" aria-label="Simulated checkout viewer">
          <div className="viewer-chrome">
            <div className="viewer-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="viewer-url tabular">
              sim://checkout/{run.run_id}
            </div>
            <span className="viewer-sim-tag">SIMULATED VIEWER</span>
          </div>

          <div className="viewer-body">
            <div className="viewer-banner">
              <ShieldAlert size={18} aria-hidden="true" />
              <div>
                <strong>Simulated checkout surface</strong>
                <p>
                  No real payment fields or live booking calls. Use this viewer to inspect the held order and verify status.
                </p>
              </div>
            </div>

            <div className="viewer-ticket-card">
              <div className="viewer-ticket-head">
                <div>
                  <span className="meta-label">EVENT</span>
                  <h1 className="viewer-title">
                    {run.preset.title.toUpperCase()}
                  </h1>
                  <p className="viewer-sub">
                    {run.preset.venue} · {run.preset.city} · {run.preset.language} · {run.preset.format}
                  </p>
                </div>
                <div className="viewer-amount-box">
                  <span className="meta-label">AMOUNT</span>
                  <strong className="viewer-amount tabular">
                    {formatINR(run.total_paise)}
                  </strong>
                </div>
              </div>

              <div className="viewer-detail-grid">
                <div>
                  <span className="meta-label">SEATS</span>
                  <strong className="tabular">{seatsLabel}</strong>
                </div>
                <div>
                  <span className="meta-label">SHOWTIME</span>
                  <strong className="tabular">
                    {formatShowtimeIST(run.preset.show_at)}
                  </strong>
                </div>
                <div>
                  <span className="meta-label">RUN STATE</span>
                  <strong className="viewer-state-label">{run.state}</strong>
                </div>
                <div>
                  <span className="meta-label">BREAKDOWN</span>
                  <strong className="tabular">
                    {formatINR(breakdown.basePaise)} + {formatINR(breakdown.feePaise)}
                  </strong>
                </div>
              </div>

              <div className="viewer-order-mock">
                <div className="viewer-order-line">
                  <span>Order reference</span>
                  <code className="tabular">BMW-{run.run_id.toUpperCase()}-V{run.version}</code>
                </div>
                <div className="viewer-order-line">
                  <span>Control mode</span>
                  <span>Browser handoff simulation</span>
                </div>
                <div className="viewer-order-line">
                  <span>Verification rule</span>
                  <span>Expiry or refresh never resolves payment</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <aside className="takeover-panel" aria-label="Verification controls">
          <div className="panel-card">
            <span className="meta-label">CHECKOUT HANDOFF</span>
            <h2 className="panel-title">Verify Your Order</h2>
            <p className="panel-copy">
              Returning to the deck preserves this attempt. Only an explicit check ends run <code>{run.run_id}</code>.
            </p>

            {connection.disconnected && (
              <div className="inline-notice inline-notice--warn" role="status">
                <WifiOff size={15} aria-hidden="true" />
                <span>Disconnected. Reconnect to verify status.</span>
                <button
                  type="button"
                  className="notice-action-btn"
                  onClick={onReconnect}
                >
                  Reconnect
                </button>
              </div>
            )}

            {isCompleted && (
              <div
                className={`inline-notice ${
                  run.outcome === 'CONFIRMED'
                    ? 'inline-notice--ok'
                    : 'inline-notice--warn'
                }`}
                role="status"
              >
                {run.outcome === 'CONFIRMED' ? (
                  <CheckCircle2 size={16} aria-hidden="true" />
                ) : (
                  <XCircle size={16} aria-hidden="true" />
                )}
                <span>
                  Verified outcome: <strong>{run.outcome}</strong>.
                </span>
              </div>
            )}

            {isReconciling && (
              <div className="inline-notice inline-notice--lilac" role="status">
                <RefreshCw size={15} aria-hidden="true" />
                <span>
                  Saved as <strong>RECONCILING</strong>. Check Your Orders again whenever ready.
                </span>
              </div>
            )}

            {isWaiting && (
              <div className="inline-notice inline-notice--muted" role="status">
                <Clock size={15} aria-hidden="true" />
                <span>Run is still waiting. Open checkout verification once active.</span>
              </div>
            )}

            <div className="panel-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={onOpenCheckResult}
                disabled={!canCheckResult}
              >
                Check result
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onReturnToDeck}
              >
                Return to deck
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Explicit verification dialog */}
      {check_result_open && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="check-result-heading"
        >
          <div className="modal-card">
            <div className="modal-header">
              <HelpCircle size={20} className="modal-icon" aria-hidden="true" />
              <div>
                <span className="meta-label">EXPLICIT VERIFICATION</span>
                <h2 id="check-result-heading" className="modal-title">
                  Does the order appear in Your Orders?
                </h2>
              </div>
            </div>

            <p className="modal-copy">
              Confirm the simulated result for <strong>{seatsLabel}</strong> ({formatINR(run.total_paise)}). Only Confirmed or Verified unsuccessful ends the run.
            </p>

            <div className="verify-options">
              <button
                type="button"
                className="verify-btn verify-btn--ok"
                onClick={() => onResolveResult('CONFIRMED')}
              >
                <CheckCircle2 size={18} aria-hidden="true" />
                <div>
                  <strong>Confirmed</strong>
                  <span>Order appears in Your Orders</span>
                </div>
              </button>

              <button
                type="button"
                className="verify-btn verify-btn--fail"
                onClick={() => onResolveResult('UNSUCCESSFUL')}
              >
                <XCircle size={18} aria-hidden="true" />
                <div>
                  <strong>Verified unsuccessful</strong>
                  <span>No charge or order recorded</span>
                </div>
              </button>

              <button
                type="button"
                className="verify-btn verify-btn--reconcile"
                onClick={() => onResolveResult('RECONCILING')}
              >
                <RefreshCw size={18} aria-hidden="true" />
                <div>
                  <strong>Still checking</strong>
                  <span>Persist status as RECONCILING</span>
                </div>
              </button>
            </div>

            <button
              type="button"
              className="btn btn-ghost modal-cancel"
              onClick={onCloseCheckResult}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
