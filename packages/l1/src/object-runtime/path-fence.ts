import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { L0_PLURAL_DIRS, type WorkspaceEntryData } from "./schemas";

export type L0PluralDir = (typeof L0_PLURAL_DIRS)[number];

export class PathOutOfBoundsError extends Error {
  readonly code = "PathOutOfBounds";

  constructor(message = "Path is outside allowed CrabUI data/workspace bounds") {
    super(message);
    this.name = "PathOutOfBounds";
  }
}

export class PermissionConfigProtectedError extends Error {
  readonly code = "PermissionDenied";

  constructor(message = "Writing configs/permissions.yaml directly is forbidden") {
    super(message);
    this.name = "PermissionDenied";
  }
}

export interface ResolvedDataPath {
  normalizedRelPath: string;
  topCategory: L0PluralDir;
  scopeKey: string;
  workspace?: WorkspaceEntryData;
  physicalRoot: string;
  realRoot: string;
  targetPath: string;
  isScopeRoot: boolean;
}

function isWithinPath(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

const PLURAL_SET = new Set<string>(L0_PLURAL_DIRS);

export function parseStrictRelativeSegments(relPath: string): string[] {
  if (typeof relPath !== "string" || relPath.length === 0) {
    throw new PathOutOfBoundsError("Empty or non-string relative path");
  }
  if (relPath.includes("\0") || relPath.includes("\\")) {
    throw new PathOutOfBoundsError("Invalid path separator or null byte");
  }
  if (
    relPath.startsWith("/") ||
    relPath.startsWith("~") ||
    /^[a-zA-Z]:/.test(relPath)
  ) {
    throw new PathOutOfBoundsError(`Absolute or home path rejected: ${relPath}`);
  }

  const segments = relPath.split("/");
  for (const seg of segments) {
    if (seg.length === 0 || seg === "." || seg === "..") {
      throw new PathOutOfBoundsError(`Illegal path segment in: ${relPath}`);
    }
  }
  return segments;
}

async function assertTargetWithinRealRoot(
  targetLexical: string,
  realRoot: string,
  depth = 0
): Promise<void> {
  if (depth > 24) {
    throw new PathOutOfBoundsError("Symbolic link resolution exceeded max depth");
  }

  let cur = path.resolve(targetLexical);
  while (true) {
    let lstat;
    try {
      lstat = await fs.lstat(cur);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        const parent = path.dirname(cur);
        if (parent === cur) {
          throw new PathOutOfBoundsError("Unable to locate existing ancestor within fence");
        }
        cur = parent;
        continue;
      }
      throw new PathOutOfBoundsError(`Cannot inspect path ancestor: ${cur}`);
    }

    try {
      const realExisting = await fs.realpath(cur);
      if (!isWithinPath(realExisting, realRoot)) {
        throw new PathOutOfBoundsError(
          `Resolved realpath escapes root fence: ${targetLexical}`
        );
      }
      return;
    } catch (err) {
      if (err instanceof PathOutOfBoundsError) {
        throw err;
      }
      const code = (err as NodeJS.ErrnoException).code;
      // 悬空软链在 fs.realpath 时会抛 ENOENT，若直接回退祖先目录会导致写操作穿透软链越界落盘
      if (lstat.isSymbolicLink() && code === "ENOENT") {
        const rawLink = await fs.readlink(cur);
        const resolvedLink = path.resolve(path.dirname(cur), rawLink);
        await assertTargetWithinRealRoot(resolvedLink, realRoot, depth + 1);
        return;
      }
      throw new PathOutOfBoundsError(
        `Symlink or realpath validation failed for: ${targetLexical}`
      );
    }
  }
}

export async function resolveDataRelativePath(options: {
  dataRoot: string;
  workspaces: WorkspaceEntryData[];
  relPath: string;
  ensureDesktopDir?: () => Promise<void>;
}): Promise<ResolvedDataPath> {
  const { dataRoot, workspaces, relPath, ensureDesktopDir } = options;
  const segments = parseStrictRelativeSegments(relPath);
  const top = segments[0];

  if (!PLURAL_SET.has(top)) {
    throw new PathOutOfBoundsError(`Unknown L0 top directory: ${top}`);
  }

  const topCategory = top as L0PluralDir;
  const normalizedRelPath = segments.join("/");

  if (topCategory === "workspaces") {
    if (segments.length < 2) {
      throw new PathOutOfBoundsError(
        "Bare 'workspaces' virtual root cannot be accessed directly"
      );
    }
    const wsName = segments[1];
    const ws = workspaces.find((item) => item.name === wsName);
    if (!ws) {
      throw new PathOutOfBoundsError(`Unregistered workspace: ${wsName}`);
    }

    if (ws.name === "desktop" && ensureDesktopDir) {
      await ensureDesktopDir();
    }

    const physicalRoot =
      ws.source === "mounted"
        ? path.resolve(ws.host_path ?? "")
        : path.join(dataRoot, "workspaces", ws.name);

    let realRoot: string;
    try {
      realRoot = await fs.realpath(physicalRoot);
    } catch {
      throw new PathOutOfBoundsError(
        `Workspace root does not exist or is invalid: ${wsName}`
      );
    }

    if (ws.source === "crabui") {
      const realWorkspacesParent = await fs.realpath(
        path.join(dataRoot, "workspaces")
      );
      if (!isWithinPath(realRoot, realWorkspacesParent)) {
        throw new PathOutOfBoundsError(
          `Managed workspace root symlink escape detected: ${wsName}`
        );
      }
    }

    const subSegments = segments.slice(2);
    const targetPath = path.resolve(physicalRoot, ...subSegments);
    if (!isWithinPath(targetPath, physicalRoot)) {
      throw new PathOutOfBoundsError(`Lexical escape out of workspace: ${relPath}`);
    }

    await assertTargetWithinRealRoot(targetPath, realRoot);

    return {
      normalizedRelPath,
      topCategory,
      scopeKey: `workspaces/${ws.name}`,
      workspace: ws,
      physicalRoot,
      realRoot,
      targetPath,
      isScopeRoot: subSegments.length === 0,
    };
  }

  const physicalRoot = path.join(dataRoot, topCategory);
  let realRoot: string;
  try {
    realRoot = await fs.realpath(physicalRoot);
  } catch {
    throw new PathOutOfBoundsError(`L0 directory missing: ${topCategory}`);
  }

  const subSegments = segments.slice(1);
  const targetPath = path.resolve(physicalRoot, ...subSegments);
  if (!isWithinPath(targetPath, physicalRoot)) {
    throw new PathOutOfBoundsError(`Lexical escape out of ${topCategory}: ${relPath}`);
  }

  await assertTargetWithinRealRoot(targetPath, realRoot);

  return {
    normalizedRelPath,
    topCategory,
    scopeKey: topCategory,
    physicalRoot,
    realRoot,
    targetPath,
    isScopeRoot: subSegments.length === 0,
  };
}

async function safeRealpathOrResolved(p: string): Promise<string> {
  const resolved = path.resolve(p);
  try {
    return await fs.realpath(resolved);
  } catch {
    return resolved;
  }
}

const AUTOFSMOUNT_PREFIXES = ["/Network", "/dev", "/proc", "/cores"];

export async function isMountableHostDirectory(options: {
  candidatePath: string;
  dataRoot: string;
  homedir?: string;
}): Promise<boolean> {
  const resolvedCandidate = path.resolve(options.candidatePath);
  if (path.parse(resolvedCandidate).root === resolvedCandidate) {
    return false;
  }
  // macOS 对 /Network 等挂载点执行 realpath/readdir 会触发 autofs 长期挂起
  if (
    AUTOFSMOUNT_PREFIXES.some(
      (prefix) =>
        resolvedCandidate === prefix ||
        resolvedCandidate.startsWith(`${prefix}/`)
    )
  ) {
    return false;
  }

  const realCandidate = await safeRealpathOrResolved(resolvedCandidate);
  if (path.parse(realCandidate).root === realCandidate) {
    return false;
  }

  const resolvedHome = path.resolve(options.homedir ?? os.homedir());
  const realHome = await safeRealpathOrResolved(resolvedHome);
  if (resolvedCandidate === resolvedHome || realCandidate === realHome) {
    return false;
  }

  const resolvedData = path.resolve(options.dataRoot);
  const realData = await safeRealpathOrResolved(resolvedData);
  if (resolvedCandidate === resolvedData || realCandidate === realData) {
    return false;
  }

  for (const dir of L0_PLURAL_DIRS) {
    const pluralAbs = path.join(resolvedData, dir);
    const pluralReal = await safeRealpathOrResolved(pluralAbs);
    if (dir === "workspaces") {
      if (resolvedCandidate === pluralAbs || realCandidate === pluralReal) {
        return false;
      }
      const desktopAbs = path.join(pluralAbs, "desktop");
      const desktopReal = await safeRealpathOrResolved(desktopAbs);
      if (resolvedCandidate === desktopAbs || realCandidate === desktopReal) {
        return false;
      }
    } else if (
      isWithinPath(resolvedCandidate, pluralAbs) ||
      isWithinPath(realCandidate, pluralReal)
    ) {
      return false;
    }
  }

  return true;
}
