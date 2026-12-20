/** The Electron main process. It runs the same server as the command line. */
import os from 'node:os';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  clipboard,
  ipcMain,
  nativeImage,
  nativeTheme,
  safeStorage,
  shell,
} from 'electron';
import QRCode from 'qrcode';
import { startPhoneCam, type PhoneCam } from '../server/app.ts';
import { loadCertificate } from '../server/certificate.ts';
import { ROOT, loadConfig } from '../server/config.ts';
import { createCertificate, findMkcert, installRootCa, type Mkcert } from '../server/mkcert.ts';
import { listLanAddresses } from '../server/network.ts';
import { WINGET_COMMAND, type DesktopApi, type DesktopState } from '../shared/desktop.ts';
import { loadSettings, saveSettings } from './settings.ts';

if (process.env.PHONECAM_DATA) app.setPath('userData', path.resolve(process.env.PHONECAM_DATA));
// Run from the project folder, it shares the certificate and token with `npm start`.
const dataDir = app.isPackaged || process.env.PHONECAM_DATA ? app.getPath('userData') : ROOT;
const baseConfig = loadConfig(process.env, ROOT, dataDir);
const settingsFile = path.join(baseConfig.localDir, 'settings.json');
const settings = loadSettings(settingsFile);
const iconFile = path.join(ROOT, 'public/icon.png');

let phoneCam: PhoneCam | null = null;
let mkcert: Mkcert | null = null;
let qr: string | null = null;
let error: string | null = null;
let busy = false;
let quitting = false;
let toldAboutTray = false;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;

const config = () => ({ ...baseConfig, hostIp: baseConfig.hostIp ?? settings.hostIp ?? undefined });

function currentState(): DesktopState {
  const addresses = phoneCam?.addresses ?? listLanAddresses(os.networkInterfaces());
  const c = config();
  const ip = c.hostIp ?? addresses[0]?.address ?? null;
  return {
    running: phoneCam !== null,
    busy,
    error,
    cameraUrl: phoneCam?.cameraUrl ?? null,
    qr,
    obsUrl: `http://127.0.0.1:${c.httpPort}/view`,
    addresses,
    ip,
    cameraConnected: phoneCam?.hub.cameraConnected ?? false,
    cameraStatus: phoneCam?.hub.cameraStatus ?? null,
    viewers: phoneCam?.hub.viewers ?? 0,
    setup: {
      mkcertInstalled: mkcert !== null,
      rootCaReady: mkcert?.hasRootCa ?? false,
      problem: loadCertificate(c.certFile, c.keyFile, ip ?? undefined).problem,
    },
    obs: {
      enabled: settings.obsEnabled,
      hasPassword: settings.obsPassword !== null,
      state: phoneCam?.obs ?? 'off',
    },
  };
}

function publish(): void {
  if (window && !window.isDestroyed()) window.webContents.send('state', currentState());
  tray?.setToolTip(
    phoneCam?.hub.cameraConnected ? 'PhoneCam: phone connected' : phoneCam ? 'PhoneCam: waiting for the phone' : 'PhoneCam: stopped',
  );
}

/** Runs one action at a time and shows its error in the window. */
async function run(job: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  error = null;
  publish();
  try {
    await job();
  } catch (err) {
    error = (err as Error).message;
  }
  busy = false;
  publish();
}

// --- actions ----------------------------------------------------------------

function obsPassword(): string {
  if (!settings.obsPassword) return '';
  try {
    return safeStorage.decryptString(Buffer.from(settings.obsPassword, 'base64'));
  } catch {
    return '';
  }
}

function applyObs(): void {
  phoneCam?.setObs(
    settings.obsEnabled ? { url: process.env.OBS_URL || 'ws://127.0.0.1:4455', password: obsPassword() } : null,
  );
}

async function start(): Promise<void> {
  if (phoneCam) return;
  phoneCam = await startPhoneCam(config(), publish);
  qr = phoneCam.cameraUrl
    ? `data:image/svg+xml;utf8,${encodeURIComponent(await QRCode.toString(phoneCam.cameraUrl, { type: 'svg', margin: 2 }))}`
    : null;
  applyObs();
}

async function stop(): Promise<void> {
  const old = phoneCam;
  phoneCam = null;
  qr = null;
  await old?.stop();
}

async function makeCertificate(): Promise<void> {
  mkcert = await findMkcert();
  if (!mkcert) throw new Error('mkcert is not installed yet.');
  if (!mkcert.hasRootCa) {
    await installRootCa(mkcert);
    mkcert = await findMkcert();
    if (!mkcert?.hasRootCa) throw new Error('The certificate authority was not created. Try again and accept the Windows prompt.');
  }
  const { ip } = currentState();
  if (!ip) throw new Error('This PC has no network address. Connect it to your network, then try again.');
  await createCertificate(mkcert, config(), ip);
  await stop();
  await start();
}

type Handlers = { [K in Exclude<keyof DesktopApi, 'onState'>]: (...args: unknown[]) => unknown };
const handlers: Handlers = {
  getState: () => currentState(),
  start: () => run(start),
  stop: () => run(stop),
  createCertificate: () => run(makeCertificate),
  showRootCa: () => {
    if (mkcert?.hasRootCa) shell.showItemInFolder(mkcert.rootCa);
  },
  copy: (what) => {
    const { cameraUrl, obsUrl } = currentState();
    const text = what === 'obs' ? obsUrl : what === 'camera' ? cameraUrl : what === 'winget' ? WINGET_COMMAND : null;
    if (text) clipboard.writeText(text);
  },
  setHostIp: (ip) =>
    run(async () => {
      if (!currentState().addresses.some((a) => a.address === ip)) return;
      settings.hostIp = ip as string;
      saveSettings(settingsFile, settings);
      if (!phoneCam) return;
      await stop();
      await start();
    }),
  setObs: (enabled, password) => {
    if (typeof enabled !== 'boolean') return;
    settings.obsEnabled = enabled;
    if (typeof password === 'string' && password.length <= 256) {
      settings.obsPassword = password ? safeStorage.encryptString(password).toString('base64') : null;
    }
    saveSettings(settingsFile, settings);
    applyObs();
    publish();
  },
};

// --- window and tray ----------------------------------------------------------

/** Matches the window's own background in desktop.css, so the title bar blends in. */
function chrome() {
  const dark = nativeTheme.shouldUseDarkColors;
  const color = dark ? '#1c1d21' : '#f2f2f5';
  return { color, symbolColor: dark ? '#f2f2f5' : '#1d1d1f', height: 40 };
}

nativeTheme.on('updated', () => {
  if (!window || window.isDestroyed()) return;
  window.setTitleBarOverlay(chrome());
  window.setBackgroundColor(chrome().color);
});

function showWindow(): void {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  window = new BrowserWindow({
    width: 900,
    height: 520,
    minWidth: 520,
    minHeight: 480,
    backgroundColor: chrome().color,
    titleBarStyle: 'hidden',
    titleBarOverlay: chrome(),
    icon: iconFile,
    title: 'PhoneCam',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  window.removeMenu();
  // The window only ever shows its own page.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window?.hide();
    if (toldAboutTray) return;
    toldAboutTray = true;
    tray?.displayBalloon({ title: 'PhoneCam is still running', content: 'Right-click the tray icon to quit.' });
  });
  window.on('closed', () => (window = null));
  // Pick up mkcert as soon as the user comes back from installing it.
  window.on('focus', () => void refreshSetup());
  void window.loadFile(path.join(ROOT, 'public/desktop.html'));
}

async function refreshSetup(): Promise<void> {
  mkcert = await findMkcert();
  publish();
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(iconFile).resize({ width: 16, height: 16 }));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open PhoneCam', click: showWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
  tray.on('click', showWindow);
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => (quitting = true));
  app.on('window-all-closed', () => {}); // keeps running in the tray
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(name, (_event, ...args: unknown[]) => handler(...args));
  }
  void app.whenReady().then(async () => {
    createTray();
    showWindow();
    await refreshSetup();
    await run(start);
  });
} else {
  app.quit();
}
