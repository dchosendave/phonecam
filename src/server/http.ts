import { readFile } from 'node:fs/promises';
import type { IncomingMessage, RequestListener, Server } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_MESSAGE_BYTES, WS_PATH } from '../shared/messages.ts';
import type { Hub, Role } from './signaling.ts';

const HELLO_TIMEOUT_MS = 5000;
const HEARTBEAT_MS = 5000;

type Routes = ReadonlyMap<string, { file: string; type: string }>;

const page = (root: string, name: string): [string, { file: string; type: string }][] => [
  [`/${name}`, { file: path.join(root, `public/${name}.html`), type: 'text/html; charset=utf-8' }],
  [`/${name}.css`, { file: path.join(root, `public/${name}.css`), type: 'text/css; charset=utf-8' }],
  // The Home Screen icon of the phone page.
  ...(name === 'camera'
    ? [['/touch-icon.png', { file: path.join(root, 'public/touch-icon.png'), type: 'image/png' }] as [string, { file: string; type: string }]]
    : []),
  [`/${name}.js`, { file: path.join(root, `out/${name}.js`), type: 'text/javascript; charset=utf-8' }],
];

/** Exact paths only. A request never becomes part of a file path, so it cannot traverse. */
export const routesFor = (root: string, pages: readonly ('camera' | 'view')[]): Routes =>
  new Map(pages.flatMap((name) => page(root, name)));

export function createRequestHandler(routes: Routes, origins: readonly string[]): RequestListener {
  const sockets = origins.map((o) => o.replace(/^http/, 'ws')).join(' ');
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    // Inline styles stay allowed because OBS injects its "Custom CSS" as a <style> element.
    'Content-Security-Policy':
      `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; ` +
      `media-src 'self' blob:; connect-src 'self' ${sockets}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  };
  return async (req, res) => {
    const fail = (status: number, text: string) =>
      res.writeHead(status, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }).end(text);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Method not allowed');
    const route = routes.get((req.url ?? '').split('?', 1)[0] ?? '');
    if (!route) return fail(404, 'Not found');
    try {
      const body = await readFile(route.file);
      res.writeHead(200, { ...headers, 'Content-Type': route.type, 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      fail(500, 'File missing. Run "npm run build".');
    }
  };
}

export function attachSignaling(
  server: Server,
  hub: Hub,
  options: { origins: readonly string[]; roles: ReadonlySet<Role> },
): { disconnectAll(): void } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const alive = new WeakSet<WebSocket>();

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.on('error', () => socket.destroy());
    if (req.url !== WS_PATH) return refuse('404 Not Found');
    if (!req.headers.origin || !options.origins.includes(req.headers.origin)) return refuse('403 Forbidden');
    wss.handleUpgrade(req, socket, head, (ws) => accept(ws));
  });

  function accept(ws: WebSocket): void {
    let greeted = false;
    const session = hub.connect(
      {
        send: (message) => {
          if (message.type === 'welcome') greeted = true;
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
        },
        close: (code, reason) => ws.close(code, reason),
      },
      options.roles,
    );
    const helloTimer = setTimeout(() => {
      if (!greeted) ws.terminate();
    }, HELLO_TIMEOUT_MS);

    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, isBinary) => {
      alive.add(ws);
      if (isBinary) ws.close(1003, 'text only');
      else session.receive(data.toString());
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(helloTimer);
      session.closed();
    });
  }

  // A phone that drops off Wi-Fi never closes its socket, so probe for it.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.delete(ws)) ws.terminate();
      else ws.ping();
    }
  }, HEARTBEAT_MS);
  server.on('close', () => clearInterval(heartbeat));
  return {
    disconnectAll: () => {
      for (const ws of wss.clients) ws.terminate();
    },
  };
}
