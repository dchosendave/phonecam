import { createHash } from 'node:crypto';
import { WebSocket } from 'ws';
import { backoffDelay } from '../shared/backoff.ts';
import type { Orientation } from '../shared/messages.ts';

export type ObsState = 'off' | 'connecting' | 'connected' | 'no-source' | 'bad-password';

/** Orientation changes within this time count as one, so a wobbly phone doesn't resize twice. */
const SETTLE_MS = 400;
const REQUEST_TIMEOUT_MS = 5000;
const AUTH_FAILED = 4009;

const SIZES = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
} as const;

type Data = Record<string, unknown>;

const sha = (s: string) => createHash('sha256').update(s).digest('base64');

/** The login that obs-websocket v5 expects. The password itself is never sent. */
export const obsAuth = (password: string, salt: string, challenge: string) => sha(sha(password + salt) + challenge);

/** True for browser sources that show our viewer, except debug ones. */
export function isViewerUrl(url: unknown, httpPort: number): boolean {
  if (typeof url !== 'string' || !URL.canParse(url)) return false;
  const u = new URL(url);
  return (
    ['127.0.0.1', 'localhost'].includes(u.hostname) &&
    u.port === String(httpPort) &&
    u.pathname === '/view' &&
    u.searchParams.get('debug') !== '1'
  );
}

/** Keeps the size of the PhoneCam browser source in OBS matched to how the phone is held. */
export class ObsResizer {
  state: ObsState = 'connecting';
  #options: { url: string; password: string; httpPort: number; onChange: () => void };
  #ws: WebSocket | null = null;
  #orientation: Orientation | null = null;
  #attempt = 0;
  #retryTimer: NodeJS.Timeout | undefined;
  #settleTimer: NodeJS.Timeout | undefined;
  #nextId = 0;
  #pending = new Map<string, { resolve: (data: Data) => void; reject: (err: Error) => void }>();

  constructor(options: { url: string; password: string; httpPort: number; onChange: () => void }) {
    this.#options = options;
    this.#connect();
  }

  setOrientation(orientation: Orientation | null): void {
    if (!orientation || orientation === this.#orientation) return;
    this.#orientation = orientation;
    this.#scheduleApply();
  }

  stop(): void {
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#settleTimer);
    const ws = this.#ws;
    this.#ws = null;
    ws?.terminate();
    this.#setState('off');
  }

  #setState(state: ObsState): void {
    if (state === this.state) return;
    this.state = state;
    this.#options.onChange();
  }

  #connect(): void {
    const ws = new WebSocket(this.#options.url, 'obswebsocket.json', { handshakeTimeout: REQUEST_TIMEOUT_MS });
    this.#ws = ws;
    ws.on('error', () => {}); // "close" follows
    ws.on('close', (code) => {
      for (const { reject } of this.#pending.values()) reject(new Error('OBS disconnected'));
      this.#pending.clear();
      if (this.#ws !== ws) return;
      this.#ws = null;
      if (code === AUTH_FAILED) return this.#setState('bad-password'); // asking again cannot help
      this.#setState('connecting');
      this.#retryTimer = setTimeout(() => this.#connect(), backoffDelay(this.#attempt++));
    });
    ws.on('message', (raw) => {
      if (this.#ws !== ws) return;
      let message: { op?: number; d?: Data };
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return ws.terminate();
      }
      this.#receive(ws, message.op, message.d ?? {});
    });
  }

  #receive(ws: WebSocket, op: number | undefined, d: Data): void {
    if (op === 0) {
      const auth = d.authentication as { salt: string; challenge: string } | undefined;
      const authentication = auth && obsAuth(this.#options.password, auth.salt, auth.challenge);
      ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, authentication, eventSubscriptions: 0 } }));
    } else if (op === 2) {
      this.#attempt = 0;
      this.#setState('connected');
      this.#scheduleApply();
    } else if (op === 7) {
      const waiting = this.#pending.get(String(d.requestId));
      this.#pending.delete(String(d.requestId));
      const status = d.requestStatus as { result?: boolean; comment?: string } | undefined;
      if (status?.result) waiting?.resolve((d.responseData as Data | undefined) ?? {});
      else waiting?.reject(new Error(status?.comment ?? 'OBS refused the request'));
    }
  }

  #request(requestType: string, requestData: Data): Promise<Data> {
    return new Promise((resolve, reject) => {
      const ws = this.#ws;
      if (!ws || ws.readyState !== ws.OPEN) return reject(new Error('OBS is not connected'));
      const requestId = String(this.#nextId++);
      const timer = setTimeout(() => {
        this.#pending.delete(requestId);
        reject(new Error('OBS did not answer'));
      }, REQUEST_TIMEOUT_MS);
      this.#pending.set(requestId, {
        resolve: (data) => (clearTimeout(timer), resolve(data)),
        reject: (err) => (clearTimeout(timer), reject(err)),
      });
      ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
    });
  }

  #scheduleApply(): void {
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => {
      this.#apply().catch((err: Error) => console.warn(`Could not resize the OBS source: ${err.message}`));
    }, SETTLE_MS);
  }

  async #apply(): Promise<void> {
    const orientation = this.#orientation;
    if (!orientation || (this.state !== 'connected' && this.state !== 'no-source')) return;
    const { inputs } = (await this.#request('GetInputList', { inputKind: 'browser_source' })) as {
      inputs: { inputName: string }[];
    };
    let found = false;
    for (const { inputName } of inputs) {
      const { inputSettings } = (await this.#request('GetInputSettings', { inputName })) as { inputSettings: Data };
      if (!isViewerUrl(inputSettings.url, this.#options.httpPort)) continue;
      found = true;
      const size = SIZES[orientation];
      if (inputSettings.width === size.width && inputSettings.height === size.height) continue;
      await this.#request('SetInputSettings', { inputName, inputSettings: size, overlay: true });
    }
    this.#setState(found ? 'connected' : 'no-source');
  }
}
