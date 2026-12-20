/** Creates the HTTPS certificate with mkcert, for localhost, 127.0.0.1 and the LAN address. */
import os from 'node:os';
import { loadConfig } from '../src/server/config.ts';
import { createCertificate, findMkcert } from '../src/server/mkcert.ts';
import { listLanAddresses } from '../src/server/network.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const config = loadConfig(process.env);
const lan = listLanAddresses(os.networkInterfaces());
const ip = config.hostIp ?? lan[0]?.address ?? fail('No LAN address found. Connect to your network, or set HOST_IP.');
if (lan.length > 1) console.log(`Network addresses: ${lan.map((l) => `${l.address} (${l.name})`).join(', ')}`);

const mkcert =
  (await findMkcert()) ??
  fail('mkcert is not installed. Run:\n\n  winget install FiloSottile.mkcert\n  mkcert -install\n');
if (!mkcert.hasRootCa) fail('mkcert has no local certificate authority yet. Run:\n\n  mkcert -install\n');

await createCertificate(mkcert, config, ip).catch((err: Error) =>
  fail(`mkcert could not create the certificate.\n${err.message}`),
);

console.log(`Certificate created for localhost, 127.0.0.1 and ${ip}.

First time only: send this one file to the iPhone and trust it (see the README):
  ${mkcert.rootCa}
Never share rootCA-key.pem, which sits next to it.`);
