import { useCallback, useEffect, useReducer, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BellRing,
  Clapperboard,
  SlidersHorizontal,
  Trophy,
  X,
} from 'lucide-react';
import { AlertsSheet } from './components/AlertsSheet';
import { BrandMark } from './components/BrandMark';
import { DeckTicket } from './components/DeckTicket';
import { DemoMenu } from './components/DemoMenu';
import { TakeoverView } from './components/TakeoverView';
import { WishSheet } from './components/WishSheet';
import {
  formatClockIST,
  formatINR,
  getRemainingSeconds,
  getSimulatedNowMs,
} from './lib/format';
import {
  MOCK_ADAPTER_META,
  loadPersistedState,
  persistState,
} from './lib/mockAdapter';
import { appReducer, canUseViewer } from './state/reducer';
import type { DemoScenario, WishCategory } from './types';

function getIsTakeoverRoute(pathname: string): boolean {
  return pathname.replace(/\/+$/, '').endsWith('/takeover');
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false
  );

  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

export function App() {
  const [state, dispatch] = useReducer(appReducer, undefined, () =>
    loadPersistedState(Date.now())
  );
  const [pathname, setPathname] = useState<string>(() => {
    const initial = window.location.pathname;
    if (initial === '/' || initial === '') {
      window.history.replaceState({}, '', MOCK_ADAPTER_META.runPath);
      return MOCK_ADAPTER_META.runPath;
    }
    return initial;
  });

  const [clientNowMs, setClientNowMs] = useState<number>(() => Date.now());
  const [wishSheetOpen, setWishSheetOpen] = useState(false);
  const [alertsSheetOpen, setAlertsSheetOpen] = useState(false);

  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const isTakeover = getIsTakeoverRoute(pathname);

  // Persist every state change locally so refresh & resize preserve everything.
  useEffect(() => {
    persistState(state);
  }, [state]);

  // Tick anchored simulated clock and resync when tab regains visibility.
  useEffect(() => {
    const interval = window.setInterval(() => {
      setClientNowMs(Date.now());
    }, 1000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        setClientNowMs(now);
        dispatch({ type: 'RESYNC_CLOCK', now_ms: now });
      }
    };

    const handlePopState = () => {
      setPathname(window.location.pathname);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Global Escape key closes active sheets or verification modal.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (state.check_result_open) {
          dispatch({ type: 'SET_CHECK_RESULT_OPEN', open: false });
        } else if (wishSheetOpen) {
          setWishSheetOpen(false);
        } else if (alertsSheetOpen) {
          setAlertsSheetOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.check_result_open, wishSheetOpen, alertsSheetOpen]);

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
  }, []);

  const simulatedNowMs = getSimulatedNowMs(state.clock, clientNowMs);
  const remainingSeconds = getRemainingSeconds(
    state.run.expires_at,
    simulatedNowMs
  );

  const handleOpenCheckout = () => {
    if (!canUseViewer(state)) return;
    dispatch({ type: 'OPEN_VIEWER' });
    navigate(MOCK_ADAPTER_META.takeoverPath);
  };

  const handleReturnToDeck = () => {
    dispatch({ type: 'RETURN_TO_DECK' });
    navigate(MOCK_ADAPTER_META.runPath);
  };

  const handleOpenCheckResult = () => {
    dispatch({ type: 'SET_CHECK_RESULT_OPEN', open: true });
    if (!isTakeover) {
      navigate(MOCK_ADAPTER_META.takeoverPath);
    }
  };

  const handleSendToIphone = () => {
    dispatch({ type: 'SEND_TO_IPHONE', now_ms: Date.now() });
  };

  const handleCategoryChange = (category: WishCategory) => {
    dispatch({ type: 'SET_CATEGORY', category });
  };

  const handleSelectScenario = (scenario: DemoScenario) => {
    const now = Date.now();
    dispatch({ type: 'APPLY_DEMO_SCENARIO', scenario, now_ms: now });
    setClientNowMs(now);
    if (scenario === 'reset') {
      setWishSheetOpen(false);
      setAlertsSheetOpen(false);
      navigate(MOCK_ADAPTER_META.runPath);
    }
  };

  const handleReconnect = () => {
    if (state.connection.disconnected) {
      dispatch({
        type: 'APPLY_DEMO_SCENARIO',
        scenario: 'disconnected',
        now_ms: Date.now(),
      });
    }
  };

  const isWaiting = state.run.state === 'WAITING';
  const isCompleted = state.run.state === 'COMPLETED';
  const isReconciling = state.run.state === 'RECONCILING';
  const canOpenViewer = canUseViewer(state);
  const needsCheck = isReconciling || (canOpenViewer && remainingSeconds === 0);
  const canSend = canOpenViewer && remainingSeconds !== 0;

  return (
    <div className={`app-frame ${state.category === 'cricket' ? 'mode-cricket' : 'mode-movies'}`}>
      {/* Header / Masthead */}
      <header className="masthead">
        <div className="masthead-inner">
          <div className="brand-group">
            <a
              href={MOCK_ADAPTER_META.runPath}
              className="brand-link"
              onClick={(e) => {
                e.preventDefault();
                handleReturnToDeck();
              }}
            >
              <BrandMark size={isDesktop ? 36 : 32} />
              <span className="brand-text">
                <span className="brand-name">BOOK MY WISH</span>
                <span className="sim-badge" aria-label="Simulation mode active">
                  Simulation
                </span>
              </span>
            </a>
          </div>

          <div
            className="mode-switch"
            role="tablist"
            aria-label="Category switch"
          >
            <button
              type="button"
              role="tab"
              aria-selected={state.category === 'movies'}
              className={`mode-tab ${
                state.category === 'movies' ? 'is-active is-amber' : ''
              }`}
              onClick={() => handleCategoryChange('movies')}
            >
              <Clapperboard size={15} aria-hidden="true" />
              <span>Movies</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={state.category === 'cricket'}
              className={`mode-tab ${
                state.category === 'cricket' ? 'is-active is-lilac' : ''
              }`}
              onClick={() => handleCategoryChange('cricket')}
            >
              <Trophy size={15} aria-hidden="true" />
              <span>Cricket</span>
            </button>
          </div>

          <div className="header-actions">
            <DemoMenu
              disconnected={state.connection.disconnected}
              isWaiting={isWaiting}
              missingDeadline={state.run.expires_at === null}
              onSelectScenario={handleSelectScenario}
            />
            <button
              type="button"
              className="icon-btn bell-btn"
              onClick={() => setAlertsSheetOpen(true)}
              aria-label="Open iPhone Home Screen guidance and simulated alert"
            >
              <Bell size={19} aria-hidden="true" />
              {canSend && state.alert_preview.visible && (
                <span className="bell-dot" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="main-stage">
        {isTakeover ? (
          <TakeoverView
            state={state}
            remainingSeconds={remainingSeconds}
            onReturnToDeck={handleReturnToDeck}
            onOpenCheckResult={() =>
              dispatch({ type: 'SET_CHECK_RESULT_OPEN', open: true })
            }
            onCloseCheckResult={() =>
              dispatch({ type: 'SET_CHECK_RESULT_OPEN', open: false })
            }
            onResolveResult={(resolution) =>
              dispatch({ type: 'RESOLVE_CHECK_RESULT', resolution })
            }
            onReconnect={handleReconnect}
          />
        ) : (
          <div className="deck-stage">
            <DeckTicket
              state={state}
              remainingSeconds={remainingSeconds}
              onSelectFilm={(title) => dispatch({ type: 'SELECT_FILM', title })}
              onOpenCheckout={handleOpenCheckout}
              onSendToIphone={handleSendToIphone}
              onOpenNextWish={() => setWishSheetOpen(true)}
              onOpenCheckResult={handleOpenCheckResult}
              onReconnect={handleReconnect}
              isDesktop={isDesktop}
            />

            {isDesktop && (
              <div className="deck-footnote tabular">
                <span>Run {state.run.run_id} · v{state.run.version}</span>
                <span>Clock anchored · {formatClockIST(simulatedNowMs)}</span>
                <span>
                  {state.movie_wish.saved_at
                    ? `Next wish saved: ${state.movie_wish.venue} · ${state.movie_wish.quantity} seats · ${formatINR(state.movie_wish.budget_paise)}`
                    : `Local draft: ${state.movie_wish.venue} · Rows ${state.movie_wish.preferred_rows.join('/')}`}
                </span>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile sticky footer action on deck route */}
      {!isDesktop && !isTakeover && (
        <footer className="mobile-sticky-cta">
          <div className="mobile-cta-inner">
            <div className="mobile-cta-row">
              {needsCheck || isCompleted ? (
                <button
                  type="button"
                  className="btn btn-primary mobile-primary-btn"
                  onClick={
                    needsCheck
                      ? handleOpenCheckResult
                      : () => setWishSheetOpen(true)
                  }
                  disabled={state.connection.disconnected}
                >
                  {needsCheck ? 'Check result' : 'Plan next wish'}
                  <ArrowUpRight size={18} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary mobile-primary-btn"
                  onClick={handleOpenCheckout}
                  disabled={!canOpenViewer}
                >
                  Continue on Mac
                  <ArrowUpRight size={18} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                className="btn btn-secondary mobile-wish-btn"
                onClick={() => setWishSheetOpen(true)}
                aria-label="Edit next wish"
              >
                <SlidersHorizontal size={18} aria-hidden="true" />
              </button>
            </div>
            <p className="mobile-cta-caption">
              {state.category === 'cricket' ? `Movie checkout · ${state.run.preset.title}` :
                'Controls the open checkout on your Mac.'}
            </p>
          </div>
        </footer>
      )}

      {/* Simulated Alert Preview Toast (shown on Send to iPhone) */}
      {canSend && state.alert_preview.visible && !isTakeover && (
        <div
          className="alert-toast"
          role="status"
          aria-live="polite"
        >
          <div className="alert-toast-content">
            <span className="alert-toast-icon" aria-hidden="true">
              <BellRing size={17} />
            </span>
            <div className="alert-toast-text">
              <strong>Simulated iPhone alert sent</strong>
              <span>
                {state.run.preset.venue} · {state.run.seats.join(' + ')} ·{' '}
                {formatINR(state.run.total_paise)}
              </span>
            </div>
          </div>
          <div className="alert-toast-actions">
            <button
              type="button"
              className="alert-toast-open"
              onClick={handleOpenCheckout}
            >
              Open alert
            </button>
            <button
              type="button"
              className="icon-btn-sm"
              onClick={() => dispatch({ type: 'DISMISS_ALERT_PREVIEW' })}
              aria-label="Dismiss alert preview"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Side panel (desktop) / bottom sheet (mobile) for Next Wish & Cricket stands */}
      <WishSheet
        open={wishSheetOpen}
        category={state.category}
        movieWish={state.movie_wish}
        cricketWish={state.cricket_wish}
        onClose={() => setWishSheetOpen(false)}
        onSaveMovieWish={(draft) =>
          dispatch({
            type: 'SAVE_MOVIE_WISH',
            draft,
            saved_at: new Date().toISOString(),
          })
        }
        onSaveCricketWish={(draft) =>
          dispatch({
            type: 'SAVE_CRICKET_WISH',
            draft,
            saved_at: new Date().toISOString(),
          })
        }
      />

      {/* Bell modal / sheet: iPhone Home Screen guidance & alert preview */}
      <AlertsSheet
        open={alertsSheetOpen}
        run={state.run}
        canSend={canSend}
        onClose={() => setAlertsSheetOpen(false)}
        onOpenTakeover={handleOpenCheckout}
      />
    </div>
  );
}

export default App;
