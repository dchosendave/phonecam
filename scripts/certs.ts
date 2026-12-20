/** Creates the HTTPS certificate with mkcert, for localhost, 127.0.0.1 and the LAN address. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { certDir, readHostIp } from '../src/server/config.ts';
import { listLanAddresses } from '../src/server/network.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** winget adds mkcert to PATH only for new terminals, so also look where winget puts it. */
function findMkcert(): string {
  const candidates = ['mkcert'];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Microsoft/WinGet/Links/mkcert.exe'));
  }
  const found = candidates.find((c) => spawnSync(c, ['-version']).status === 0);
  return found ?? fail('mkcert is not installed. Run:\n\n  winget install FiloSottile.mkcert\n  mkcert -install\n');
}

const lan = listLanAddresses(os.networkInterfaces());
const ip = readHostIp(process.env) ?? lan[0]?.address ?? fail('No LAN address found. Connect to your network, or set HOST_IP.');
if (lan.length > 1) console.log(`Network addresses: ${lan.map((l) => `${l.address} (${l.name})`).join(', ')}`);

const mkcert = findMkcert();
const caRoot = spawnSync(mkcert, ['-CAROOT'], { encoding: 'utf8' }).stdout.trim();
const rootCa = path.join(caRoot, 'rootCA.pem');
if (!existsSync(rootCa)) fail('mkcert has no local certificate authority yet. Run:\n\n  mkcert -install\n');

const dir = certDir(process.env);
mkdirSync(dir, { recursive: true });
const result = spawnSync(
  mkcert,
  ['-cert-file', path.join(dir, 'cert.pem'), '-key-file', path.join(dir, 'key.pem'), 'localhost', '127.0.0.1', ip],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);
if (result.status !== 0) fail('mkcert could not create the certificate.');

console.log(`Certificate created for localhost, 127.0.0.1 and ${ip}.

First time only: send this one file to the iPhone and trust it (see the README):
  ${rootCa}
Never share rootCA-key.pem, which sits next to it.`);
