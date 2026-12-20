import { orientationOf, type ServerMessage } from '../shared/messages.ts';
import {
  CONNECT_TIMEOUT_MS,
  DISCONNECT_GRACE_MS,
  RTC_CONFIG,
  RemoteCandidates,
  describeAndTrickle,
  randomId,
} from './rtc.ts';
import { SignalSocket } from './socket.ts';
import { formatStats, readStats, type StatsSnapshot } from './stats.ts';

const TICK_MS = 500;
/** Hide the video after this long without a new frame, rather than show a frozen one. */
const STALL_MS = 1500;
const REQUEST_EVERY_MS = 5000;

const video = document.getElementById('video') as HTMLVideoElement;
const debug = document.getElementById('debug') as HTMLElement;
const params = new URLSearchParams(location.search);
const fit = params.get('fit');
debug.hidden = params.get('debug') !== '1';

/** Fills the source, but shows the whole picture when the phone is held the other way round. */
function applyFit(): void {
  const turned =
    video.videoWidth > 0 &&
    orientationOf({ width: video.videoWidth, height: video.videoHeight }) !==
      orientationOf({ width: innerWidth, height: innerHeight });
  video.classList.toggle('contain', fit === 'contain' || (fit !== 'cover' && turned));
}

interface Peer {
  connId: string;
  pc: RTCPeerConnection;
  candidates: RemoteCandidates;
  /** When the connection stopped being healthy, or started trying. Null while connected. */
  unhealthySince: number | null;
  frames: number;
  lastFrameAt: number;
  overlay: StatsSnapshot | null;
}

const viewerId = randomId();
let peer: Peer | null = null;
let lastRequestAt = Date.now();
let refusal = '';
let loadedBuild: string | undefined;

const socket = new SignalSocket({
  hello: () => ({ type: 'hello', role: 'viewer', viewerId, needsOffer: !peer }),
  onConnected: (connected, build) => {
    if (connected) {
      // PhoneCam was updated while OBS stayed open. Load the new page.
      if (loadedBuild && build && build !== loadedBuild) return location.reload();
      loadedBuild = build;
      refusal = '';
      lastRequestAt = Date.now();
    }
  },
  onMessage,
});

function onMessage(m: ServerMessage): void {
  switch (m.type) {
    case 'offer':
      return void accept(m.connId, m.sdp);
    case 'camera-candidate':
      if (peer?.connId === m.connId) peer.candidates.add(m.candidate);
      return;
    case 'camera-status':
      video.classList.toggle('mirror', m.status.mirror);
      return;
    case 'rejected':
      refusal = m.reason === 'viewers-full' ? 'two viewers are already connected' : m.reason;
  }
}

async function accept(connId: string, sdp: string): Promise<void> {
  closePeer();
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const mine: Peer = {
    connId,
    pc,
    candidates: new RemoteCandidates(pc),
    unhealthySince: Date.now(),
    frames: 0,
    lastFrameAt: 0,
    overlay: null,
  };
  peer = mine;

  pc.ontrack = ({ track, receiver }) => {
    const r = receiver as { jitterBufferTarget?: number | null; playoutDelayHint?: number | null };
    if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0;
    else if ('playoutDelayHint' in r) r.playoutDelayHint = 0;
    video.srcObject = new MediaStream([track]);
    play();
  };
  pc.onconnectionstatechange = () => {
    const state = pc.connectionState;
    if (state === 'connected') mine.unhealthySince = null;
    else if (state === 'failed') requestOffer();
    else mine.unhealthySince ??= Date.now();
  };

  try {
    await pc.setRemoteDescription({ type: 'offer', sdp });
    mine.candidates.remoteDescriptionSet();
    await describeAndTrickle(
      pc,
      () => pc.createAnswer(),
      (answer) => socket.send({ type: 'answer', connId, sdp: answer }),
      (candidate) => socket.send({ type: 'viewer-candidate', connId, candidate }),
    );
  } catch (err) {
    if (peer !== mine) return; // replaced while negotiating
    console.warn('could not accept the offer', err);
    requestOffer();
  }
}

function closePeer(): void {
  if (!peer) return;
  const { pc } = peer;
  peer = null;
  pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = null;
  pc.close();
  video.srcObject = null;
  show(false);
}

/** Drops the broken connection and asks the camera for a new one. */
function requestOffer(): void {
  const connId = peer?.connId ?? null;
  closePeer();
  lastRequestAt = Date.now();
  socket.send({ type: 'request-offer', connId });
}

function play(): void {
  video.play().catch(() => {});
}

function show(visible: boolean): void {
  document.body.classList.toggle('live', visible);
}

async function tick(): Promise<void> {
  const now = Date.now();
  if (!peer) {
    debug.textContent = refusal
      ? `refused: ${refusal}`
      : socket.connected
        ? 'waiting for the camera'
        : 'waiting for the server';
    if (now - lastRequestAt > REQUEST_EVERY_MS) requestOffer();
    return;
  }
  const current = peer;
  if (current.unhealthySince !== null) {
    const limit = current.pc.connectionState === 'disconnected' ? DISCONNECT_GRACE_MS : CONNECT_TIMEOUT_MS;
    if (now - current.unhealthySince > limit) return requestOffer();
  }

  const stats = readStats(await current.pc.getStats());
  if (peer !== current) return;
  if (stats && stats.framesDecoded !== current.frames) {
    current.frames = stats.framesDecoded;
    current.lastFrameAt = now;
    if (video.paused) play();
  }
  const visible = now - current.lastFrameAt < STALL_MS;
  show(visible);
  if (debug.hidden) return;
  if (!stats || !visible) {
    debug.textContent = `no video (${current.pc.connectionState})`;
  } else if (!current.overlay || stats.timestamp - current.overlay.timestamp >= 900) {
    debug.textContent = formatStats(stats, current.overlay);
    current.overlay = stats;
  }
}

async function loop(): Promise<void> {
  await tick().catch((err: unknown) => console.warn(err));
  setTimeout(loop, TICK_MS);
}

for (const event of ['loadedmetadata', 'resize']) video.addEventListener(event, applyFit);
window.addEventListener('resize', applyFit);
applyFit();
socket.start();
void loop();
