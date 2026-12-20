import type { ServerMessage } from '../shared/messages.ts';
import { cameraState, type CameraState } from './camera-state.ts';
import {
  QUALITIES,
  describeCameraError,
  describeSettings,
  listLenses,
  openCamera,
  videoConstraints,
  type QualityId,
} from './capture.ts';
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
const qualityButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-quality]')];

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
let deviceId: string | null = null;
let track: MediaStreamTrack | null = null;

const pool = new SenderPool((m) => socket.send(m), render);
const socket = new SignalSocket({
  hello: () => ({ type: 'hello', role: 'camera', token: pairingToken(), cameraId, takeover }),
  onConnected: (connected) => {
    if (connected) takeover = false;
    else pool.signalingLost();
    render();
  },
  onMessage,
});

function pairingToken(): string {
  return location.hash.slice(1);
}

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

async function open(lens: string | null): Promise<void> {
  const next = await openCamera(quality, lens);
  if (!running) return next.stop();
  useTrack(next);
  deviceId = next.getSettings().deviceId ?? lens;
  await refreshLenses();
}

const cameraWorks = () => track !== null && track.readyState === 'live' && !track.muted;

async function recoverCamera(): Promise<void> {
  await withCamera(async () => {
    // iOS refuses the camera to hidden pages. Becoming visible tries again.
    if (!running || needsResume || document.hidden || cameraWorks()) return;
    try {
      await open(deviceId);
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
  const lenses = await listLenses().catch(() => []);
  lensSelect.replaceChildren(
    ...lenses.map((l) => new Option(l.label, l.deviceId, false, l.deviceId === deviceId)),
  );
  lensSelect.disabled = lenses.length < 2;
}

// --- controls ---------------------------------------------------------------

function startProblem(): string | null {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return 'Safari only shares the camera over trusted HTTPS. Open the https:// link from the QR code, and check that the certificate is trusted on this iPhone.';
  }
  if (!('RTCPeerConnection' in window)) return 'This browser cannot send live video. Open this page in Safari.';
  if (!pairingToken()) return 'This link has no pairing code. Scan the QR code shown by PhoneCam on the PC.';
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
    await withCamera(() => open(deviceId));
  } catch (err) {
    error = describeCameraError(err);
    deviceId = null;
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
    await withCamera(() => open(deviceId));
    needsResume = false;
    void wakeLock.enable();
    socket.probe();
  } catch (err) {
    notice.textContent = describeCameraError(err);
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
      notice.textContent = describeCameraError(err);
      await undo().catch(() => {
        needsResume = running && !cameraWorks();
      });
    }
  });
  setControlsDisabled(false);
  render();
}

function setControlsDisabled(disabled: boolean): void {
  for (const b of qualityButtons) b.disabled = disabled;
  lensSelect.disabled = disabled || lensSelect.options.length < 2;
}

function changeLens(): void {
  const previous = deviceId;
  const next = lensSelect.value;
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
    await track.applyConstraints(videoConstraints(next, deviceId));
  } catch {
    await open(deviceId);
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
  idle: { status: 'Ready', message: 'Send the back camera to OBS on your PC.', action: 'Start' },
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
  for (const b of qualityButtons) b.setAttribute('aria-pressed', String(b.dataset.quality === quality));
  renderDelivered();
}

function renderDelivered(): void {
  delivered.textContent = track ? describeSettings(track.getSettings()) : '';
}

action.addEventListener('click', () => void (needsResume ? resume() : start()));
lensSelect.addEventListener('change', changeLens);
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
  if (running && !document.hidden) renderDelivered();
}, 2000);

render();
