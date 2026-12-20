import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');

export interface Config {
  /** Where the pages and scripts are. */
  root: string;
  dev: boolean;
  httpsPort: number;
  httpPort: number;
  hostIp: string | undefined;
  certFile: string;
  keyFile: string;
  localDir: string;
}

function port(value: string | undefined, fallback: number, name: string): number {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${name} must be a port number, got "${value}"`);
  return n;
}

export function readHostIp(env: NodeJS.ProcessEnv): string | undefined {
  const ip = env.HOST_IP?.trim();
  if (!ip) return undefined;
  if (!isIPv4(ip)) throw new Error(`HOST_IP must be an IPv4 address, got "${ip}"`);
  return ip;
}

/** `dataDir` holds the certificate and token. An installed app cannot write next to its own files. */
export function loadConfig(env: NodeJS.ProcessEnv, root = ROOT, dataDir = root): Config {
  const certDir = path.resolve(dataDir, env.CERT_DIR || 'certs');
  return {
    root,
    dev: env.PHONECAM_DEV === '1',
    httpsPort: port(env.HTTPS_PORT, 8443, 'HTTPS_PORT'),
    httpPort: port(env.HTTP_PORT, 8080, 'HTTP_PORT'),
    hostIp: readHostIp(env),
    certFile: path.join(certDir, 'cert.pem'),
    keyFile: path.join(certDir, 'key.pem'),
    localDir: path.resolve(dataDir, env.LOCAL_DIR || '.local'),
  };
}

/** Reads the pairing token, creating it on first use. */
export function loadToken(localDir: string): string {
  const file = path.join(localDir, 'token');
  try {
    const token = readFileSync(file, 'utf8').trim();
    if (/^[A-Za-z0-9_-]{32,}$/.test(token)) return token;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const token = randomBytes(24).toString('base64url');
  mkdirSync(localDir, { recursive: true });
  writeFileSync(file, token + '\n', { mode: 0o600 });
  return token;
}
