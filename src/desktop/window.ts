import { WINGET_COMMAND, type DesktopApi, type DesktopState } from '../shared/desktop.ts';
import { orientationOf } from '../shared/messages.ts';

const api = (window as unknown as { phoneCam: DesktopApi }).phoneCam;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const power = $<HTMLButtonElement>('power');
const address = $<HTMLSelectElement>('address');
const certificate = $<HTMLButtonElement>('certificate');
const obsEnabled = $<HTMLInputElement>('obs-enabled');
const obsPassword = $<HTMLInputElement>('obs-password');
let state: DesktopState;

function headline(s: DesktopState): [tone: string, title: string, detail: string] {
  if (s.error) return ['bad', 'Something went wrong', s.error];
  if (s.busy) return ['wait', 'Working…', 'This takes a few seconds.'];
  if (!s.running) return ['off', 'Stopped', 'Start PhoneCam to connect your phone.'];
  if (s.setup.problem) return ['bad', 'Setup needed', s.setup.problem];
  if (!s.cameraConnected) return ['wait', 'Waiting for your phone', 'Scan the code, then tap Start on the phone.'];
  if (s.viewers === 0) return ['wait', 'Phone connected, waiting for OBS', 'Add the OBS source below if you have not yet.'];
  return ['good', 'Phone and OBS connected', ''];
}

function videoText({ cameraStatus: c }: DesktopState): string {
  if (!c) return '';
  const side = c.facing === 'front' ? 'Front camera' : 'Back camera';
  return `${side}, ${orientationOf(c)}, ${c.width}×${c.height}${c.mirror ? ', mirrored' : ''}`;
}

const OBS_TEXT: Record<DesktopState['obs']['state'], string> = {
  off: '',
  connecting: 'Looking for OBS. Check that it is open and its WebSocket server is enabled.',
  connected: 'Connected to OBS.',
  'no-source': 'Connected, but OBS has no browser source with the URL above.',
  'bad-password': 'OBS did not accept the password.',
};

function render(next: DesktopState): void {
  state = next;
  const [tone, title, detail] = headline(next);
  document.body.dataset.tone = tone;
  $('title').textContent = title;
  $('detail').textContent = [videoText(next), detail].filter(Boolean).join('. ');
  power.textContent = next.running ? 'Stop' : 'Start';
  power.disabled = next.busy;

  const usable = next.running && !!next.qr && !next.setup.problem;
  $('phone').hidden = !usable;
  if (next.qr) $<HTMLImageElement>('qr').src = next.qr;
  const options = next.addresses.map((a) => new Option(`${a.address} (${a.name})`, a.address, false, a.address === next.ip));
  address.replaceChildren(...options);
  address.disabled = next.busy;
  $('address-row').hidden = next.addresses.length < 2;

  const { mkcertInstalled, rootCaReady, problem } = next.setup;
  $('setup').hidden = !problem;
  $('mkcert-step').dataset.done = String(mkcertInstalled);
  certificate.disabled = next.busy || !mkcertInstalled;
  $('trust').hidden = !rootCaReady;

  $('obs-url').textContent = next.obsUrl;
  obsEnabled.checked = next.obs.enabled;
  $('obs-form').hidden = !next.obs.enabled;
  obsPassword.placeholder = next.obs.hasPassword ? 'Saved' : '';
  $('obs-state').textContent = next.obs.enabled && next.running ? OBS_TEXT[next.obs.state] : '';
}

power.addEventListener('click', () => void (state.running ? api.stop() : api.start()));
certificate.addEventListener('click', () => void api.createCertificate());
$('show-ca').addEventListener('click', () => void api.showRootCa());
address.addEventListener('change', () => void api.setHostIp(address.value));
obsEnabled.addEventListener('change', () => void api.setObs(obsEnabled.checked, null));
$('obs-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void api.setObs(true, obsPassword.value);
  obsPassword.value = '';
});
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.addEventListener('click', () => {
    void api.copy(button.dataset.copy as 'camera' | 'obs' | 'winget');
    const label = button.textContent;
    button.textContent = 'Copied';
    button.disabled = true;
    setTimeout(() => {
      button.textContent = label;
      button.disabled = false;
    }, 1200);
  });
}

$('winget').textContent = WINGET_COMMAND;
api.onState(render);
void api.getState().then(render);
