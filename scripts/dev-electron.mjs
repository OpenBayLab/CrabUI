import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as viteBuild } from "vite";
import { buildApps } from "./build-apps.mjs";
import { buildHostElectron } from "./build-host-electron.mjs";
import { buildSdk } from "./build-sdk.mjs";
import { collectFonts } from "./collect-fonts.mjs";

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const HOST_ELECTRON_DIR = path.join(ROOT_DIR, "packages", "host-electron");

await collectFonts();
await buildSdk();
await buildApps();

const l2Dir = path.join(ROOT_DIR, "packages", "l2-shell");
await viteBuild({
  configFile: path.join(l2Dir, "vite.config.ts"),
  root: l2Dir,
});

await buildHostElectron();

const hostRequire = createRequire(path.join(HOST_ELECTRON_DIR, "package.json"));
const electronBin = hostRequire("electron");

const child = spawn(
  electronBin,
  [path.join(HOST_ELECTRON_DIR, "dist", "app")],
  {
    cwd: ROOT_DIR,
    stdio: "inherit",
    env: {
      ...process.env,
      CRABUI_DATA_DIR: path.join(ROOT_DIR, ".dev_data"),
    },
  }
);

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
