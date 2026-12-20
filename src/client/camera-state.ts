export type CameraState = 'idle' | 'waiting' | 'live' | 'reconnecting' | 'resume' | 'replaced' | 'error';

export interface CameraFacts {
  running: boolean;
  replaced: boolean;
  error: string | null;
  needsResume: boolean;
  signaling: boolean;
  liveViewers: number;
}

export function cameraState(f: CameraFacts): CameraState {
  if (f.error) return 'error';
  if (f.replaced) return 'replaced';
  if (!f.running) return 'idle';
  if (f.needsResume) return 'resume';
  // Video flows straight to OBS, so it can be live even while the server restarts.
  if (f.liveViewers > 0) return 'live';
  return f.signaling ? 'waiting' : 'reconnecting';
}
