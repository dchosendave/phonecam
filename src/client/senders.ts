import { backoffDelay } from '../shared/backoff.ts';
import type { ClientMessage, IceCandidateData } from '../shared/messages.ts';
import {
  CONNECT_TIMEOUT_MS,
  DISCONNECT_GRACE_MS,
  RTC_CONFIG,
  RemoteCandidates,
  describeAndTrickle,
  preferH264,
  randomId,
} from './rtc.ts';

interface Peer {
  viewerId: string;
  connId: string;
  pc: RTCPeerConnection;
  sender: RTCRtpSender;
  candidates: RemoteCandidates;
  createdAt: number;
  timer: number;
}

/** A request without a connection ID that arrives this soon is about the offer already on its way. */
const FRESH_MS = 3000;

/** The camera's side: one RTCPeerConnection per viewer, rebuilt when it fails. */
export class SenderPool {
  #send: (message: ClientMessage) => void;
  #onChange: () => void;
  #peers = new Map<string, Peer>();
  /** Viewers the server currently knows, with their number of failed attempts. */
  #roster = new Map<string, number>();
  #retryTimers = new Map<string, number>();
  #track: MediaStreamTrack | null = null;
  #maxBitrate = 0;

  constructor(send: (message: ClientMessage) => void, onChange: () => void) {
    this.#send = send;
    this.#onChange = onChange;
  }

  get liveCount(): number {
    return [...this.#peers.values()].filter((p) => p.pc.connectionState === 'connected').length;
  }

  /** Swaps the video on every connection without renegotiating. Null sends nothing. */
  setTrack(track: MediaStreamTrack | null): void {
    this.#track = track;
    for (const peer of this.#peers.values()) {
      peer.sender.replaceTrack(track).catch(() => {
        if (this.#peers.get(peer.viewerId) === peer) this.#failed(peer);
      });
    }
  }

  setMaxBitrate(bps: number): void {
    this.#maxBitrate = bps;
    for (const peer of this.#peers.values()) this.#applyBitrate(peer);
  }

  viewerJoined(viewerId: string, needsOffer: boolean): void {
    this.#roster.set(viewerId, 0);
    // Video survives a server restart, so leave a working connection alone.
    const state = this.#peers.get(viewerId)?.pc.connectionState;
    if (needsOffer || state !== 'connected') void this.#build(viewerId);
  }

  viewerLeft(viewerId: string): void {
    this.#roster.delete(viewerId);
    this.#remove(viewerId);
  }

  offerRequested(viewerId: string, connId: string | null): void {
    if (!this.#roster.has(viewerId)) return;
    const peer = this.#peers.get(viewerId);
    if (peer && connId !== peer.connId && (connId || Date.now() - peer.createdAt < FRESH_MS)) return;
    void this.#build(viewerId);
  }

  /** Signaling is down. Keep the video running, but nothing can be rebuilt until viewers rejoin. */
  signalingLost(): void {
    this.#roster.clear();
    for (const id of [...this.#retryTimers.keys()]) this.#cancelRetry(id);
  }

  async answer(viewerId: string, connId: string, sdp: string): Promise<void> {
    const peer = this.#find(viewerId, connId);
    if (!peer || peer.pc.signalingState !== 'have-local-offer') return;
    try {
      await peer.pc.setRemoteDescription({ type: 'answer', sdp });
      peer.candidates.remoteDescriptionSet();
      this.#applyBitrate(peer);
    } catch (err) {
      console.warn('answer failed', err);
      if (this.#peers.get(viewerId) === peer) this.#failed(peer);
    }
  }

  candidate(viewerId: string, connId: string, candidate: IceCandidateData): void {
    this.#find(viewerId, connId)?.candidates.add(candidate);
  }

  closeAll(): void {
    this.signalingLost();
    for (const id of [...this.#peers.keys()]) this.#remove(id);
  }

  #find(viewerId: string, connId: string): Peer | undefined {
    const peer = this.#peers.get(viewerId);
    return peer?.connId === connId ? peer : undefined;
  }

  #cancelRetry(viewerId: string): void {
    clearTimeout(this.#retryTimers.get(viewerId));
    this.#retryTimers.delete(viewerId);
  }

  #remove(viewerId: string): void {
    this.#cancelRetry(viewerId);
    const peer = this.#peers.get(viewerId);
    if (!peer) return;
    clearTimeout(peer.timer);
    this.#peers.delete(viewerId);
    peer.pc.onicecandidate = null;
    peer.pc.onconnectionstatechange = null;
    peer.pc.close();
    this.#onChange();
  }

  #failed(peer: Peer): void {
    const { viewerId } = peer;
    this.#remove(viewerId);
    const attempt = this.#roster.get(viewerId);
    if (attempt === undefined) return;
    this.#roster.set(viewerId, attempt + 1);
    this.#retryTimers.set(
      viewerId,
      window.setTimeout(() => void this.#build(viewerId), backoffDelay(attempt)),
    );
  }

  async #build(viewerId: string): Promise<void> {
    this.#remove(viewerId);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const transceiver = pc.addTransceiver(this.#track ?? 'video', { direction: 'sendonly' });
    this.#preferCodec(transceiver);
    const connId = randomId();
    const peer: Peer = {
      viewerId,
      connId,
      pc,
      sender: transceiver.sender,
      candidates: new RemoteCandidates(pc),
      createdAt: Date.now(),
      timer: window.setTimeout(() => this.#failed(peer), CONNECT_TIMEOUT_MS),
    };
    this.#peers.set(viewerId, peer);

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        clearTimeout(peer.timer);
        if (this.#roster.has(viewerId)) this.#roster.set(viewerId, 0);
        this.#applyBitrate(peer);
      } else if (state === 'disconnected') {
        clearTimeout(peer.timer);
        peer.timer = window.setTimeout(() => this.#failed(peer), DISCONNECT_GRACE_MS);
      } else if (state === 'failed') {
        this.#failed(peer);
      }
      this.#onChange();
    };

    try {
      await describeAndTrickle(
        pc,
        () => pc.createOffer(),
        (sdp) => this.#send({ type: 'offer', viewerId, connId, sdp }),
        (candidate) => this.#send({ type: 'camera-candidate', viewerId, connId, candidate }),
      );
    } catch (err) {
      if (this.#peers.get(viewerId) !== peer) return; // closed while negotiating
      console.warn('offer failed', err);
      this.#failed(peer);
    }
  }

  #preferCodec(transceiver: RTCRtpTransceiver): void {
    const codecs = globalThis.RTCRtpReceiver?.getCapabilities?.('video')?.codecs;
    if (!codecs || typeof transceiver.setCodecPreferences !== 'function') return;
    try {
      transceiver.setCodecPreferences(preferH264(codecs));
    } catch (err) {
      console.debug('codec preference ignored', err);
    }
  }

  #applyBitrate({ sender }: Peer): void {
    if (!this.#maxBitrate || typeof sender.getParameters !== 'function') return;
    const params = sender.getParameters();
    // Some browsers list no encodings until negotiation is done. This runs again after it.
    if (!params.encodings?.length) return;
    for (const encoding of params.encodings) encoding.maxBitrate = this.#maxBitrate;
    sender.setParameters(params).catch((err: unknown) => console.debug('bitrate limit ignored', err));
  }
}
