/** Signaling protocol shared by the server, the camera page and the viewer page. */

export const WS_PATH = '/ws';
export const MAX_MESSAGE_BYTES = 64 * 1024;
export const MAX_VIEWERS = 2;

const MAX_SDP_CHARS = 48 * 1024;
const MAX_CANDIDATE_CHARS = 1024;

export interface IceCandidateData {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment: string | null;
}

export type Facing = 'front' | 'back';

/** What the camera is sending. Width and height already account for how the phone is held. */
export interface CameraStatus {
  width: number;
  height: number;
  facing: Facing;
  mirror: boolean;
}

export type Orientation = 'landscape' | 'portrait';
export const orientationOf = (size: { width: number; height: number }): Orientation =>
  size.height > size.width ? 'portrait' : 'landscape';

/**
 * `connId` names one RTCPeerConnection attempt. Answers and candidates echo it,
 * so anything left over from an earlier attempt can be ignored.
 */
export type ClientMessage =
  | { type: 'hello'; role: 'camera'; token: string; cameraId: string; takeover: boolean }
  | { type: 'hello'; role: 'viewer'; viewerId: string; needsOffer: boolean }
  | { type: 'ping' }
  // camera
  | { type: 'offer'; viewerId: string; connId: string; sdp: string }
  | { type: 'camera-candidate'; viewerId: string; connId: string; candidate: IceCandidateData }
  | { type: 'camera-status'; status: CameraStatus }
  // viewer
  | { type: 'answer'; connId: string; sdp: string }
  | { type: 'viewer-candidate'; connId: string; candidate: IceCandidateData }
  | { type: 'request-offer'; connId: string | null };

export type RejectReason = 'bad-token' | 'viewers-full' | 'not-allowed' | 'bad-message';

export type ServerMessage =
  /** Viewers also get the version of their page, so one left open in OBS can notice an update. */
  | { type: 'welcome'; build?: string }
  | { type: 'pong' }
  | { type: 'rejected'; reason: RejectReason }
  // to camera
  | { type: 'replaced' }
  | { type: 'viewer-joined'; viewerId: string; needsOffer: boolean }
  | { type: 'viewer-left'; viewerId: string }
  | { type: 'request-offer'; viewerId: string; connId: string | null }
  | { type: 'answer'; viewerId: string; connId: string; sdp: string }
  | { type: 'viewer-candidate'; viewerId: string; connId: string; candidate: IceCandidateData }
  // to viewer
  | { type: 'offer'; connId: string; sdp: string }
  | { type: 'camera-candidate'; connId: string; candidate: IceCandidateData }
  | { type: 'camera-status'; status: CameraStatus };

type Raw = Record<string, unknown>;

const isRecord = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v);
const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;
const isSdp = (v: unknown): v is string => isText(v, MAX_SDP_CHARS) && v.startsWith('v=0');

function parseCandidate(v: unknown): IceCandidateData | null {
  if (!isRecord(v)) return null;
  const { candidate, sdpMid = null, sdpMLineIndex = null, usernameFragment = null } = v;
  if (typeof candidate !== 'string' || candidate.length > MAX_CANDIDATE_CHARS) return null;
  if (sdpMid !== null && !isText(sdpMid, 64)) return null;
  if (usernameFragment !== null && !isText(usernameFragment, 256)) return null;
  if (
    sdpMLineIndex !== null &&
    !(Number.isInteger(sdpMLineIndex) && (sdpMLineIndex as number) >= 0 && (sdpMLineIndex as number) < 64)
  ) {
    return null;
  }
  return { candidate, sdpMid, sdpMLineIndex: sdpMLineIndex as number | null, usernameFragment };
}

function parseStatus(v: unknown): CameraStatus | null {
  if (!isRecord(v)) return null;
  const { width, height, facing, mirror } = v;
  const isSize = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) <= 8192;
  if (!isSize(width) || !isSize(height) || typeof mirror !== 'boolean') return null;
  if (facing !== 'front' && facing !== 'back') return null;
  return { width, height, facing, mirror };
}

/** Validates an untrusted message. Returns a copy holding only known fields, or null. */
export function parseClientMessage(text: string): ClientMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(m)) return null;

  switch (m.type) {
    case 'ping':
      return { type: 'ping' };
    case 'hello':
      if (m.role === 'camera') {
        const { token, cameraId, takeover } = m;
        if (typeof token !== 'string' || token.length > 256) return null;
        if (!isId(cameraId) || typeof takeover !== 'boolean') return null;
        return { type: 'hello', role: 'camera', token, cameraId, takeover };
      }
      if (m.role === 'viewer') {
        const { viewerId, needsOffer } = m;
        if (!isId(viewerId) || typeof needsOffer !== 'boolean') return null;
        return { type: 'hello', role: 'viewer', viewerId, needsOffer };
      }
      return null;
    case 'offer': {
      const { viewerId, connId, sdp } = m;
      if (!isId(viewerId) || !isId(connId) || !isSdp(sdp)) return null;
      return { type: 'offer', viewerId, connId, sdp };
    }
    case 'camera-candidate': {
      const { viewerId, connId } = m;
      const candidate = parseCandidate(m.candidate);
      if (!isId(viewerId) || !isId(connId) || !candidate) return null;
      return { type: 'camera-candidate', viewerId, connId, candidate };
    }
    case 'camera-status': {
      const status = parseStatus(m.status);
      return status && { type: 'camera-status', status };
    }
    case 'answer': {
      const { connId, sdp } = m;
      if (!isId(connId) || !isSdp(sdp)) return null;
      return { type: 'answer', connId, sdp };
    }
    case 'viewer-candidate': {
      const { connId } = m;
      const candidate = parseCandidate(m.candidate);
      if (!isId(connId) || !candidate) return null;
      return { type: 'viewer-candidate', connId, candidate };
    }
    case 'request-offer': {
      const { connId } = m;
      if (connId !== null && !isId(connId)) return null;
      return { type: 'request-offer', connId };
    }
    default:
      return null;
  }
}
