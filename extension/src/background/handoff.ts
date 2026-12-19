import type { HandoffState, RunRecord } from '../shared/types';

/**
 * Emits a single sanitized checkout handoff event to the configured Book My Wish deck.
 * Never sends cookies, payment URLs, credentials, or contact info.
 */
export async function emitDeckHandoff(run: RunRecord, deckOrigin: string): Promise<HandoffState> {
  const cleanOrigin = deckOrigin.replace(/\/$/, '');
  const runPath = `/runs/${encodeURIComponent(run.runId)}/takeover`;

  if (run.handoff.emittedOnce) {
    return run.handoff;
  }

  const payload = {
    schemaVersion: 1,
    run_id: run.runId,
    version: run.version,
    mode: run.mode,
    state: 'HUMAN_CONTROL',
    venue: run.matchedShow?.venue ?? '',
    title: run.matchedShow?.title ?? '',
    time_text: run.matchedShow?.timeText ?? '',
    seats: run.selectedSeats.length > 0 ? run.selectedSeats : run.suggestedSeats,
    subtotal_paise: run.subtotalPaise,
    fees_paise: run.feesPaise,
    total_paise: run.totalPaise,
    fees_included: run.feesIncluded,
    expires_at: run.expiresAtIso,
    takeover_path: runPath,
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${cleanOrigin}/api/handoff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      return {
        status: 'SENT',
        deckUrl: `${cleanOrigin}${runPath}`,
        runPath,
        sentAtIso: new Date().toISOString(),
        emittedOnce: true,
        lastError: null,
      };
    }
    return {
      status: 'FAILED',
      deckUrl: `${cleanOrigin}${runPath}`,
      runPath,
      sentAtIso: null,
      emittedOnce: false,
      lastError: `Deck receiver returned HTTP ${res.status}.`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: 'DISCONNECTED',
      deckUrl: `${cleanOrigin}${runPath}`,
      runPath,
      sentAtIso: null,
      emittedOnce: false,
      lastError: `Deck receiver unavailable at ${cleanOrigin} (${message}).`,
    };
  }
}
