import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILTIN_APPS_DIR = path.join(ROOT_DIR, "builtin-apps");
const PREINSTALLED_OUT_DIR = path.join(ROOT_DIR, "assets", "preinstalled-apps");

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function runSubprocess(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited with code ${code}`));
    });
  });
}

export async function buildApps() {
  await fs.mkdir(PREINSTALLED_OUT_DIR, { recursive: true });
  if (!(await pathExists(BUILTIN_APPS_DIR))) {
    return;
  }

  const entries = await fs.readdir(BUILTIN_APPS_DIR, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const appDir = path.join(BUILTIN_APPS_DIR, entry.name);
    const manifestPath = path.join(appDir, "manifest.yaml");
    const pkgJsonPath = path.join(appDir, "package.json");
    if (!(await pathExists(manifestPath)) || !(await pathExists(pkgJsonPath))) {
      continue;
    }

    await runSubprocess("pnpm", ["run", "--dir", appDir, "build"], ROOT_DIR);

    const destDir = path.join(PREINSTALLED_OUT_DIR, entry.name);
    await fs.rm(destDir, { recursive: true, force: true });
    await fs.mkdir(destDir, { recursive: true });
    await fs.copyFile(manifestPath, path.join(destDir, "manifest.yaml"));

    const iconsDir = path.join(appDir, "icons");
    if (await pathExists(iconsDir)) {
      await fs.cp(iconsDir, path.join(destDir, "icons"), { recursive: true });
    }
    const distDir = path.join(appDir, "dist");
    if (await pathExists(distDir)) {
      await fs.cp(distDir, path.join(destDir, "dist"), { recursive: true });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildApps();
}
