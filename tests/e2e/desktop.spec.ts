import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';
import { TOKEN, expect, instrument, test } from './fixtures.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');

async function launch(certs: string | null, index: number, use: (app: ElectronApplication, window: Page, port: number, data: string) => Promise<void>) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'phonecam-desktop-'));
  if (certs) cpSync(certs, path.join(data, 'certs'), { recursive: true });
  const port = 18180 + index * 2;
  const app = await _electron.launch({
    args: [ROOT],
    env: {
      ...(process.env as Record<string, string>),
      PHONECAM_DATA: data,
      PHONECAM_DEV: '1',
      HOST_IP: '127.0.0.1',
      HTTP_PORT: String(port),
      HTTPS_PORT: String(port + 1),
      LOCAL_DIR: certs ? 'certs' : 'local',
      OBS_URL: 'ws://127.0.0.1:9', // nothing listens here
    },
  });
  try {
    await use(app, await app.firstWindow(), port, data);
  } finally {
    await app.close();
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('the desktop app runs the server and follows the phone', async ({ serverDir, page }, info) => {
  await launch(serverDir, info.parallelIndex, async (_app, window, port, data) => {
    const title = window.locator('#title');
    await expect(title).toHaveText('Waiting for your phone');
    await expect(window.locator('#setup')).toBeHidden();
    expect(await window.locator('#qr').evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(0);
    await window.screenshot({ path: info.outputPath('waiting.png'), fullPage: true });

    await instrument(page);
    await page.goto(`http://localhost:${port}/camera#${TOKEN}`);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(title).toHaveText('Phone connected, waiting for OBS');
    await expect(window.locator('#detail')).toContainText('Back camera, landscape, 1920×1080');

    await window.getByLabel('Resize the source').check();
    await window.getByLabel('Password from OBS').fill('my-obs-password');
    await window.getByRole('button', { name: 'Save' }).click();
    await expect(window.locator('#obs-password')).toHaveAttribute('placeholder', 'Saved');
    await expect(window.locator('#obs-state')).toContainText('Looking for OBS');
    expect(readFileSync(path.join(data, 'certs/settings.json'), 'utf8')).not.toContain('my-obs-password');
    await window.screenshot({ path: info.outputPath('connected.png'), fullPage: true });

    await window.getByRole('button', { name: 'Stop' }).click();
    await expect(title).toHaveText('Stopped');
    await expect(page.locator('#status')).toHaveText('Reconnecting');
    await window.getByRole('button', { name: 'Start' }).click();
    await expect(title).toHaveText('Phone connected, waiting for OBS');
  });
});

test('the desktop app guides the first setup, and closing its window keeps it running', async ({}, info) => {
  await launch(null, 10 + info.parallelIndex, async (app, window) => {
    await expect(window.locator('#title')).toHaveText('Setup needed');
    await expect(window.locator('#setup')).toBeVisible();
    await expect(window.locator('#phone')).toBeHidden();
    await window.screenshot({ path: info.outputPath('setup.png'), fullPage: true });

    const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible());
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    expect(await visible()).toBe(false);
  });
});
