export const MAX_BACKOFF_MS = 5000;

/** Exponential backoff with jitter: about 0.25 s, 0.5 s, 1 s ... never above the cap. */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const full = Math.min(MAX_BACKOFF_MS, 250 * 2 ** Math.min(attempt, 10));
  return Math.round(full * (0.75 + 0.25 * random()));
}
