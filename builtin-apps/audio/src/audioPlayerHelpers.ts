import type { VibeAnchorRect } from "@crabui/sdk";
import type { VibeTimeRange } from "@crabui/ui";

export const PLAYBACK_SPEEDS = [0.5, 1.0, 1.5, 2.0] as const;

export const REAL_WAVEFORM_MAX_BYTES = 32 * 1024 * 1024;

export const FLAT_PLACEHOLDER_PEAKS: number[] = Array.from(
  { length: 240 },
  () => 0.36
);

const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "ogg",
  "m4a",
  "flac",
]);

export interface ScreenBoxBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function extractAudioExtension(filePath: string): string {
  const clean = filePath.split("?")[0]?.split("#")[0] ?? "";
  const dotIdx = clean.lastIndexOf(".");
  if (dotIdx < 0 || dotIdx === clean.length - 1) return "";
  return clean.slice(dotIdx + 1).toLowerCase();
}

export function isSupportedAudioPath(filePath: string): boolean {
  return SUPPORTED_AUDIO_EXTENSIONS.has(extractAudioExtension(filePath));
}

export function getAudioFormatShortLabel(filePath: string): string {
  const ext = extractAudioExtension(filePath);
  switch (ext) {
    case "mp3":
      return "MP3";
    case "wav":
      return "WAV";
    case "ogg":
      return "OGG";
    case "m4a":
      return "M4A";
    case "flac":
      return "FLAC";
    default:
      return ext ? ext.toUpperCase() : "AUDIO";
  }
}

export function formatAudioChannelsLabel(
  channels: number | null,
  isEn: boolean
): string | null {
  if (!channels || channels <= 0) return null;
  if (channels === 1) return isEn ? "Mono" : "单声道";
  if (channels === 2) return isEn ? "Stereo" : "立体声";
  return isEn ? `${channels} Channels` : `${channels} 声道`;
}

export function estimateBitrateKbpsLabel(
  sizeBytes: number,
  durationSec: number
): string | null {
  if (
    !Number.isFinite(sizeBytes) ||
    sizeBytes <= 0 ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    return null;
  }
  const kbps = Math.max(1, Math.round((sizeBytes * 8) / durationSec / 1000));
  return `${kbps} kbps`;
}

export function formatPlaybackSpeed(speed: number): string {
  return Number.isInteger(speed) ? `${speed.toFixed(1)}x` : `${speed}x`;
}

export function roundMediaSec(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.max(0, Math.round(sec * 100) / 100);
}

export function systemVolumeToMediaState(sysVolume: number): {
  volume: number;
  muted: boolean;
  percent: number;
} {
  const pct = Number.isFinite(sysVolume)
    ? Math.max(0, Math.min(100, Math.round(sysVolume)))
    : 76;
  return {
    volume: pct / 100,
    muted: pct <= 0,
    percent: pct,
  };
}

export function clampViewportAnchorRect(
  rawLeft: number,
  rawTop: number,
  rawWidth: number,
  rawHeight: number
): VibeAnchorRect {
  const vw =
    typeof window !== "undefined" ? Math.max(120, window.innerWidth) : 800;
  const vh =
    typeof window !== "undefined" ? Math.max(120, window.innerHeight) : 600;

  const minX = 4;
  const minY = 4;
  const maxX = vw - 4;
  const maxY = vh - 4;

  const left = Math.max(minX, Math.min(maxX - 18, rawLeft));
  const top = Math.max(minY, Math.min(maxY - 18, rawTop));
  const right = Math.max(
    left + 18,
    Math.min(maxX, rawLeft + Math.max(18, rawWidth))
  );
  const bottom = Math.max(
    top + 18,
    Math.min(maxY, rawTop + Math.max(18, rawHeight))
  );

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
  };
}

export function computeWaveformRangeAnchorRect(
  range: VibeTimeRange,
  durationSec: number,
  trackRect: ScreenBoxBounds
): VibeAnchorRect {
  const safeDur = Math.max(0.01, durationSec);
  const startRatio = Math.max(0, Math.min(1, range.startSec / safeDur));
  const endRatio = Math.max(startRatio, Math.min(1, range.endSec / safeDur));
  const rawLeft = trackRect.left + startRatio * trackRect.width;
  const rawWidth = Math.max(20, (endRatio - startRatio) * trackRect.width);
  return clampViewportAnchorRect(
    rawLeft,
    trackRect.top,
    rawWidth,
    trackRect.height
  );
}

export function describeAudioMediaError(
  errorCode: number | undefined,
  detailMessage: string | undefined,
  isEn: boolean
): string {
  const suffix = detailMessage?.trim() ? ` (${detailMessage.trim()})` : "";
  switch (errorCode) {
    case 4:
      return isEn
        ? `Unsupported audio codec or corrupted container (MEDIA_ERR_SRC_NOT_SUPPORTED).${suffix}`
        : `当前浏览器无法解码该音频编码或容器头已损坏（MEDIA_ERR_SRC_NOT_SUPPORTED）。${suffix}`;
    case 3:
      return isEn
        ? `Failed to decode audio stream (MEDIA_ERR_DECODE). The audio file may be corrupted or use an unsupported codec.${suffix}`
        : `音频字节流解码失败（MEDIA_ERR_DECODE），文件可能已损坏或编码不受支持。${suffix}`;
    case 2:
      return isEn
        ? `Audio stream transport interrupted (MEDIA_ERR_NETWORK).${suffix}`
        : `读取本地音频流时传输中断（MEDIA_ERR_NETWORK）。${suffix}`;
    case 1:
      return isEn
        ? `Audio loading was aborted before initialization completed (MEDIA_ERR_ABORTED).${suffix}`
        : `音频加载在初始化完成前被中止（MEDIA_ERR_ABORTED）。${suffix}`;
    default:
      return isEn
        ? `Failed to load or decode this audio file. The file may be corrupted or unsupported.${suffix}`
        : `无法加载或解码该音频文件，文件可能已损坏或编码格式不受支持。${suffix}`;
  }
}
