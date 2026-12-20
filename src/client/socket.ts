import { backoffDelay, MAX_BACKOFF_MS } from '../shared/backoff.ts';
import { WS_PATH, type ClientMessage, type ServerMessage } from '../shared/messages.ts';

const CONNECT_TIMEOUT_MS = 5000;
const PING_MS = 5000;
const PROBE_MS = 1500;

interface Options {
  hello(): ClientMessage;
  onMessage(message: ServerMessage): void;
  /** True once the server has accepted the hello. */
  onConnected(connected: boolean, build?: string): void;
}

/** A signaling WebSocket that keeps itself connected until stop() is called. */
export class SignalSocket {
  connected = false;
  #options: Options;
  #ws: WebSocket | null = null;
  #attempt = 0;
  #awaitingPong = false;
  #retryTimer = 0;
  #connectTimer = 0;
  #pingTimer = 0;
  #probeTimer = 0;
  #running = false;

  constructor(options: Options) {
    this.#options = options;
  }

  start(): void {
    this.stop();
    this.#running = true;
    this.#attempt = 0;
    this.#connect();
  }

  stop(): void {
    this.#running = false;
    this.#drop();
  }

  send(message: ClientMessage): void {
    if (this.connected && this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(message));
  }

  /** Check the link now, for example after the phone wakes up or the network returns. */
  probe(): void {
    if (!this.#running) return;
    if (!this.connected) {
      this.#attempt = 0;
      this.#connect();
      return;
    }
    this.#ping();
    clearTimeout(this.#probeTimer);
    this.#probeTimer = window.setTimeout(() => {
      if (this.#awaitingPong) this.#connect();
    }, PROBE_MS);
  }

  #ping(): void {
    this.#awaitingPong = true;
    this.send({ type: 'ping' });
  }

  #drop(): void {
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#connectTimer);
    clearTimeout(this.#probeTimer);
    clearInterval(this.#pingTimer);
    const ws = this.#ws;
    this.#ws = null;
    this.#awaitingPong = false;
    ws?.close();
    if (this.connected) {
      this.connected = false;
      this.#options.onConnected(false);
    }
  }

  #retry(): void {
    this.#drop();
    if (!this.#running) return;
    this.#retryTimer = window.setTimeout(() => this.#connect(), backoffDelay(this.#attempt++));
  }

  #connect(): void {
    this.#drop();
    const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}${WS_PATH}`);
    this.#ws = ws;
    // Events from a socket we already gave up on must not touch the current one.
    const current = () => this.#ws === ws;
    this.#connectTimer = window.setTimeout(() => this.#retry(), CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (current()) ws.send(JSON.stringify(this.#options.hello()));
    };
    ws.onclose = () => {
      if (current()) this.#retry();
    };
    ws.onmessage = (event) => {
      if (!current()) return;
      this.#awaitingPong = false;
      const message = JSON.parse(String(event.data)) as ServerMessage;
      if (message.type === 'pong') return;
      if (message.type === 'welcome') {
        clearTimeout(this.#connectTimer);
        this.#attempt = 0;
        this.connected = true;
        this.#pingTimer = window.setInterval(() => {
          if (this.#awaitingPong) this.#retry();
          else this.#ping();
        }, PING_MS);
        this.#options.onConnected(true, message.build);
        return;
      }
      if (message.type === 'rejected') {
        // A viewer slot may free up later, so keep trying slowly. Other refusals are final.
        if (message.reason === 'viewers-full') this.#attempt = Math.ceil(Math.log2(MAX_BACKOFF_MS / 250));
        else this.stop();
      } else if (message.type === 'replaced') {
        this.stop();
      }
      this.#options.onMessage(message);
    };
  }
}
