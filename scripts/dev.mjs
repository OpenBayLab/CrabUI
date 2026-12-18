import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSdk } from "./build-sdk.mjs";
import { collectFonts } from "./collect-fonts.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await collectFonts();
await buildSdk();

const children = [
  spawn(
    "pnpm",
    [
      "exec",
      "tsx",
      "watch",
      "packages/l1/src/cli.ts",
      "start",
      "--data-dir",
      path.join(ROOT_DIR, ".dev_data"),
      "--port",
      "19720",
    ],
    { cwd: ROOT_DIR, stdio: "inherit" }
  ),
  spawn("pnpm", ["run", "--dir", "packages/l2-shell", "dev"], {
    cwd: ROOT_DIR,
    stdio: "inherit",
  }),
];

const shutdown = () => {
  for (const child of children) {
    if (!child.killed) {
      child.kill("SIGTERM");
    }
  }
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
