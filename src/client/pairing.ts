const KEY = 'phonecam-token';

/** Storage can be missing or blocked. The link still works without it. */
function storage<T>(use: (s: Storage) => T): T | null {
  try {
    return use(localStorage);
  } catch {
    return null;
  }
}

/** The code from the link, or the one that worked last time. */
export function pairingToken(): string {
  return location.hash.slice(1) || storage((s) => s.getItem(KEY)) || '';
}

/** Call once the server has accepted the code. */
export function rememberToken(): void {
  storage((s) => s.setItem(KEY, pairingToken()));
}

export function forgetToken(): void {
  storage((s) => s.removeItem(KEY));
}

/** Reads the code from a pasted link. */
export function tokenFromLink(text: string): string | null {
  return /#([A-Za-z0-9_-]{32,256})$/.exec(text.trim())?.[1] ?? null;
}
