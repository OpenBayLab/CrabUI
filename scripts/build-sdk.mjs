import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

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

export async function buildSdk() {
  const sdkDir = path.join(ROOT_DIR, "packages", "sdk");
  const sdkDist = path.join(sdkDir, "dist");
  const assetsSdkDir = path.join(ROOT_DIR, "assets", "sdk");

  await fs.rm(sdkDist, { recursive: true, force: true });
  await runNode([
    TSC_BIN,
    "-p",
    path.join(sdkDir, "tsconfig.json"),
    "--noEmit",
    "false",
    "--declaration",
    "true",
    "--outDir",
    sdkDist,
  ]);

  const browserBundleOut = path.join(sdkDist, "crabui-sdk.js");
  await esbuild({
    entryPoints: [path.join(sdkDir, "src", "browser-bundle.ts")],
    outfile: browserBundleOut,
    bundle: true,
    platform: "browser",
    target: "es2022",
    format: "esm",
    sourcemap: false,
  });

  await fs.mkdir(assetsSdkDir, { recursive: true });
  await Promise.all([
    fs.copyFile(browserBundleOut, path.join(assetsSdkDir, "crabui-sdk.js")),
    fs.copyFile(
      path.join(sdkDist, "index.d.ts"),
      path.join(assetsSdkDir, "index.d.ts")
    ),
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildSdk();
}
