import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildHostElectron } from "./build-host-electron.mjs";

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const HOST_ELECTRON_DIR = path.join(ROOT_DIR, "packages", "host-electron");

const PLATFORM_CONFIG = {
  darwin: {
    cliArgs: ["--mac"],
    expectedExtensions: [".dmg", ".zip"],
  },
  windows: {
    cliArgs: ["--win", "--x64"],
    expectedExtensions: [".exe", ".zip"],
  },
  linux: {
    cliArgs: ["--linux", "--x64"],
    expectedExtensions: [".AppImage", ".tar.gz"],
  },
};

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function runNodeScript(scriptArgs, cwd, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, scriptArgs, {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        ...envOverrides,
      },
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Process exited with code ${code}`));
    });
  });
}

async function ensureProductionPrerequisitesBuilt() {
  const requiredArtifacts = [
    path.join(ROOT_DIR, "packages", "l2-shell", "dist", "index.html"),
    path.join(ROOT_DIR, "packages", "l1", "dist", "index.js"),
    path.join(ROOT_DIR, "assets", "fonts", "fonts.css"),
    path.join(ROOT_DIR, "assets", "sdk", "crabui-sdk.js"),
    path.join(ROOT_DIR, "assets", "sdk", "index.d.ts"),
    path.join(ROOT_DIR, "assets", "preinstalled-apps", "editor", "dist", "index.html"),
    path.join(ROOT_DIR, "assets", "preinstalled-apps", "web", "dist", "index.html"),
  ];

  for (const artifact of requiredArtifacts) {
    if (!(await pathExists(artifact))) {
      await runNodeScript(
        [path.join(ROOT_DIR, "scripts", "build-all.mjs")],
        ROOT_DIR
      );
      return;
    }
  }

  await buildHostElectron();
}

async function assertNonEmptyPackages(outputDir, expectedExtensions) {
  const entries = await fs.readdir(outputDir, { withFileTypes: true });
  const files = entries.filter((e) => e.isFile()).map((e) => e.name);

  for (const ext of expectedExtensions) {
    const matched = files.find((name) =>
      name.toLowerCase().endsWith(ext.toLowerCase())
    );
    if (!matched) {
      throw new Error(
        `Missing expected packaged artifact (*${ext}) in ${outputDir}. Found: ${files.join(", ") || "(none)"}`
      );
    }
    const stat = await fs.stat(path.join(outputDir, matched));
    if (stat.size <= 0) {
      throw new Error(`Packaged artifact ${matched} is empty (0 bytes)`);
    }
  }
}

const targetKey = process.argv[2];
const spec = targetKey ? PLATFORM_CONFIG[targetKey] : undefined;
if (!spec) {
  process.stderr.write(
    "Usage: node ./scripts/pack-electron.mjs <darwin|windows|linux>\n"
  );
  process.exit(1);
}

// 固定关闭本机钥匙串代码签名证书自动探测，确保在无开发者证书环境下全程免人工干预完成跨平台编译打包
process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";

await ensureProductionPrerequisitesBuilt();

const outputDir = path.join(ROOT_DIR, "dist", targetKey);
await fs.rm(outputDir, { recursive: true, force: true });
await fs.mkdir(outputDir, { recursive: true });

const hostRequire = createRequire(path.join(HOST_ELECTRON_DIR, "package.json"));
const electronBuilderPkgPath = hostRequire.resolve(
  "electron-builder/package.json"
);
const electronBuilderPkg = JSON.parse(
  await fs.readFile(electronBuilderPkgPath, "utf8")
);
const binRel =
  typeof electronBuilderPkg.bin === "string"
    ? electronBuilderPkg.bin
    : electronBuilderPkg.bin["electron-builder"];
const electronBuilderCli = path.resolve(
  path.dirname(electronBuilderPkgPath),
  binRel
);

const electronPkg = JSON.parse(
  await fs.readFile(hostRequire.resolve("electron/package.json"), "utf8")
);

await runNodeScript(
  [
    electronBuilderCli,
    "--config",
    "electron-builder.yml",
    ...spec.cliArgs,
    "--publish",
    "never",
    `--config.electronVersion=${electronPkg.version}`,
    `--config.directories.output=${path.relative(HOST_ELECTRON_DIR, outputDir)}`,
  ],
  HOST_ELECTRON_DIR,
  {
    CSC_IDENTITY_AUTO_DISCOVERY: "false",
  }
);

await assertNonEmptyPackages(outputDir, spec.expectedExtensions);
