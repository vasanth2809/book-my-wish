const IST_TZ = 'Asia/Kolkata';

export function formatINR(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) {
    return 'Amount unavailable';
  }
  const exactRupees = paise / 100;
  const hasPaise = Math.round(paise) % 100 !== 0;
  return `₹${exactRupees.toLocaleString('en-IN', {
    minimumFractionDigits: hasPaise ? 2 : 0,
    maximumFractionDigits: hasPaise ? 2 : 0,
  })}`;
}

export function rupeesToPaise(rupees: number | string): number {
  const num = typeof rupees === 'string' ? Number(rupees.replace(/[^0-9.]/g, '')) : rupees;
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function parseRupeeTextToPaise(text: string): number | null {
  const match = text.replace(/,/g, '').match(/(?:₹|Rs\.?|INR)?\s*(\d+(?:\.\d{1,2})?)/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export function formatTimeShort(ms: number): string {
  if (!Number.isFinite(ms)) return '--';
  if (ms < 0.05) return '<0.05 ms';
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatCountdownFromIso(expiresAtIso: string | null, nowMs: number = Date.now()): string {
  if (!expiresAtIso) return 'Deadline unavailable';
  const expiryMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiryMs)) return 'Deadline unavailable';
  const seconds = Math.max(0, Math.floor((expiryMs - nowMs) / 1000));
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatShowtimeIST(iso: string | null | undefined): string {
  if (!iso) return 'Schedule TBD';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeTimeToken(value: string | null | undefined): string {
  const raw = (value ?? '').trim().toUpperCase().replace(/\./g, '');
  if (!raw) return '';
  // Match 12h like "3:40 PM" or "03:40PM"
  const m12 = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (m12) {
    let h = Number(m12[1]);
    const min = m12[2];
    if (h < 1 || h > 12 || Number(min) > 59) return 'invalid';
    const ampm = m12[3];
    if (ampm === 'PM' && h < 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${min}`;
  }
  // Match 24h like "15:40"
  const m24 = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    if (Number(m24[1]) > 23 || Number(m24[2]) > 59) return 'invalid';
    return `${String(Number(m24[1])).padStart(2, '0')}:${m24[2]}`;
  }
  return raw;
}
