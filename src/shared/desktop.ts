import type { CameraStatus } from './messages.ts';

/** Everything the desktop window shows. The main process sends a full copy on every change. */
export interface DesktopState {
  running: boolean;
  busy: boolean;
  error: string | null;
  cameraUrl: string | null;
  /** An SVG picture as a data: URL. */
  qr: string | null;
  obsUrl: string;
  addresses: { name: string; address: string }[];
  ip: string | null;
  cameraConnected: boolean;
  cameraStatus: CameraStatus | null;
  viewers: number;
  setup: {
    mkcertInstalled: boolean;
    rootCaReady: boolean;
    /** What is wrong with the certificate, or null when it is fine. */
    problem: string | null;
  };
  obs: {
    enabled: boolean;
    hasPassword: boolean;
    state: 'off' | 'connecting' | 'connected' | 'no-source' | 'bad-password';
  };
}

export interface DesktopApi {
  getState(): Promise<DesktopState>;
  onState(listener: (state: DesktopState) => void): void;
  start(): Promise<void>;
  stop(): Promise<void>;
  createCertificate(): Promise<void>;
  showRootCa(): Promise<void>;
  copy(what: 'camera' | 'obs' | 'winget'): Promise<void>;
  setHostIp(ip: string): Promise<void>;
  /** A null password keeps the saved one. */
  setObs(enabled: boolean, password: string | null): Promise<void>;
}

export const WINGET_COMMAND = 'winget install FiloSottile.mkcert';
