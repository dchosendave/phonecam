import { orientationOf, type Facing } from '../shared/messages.ts';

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

/** Which camera to open: an exact lens, or whichever one the phone prefers on that side. */
export interface CameraChoice {
  facing: Facing;
  deviceId: string | null;
}

export function videoConstraints(quality: QualityId, { facing, deviceId }: CameraChoice): MediaTrackConstraints {
  const { width, height, frameRate } = QUALITIES[quality];
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing === 'front' ? 'user' : 'environment' } }),
    width: { ideal: width },
    height: { ideal: height },
    frameRate: { ideal: frameRate },
  };
}

export async function openCamera(quality: QualityId, choice: CameraChoice): Promise<MediaStreamTrack> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: videoConstraints(quality, choice),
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

/** Lists the lenses on one side of the phone. Only call after permission is granted. Before that, browsers hide labels and IDs. */
export async function listLenses(facing: Facing): Promise<Lens[]> {
  const devices = (await navigator.mediaDevices.enumerateDevices?.()) ?? [];
  const cameras = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
  const isFront = (d: MediaDeviceInfo) => {
    const facing = (d as Partial<InputDeviceInfo>).getCapabilities?.().facingMode;
    return facing?.length ? facing.includes('user') : /\bfront\b/i.test(d.label);
  };
  const side = cameras.filter((d) => isFront(d) === (facing === 'front'));
  return (side.length ? side : cameras).map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

export function describeVideo(width: number, height: number, frameRate: number | undefined): string {
  if (!width || !height) return '';
  const name = orientationOf({ width, height }) === 'portrait' ? 'Portrait' : 'Landscape';
  return `${name} ${width}×${height}${frameRate ? ` at ${Math.round(frameRate)} fps` : ''}`;
}

export function describeCameraError(err: unknown, installed = false): string {
  switch ((err as { name?: string } | null)?.name) {
    case 'NotAllowedError':
      if (installed) return 'PhoneCam is not allowed to use the camera. Close the app, open it again, then choose Allow.';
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
