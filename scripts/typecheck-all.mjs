import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TSC_BIN = path.join(ROOT_DIR, "node_modules", "typescript", "bin", "tsc");

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function runTsc(tsconfigPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSC_BIN, "--noEmit", "-p", tsconfigPath], {
      cwd: ROOT_DIR,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tsc failed for ${tsconfigPath} (code ${code})`));
    });
  });
}

const packageOrder = [
  "ui",
  "shell-bridge",
  "sdk",
  "l1",
  "l2-shell",
  "host-electron",
];
for (const pkg of packageOrder) {
  const tsconfig = path.join(ROOT_DIR, "packages", pkg, "tsconfig.json");
  if (await pathExists(tsconfig)) {
    await runTsc(tsconfig);
  }
}

const builtinAppsDir = path.join(ROOT_DIR, "builtin-apps");
if (await pathExists(builtinAppsDir)) {
  const entries = await fs.readdir(builtinAppsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const tsconfig = path.join(builtinAppsDir, entry.name, "tsconfig.json");
    if (await pathExists(tsconfig)) {
      await runTsc(tsconfig);
    }
  }
}
