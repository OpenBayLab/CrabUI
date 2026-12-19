import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import l1Pkg from "../../package.json";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {
  AppCatalogEntry,
  CrablinkData,
  DesktopGridCell,
  RecentRecordItem,
} from "@crabui/shell-bridge";
import chokidar from "chokidar";
import YAML from "yaml";
import {
  inferVisualKind,
  isIgnoredInternalFilename,
  movePathAcrossDevices,
  readCrablinkIfValid,
  safeCopyRecursive,
} from "./fs-helpers";
import { atomicWriteUtf8 } from "./l0-objects";
import {
  PathOutOfBoundsError,
  PermissionConfigProtectedError,
  resolveDataRelativePath,
  type ResolvedDataPath,
} from "./path-fence";
import {
  AppManifestSchema,
  PermissionsConfigSchema,
  type AppManifestData,
  type WorkspaceEntryData,
} from "./schemas";
import type { KeyedSerialQueue } from "./serial-lock";

const SYSTEM_BUILTIN_WINDOWS = new Set(["agent-chat", "files", "settings"]);

export const OFFICIAL_CRAB_APP_IDS = new Set([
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
]);

const OFFICIAL_READ_WRITE_APPS = new Set(["editor", "model-3d", "web"]);

export function isValidCrabAppId(appId: string): boolean {
  return (
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(appId) &&
    !SYSTEM_BUILTIN_WINDOWS.has(appId)
  );
}

function makeToolError(
  code:
    | "InvalidArgs"
    | "NotFound"
    | "AlreadyExists"
    | "PermissionDenied"
    | "PathOutOfBounds",
  message: string
): Error {
  const err = new Error(message);
  err.name = code;
  return err;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function lstatOrNull(p: string) {
  try {
    return await fs.lstat(p);
  } catch {
    return null;
  }
}

function isWithinPath(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

export async function parseValidAppPackageDir(
  appDir: string,
  appId: string
): Promise<{ manifest: AppManifestData; installedAtMs: number } | null> {
  if (!isValidCrabAppId(appId)) return null;
  const manifestPath = path.join(appDir, "manifest.yaml");
  const entryHtmlPath = path.join(appDir, "dist", "index.html");

  try {
    const [dirStat, entryStat, rawYaml] = await Promise.all([
      fs.stat(appDir),
      fs.stat(entryHtmlPath),
      fs.readFile(manifestPath, "utf8"),
    ]);
    if (!dirStat.isDirectory() || !entryStat.isFile()) {
      return null;
    }
    const parsedYaml: unknown = YAML.parse(rawYaml);
    const validated = AppManifestSchema.safeParse(parsedYaml);
    if (!validated.success) {
      return null;
    }
    const installedAtMs =
      dirStat.birthtimeMs > 0 ? dirStat.birthtimeMs : dirStat.mtimeMs;
    return {
      manifest: validated.data,
      installedAtMs,
    };
  } catch {
    return null;
  }
}

export async function syncPreinstalledAppsOnDisk(params: {
  isFirstBoot: boolean;
  dataRoot: string;
  assetsRoot: string;
}): Promise<void> {
  const preinstalledRoot = path.join(params.assetsRoot, "preinstalled-apps");
  if (!(await fileExists(preinstalledRoot))) return;

  const appsRoot = path.join(params.dataRoot, "apps");
  await fs.mkdir(appsRoot, { recursive: true });

  const entries = await fs.readdir(preinstalledRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidCrabAppId(entry.name)) continue;
    const srcDir = path.join(preinstalledRoot, entry.name);
    const parsed = await parseValidAppPackageDir(srcDir, entry.name);
    if (!parsed) continue;

    const destDir = path.join(appsRoot, entry.name);
    const marker = path.join(destDir, ".core-version");
    const installed = await fs.lstat(destDir).catch(err => {
      if (err.code !== "ENOENT") throw err;
      return null;
    });
    if (installed) {
      if (!installed.isDirectory() || !OFFICIAL_CRAB_APP_IDS.has(entry.name)) continue;
      if (await fs.readFile(marker, "utf8").catch(() => "") === l1Pkg.version) continue;
      for (const name of ["dist", "icons", "manifest.yaml"]) {
        const target = path.join(destDir, name);
        await fs.rm(target, { recursive: true, force: true });
        await fs.cp(path.join(srcDir, name), target, { recursive: true });
      }
    } else {
      if (!params.isFirstBoot) continue;
      await fs.cp(srcDir, destDir, { recursive: true });
    }
    await fs.mkdir(path.join(destDir, "data"), { recursive: true });
    await fs.mkdir(path.join(destDir, "console"), { recursive: true });
    await atomicWriteUtf8(marker, l1Pkg.version);
  }
}

function buildCatalogEntry(params: {
  appId: string;
  isOfficial: boolean;
  installed: boolean;
  canReinstall: boolean;
  installedAtMs?: number;
  manifest: AppManifestData;
}): AppCatalogEntry {
  const { appId, isOfficial, installed, canReinstall, installedAtMs, manifest } =
    params;
  return {
    app_id: appId,
    is_official: isOfficial,
    installed,
    can_reinstall: canReinstall,
    ...(installedAtMs !== undefined ? { installed_at_ms: installedAtMs } : {}),
    version: manifest.version,
    title: {
      "zh-CN": manifest.title["zh-CN"],
      "en-US": manifest.title["en-US"],
    },
    description: {
      "zh-CN": manifest.description["zh-CN"],
      "en-US": manifest.description["en-US"],
    },
    attachable: manifest.attachable,
    multi_window: manifest.multi_window,
    file_extensions: [...manifest.file_extensions],
    ...(manifest.vibe ? { vibe: manifest.vibe } : {}),
    ...(manifest.help ? { help: manifest.help } : {}),
    tools: (manifest.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: { ...t.input_schema },
    })),
  };
}

export async function scanAppCatalogOnDisk(params: {
  dataRoot: string;
  assetsRoot: string;
}): Promise<AppCatalogEntry[]> {
  const appsRoot = path.join(params.dataRoot, "apps");
  const preinstalledRoot = path.join(params.assetsRoot, "preinstalled-apps");

  const preinstalledMap = new Map<string, AppManifestData>();
  if (await fileExists(preinstalledRoot)) {
    try {
      const preEntries = await fs.readdir(preinstalledRoot, {
        withFileTypes: true,
      });
      for (const d of preEntries) {
        if (!d.isDirectory()) continue;
        const parsed = await parseValidAppPackageDir(
          path.join(preinstalledRoot, d.name),
          d.name
        );
        if (parsed) {
          preinstalledMap.set(d.name, parsed.manifest);
        }
      }
    } catch {
      // ignore missing preinstalled dir
    }
  }

  const catalogMap = new Map<string, AppCatalogEntry>();
  if (await fileExists(appsRoot)) {
    try {
      const appEntries = await fs.readdir(appsRoot, { withFileTypes: true });
      for (const d of appEntries) {
        if (!d.isDirectory()) continue;
        const appDir = path.join(appsRoot, d.name);
        const parsed = await parseValidAppPackageDir(appDir, d.name);
        if (!parsed) continue;
        await fs.mkdir(path.join(appDir, "data"), { recursive: true });
        await fs.mkdir(path.join(appDir, "console"), { recursive: true });

        const isOfficial =
          OFFICIAL_CRAB_APP_IDS.has(d.name) && preinstalledMap.has(d.name);
        catalogMap.set(
          d.name,
          buildCatalogEntry({
            appId: d.name,
            isOfficial,
            installed: true,
            canReinstall: preinstalledMap.has(d.name),
            installedAtMs: parsed.installedAtMs,
            manifest: parsed.manifest,
          })
        );
      }
    } catch {
      // ignore transient readdir race
    }
  }

  for (const [appId, manifest] of preinstalledMap.entries()) {
    if (catalogMap.has(appId)) continue;
    catalogMap.set(
      appId,
      buildCatalogEntry({
        appId,
        isOfficial: OFFICIAL_CRAB_APP_IDS.has(appId),
        installed: false,
        canReinstall: true,
        manifest,
      })
    );
  }

  return Array.from(catalogMap.values()).sort((a, b) => {
    if (a.is_official !== b.is_official) {
      return a.is_official ? -1 : 1;
    }
    return a.app_id.localeCompare(b.app_id);
  });
}

export async function readAppIconSvgOnDisk(params: {
  dataRoot: string;
  assetsRoot: string;
  appId: string;
  theme: "light" | "dark";
}): Promise<Buffer | null> {
  if (!isValidCrabAppId(params.appId)) return null;
  const candidateRoots = [
    path.join(params.dataRoot, "apps", params.appId),
    path.join(params.assetsRoot, "preinstalled-apps", params.appId),
  ];

  for (const pkgRoot of candidateRoots) {
    const parsed = await parseValidAppPackageDir(pkgRoot, params.appId);
    const relIcon = parsed
      ? params.theme === "dark"
        ? parsed.manifest.icons.dark
        : parsed.manifest.icons.light
      : `icons/${params.theme}.svg`;
    const cleanRel = relIcon.replace(/^\/+/, "");
    const candidate = path.resolve(pkgRoot, cleanRel);
    if (!isWithinPath(candidate, pkgRoot)) continue;
    try {
      const realPkg = await fs.realpath(pkgRoot);
      const realIcon = await fs.realpath(candidate);
      if (!isWithinPath(realIcon, realPkg)) continue;
      const st = await fs.stat(realIcon);
      if (st.isFile()) {
        return await fs.readFile(realIcon);
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function readBundledSdkJsOnDisk(params: {
  assetsRoot: string;
}): Promise<Buffer | null> {
  const candidates = [
    path.join(params.assetsRoot, "sdk", "crabui-sdk.js"),
    path.resolve(params.assetsRoot, "..", "packages", "sdk", "dist", "crabui-sdk.js"),
  ];
  for (const file of candidates) {
    try {
      const st = await fs.stat(file);
      if (st.isFile()) {
        return await fs.readFile(file);
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function createAppConsoleFileOnDisk(params: {
  dataRoot: string;
  appId: string;
  runId: string;
}): Promise<string | null> {
  if (!isValidCrabAppId(params.appId)) return null;
  const appDir = path.join(params.dataRoot, "apps", params.appId);
  if (!(await fileExists(appDir))) return null;

  const consoleDir = path.join(appDir, "console");
  await fs.mkdir(consoleDir, { recursive: true });
  const safeRun = params.runId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "run";
  const now = new Date();
  const stamp = now
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .replace("Z", "");
  const filename = `${stamp}_${safeRun}.txt`;
  const fullPath = path.join(consoleDir, filename);
  if (!(await fileExists(fullPath))) {
    await fs.writeFile(fullPath, "", "utf8");
  }
  return filename;
}

export async function appendAppConsoleLinesOnDisk(params: {
  dataRoot: string;
  appId: string;
  filename: string;
  linesText: string;
  serialQueue: KeyedSerialQueue;
}): Promise<void> {
  if (!isValidCrabAppId(params.appId)) return;
  const safeBase = path.basename(params.filename);
  if (!safeBase.endsWith(".txt") || safeBase.includes("..")) return;
  const appDir = path.join(params.dataRoot, "apps", params.appId);
  if (!(await fileExists(appDir))) return;

  const consoleDir = path.join(appDir, "console");
  const targetFile = path.join(consoleDir, safeBase);
  await params.serialQueue.run(targetFile, async () => {
    await fs.mkdir(consoleDir, { recursive: true });
    await fs.appendFile(targetFile, params.linesText, "utf8");
  });
}

async function removeAppShortcutsFromDirectory(
  dirAbs: string,
  appId: string,
  depth = 0
): Promise<string[]> {
  if (depth > 4) return [];
  const removedTopNames: string[] = [];
  let dirents;
  try {
    dirents = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const d of dirents) {
    if (isIgnoredInternalFilename(d.name) || d.isSymbolicLink()) continue;
    const full = path.join(dirAbs, d.name);
    if (d.isDirectory()) {
      await removeAppShortcutsFromDirectory(full, appId, depth + 1);
    } else if (d.isFile() && d.name.toLowerCase().endsWith(".crablink")) {
      const link: CrablinkData | undefined = await readCrablinkIfValid(full);
      if (link?.kind === "app" && link.target_id === appId) {
        await fs.rm(full, { force: true });
        if (depth === 0) {
          removedTopNames.push(d.name);
        }
      }
    }
  }
  return removedTopNames;
}

export async function uninstallAppDirAndShortcutsOnDisk(params: {
  dataRoot: string;
  workspaces: WorkspaceEntryData[];
  appId: string;
  loadDesktopLayout: () => Promise<Record<string, DesktopGridCell>>;
  saveDesktopLayout: (positions: Record<string, DesktopGridCell>) => Promise<void>;
  desktopLayoutPath: string;
  serialQueue: KeyedSerialQueue;
}): Promise<{ removed: boolean }> {
  if (!isValidCrabAppId(params.appId)) {
    throw makeToolError("InvalidArgs", `Cannot uninstall system app: ${params.appId}`);
  }
  const appDir = path.join(params.dataRoot, "apps", params.appId);
  const existed = await fileExists(appDir);
  if (existed) {
    await fs.rm(appDir, { recursive: true, force: true });
  }

  const workspacesDir = path.join(params.dataRoot, "workspaces");
  const desktopDir = path.join(workspacesDir, "desktop");
  const removedDesktopShortcuts = await removeAppShortcutsFromDirectory(
    desktopDir,
    params.appId
  );

  for (const ws of params.workspaces) {
    if (ws.name === "desktop") continue;
    const wsRoot =
      ws.source === "mounted" && ws.host_path
        ? path.resolve(ws.host_path)
        : path.join(workspacesDir, ws.name);
    await removeAppShortcutsFromDirectory(wsRoot, params.appId);
  }

  if (removedDesktopShortcuts.length > 0) {
    await params.serialQueue.run(params.desktopLayoutPath, async () => {
      const layout = await params.loadDesktopLayout();
      for (const name of removedDesktopShortcuts) {
        delete layout[name];
      }
      await params.saveDesktopLayout(layout);
    });
  }

  return { removed: existed };
}

export async function reinstallPreinstalledAppOnDisk(params: {
  dataRoot: string;
  assetsRoot: string;
  appId: string;
}): Promise<{ desktopDefaultAccess: "read" | "read_write" }> {
  if (!isValidCrabAppId(params.appId)) {
    throw makeToolError("InvalidArgs", `Invalid Crab App id: ${params.appId}`);
  }
  const srcDir = path.join(params.assetsRoot, "preinstalled-apps", params.appId);
  const parsed = await parseValidAppPackageDir(srcDir, params.appId);
  if (!parsed) {
    throw makeToolError(
      "NotFound",
      `Preinstalled package not found for "${params.appId}"`
    );
  }

  const destDir = path.join(params.dataRoot, "apps", params.appId);
  await fs.rm(destDir, { recursive: true, force: true });
  await fs.cp(srcDir, destDir, { recursive: true });
  await fs.mkdir(path.join(destDir, "data"), { recursive: true });
  await fs.mkdir(path.join(destDir, "console"), { recursive: true });

  let desktopDefaultAccess: "read" | "read_write" = OFFICIAL_READ_WRITE_APPS.has(
    params.appId
  )
    ? "read_write"
    : "read";

  const tplPath = path.join(
    params.assetsRoot,
    "configs-template",
    "permissions.yaml"
  );
  if (await fileExists(tplPath)) {
    try {
      const raw = await fs.readFile(tplPath, "utf8");
      const validated = PermissionsConfigSchema.safeParse(YAML.parse(raw) ?? {});
      const fromTpl =
        validated.success &&
        validated.data.apps[params.appId]?.directories?.["workspaces/desktop"];
      if (fromTpl === "read" || fromTpl === "read_write") {
        desktopDefaultAccess = fromTpl;
      }
    } catch {
      // keep default seed fallback
    }
  }

  return { desktopDefaultAccess };
}

export async function buildRecentRecordItemsOnDisk(params: {
  items: Array<{ app_id: string; path: string; opened_at: string }>;
  resolvePath: (relPath: string) => Promise<ResolvedDataPath>;
}): Promise<{
  records: RecentRecordItem[];
  validItems: Array<{ app_id: string; path: string; opened_at: string }>;
  pruned: boolean;
}> {
  const records: RecentRecordItem[] = [];
  const validItems: Array<{ app_id: string; path: string; opened_at: string }> = [];
  let pruned = false;

  for (const item of params.items) {
    try {
      const resolved = await params.resolvePath(item.path);
      const st = await fs.stat(resolved.targetPath);
      if (!st.isFile()) {
        pruned = true;
        continue;
      }
      const baseName = path.basename(resolved.targetPath);
      const parentRel = resolved.normalizedRelPath
        .split("/")
        .slice(0, -1)
        .join("/");
      validItems.push({
        app_id: item.app_id,
        path: resolved.normalizedRelPath,
        opened_at: item.opened_at,
      });
      records.push({
        id: `${item.app_id}:${resolved.normalizedRelPath}`,
        app_id: item.app_id,
        path: resolved.normalizedRelPath,
        name: baseName,
        dir_label: parentRel,
        visual_kind: inferVisualKind(baseName, false),
        opened_at: item.opened_at,
      });
    } catch {
      pruned = true;
    }
  }

  return { records, validItems, pruned };
}

export async function prepareStreamTargetOnDisk(params: {
  resolvedRoot: ResolvedDataPath;
  subRelPath?: string;
}): Promise<{
  absPath: string;
  size: number;
  mtimeMs: number;
  ext: string;
  createStream: (range?: { start: number; end: number }) => NodeJS.ReadableStream;
}> {
  const { resolvedRoot, subRelPath } = params;

  if (subRelPath === undefined) {
    let realTarget: string;
    try {
      realTarget = await fs.realpath(resolvedRoot.targetPath);
    } catch {
      throw makeToolError(
        "NotFound",
        `Stream target file not found: ${resolvedRoot.normalizedRelPath}`
      );
    }
    if (!isWithinPath(realTarget, resolvedRoot.realRoot)) {
      throw new PathOutOfBoundsError("Stream target escapes fence");
    }
    const st = await fs.stat(realTarget);
    if (!st.isFile()) {
      throw makeToolError(
        "NotFound",
        `Stream target is not a file: ${resolvedRoot.normalizedRelPath}`
      );
    }
    return {
      absPath: realTarget,
      size: st.size,
      mtimeMs: st.mtimeMs,
      ext: path.extname(realTarget).toLowerCase(),
      createStream: (range) =>
        createReadStream(
          realTarget,
          range ? { start: range.start, end: range.end } : undefined
        ),
    };
  }

  if (
    !subRelPath ||
    subRelPath.includes("\0") ||
    subRelPath.includes("\\") ||
    subRelPath.startsWith("/")
  ) {
    throw new PathOutOfBoundsError("Illegal directory stream subpath");
  }
  const segs = subRelPath.split("/");
  for (const seg of segs) {
    if (!seg || seg === "." || seg === "..") {
      throw new PathOutOfBoundsError("Directory stream traversal rejected");
    }
  }

  let realDirRoot: string;
  try {
    realDirRoot = await fs.realpath(resolvedRoot.targetPath);
  } catch {
    throw makeToolError(
      "NotFound",
      `Stream directory root missing: ${resolvedRoot.normalizedRelPath}`
    );
  }
  if (!isWithinPath(realDirRoot, resolvedRoot.realRoot)) {
    throw new PathOutOfBoundsError("Stream directory root escapes fence");
  }
  const dirStat = await fs.stat(realDirRoot);
  if (!dirStat.isDirectory()) {
    throw makeToolError("InvalidArgs", "Stream token root is not a directory");
  }

  const candidate = path.resolve(realDirRoot, ...segs);
  if (!candidate.startsWith(`${realDirRoot}${path.sep}`)) {
    throw new PathOutOfBoundsError("Lexical escape from directory stream root");
  }

  let realCandidate: string;
  try {
    realCandidate = await fs.realpath(candidate);
  } catch {
    const lstat = await lstatOrNull(candidate);
    if (lstat?.isSymbolicLink()) {
      throw new PathOutOfBoundsError("Broken or out-of-bounds symlink in directory stream");
    }
    throw makeToolError("NotFound", `Subpath not found: ${subRelPath}`);
  }

  if (!realCandidate.startsWith(`${realDirRoot}${path.sep}`)) {
    throw new PathOutOfBoundsError("Symlink escape from directory stream root");
  }

  const fileStat = await fs.stat(realCandidate);
  if (!fileStat.isFile()) {
    throw makeToolError("NotFound", `Subpath is not a file: ${subRelPath}`);
  }

  return {
    absPath: realCandidate,
    size: fileStat.size,
    mtimeMs: fileStat.mtimeMs,
    ext: path.extname(realCandidate).toLowerCase(),
    createStream: (range) =>
      createReadStream(
        realCandidate,
        range ? { start: range.start, end: range.end } : undefined
      ),
  };
}

export async function toolStatPathOnDisk(resolved: ResolvedDataPath) {
  const lstat = await lstatOrNull(resolved.targetPath);
  if (!lstat) {
    throw makeToolError(
      "NotFound",
      `Path does not exist: ${resolved.normalizedRelPath}`
    );
  }
  let realTarget: string;
  try {
    realTarget = await fs.realpath(resolved.targetPath);
  } catch {
    throw new PathOutOfBoundsError("Broken symlink cannot be resolved safely");
  }
  if (!isWithinPath(realTarget, resolved.realRoot)) {
    throw new PathOutOfBoundsError("Symlink escapes allowed fence");
  }
  const st = await fs.stat(realTarget);
  const isDirectory = st.isDirectory();
  const baseName = path.basename(resolved.targetPath);
  const crablink =
    !isDirectory && baseName.toLowerCase().endsWith(".crablink")
      ? await readCrablinkIfValid(realTarget)
      : undefined;

  return {
    path: resolved.normalizedRelPath,
    name: baseName,
    kind: isDirectory ? ("directory" as const) : ("file" as const),
    is_directory: isDirectory,
    size: isDirectory ? 0 : st.size,
    mtime_ms: st.mtimeMs,
    updated_at: new Date(st.mtimeMs).toISOString(),
    ...(crablink ? { crablink } : {}),
  };
}

export async function toolListDirectoryOnDisk(params: {
  resolved: ResolvedDataPath;
  recursive?: boolean;
  maxResults?: number;
}) {
  const { resolved, recursive = false } = params;
  const maxResults = Math.max(1, Math.min(10000, params.maxResults ?? 1000));

  const lstat = await lstatOrNull(resolved.targetPath);
  if (!lstat) {
    throw makeToolError(
      "NotFound",
      `Directory not found: ${resolved.normalizedRelPath}`
    );
  }
  const realDir = await fs.realpath(resolved.targetPath);
  if (!isWithinPath(realDir, resolved.realRoot)) {
    throw new PathOutOfBoundsError("Directory escapes fence");
  }
  const st = await fs.stat(realDir);
  if (!st.isDirectory()) {
    throw makeToolError(
      "InvalidArgs",
      `Target path is not a directory: ${resolved.normalizedRelPath}`
    );
  }

  const entries: Array<{
    path: string;
    name: string;
    kind: "file" | "directory";
    is_directory: boolean;
    size: number;
    mtime_ms: number;
  }> = [];
  let truncated = false;

  async function walk(curAbs: string, curRel: string): Promise<void> {
    if (truncated) return;
    let names: string[];
    try {
      names = (await fs.readdir(curAbs))
        .filter((n) => !isIgnoredInternalFilename(n))
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }

    for (const name of names) {
      if (entries.length >= maxResults) {
        truncated = true;
        return;
      }
      const childAbs = path.join(curAbs, name);
      const childRel = `${curRel}/${name}`;
      try {
        const realChild = await fs.realpath(childAbs);
        if (!isWithinPath(realChild, resolved.realRoot)) continue;
        const childStat = await fs.stat(realChild);
        const isDir = childStat.isDirectory();
        entries.push({
          path: childRel,
          name,
          kind: isDir ? "directory" : "file",
          is_directory: isDir,
          size: isDir ? 0 : childStat.size,
          mtime_ms: childStat.mtimeMs,
        });
        if (isDir && recursive) {
          await walk(realChild, childRel);
        }
      } catch {
        continue;
      }
    }
  }

  await walk(realDir, resolved.normalizedRelPath);
  return {
    path: resolved.normalizedRelPath,
    entries,
    truncated,
  };
}

export async function toolReadFileOnDisk(params: {
  resolved: ResolvedDataPath;
  encoding?: "utf8" | "base64";
  offsetBytes?: number;
  limitBytes?: number;
}) {
  const encoding = params.encoding ?? "utf8";
  if (
    encoding !== "base64" &&
    (params.offsetBytes !== undefined || params.limitBytes !== undefined)
  ) {
    throw makeToolError(
      "InvalidArgs",
      "offset_bytes and limit_bytes are only supported when encoding is 'base64'"
    );
  }

  const lstat = await lstatOrNull(params.resolved.targetPath);
  if (!lstat) {
    throw makeToolError(
      "NotFound",
      `File not found: ${params.resolved.normalizedRelPath}`
    );
  }
  const realFile = await fs.realpath(params.resolved.targetPath);
  if (!isWithinPath(realFile, params.resolved.realRoot)) {
    throw new PathOutOfBoundsError("File symlink escapes fence");
  }
  const st = await fs.stat(realFile);
  if (!st.isFile()) {
    throw makeToolError(
      "InvalidArgs",
      `Target is not a regular file: ${params.resolved.normalizedRelPath}`
    );
  }

  if (encoding === "utf8") {
    const buf = await fs.readFile(realFile);
    return {
      content: buf.toString("utf8"),
      encoding: "utf8" as const,
      size: st.size,
      bytes_read: buf.byteLength,
      eof: true,
    };
  }

  const offset = Math.max(0, Math.floor(params.offsetBytes ?? 0));
  if (offset >= st.size) {
    return {
      content: "",
      encoding: "base64" as const,
      size: st.size,
      bytes_read: 0,
      eof: true,
    };
  }

  const remaining = st.size - offset;
  const toRead =
    params.limitBytes !== undefined
      ? Math.max(0, Math.min(remaining, Math.floor(params.limitBytes)))
      : remaining;

  const fh = await fs.open(realFile, "r");
  try {
    const buf = Buffer.allocUnsafe(toRead);
    let totalRead = 0;
    while (totalRead < toRead) {
      const { bytesRead } = await fh.read(
        buf,
        totalRead,
        toRead - totalRead,
        offset + totalRead
      );
      if (bytesRead === 0) break;
      totalRead += bytesRead;
    }
    const slice = totalRead === toRead ? buf : buf.subarray(0, totalRead);
    return {
      content: slice.toString("base64"),
      encoding: "base64" as const,
      size: st.size,
      bytes_read: totalRead,
      eof: offset + totalRead >= st.size,
    };
  } finally {
    await fh.close();
  }
}

function globToRegExp(globPattern: string): RegExp {
  let regexStr = "^";
  let i = 0;
  const pat = globPattern.replace(/^\/+/, "");
  while (i < pat.length) {
    const ch = pat[i];
    if (ch === "*") {
      if (pat[i + 1] === "*") {
        if (pat[i + 2] === "/") {
          regexStr += "(?:.+/)?";
          i += 3;
          continue;
        }
        regexStr += ".*";
        i += 2;
        continue;
      }
      regexStr += "[^/]*";
      i += 1;
      continue;
    }
    if (ch === "?") {
      regexStr += "[^/]";
      i += 1;
      continue;
    }
    if (ch === "{") {
      const closeIdx = pat.indexOf("}", i + 1);
      if (closeIdx > i + 1) {
        const alts = pat
          .slice(i + 1, closeIdx)
          .split(",")
          .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        regexStr += `(?:${alts.join("|")})`;
        i = closeIdx + 1;
        continue;
      }
    }
    if (/[.+^$()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
    i += 1;
  }
  regexStr += "$";
  return new RegExp(regexStr);
}

export async function toolGlobOnDisk(params: {
  resolved: ResolvedDataPath;
  pattern: string;
  maxResults?: number;
}) {
  const { resolved, pattern } = params;
  if (!pattern || typeof pattern !== "string") {
    throw makeToolError("InvalidArgs", "Glob requires a non-empty pattern");
  }
  const maxResults = Math.max(1, Math.min(10000, params.maxResults ?? 1000));
  const lstat = await lstatOrNull(resolved.targetPath);
  if (!lstat) {
    throw makeToolError("NotFound", `Base path not found: ${resolved.normalizedRelPath}`);
  }
  const realBase = await fs.realpath(resolved.targetPath);
  if (!isWithinPath(realBase, resolved.realRoot)) {
    throw new PathOutOfBoundsError("Glob base escapes fence");
  }
  const st = await fs.stat(realBase);
  if (!st.isDirectory()) {
    throw makeToolError("InvalidArgs", `Glob base path is not a directory: ${resolved.normalizedRelPath}`);
  }

  const matcher = globToRegExp(pattern);
  const matches: string[] = [];
  let truncated = false;

  async function walk(curAbs: string, relSub: string): Promise<void> {
    if (truncated) return;
    let names: string[];
    try {
      names = (await fs.readdir(curAbs))
        .filter((n) => !isIgnoredInternalFilename(n))
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }

    for (const name of names) {
      if (truncated) return;
      const childAbs = path.join(curAbs, name);
      const childSub = relSub ? `${relSub}/${name}` : name;
      try {
        const realChild = await fs.realpath(childAbs);
        if (!isWithinPath(realChild, resolved.realRoot)) continue;
        const childStat = await fs.stat(realChild);
        if (matcher.test(childSub) || matcher.test(name)) {
          if (matches.length >= maxResults) {
            truncated = true;
            return;
          }
          matches.push(`${resolved.normalizedRelPath}/${childSub}`);
        }
        if (childStat.isDirectory()) {
          await walk(realChild, childSub);
        }
      } catch {
        continue;
      }
    }
  }

  await walk(realBase, "");
  return {
    path: resolved.normalizedRelPath,
    matches,
    truncated,
  };
}

export async function toolGrepOnDisk(params: {
  resolved: ResolvedDataPath;
  pattern: string;
  fixedStrings?: boolean;
  glob?: string;
  caseInsensitive?: boolean;
  maxResults?: number;
}) {
  const {
    resolved,
    pattern,
    fixedStrings = false,
    glob,
    caseInsensitive = false,
  } = params;

  if (typeof pattern !== "string" || pattern.length === 0) {
    throw makeToolError("InvalidArgs", "Grep requires a non-empty pattern");
  }

  let regex: RegExp | null = null;
  if (!fixedStrings) {
    try {
      regex = new RegExp(pattern, caseInsensitive ? "i" : "");
    } catch (err) {
      throw makeToolError(
        "InvalidArgs",
        `Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const globMatcher = glob ? globToRegExp(glob) : null;
  const maxResults = Math.max(1, Math.min(5000, params.maxResults ?? 500));

  const lstat = await lstatOrNull(resolved.targetPath);
  if (!lstat) {
    throw makeToolError("NotFound", `Path not found: ${resolved.normalizedRelPath}`);
  }
  const realBase = await fs.realpath(resolved.targetPath);
  if (!isWithinPath(realBase, resolved.realRoot)) {
    throw new PathOutOfBoundsError("Grep target escapes fence");
  }
  const baseStat = await fs.stat(realBase);

  const matches: Array<{ path: string; line: number; text: string }> = [];
  let truncated = false;
  const needleLower = caseInsensitive ? pattern.toLowerCase() : pattern;

  async function scanFile(fileAbs: string, fileRelPath: string, relSub: string) {
    if (truncated) return;
    if (
      globMatcher &&
      !globMatcher.test(relSub) &&
      !globMatcher.test(path.basename(fileAbs))
    ) {
      return;
    }
    try {
      const st = await fs.stat(fileAbs);
      if (!st.isFile() || st.size > 8 * 1024 * 1024) return;
      const buf = await fs.readFile(fileAbs);
      if (buf.includes(0)) return;
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx++) {
        const lineText = lines[idx];
        const hit = regex
          ? regex.test(lineText)
          : caseInsensitive
            ? lineText.toLowerCase().includes(needleLower)
            : lineText.includes(pattern);
        if (hit) {
          if (matches.length >= maxResults) {
            truncated = true;
            return;
          }
          matches.push({
            path: fileRelPath,
            line: idx + 1,
            text: lineText.slice(0, 500),
          });
        }
      }
    } catch {
      return;
    }
  }

  async function walkDir(curAbs: string, curRel: string, curSub: string) {
    if (truncated) return;
    let names: string[];
    try {
      names = (await fs.readdir(curAbs))
        .filter((n) => !isIgnoredInternalFilename(n))
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }
    for (const name of names) {
      if (truncated) return;
      if (name === ".git" || name === "node_modules") continue;
      const childAbs = path.join(curAbs, name);
      const childRel = `${curRel}/${name}`;
      const childSub = curSub ? `${curSub}/${name}` : name;
      try {
        const realChild = await fs.realpath(childAbs);
        if (!isWithinPath(realChild, resolved.realRoot)) continue;
        const st = await fs.stat(realChild);
        if (st.isDirectory()) {
          await walkDir(realChild, childRel, childSub);
        } else if (st.isFile()) {
          await scanFile(realChild, childRel, childSub);
        }
      } catch {
        continue;
      }
    }
  }

  if (baseStat.isFile()) {
    await scanFile(
      realBase,
      resolved.normalizedRelPath,
      path.basename(realBase)
    );
  } else if (baseStat.isDirectory()) {
    await walkDir(realBase, resolved.normalizedRelPath, "");
  }

  return {
    path: resolved.normalizedRelPath,
    matches,
    truncated,
  };
}

export async function toolWaitPathChangeOnDisk(params: {
  resolved: ResolvedDataPath;
  recursive?: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
  registerWaiter?: (abortFn: () => void) => () => void;
}): Promise<
  | { changed: true; path: string; kind: string }
  | { changed: false }
> {
  const { resolved, recursive = false, timeoutMs, signal, registerWaiter } =
    params;
  const targetExists = Boolean(await lstatOrNull(resolved.targetPath));
  const watchTarget = targetExists
    ? resolved.targetPath
    : path.dirname(resolved.targetPath);

  return new Promise((resolve) => {
    let settled = false;

    const watcher = chokidar.watch(watchTarget, {
      ignoreInitial: true,
      depth: targetExists ? (recursive ? 8 : 0) : 0,
      ignored: (p: string) => isIgnoredInternalFilename(path.basename(p)),
    });

    const waiterHolder: { unregister?: () => void } = {};

    const finish = (
      result: { changed: true; path: string; kind: string } | { changed: false }
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      waiterHolder.unregister?.();
      signal?.removeEventListener("abort", onAbort);
      void watcher.close().finally(() => {
        resolve(result);
      });
    };

    const onAbort = () => {
      finish({ changed: false });
    };

    waiterHolder.unregister = registerWaiter?.(onAbort);

    const timer = setTimeout(() => {
      finish({ changed: false });
    }, timeoutMs);

    if (signal?.aborted) {
      finish({ changed: false });
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    const handleFsEvent = (kind: string, changedAbs: string) => {
      if (settled) return;
      const abs = path.resolve(changedAbs);
      const targetAbs = path.resolve(resolved.targetPath);
      if (!targetExists && abs !== targetAbs) {
        return;
      }
      let relOut = resolved.normalizedRelPath;
      if (abs !== targetAbs && abs.startsWith(`${targetAbs}${path.sep}`)) {
        const sub = path
          .relative(targetAbs, abs)
          .split(path.sep)
          .filter(Boolean)
          .join("/");
        if (sub) {
          relOut = `${resolved.normalizedRelPath}/${sub}`;
        }
      }
      finish({
        changed: true,
        path: relOut,
        kind,
      });
    };

    watcher.on("add", (p) => handleFsEvent("add", p));
    watcher.on("change", (p) => handleFsEvent("change", p));
    watcher.on("unlink", (p) => handleFsEvent("unlink", p));
    watcher.on("addDir", (p) => handleFsEvent("addDir", p));
    watcher.on("unlinkDir", (p) => handleFsEvent("unlinkDir", p));
  });
}

function assertNotPermissionsConfig(normalizedRelPath: string): void {
  if (normalizedRelPath === "configs/permissions.yaml") {
    throw new PermissionConfigProtectedError();
  }
}

export async function toolWriteFileOnDisk(params: {
  dataRoot: string;
  workspaces: WorkspaceEntryData[];
  ensureDesktopDir: () => Promise<void>;
  serialQueue: KeyedSerialQueue;
  relPath: string;
  content: string;
  encoding?: "utf8" | "base64";
  append?: boolean;
  createParents?: boolean;
}) {
  const resolved = await resolveDataRelativePath({
    dataRoot: params.dataRoot,
    workspaces: params.workspaces,
    relPath: params.relPath,
    ensureDesktopDir: params.ensureDesktopDir,
  });

  assertNotPermissionsConfig(resolved.normalizedRelPath);
  if (resolved.isScopeRoot) {
    throw new PathOutOfBoundsError("Cannot overwrite scope root as a file");
  }

  const encoding = params.encoding ?? "utf8";
  const append = Boolean(params.append);
  const createParents = Boolean(params.createParents);
  const parentDir = path.dirname(resolved.targetPath);

  const payloadBuf =
    encoding === "base64"
      ? Buffer.from(params.content, "base64")
      : Buffer.from(params.content, "utf8");

  await params.serialQueue.run(resolved.targetPath, async () => {
    const parentStat = await lstatOrNull(parentDir);
    if (!parentStat) {
      if (!createParents) {
        throw makeToolError(
          "NotFound",
          `Parent directory does not exist: ${resolved.normalizedRelPath}`
        );
      }
      await fs.mkdir(parentDir, { recursive: true });
    } else {
      const realParent = await fs.realpath(parentDir);
      if (!isWithinPath(realParent, resolved.realRoot)) {
        throw new PathOutOfBoundsError("Parent directory escapes fence");
      }
    }

    const existingStat = await lstatOrNull(resolved.targetPath);
    if (existingStat?.isDirectory()) {
      throw makeToolError(
        "InvalidArgs",
        `Target path is a directory: ${resolved.normalizedRelPath}`
      );
    }

    if (append) {
      await fs.appendFile(resolved.targetPath, payloadBuf);
    } else if (encoding === "utf8") {
      await atomicWriteUtf8(resolved.targetPath, params.content);
    } else {
      const tmp = path.join(
        parentDir,
        `.${path.basename(resolved.targetPath)}.${process.pid}.${Date.now()}.tmp`
      );
      await fs.writeFile(tmp, payloadBuf);
      await fs.rename(tmp, resolved.targetPath);
    }
  });

  return {
    path: resolved.normalizedRelPath,
    bytes_written: payloadBuf.byteLength,
  };
}

export async function toolCreateDirectoryOnDisk(params: {
  resolved: ResolvedDataPath;
  createParents?: boolean;
}) {
  const { resolved, createParents = false } = params;
  assertNotPermissionsConfig(resolved.normalizedRelPath);

  const existing = await lstatOrNull(resolved.targetPath);
  if (existing) {
    const realExisting = await fs.realpath(resolved.targetPath);
    if (!isWithinPath(realExisting, resolved.realRoot)) {
      throw new PathOutOfBoundsError("Existing target escapes fence");
    }
    const st = await fs.stat(realExisting);
    if (st.isDirectory() && createParents) {
      return { path: resolved.normalizedRelPath, created: false };
    }
    throw makeToolError(
      "AlreadyExists",
      `Path already exists: ${resolved.normalizedRelPath}`
    );
  }

  const parentDir = path.dirname(resolved.targetPath);
  const parentStat = await lstatOrNull(parentDir);
  if (!parentStat && !createParents) {
    throw makeToolError(
      "NotFound",
      `Parent directory does not exist: ${resolved.normalizedRelPath}`
    );
  }

  await fs.mkdir(resolved.targetPath, { recursive: createParents });
  return {
    path: resolved.normalizedRelPath,
    created: true,
  };
}

export async function toolMovePathOnDisk(params: {
  fromResolved: ResolvedDataPath;
  toResolved: ResolvedDataPath;
  overwrite?: boolean;
  createParents?: boolean;
}) {
  const {
    fromResolved,
    toResolved,
    overwrite = false,
    createParents = false,
  } = params;

  assertNotPermissionsConfig(fromResolved.normalizedRelPath);
  assertNotPermissionsConfig(toResolved.normalizedRelPath);
  if (fromResolved.isScopeRoot || toResolved.isScopeRoot) {
    throw new PathOutOfBoundsError("Cannot move workspace or L0 scope root");
  }

  const srcStat = await lstatOrNull(fromResolved.targetPath);
  if (!srcStat) {
    throw makeToolError(
      "NotFound",
      `Source path not found: ${fromResolved.normalizedRelPath}`
    );
  }

  if (fromResolved.targetPath === toResolved.targetPath) {
    return {
      from: fromResolved.normalizedRelPath,
      to: toResolved.normalizedRelPath,
    };
  }

  const dstParent = path.dirname(toResolved.targetPath);
  const dstParentStat = await lstatOrNull(dstParent);
  if (!dstParentStat) {
    if (!createParents) {
      throw makeToolError(
        "NotFound",
        `Destination parent directory does not exist: ${toResolved.normalizedRelPath}`
      );
    }
    await fs.mkdir(dstParent, { recursive: true });
  }

  const dstExisting = await lstatOrNull(toResolved.targetPath);
  if (dstExisting) {
    if (!overwrite) {
      throw makeToolError(
        "AlreadyExists",
        `Destination already exists: ${toResolved.normalizedRelPath}`
      );
    }
    await fs.rm(toResolved.targetPath, { recursive: true, force: true });
  }

  await movePathAcrossDevices(
    fromResolved.targetPath,
    fromResolved.realRoot,
    toResolved.targetPath
  );

  return {
    from: fromResolved.normalizedRelPath,
    to: toResolved.normalizedRelPath,
  };
}

export async function toolCopyPathOnDisk(params: {
  fromResolved: ResolvedDataPath;
  toResolved: ResolvedDataPath;
  recursive?: boolean;
  overwrite?: boolean;
  createParents?: boolean;
}) {
  const {
    fromResolved,
    toResolved,
    recursive = true,
    overwrite = false,
    createParents = false,
  } = params;

  assertNotPermissionsConfig(toResolved.normalizedRelPath);
  if (toResolved.isScopeRoot) {
    throw new PathOutOfBoundsError("Cannot overwrite scope root");
  }

  const srcLstat = await lstatOrNull(fromResolved.targetPath);
  if (!srcLstat) {
    throw makeToolError(
      "NotFound",
      `Source path not found: ${fromResolved.normalizedRelPath}`
    );
  }
  const realSrc = await fs.realpath(fromResolved.targetPath);
  if (!isWithinPath(realSrc, fromResolved.realRoot)) {
    throw new PathOutOfBoundsError("Source path escapes fence");
  }
  const srcStat = await fs.stat(realSrc);
  if (srcStat.isDirectory() && !recursive) {
    throw makeToolError(
      "InvalidArgs",
      "Copying a directory requires recursive: true"
    );
  }

  const dstParent = path.dirname(toResolved.targetPath);
  const dstParentStat = await lstatOrNull(dstParent);
  if (!dstParentStat) {
    if (!createParents) {
      throw makeToolError(
        "NotFound",
        `Destination parent directory does not exist: ${toResolved.normalizedRelPath}`
      );
    }
    await fs.mkdir(dstParent, { recursive: true });
  }

  const dstExisting = await lstatOrNull(toResolved.targetPath);
  if (dstExisting) {
    if (!overwrite) {
      throw makeToolError(
        "AlreadyExists",
        `Destination already exists: ${toResolved.normalizedRelPath}`
      );
    }
    await fs.rm(toResolved.targetPath, { recursive: true, force: true });
  }

  await safeCopyRecursive(
    fromResolved.targetPath,
    fromResolved.realRoot,
    toResolved.targetPath
  );

  return {
    from: fromResolved.normalizedRelPath,
    to: toResolved.normalizedRelPath,
  };
}

export async function toolDeletePathOnDisk(params: {
  resolved: ResolvedDataPath;
  recursive?: boolean;
  ignoreMissing?: boolean;
}) {
  const { resolved, recursive = false, ignoreMissing = false } = params;
  assertNotPermissionsConfig(resolved.normalizedRelPath);
  if (resolved.isScopeRoot) {
    throw new PathOutOfBoundsError("Cannot delete workspace or L0 scope root");
  }

  const lstat = await lstatOrNull(resolved.targetPath);
  if (!lstat) {
    if (ignoreMissing) {
      return { path: resolved.normalizedRelPath, deleted: false };
    }
    throw makeToolError(
      "NotFound",
      `Path not found: ${resolved.normalizedRelPath}`
    );
  }

  if (lstat.isDirectory() && !lstat.isSymbolicLink() && !recursive) {
    const children = await fs.readdir(resolved.targetPath);
    if (children.length > 0) {
      throw makeToolError(
        "InvalidArgs",
        `Non-empty directory requires recursive: true to delete: ${resolved.normalizedRelPath}`
      );
    }
  }

  await fs.rm(resolved.targetPath, { recursive: true, force: true });
  return {
    path: resolved.normalizedRelPath,
    deleted: true,
  };
}

let streamTempSeq = 1;

export async function openFileReadStreamOnDisk(resolved: ResolvedDataPath): Promise<{
  normalizedRelPath: string;
  filename: string;
  size: number;
  mtimeMs: number;
  createStream: () => NodeJS.ReadableStream;
}> {
  const lstat = await lstatOrNull(resolved.targetPath);
  if (!lstat) {
    throw makeToolError(
      "NotFound",
      `File not found: ${resolved.normalizedRelPath}`
    );
  }
  let realFile: string;
  try {
    realFile = await fs.realpath(resolved.targetPath);
  } catch {
    throw new PathOutOfBoundsError("Broken symlink cannot be resolved safely");
  }
  if (!isWithinPath(realFile, resolved.realRoot)) {
    throw new PathOutOfBoundsError("File symlink escapes fence");
  }
  const st = await fs.stat(realFile);
  if (!st.isFile()) {
    throw makeToolError(
      "InvalidArgs",
      `Target is not a regular file: ${resolved.normalizedRelPath}`
    );
  }
  return {
    normalizedRelPath: resolved.normalizedRelPath,
    filename: path.basename(resolved.targetPath),
    size: st.size,
    mtimeMs: st.mtimeMs,
    createStream: () => createReadStream(realFile),
  };
}

export async function writeFileFromStreamOnDisk(params: {
  dataRoot: string;
  workspaces: WorkspaceEntryData[];
  ensureDesktopDir: () => Promise<void>;
  serialQueue: KeyedSerialQueue;
  relPath: string;
  stream: NodeJS.ReadableStream;
  overwrite?: boolean;
  createParents?: boolean;
  signal?: AbortSignal;
}): Promise<{ path: string; bytes_written: number }> {
  const resolved = await resolveDataRelativePath({
    dataRoot: params.dataRoot,
    workspaces: params.workspaces,
    relPath: params.relPath,
    ensureDesktopDir: params.ensureDesktopDir,
  });

  assertNotPermissionsConfig(resolved.normalizedRelPath);
  if (resolved.isScopeRoot) {
    throw new PathOutOfBoundsError("Cannot overwrite scope root as a file");
  }

  const overwrite = Boolean(params.overwrite);
  const createParents = Boolean(params.createParents);
  const parentDir = path.dirname(resolved.targetPath);

  let bytesWritten = 0;

  await params.serialQueue.run(resolved.targetPath, async () => {
    const parentStat = await lstatOrNull(parentDir);
    if (!parentStat) {
      if (!createParents) {
        throw makeToolError(
          "NotFound",
          `Parent directory does not exist: ${resolved.normalizedRelPath}`
        );
      }
      await fs.mkdir(parentDir, { recursive: true });
    } else {
      const realParent = await fs.realpath(parentDir);
      if (!isWithinPath(realParent, resolved.realRoot)) {
        throw new PathOutOfBoundsError("Parent directory escapes fence");
      }
    }

    const existingStat = await lstatOrNull(resolved.targetPath);
    if (existingStat) {
      if (existingStat.isDirectory()) {
        throw makeToolError(
          "InvalidArgs",
          `Target path is a directory: ${resolved.normalizedRelPath}`
        );
      }
      if (!overwrite) {
        throw makeToolError(
          "AlreadyExists",
          `Destination file already exists: ${resolved.normalizedRelPath}`
        );
      }
    }

    const tmpPath = path.join(
      parentDir,
      `.${path.basename(resolved.targetPath)}.${process.pid}.${streamTempSeq++}.tmp`
    );

    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        bytesWritten += chunk.byteLength;
        cb(null, chunk);
      },
    });

    try {
      const outStream = createWriteStream(tmpPath);
      await pipeline(
        params.stream,
        counter,
        outStream,
        params.signal ? { signal: params.signal } : undefined
      );
      await fs.rename(tmpPath, resolved.targetPath);
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  });

  return {
    path: resolved.normalizedRelPath,
    bytes_written: bytesWritten,
  };
}

export async function recordInterceptedExternalUrlOnDisk(
  logFilePath: string,
  entry: Record<string, unknown>
): Promise<void> {
  const resolved = path.resolve(logFilePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.appendFile(resolved, `${JSON.stringify(entry)}\n`, "utf8");
}
