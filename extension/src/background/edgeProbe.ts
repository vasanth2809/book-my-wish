import type { BookingWish, SettingsConfig } from '../shared/types';
import { normalizeEdgeBridgeOrigin } from '../shared/schema';

const NATIVE_HOST = 'com.bookmywish.edge_bridge';
let nativePort: chrome.runtime.Port | null = null;
let nativeAvailable: boolean | null = null;
let nativeSequence = 0;
const nativePending = new Map<number, { resolve: (value: EdgeProbeResult) => void; timer: ReturnType<typeof setTimeout> }>();

function connectNative(): chrome.runtime.Port | null {
  if (nativePort) return nativePort;
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST);
    port.onMessage.addListener((raw: unknown) => {
      const message = raw as { type?: string; requestId?: number; result?: EdgeProbeResult };
      if (message.type === 'pong') {
        const pending = nativePending.get(message.requestId ?? -1);
        if (pending) { clearTimeout(pending.timer); nativePending.delete(message.requestId!); pending.resolve({ ok: true, reason: 'Native bridge connected.' }); }
        return;
      }
      if (message.type !== 'probe_result') return;
      if (typeof message?.requestId !== 'number') return;
      const pending = nativePending.get(message.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      nativePending.delete(message.requestId);
      pending.resolve(message.result ?? { ok: false, reason: 'Unexpected native bridge response.' });
    });
    port.onDisconnect.addListener(() => {
      nativePort = null;
      nativeAvailable = false;
      void chrome.runtime.lastError;
      for (const pending of nativePending.values()) {
        clearTimeout(pending.timer);
        pending.resolve({ ok: false, reason: 'Native bridge disconnected.' });
      }
      nativePending.clear();
    });
    nativePort = port;
    nativeAvailable = null;
    return port;
  } catch {
    nativeAvailable = false;
    return null;
  }
}

export async function nativeBridgeAvailable(): Promise<boolean> {
  if (nativePort && nativeAvailable) return true;
  const port = connectNative();
  if (!port) return false;
  const requestId = ++nativeSequence;
  const reply = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => { nativePending.delete(requestId); resolve(false); }, 700);
    nativePending.set(requestId, { resolve: (r) => resolve(r.ok), timer });
    try { port.postMessage({ type: 'ping', requestId }); }
    catch { clearTimeout(timer); nativePending.delete(requestId); resolve(false); }
  });
  nativeAvailable = reply;
  return reply;
}

function probeNative(wish: BookingWish, url: string): Promise<EdgeProbeResult> {
  const port = connectNative();
  if (!port) return Promise.resolve({ ok: false, reason: 'Native bridge unavailable.' });
  const requestId = ++nativeSequence;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      nativePending.delete(requestId);
      resolve({ ok: false, reason: 'Native bridge probe timed out.' });
    }, 12000);
    nativePending.set(requestId, { resolve, timer });
    port.postMessage({ type: 'probe', requestId, url, markers: {
      title: wish.movieTitle, venues: [wish.venue, ...wish.altVenues].filter(Boolean),
      showtime: wish.timeFrom || wish.timeTo ? '' : wish.showtime,
    } });
  });
}

export interface EdgeProbeResult {
  ok: boolean;
  reason: string;
  http_ms?: number;
  status?: number;
  http_version?: string | null;
  dns_ms?: number;
  connect_ms?: number;
  ttfb_ms?: number;
  tls_ms?: number;
  total_ms?: number;
  connections?: number;
  content_bytes?: number;
  retry_after?: string | null;
  etag?: string | null;
  last_modified?: string | null;
  bridge_started_ms?: number;
  bridge_finished_ms?: number;
}

export async function checkBridgeHealth(settings: SettingsConfig): Promise<{ ok: boolean; profile?: string; requests_made?: number }> {
  const origin = normalizeEdgeBridgeOrigin(settings.edgeBridgeOrigin);
  if (!origin) return { ok: false };
  try {
    const response = await fetch(`${origin}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return { ok: false };
    return (await response.json()) as { ok: boolean; profile?: string; requests_made?: number };
  } catch {
    return { ok: false };
  }
}

export async function probeListing(settings: SettingsConfig, wish: BookingWish, url: string): Promise<EdgeProbeResult> {
  if (wish.platform === 'bookmyshow' && settings.useNativeBridge && await nativeBridgeAvailable()) {
    return probeNative(wish, url);
  }
  const origin = normalizeEdgeBridgeOrigin(settings.edgeBridgeOrigin);
  if (!origin || !settings.edgeBridgeToken) {
    return { ok: false, reason: 'Configure the local Edge bridge in Timing.' };
  }
  return probeHttp(origin, settings, wish, url);
}

async function probeHttp(origin: string, settings: SettingsConfig, wish: BookingWish, url: string): Promise<EdgeProbeResult> {
  try {
    const response = await fetch(`${origin}/probe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.edgeBridgeToken}`,
      },
      body: JSON.stringify({ url, markers: {
        title: wish.movieTitle, venues: [wish.venue, ...wish.altVenues].filter(Boolean),
        showtime: wish.timeFrom || wish.timeTo ? '' : wish.showtime,
      } }),
      signal: AbortSignal.timeout(12000),
    });
    const result = await response.json() as EdgeProbeResult;
    return {
      ok: response.ok && result.ok === true && result.status === 200 && Number.isFinite(result.http_ms),
      reason: typeof result.reason === 'string' ? result.reason : 'Unexpected bridge response.',
      http_ms: Number.isFinite(result.http_ms) ? result.http_ms : undefined,
      dns_ms: Number.isFinite(result.dns_ms) ? result.dns_ms : undefined,
      connect_ms: Number.isFinite(result.connect_ms) ? result.connect_ms : undefined,
      ttfb_ms: Number.isFinite(result.ttfb_ms) ? result.ttfb_ms : undefined,
      tls_ms: Number.isFinite(result.tls_ms) ? result.tls_ms : undefined,
      total_ms: Number.isFinite(result.total_ms) ? result.total_ms : undefined,
      connections: typeof result.connections === 'number' ? result.connections : undefined,
      content_bytes: typeof result.content_bytes === 'number' ? result.content_bytes : undefined,
      http_version: result.http_version ?? null,
      retry_after: result.retry_after ?? null,
      etag: result.etag ?? null,
      last_modified: result.last_modified ?? null,
      bridge_started_ms: Number.isFinite(result.bridge_started_ms) ? result.bridge_started_ms : undefined,
      bridge_finished_ms: Number.isFinite(result.bridge_finished_ms) ? result.bridge_finished_ms : undefined,
      status: typeof result.status === 'number' ? result.status : undefined,
    };
  } catch {
    return { ok: false, reason: 'Edge bridge unavailable. Check that the local bridge is running.' };
  }
}
