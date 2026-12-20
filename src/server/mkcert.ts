import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface Mkcert {
  command: string;
  /** The public certificate the phone has to trust. The private key next to it must never leave the PC. */
  rootCa: string;
  /** False until `mkcert -install` has run. */
  hasRootCa: boolean;
}

/** Finds mkcert. winget adds it to PATH only for new programs, so also look where winget puts it. */
export async function findMkcert(env: NodeJS.ProcessEnv = process.env): Promise<Mkcert | null> {
  const commands = ['mkcert'];
  if (env.LOCALAPPDATA) commands.push(path.join(env.LOCALAPPDATA, 'Microsoft/WinGet/Links/mkcert.exe'));
  for (const command of commands) {
    try {
      const { stdout } = await exec(command, ['-CAROOT'], { env, windowsHide: true });
      const rootCa = path.join(stdout.trim(), 'rootCA.pem');
      return { command, rootCa, hasRootCa: existsSync(rootCa) };
    } catch {
      // not here, try the next place
    }
  }
  return null;
}

/** Creates the local certificate authority. Windows asks the user to confirm. */
export async function installRootCa({ command }: Mkcert): Promise<void> {
  await exec(command, ['-install'], { windowsHide: true });
}

export async function createCertificate(
  { command }: Mkcert,
  files: { certFile: string; keyFile: string },
  ip: string,
): Promise<void> {
  mkdirSync(path.dirname(files.certFile), { recursive: true });
  await exec(
    command,
    ['-cert-file', files.certFile, '-key-file', files.keyFile, 'localhost', '127.0.0.1', ip],
    { windowsHide: true },
  );
}
