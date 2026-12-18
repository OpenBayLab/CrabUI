import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  DataRootMigrationProgressEvent,
  DataRootStorageOverview,
  L0PluralDirName,
  L0SubdirStorageItem,
} from "@crabui/shell-bridge";
import { isIgnoredInternalFilename } from "./fs-helpers";
import { atomicWriteUtf8 } from "./l0-objects";
import { L0_PLURAL_DIRS, type WorkspaceEntryData } from "./schemas";

const AUTOFSMOUNT_PREFIXES = ["/Network", "/dev", "/proc", "/cores"];

function makeInvalidArgsError(message: string): Error {
  const err = new Error(message);
  err.name = "InvalidArgs";
  return err;
}

function isWithinPath(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

// 目标路径在迁移前常尚不存在，需向上定位最深已存在祖先执行 realpath 再拼接尾部，防止 macOS /var -> /private/var 软链绕过嵌套校验
export async function resolveCanonicalWithMissingTail(
  rawPath: string
): Promise<string> {
  const resolved = path.resolve(rawPath);
  const tailSegments: string[] = [];
  let cursor = resolved;

  while (true) {
    try {
      const realExisting = await fs.realpath(cursor);
      return tailSegments.length > 0
        ? path.join(realExisting, ...tailSegments.reverse())
        : realExisting;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        return resolved;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return resolved;
      }
      tailSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export function expandTildeTargetDir(
  rawTargetDir: string,
  homedir: string
): string {
  const trimmed = rawTargetDir.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw makeInvalidArgsError("Target data root path must be a non-empty string");
  }
  if (trimmed === "~") {
    return path.resolve(homedir);
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.resolve(homedir, trimmed.slice(2));
  }
  if (!path.isAbsolute(trimmed)) {
    throw makeInvalidArgsError(
      `Target data root must be an absolute host path: ${rawTargetDir}`
    );
  }
  return path.resolve(trimmed);
}

export async function validateDataRootMigrationTarget(params: {
  rawTargetDir: string;
  currentDataRoot: string;
  homedir?: string;
  workspaces?: WorkspaceEntryData[];
}): Promise<{
  targetAbs: string;
  targetCanonical: string;
  currentCanonical: string;
  homeAbs: string;
}> {
  const homeAbs = path.resolve(params.homedir ?? os.homedir());
  const targetAbs = expandTildeTargetDir(params.rawTargetDir, homeAbs);

  if (path.parse(targetAbs).root === targetAbs) {
    throw makeInvalidArgsError("Cannot use filesystem root as DATA_ROOT");
  }

  if (
    AUTOFSMOUNT_PREFIXES.some(
      (prefix) => targetAbs === prefix || targetAbs.startsWith(`${prefix}/`)
    )
  ) {
    throw makeInvalidArgsError(`System virtual mount cannot be DATA_ROOT: ${targetAbs}`);
  }

  const [targetCanonical, currentCanonical, homeCanonical] = await Promise.all([
    resolveCanonicalWithMissingTail(targetAbs),
    resolveCanonicalWithMissingTail(params.currentDataRoot),
    resolveCanonicalWithMissingTail(homeAbs),
  ]);

  if (path.parse(targetCanonical).root === targetCanonical) {
    throw makeInvalidArgsError("Cannot use filesystem root as DATA_ROOT");
  }

  if (targetAbs === homeAbs || targetCanonical === homeCanonical) {
    throw makeInvalidArgsError("Cannot use user home directory root directly as DATA_ROOT");
  }

  if (targetAbs === path.resolve(params.currentDataRoot) || targetCanonical === currentCanonical) {
    throw makeInvalidArgsError("Target directory is identical to current DATA_ROOT");
  }

  if (
    isWithinPath(targetCanonical, currentCanonical) ||
    isWithinPath(currentCanonical, targetCanonical) ||
    isWithinPath(targetAbs, path.resolve(params.currentDataRoot)) ||
    isWithinPath(path.resolve(params.currentDataRoot), targetAbs)
  ) {
    throw makeInvalidArgsError(
      "Target directory cannot be nested inside or be an ancestor of current DATA_ROOT"
    );
  }

  if (params.workspaces) {
    for (const ws of params.workspaces) {
      if (ws.source === "mounted" && ws.host_path) {
        const wsCanonical = await resolveCanonicalWithMissingTail(ws.host_path);
        if (
          isWithinPath(targetCanonical, wsCanonical) ||
          isWithinPath(wsCanonical, targetCanonical)
        ) {
          throw makeInvalidArgsError(
            `Target directory conflicts with mounted workspace "${ws.name}"`
          );
        }
      }
    }
  }

  let existingStat = null;
  try {
    existingStat = await fs.lstat(targetAbs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw makeInvalidArgsError(
        `Unable to inspect target directory: ${(err as Error).message}`
      );
    }
  }

  if (existingStat) {
    let dirStat = existingStat;
    if (existingStat.isSymbolicLink()) {
      try {
        dirStat = await fs.stat(targetAbs);
      } catch {
        throw makeInvalidArgsError("Target path is a broken symbolic link");
      }
    }
    if (!dirStat.isDirectory()) {
      throw makeInvalidArgsError("Target path already exists and is not a directory");
    }
    const existingEntries = (await fs.readdir(targetAbs)).filter(
      (name) => name !== ".DS_Store"
    );
    if (existingEntries.length > 0) {
      throw makeInvalidArgsError(
        `Target directory already exists and contains conflicting files (${existingEntries[0]})`
      );
    }
  }

  return {
    targetAbs,
    targetCanonical,
    currentCanonical,
    homeAbs,
  };
}

async function measureTreeStats(
  dirAbs: string
): Promise<{ fileCount: number; totalBytes: number }> {
  let fileCount = 0;
  let totalBytes = 0;

  async function walk(cur: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (isIgnoredInternalFilename(entry.name)) continue;
      const full = path.join(cur, entry.name);
      const lstat = await fs.lstat(full).catch(() => null);
      if (!lstat) continue;
      if (lstat.isSymbolicLink()) {
        fileCount += 1;
        continue;
      }
      if (lstat.isDirectory()) {
        await walk(full);
      } else if (lstat.isFile()) {
        fileCount += 1;
        totalBytes += lstat.size;
      }
    }
  }

  await walk(dirAbs);
  return { fileCount, totalBytes };
}

async function copyTreePreservingLinks(
  srcDir: string,
  destDir: string
): Promise<void> {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (isIgnoredInternalFilename(entry.name)) continue;
    const srcChild = path.join(srcDir, entry.name);
    const destChild = path.join(destDir, entry.name);
    const lstat = await fs.lstat(srcChild);
    if (lstat.isSymbolicLink()) {
      const linkTarget = await fs.readlink(srcChild);
      await fs.symlink(linkTarget, destChild);
    } else if (lstat.isDirectory()) {
      await copyTreePreservingLinks(srcChild, destChild);
    } else if (lstat.isFile()) {
      await fs.copyFile(srcChild, destChild);
    }
  }
}

export async function movePluralSubdirWithVerify(params: {
  srcDir: string;
  destDir: string;
  forceCrossDeviceCopy?: boolean;
}): Promise<"renamed" | "copied"> {
  const { srcDir, destDir, forceCrossDeviceCopy = false } = params;
  await fs.mkdir(srcDir, { recursive: true });

  if (!forceCrossDeviceCopy) {
    try {
      await fs.rename(srcDir, destDir);
      return "renamed";
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EXDEV") {
        throw err;
      }
    }
  }

  const expectedStats = await measureTreeStats(srcDir);
  await copyTreePreservingLinks(srcDir, destDir);
  const copiedStats = await measureTreeStats(destDir);
  if (
    copiedStats.fileCount !== expectedStats.fileCount ||
    copiedStats.totalBytes !== expectedStats.totalBytes
  ) {
    await fs.rm(destDir, { recursive: true, force: true }).catch(() => undefined);
    throw new Error(
      `Cross-device migration verification mismatch for ${path.basename(srcDir)}`
    );
  }
  await fs.rm(srcDir, { recursive: true, force: true });
  return "copied";
}

export async function computeStorageOverviewOnDisk(
  dataRoot: string
): Promise<DataRootStorageOverview> {
  const items: L0SubdirStorageItem[] = [];
  let totalBytes = 0;

  for (const dir of L0_PLURAL_DIRS) {
    const dirAbs = path.join(dataRoot, dir);
    const stats = await measureTreeStats(dirAbs);
    items.push({
      dir: dir as L0PluralDirName,
      size_bytes: stats.totalBytes,
      file_count: stats.fileCount,
    });
    totalBytes += stats.totalBytes;
  }

  return {
    total_bytes: totalBytes,
    items,
  };
}

export async function executePluralDirsMigrationOnDisk(params: {
  oldDataRoot: string;
  newDataRoot: string;
  homeAbs: string;
  defaultDataRoot: string;
  forceCrossDeviceCopy?: boolean;
  onProgress?: (event: DataRootMigrationProgressEvent) => void | Promise<void>;
}): Promise<void> {
  const {
    oldDataRoot,
    newDataRoot,
    homeAbs,
    defaultDataRoot,
    forceCrossDeviceCopy = false,
    onProgress,
  } = params;

  await fs.mkdir(newDataRoot, { recursive: true });

  const movedRecords: Array<{ dir: L0PluralDirName; mode: "renamed" | "copied" }> =
    [];

  const stagePlan: Array<{
    dir: L0PluralDirName;
    stage: DataRootMigrationProgressEvent["stage"];
    percent: number;
  }> = [
    { dir: "configs", stage: "configs_sessions", percent: 24 },
    { dir: "sessions", stage: "configs_sessions", percent: 34 },
    { dir: "notifications", stage: "configs_sessions", percent: 40 },
    { dir: "logs", stage: "configs_sessions", percent: 45 },
    { dir: "workspaces", stage: "workspaces_apps", percent: 64 },
    { dir: "apps", stage: "workspaces_apps", percent: 78 },
  ];

  try {
    for (const step of stagePlan) {
      await onProgress?.({
        from_root: oldDataRoot,
        to_root: newDataRoot,
        stage: step.stage,
        percent: step.percent,
      });
      const srcDir = path.join(oldDataRoot, step.dir);
      const destDir = path.join(newDataRoot, step.dir);
      const mode = await movePluralSubdirWithVerify({
        srcDir,
        destDir,
        forceCrossDeviceCopy,
      });
      movedRecords.push({ dir: step.dir, mode });
    }
  } catch (err) {
    for (const moved of movedRecords.reverse()) {
      const fromNew = path.join(newDataRoot, moved.dir);
      const backOld = path.join(oldDataRoot, moved.dir);
      await movePluralSubdirWithVerify({
        srcDir: fromNew,
        destDir: backOld,
      }).catch(() => undefined);
    }
    throw err;
  }

  try {
    const remaining = await fs.readdir(oldDataRoot);
    if (remaining.every((name) => name === ".DS_Store")) {
      for (const name of remaining) {
        await fs.rm(path.join(oldDataRoot, name), { force: true });
      }
      await fs.rmdir(oldDataRoot).catch(() => undefined);
    }
  } catch {
    // 旧目录若已不存在或无法移除空壳不影响新根目录运行
  }

  await onProgress?.({
    from_root: oldDataRoot,
    to_root: newDataRoot,
    stage: "pointer",
    percent: 88,
  });

  const bootstrapPointerPath = path.join(homeAbs, ".crabui_bootstrap.json");
  const [newCanonical, defaultCanonical] = await Promise.all([
    resolveCanonicalWithMissingTail(newDataRoot),
    resolveCanonicalWithMissingTail(defaultDataRoot),
  ]);

  if (newDataRoot === defaultDataRoot || newCanonical === defaultCanonical) {
    await fs.rm(bootstrapPointerPath, { force: true });
  } else {
    await atomicWriteUtf8(
      bootstrapPointerPath,
      `${JSON.stringify({ data_root: newDataRoot }, null, 2)}\n`
    );
  }
}
