export type RunState =
  | 'WAITING'
  | 'HUMAN_CONTROL'
  | 'RECONCILING'
  | 'COMPLETED';

export type Outcome = 'CONFIRMED' | 'UNSUCCESSFUL' | null;

export type AllowedAction = 'OPEN_VIEWER' | 'CHECK_RESULT';

export type WishCategory = 'movies' | 'cricket';

export type VenueName = 'AMB' | 'AAA' | 'Allu Cinemas' | "Prasad's";

export type StandName =
  | 'North Pavilion'
  | 'East Terrace'
  | 'South End'
  | 'West Club';

export interface RunPreset {
  title: string;
  city: string;
  venue: string;
  language: string;
  format: string;
  show_at: string;
  remind_at: string;
  quantity: number;
  budget_paise: number;
  preferred_rows: string[];
}

export interface RunSnapshot {
  run_id: string;
  version: number;
  mode: 'SIMULATOR';
  state: RunState;
  outcome: Outcome;
  preset: RunPreset;
  seats: string[];
  total_paise: number;
  server_now: string;
  expires_at: string | null;
  allowed_actions: AllowedAction[];
}

export interface MovieWishDraft {
  venue: VenueName;
  quantity: number;
  budget_paise: number;
  preferred_rows: string[];
  saved_at: string | null;
}

export interface CricketWishDraft {
  match: string;
  city: string;
  quantity: number;
  budget_paise: number;
  preferred_stands: StandName[];
  saved_at: string | null;
}

export interface ClockAnchor {
  server_now_ms: number;
  anchored_at_client_ms: number;
}

export interface ConnectionStatus {
  disconnected: boolean;
  last_synced_ms: number;
}

export type DemoScenario =
  | 'active'
  | 'waiting'
  | 'disconnected'
  | 'missing_deadline'
  | 'reset';

export interface AlertPreview {
  visible: boolean;
  sent_at_ms: number;
  target_path: string;
}

export interface AppState {
  run: RunSnapshot;
  category: WishCategory;
  clock: ClockAnchor;
  connection: ConnectionStatus;
  viewer_opened: boolean;
  check_result_open: boolean;
  movie_wish: MovieWishDraft;
  cricket_wish: CricketWishDraft;
  alert_preview: AlertPreview;
}

export type AppAction =
  | { type: 'SELECT_FILM'; title: import('./lib/films').FilmTitle }
  | { type: 'SET_CATEGORY'; category: WishCategory }
  | { type: 'OPEN_VIEWER' }
  | { type: 'RETURN_TO_DECK' }
  | { type: 'SET_CHECK_RESULT_OPEN'; open: boolean }
  | { type: 'RESOLVE_CHECK_RESULT'; resolution: 'CONFIRMED' | 'UNSUCCESSFUL' | 'RECONCILING' }
  | { type: 'SEND_TO_IPHONE'; now_ms: number }
  | { type: 'DISMISS_ALERT_PREVIEW' }
  | { type: 'SAVE_MOVIE_WISH'; draft: Omit<MovieWishDraft, 'saved_at'>; saved_at: string }
  | { type: 'SAVE_CRICKET_WISH'; draft: Omit<CricketWishDraft, 'saved_at'>; saved_at: string }
  | { type: 'APPLY_DEMO_SCENARIO'; scenario: DemoScenario; now_ms: number }
  | { type: 'RESYNC_CLOCK'; now_ms: number };
