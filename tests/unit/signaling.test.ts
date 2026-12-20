import { beforeEach, describe, expect, it } from 'vitest';
import { Hub, type Role } from '../../src/server/signaling.ts';
import type { ServerMessage } from '../../src/shared/messages.ts';

const TOKEN = 'correct-token';
const LOOPBACK: ReadonlySet<Role> = new Set<Role>(['viewer', 'camera']);
const SDP = 'v=0\r\n';
const CONN = 'conn-0001';
const candidate = { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null };

let hub: Hub;
beforeEach(() => {
  hub = new Hub(TOKEN);
});

function connect(roles = LOOPBACK) {
  const sent: ServerMessage[] = [];
  let closed = false;
  const session = hub.connect(
    {
      send: (m) => sent.push(m),
      close: () => {
        closed = true;
        session.closed();
      },
    },
    roles,
  );
  return {
    sent,
    types: () => sent.map((m) => m.type),
    last: () => sent.at(-1),
    isClosed: () => closed,
    say: (m: object) => session.receive(JSON.stringify(m)),
    raw: (s: string) => session.receive(s),
    leave: () => session.closed(),
  };
}

const camera = (cameraId = 'camera-aa', takeover = true, token = TOKEN) => {
  const c = connect();
  c.say({ type: 'hello', role: 'camera', token, cameraId, takeover });
  return c;
};
const viewer = (viewerId = 'viewer-aa', needsOffer = true) => {
  const v = connect();
  v.say({ type: 'hello', role: 'viewer', viewerId, needsOffer });
  return v;
};

describe('joining', () => {
  it('rejects a camera with a wrong token', () => {
    const c = camera('camera-aa', true, 'wrong');
    expect(c.sent).toEqual([{ type: 'rejected', reason: 'bad-token' }]);
    expect(c.isClosed()).toBe(true);
  });

  it('rejects roles the listener does not serve', () => {
    const v = connect(new Set<Role>(['camera']));
    v.say({ type: 'hello', role: 'viewer', viewerId: 'viewer-aa', needsOffer: true });
    expect(v.sent).toEqual([{ type: 'rejected', reason: 'not-allowed' }]);
  });

  it('announces viewers whichever side joins first', () => {
    viewer('viewer-aa');
    const c = camera();
    viewer('viewer-bb');
    expect(c.sent).toEqual([
      { type: 'welcome' },
      { type: 'viewer-joined', viewerId: 'viewer-aa', needsOffer: true },
      { type: 'viewer-joined', viewerId: 'viewer-bb', needsOffer: true },
    ]);
  });

  it('refuses a third viewer without disturbing the others, then reuses a freed slot', () => {
    const c = camera();
    const a = viewer('viewer-aa');
    const b = viewer('viewer-bb');
    const third = viewer('viewer-cc');
    expect(third.last()).toEqual({ type: 'rejected', reason: 'viewers-full' });
    expect(a.isClosed() || b.isClosed()).toBe(false);
    a.leave();
    expect(c.last()).toEqual({ type: 'viewer-left', viewerId: 'viewer-aa' });
    expect(viewer('viewer-cc').last()).toEqual({ type: 'welcome' });
  });

  it('lets a viewer replace its own stale connection without announcing that it left', () => {
    const c = camera();
    const old = viewer('viewer-aa');
    viewer('viewer-aa', false);
    expect(old.isClosed()).toBe(true);
    expect(c.types()).toEqual(['welcome', 'viewer-joined', 'viewer-joined']);
  });
});

describe('camera takeover', () => {
  it('replaces the old camera when the user starts a new one', () => {
    const first = camera('camera-aa');
    const second = camera('camera-bb');
    expect(first.last()).toEqual({ type: 'replaced' });
    expect(first.isClosed()).toBe(true);
    expect(second.last()).toEqual({ type: 'welcome' });
    first.leave();
    viewer();
    expect(second.last()?.type).toBe('viewer-joined');
  });

  it('turns away a replaced camera that only reconnects', () => {
    const current = camera('camera-bb');
    const stale = camera('camera-aa', false);
    expect(stale.sent).toEqual([{ type: 'replaced' }]);
    expect(current.isClosed()).toBe(false);
  });

  it('lets the same camera reconnect over its stale connection', () => {
    camera('camera-aa');
    expect(camera('camera-aa', false).last()).toEqual({ type: 'welcome' });
  });
});

describe('relaying', () => {
  it('passes messages only between the camera and the addressed viewer', () => {
    const c = camera();
    const a = viewer('viewer-aa');
    const b = viewer('viewer-bb');
    c.say({ type: 'offer', viewerId: 'viewer-aa', connId: CONN, sdp: SDP });
    c.say({ type: 'camera-candidate', viewerId: 'viewer-aa', connId: CONN, candidate });
    expect(a.sent.slice(1)).toEqual([
      { type: 'offer', connId: CONN, sdp: SDP },
      { type: 'camera-candidate', connId: CONN, candidate },
    ]);
    expect(b.types()).toEqual(['welcome']);

    a.say({ type: 'answer', connId: CONN, sdp: SDP });
    expect(c.last()).toEqual({ type: 'answer', viewerId: 'viewer-aa', connId: CONN, sdp: SDP });
    b.say({ type: 'viewer-candidate', connId: CONN, candidate });
    expect(c.last()).toEqual({ type: 'viewer-candidate', viewerId: 'viewer-bb', connId: CONN, candidate });
  });

  it('remembers an offer request made while no camera is connected', () => {
    const v = viewer('viewer-aa', false);
    expect(camera('camera-aa').last()).toMatchObject({ type: 'viewer-joined', needsOffer: false });
    hub = new Hub(TOKEN);
    const w = viewer('viewer-aa', false);
    w.say({ type: 'request-offer', connId: null });
    expect(camera('camera-aa').last()).toMatchObject({ type: 'viewer-joined', needsOffer: true });
    expect(v.isClosed()).toBe(false);
  });

  it('passes the camera status to current and later viewers, and forgets it with the camera', () => {
    const status = { width: 1080, height: 1920, facing: 'front', mirror: true };
    const c = camera();
    const early = viewer('viewer-aa');
    c.say({ type: 'camera-status', status });
    expect(early.last()).toEqual({ type: 'camera-status', status });
    expect(viewer('viewer-bb').last()).toEqual({ type: 'camera-status', status });
    expect(hub.state).toEqual({ cameraConnected: true, cameraStatus: status, viewers: 2 });
    c.leave();
    expect(hub.state).toEqual({ cameraConnected: false, cameraStatus: null, viewers: 2 });
    const bad = camera();
    bad.say({ type: 'camera-status', status: { ...status, width: 1e9 } });
    expect(bad.last()).toEqual({ type: 'rejected', reason: 'bad-message' });
  });

  it('answers pings', () => {
    const c = camera();
    c.say({ type: 'ping' });
    expect(c.last()).toEqual({ type: 'pong' });
  });
});

describe('bad messages', () => {
  it.each([
    ['not JSON', '{'],
    ['an array', '[]'],
    ['an unknown type', '{"type":"shutdown"}'],
    ['a hello with a bad ID', JSON.stringify({ type: 'hello', role: 'viewer', viewerId: '../x', needsOffer: true })],
    ['a relay before the hello', JSON.stringify({ type: 'offer', viewerId: 'viewer-aa', connId: CONN, sdp: SDP })],
  ])('rejects %s', (_, text) => {
    const c = connect();
    c.raw(text);
    expect(c.last()).toEqual({ type: 'rejected', reason: 'bad-message' });
    expect(c.isClosed()).toBe(true);
  });

  it('rejects an oversized SDP, a bad candidate and a message from the wrong role', () => {
    for (const bad of [
      { type: 'answer', connId: CONN, sdp: 'v=0' + 'x'.repeat(50_000) },
      { type: 'viewer-candidate', connId: CONN, candidate: { candidate: 5 } },
      { type: 'offer', viewerId: 'viewer-aa', connId: CONN, sdp: SDP },
    ]) {
      const v = viewer();
      v.say(bad);
      expect(v.last()).toEqual({ type: 'rejected', reason: 'bad-message' });
    }
  });

  it('drops fields it does not know', () => {
    const c = camera();
    const v = viewer();
    c.say({ type: 'offer', viewerId: 'viewer-aa', connId: CONN, sdp: SDP, extra: 1 });
    expect(v.last()).toEqual({ type: 'offer', connId: CONN, sdp: SDP });
  });
});
