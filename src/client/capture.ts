export type QualityId = '720p30' | '1080p30' | '1080p60';

export interface Quality {
  width: number;
  height: number;
  frameRate: number;
  maxBitrate: number;
}

export const QUALITIES: Record<QualityId, Quality> = {
  '720p30': { width: 1280, height: 720, frameRate: 30, maxBitrate: 4_000_000 },
  '1080p30': { width: 1920, height: 1080, frameRate: 30, maxBitrate: 8_000_000 },
  '1080p60': { width: 1920, height: 1080, frameRate: 60, maxBitrate: 12_000_000 },
};

export function videoConstraints(quality: QualityId, deviceId: string | null): MediaTrackConstraints {
  const { width, height, frameRate } = QUALITIES[quality];
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
    width: { ideal: width },
    height: { ideal: height },
    frameRate: { ideal: frameRate },
  };
}

export async function openCamera(quality: QualityId, deviceId: string | null): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: videoConstraints(quality, deviceId),
  });
  const track = stream.getVideoTracks()[0];
  if (!track) throw new DOMException('No video track', 'NotFoundError');
  if ('contentHint' in track) track.contentHint = 'motion';
  return track;
}

export interface Lens {
  deviceId: string;
  label: string;
}

/** Only call after permission is granted. Before that, browsers hide labels and IDs. */
export async function listLenses(): Promise<Lens[]> {
  const devices = (await navigator.mediaDevices.enumerateDevices?.()) ?? [];
  const cameras = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
  const isFront = (d: MediaDeviceInfo) => {
    const facing = (d as Partial<InputDeviceInfo>).getCapabilities?.().facingMode;
    return facing?.length ? facing.includes('user') : /\bfront\b/i.test(d.label);
  };
  const back = cameras.filter((d) => !isFront(d));
  return (back.length ? back : cameras).map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

export function describeSettings({ width, height, frameRate }: MediaTrackSettings): string {
  const size = width && height ? `${width}×${height}` : 'Unknown size';
  return frameRate ? `${size} at ${Math.round(frameRate)} fps` : size;
}

export function describeCameraError(err: unknown): string {
  switch ((err as { name?: string } | null)?.name) {
    case 'NotAllowedError':
      return 'Safari is not allowed to use the camera. Tap the page menu in the address bar, open Website Settings, set Camera to Allow, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'That camera was not found. Try again, or pick another lens.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is busy. Close other apps that use it, then try again.';
    default:
      return `The camera could not start. ${err instanceof Error ? err.message : ''}`.trim();
  }
}
