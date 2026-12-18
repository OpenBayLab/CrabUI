import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { HostTransfer, HostTransferProgress } from "@crabui/shell-bridge";
import { formatCopyFilename, isIgnoredInternalFilename, sanitizeSingleEntryName } from "./fs-helpers";
import type { ObjectRuntime } from "./index";

function within(parent: string, value: string): boolean {
  const rel = path.relative(parent, value);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
}

function checkName(name: string) {
  if (sanitizeSingleEntryName(name) !== name || (process.platform === "win32" && /\.$|:/.test(name))) {
    throw new Error("Invalid filename: " + name);
  }
}

export async function transferHostEntries(
  runtime: Pick<ObjectRuntime, "resolveDataPath" | "listHostDirectories" | "getPreference" | "dataRoot">,
  request: HostTransfer,
  signal: AbortSignal,
  notify: (event: HostTransferProgress) => void
): Promise<string[]> {
  const { names, workspaceDir, hostSegments, direction, id } = request;
  if (!Array.isArray(names) || !names.length || !Array.isArray(hostSegments) ||
      !["import", "export"].includes(direction) || !workspaceDir.startsWith("workspaces/")) {
    throw new Error("Invalid transfer request");
  }
  for (const name of names) checkName(name);
  const workspace = await runtime.resolveDataPath(workspaceDir);
  if (!workspace.workspace) throw new Error("Workspace required");
  const root = await fs.realpath(workspace.targetPath);
  const host = await fs.realpath((await runtime.listHostDirectories(hostSegments)).hostPath);
  const dataRoot = await fs.realpath(runtime.dataRoot);
  if (within(dataRoot, host)) throw new Error("Select a host directory outside CrabUI data");
  const [source, destination] = direction === "import" ? [host, root] : [root, host];
  if (source === destination) throw new Error("Source and destination are the same");
  const locale = runtime.getPreference().locale;
  const results: string[] = [];
  const created: { file: string; directory: boolean; ino: number }[] = [];
  let bytes = 0;
  let lastUpdate = 0;
  const progress = (file: string, force = false) => {
    if (!force && Date.now() - lastUpdate < 100) return;
    lastUpdate = Date.now();
    notify({ id, completed: results.length, total: names.length, bytes, current: path.basename(file) });
  };

  async function copy(from: string, parent: string, original: string, top: boolean) {
    signal.throwIfAborted();
    checkName(original);
    const stat = await fs.lstat(from);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error("Unsupported link or special file: " + original);
    const real = await fs.realpath(from);
    if (!within(source, real) || !within(destination, await fs.realpath(parent))) {
      throw new Error("Transfer path changed");
    }
    if (stat.isDirectory() && (within(real, destination) || (direction === "import" && within(real, dataRoot)))) {
      throw new Error("Cannot copy a folder into itself or import the data root");
    }
    let attempt = 0;
    for (;;) {
      signal.throwIfAborted();
      const name = attempt ? formatCopyFilename(original, attempt, locale) : original;
      const file = path.join(parent, name);
      let output: fs.FileHandle | undefined;
      try {
        if (stat.isDirectory()) await fs.mkdir(file);
        else output = await fs.open(file, "wx");
      } catch (err) {
        if (!top || (err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        attempt++;
        continue;
      }
      try {
        created.push({ file, directory: !output, ino: (await fs.lstat(file)).ino });
        progress(file);
        if (output) {
          const handle = await fs.open(real, "r");
          try {
            const input = handle.createReadStream();
            input.on("data", (chunk) => {
              bytes += chunk.length;
              progress(file);
            });
            await pipeline(input, output.createWriteStream(), { signal });
          } finally {
            await handle.close();
          }
        } else {
          for (const child of await fs.readdir(real)) {
            if (!isIgnoredInternalFilename(child)) await copy(path.join(real, child), file, child, false);
          }
        }
        return name;
      } finally {
        await output?.close();
      }
    }
  }

  try {
    for (const name of names) {
      const file = path.join(source, name);
      if (direction === "export") await runtime.resolveDataPath(workspaceDir + "/" + name);
      else if (within(dataRoot, await fs.realpath(file))) throw new Error("Cannot import internal data");
      const actual = await copy(file, destination, name, true);
      signal.throwIfAborted();
      results.push(actual);
      progress(actual, true);
    }
    return results;
  } catch (err) {
    // 只撤销这次独占创建的条目，不能递归删除外部进程写入的内容。
    for (const { file, directory, ino } of created.reverse()) {
      try {
        if ((await fs.lstat(file)).ino !== ino) continue;
        if (directory) await fs.rmdir(file);
        else await fs.unlink(file);
      } catch {
        continue;
      }
    }
    throw err;
  }
}
