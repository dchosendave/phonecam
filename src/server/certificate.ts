import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface TlsFiles {
  cert: Buffer;
  key: Buffer;
}

/** Loads the certificate and lists anything that would make the phone refuse it. */
export function loadCertificate(
  certFile: string,
  keyFile: string,
  ip: string | undefined,
): { tls: TlsFiles | null; problem: string | null } {
  let tls: TlsFiles;
  let x509: X509Certificate;
  try {
    tls = { cert: readFileSync(certFile), key: readFileSync(keyFile) };
    x509 = new X509Certificate(tls.cert);
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
    return { tls: null, problem: missing ? 'There is no HTTPS certificate yet.' : 'The HTTPS certificate cannot be read.' };
  }
  if (Date.parse(x509.validTo) < Date.now()) return { tls, problem: 'The HTTPS certificate has expired.' };
  if (ip && !x509.checkIP(ip)) {
    return { tls, problem: `The HTTPS certificate does not cover this PC's current address, ${ip}.` };
  }
  return { tls, problem: null };
}
