import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  CrablinkData,
  DesktopGridCell,
  FsEntryItem,
  FsVisualKind,
  HostFsDirEntry,
  HostFsListResult,
  HostFsLocation,
  PreferenceLocale,
} from "@crabui/shell-bridge";
import { PathOutOfBoundsError, isMountableHostDirectory } from "./path-fence";
import { CrablinkSchema } from "./schemas";

const ZH_APP_TITLES: Record<string, string> = {
  "agent-chat": "Agent 会话",
  files: "文件",
  settings: "设置",
  docs: "文档",
  pdf: "PDF",
  slides: "幻灯片",
  sheets: "表格",
  vector: "矢量图",
  "model-3d": "3D 模型",
  web: "网页",
  editor: "文本",
  images: "图片",
  videos: "视频",
  audio: "音频",
};

const EN_APP_TITLES: Record<string, string> = {
  "agent-chat": "Agent Chat",
  files: "Files",
  settings: "Settings",
  docs: "Docs",
  pdf: "PDF",
  slides: "Slides",
  sheets: "Sheets",
  vector: "Vector",
  "model-3d": "3D Model",
  web: "Web",
  editor: "Text",
  images: "Images",
  videos: "Videos",
  audio: "Audio",
};

const SYSTEM_CORE_APP_RANK: Record<string, number> = {
  "agent-chat": 0,
  files: 1,
  settings: 2,
};

export function getLocalizedAppDisplayName(
  appId: string,
  locale: PreferenceLocale
): string {
  const table = locale === "en-US" ? EN_APP_TITLES : ZH_APP_TITLES;
  return table[appId] ?? appId;
}

export function isIgnoredInternalFilename(name: string): boolean {
  if (name === ".DS_Store") return true;
  if (name.startsWith(".") && name.endsWith(".tmp")) return true;
  return false;
}

export function sanitizeSingleEntryName(rawName: string): string {
  const trimmed = rawName.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0")
  ) {
    const err = new Error(`Invalid entry filename: ${rawName}`);
    err.name = "InvalidArgs";
    throw err;
  }
  return trimmed;
}

export function sanitizeWorkspaceFolderName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[\\/]+/g, "-")
    .replace(/^\.+/, "")
    .replace(/\0/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    const err = new Error("Invalid workspace directory name");
    err.name = "InvalidArgs";
    throw err;
  }
  return cleaned;
}

export function inferVisualKind(
  filename: string,
  isDirectory: boolean,
  crablink?: CrablinkData
): FsVisualKind {
  if (isDirectory) return "folder";
  if (crablink) {
    return crablink.kind === "app" ? "shortcut" : "folder";
  }

  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case ".docx":
      return "word";
    case ".pdf":
      return "pdf";
    case ".pptx":
      return "slide";
    case ".xlsx":
    case ".csv":
      return "sheet";
    case ".mmd":
    case ".mermaid":
    case ".svg":
      return "canvas";
    case ".glb":
      return "model3d";
    case ".html":
    case ".htm":
      return "html";
    case ".png":
    case ".jpg":
    case ".jpeg":
    case ".webp":
    case ".gif":
    case ".bmp":
      return "image";
    case ".mp4":
    case ".webm":
    case ".mov":
      return "video";
    case ".mp3":
    case ".wav":
    case ".ogg":
    case ".m4a":
    case ".flac":
      return "audio";
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
    case ".json":
    case ".yaml":
    case ".yml":
    case ".toml":
    case ".py":
    case ".css":
    case ".sh":
      return "code";
    default:
      return "doc";
  }
}

export function formatUntitledName(
  kind: "file" | "folder",
  index: number,
  locale: PreferenceLocale
): string {
  const isEn = locale === "en-US";
  if (kind === "file") {
    return isEn
      ? index === 1
        ? "New Note.md"
        : `New Note ${index}.md`
      : index === 1
        ? "新建文稿.md"
        : `新建文稿 ${index}.md`;
  }
  return isEn
    ? index === 1
      ? "New Folder"
      : `New Folder ${index}`
    : index === 1
      ? "新建文件夹"
      : `新建文件夹 ${index}`;
}

export function formatCopyFilename(
  filename: string,
  attempt: number,
  locale: PreferenceLocale
): string {
  const copyWord = locale === "en-US" ? "copy" : "副本";
  const suffix = attempt <= 1 ? ` ${copyWord}` : ` ${copyWord} ${attempt}`;

  if (filename.toLowerCase().endsWith(".crablink")) {
    const stem = filename.slice(0, -".crablink".length);
    return `${stem}${suffix}.crablink`;
  }

  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx > 0) {
    return `${filename.slice(0, dotIdx)}${suffix}${filename.slice(dotIdx)}`;
  }
  return `${filename}${suffix}`;
}

export async function readCrablinkIfValid(
  absFilePath: string
): Promise<CrablinkData | undefined> {
  try {
    const raw = await fs.readFile(absFilePath, "utf8");
    const parsed = CrablinkSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return undefined;
    return {
      version: 1,
      kind: parsed.data.kind,
      target_id: parsed.data.target_id,
      custom_named: Boolean(parsed.data.custom_named),
    };
  } catch {
    return undefined;
  }
}

function isWithinRealRoot(candidate: string, realRoot: string): boolean {
  return candidate === realRoot || candidate.startsWith(`${realRoot}${path.sep}`);
}

export async function buildFsEntryItem(params: {
  absPath: string;
  relPath: string;
  name: string;
  realRoot: string;
}): Promise<FsEntryItem> {
  const { absPath, relPath, name, realRoot } = params;
  const lstat = await fs.lstat(absPath);

  let effectiveStat = lstat;
  let safeToInspectTarget = true;

  if (lstat.isSymbolicLink()) {
    try {
      const realTarget = await fs.realpath(absPath);
      if (isWithinRealRoot(realTarget, realRoot)) {
        effectiveStat = await fs.stat(realTarget);
      } else {
        safeToInspectTarget = false;
      }
    } catch {
      safeToInspectTarget = false;
    }
  }

  const isDirectory = safeToInspectTarget && effectiveStat.isDirectory();
  let childCount: number | undefined;
  if (isDirectory) {
    try {
      const children = await fs.readdir(absPath);
      childCount = children.filter((c) => !isIgnoredInternalFilename(c)).length;
    } catch {
      childCount = 0;
    }
  }

  const isCrablinkFile =
    safeToInspectTarget &&
    !isDirectory &&
    name.toLowerCase().endsWith(".crablink");
  const crablink = isCrablinkFile
    ? await readCrablinkIfValid(absPath)
    : undefined;

  const displayName = crablink ? name.slice(0, -".crablink".length) : name;
  const visualKind = inferVisualKind(name, isDirectory, crablink);

  return {
    name,
    displayName,
    relPath,
    hostPath: absPath,
    isDirectory,
    visualKind,
    sizeBytes: isDirectory ? 0 : effectiveStat.size,
    childCount,
    mtimeMs: effectiveStat.mtimeMs,
    updatedAtIso: new Date(effectiveStat.mtimeMs).toISOString(),
    crablink,
  };
}

function getDesktopSortBucket(item: FsEntryItem): number {
  if (item.crablink?.kind === "app") {
    const coreRank = SYSTEM_CORE_APP_RANK[item.crablink.target_id];
    return coreRank !== undefined ? coreRank : 10;
  }
  if (item.isDirectory || item.crablink?.kind === "workspace") {
    return 20;
  }
  return 30;
}

export function packDesktopLayout(
  items: FsEntryItem[],
  existingPositions: Record<string, DesktopGridCell>,
  cols = 14,
  rows = 7
): Record<string, DesktopGridCell> {
  const next: Record<string, DesktopGridCell> = {};
  const used = new Set<string>();

  for (const item of items) {
    const prev = existingPositions[item.name];
    if (prev) {
      const c = Math.max(0, prev.col);
      const r = Math.max(0, prev.row);
      const cellKey = `${c},${r}`;
      if (!used.has(cellKey)) {
        next[item.name] = { col: c, row: r, pinned: prev.pinned };
        used.add(cellKey);
      }
    }
  }

  const sorted = [...items].sort((a, b) => {
    const diff = getDesktopSortBucket(a) - getDesktopSortBucket(b);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });

  let cursor = 0;
  const maxSlots = Math.max(cols * rows, items.length + rows);
  for (const item of sorted) {
    if (next[item.name]) continue;
    while (cursor < maxSlots) {
      const c = Math.floor(cursor / rows);
      const r = cursor % rows;
      cursor++;
      const cellKey = `${c},${r}`;
      if (!used.has(cellKey)) {
        next[item.name] = { col: c, row: r, pinned: false };
        used.add(cellKey);
        break;
      }
    }
    if (!next[item.name]) {
      next[item.name] = { col: 0, row: 0, pinned: false };
    }
  }

  return next;
}

export function findNearestFreeGridCell(
  positions: Record<string, DesktopGridCell>,
  activeNames: Set<string>,
  preferredCol = 0,
  preferredRow = 0,
  cols = 14,
  rows = 7
): DesktopGridCell {
  const clampedCol = Math.max(0, Math.min(cols - 1, preferredCol));
  const clampedRow = Math.max(0, Math.min(rows - 1, preferredRow));
  const used = new Set<string>();
  for (const name of activeNames) {
    const pos = positions[name];
    if (pos) {
      used.add(`${pos.col},${pos.row}`);
    }
  }
  if (!used.has(`${clampedCol},${clampedRow}`)) {
    return { col: clampedCol, row: clampedRow, pinned: true };
  }

  let bestCol = 0;
  let bestRow = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let c = 0; c < cols + 4; c++) {
    for (let r = 0; r < rows; r++) {
      if (!used.has(`${c},${r}`)) {
        const dist = Math.hypot(c - clampedCol, r - clampedRow);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
          bestRow = r;
        }
      }
    }
  }
  return { col: bestCol, row: bestRow, pinned: true };
}

export async function safeCopyRecursive(
  srcAbs: string,
  srcRealRoot: string,
  destAbs: string
): Promise<void> {
  let realSrc: string;
  try {
    realSrc = await fs.realpath(srcAbs);
  } catch {
    throw new PathOutOfBoundsError(`Source path invalid or broken symlink: ${srcAbs}`);
  }
  if (!isWithinRealRoot(realSrc, srcRealRoot)) {
    throw new PathOutOfBoundsError(`Source path escapes workspace fence: ${srcAbs}`);
  }

  const stat = await fs.stat(realSrc);
  if (stat.isDirectory()) {
    if (isWithinRealRoot(path.resolve(destAbs), realSrc)) {
      const err = new Error("Cannot copy a directory into itself");
      err.name = "InvalidArgs";
      throw err;
    }
    await fs.mkdir(destAbs, { recursive: true });
    const entries = await fs.readdir(realSrc);
    for (const childName of entries) {
      if (isIgnoredInternalFilename(childName)) continue;
      await safeCopyRecursive(
        path.join(realSrc, childName),
        srcRealRoot,
        path.join(destAbs, childName)
      );
    }
    return;
  }

  await fs.mkdir(path.dirname(destAbs), { recursive: true });
  await fs.copyFile(realSrc, destAbs);
}

export async function movePathAcrossDevices(
  srcAbs: string,
  srcRealRoot: string,
  destAbs: string
): Promise<void> {
  const realSrc = await fs.realpath(srcAbs);
  if (!isWithinRealRoot(realSrc, srcRealRoot)) {
    throw new PathOutOfBoundsError(`Source path escapes workspace fence: ${srcAbs}`);
  }
  const stat = await fs.stat(realSrc);
  if (stat.isDirectory() && isWithinRealRoot(path.resolve(destAbs), realSrc)) {
    const err = new Error("Cannot move a directory into itself");
    err.name = "InvalidArgs";
    throw err;
  }

  try {
    await fs.rename(srcAbs, destAbs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EXDEV") {
      await safeCopyRecursive(srcAbs, srcRealRoot, destAbs);
      await fs.rm(srcAbs, { recursive: true, force: true });
      return;
    }
    throw err;
  }
}

export function hostPathToSegments(absPath: string, paths = path): string[] {
  const resolved = paths.resolve(absPath);
  const parsed = paths.parse(resolved);
  if (paths === path.win32) {
    const drive = parsed.root.replace(/[\\/]+$/, "");
    const rest = resolved
      .slice(parsed.root.length)
      .split(paths.sep)
      .filter(Boolean);
    return drive ? [drive, ...rest] : rest;
  }
  return resolved.split("/").filter(Boolean);
}

export function segmentsToHostAbsPath(segments: string[], homedir = os.homedir(), paths = path): string {
  const homeRoot = paths.parse(homedir).root;
  const homeShare = paths === path.win32 && homeRoot.startsWith("\\\\") &&
    segments[0] === homeRoot.slice(0, -1);
  const parts = homeShare ? segments.slice(1) : segments;
  for (const seg of parts) {
    if (
      !seg ||
      seg === "." ||
      seg === ".." ||
      seg.includes("/") ||
      seg.includes("\\") ||
      seg.includes("\0")
    ) {
      const err = new Error(`Invalid host directory segment: ${seg}`);
      err.name = "InvalidArgs";
      throw err;
    }
  }
  if (paths === path.win32) {
    if (!parts.length) return homeRoot;
    if (!homeShare && /^[a-zA-Z]:$/.test(parts[0])) {
      return paths.resolve(`${segments[0]}\\`, ...segments.slice(1));
    }
    return paths.resolve(homeRoot, ...parts);
  }
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

const SKIPPED_ROOT_ENTRIES = new Set(["Network", "dev", "proc", "cores"]);

export async function listHostDirectories(options: {
  includeFiles?: boolean;
  segments?: string[];
  dataRoot: string;
  homedir?: string;
}): Promise<HostFsListResult> {
  const homeAbs = path.resolve(options.homedir ?? os.homedir());
  const homeSegments = hostPathToSegments(homeAbs);
  const actualSegments =
    options.segments !== undefined ? options.segments : homeSegments;
  const hostPath = segmentsToHostAbsPath(actualSegments, homeAbs);

  const mountable = await isMountableHostDirectory({
    candidatePath: hostPath,
    dataRoot: options.dataRoot,
    homedir: homeAbs,
  });

  const entries: HostFsDirEntry[] = [];
  try {
    const dirents = await fs.readdir(hostPath, { withFileTypes: true });
    const dirNames: string[] = [];
    const files = new Set<string>();
    for (const d of dirents) {
      if (isIgnoredInternalFilename(d.name)) continue;
      if (actualSegments.length === 0 && SKIPPED_ROOT_ENTRIES.has(d.name)) {
        continue;
      }
      if (options.includeFiles && d.isFile()) {
        dirNames.push(d.name);
        files.add(d.name);
      } else if (d.isDirectory()) {
        dirNames.push(d.name);
      } else if (d.isSymbolicLink()) {
        try {
          const st = await fs.stat(path.join(hostPath, d.name));
          if (st.isDirectory()) dirNames.push(d.name);
        } catch {
          // ignore broken host symlinks
        }
      }
    }

    dirNames.sort((a, b) => {
      if (files.has(a) !== files.has(b)) return files.has(a) ? 1 : -1;
      const aHidden = a.startsWith(".");
      const bHidden = b.startsWith(".");
      if (aHidden !== bHidden) return aHidden ? 1 : -1;
      return a.localeCompare(b);
    });

    // 仅枚举当前层直接子项，避免在深层或系统根下逐项预读孙目录引发大量磁盘 IO 或挂载点阻塞
    for (const name of dirNames) {
      const childHostPath = path.join(hostPath, name);
      const childSegments = [...actualSegments, name];
      const childMountable = !files.has(name) && await isMountableHostDirectory({
        candidatePath: childHostPath,
        dataRoot: options.dataRoot,
        homedir: homeAbs,
      });
      entries.push({
        name,
        segments: childSegments,
        hostPath: childHostPath,
        ...(files.has(name) ? { isFile: true } : {}),
        hasSubdirectories: !files.has(name),
        subDirCount: 0,
        mountable: childMountable,
      });
    }
  } catch {
    // 无权限读取的系统目录安全返回空子目录列表
  }

  const locations: HostFsLocation[] = [
    {
      id: "home",
      kind: "home",
      name: path.basename(homeAbs) || "Home",
      segments: homeSegments,
      hostPath: homeAbs,
    },
  ];

  const candidateSubLocations: Array<{
    id: string;
    kind: HostFsLocation["kind"];
    folder: string;
  }> = [
    { id: "projects", kind: "projects", folder: "projects" },
    { id: "desktop", kind: "desktop", folder: "Desktop" },
    { id: "documents", kind: "documents", folder: "Documents" },
    { id: "downloads", kind: "downloads", folder: "Downloads" },
  ];

  for (const loc of candidateSubLocations) {
    const candidateAbs = path.join(homeAbs, loc.folder);
    try {
      const st = await fs.stat(candidateAbs);
      if (st.isDirectory()) {
        locations.push({
          id: loc.id,
          kind: loc.kind,
          name: loc.folder,
          segments: hostPathToSegments(candidateAbs),
          hostPath: candidateAbs,
        });
      }
    } catch {
      // 仅展示本机实际存在的常用目录快捷项
    }
  }

  const rootAbs = segmentsToHostAbsPath([], homeAbs);
  locations.push({
    id: "root",
    kind: "root",
    name: rootAbs,
    segments: [],
    hostPath: rootAbs,
  });

  return {
    segments: actualSegments,
    hostPath,
    mountable,
    entries,
    locations,
  };
}
