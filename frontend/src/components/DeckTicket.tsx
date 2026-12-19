import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Pause,
  Play,
  Clock,
  SlidersHorizontal,
  Smartphone,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import {
  formatCountdown,
  formatINR,
  formatShowtimeIST,
  getTicketBreakdown,
} from '../lib/format';
import type { AppState } from '../types';
import { canUseViewer } from '../state/reducer';
import { filmFor, films, type FilmTitle } from '../lib/films';
import { cricketPhotos, PosterArtwork } from './Artwork';
import { SeatMiniMap } from './SeatMiniMap';

interface DeckTicketProps {
  state: AppState;
  remainingSeconds: number | null;
  onSelectFilm: (title: FilmTitle) => void;
  onOpenCheckout: () => void;
  onSendToIphone: () => void;
  onOpenNextWish: () => void;
  onOpenCheckResult: () => void;
  onReconnect: () => void;
  isDesktop: boolean;
}

export function DeckTicket({
  state,
  remainingSeconds,
  onSelectFilm,
  onOpenCheckout,
  onSendToIphone,
  onOpenNextWish,
  onOpenCheckResult,
  onReconnect,
  isDesktop,
}: DeckTicketProps) {
  const { run, category, connection, cricket_wish } = state;
  const breakdown = getTicketBreakdown(run.total_paise, run.preset.quantity);
  const seatsLabel = run.seats.join(' + ');
  const film = filmFor(run.preset.title);
  const isReconciling = run.state === 'RECONCILING';
  const isCompleted = run.state === 'COMPLETED';
  const isExpired = remainingSeconds === 0;
  const canOpenViewer = canUseViewer(state);
  const needsCheck = isReconciling || (canOpenViewer && isExpired);

  const statusMeta = getStatusMeta(run.state, run.outcome, connection.disconnected, isExpired);

  const isCricket = category === 'cricket';
  const [photoIndex, setPhotoIndex] = useState(0);
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    if (!isCricket) {
      setPhotoIndex(0);
      return;
    }
    if (paused) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setPhotoIndex(index => (index + 1) % cricketPhotos.length);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [isCricket, paused]);

  return (
    <section
      className={`ticket-shell ${isCricket ? 'is-cricket' : 'is-movies'}`}
      data-art={isCricket ? 'virat-kohli' : film?.id}
      aria-label={isCricket ? 'Cricket match preview ticket' : 'Active movie booking ticket'}
    >
      {/* Left / Top Poster Panel */}
      <div className="ticket-art-pane">
        <div className="ticket-art-media">
          <PosterArtwork
            category={category}
            film={film}
            photoIndex={photoIndex}
            variant={isDesktop ? 'landscape' : 'portrait'}
          />
        </div>

        <div className="ticket-art-content">
          <div className="ticket-eyebrow-row">
            <span className={`category-pill ${isCricket ? 'is-cricket' : 'is-movies'}`}>
              {isCricket ? 'CRICKET PREVIEW' : `${run.preset.language.toUpperCase()} · ${run.preset.format.toUpperCase()}`}
            </span>
          </div>

          <div className="ticket-feature">
            <h1 className="ticket-headline">
              <span className="headline-line">
                {isCricket ? 'RCB' : film?.heading ?? run.preset.title}
              </span>
              <span className="headline-line headline-accent">
                {isCricket ? 'vs SRH' : film?.subtitle}
              </span>
            </h1>
            {isCricket ? (
              <div className="photo-controls" role="group" aria-label="Match photos">
                <button type="button" aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
                  onClick={() => setPaused(current => !current)}>
                  {paused ? <Play size={16} /> : <Pause size={16} />}
                </button>
                {cricketPhotos.map(({ id, alt }, index) => (
                  <button type="button" key={id} aria-label={alt} aria-pressed={index === photoIndex}
                    onClick={() => { setPaused(true); setPhotoIndex(index); }}>
                    <span />
                  </button>
                ))}
              </div>
            ) : film && canOpenViewer && (
              <div className="film-picker" role="group" aria-label="Choose demo movie">
                {films.map(({ id, title }) => (
                  <button key={id} type="button" title={title} aria-label={title}
                    aria-pressed={film.id === id} onClick={() => onSelectFilm(title)}>
                    <img src={`/art/${id}.jpg`} data-film={id} alt="" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="ticket-meta-grid">
            {isCricket ? (
              <>
                <div className="meta-item">
                  <span className="meta-label">STADIUM</span>
                  <span className="meta-value">{cricket_wish.city}</span>
                </div>
                <div className="meta-item">
                  <span className="meta-label">STANDS</span>
                  <span className="meta-value">
                    {cricket_wish.preferred_stands.join(' · ') || 'Any Stand'}
                  </span>
                </div>
                <div className="meta-item">
                  <span className="meta-label">WISH BUDGET</span>
                  <span className="meta-value tabular">{formatINR(cricket_wish.budget_paise)}</span>
                </div>
              </>
            ) : (
              <>
                <div className="meta-item">
                  <span className="meta-label">VENUE</span>
                  <span className="meta-value">
                    {run.preset.venue} · {run.preset.city}
                  </span>
                </div>
                <div className="meta-item">
                  <span className="meta-label">SHOWTIME</span>
                  <span className="meta-value tabular">
                    {formatShowtimeIST(run.preset.show_at)}
                  </span>
                </div>
                <div className="meta-item">
                  <span className="meta-label">SEATS</span>
                  <span className="meta-value tabular">{seatsLabel}</span>
                </div>
              </>
            )}
          </div>

          {/* Seat preview shown on desktop poster left-lower area; kept compact */}
          {isDesktop && !isCricket && (
            <div className="ticket-seat-strip">
              <SeatMiniMap selectedSeats={run.seats} compact />
              <div className="ticket-seat-caption">
                <span className="seat-caption-label">{canOpenViewer && !isExpired ? 'HOLDING' : 'SEATS'}</span>
                <strong className="seat-caption-value tabular">{seatsLabel}</strong>
                <span className="seat-caption-sub">
                  Budget cap {formatINR(run.preset.budget_paise)} · Rows {run.preset.preferred_rows.join('/')}
                </span>
              </div>
            </div>
          )}

          {isDesktop && isCricket && (
            <div className="cricket-active-note">
              <span>
                <a className="player-byline" href="/art/credits.txt" target="_blank" rel="noreferrer">RCB · Photo credits ↗</a>
              </span>
              <button
                type="button"
                className="ghost-inline-btn"
                onClick={onOpenNextWish}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                Edit stand preferences
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Perforated Seam with punched ends */}
      <div className="ticket-seam" aria-hidden="true">
        <span className="seam-notch seam-notch--start" />
        <span className="seam-line" />
        <span className="seam-notch seam-notch--end" />
      </div>

      {/* Right / Bottom Stub Panel */}
      <div className="ticket-stub-pane">
        <div className="stub-top">
          {isCricket && <strong className="movie-context">Movie · {run.preset.title}</strong>}
          <div className="stub-countdown-block">
            <div className="stub-status">
              <span className="stub-label">
                <Clock size={13} aria-hidden="true" />
                {remainingSeconds === null ? 'HOLD WINDOW' : 'CHECKOUT WINDOW'}
              </span>
              <span className={`status-pill status-pill--${statusMeta.tone}`}>
                <statusMeta.Icon size={13} aria-hidden="true" />
                <span>{statusMeta.label}</span>
              </span>
            </div>
            <div
              className={`stub-countdown tabular ${
                remainingSeconds === null
                  ? 'is-unknown'
                  : remainingSeconds <= 60
                    ? 'is-urgent'
                    : ''
              }`}
              aria-live="polite"
            >
              {formatCountdown(remainingSeconds)}
            </div>
            {isExpired && !isCompleted && (
              <p className="stub-expiry-note">
                Window elapsed. Verify order status explicitly — expiry never resolves payment.
              </p>
            )}
          </div>

          <div className="stub-divider" />

          {/* Active movie breakdown stays visible in both modes so active ticket is never lost */}
          <div className="stub-summary">
            <div className="stub-summary-header">
              <span>{run.preset.venue} · {run.preset.city}</span>
              <span className="tabular">{seatsLabel}</span>
            </div>
            <div className="stub-line-item">
              <span>Tickets ({run.preset.quantity})</span>
              <span className="tabular">{formatINR(breakdown.basePaise)}</span>
            </div>
            <div className="stub-line-item">
              <span>Convenience fee</span>
              <span className="tabular">{formatINR(breakdown.feePaise)}</span>
            </div>
            <div className="stub-total-row">
              <span>Total</span>
              <strong className="tabular">{formatINR(breakdown.totalPaise)}</strong>
            </div>
          </div>

          {connection.disconnected && (
            <div className="inline-notice inline-notice--warn" role="status">
              <WifiOff size={15} aria-hidden="true" />
              <span>
                Link paused. Actions are disabled until you reconnect.
              </span>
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
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>
                {run.outcome === 'CONFIRMED'
                  ? 'Order verified as Confirmed.'
                  : 'Order verified as Unsuccessful.'}
              </span>
            </div>
          )}

          {isReconciling && (
            <div className="inline-notice inline-notice--lilac" role="status">
              <RefreshCw size={15} aria-hidden="true" />
              <span>
                Status is <strong>RECONCILING</strong>. Check Your Orders again when ready.
              </span>
            </div>
          )}
        </div>

        {/* Desktop actions live inside the vertical stub above the fold */}
        {isDesktop && (
          <div className="stub-actions">
            {needsCheck || isCompleted ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={needsCheck ? onOpenCheckResult : onOpenNextWish}
                disabled={connection.disconnected}
              >
                {needsCheck ? 'Check result' : 'Plan next wish'}
                <ArrowUpRight size={18} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={onOpenCheckout}
                disabled={!canOpenViewer}
              >
                Open checkout
                <ArrowUpRight size={18} aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canOpenViewer || isExpired}
              onClick={onSendToIphone}
            >
              <Smartphone size={16} aria-hidden="true" />
              Send to iPhone
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={onOpenNextWish}
            >
              <SlidersHorizontal size={15} aria-hidden="true" />
              {isCricket ? 'Edit cricket stands' : 'Next wish'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function getStatusMeta(
  state: AppState['run']['state'],
  outcome: AppState['run']['outcome'],
  disconnected: boolean,
  isExpired: boolean
) {
  if (disconnected) {
    return { label: 'DISCONNECTED', tone: 'warn', Icon: WifiOff };
  }
  if (state === 'COMPLETED') {
    return outcome === 'CONFIRMED'
      ? { label: 'CONFIRMED', tone: 'ok', Icon: CheckCircle2 }
      : { label: 'UNSUCCESSFUL', tone: 'warn', Icon: AlertTriangle };
  }
  if (state === 'RECONCILING') {
    return { label: 'RECONCILING', tone: 'lilac', Icon: RefreshCw };
  }
  if (state === 'WAITING') {
    return { label: 'WAITING', tone: 'muted', Icon: Clock };
  }
  if (isExpired) {
    return { label: 'VERIFY ORDER', tone: 'warn', Icon: AlertTriangle };
  }
  return { label: 'CHECKOUT READY', tone: 'lime', Icon: Clock };
}
