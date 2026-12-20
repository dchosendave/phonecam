import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import path from 'node:path';

export interface Settings {
  hostIp: string | null;
  obsEnabled: boolean;
  /** Encrypted by Windows for this user, as base64. */
  obsPassword: string | null;
}

export function loadSettings(file: string): Settings {
  let saved: Partial<Record<keyof Settings, unknown>> = {};
  try {
    saved = (JSON.parse(readFileSync(file, 'utf8')) as typeof saved | null) ?? {};
  } catch {
    // first run, or a damaged file: use the defaults
  }
  return {
    hostIp: typeof saved.hostIp === 'string' && isIPv4(saved.hostIp) ? saved.hostIp : null,
    obsEnabled: saved.obsEnabled === true,
    obsPassword: typeof saved.obsPassword === 'string' ? saved.obsPassword : null,
  };
}

export function saveSettings(file: string, settings: Settings): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
}
