import * as exifr from "exifr";

const EXIF_HEADER_PROBE_BYTES = 262144;

export interface ParsedExifMetadata {
  camera: string | null;
  lens: string | null;
  focalLength: string | null;
  aperture: string | null;
  shutter: string | null;
  iso: string | null;
  capturedAt: string | null;
  colorSpace: string | null;
  gps: string | null;
  fallbackWidth: number | null;
  fallbackHeight: number | null;
  hasShootingData: boolean;
}

export const EMPTY_EXIF_METADATA: ParsedExifMetadata = {
  camera: null,
  lens: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  capturedAt: null,
  colorSpace: null,
  gps: null,
  fallbackWidth: null,
  fallbackHeight: null,
  hasShootingData: false,
};

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

// exifr 将无时区 EXIF 日期字符串按本地时区 new Date(y, m-1, d, h, min, s) 构造，不能用 toISOString() 以免发生 UTC 时差偏移
export function formatExifOrLocalDateTime(
  raw: unknown,
  includeSeconds = true
): string | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const datePart = `${raw.getFullYear()}-${pad2(raw.getMonth() + 1)}-${pad2(raw.getDate())}`;
    const timePart = includeSeconds
      ? `${pad2(raw.getHours())}:${pad2(raw.getMinutes())}:${pad2(raw.getSeconds())}`
      : `${pad2(raw.getHours())}:${pad2(raw.getMinutes())}`;
    return `${datePart} ${timePart}`;
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return formatExifOrLocalDateTime(new Date(raw), includeSeconds);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim().replace(/\0+$/g, "");
    if (!trimmed) return null;
    const exifMatch =
      /^(\d{4})[:/-](\d{2})[:/-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
        trimmed
      );
    if (exifMatch) {
      const [, y, mo, d, h, mi, s] = exifMatch;
      return includeSeconds
        ? `${y}-${mo}-${d} ${h}:${mi}:${s ?? "00"}`
        : `${y}-${mo}-${d} ${h}:${mi}`;
    }
    return trimmed;
  }
  return null;
}

function cleanText(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const cleaned = val.replace(/\0+$/g, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function toPositiveNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return val;
  }
  if (Array.isArray(val) && val.length > 0) {
    return toPositiveNumber(val[0]);
  }
  return null;
}

function formatCameraLabel(makeRaw: unknown, modelRaw: unknown): string | null {
  const make = cleanText(makeRaw);
  const model = cleanText(modelRaw);
  if (make && model) {
    if (model.toLowerCase().startsWith(make.toLowerCase())) {
      return model;
    }
    return `${make} ${model}`;
  }
  return model ?? make;
}

function formatLensLabel(
  lensMakeRaw: unknown,
  lensModelRaw: unknown
): string | null {
  const lensMake = cleanText(lensMakeRaw);
  const lensModel = cleanText(lensModelRaw);
  if (lensMake && lensModel) {
    if (lensModel.toLowerCase().startsWith(lensMake.toLowerCase())) {
      return lensModel;
    }
    return `${lensMake} ${lensModel}`;
  }
  return lensModel ?? lensMake;
}

function formatFocalLength(
  focalRaw: unknown,
  focal35Raw: unknown,
  isEn: boolean
): string | null {
  const focal = toPositiveNumber(focalRaw);
  const focal35 = toPositiveNumber(focal35Raw);
  if (focal !== null) {
    const base = `${Number(focal.toFixed(1))} mm`;
    if (focal35 !== null && Math.abs(focal35 - focal) >= 1) {
      return isEn
        ? `${base} (${Math.round(focal35)} mm eq.)`
        : `${base} (等效 ${Math.round(focal35)} mm)`;
    }
    return base;
  }
  if (focal35 !== null) {
    return `${Math.round(focal35)} mm`;
  }
  return null;
}

function formatAperture(fNumberRaw: unknown): string | null {
  const fNum = toPositiveNumber(fNumberRaw);
  if (fNum === null) return null;
  return `f/${Number(fNum.toFixed(1))}`;
}

function formatExposureTime(exposureRaw: unknown): string | null {
  const sec = toPositiveNumber(exposureRaw);
  if (sec === null) return null;
  if (sec >= 1) {
    return `${Number(sec.toFixed(2))} s`;
  }
  const denom = Math.round(1 / sec);
  if (denom >= 2) {
    return `1/${denom} s`;
  }
  return `${Number(sec.toFixed(3))} s`;
}

function formatIso(isoRaw: unknown): string | null {
  const iso = toPositiveNumber(isoRaw);
  if (iso === null) return null;
  return String(Math.round(iso));
}

function formatColorSpace(csRaw: unknown): string | null {
  if (typeof csRaw === "number") {
    if (csRaw === 1) return "sRGB";
    if (csRaw === 2) return "Adobe RGB";
    if (csRaw === 65535) return "Uncalibrated";
    return String(csRaw);
  }
  const text = cleanText(csRaw);
  if (!text) return null;
  if (text === "1") return "sRGB";
  return text;
}

function normalizeExifRecord(
  tags: Record<string, unknown> | null | undefined,
  isEn: boolean
): ParsedExifMetadata {
  if (!tags || typeof tags !== "object") {
    return EMPTY_EXIF_METADATA;
  }

  const camera = formatCameraLabel(tags.Make, tags.Model);
  const lens = formatLensLabel(tags.LensMake, tags.LensModel ?? tags.Lens);
  const focalLength = formatFocalLength(
    tags.FocalLength,
    tags.FocalLengthIn35mmFormat ?? tags.FocalLengthIn35mmFilm,
    isEn
  );
  const aperture = formatAperture(tags.FNumber);
  const shutter = formatExposureTime(tags.ExposureTime);
  const iso = formatIso(
    tags.ISO ?? tags.PhotographicSensitivity ?? tags.ISOSpeedRatings
  );
  const capturedAt = formatExifOrLocalDateTime(
    tags.DateTimeOriginal ?? tags.CreateDate ?? tags.ModifyDate,
    true
  );
  const colorSpace = formatColorSpace(tags.ColorSpace);

  const lat =
    typeof tags.latitude === "number" && Number.isFinite(tags.latitude)
      ? tags.latitude
      : null;
  const lon =
    typeof tags.longitude === "number" && Number.isFinite(tags.longitude)
      ? tags.longitude
      : null;
  const gps =
    lat !== null && lon !== null
      ? `${lat.toFixed(5)}, ${lon.toFixed(5)}`
      : null;

  const fallbackWidth = toPositiveNumber(
    tags.ExifImageWidth ?? tags.ImageWidth ?? tags.PixelXDimension
  );
  const fallbackHeight = toPositiveNumber(
    tags.ExifImageHeight ?? tags.ImageHeight ?? tags.PixelYDimension
  );

  const hasShootingData = Boolean(
    camera ||
      lens ||
      focalLength ||
      aperture ||
      shutter ||
      iso ||
      capturedAt ||
      colorSpace ||
      gps
  );

  return {
    camera,
    lens,
    focalLength,
    aperture,
    shutter,
    iso,
    capturedAt,
    colorSpace,
    gps,
    fallbackWidth: fallbackWidth ? Math.round(fallbackWidth) : null,
    fallbackHeight: fallbackHeight ? Math.round(fallbackHeight) : null,
    hasShootingData,
  };
}

const EXIFR_PARSE_OPTS = {
  tiff: true,
  ifd0: {},
  exif: true,
  gps: true,
  xmp: false,
  icc: false,
  iptc: false,
  translateKeys: true,
  translateValues: true,
  reviveValues: true,
};

export async function parseExifFromStreamUrl(params: {
  streamUrl: string;
  fileSize: number;
  isEn: boolean;
  signal?: AbortSignal;
}): Promise<ParsedExifMetadata> {
  const { streamUrl, fileSize, isEn, signal } = params;
  if (fileSize <= 0) return EMPTY_EXIF_METADATA;

  try {
    const endByte = Math.min(fileSize - 1, EXIF_HEADER_PROBE_BYTES - 1);
    const probeRes = await fetch(streamUrl, {
      headers: {
        Range: `bytes=0-${endByte}`,
      },
      signal,
    });
    if (!probeRes.ok) {
      return EMPTY_EXIF_METADATA;
    }
    const headerBuf = await probeRes.arrayBuffer();
    const parsedHeader = (await exifr.parse(
      headerBuf,
      EXIFR_PARSE_OPTS
    )) as Record<string, unknown> | null | undefined;
    const normalized = normalizeExifRecord(parsedHeader, isEn);

    if (normalized.hasShootingData || fileSize <= EXIF_HEADER_PROBE_BYTES) {
      return normalized;
    }

    const fallbackTags = (await exifr.parse(streamUrl, {
      ...EXIFR_PARSE_OPTS,
      firstChunkSize: 65536,
      chunkSize: 65536,
      chunkLimit: 8,
    })) as Record<string, unknown> | null | undefined;
    return normalizeExifRecord(fallbackTags, isEn);
  } catch {
    return EMPTY_EXIF_METADATA;
  }
}
