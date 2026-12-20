import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import qrcode from 'qrcode-terminal';
import { loadCertificate } from './certificate.ts';
import { loadConfig, loadToken } from './config.ts';
import { attachSignaling, createRequestHandler, routesFor } from './http.ts';
import { listLanAddresses } from './network.ts';
import { Hub, type Role } from './signaling.ts';

const config = loadConfig(process.env);
const lan = listLanAddresses(os.networkInterfaces());
const ip = config.hostIp ?? lan[0]?.address;

if (!config.hostIp && lan.length > 1) {
  console.log('Found several network addresses:');
  for (const { name, address } of lan) console.log(`  ${address === ip ? '>' : ' '} ${address}  (${name})`);
  console.log(`Using ${ip}. To pick another in PowerShell: $env:HOST_IP = "<address>"; npm start\n`);
}
if (!ip) console.warn('No LAN address found. Connect this PC to your network, or set HOST_IP.\n');

const { tls, problem } = loadCertificate(config.certFile, config.keyFile, ip);
if (problem) console.warn(`${problem}\nFix it with:\n\n  npm run certs\n`);
if (!tls && !config.dev) process.exit(1);

const token = loadToken(config.localDir);
const hub = new Hub(token);

function listen(server: http.Server, port: number, host: string): Promise<void> {
  return new Promise((resolve) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      console.error(
        err.code === 'EADDRINUSE'
          ? `Port ${port} is already in use. Is PhoneCam already running? Close the other program, or set ${port === config.httpPort ? 'HTTP_PORT' : 'HTTPS_PORT'}.`
          : `Could not listen on ${host}:${port}: ${err.message}`,
      );
      process.exit(1);
    });
    server.listen(port, host, resolve);
  });
}

// Loopback: the viewer for OBS. The camera page joins it only in dev mode, for automated tests.
const httpOrigins = [`http://127.0.0.1:${config.httpPort}`, `http://localhost:${config.httpPort}`];
const httpServer = http.createServer(
  createRequestHandler(routesFor(config.dev ? ['view', 'camera'] : ['view']), httpOrigins),
);
attachSignaling(httpServer, hub, {
  origins: httpOrigins,
  roles: new Set<Role>(config.dev ? ['viewer', 'camera'] : ['viewer']),
});
await listen(httpServer, config.httpPort, '127.0.0.1');

// LAN: the camera page only. The viewer is never reachable here.
if (tls) {
  const hosts = new Set(['localhost', '127.0.0.1', ...(ip ? [ip] : [])]);
  const httpsOrigins = [...hosts].map((h) => `https://${h}:${config.httpsPort}`);
  const httpsServer = https.createServer(tls, createRequestHandler(routesFor(['camera']), httpsOrigins));
  attachSignaling(httpsServer, hub, { origins: httpsOrigins, roles: new Set<Role>(['camera']) });
  await listen(httpsServer, config.httpsPort, '0.0.0.0');

  if (ip) {
    const cameraUrl = `https://${ip}:${config.httpsPort}/camera#${token}`;
    console.log('Phone: scan this with the iPhone camera and open it in Safari\n');
    qrcode.generate(cameraUrl, { small: true }, (code) => console.log(code));
    console.log(`  ${cameraUrl}\n`);
  }
}
if (config.dev) console.log(`Dev:   http://localhost:${config.httpPort}/camera#${token}`);
console.log(`OBS:   http://127.0.0.1:${config.httpPort}/view\n`);
