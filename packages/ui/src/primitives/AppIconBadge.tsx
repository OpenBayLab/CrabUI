import React from "react";
import {
  ArrowSquareOut,
  Article,
  BezierCurve,
  Cube,
  FileCode,
  FilePdf,
  FileText,
  FilmSlate,
  FolderOpen,
  Globe,
  ImageSquare,
  PresentationChart,
  Table,
  Waveform,
} from "@phosphor-icons/react";
import { useTheme } from "../theme/themeTokens";
import { buildSuperellipsePath } from "../utils/superellipse";

export type BuiltinAppId =
  | "agent-chat"
  | "files"
  | "docs"
  | "pdf"
  | "slides"
  | "sheets"
  | "vector"
  | "model-3d"
  | "web"
  | "editor"
  | "images"
  | "videos"
  | "audio"
  | "settings";

export type AppId = BuiltinAppId | (string & {});

const BUILTIN_APP_ID_SET = new Set<string>([
  "agent-chat",
  "files",
  "docs",
  "pdf",
  "slides",
  "sheets",
  "vector",
  "model-3d",
  "web",
  "editor",
  "images",
  "videos",
  "audio",
  "settings",
]);

export function isBuiltinAppId(appId: string): appId is BuiltinAppId {
  return BUILTIN_APP_ID_SET.has(appId);
}

export type FileVisualKind =
  | "shortcut"
  | "folder"
  | "image"
  | "video"
  | "audio"
  | "code"
  | "doc"
  | "word"
  | "pdf"
  | "slide"
  | "sheet"
  | "canvas"
  | "model3d"
  | "html";

const SHORTCUT_BADGE_PATH = buildSuperellipsePath(18, 18, 5.6, 4.2, 1);

function ShortcutCornerBadge({
  badgeSize,
  badgeOffset,
}: {
  badgeSize: number;
  badgeOffset: number;
}) {
  const theme = useTheme();
  return (
    <svg
      data-shortcut-badge="true"
      width={badgeSize}
      height={badgeSize}
      viewBox="0 0 20 20"
      aria-hidden="true"
      style={{
        position: "absolute",
        left: badgeOffset,
        bottom: badgeOffset,
        display: "block",
        pointerEvents: "none",
        filter: theme.isDarkText
          ? "drop-shadow(0 2px 4px rgba(15, 23, 42, 0.22))"
          : "drop-shadow(0 2px 5px rgba(0, 0, 0, 0.55))",
      }}
    >
      <path
        d={SHORTCUT_BADGE_PATH}
        fill={theme.isDarkText ? "#FFFFFF" : "#1B1F28"}
        stroke={theme.isDarkText ? "#CBD5E1" : "#5B6478"}
        strokeWidth="1.35"
      />
      <path
        d="M 6.1 14.1 C 6.0 10.3 8.0 8.0 13.3 6.6"
        fill="none"
        stroke={theme.isDarkText ? "#181B22" : "#F4F6FB"}
        strokeWidth="2.05"
        strokeLinecap="round"
      />
      <path
        d="M 9.6 5.4 L 13.8 6.4 L 12.2 10.4"
        fill="none"
        stroke={theme.isDarkText ? "#181B22" : "#F4F6FB"}
        strokeWidth="2.05"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FileKindIcon({
  kind,
  size = 16,
  folderColor,
  shortcut = false,
}: {
  kind: FileVisualKind;
  size?: number;
  folderColor?: string;
  shortcut?: boolean;
}) {
  const theme = useTheme();
  const iconNode = (() => {
    if (kind === "shortcut") {
      return (
        <ArrowSquareOut
          size={size}
          weight="duotone"
          color={theme.accentCoral}
          aria-hidden="true"
        />
      );
    }
    if (kind === "folder") {
      return (
        <FolderOpen
          size={size}
          weight="duotone"
          color={folderColor ?? theme.accentCoral}
          aria-hidden="true"
        />
      );
    }
    if (kind === "word") {
      return <Article size={size} weight="duotone" color="#2563EB" aria-hidden="true" />;
    }
    if (kind === "pdf") {
      return <FilePdf size={size} weight="duotone" color="#DC2626" aria-hidden="true" />;
    }
    if (kind === "slide") {
      return <PresentationChart size={size} weight="duotone" color="#EA580C" aria-hidden="true" />;
    }
    if (kind === "sheet") {
      return <Table size={size} weight="duotone" color="#059669" aria-hidden="true" />;
    }
    if (kind === "canvas") {
      return <BezierCurve size={size} weight="duotone" color="#0284C7" aria-hidden="true" />;
    }
    if (kind === "model3d") {
      return <Cube size={size} weight="duotone" color="#7C3AED" aria-hidden="true" />;
    }
    if (kind === "html") {
      return <Globe size={size} weight="duotone" color="#0D9488" aria-hidden="true" />;
    }
    if (kind === "image") {
      return (
        <ImageSquare size={size} weight="duotone" color={theme.iconEmerald} aria-hidden="true" />
      );
    }
    if (kind === "video") {
      return <FilmSlate size={size} weight="duotone" color="#E11D48" aria-hidden="true" />;
    }
    if (kind === "audio") {
      return <Waveform size={size} weight="bold" color="#4F46E5" aria-hidden="true" />;
    }
    if (kind === "code") {
      return <FileCode size={size} weight="duotone" color={theme.iconBlue} aria-hidden="true" />;
    }
    return <FileText size={size} weight="duotone" color={theme.iconBlue} aria-hidden="true" />;
  })();

  if (!shortcut) return iconNode;

  const badgeSize = Math.max(10, Math.round(size * 0.56));
  return (
    <div
      aria-hidden="true"
      style={{
        position: "relative",
        width: size,
        height: size,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      {iconNode}
      <ShortcutCornerBadge badgeSize={badgeSize} badgeOffset={-2} />
    </div>
  );
}

const DOC_BADGE_SPEC: Record<
  Exclude<FileVisualKind, "folder" | "shortcut">,
  { tag: string; color: string; soft: string }
> = {
  word: { tag: "DOCX", color: "#2563EB", soft: "#DBEAFE" },
  pdf: { tag: "PDF", color: "#DC2626", soft: "#FEE2E2" },
  slide: { tag: "PPTX", color: "#EA580C", soft: "#FFEDD5" },
  sheet: { tag: "XLSX", color: "#059669", soft: "#D1FAE5" },
  canvas: { tag: "FIG", color: "#0284C7", soft: "#E0F2FE" },
  model3d: { tag: "GLB", color: "#7C3AED", soft: "#EDE9FE" },
  html: { tag: "HTML", color: "#0D9488", soft: "#CCFBF1" },
  image: { tag: "PNG", color: "#0D9488", soft: "#CCFBF1" },
  video: { tag: "MP4", color: "#E11D48", soft: "#FFE4E6" },
  audio: { tag: "MP3", color: "#4F46E5", soft: "#E0E7FF" },
  code: { tag: "CODE", color: "#3B82F6", soft: "#DBEAFE" },
  doc: { tag: "MD", color: "#475569", soft: "#E2E8F0" },
};

export function DesktopFsIcon({
  kind,
  shortcut = false,
}: {
  kind: Exclude<FileVisualKind, "shortcut">;
  shortcut?: boolean;
}) {
  const theme = useTheme();
  const shadow = theme.isDarkText
    ? "drop-shadow(0 5px 10px rgba(15, 23, 42, 0.16))"
    : "drop-shadow(0 6px 13px rgba(0, 0, 0, 0.5))";

  let svgNode: React.ReactElement;
  if (kind === "folder") {
    svgNode = (
      <svg
        width={58}
        height={58}
        viewBox="0 0 64 64"
        aria-hidden="true"
        style={{ display: "block", flexShrink: 0, filter: shadow }}
      >
        <path
          d="M 6 16 A 5 5 0 0 1 11 11 L 24 11 C 26.5 11 28 12.2 29.6 14.4 L 31.6 17 L 53 17 A 5 5 0 0 1 58 22 L 58 50 A 5.5 5.5 0 0 1 52.5 55.5 L 11.5 55.5 A 5.5 5.5 0 0 1 6 50 Z"
          fill="#3898EC"
        />
        <rect
          x="11"
          y="19"
          width="42"
          height="14"
          rx="2.5"
          fill="#FFFFFF"
          fillOpacity="0.92"
        />
        <path
          d="M 5.5 25.5 A 4.8 4.8 0 0 1 10.3 21 L 53.7 21 A 4.8 4.8 0 0 1 58.5 25.5 L 57.2 50.5 A 5.2 5.2 0 0 1 52 55.5 L 12 55.5 A 5.2 5.2 0 0 1 6.8 50.5 Z"
          fill="#5CB8FF"
        />
        <path
          d="M 6 25.5 L 58 25.5"
          stroke="#BAE3FF"
          strokeWidth="1.4"
          strokeOpacity="0.85"
        />
      </svg>
    );
  } else {
    const spec = DOC_BADGE_SPEC[kind];
    const paperFill = theme.isDarkText ? "#FFFFFF" : "#F3F5FA";
    const paperStroke = theme.isDarkText ? "#CBD5E1" : "#94A3B8";
    const foldFill = theme.isDarkText ? "#E2E8F0" : "#CBD5E1";

    svgNode = (
      <svg
        width={58}
        height={58}
        viewBox="0 0 64 64"
        aria-hidden="true"
        style={{ display: "block", flexShrink: 0, filter: shadow }}
      >
        <path
          d="M 17 6 L 40 6 L 51 17 L 51 54 A 4 4 0 0 1 47 58 L 17 58 A 4 4 0 0 1 13 54 L 13 10 A 4 4 0 0 1 17 6 Z"
          fill={paperFill}
          stroke={paperStroke}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M 40 6 L 40 14 A 3 3 0 0 0 43 17 L 51 17 Z"
          fill={foldFill}
          stroke={paperStroke}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <rect x="19" y="21" width="26" height="14" rx="3" fill={spec.soft} />
        <rect x="22" y="25" width="13" height="2.4" rx="1.2" fill={spec.color} />
        <rect
          x="22"
          y="29.5"
          width="19"
          height="2.2"
          rx="1.1"
          fill={spec.color}
          fillOpacity="0.55"
        />
        <rect x="17" y="40" width="30" height="12.5" rx="3.2" fill={spec.color} />
        <text
          x="32"
          y="49.1"
          textAnchor="middle"
          fontFamily="var(--crabui-font-sans)"
          fontSize="8.2"
          fontWeight="900"
          letterSpacing="0.4"
          fill="#FFFFFF"
        >
          {spec.tag}
        </text>
      </svg>
    );
  }

  if (!shortcut) return svgNode;

  return (
    <div
      aria-hidden="true"
      style={{
        position: "relative",
        width: 58,
        height: 58,
        flexShrink: 0,
      }}
    >
      {svgNode}
      <ShortcutCornerBadge badgeSize={19} badgeOffset={-2.5} />
    </div>
  );
}

export function AppIconBadge({
  appId,
  variant = "desktop",
  shortcut = false,
  iconSrc,
}: {
  appId: AppId;
  variant?: "desktop" | "list" | "fm-grid" | "start" | "taskbar";
  shortcut?: boolean;
  iconSrc?: string;
}) {
  const theme = useTheme();
  const boxSize =
    variant === "desktop"
      ? 58
      : variant === "list"
        ? 42
        : variant === "fm-grid"
          ? 38
          : variant === "start"
            ? 44
            : 22;

  const resolvedSrc =
    iconSrc ??
    (isBuiltinAppId(appId)
      ? `./app-icons/${appId}-${theme.id}.svg`
      : `./crabui-app-icons/${appId}/${theme.id}.svg`);

  const imgNode = (
    <img
      src={resolvedSrc}
      alt=""
      aria-hidden="true"
      width={boxSize}
      height={boxSize}
      draggable={false}
      style={{
        width: boxSize,
        height: boxSize,
        display: "block",
        flexShrink: 0,
        filter:
          variant === "desktop"
            ? theme.isDarkText
              ? "drop-shadow(0 5px 10px rgba(24, 32, 48, 0.12))"
              : "drop-shadow(0 6px 12px rgba(0, 0, 0, 0.42))"
            : undefined,
      }}
    />
  );

  if (!shortcut) return imgNode;

  const badgeSize =
    variant === "desktop"
      ? 19
      : variant === "list" || variant === "fm-grid"
        ? 15
        : variant === "start"
          ? 14
          : 11;
  const badgeOffset = variant === "taskbar" ? -2 : -2.5;

  return (
    <div
      aria-hidden="true"
      style={{
        position: "relative",
        width: boxSize,
        height: boxSize,
        flexShrink: 0,
      }}
    >
      {imgNode}
      <ShortcutCornerBadge badgeSize={badgeSize} badgeOffset={badgeOffset} />
    </div>
  );
}

export function FsEntryIcon({
  kind,
  shortcutAppId,
  isShortcut = false,
  appVariant = "taskbar",
  fileSize = 17,
}: {
  kind: FileVisualKind;
  shortcutAppId?: AppId;
  isShortcut?: boolean;
  appVariant?: "desktop" | "list" | "fm-grid" | "start" | "taskbar";
  fileSize?: number;
}) {
  if (kind === "shortcut" && shortcutAppId) {
    return <AppIconBadge appId={shortcutAppId} variant={appVariant} shortcut />;
  }
  return (
    <FileKindIcon
      kind={kind}
      size={fileSize}
      folderColor="#F59E0B"
      shortcut={isShortcut}
    />
  );
}
