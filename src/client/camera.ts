import type { CameraStatus, ServerMessage } from '../shared/messages.ts';
import { cameraState, type CameraState } from './camera-state.ts';
import {
  QUALITIES,
  describeCameraError,
  describeVideo,
  isAndroid,
  listLenses,
  openCamera,
  videoConstraints,
  type CameraChoice,
  type QualityId,
} from './capture.ts';
import { forgetToken, pairingToken, rememberToken, tokenFromLink } from './pairing.ts';
import { randomId } from './rtc.ts';
import { SenderPool } from './senders.ts';
import { SignalSocket } from './socket.ts';
import { ScreenWakeLock } from './wake-lock.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const preview = $<HTMLVideoElement>('preview');
const statusText = $('status');
const message = $('message');
const action = $<HTMLButtonElement>('action');
const controls = $('controls');
const delivered = $('delivered');
const notice = $('notice');
const lensSelect = $<HTMLSelectElement>('lens');
const flipButton = $<HTMLButtonElement>('flip');
const mirrorButton = $<HTMLButtonElement>('mirror');
const qualityButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-quality]')];

const tip = $('tip');
const pairForm = $<HTMLFormElement>('pair');
const pairLink = $<HTMLInputElement>('pair-link');

/** Only Safari has `standalone`: true when opened from the Home Screen, false in a tab. */
const standalone = (navigator as { standalone?: boolean }).standalone;
const installed = standalone === true;
const browser = isAndroid ? 'Chrome' : 'Safari';
if (isAndroid) tip.textContent = 'For quicker access, open the browser menu and choose Add to Home screen.';

const MUTE_GRACE_MS = 1500;

const cameraId = randomId();
const wakeLock = new ScreenWakeLock();

let running = false;
let replaced = false;
let error: string | null = null;
let needsResume = false;
/** True only until the server accepts a user's tap. Automatic reconnects never push out another phone. */
let takeover = false;
let quality: QualityId = '1080p30';
let choice: CameraChoice = { facing: 'back', deviceId: null };
let mirror = false;
let sentStatus = '';
let track: MediaStreamTrack | null = null;

const pool = new SenderPool((m) => socket.send(m), render);
const socket = new SignalSocket({
  hello: () => ({ type: 'hello', role: 'camera', token: pairingToken(), cameraId, takeover }),
  onConnected: (connected) => {
    sentStatus = '';
    if (connected) {
      takeover = false;
      rememberToken();
    } else pool.signalingLost();
    render();
  },
  onMessage,
});

function onMessage(m: ServerMessage): void {
  switch (m.type) {
    case 'viewer-joined':
      return pool.viewerJoined(m.viewerId, m.needsOffer);
    case 'viewer-left':
      return pool.viewerLeft(m.viewerId);
    case 'request-offer':
      return pool.offerRequested(m.viewerId, m.connId);
    case 'answer':
      return void pool.answer(m.viewerId, m.connId, m.sdp);
    case 'viewer-candidate':
      return pool.candidate(m.viewerId, m.connId, m.candidate);
    case 'replaced':
      replaced = true;
      return shutDown();
    case 'rejected':
      if (m.reason === 'bad-token') forgetToken();
      error =
        m.reason === 'bad-token'
          ? 'This link is not paired with the PC. Scan the QR code shown by PhoneCam on the PC.'
          : 'The PC refused the connection. Reload this page, then try again.';
      return shutDown();
  }
}

function shutDown(): void {
  running = false;
  needsResume = false;
  socket.stop();
  pool.closeAll();
  clearTimeout(recoveryTimer);
  useTrack(null);
  wakeLock.disable();
  render();
}

// --- camera -----------------------------------------------------------------

function useTrack(next: MediaStreamTrack | null): void {
  const old = track;
  track = next;
  if (old && old !== next) {
    old.onended = old.onmute = old.onunmute = null;
    old.stop();
  }
  preview.srcObject = next ? new MediaStream([next]) : null;
  if (next) {
    next.onended = () => void recoverCamera();
    next.onmute = () => {
      sendTrack();
      scheduleRecovery();
    };
    next.onunmute = () => {
      needsResume = false;
      sendTrack();
      playPreview();
      render();
    };
    playPreview();
  }
  sendTrack();
}

/** An interrupted camera can send black frames. Send nothing instead, so OBS shows nothing. */
function sendTrack(): void {
  pool.setTrack(track && !track.muted ? track : null);
}

function playPreview(): void {
  preview.play().catch(() => {});
}

/** Camera operations run one at a time, because iOS allows only one open camera. */
let cameraQueue: Promise<unknown> = Promise.resolve();
function withCamera<T>(job: () => Promise<T>): Promise<T> {
  const result = cameraQueue.then(job);
  cameraQueue = result.catch(() => {});
  return result;
}

async function open(wanted: CameraChoice): Promise<void> {
  // Many Android phones can't open a second camera while the first is in use.
  if (isAndroid) useTrack(null);
  const next = await openCamera(quality, wanted);
  if (!running) return next.stop();
  useTrack(next);
  choice = { facing: wanted.facing, deviceId: next.getSettings().deviceId ?? wanted.deviceId };
  await refreshLenses();
}

const cameraWorks = () => track !== null && track.readyState === 'live' && !track.muted;

async function recoverCamera(): Promise<void> {
  await withCamera(async () => {
    // iOS refuses the camera to hidden pages. Becoming visible tries again.
    if (!running || needsResume || document.hidden || cameraWorks()) return;
    try {
      await open(choice);
    } catch (err) {
      console.warn('camera recovery failed', err);
      needsResume = running;
    }
  });
  render();
}

let recoveryTimer = 0;
/** Gives an interrupted camera a moment to come back by itself. */
function scheduleRecovery(): void {
  clearTimeout(recoveryTimer);
  recoveryTimer = window.setTimeout(() => void recoverCamera(), MUTE_GRACE_MS);
}

async function refreshLenses(): Promise<void> {
  const lenses = await listLenses(choice.facing).catch(() => []);
  lensSelect.replaceChildren(
    ...lenses.map((l) => new Option(l.label, l.deviceId, false, l.deviceId === choice.deviceId)),
  );
  lensSelect.disabled = lenses.length < 2;
}

// --- controls ---------------------------------------------------------------

function startProblem(): string | null {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return `${browser} only shares the camera over trusted HTTPS. Open the https:// link from the QR code, and check that the certificate is trusted on this phone.`;
  }
  if (!('RTCPeerConnection' in window)) return `This browser cannot send live video. Open this page in ${browser}.`;
  if (!pairingToken()) {
    return installed
      ? 'This app is not paired yet. Open the QR link in Safari, copy its address, then paste it here.'
      : 'This link has no pairing code. Scan the QR code shown by PhoneCam on the PC.';
  }
  return null;
}

async function start(): Promise<void> {
  error = startProblem();
  if (error) return render();

  replaced = false;
  running = true;
  action.disabled = true;
  action.textContent = 'Starting…';
  try {
    await withCamera(() => open(choice));
  } catch (err) {
    error = describeCameraError(err, installed);
    choice = { facing: choice.facing, deviceId: null };
  }
  action.disabled = false;
  if (error) return shutDown();

  takeover = true;
  pool.setMaxBitrate(QUALITIES[quality].maxBitrate);
  void wakeLock.enable();
  socket.start();
  render();
}

async function resume(): Promise<void> {
  action.disabled = true;
  notice.textContent = '';
  try {
    await withCamera(() => open(choice));
    needsResume = false;
    void wakeLock.enable();
    socket.probe();
  } catch (err) {
    notice.textContent = describeCameraError(err, installed);
  }
  action.disabled = false;
  render();
}

/** Applies a lens or quality change, and goes back to the old choice if it fails. */
async function change(apply: () => Promise<void>, undo: () => Promise<void>): Promise<void> {
  notice.textContent = '';
  setControlsDisabled(true);
  await withCamera(async () => {
    if (!running) return;
    try {
      await apply();
    } catch (err) {
      notice.textContent = describeCameraError(err, installed);
      await undo().catch(() => {
        needsResume = running && !cameraWorks();
      });
    }
  });
  setControlsDisabled(false);
  render();
}

function setControlsDisabled(disabled: boolean): void {
  for (const b of [...qualityButtons, flipButton]) b.disabled = disabled;
  lensSelect.disabled = disabled || lensSelect.options.length < 2;
}

function changeCamera(next: CameraChoice): void {
  const previous = choice;
  void change(
    () => open(next),
    async () => {
      if (cameraWorks()) await refreshLenses();
      else await open(previous);
    },
  );
}

async function applyQuality(next: QualityId): Promise<void> {
  quality = next;
  try {
    if (!track) throw new Error('no camera');
    await track.applyConstraints(videoConstraints(next, choice));
  } catch {
    await open(choice);
  }
  pool.setMaxBitrate(QUALITIES[next].maxBitrate);
}

function changeQuality(next: QualityId): void {
  const previous = quality;
  if (next === previous) return;
  void change(
    () => applyQuality(next),
    () => applyQuality(previous),
  );
}

// --- display ----------------------------------------------------------------

const TEXT: Record<CameraState, { status: string; message: string; action: string | null }> = {
  idle: { status: 'Ready', message: 'Send this phone\'s camera to OBS on your PC.', action: 'Start' },
  waiting: { status: 'Waiting for OBS', message: '', action: null },
  live: { status: 'Live', message: '', action: null },
  reconnecting: { status: 'Reconnecting', message: '', action: null },
  resume: { status: 'Paused', message: 'The camera stopped. Tap Resume to go live again.', action: 'Resume' },
  replaced: {
    status: 'Replaced',
    message: 'Another phone or tab is now the camera.',
    action: 'Use this one instead',
  },
  error: { status: 'Error', message: '', action: 'Try again' },
};

function render(): void {
  const state = cameraState({
    running,
    replaced,
    error,
    needsResume,
    signaling: socket.connected,
    liveViewers: pool.liveCount,
  });
  const text = TEXT[state];
  document.body.dataset.state = state;
  statusText.textContent = text.status;
  message.textContent = error ?? text.message;
  action.hidden = text.action === null && !action.disabled;
  if (text.action && !action.disabled) action.textContent = text.action;
  controls.hidden = !running || state === 'resume';
  tip.hidden = state !== 'idle' || (standalone !== false && !isAndroid);
  pairForm.hidden = state !== 'error' || !!pairingToken();
  for (const b of qualityButtons) b.setAttribute('aria-pressed', String(b.dataset.quality === quality));
  flipButton.setAttribute('aria-label', `Flip to ${choice.facing === 'front' ? 'back' : 'front'} camera`);
  mirrorButton.setAttribute('aria-pressed', String(mirror));
  preview.classList.toggle('mirror', mirror);
  renderVideo();
}

/**
 * Shows the delivered video and tells the PC about it. The preview's size follows the
 * phone as it turns, while the track's own settings may not.
 */
function renderVideo(): void {
  const { videoWidth: width, videoHeight: height } = preview;
  delivered.textContent = track ? describeVideo(width, height, track.getSettings().frameRate) : '';
  if (!track || !width || !height || !socket.connected) return;
  const status: CameraStatus = { width, height, facing: choice.facing, mirror };
  const key = JSON.stringify(status);
  if (key === sentStatus) return;
  sentStatus = key;
  socket.send({ type: 'camera-status', status });
}

action.addEventListener('click', () => void (needsResume ? resume() : start()));
pairForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const token = tokenFromLink(pairLink.value);
  if (!token) {
    notice.textContent = 'That is not a PhoneCam link. It ends with # and a long code.';
    return;
  }
  notice.textContent = '';
  location.hash = token;
  void start();
});
lensSelect.addEventListener('change', () => changeCamera({ facing: choice.facing, deviceId: lensSelect.value }));
flipButton.addEventListener('click', () =>
  changeCamera({ facing: choice.facing === 'front' ? 'back' : 'front', deviceId: null }),
);
mirrorButton.addEventListener('click', () => {
  mirror = !mirror;
  render();
});
preview.addEventListener('loadedmetadata', renderVideo);
preview.addEventListener('resize', renderVideo); // fires when the phone turns
for (const b of qualityButtons) b.addEventListener('click', () => changeQuality(b.dataset.quality as QualityId));

document.addEventListener('visibilitychange', () => {
  if (document.hidden || !running) return;
  void wakeLock.enable();
  socket.probe();
  playPreview();
  if (track?.readyState === 'ended') void recoverCamera();
  else scheduleRecovery();
});
window.addEventListener('online', () => socket.probe());
// Safari can settle on different settings a moment after a change.
setInterval(() => {
  if (running && !document.hidden) renderVideo();
}, 2000);

render();
