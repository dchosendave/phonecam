import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';
import { generate } from 'selfsigned';

const ROOT = path.resolve(import.meta.dirname, '../..');
export const TOKEN = 'e2e-token-'.padEnd(32, 'x');

export class TestServer {
  readonly httpPort: number;
  readonly httpsPort: number;
  readonly #dir: string;
  readonly #dev: boolean;
  #process: ChildProcess | null = null;

  constructor(dir: string, index: number, dev = true) {
    this.#dir = dir;
    this.#dev = dev;
    this.httpPort = 18080 + index * 2;
    this.httpsPort = 18081 + index * 2;
  }

  get http(): string {
    return `http://localhost:${this.httpPort}`;
  }

  get https(): string {
    return `https://localhost:${this.httpsPort}`;
  }

  async start(): Promise<void> {
    const child = spawn(process.execPath, ['src/server/main.ts'], {
      cwd: ROOT,
      env: {
        ...process.env,
        PHONECAM_DEV: this.#dev ? '1' : '',
        HOST_IP: '127.0.0.1',
        HTTP_PORT: String(this.httpPort),
        HTTPS_PORT: String(this.httpsPort),
        CERT_DIR: this.#dir,
        LOCAL_DIR: this.#dir,
      },
    });
    this.#process = child;
    let output = '';
    await new Promise<void>((resolve, reject) => {
      const read = (data: Buffer) => {
        output += data;
        if (output.includes('OBS:')) resolve();
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.once('exit', () => reject(new Error(`server stopped:\n${output}`)));
    });
  }

  async stop(): Promise<void> {
    const child = this.#process;
    this.#process = null;
    if (!child || child.exitCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
}

export const test = base.extend<{ server: TestServer }, { serverDir: string }>({
  serverDir: [
    async ({}, use) => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'phonecam-e2e-'));
      mkdirSync(dir, { recursive: true });
      const pem = await generate([{ name: 'commonName', value: 'localhost' }], {
        keySize: 2048,
        extensions: [
          {
            name: 'subjectAltName',
            altNames: [
              { type: 2, value: 'localhost' },
              { type: 7, ip: '127.0.0.1' },
            ],
          },
        ],
      });
      writeFileSync(path.join(dir, 'cert.pem'), pem.cert);
      writeFileSync(path.join(dir, 'key.pem'), pem.private);
      writeFileSync(path.join(dir, 'token'), TOKEN);
      await use(dir);
      rmSync(dir, { recursive: true, force: true });
    },
    { scope: 'worker' },
  ],
  server: async ({ serverDir }, use, info) => {
    const server = new TestServer(serverDir, info.parallelIndex);
    await server.start();
    await use(server);
    await server.stop();
  },
});

/** Records what the page opens, so tests can break it the way a phone would. */
export async function instrument(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { pcs: RTCPeerConnection[]; tracks: MediaStreamTrack[]; denyCamera: boolean; asked: unknown[] };
    w.pcs = [];
    w.asked = [];
    w.tracks = [];
    w.denyCamera = false;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        super(config);
        w.pcs.push(this);
      }
    };
    const media = navigator.mediaDevices;
    if (!media) return;
    const getUserMedia = media.getUserMedia.bind(media);
    media.getUserMedia = async (constraints) => {
      if (w.denyCamera) throw new DOMException('denied', 'NotAllowedError');
      w.asked.push(constraints?.video);
      const stream = await getUserMedia(constraints);
      w.tracks.push(...stream.getVideoTracks());
      return stream;
    };
  });
}

export const pcCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { pcs: RTCPeerConnection[] }).pcs.length);

export async function startCamera(page: Page, server: TestServer, token = TOKEN): Promise<void> {
  await instrument(page);
  await page.goto(`${server.http}/camera#${token}`);
  await page.getByRole('button', { name: 'Start' }).click();
}

export async function openViewer(page: Page, server: TestServer, query = ''): Promise<void> {
  await instrument(page);
  await page.goto(`${server.http.replace('localhost', '127.0.0.1')}/view${query}`);
}

export const expectStatus = (page: Page, text: string) => expect(page.locator('#status')).toHaveText(text);

/** Passes only when the video is visible, has a size, and keeps moving. */
export async function expectVideo(page: Page): Promise<void> {
  await expect(page.locator('#video')).toBeVisible();
  const read = () =>
    page.locator('video').evaluate((v: HTMLVideoElement) => ({ width: v.videoWidth, time: v.currentTime }));
  await expect.poll(async () => (await read()).width).toBeGreaterThan(0);
  const { time } = await read();
  await expect.poll(async () => (await read()).time).toBeGreaterThan(time + 0.3);
}

export { expect };
