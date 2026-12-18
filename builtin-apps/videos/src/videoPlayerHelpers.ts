import type { VibeAnchorRect } from "@crabui/sdk";
import type { VibeMarqueeRect, VibeTimeRange } from "@crabui/ui";

export const PLAYBACK_SPEEDS = [0.5, 1.0, 1.5, 2.0] as const;

const SUPPORTED_VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov"]);

export interface VideoNormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenBoxBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function isSupportedVideoPath(filePath: string): boolean {
  const clean = filePath.split("?")[0]?.split("#")[0] ?? "";
  const dotIdx = clean.lastIndexOf(".");
  if (dotIdx < 0 || dotIdx === clean.length - 1) return false;
  const ext = clean.slice(dotIdx + 1).toLowerCase();
  return SUPPORTED_VIDEO_EXTENSIONS.has(ext);
}

export function formatPlaybackSpeed(speed: number): string {
  return Number.isInteger(speed) ? `${speed.toFixed(1)}x` : `${speed}x`;
}

export function roundMediaSec(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.max(0, Math.round(sec * 100) / 100);
}

export function roundPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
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

export function computeFittedVideoBox(params: {
  targetWidth: number;
  videoWidth: number;
  videoHeight: number;
}): { width: number; height: number } {
  const natW = params.videoWidth > 0 ? params.videoWidth : 16;
  const natH = params.videoHeight > 0 ? params.videoHeight : 9;
  const width = Math.max(120, Math.round(params.targetWidth));
  return {
    width,
    height: Math.max(68, Math.round(width * (natH / natW))),
  };
}

export function computeRenderedVideoContentRect(
  containerRect: ScreenBoxBounds,
  videoWidth: number,
  videoHeight: number
): ScreenBoxBounds {
  const cw = Math.max(1, containerRect.width);
  const ch = Math.max(1, containerRect.height);
  if (videoWidth <= 0 || videoHeight <= 0) {
    return {
      left: containerRect.left,
      top: containerRect.top,
      width: cw,
      height: ch,
    };
  }
  const scale = Math.min(cw / videoWidth, ch / videoHeight);
  const renderW = videoWidth * scale;
  const renderH = videoHeight * scale;
  return {
    left: containerRect.left + (cw - renderW) / 2,
    top: containerRect.top + (ch - renderH) / 2,
    width: Math.max(1, renderW),
    height: Math.max(1, renderH),
  };
}

export function clientDragToPercentRect(
  startClientX: number,
  startClientY: number,
  curClientX: number,
  curClientY: number,
  contentRect: ScreenBoxBounds
): VibeMarqueeRect {
  const toPctX = (cx: number) =>
    Math.max(
      0,
      Math.min(100, ((cx - contentRect.left) / contentRect.width) * 100)
    );
  const toPctY = (cy: number) =>
    Math.max(
      0,
      Math.min(100, ((cy - contentRect.top) / contentRect.height) * 100)
    );
  const x0 = toPctX(startClientX);
  const y0 = toPctY(startClientY);
  const x1 = toPctX(curClientX);
  const y1 = toPctY(curClientY);
  return {
    left: Math.min(x0, x1),
    top: Math.min(y0, y1),
    width: Math.abs(x1 - x0),
    height: Math.abs(y1 - y0),
  };
}

export function finalizeVideoFrameSelection(params: {
  startClientX: number;
  startClientY: number;
  endClientX: number;
  endClientY: number;
  contentRect: ScreenBoxBounds;
}): {
  isFullFrame: boolean;
  metaRect: VideoNormalizedRect;
  overlayRect: VibeMarqueeRect;
} {
  const raw = clientDragToPercentRect(
    params.startClientX,
    params.startClientY,
    params.endClientX,
    params.endClientY,
    params.contentRect
  );
  const dxPx = Math.abs(params.endClientX - params.startClientX);
  const dyPx = Math.abs(params.endClientY - params.startClientY);
  const isPointClick =
    (dxPx < 6 && dyPx < 6) || raw.width < 3 || raw.height < 3;

  if (isPointClick) {
    return {
      isFullFrame: true,
      metaRect: { x: 0, y: 0, w: 100, h: 100 },
      overlayRect: { left: 0, top: 0, width: 100, height: 100 },
    };
  }

  const x = roundPercent(raw.left);
  const y = roundPercent(raw.top);
  const w = Math.max(1, roundPercent(Math.min(100 - x, raw.width)));
  const h = Math.max(1, roundPercent(Math.min(100 - y, raw.height)));

  return {
    isFullFrame: false,
    metaRect: { x, y, w, h },
    overlayRect: { left: x, top: y, width: w, height: h },
  };
}

export function clampViewportAnchorRect(
  rawLeft: number,
  rawTop: number,
  rawWidth: number,
  rawHeight: number,
  boundsEl?: HTMLElement | null
): VibeAnchorRect {
  const vw =
    typeof window !== "undefined" ? Math.max(120, window.innerWidth) : 800;
  const vh =
    typeof window !== "undefined" ? Math.max(120, window.innerHeight) : 600;

  const boundsRect = boundsEl?.getBoundingClientRect();
  const minX = boundsRect ? Math.max(4, boundsRect.left) : 4;
  const minY = boundsRect ? Math.max(4, boundsRect.top) : 4;
  const maxX = boundsRect ? Math.min(vw - 4, boundsRect.right) : vw - 4;
  const maxY = boundsRect ? Math.min(vh - 4, boundsRect.bottom) : vh - 4;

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

export function computeFrameAnchorRect(
  overlayRect: VibeMarqueeRect,
  contentRect: ScreenBoxBounds,
  stageEl: HTMLElement | null
): VibeAnchorRect {
  const rawLeft =
    contentRect.left + (overlayRect.left / 100) * contentRect.width;
  const rawTop =
    contentRect.top + (overlayRect.top / 100) * contentRect.height;
  const rawWidth = (overlayRect.width / 100) * contentRect.width;
  const rawHeight = (overlayRect.height / 100) * contentRect.height;
  return clampViewportAnchorRect(rawLeft, rawTop, rawWidth, rawHeight, stageEl);
}

export function computeTimelineRangeAnchorRect(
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
    trackRect.height,
    null
  );
}

export function describeVideoMediaError(
  errorCode: number | undefined,
  detailMessage: string | undefined,
  isEn: boolean
): string {
  const suffix = detailMessage?.trim() ? ` (${detailMessage.trim()})` : "";
  switch (errorCode) {
    case 4:
      return isEn
        ? `Unsupported video codec or container format (MEDIA_ERR_SRC_NOT_SUPPORTED). Current browser cannot decode this video stream.${suffix}`
        : `当前浏览器不支持该视频编码格式或容器流（MEDIA_ERR_SRC_NOT_SUPPORTED），无法解码回放。${suffix}`;
    case 3:
      return isEn
        ? `Failed to decode video stream (MEDIA_ERR_DECODE). The video codec may be unsupported or the file is corrupted.${suffix}`
        : `视频字节流解码失败（MEDIA_ERR_DECODE），编码格式不受当前浏览器支持或媒体文件已损坏。${suffix}`;
    case 2:
      return isEn
        ? `Network or stream range transport interrupted while reading video (MEDIA_ERR_NETWORK).${suffix}`
        : `读取本地视频流时传输中断（MEDIA_ERR_NETWORK）。${suffix}`;
    case 1:
      return isEn
        ? `Video loading was aborted before playback could initialize (MEDIA_ERR_ABORTED).${suffix}`
        : `视频加载在初始化完成前被中止（MEDIA_ERR_ABORTED）。${suffix}`;
    case 0:
      return isEn
        ? "No decodable video track found in this media container (unsupported video codec or audio-only stream)."
        : "未检测到可解码的视频画面轨道（可能使用了当前浏览器不支持的视频编码或仅含纯音频轨）。";
    default:
      return isEn
        ? `Browser failed to load or decode this video stream.${suffix}`
        : `浏览器无法加载或解码该视频流，文件可能已损坏或编码格式不受支持。${suffix}`;
  }
}
