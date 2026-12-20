import type { IceCandidateData } from '../shared/messages.ts';

/** LAN only: no STUN or TURN servers. */
export const RTC_CONFIG: RTCConfiguration = { iceServers: [], bundlePolicy: 'max-bundle' };
/** How long a "disconnected" link may take to heal before it is rebuilt. */
export const DISCONNECT_GRACE_MS = 3000;
export const CONNECT_TIMEOUT_MS = 10_000;

export function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Creates and applies the local offer or answer, sends it, then trickles candidates.
 * Candidates found before the description is sent are already part of its SDP.
 */
export async function describeAndTrickle(
  pc: RTCPeerConnection,
  create: () => Promise<RTCSessionDescriptionInit>,
  sendSdp: (sdp: string) => void,
  sendCandidate: (candidate: IceCandidateData) => void,
): Promise<void> {
  let sent = false;
  pc.onicecandidate = ({ candidate }) => {
    if (!sent || !candidate?.candidate) return;
    sendCandidate({
      candidate: candidate.candidate,
      sdpMid: candidate.sdpMid,
      sdpMLineIndex: candidate.sdpMLineIndex,
      usernameFragment: candidate.usernameFragment ?? null,
    });
  };
  await pc.setLocalDescription(await create());
  if (pc.signalingState === 'closed' || !pc.localDescription) return;
  sendSdp(pc.localDescription.sdp);
  sent = true;
}

/** Holds remote ICE candidates until the remote description is set. */
export class RemoteCandidates {
  #pc: Pick<RTCPeerConnection, 'addIceCandidate'>;
  #queue: IceCandidateData[] | null = [];

  constructor(pc: Pick<RTCPeerConnection, 'addIceCandidate'>) {
    this.#pc = pc;
  }

  add(candidate: IceCandidateData): void {
    if (this.#queue) this.#queue.push(candidate);
    else this.#apply(candidate);
  }

  remoteDescriptionSet(): void {
    const queued = this.#queue ?? [];
    this.#queue = null;
    for (const candidate of queued) this.#apply(candidate);
  }

  #apply(candidate: IceCandidateData): void {
    // One unusable candidate is normal, for example an unresolvable .local name. Others can still connect.
    this.#pc.addIceCandidate(candidate).catch((err: unknown) => console.debug('candidate ignored', err));
  }
}

/** Puts H.264 first and keeps every other codec as a fallback. */
export function preferH264<T extends { mimeType: string }>(codecs: readonly T[]): T[] {
  const isH264 = (c: T) => c.mimeType.toLowerCase() === 'video/h264';
  return [...codecs.filter(isH264), ...codecs.filter((c) => !isH264(c))];
}
