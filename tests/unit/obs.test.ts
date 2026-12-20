import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { ObsResizer, isViewerUrl, obsAuth } from '../../src/server/obs.ts';

const PASSWORD = 'secret';
const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((f) => f()));

type Settings = Record<string, unknown>;

/** Speaks enough of the obs-websocket v5 protocol to stand in for OBS. */
async function fakeObs(inputs: Record<string, Settings>) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.once('listening', resolve));
  cleanup.push(() => {
    for (const client of server.clients) client.terminate();
    server.close();
  });
  const changes: unknown[] = [];
  server.on('connection', (ws: WebSocket) => {
    const send = (op: number, d: object) => ws.send(JSON.stringify({ op, d }));
    send(0, { rpcVersion: 1, authentication: { salt: 'salt', challenge: 'challenge' } });
    ws.on('message', (raw) => {
      const { op, d } = JSON.parse(raw.toString());
      if (op === 1) {
        if (d.authentication !== obsAuth(PASSWORD, 'salt', 'challenge')) return ws.close(4009);
        return send(2, { negotiatedRpcVersion: 1 });
      }
      const { requestType, requestId, requestData } = d;
      let responseData = {};
      if (requestType === 'GetInputList') responseData = { inputs: Object.keys(inputs).map((inputName) => ({ inputName })) };
      if (requestType === 'GetInputSettings') responseData = { inputSettings: inputs[requestData.inputName] };
      if (requestType === 'SetInputSettings') {
        changes.push(requestData);
        Object.assign(inputs[requestData.inputName]!, requestData.inputSettings);
      }
      send(7, { requestType, requestId, requestStatus: { result: true, code: 100 }, responseData });
    });
  });
  return { server, changes, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function resizer(url: string, password = PASSWORD) {
  const r = new ObsResizer({ url, password, httpPort: 8080, onChange: () => {} });
  cleanup.push(() => r.stop());
  return r;
}

it('resizes only the PhoneCam source, and only when the orientation changes', async () => {
  const obs = await fakeObs({
    Phonecam: { url: 'http://127.0.0.1:8080/view', width: 1920, height: 1080, css: 'x' },
    Chat: { url: 'https://example.com/view', width: 400, height: 600 },
  });
  const r = resizer(obs.url);
  r.setOrientation('landscape');
  await vi.waitFor(() => expect(r.state).toBe('connected'));
  r.setOrientation('portrait');
  await vi.waitFor(() => expect(obs.changes).toHaveLength(1), 3000);
  expect(obs.changes[0]).toEqual({
    inputName: 'Phonecam',
    inputSettings: { width: 1080, height: 1920 },
    overlay: true,
  });
  r.setOrientation('landscape');
  await vi.waitFor(() => expect(obs.changes).toHaveLength(2), 3000);
  expect(obs.changes[1]).toMatchObject({ inputSettings: { width: 1920, height: 1080 } });
});

it('reports a missing source and a wrong password', async () => {
  const obs = await fakeObs({ Chat: { url: 'https://example.com', width: 1, height: 1 } });
  const missing = resizer(obs.url);
  missing.setOrientation('portrait');
  await vi.waitFor(() => expect(missing.state).toBe('no-source'), 3000);
  const wrong = resizer(obs.url, 'nope');
  await vi.waitFor(() => expect(wrong.state).toBe('bad-password'), 3000);
});

it('reconnects when OBS restarts', async () => {
  const obs = await fakeObs({ Phonecam: { url: 'http://localhost:8080/view?fit=cover', width: 1920, height: 1080 } });
  const r = resizer(obs.url);
  await vi.waitFor(() => expect(r.state).toBe('connected'));
  for (const client of obs.server.clients) client.terminate();
  await vi.waitFor(() => expect(r.state).toBe('connecting'));
  r.setOrientation('portrait');
  await vi.waitFor(() => expect(obs.changes).toHaveLength(1), 3000);
});

it('recognises the viewer URL', () => {
  expect(isViewerUrl('http://127.0.0.1:8080/view?fit=contain', 8080)).toBe(true);
  for (const url of [
    'http://127.0.0.1:8080/view?debug=1',
    'http://127.0.0.1:9090/view',
    'http://127.0.0.1.evil.example:8080/view',
    'not a url',
    undefined,
  ]) {
    expect(isViewerUrl(url, 8080), String(url)).toBe(false);
  }
});
