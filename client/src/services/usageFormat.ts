export interface FormattedQuotaReset {
  countdown: string;
  exactTitle: string;
}

/**
 * Formats an ISO UTC resetTime from `/api/usage` into a concise Russian countdown
 * (e.g. "через 3ч 47м", "через 4д 18ч") plus a local exact timestamp tooltip.
 * Returns null for unused/epoch-0 buckets ("1970-01-01T00:00:00Z") or past timestamps.
 */
export function formatQuotaReset(resetTime?: string | null, nowMs = Date.now()): FormattedQuotaReset | null {
  if (!resetTime || typeof resetTime !== 'string') return null;
  const parsedMs = Date.parse(resetTime);
  if (!Number.isFinite(parsedMs) || parsedMs < Date.UTC(2000, 0, 1)) return null;

  const diffMs = parsedMs - nowMs;
  if (diffMs <= 0) return null;

  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  let countdown: string;
  if (days > 0) {
    countdown = hours > 0 ? `через ${days}д ${hours}ч` : `через ${days}д`;
  } else if (hours > 0) {
    countdown = minutes > 0 ? `через ${hours}ч ${minutes}м` : `через ${hours}ч`;
  } else if (minutes > 0) {
    countdown = `через ${minutes}м`;
  } else {
    countdown = 'через <1м';
  }

  let exactTitle = `Сброс: ${resetTime}`;
  try {
    const formatted = new Date(parsedMs).toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
    exactTitle = `Сброс: ${formatted}`;
  } catch {
    // ignore locale formatting errors
  }

  return { countdown, exactTitle };
}
