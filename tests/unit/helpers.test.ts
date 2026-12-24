import { mkdtempSync, rmSync } from 'node:fs';
import os, { type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { cameraState, type CameraFacts } from '../../src/client/camera-state.ts';
import { describeCameraError, describeVideo, lensName } from '../../src/client/capture.ts';
import { RemoteCandidates, preferH264 } from '../../src/client/rtc.ts';
import { formatStats, readStats } from '../../src/client/stats.ts';
import { loadConfig, loadToken } from '../../src/server/config.ts';
import { listLanAddresses } from '../../src/server/network.ts';
import { backoffDelay } from '../../src/shared/backoff.ts';

it('backs off exponentially up to 5 seconds', () => {
  const full = () => 1;
  expect([0, 1, 2, 3, 4, 5, 500].map((n) => backoffDelay(n, full))).toEqual([250, 500, 1000, 2000, 4000, 5000, 5000]);
  expect(backoffDelay(5, () => 0)).toBe(3750);
});

it('holds candidates until the remote description is set', () => {
  const addIceCandidate = vi.fn(() => Promise.resolve());
  const c = (candidate: string) => ({ candidate, sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null });
  const queue = new RemoteCandidates({ addIceCandidate });
  queue.add(c('a'));
  queue.add(c('b'));
  expect(addIceCandidate).not.toHaveBeenCalled();
  queue.remoteDescriptionSet();
  queue.add(c('c'));
  expect(addIceCandidate.mock.calls.flat()).toEqual([c('a'), c('b'), c('c')]);
});

it('prefers H.264 and keeps the other codecs', () => {
  const codecs = ['video/VP8', 'video/H264', 'video/rtx', 'video/H264'].map((mimeType) => ({ mimeType }));
  expect(preferH264(codecs).map((c) => c.mimeType)).toEqual(['video/H264', 'video/H264', 'video/VP8', 'video/rtx']);
});

it('picks the real network adapter over virtual ones', () => {
  const ipv4 = (address: string, internal = false) => [{ family: 'IPv4', address, internal } as NetworkInterfaceInfo];
  const found = listLanAddresses({
    'vEthernet (Default Switch)': ipv4('172.30.208.1'),
    Tailscale: ipv4('100.90.1.2'),
    'Ethernet 2': ipv4('169.254.106.50'),
    'Wi-Fi': ipv4('192.168.100.216'),
    'Loopback Pseudo-Interface 1': ipv4('127.0.0.1', true),
  });
  expect(found[0]).toEqual({ name: 'Wi-Fi', address: '192.168.100.216' });
  expect(found.map((f) => f.address)).not.toContain('169.254.106.50');
  expect(found).toHaveLength(3);
});

it('validates settings from the environment', () => {
  expect(loadConfig({})).toMatchObject({ httpsPort: 8443, httpPort: 8080, dev: false, hostIp: undefined });
  expect(() => loadConfig({ HOST_IP: 'example.com' })).toThrow('HOST_IP');
  expect(() => loadConfig({ HTTP_PORT: '99999' })).toThrow('HTTP_PORT');
});

it('creates the pairing token once', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'phonecam-'));
  try {
    const token = loadToken(path.join(dir, 'nested'));
    expect(token).toMatch(/^[\w-]{32}$/);
    expect(loadToken(path.join(dir, 'nested'))).toBe(token);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it('shows one clear camera state', () => {
  const base: CameraFacts = {
    running: true,
    replaced: false,
    error: null,
    needsResume: false,
    signaling: true,
    liveViewers: 0,
  };
  expect(cameraState({ ...base, running: false })).toBe('idle');
  expect(cameraState(base)).toBe('waiting');
  expect(cameraState({ ...base, signaling: false })).toBe('reconnecting');
  expect(cameraState({ ...base, liveViewers: 1 })).toBe('live');
  expect(cameraState({ ...base, liveViewers: 1, needsResume: true })).toBe('resume');
  expect(cameraState({ ...base, running: false, replaced: true })).toBe('replaced');
  expect(cameraState({ ...base, running: false, error: 'x' })).toBe('error');
});

it('describes settings and errors in plain words', () => {
  expect(describeVideo(1920, 1080, 29.97)).toBe('Landscape 1920×1080 at 30 fps');
  expect(describeVideo(1080, 1920, undefined)).toBe('Portrait 1080×1920');
  expect(describeVideo(0, 0, 30)).toBe('');
  expect(describeCameraError(new DOMException('', 'NotAllowedError'))).toContain('Website Settings');
  expect(describeCameraError(new DOMException('', 'NotAllowedError'), false, true)).toContain('Permissions');
  expect(describeCameraError(new Error('odd'))).toContain('odd');
});

it('reads and formats viewer statistics', () => {
  const at = (timestamp: number, bytesReceived: number, packetsReceived: number, packetsLost: number) =>
    readStats([
      { id: 'in', type: 'inbound-rtp', kind: 'video', codecId: 'c', timestamp, bytesReceived, packetsReceived, packetsLost, frameWidth: 1920, frameHeight: 1080, framesPerSecond: 30 },
      { id: 'c', type: 'codec', mimeType: 'video/H264' },
      { id: 't', type: 'transport', selectedCandidatePairId: 'p' },
      { id: 'p', type: 'candidate-pair', currentRoundTripTime: 0.004 },
    ])!;
  expect(formatStats(at(2000, 1_000_000, 190, 10), at(1000, 0, 100, 0))).toBe(
    ['1920×1080  30 fps', '8.0 Mbps  H264', 'loss 10.0%  (10 total)', 'round trip 4 ms'].join('\n'),
  );
  expect(readStats([])).toBeNull();
});

it('gives Android cameras readable names and keeps the iPhone ones', () => {
  expect(lensName('camera2 0, facing back', 'back', 0, 2)).toBe('Back camera 1');
  expect(lensName('camera2 1, facing front', 'front', 0, 1)).toBe('Front camera');
  expect(lensName('Back Ultra Wide Camera', 'back', 1, 3)).toBe('Back Ultra Wide Camera');
  expect(lensName('', 'back', 1, 2)).toBe('Camera 2');
});
