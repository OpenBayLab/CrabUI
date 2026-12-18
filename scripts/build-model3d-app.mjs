import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL3D_APP_DIR = path.join(ROOT_DIR, "builtin-apps", "model-3d");
const MODEL3D_DIST_DIR = path.join(MODEL3D_APP_DIR, "dist");
const VITE_BIN = path.join(ROOT_DIR, "node_modules", "vite", "bin", "vite.js");

function runViteBuild() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [VITE_BIN, "build"], {
      cwd: MODEL3D_APP_DIR,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`vite build failed for builtin-apps/model-3d (code ${code})`));
    });
  });
}

export async function buildModel3dApp() {
  await runViteBuild();

  const requireFromApp = createRequire(path.join(MODEL3D_APP_DIR, "package.json"));
  const threeEntry = requireFromApp.resolve("three");
  const threeRoot = path.resolve(path.dirname(threeEntry), "..");
  const dracoSrcDir = path.join(threeRoot, "examples", "jsm", "libs", "draco", "gltf");
  const dracoDestDir = path.join(MODEL3D_DIST_DIR, "draco");

  await fs.mkdir(dracoDestDir, { recursive: true });
  await Promise.all([
    fs.copyFile(
      path.join(dracoSrcDir, "draco_decoder.js"),
      path.join(dracoDestDir, "draco_decoder.js")
    ),
    fs.copyFile(
      path.join(dracoSrcDir, "draco_decoder.wasm"),
      path.join(dracoDestDir, "draco_decoder.wasm")
    ),
    fs.copyFile(
      path.join(dracoSrcDir, "draco_wasm_wrapper.js"),
      path.join(dracoDestDir, "draco_wasm_wrapper.js")
    ),
  ]);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildModel3dApp();
}
