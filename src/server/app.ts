import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { orientationOf } from '../shared/messages.ts';
import { loadCertificate } from './certificate.ts';
import { loadToken, type Config } from './config.ts';
import { attachSignaling, createRequestHandler, routesFor } from './http.ts';
import { listLanAddresses, type LanAddress } from './network.ts';
import { ObsResizer, type ObsState } from './obs.ts';
import { Hub, type HubState, type Role } from './signaling.ts';

export interface ObsOptions {
  url: string;
  password: string;
}

export interface PhoneCam {
  addresses: LanAddress[];
  ip: string | undefined;
  /** What is wrong with the certificate, if anything. */
  problem: string | null;
  /** Null when the phone has no way in: no certificate or no network address. */
  cameraUrl: string | null;
  devCameraUrl: string | null;
  obsUrl: string;
  readonly hub: HubState;
  readonly obs: ObsState;
  setObs(options: ObsOptions | null): void;
  stop(): Promise<void>;
}

function listen(server: http.Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) =>
      reject(
        new Error(
          err.code === 'EADDRINUSE'
            ? `Port ${port} is already in use. PhoneCam may already be running in another window. Close it, then try again.`
            : `Could not listen on ${host}:${port}: ${err.message}`,
        ),
      ),
    );
    server.listen(port, host, resolve);
  });
}

/** Changes whenever the viewer page does. Undefined if the pages are not built yet. */
function viewerBuild(root: string): string | undefined {
  try {
    const hash = createHash('sha256');
    for (const file of ['out/view.js', 'public/view.html', 'public/view.css']) hash.update(readFileSync(path.join(root, file)));
    return hash.digest('hex').slice(0, 16);
  } catch {
    return undefined;
  }
}

/** Starts both listeners. Used by the command line and by the desktop app. */
export async function startPhoneCam(config: Config, onChange: () => void = () => {}): Promise<PhoneCam> {
  const addresses = listLanAddresses(os.networkInterfaces());
  const ip = config.hostIp ?? addresses[0]?.address;
  const { tls, problem } = loadCertificate(config.certFile, config.keyFile, ip);
  const token = loadToken(config.localDir);

  let obs: ObsResizer | null = null;
  const updateObs = () => {
    const status = hub.state.cameraStatus;
    obs?.setOrientation(status && orientationOf(status));
  };
  const hub = new Hub(
    token,
    () => {
      updateObs();
      onChange();
    },
    viewerBuild(config.root),
  );

  const running: { server: http.Server; disconnectAll(): void }[] = [];
  const stop = async () => {
    obs?.stop();
    obs = null;
    await Promise.all(
      running.splice(0).map(({ server, disconnectAll }) => {
        disconnectAll();
        const closed = new Promise<void>((resolve) => server.close(() => resolve()));
        server.closeAllConnections();
        return closed;
      }),
    );
  };
  const open = async (server: http.Server, port: number, host: string, origins: string[], roles: Role[]) => {
    const { disconnectAll } = attachSignaling(server, hub, { origins, roles: new Set(roles) });
    await listen(server, port, host);
    running.push({ server, disconnectAll });
  };

  try {
    // Loopback: the viewer for OBS. The camera page joins it only in dev mode, for automated tests.
    const httpOrigins = ['127.0.0.1', 'localhost'].map((h) => `http://${h}:${config.httpPort}`);
    await open(
      http.createServer(
        createRequestHandler(routesFor(config.root, config.dev ? ['view', 'camera'] : ['view']), httpOrigins),
      ),
      config.httpPort,
      '127.0.0.1',
      httpOrigins,
      config.dev ? ['viewer', 'camera'] : ['viewer'],
    );
    // LAN: the camera page only. The viewer is never reachable here.
    if (tls) {
      const hosts = new Set(['localhost', '127.0.0.1', ...(ip ? [ip] : [])]);
      const httpsOrigins = [...hosts].map((h) => `https://${h}:${config.httpsPort}`);
      await open(
        https.createServer(tls, createRequestHandler(routesFor(config.root, ['camera']), httpsOrigins)),
        config.httpsPort,
        '0.0.0.0',
        httpsOrigins,
        ['camera'],
      );
    }
  } catch (err) {
    await stop();
    throw err;
  }

  return {
    addresses,
    ip,
    problem,
    cameraUrl: tls && ip ? `https://${ip}:${config.httpsPort}/camera#${token}` : null,
    devCameraUrl: config.dev ? `http://localhost:${config.httpPort}/camera#${token}` : null,
    obsUrl: `http://127.0.0.1:${config.httpPort}/view`,
    get hub() {
      return hub.state;
    },
    get obs() {
      return obs?.state ?? 'off';
    },
    setObs: (options) => {
      obs?.stop();
      obs = options && new ObsResizer({ ...options, httpPort: config.httpPort, onChange });
      updateObs();
      onChange();
    },
    stop,
  };
}
