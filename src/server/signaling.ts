import { createHash, timingSafeEqual } from 'node:crypto';
import {
  MAX_VIEWERS,
  parseClientMessage,
  type CameraStatus,
  type ClientMessage,
  type RejectReason,
  type ServerMessage,
} from '../shared/messages.ts';

export type Role = 'camera' | 'viewer';

/** The part of a WebSocket the hub needs, so tests can run without a network. */
export interface Connection {
  send(message: ServerMessage): void;
  close(code: number, reason: string): void;
}

export interface Session {
  receive(text: string): void;
  closed(): void;
}

export const CLOSE_REJECTED = 4001;
export const CLOSE_REPLACED = 4002;

const digest = (s: string) => createHash('sha256').update(s).digest();

export interface HubState {
  cameraConnected: boolean;
  cameraStatus: CameraStatus | null;
  viewers: number;
}

type Joined = { role: 'camera' } | { role: 'viewer'; viewerId: string } | null;

/** Pairs one camera with up to MAX_VIEWERS viewers and relays signaling between them. */
export class Hub {
  #tokenDigest: Buffer;
  #onChange: (state: HubState) => void;
  #viewerBuild: string | undefined;
  #camera: { conn: Connection; cameraId: string; status: CameraStatus | null } | null = null;
  /** `needsOffer` remembers a request made while no camera was there to hear it. */
  #viewers = new Map<string, { conn: Connection; needsOffer: boolean }>();

  constructor(token: string, onChange: (state: HubState) => void = () => {}, viewerBuild?: string) {
    this.#tokenDigest = digest(token);
    this.#onChange = onChange;
    this.#viewerBuild = viewerBuild;
  }

  get state(): HubState {
    return {
      cameraConnected: this.#camera !== null,
      cameraStatus: this.#camera?.status ?? null,
      viewers: this.#viewers.size,
    };
  }

  connect(conn: Connection, allowedRoles: ReadonlySet<Role>): Session {
    let joined: Joined = null;
    let done = false;

    const reject = (reason: RejectReason) => {
      done = true;
      conn.send({ type: 'rejected', reason });
      conn.close(CLOSE_REJECTED, reason);
    };

    return {
      receive: (text) => {
        if (done) return;
        const msg = parseClientMessage(text);
        if (!msg) return reject('bad-message');
        if (msg.type === 'ping') return conn.send({ type: 'pong' });

        if (msg.type === 'hello') {
          if (joined) return reject('bad-message');
          if (!allowedRoles.has(msg.role)) return reject('not-allowed');
          if (msg.role === 'camera') {
            if (!timingSafeEqual(digest(msg.token), this.#tokenDigest)) return reject('bad-token');
            if (!this.#joinCamera(conn, msg.cameraId, msg.takeover)) {
              done = true;
              return;
            }
            joined = { role: 'camera' };
          } else {
            if (!this.#viewers.has(msg.viewerId) && this.#viewers.size >= MAX_VIEWERS) {
              return reject('viewers-full');
            }
            this.#joinViewer(conn, msg.viewerId, msg.needsOffer);
            joined = { role: 'viewer', viewerId: msg.viewerId };
          }
          this.#onChange(this.state);
          return;
        }

        const ok =
          joined?.role === 'camera'
            ? this.#fromCamera(conn, msg)
            : joined?.role === 'viewer' && this.#fromViewer(conn, joined.viewerId, msg);
        if (!ok) reject('bad-message');
      },

      closed: () => {
        done = true;
        if (joined?.role === 'camera' && this.#camera?.conn === conn) this.#camera = null;
        if (joined?.role === 'viewer' && this.#viewers.get(joined.viewerId)?.conn === conn) {
          this.#viewers.delete(joined.viewerId);
          this.#camera?.conn.send({ type: 'viewer-left', viewerId: joined.viewerId });
        }
        if (joined) this.#onChange(this.state);
      },
    };
  }

  #joinCamera(conn: Connection, cameraId: string, takeover: boolean): boolean {
    const previous = this.#camera;
    if (previous) {
      // A phone that merely reconnects must not push out the one that replaced it.
      const loser = previous.cameraId === cameraId || takeover ? previous.conn : conn;
      loser.send({ type: 'replaced' });
      loser.close(CLOSE_REPLACED, 'replaced');
      if (loser === conn) return false;
    }
    this.#camera = { conn, cameraId, status: null };
    conn.send({ type: 'welcome' });
    for (const [viewerId, viewer] of this.#viewers) {
      conn.send({ type: 'viewer-joined', viewerId, needsOffer: viewer.needsOffer });
      viewer.needsOffer = false;
    }
    return true;
  }

  #joinViewer(conn: Connection, viewerId: string, needsOffer: boolean): void {
    const previous = this.#viewers.get(viewerId);
    this.#viewers.set(viewerId, { conn, needsOffer: needsOffer && !this.#camera });
    previous?.conn.close(CLOSE_REPLACED, 'reconnected');
    conn.send(this.#viewerBuild ? { type: 'welcome', build: this.#viewerBuild } : { type: 'welcome' });
    if (this.#camera?.status) conn.send({ type: 'camera-status', status: this.#camera.status });
    this.#camera?.conn.send({ type: 'viewer-joined', viewerId, needsOffer });
  }

  /** Both relays return false when the message type doesn't belong to the sender's role. */
  #fromCamera(conn: Connection, msg: ClientMessage): boolean {
    if (msg.type !== 'offer' && msg.type !== 'camera-candidate' && msg.type !== 'camera-status') return false;
    if (this.#camera?.conn !== conn) return true;
    if (msg.type === 'camera-status') {
      this.#camera.status = msg.status;
      for (const viewer of this.#viewers.values()) viewer.conn.send(msg);
      this.#onChange(this.state);
      return true;
    }
    const { viewerId, ...forward } = msg;
    this.#viewers.get(viewerId)?.conn.send(forward);
    return true;
  }

  #fromViewer(conn: Connection, viewerId: string, msg: ClientMessage): boolean {
    if (msg.type !== 'answer' && msg.type !== 'viewer-candidate' && msg.type !== 'request-offer') return false;
    const viewer = this.#viewers.get(viewerId);
    if (viewer?.conn !== conn) return true;
    if (this.#camera) this.#camera.conn.send({ ...msg, viewerId });
    else if (msg.type === 'request-offer') viewer.needsOffer = true;
    return true;
  }
}
