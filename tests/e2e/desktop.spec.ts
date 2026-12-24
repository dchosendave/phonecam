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

test('the desktop app runs the server and follows the phone', async ({ serverDir, page, context }, info) => {
  await launch(serverDir, info.parallelIndex, async (_app, window, port, data) => {
    const title = window.locator('#title');
    const shot = (name: string) => window.screenshot({ path: info.outputPath(`desktop-${name}.png`) });
    await expect(title).toHaveText('Scan with your phone');
    await expect(window.locator('#setup')).toBeHidden();
    expect(
      await window.locator('#qr').evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth)),
    ).toBeGreaterThan(0);
    await shot('pair');
    await window.getByText('First time with this phone?').click();
    await expect(window.getByRole('button', { name: 'Show rootCA.pem' })).toBeVisible();
    await window.locator('#trust').scrollIntoViewIfNeeded();
    await shot('trust');
    await window.getByText('First time with this phone?').click();
    await window.emulateMedia({ colorScheme: 'light' });
    await shot('pair-light');
    await window.emulateMedia({ colorScheme: 'dark' });

    await instrument(page);
    await page.goto(`http://localhost:${port}/camera#${TOKEN}`);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(title).toHaveText('Phone connected');
    await expect(window.locator('#qr')).toBeHidden();
    const view = await context.newPage();
    await view.goto(`http://127.0.0.1:${port}/view`);
    await expect(title).toHaveText('Live in OBS');
    await expect(window.locator('#detail')).toHaveText('Back camera, landscape');
    await expect(window.locator('#frame-size')).toHaveText('1920×1080');
    await expect(window.locator('#tally')).toHaveText('Live');
    await shot('live');
    await window.getByRole('button', { name: 'Show QR code' }).click();
    await expect(window.locator('#qr')).toBeVisible();

    await window.getByRole('button', { name: 'Settings' }).click();
    await window.getByLabel('Resize the OBS source').check();
    await window.getByLabel('OBS password').fill('my-obs-password');
    await window.getByRole('button', { name: 'Save' }).click();
    await expect(window.locator('#obs-password')).toHaveAttribute('placeholder', 'Saved');
    await expect(window.locator('#obs-state')).toContainText('Looking for OBS');
    expect(readFileSync(path.join(data, 'certs/settings.json'), 'utf8')).not.toContain('my-obs-password');
    await shot('settings');
    await window.emulateMedia({ colorScheme: 'light' });
    await shot('settings-light');
    await window.emulateMedia({ colorScheme: 'dark' });

    await window.getByRole('button', { name: 'Stop' }).click();
    await window.getByRole('button', { name: 'Back' }).click();
    await expect(window.locator('#no-signal')).toBeVisible();
    await expect(title).toHaveText('PhoneCam is off');
    await expect(page.locator('#status')).not.toHaveText('Waiting for OBS');
    await window.getByRole('button', { name: 'Start' }).click();
    await expect(title).toHaveText('Live in OBS');
  });
});

test('the desktop app guides the first setup, and closing its window keeps it running', async ({}, info) => {
  await launch(null, 10 + info.parallelIndex, async (app, window) => {
    await expect(window.locator('#title')).toHaveText('Set up the secure connection');
    await expect(window.locator('#setup')).toBeVisible();
    await expect(window.locator('#qr')).toBeHidden();
    await window.screenshot({ path: info.outputPath('desktop-setup.png') });
    await window.emulateMedia({ colorScheme: 'light' });
    await window.screenshot({ path: info.outputPath('desktop-setup-light.png') });

    const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible());
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    expect(await visible()).toBe(false);
  });
});
