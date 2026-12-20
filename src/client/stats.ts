export interface StatsSnapshot {
  timestamp: number;
  width: number;
  height: number;
  fps: number;
  framesDecoded: number;
  bytesReceived: number;
  packetsReceived: number;
  packetsLost: number;
  codec: string;
  roundTripMs: number | null;
}

type Entry = Record<string, unknown> & { type: string; id: string };
const num = (v: unknown) => (typeof v === 'number' ? v : 0);

/** Reads the numbers we show from getStats(). Returns null before any video statistics exist. */
export function readStats(report: { forEach(cb: (entry: Entry) => void): void }): StatsSnapshot | null {
  const entries = new Map<string, Entry>();
  report.forEach((e) => entries.set(e.id, e));
  const all = [...entries.values()];
  const inbound = all.find((e) => e.type === 'inbound-rtp' && e.kind === 'video');
  if (!inbound) return null;

  const transport = all.find((e) => e.type === 'transport' && e.selectedCandidatePairId);
  const pair =
    entries.get(String(transport?.selectedCandidatePairId)) ??
    all.find((e) => e.type === 'candidate-pair' && e.nominated === true && e.state === 'succeeded');
  const codec = entries.get(String(inbound.codecId))?.mimeType;

  return {
    timestamp: num(inbound.timestamp),
    width: num(inbound.frameWidth),
    height: num(inbound.frameHeight),
    fps: num(inbound.framesPerSecond),
    framesDecoded: num(inbound.framesDecoded),
    bytesReceived: num(inbound.bytesReceived),
    packetsReceived: num(inbound.packetsReceived),
    packetsLost: num(inbound.packetsLost),
    codec: typeof codec === 'string' ? codec.replace('video/', '') : '?',
    roundTripMs: typeof pair?.currentRoundTripTime === 'number' ? pair.currentRoundTripTime * 1000 : null,
  };
}

/** Bitrate and loss cover the time between the two snapshots. */
export function formatStats(now: StatsSnapshot, before: StatsSnapshot | null): string {
  const seconds = before ? (now.timestamp - before.timestamp) / 1000 : 0;
  const mbps = before && seconds > 0 ? ((now.bytesReceived - before.bytesReceived) * 8) / seconds / 1e6 : 0;
  const lost = Math.max(0, now.packetsLost - (before?.packetsLost ?? 0));
  const received = Math.max(0, now.packetsReceived - (before?.packetsReceived ?? 0));
  const loss = lost + received > 0 ? (lost / (lost + received)) * 100 : 0;
  return [
    `${now.width}×${now.height}  ${Math.round(now.fps)} fps`,
    `${mbps.toFixed(1)} Mbps  ${now.codec}`,
    `loss ${loss.toFixed(1)}%  (${now.packetsLost} total)`,
    `round trip ${now.roundTripMs === null ? '?' : `${now.roundTripMs.toFixed(0)} ms`}`,
  ].join('\n');
}
