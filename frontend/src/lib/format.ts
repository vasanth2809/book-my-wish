import type { ClockAnchor } from '../types';

const IST_TZ = 'Asia/Kolkata';

export function formatINR(paise: number): string {
  const rupees = Math.round(paise / 100);
  return `₹${rupees.toLocaleString('en-IN')}`;
}

export function getTicketBreakdown(totalPaise: number, quantity: number) {
  // Base ticket + simulated convenience fee kept strictly in integer paise.
  const feePaise = quantity > 0 ? quantity * 3000 : 0;
  const basePaise = Math.max(0, totalPaise - feePaise);
  return {
    basePaise,
    feePaise,
    totalPaise,
  };
}

export function formatShowtimeIST(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Schedule TBD';
  const dayPart = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
  const timePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(date)
    .toUpperCase();
  return `${dayPart} · ${timePart} IST`;
}

export function formatClockIST(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '--:-- IST';
  const timePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  })
    .format(date)
    .toUpperCase();
  return `${timePart} IST`;
}

export function getSimulatedNowMs(clock: ClockAnchor, clientNowMs: number): number {
  const elapsed = Math.max(0, clientNowMs - clock.anchored_at_client_ms);
  return clock.server_now_ms + elapsed;
}

export function getRemainingSeconds(
  expiresAt: string | null,
  simulatedNowMs: number
): number | null {
  if (!expiresAt) return null;
  const expiryMs = Date.parse(expiresAt);
  if (Number.isNaN(expiryMs)) return null;
  return Math.max(0, Math.floor((expiryMs - simulatedNowMs) / 1000));
}

export function formatCountdown(seconds: number | null): string {
  if (seconds === null) return 'Deadline unavailable';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
