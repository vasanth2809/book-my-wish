import rawSnapshot from '../data/run.json';
import type {
  AppState,
  CricketWishDraft,
  MovieWishDraft,
  RunSnapshot,
  VenueName,
} from '../types';

const STORAGE_KEY = 'book-my-wish:demo-01:v1';

export function getBaseSnapshot(): RunSnapshot {
  const snapshot = rawSnapshot as unknown as RunSnapshot;
  return {
    ...snapshot,
    preset: {
      ...snapshot.preset,
      preferred_rows: [...snapshot.preset.preferred_rows],
    },
    seats: [...snapshot.seats],
    allowed_actions: [...snapshot.allowed_actions],
  };
}

export function getDefaultMovieWish(base: RunSnapshot): MovieWishDraft {
  const allowedVenues: VenueName[] = ['AMB', 'AAA', 'Allu Cinemas', "Prasad's"];
  const venue = allowedVenues.includes(base.preset.venue as VenueName)
    ? (base.preset.venue as VenueName)
    : 'AMB';

  return {
    venue,
    quantity: base.preset.quantity,
    budget_paise: base.preset.budget_paise,
    preferred_rows: [...base.preset.preferred_rows],
    saved_at: null,
  };
}

export function getDefaultCricketWish(): CricketWishDraft {
  return {
    match: 'Hyderabad v Bengaluru',
    city: 'Hyderabad · Uppal',
    quantity: 2,
    budget_paise: 300000,
    preferred_stands: ['North Pavilion', 'East Terrace'],
    saved_at: null,
  };
}

export function createFreshState(nowMs: number = Date.now()): AppState {
  const run = getBaseSnapshot();
  const serverNowMs = Date.parse(run.server_now);
  return {
    run,
    category: 'movies',
    clock: {
      server_now_ms: Number.isNaN(serverNowMs) ? nowMs : serverNowMs,
      anchored_at_client_ms: nowMs,
    },
    connection: {
      disconnected: false,
      last_synced_ms: nowMs,
    },
    viewer_opened: false,
    check_result_open: false,
    movie_wish: getDefaultMovieWish(run),
    cricket_wish: getDefaultCricketWish(),
    alert_preview: {
      visible: false,
      sent_at_ms: 0,
      target_path: `/runs/${run.run_id}/takeover`,
    },
  };
}

export function loadPersistedState(nowMs: number = Date.now()): AppState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createFreshState(nowMs);
    const parsed = JSON.parse(raw) as Partial<AppState>;
    if (!parsed || !parsed.run || !parsed.clock) {
      return createFreshState(nowMs);
    }
    const base = createFreshState(nowMs);
    return {
      ...base,
      ...parsed,
      run: {
        ...base.run,
        ...parsed.run,
        preset: {
          ...base.run.preset,
          ...(parsed.run.preset ?? {}),
          // Keep historical outcomes tied to their original title.
          ...(parsed.run.preset?.title === 'Opening Night' && parsed.run.state === 'HUMAN_CONTROL'
            ? { title: base.run.preset.title }
            : {}),
        },
        seats: Array.isArray(parsed.run.seats) ? parsed.run.seats : base.run.seats,
        allowed_actions: Array.isArray(parsed.run.allowed_actions)
          ? parsed.run.allowed_actions
          : base.run.allowed_actions,
      },
      clock: {
        server_now_ms:
          typeof parsed.clock.server_now_ms === 'number'
            ? parsed.clock.server_now_ms
            : base.clock.server_now_ms,
        anchored_at_client_ms:
          typeof parsed.clock.anchored_at_client_ms === 'number'
            ? parsed.clock.anchored_at_client_ms
            : base.clock.anchored_at_client_ms,
      },
      connection: {
        disconnected: Boolean(parsed.connection?.disconnected),
        last_synced_ms:
          typeof parsed.connection?.last_synced_ms === 'number'
            ? parsed.connection.last_synced_ms
            : nowMs,
      },
      movie_wish: {
        ...base.movie_wish,
        ...(parsed.movie_wish ?? {}),
      },
      cricket_wish: {
        ...base.cricket_wish,
        ...(parsed.cricket_wish ?? {}),
      },
      alert_preview: {
        ...base.alert_preview,
        ...(parsed.alert_preview ?? {}),
      },
    };
  } catch {
    return createFreshState(nowMs);
  }
}

export function persistState(state: AppState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private mode failures.
  }
}

export function clearPersistedState(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

export const MOCK_ADAPTER_META = {
  runPath: '/runs/demo-01',
  takeoverPath: '/runs/demo-01/takeover',
  venues: ['AMB', 'AAA', 'Allu Cinemas', "Prasad's"] as VenueName[],
  rowOptions: ['D', 'E', 'F', 'G', 'H', 'J'],
  standOptions: [
    'North Pavilion',
    'East Terrace',
    'South End',
    'West Club',
  ] as const,
};
