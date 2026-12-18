import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { buildApps } from "./build-apps.mjs";
import { buildSdk } from "./build-sdk.mjs";
import { collectFonts } from "./collect-fonts.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TSC_BIN = path.join(ROOT_DIR, "node_modules", "typescript", "bin", "tsc");

function runNode(args, cwd = ROOT_DIR) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command exited with code ${code}`));
    });
  });
}

await collectFonts();

const uiDir = path.join(ROOT_DIR, "packages", "ui");
await fs.rm(path.join(uiDir, "dist"), { recursive: true, force: true });
await runNode([
  TSC_BIN,
  "-p",
  path.join(uiDir, "tsconfig.json"),
  "--noEmit",
  "false",
  "--declaration",
  "true",
  "--outDir",
  path.join(uiDir, "dist"),
]);
await fs.mkdir(path.join(uiDir, "dist", "theme"), { recursive: true });
await fs.copyFile(
  path.join(uiDir, "src", "theme", "tokens.css"),
  path.join(uiDir, "dist", "theme", "tokens.css")
);

const bridgeDir = path.join(ROOT_DIR, "packages", "shell-bridge");
await fs.rm(path.join(bridgeDir, "dist"), { recursive: true, force: true });
await runNode([
  TSC_BIN,
  "-p",
  path.join(bridgeDir, "tsconfig.json"),
  "--noEmit",
  "false",
  "--declaration",
  "true",
  "--outDir",
  path.join(bridgeDir, "dist"),
]);

await buildSdk();
await buildApps();

const l2Dir = path.join(ROOT_DIR, "packages", "l2-shell");
await viteBuild({
  configFile: path.join(l2Dir, "vite.config.ts"),
  root: l2Dir,
});

const l1Dir = path.join(ROOT_DIR, "packages", "l1");
const l1Dist = path.join(l1Dir, "dist");
await fs.rm(l1Dist, { recursive: true, force: true });

const l1SharedEsbuild = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  conditions: ["crabui-src"],
  external: ["chokidar", "ssh2", "ws", "yaml", "zod"],
  sourcemap: true,
};

await esbuild({
  ...l1SharedEsbuild,
  entryPoints: [path.join(l1Dir, "src", "index.ts")],
  outfile: path.join(l1Dist, "index.js"),
});

await esbuild({
  ...l1SharedEsbuild,
  entryPoints: [path.join(l1Dir, "src", "cli.ts")],
  outfile: path.join(l1Dist, "cli.js"),
  banner: {
    js: "#!/usr/bin/env node",
  },
});

await fs.chmod(path.join(l1Dist, "cli.js"), 0o755);

const hostElectronPkg = path.join(
  ROOT_DIR,
  "packages",
  "host-electron",
  "package.json"
);
const hasHostElectron = await fs
  .access(hostElectronPkg)
  .then(() => true)
  .catch(() => false);
if (hasHostElectron) {
  const { buildHostElectron } = await import("./build-host-electron.mjs");
  await buildHostElectron();
}
