import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { WebSocket } from 'ws';
import {
  TOKEN,
  TestServer,
  expect,
  expectStatus,
  expectVideo,
  openViewer,
  pcCount,
  startCamera,
  test,
  instrument,
} from './fixtures.ts';

type Instrumented = { pcs: RTCPeerConnection[]; tracks: MediaStreamTrack[]; denyCamera: boolean };

/** Ends the camera track the way iOS does when the phone locks. */
function endTrack(deny: boolean): void {
  const w = window as unknown as Instrumented;
  w.denyCamera = deny;
  const track = w.tracks.at(-1)!;
  track.stop(); // does not fire "ended" by itself
  track.dispatchEvent(new Event('ended'));
}

test.describe('video', () => {
  test('the viewer receives moving video and recovers after a refresh', async ({ page, context, server }) => {
    await startCamera(page, server);
    await expectStatus(page, 'Waiting for OBS');
    const view = await context.newPage();
    await openViewer(view, server);
    await expectVideo(view);
    await expectStatus(page, 'Live');
    await view.reload();
    await expectVideo(view);
    expect(await view.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  });

  test('two viewers work at once and a third is refused until a slot frees up', async ({ page, context, server }) => {
    await startCamera(page, server);
    const [a, b, c] = [await context.newPage(), await context.newPage(), await context.newPage()];
    await openViewer(a, server);
    await openViewer(b, server);
    await Promise.all([expectVideo(a), expectVideo(b)]);
    await openViewer(c, server, '?debug=1');
    await expect(c.locator('#debug')).toContainText('two viewers are already connected');
    await expect(c.locator('#video')).toBeHidden();
    await Promise.all([expectVideo(a), expectVideo(b)]);
    await b.close();
    await expectVideo(c);
  });

  test('a second camera replaces the first, which stays down', async ({ page, context, server }) => {
    await startCamera(page, server);
    const view = await context.newPage();
    await openViewer(view, server);
    await expectVideo(view);
    const second = await context.newPage();
    await startCamera(second, server);
    await expectStatus(page, 'Replaced');
    await expectStatus(second, 'Live');
    await expectVideo(view);
    await page.waitForTimeout(6000); // longer than the largest backoff
    await expectStatus(page, 'Replaced');
    await expectStatus(second, 'Live');
  });
});

test.describe('recovery', () => {
  test('after a server restart', async ({ page, context, server }) => {
    await startCamera(page, server);
    const view = await context.newPage();
    await openViewer(view, server);
    await expectVideo(view);
    await server.stop();
    await page.waitForTimeout(1000);
    await expectVideo(view); // video does not pass through the server
    await server.start();
    await page.waitForTimeout(6000); // both pages are back
    await expectVideo(view);
    expect(await pcCount(view)).toBe(1); // and the running video was left alone

    // Signaling works again: a page that starts from nothing gets video.
    await view.reload();
    await expectVideo(view);
  });

  test('when the server and the video link drop together', async ({ page, context, server }) => {
    await startCamera(page, server);
    const view = await context.newPage();
    await openViewer(view, server);
    await expectVideo(view);
    await server.stop();
    // The link breaks as well, as when Wi-Fi drops.
    await page.evaluate(() => {
      const pc = (window as unknown as Instrumented).pcs.at(-1)!;
      pc.close(); // does not fire an event by itself
      pc.dispatchEvent(new Event('connectionstatechange'));
    });
    await expect(view.locator('#video')).toBeHidden();
    await expectStatus(page, 'Reconnecting');
    await server.start();
    await expectVideo(view);
    await expectStatus(page, 'Live');
  });

  test('when PhoneCam is updated while OBS stays open', async ({ page, context, server }) => {
    await startCamera(page, server);
    const view = await context.newPage();
    let connections = 0;
    await view.routeWebSocket('**/ws', (ws) => {
      const build = ++connections === 1 ? 'old-version' : 'new-version';
      ws.connectToServer().onMessage((text) => {
        const message = JSON.parse(String(text));
        ws.send(JSON.stringify(message.type === 'welcome' ? { ...message, build } : message));
      });
    });
    await openViewer(view, server);
    await expectVideo(view);
    let reloads = 0;
    view.on('load', () => reloads++);
    await server.stop();
    await server.start();
    await expect.poll(() => reloads).toBe(1);
    await expectVideo(view);
    await view.waitForTimeout(2000);
    expect(reloads).toBe(1); // no reload loop
  });

  test('when only the video link breaks', async ({ page, context, server }) => {
    await startCamera(page, server);
    const view = await context.newPage();
    await openViewer(view, server);
    await expectVideo(view);
    await page.evaluate(() => (window as unknown as Instrumented).pcs.at(-1)!.close());
    await expect(view.locator('#video')).toBeHidden(); // nothing, not a frozen frame
    await expectVideo(view);
  });

  test('when the camera track ends', async ({ page, context, server }) => {
    await startCamera(page, server);
    const view = await context.newPage();
    await openViewer(view, server);
    await expectVideo(view);

    await page.evaluate(endTrack, false);
    await expectVideo(view);

    await page.evaluate(endTrack, true);
    await expectStatus(page, 'Paused');
    await expect(view.locator('#video')).toBeHidden();
    await page.evaluate(() => ((window as unknown as Instrumented).denyCamera = false));
    await page.getByRole('button', { name: 'Resume' }).click();
    await expectStatus(page, 'Live');
    await expectVideo(view);
    expect(await pcCount(view)).toBe(1); // the track was swapped in place
  });
});

test('quality and lens change without reconnecting, and the overlay shows it', async ({ page, context, server }) => {
  await startCamera(page, server);
  const view = await context.newPage();
  await openViewer(view, server, '?debug=1&fit=contain');
  await expectVideo(view);
  await expect(view.locator('#video')).toHaveCSS('object-fit', 'contain');
  await expect(view.locator('#debug')).toContainText(/\d+×\d+ +\d+ fps\n[\d.]+ Mbps +\w+\nloss .*\nround trip \d+ ms/);

  const bitrate = () =>
    page.evaluate(
      () => (window as unknown as Instrumented).pcs.at(-1)!.getSenders()[0]!.getParameters().encodings[0]!.maxBitrate,
    );
  await expect.poll(bitrate).toBe(8_000_000);
  await expect(page.locator('#delivered')).toContainText('1920×1080');
  await page.getByRole('button', { name: '720p' }).click();
  await expect(page.locator('#delivered')).toContainText('1280×720');
  await expect.poll(bitrate).toBe(4_000_000);

  const lens = page.locator('#lens');
  await expect(lens.locator('option')).toHaveCount(2);
  const before = await lens.inputValue();
  await lens.selectOption({ index: (await lens.locator('option').first().getAttribute('value')) === before ? 1 : 0 });
  await expect(lens).toBeEnabled();
  expect(await lens.inputValue()).not.toBe(before);
  await expectVideo(view);
  expect(await pcCount(view)).toBe(1);
});

test('the picture follows the phone as it turns', async ({ page, context, server }) => {
  // A canvas stands in for the camera, because the fake camera cannot turn.
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas');
    const turn = (width: number, height: number) => Object.assign(canvas, { width, height });
    turn(1280, 720);
    setInterval(() => {
      const g = canvas.getContext('2d')!;
      g.fillStyle = `hsl(${Date.now() % 360} 80% 50%)`;
      g.fillRect(0, 0, canvas.width, canvas.height);
    }, 33);
    Object.assign(window, { turn });
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(30);
  });
  await page.goto(`${server.http}/camera#${TOKEN}`);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('#delivered')).toContainText('Landscape 1280×720');

  const view = await context.newPage();
  await view.setViewportSize({ width: 1920, height: 1080 });
  await openViewer(view, server);
  const cover = await context.newPage();
  await cover.setViewportSize({ width: 1920, height: 1080 });
  await openViewer(cover, server, '?fit=cover');
  await expectVideo(view);
  await expect(view.locator('#video')).toHaveCSS('object-fit', 'cover');

  await page.evaluate(() => (window as unknown as { turn(w: number, h: number): void }).turn(720, 1280));
  await expect(page.locator('#delivered')).toContainText('Portrait 720×1280');
  await expect(view.locator('#video')).toHaveCSS('object-fit', 'contain'); // whole picture, not a crop
  await expect(cover.locator('#video')).toHaveCSS('object-fit', 'cover');
  await view.setViewportSize({ width: 1080, height: 1920 }); // as when OBS resizes the source
  await expect(view.locator('#video')).toHaveCSS('object-fit', 'cover');
  expect(await pcCount(view)).toBe(1);
});

test('front camera and mirroring reach OBS without reconnecting', async ({ page, context, server }) => {
  await startCamera(page, server);
  const view = await context.newPage();
  await openViewer(view, server);
  await expectVideo(view);
  const asked = () =>
    page.evaluate(() => (window as unknown as { asked: MediaTrackConstraints[] }).asked.at(-1)!.facingMode);
  expect(await asked()).toEqual({ ideal: 'environment' });
  await page.getByRole('button', { name: 'Flip to front camera' }).click();
  await expect(page.getByRole('button', { name: 'Flip to back camera' })).toBeEnabled();
  expect(await asked()).toEqual({ ideal: 'user' });

  await expect(view.locator('#video')).toHaveCSS('transform', 'none');
  await page.getByRole('button', { name: 'Mirror' }).click();
  await expect(view.locator('#video')).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)');
  await view.reload();
  await expectVideo(view);
  await expect(view.locator('#video')).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)');
  await page.getByRole('button', { name: 'Flip to back camera' }).click();
  await expect(page.getByRole('button', { name: 'Flip to front camera' })).toBeEnabled();
  await expectVideo(view);
  expect(await pcCount(page)).toBe(2); // one per viewer page load, none for the switches
});

test.describe('on Android', () => {
  test.use({
    userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  });

  test('one camera closes before the next opens, and OBS keeps its connection', async ({ page, context, server }) => {
    await instrument(page);
    // Like many Android phones: a second camera can't open while the first is in use.
    await page.addInitScript(() => {
      const media = navigator.mediaDevices;
      const open = media.getUserMedia.bind(media);
      media.getUserMedia = async (constraints) => {
        const { tracks } = window as unknown as { tracks: MediaStreamTrack[] };
        if (tracks.some((t) => t.readyState === 'live')) throw new DOMException('in use', 'NotReadableError');
        return open(constraints);
      };
    });
    await page.goto(`${server.http}/camera#${TOKEN}`);
    await expect(page.locator('#tip')).toContainText('browser menu');
    await page.getByRole('button', { name: 'Start' }).click();
    const view = await context.newPage();
    await openViewer(view, server);
    await expectVideo(view);
    await page.getByRole('button', { name: 'Flip to front camera' }).click();
    await expect(page.getByRole('button', { name: 'Flip to back camera' })).toBeEnabled();
    await expect(page.locator('#notice')).toBeEmpty();
    await expectVideo(view);
    expect(await pcCount(page)).toBe(1);
  });

  test('a refused camera is explained in Android terms', async ({ page, server }) => {
    await instrument(page);
    await page.goto(`${server.http}/camera#${TOKEN}`);
    await page.evaluate(() => ((window as unknown as Instrumented).denyCamera = true));
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('#message')).toContainText('open Permissions');
  });
});

test.describe('camera page', () => {
  test('can be installed, and stays paired when opened without its code', async ({ page, server }) => {
    const pretend = (standalone: boolean) =>
      page.addInitScript((value) => Object.defineProperty(navigator, 'standalone', { value, configurable: true }), standalone);
    await pretend(false);
    await page.goto(`${server.http}/camera#${TOKEN}`);
    await expect(page.locator('#tip')).toBeVisible();
    const icon = await page.locator('link[rel=apple-touch-icon]').getAttribute('href');
    expect((await page.request.get(server.http + icon)).headers()['content-type']).toBe('image/png');

    // Opened from the Home Screen with nothing saved: paste the link once.
    await pretend(true);
    await page.goto('about:blank');
    await page.goto(`${server.http}/camera`);
    await expect(page.locator('#tip')).toBeHidden();
    await page.getByRole('button', { name: 'Start' }).click();
    await page.getByLabel('PhoneCam link').fill('https://example.com/');
    await page.getByRole('button', { name: 'Pair' }).click();
    await expect(page.locator('#notice')).toContainText('not a PhoneCam link');
    await page.getByLabel('PhoneCam link').fill(`${server.https}/camera#${TOKEN}`);
    await page.getByRole('button', { name: 'Pair' }).click();
    await expectStatus(page, 'Waiting for OBS');

    await page.goto('about:blank');
    await page.goto(`${server.http}/camera`);
    await page.getByRole('button', { name: 'Start' }).click();
    await expectStatus(page, 'Waiting for OBS');
  });

  test('explains a wrong token, a missing token and a refused camera', async ({ page, server }) => {
    await startCamera(page, server, 'wrong-token');
    await expectStatus(page, 'Error');
    await expect(page.locator('#message')).toContainText('not paired');

    await page.goto('about:blank');
    await page.goto(`${server.http}/camera`);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('#message')).toContainText('no pairing code');

    await page.goto('about:blank');
    await page.goto(`${server.http}/camera#${TOKEN}`);
    await page.evaluate(() => ((window as unknown as Instrumented).denyCamera = true));
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('#message')).toContainText('not allowed to use the camera');
    await page.evaluate(() => ((window as unknown as Instrumented).denyCamera = false));
    await page.getByRole('button', { name: 'Try again' }).click();
    await expectStatus(page, 'Waiting for OBS');
  });

  test('works over HTTPS and fits a phone in both directions', async ({ browser, server }, info) => {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      permissions: ['camera'],
      viewport: { width: 750, height: 342 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await page.goto(`${server.https}/camera#${TOKEN}`);
    await page.getByRole('button', { name: 'Start' }).tap();
    await expectStatus(page, 'Waiting for OBS');
    for (const [name, viewport] of Object.entries({
      landscape: { width: 750, height: 342 },
      portrait: { width: 390, height: 664 },
    })) {
      await page.setViewportSize(viewport);
      for (const el of await page.locator('#controls button, #controls select').all()) {
        const box = (await el.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      }
      await page.screenshot({ path: info.outputPath(`${name}.png`) });
    }
    await context.close();
  });
});

test.describe('server', () => {
  /** Sends the path exactly as given. Browsers and fetch would tidy it up first. */
  const status = (origin: string, path: string, method = 'GET') =>
    new Promise<number>((resolve, reject) => {
      const { hostname, port, protocol } = new URL(origin);
      const send = protocol === 'https:' ? httpsRequest : httpRequest;
      send({ hostname, port, path, method, rejectUnauthorized: false }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      })
        .on('error', reject)
        .end();
    });

  const handshake = (url: string, origin?: string, path = '/ws') =>
    new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(`${url.replace('http', 'ws')}${path}`, { origin, rejectUnauthorized: false });
      ws.on('open', () => {
        ws.close();
        resolve(101);
      });
      ws.on('unexpected-response', (req, res) => {
        req.destroy();
        resolve(res.statusCode!);
      });
      ws.on('error', reject);
    });

  test('the HTTPS listener serves the camera page but never the viewer', async ({ server }) => {
    expect(await status(server.https, '/camera')).toBe(200);
    for (const path of ['/view', '/view.js', '/view.css', '/view/', '/VIEW', '/camera/../view']) {
      expect(await status(server.https, path), path).toBe(404);
    }
    const ws = new WebSocket(`${server.https.replace('http', 'ws')}/ws`, {
      origin: server.https,
      rejectUnauthorized: false,
    });
    const reply = new Promise((resolve) => ws.on('message', (data) => resolve(JSON.parse(data.toString()))));
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', role: 'viewer', viewerId: 'viewer-aa', needsOffer: true })));
    expect(await reply).toEqual({ type: 'rejected', reason: 'not-allowed' });
  });

  test('only known files are served', async ({ server }) => {
    for (const path of [
      '/',
      '/../package.json',
      '/..%2fpackage.json',
      '/%2e%2e/.local/token',
      '/..\\certs\\key.pem',
      '/certs/key.pem',
      '/key.pem',
      '/camera.html',
      '//view',
    ]) {
      expect(await status(server.http, path), path).toBe(404);
    }
    expect(await status(server.http, '/view', 'POST')).toBe(405);
  });

  test('WebSockets need a known Origin and the right path', async ({ server }) => {
    for (const url of [server.http, server.https]) {
      expect(await handshake(url, url)).toBe(101);
      expect(await handshake(url, 'https://evil.example')).toBe(403);
      expect(await handshake(url, `${url}.evil.example`)).toBe(403);
      expect(await handshake(url)).toBe(403);
      expect(await handshake(url, url, '/other')).toBe(404);
    }
    expect(await handshake(server.http, server.https)).toBe(403);
  });

  test('oversized messages close the connection', async ({ server }) => {
    const ws = new WebSocket(`${server.http.replace('http', 'ws')}/ws`, { origin: server.http });
    const closed = new Promise<number>((resolve) => ws.on('close', resolve));
    ws.on('open', () => ws.send('x'.repeat(70_000)));
    expect(await closed).toBe(1009);
  });

  test('outside dev mode the loopback listener has no camera page', async ({ serverDir }, info) => {
    const server = new TestServer(serverDir, 20 + info.parallelIndex, false);
    await server.start();
    try {
      expect(await status(server.http, '/view')).toBe(200);
      expect(await status(server.http, '/camera')).toBe(404);
      expect(await status(server.https, '/camera')).toBe(200);
    } finally {
      await server.stop();
    }
  });
});
