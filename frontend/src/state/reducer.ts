import {
  clearPersistedState,
  createFreshState,
  getBaseSnapshot,
} from '../lib/mockAdapter';
import type { AppAction, AppState } from '../types';

export function canUseViewer(state: AppState): boolean {
  return !state.connection.disconnected && state.run.state === 'HUMAN_CONTROL'
    && state.run.allowed_actions.includes('OPEN_VIEWER');
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SELECT_FILM':
      if (!canUseViewer(state) || action.title === state.run.preset.title) return state;
      return {
        ...state,
        run: {
          ...state.run,
          version: state.run.version + 1,
          preset: { ...state.run.preset, title: action.title },
        },
        alert_preview: { ...state.alert_preview, visible: false },
      };

    case 'SET_CATEGORY':
      return {
        ...state,
        category: action.category,
      };

    case 'OPEN_VIEWER':
      if (!canUseViewer(state)) return state;
      return {
        ...state,
        viewer_opened: true,
        alert_preview: {
          ...state.alert_preview,
          visible: false,
        },
      };

    case 'RETURN_TO_DECK':
      return {
        ...state,
        check_result_open: false,
      };

    case 'SET_CHECK_RESULT_OPEN':
      return {
        ...state,
        check_result_open: action.open,
      };

    case 'RESOLVE_CHECK_RESULT': {
      if (state.connection.disconnected || !state.run.allowed_actions.includes('CHECK_RESULT')) return state;
      const nextVersion = state.run.version + 1;
      if (action.resolution === 'RECONCILING') {
        return {
          ...state,
          check_result_open: false,
          run: {
            ...state.run,
            version: nextVersion,
            state: 'RECONCILING',
            outcome: null,
            allowed_actions: ['CHECK_RESULT'],
          },
        };
      }
      return {
        ...state,
        check_result_open: false,
        run: {
          ...state.run,
          version: nextVersion,
          state: 'COMPLETED',
          outcome: action.resolution,
          allowed_actions: [],
        },
      };
    }

    case 'SEND_TO_IPHONE':
      if (!canUseViewer(state)) return state;
      return {
        ...state,
        alert_preview: {
          visible: true,
          sent_at_ms: action.now_ms,
          target_path: `/runs/${state.run.run_id}/takeover`,
        },
      };

    case 'DISMISS_ALERT_PREVIEW':
      return {
        ...state,
        alert_preview: {
          ...state.alert_preview,
          visible: false,
        },
      };

    case 'SAVE_MOVIE_WISH':
      return {
        ...state,
        movie_wish: {
          ...action.draft,
          saved_at: action.saved_at,
        },
      };

    case 'SAVE_CRICKET_WISH':
      return {
        ...state,
        cricket_wish: {
          ...action.draft,
          saved_at: action.saved_at,
        },
      };

    case 'RESYNC_CLOCK':
      return {
        ...state,
        connection: {
          ...state.connection,
          last_synced_ms: action.now_ms,
        },
      };

    case 'APPLY_DEMO_SCENARIO': {
      const base = getBaseSnapshot();
      base.preset.title = state.run.preset.title;
      state = { ...state, alert_preview: { ...state.alert_preview, visible: false } };
      switch (action.scenario) {
        case 'reset':
          clearPersistedState();
          return createFreshState(action.now_ms);

        case 'waiting':
          return {
            ...state,
            check_result_open: false,
            connection: { disconnected: false, last_synced_ms: action.now_ms },
            run: {
              ...base,
              version: state.run.version + 1,
              state: 'WAITING',
              outcome: null,
              allowed_actions: [],
            },
          };

        case 'disconnected':
          return {
            ...state,
            connection: {
              disconnected: !state.connection.disconnected,
              last_synced_ms: state.connection.last_synced_ms,
            },
          };

        case 'missing_deadline':
          return {
            ...state,
            run: { ...state.run, version: state.run.version + 1, expires_at: null },
          };

        case 'active':
        default:
          return {
            ...state,
            check_result_open: false,
            connection: { disconnected: false, last_synced_ms: action.now_ms },
            clock: {
              server_now_ms: Date.parse(base.server_now),
              anchored_at_client_ms: action.now_ms,
            },
            run: {
              ...base,
              version: state.run.version + 1,
            },
          };
      }
    }

    default:
      return state;
  }
}
