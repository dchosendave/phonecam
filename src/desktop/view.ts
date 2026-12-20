import type { DesktopState } from '../shared/desktop.ts';

export type HomeView = 'error' | 'busy' | 'stopped' | 'setup' | 'pair' | 'no-obs' | 'live';

/** Picks the one thing the window should show right now. */
export function homeView(s: DesktopState): HomeView {
  if (s.busy) return 'busy';
  if (s.error && !s.running) return 'error';
  if (!s.running) return 'stopped';
  // A phone that is already connected matters more than a certificate problem.
  if (s.cameraConnected) return s.viewers > 0 ? 'live' : 'no-obs';
  if (s.setup.problem || !s.qr) return 'setup';
  return 'pair';
}
