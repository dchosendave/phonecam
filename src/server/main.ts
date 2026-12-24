/** Command line entry point. */
import QRCode from 'qrcode';
import { startPhoneCam } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig(process.env);
const app = await startPhoneCam(config).catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});

if (!config.hostIp && app.addresses.length > 1) {
  console.log('Found several network addresses:');
  for (const { name, address } of app.addresses) {
    console.log(`  ${address === app.ip ? '>' : ' '} ${address}  (${name})`);
  }
  console.log(`Using ${app.ip}. To pick another in PowerShell: $env:HOST_IP = "<address>"; npm start\n`);
}
if (!app.ip) console.warn('No LAN address found. Connect this PC to your network, or set HOST_IP.\n');
if (app.problem) console.warn(`${app.problem}\nFix it with:\n\n  npm run certs\n`);
if (!app.cameraUrl && !config.dev) process.exit(1);

if (process.env.OBS_PASSWORD) {
  app.setObs({ url: process.env.OBS_URL || 'ws://127.0.0.1:4455', password: process.env.OBS_PASSWORD });
}

if (app.cameraUrl) {
  console.log("Phone: scan this with the phone's camera and open it in Safari (iPhone) or Chrome (Android)\n");
  console.log(await QRCode.toString(app.cameraUrl, { type: 'terminal', small: true }));
  console.log(`  ${app.cameraUrl}\n`);
}
if (app.devCameraUrl) console.log(`Dev:   ${app.devCameraUrl}`);
console.log(`OBS:   ${app.obsUrl}\n`);
