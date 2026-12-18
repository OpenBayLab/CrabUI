import type { VibeMarqueeRect } from "@crabui/ui";

export const SUPPORTED_IMAGE_EXTENSIONS = new Set<string>([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
]);

export type RotationQuarterDeg = 0 | 90 | 180 | 270;

export interface ImageNormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageNaturalSize {
  width: number;
  height: number;
}

export function extractFileExtensionLower(filePathOrName: string): string {
  const base = filePathOrName.split("/").pop() ?? filePathOrName;
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx + 1).toLowerCase();
}

export function isSupportedImagePath(filePathOrName: string): boolean {
  return SUPPORTED_IMAGE_EXTENSIONS.has(
    extractFileExtensionLower(filePathOrName)
  );
}

export function extractImageFormatLabel(filePathOrName: string): string {
  const ext = extractFileExtensionLower(filePathOrName);
  if (ext === "jpg" || ext === "jpeg") return "JPEG";
  if (ext === "png") return "PNG";
  if (ext === "webp") return "WEBP";
  if (ext === "gif") return "GIF";
  if (ext === "bmp") return "BMP";
  return ext ? ext.toUpperCase() : "BITMAP";
}

export function extractParentDirectoryPath(fileRelPath: string): string | null {
  const clean = fileRelPath.replace(/\/+$/, "");
  const idx = clean.lastIndexOf("/");
  if (idx <= 0) return null;
  return clean.slice(0, idx);
}

export function nextClockwiseRotation(
  current: RotationQuarterDeg
): RotationQuarterDeg {
  return (((current + 90) % 360) as RotationQuarterDeg);
}

export function roundPct(value: number): number {
  const clamped = Math.max(0, Math.min(100, value));
  return Math.round(clamped * 100) / 100;
}

export function computeFittedImageFrame(params: {
  stageWidth: number;
  stageHeight: number;
  naturalWidth: number;
  naturalHeight: number;
  zoom: number;
  rotation: RotationQuarterDeg;
  fitWidth?: boolean;
}): {
  frameWidth: number;
  frameHeight: number;
  innerImgWidth: number;
  innerImgHeight: number;
} {
  const natW = Math.max(1, params.naturalWidth);
  const natH = Math.max(1, params.naturalHeight);
  const isOddQuarter = params.rotation === 90 || params.rotation === 270;
  const orientedNatW = isOddQuarter ? natH : natW;
  const orientedNatH = isOddQuarter ? natW : natH;

  const frameWidth = params.fitWidth
    ? Math.max(120, Math.round(params.stageWidth - 40))
    : Math.max(12, Math.round(orientedNatW * Math.max(0.1, params.zoom / 100)));
  const frameHeight = Math.max(
    12,
    Math.round(frameWidth * (orientedNatH / orientedNatW))
  );

  return {
    frameWidth,
    frameHeight,
    innerImgWidth: isOddQuarter ? frameHeight : frameWidth,
    innerImgHeight: isOddQuarter ? frameWidth : frameHeight,
  };
}

// CSS 顺时针旋转下屏幕包围盒局部百分比 (u_s, v_s) 到未旋转原图 (u_o, v_o) 的正交逆变换：
// 90° CW 时原图左上角旋至屏幕右上角，故 u_o = v_s, v_o = 100 - u_s；270° CW 时 u_o = 100 - v_s, v_o = u_s
export function inverseTransformScreenRectToOriginal(
  screenRect: VibeMarqueeRect,
  rotation: RotationQuarterDeg
): ImageNormalizedRect {
  const sLeft = Math.max(0, Math.min(100, screenRect.left));
  const sTop = Math.max(0, Math.min(100, screenRect.top));
  const sRight = Math.max(sLeft, Math.min(100, screenRect.left + screenRect.width));
  const sBottom = Math.max(sTop, Math.min(100, screenRect.top + screenRect.height));
  const sW = sRight - sLeft;
  const sH = sBottom - sTop;

  if (rotation === 90) {
    return {
      x: roundPct(sTop),
      y: roundPct(100 - sRight),
      w: roundPct(sH),
      h: roundPct(sW),
    };
  }
  if (rotation === 180) {
    return {
      x: roundPct(100 - sRight),
      y: roundPct(100 - sBottom),
      w: roundPct(sW),
      h: roundPct(sH),
    };
  }
  if (rotation === 270) {
    return {
      x: roundPct(100 - sBottom),
      y: roundPct(sLeft),
      w: roundPct(sH),
      h: roundPct(sW),
    };
  }
  return {
    x: roundPct(sLeft),
    y: roundPct(sTop),
    w: roundPct(sW),
    h: roundPct(sH),
  };
}

export function forwardTransformOriginalRectToScreen(
  origRect: ImageNormalizedRect,
  rotation: RotationQuarterDeg
): VibeMarqueeRect {
  const ox = Math.max(0, Math.min(100, origRect.x));
  const oy = Math.max(0, Math.min(100, origRect.y));
  const oRight = Math.max(ox, Math.min(100, origRect.x + origRect.w));
  const oBottom = Math.max(oy, Math.min(100, origRect.y + origRect.h));
  const ow = oRight - ox;
  const oh = oBottom - oy;

  if (rotation === 90) {
    return {
      left: roundPct(100 - oBottom),
      top: roundPct(ox),
      width: roundPct(oh),
      height: roundPct(ow),
    };
  }
  if (rotation === 180) {
    return {
      left: roundPct(100 - oRight),
      top: roundPct(100 - oBottom),
      width: roundPct(ow),
      height: roundPct(oh),
    };
  }
  if (rotation === 270) {
    return {
      left: roundPct(oy),
      top: roundPct(100 - oRight),
      width: roundPct(oh),
      height: roundPct(ow),
    };
  }
  return {
    left: roundPct(ox),
    top: roundPct(oy),
    width: roundPct(ow),
    height: roundPct(oh),
  };
}
