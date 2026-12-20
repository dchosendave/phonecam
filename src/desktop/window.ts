import { WINGET_COMMAND, type DesktopApi, type DesktopState } from '../shared/desktop.ts';
import { orientationOf } from '../shared/messages.ts';
import { homeView, type HomeView } from './view.ts';

const api = (window as unknown as { phoneCam: DesktopApi }).phoneCam;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const address = $<HTMLSelectElement>('address');
const certificate = $<HTMLButtonElement>('certificate');
const obsEnabled = $<HTMLInputElement>('obs-enabled');
const obsPassword = $<HTMLInputElement>('obs-password');
const power = $<HTMLButtonElement>('power');
const settingsButton = $('toggle-settings');

let state: DesktopState;
let showSettings = false;
/** The QR code goes away once the phone is connected, unless the user asks for it. */
let showQr = false;

const TITLE: Record<HomeView, string> = {
  error: 'PhoneCam stopped',
  busy: 'Starting',
  stopped: 'PhoneCam is off',
  setup: 'Set up the secure connection',
  pair: 'Scan with your iPhone',
  'no-obs': 'Phone connected',
  live: 'Live in OBS',
};

function detail(s: DesktopState, view: HomeView): string {
  switch (view) {
    case 'error':
      return s.error ?? '';
    case 'stopped':
      return 'Start it to connect your phone.';
    case 'setup':
      return `${s.setup.problem} Safari shares the camera only over a connection the iPhone trusts.`;
    case 'pair':
      return 'Open the link in Safari, then tap Start. Keep the code private.';
    case 'no-obs':
      return 'Waiting for OBS. Open it, or add the source below.';
    case 'live':
      return videoText(s);
    case 'busy':
      return '';
  }
}

function videoText({ cameraStatus: c }: DesktopState): string {
  if (!c) return '';
  return `${c.facing === 'front' ? 'Front' : 'Back'} camera, ${orientationOf(c)}${c.mirror ? ', mirrored' : ''}`;
}

const OBS_TEXT: Record<DesktopState['obs']['state'], string> = {
  off: 'Switches between 1920×1080 and 1080×1920.',
  connecting: 'Looking for OBS. Check that it is open and its WebSocket server is on.',
  connected: 'Connected to OBS.',
  'no-source': 'Connected, but no browser source in OBS uses the PhoneCam URL.',
  'bad-password': 'OBS did not accept the password.',
};

function render(): void {
  const s = state;
  const view = homeView(s);
  const paired = view === 'no-obs' || view === 'live';
  if (!paired) showQr = false;
  const qrVisible = view === 'pair' || (paired && showQr);

  document.body.dataset.view = view;
  $('home').hidden = showSettings;
  $('settings').hidden = !showSettings;
  settingsButton.textContent = showSettings ? 'Back' : 'Settings';

  const on = { phone: s.cameraConnected, pc: s.running, obs: s.viewers > 0 };
  for (const [name, value] of Object.entries(on)) $(`node-${name}`).classList.toggle('on', value);
  $('wire-phone').classList.toggle('on', on.phone);
  $('wire-obs').classList.toggle('on', on.obs);
  const word = (value: boolean) => (value ? 'connected' : 'not connected');
  $('links').setAttribute('aria-label', `Phone ${word(on.phone)}, OBS ${word(on.obs)}`);

  $('title').textContent = TITLE[view];
  $('detail').textContent = detail(s, view);
  $('start').hidden = view !== 'stopped' && view !== 'error';
  $('copy-link').hidden = !qrVisible;
  $('toggle-qr').hidden = !paired;
  $('toggle-qr').textContent = showQr ? 'Hide QR code' : 'Show QR code';

  $('qr').hidden = !qrVisible;
  if (s.qr) $<HTMLImageElement>('qr').src = s.qr;
  $('frame').hidden = !paired || showQr;
  $('frame').classList.toggle('portrait', !!s.cameraStatus && orientationOf(s.cameraStatus) === 'portrait');
  $('frame-size').textContent = s.cameraStatus ? `${s.cameraStatus.width}×${s.cameraStatus.height}` : '';

  $('setup').hidden = view !== 'setup';
  $('mkcert-step').dataset.done = String(s.setup.mkcertInstalled);
  certificate.disabled = !s.setup.mkcertInstalled;
  $('trust').hidden = !qrVisible || !s.setup.rootCaReady;
  $('obs-source').hidden = view === 'setup' || view === 'busy';
  $('obs-url').textContent = s.obsUrl;

  $('server-state').textContent = s.running ? 'Running. Closing the window keeps it in the tray.' : 'Stopped.';
  power.textContent = s.running ? 'Stop' : 'Start';
  power.disabled = s.busy;
  address.replaceChildren(
    ...s.addresses.map((a) => new Option(`${a.address} (${a.name})`, a.address, false, a.address === s.ip)),
  );
  address.disabled = s.busy;
  $('address-row').hidden = s.addresses.length < 2;
  obsEnabled.checked = s.obs.enabled;
  $('obs-form').hidden = !s.obs.enabled;
  obsPassword.placeholder = s.obs.hasPassword ? 'Saved' : '';
  $('obs-state').textContent = OBS_TEXT[s.obs.state];
  $<HTMLButtonElement>('settings-ca').disabled = !s.setup.rootCaReady;
}

settingsButton.addEventListener('click', () => {
  showSettings = !showSettings;
  render();
});
$('toggle-qr').addEventListener('click', () => {
  showQr = !showQr;
  render();
});
$('start').addEventListener('click', () => void api.start());
power.addEventListener('click', () => void (state.running ? api.stop() : api.start()));
certificate.addEventListener('click', () => void api.createCertificate());
address.addEventListener('change', () => void api.setHostIp(address.value));
obsEnabled.addEventListener('change', () => void api.setObs(obsEnabled.checked, null));
$('obs-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void api.setObs(true, obsPassword.value);
  obsPassword.value = '';
});
for (const button of document.querySelectorAll('[data-show-ca]')) {
  button.addEventListener('click', () => void api.showRootCa());
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  const label = button.textContent;
  let timer = 0;
  button.addEventListener('click', () => {
    void api.copy(button.dataset.copy as 'camera' | 'obs' | 'winget');
    button.textContent = 'Copied';
    clearTimeout(timer);
    timer = window.setTimeout(() => (button.textContent = label), 1200);
  });
}

$('winget').textContent = WINGET_COMMAND;
const update = (next: DesktopState) => {
  state = next;
  render();
};
void api.getState().then((first) => {
  update(first);
  api.onState(update);
});
