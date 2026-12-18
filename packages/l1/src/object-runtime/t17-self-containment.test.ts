import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { bootstrapL1 } from "../index";
import {
  AppManifestSchema,
  OFFICIAL_CRAB_APP_IDS,
  PermissionsConfigSchema,
} from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const TMP_ROOT = path.join(MAIN_ROOT, ".tmp");

const EXPECTED_ALL_11_APPS = [
  "audio",
  "docs",
  "editor",
  "images",
  "model-3d",
  "pdf",
  "sheets",
  "slides",
  "vector",
  "videos",
  "web",
];

const EXPECTED_READ_WRITE_APPS = new Set(["editor", "model-3d", "web"]);

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function runSubprocess(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

async function collectScannableMainFiles(dir: string): Promise<string[]> {
  const skippedDirNames = new Set([
    "node_modules",
    "dist",
    ".tmp",
    ".dev_data",
    "fonts",
    "preinstalled-apps",
  ]);
  const textExts = new Set([
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    ".cjs",
    ".json",
    ".yaml",
    ".yml",
    ".md",
    ".html",
    ".css",
  ]);

  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skippedDirNames.has(entry.name)) continue;
      out.push(...(await collectScannableMainFiles(fullPath)));
    } else if (entry.isFile()) {
      if (
        textExts.has(path.extname(entry.name).toLowerCase()) ||
        entry.name === ".gitignore"
      ) {
        out.push(fullPath);
      }
    }
  }
  return out;
}

describe("T17 open-source main repository self-containment & integrity gates", () => {
  it("persists external CDP console log entries via L1RuntimeInstance.appendAppConsoleLog", async () => {
    const sandbox = path.join(TMP_ROOT, `t17-cdp-console-${crypto.randomUUID()}`);
    const homeDir = path.join(sandbox, "home");
    const dataRoot = path.join(sandbox, "data");
    await fs.mkdir(homeDir, { recursive: true });
    await fs.mkdir(path.join(dataRoot, "apps", "editor", "dist"), {
      recursive: true,
    });
    await fs.copyFile(
      path.join(MAIN_ROOT, "builtin-apps", "editor", "manifest.yaml"),
      path.join(dataRoot, "apps", "editor", "manifest.yaml")
    );
    await fs.writeFile(
      path.join(dataRoot, "apps", "editor", "dist", "index.html"),
      "<!doctype html><html><body>ok</body></html>",
      "utf8"
    );

    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: path.join(MAIN_ROOT, "assets"),
      homedir: homeDir,
      port: 0,
      explicitPort: true,
    });

    try {
      await runtime.appendAppConsoleLog({
        appId: "editor",
        runId: "run-cdp-worker",
        level: "error",
        text: "[worker] Dedicated worker syntax failure",
        timestamp: "2026-12-14T08:00:00.000Z",
      });

      const consoleDir = path.join(dataRoot, "apps", "editor", "console");
      const files = await fs.readdir(consoleDir);
      expect(files.length).toBe(1);
      const content = await fs.readFile(
        path.join(consoleDir, files[0]),
        "utf8"
      );
      expect(content).toContain(
        "[2026-12-14T08:00:00.000Z] [ERROR] [worker] Dedicated worker syntax failure"
      );
    } finally {
      await runtime.close().catch(() => undefined);
      await fs.rm(sandbox, { recursive: true, force: true });
    }
  });

  it("verifies zero parent external test directory references across crabui/code/main and strict README.md compliance", async () => {
    const forbiddenParentTestRef = ["..", "e2e"].join("/");
    const files = await collectScannableMainFiles(MAIN_ROOT);
    expect(files.length).toBeGreaterThan(30);

    const violations: string[] = [];
    for (const file of files) {
      const content = await fs.readFile(file, "utf8");
      if (content.includes(forbiddenParentTestRef)) {
        violations.push(path.relative(MAIN_ROOT, file));
      }
    }
    expect(violations).toEqual([]);

    const readmePaths = [
      {
        path: path.join(MAIN_ROOT, "README.md"),
        archAsset: "./docs/assets/architecture.svg",
      },
      {
        path: path.join(MAIN_ROOT, "README.zh-CN.md"),
        archAsset: "./docs/assets/architecture.zh-CN.svg",
      },
    ];

    const forbiddenPhrases = [
      "协同闭环",
      "整理成册",
      "平滑迁机",
      "自托管",
      "编码 Agent",
      "个人 Harness",
      "Agent Harness",
      forbiddenParentTestRef,
    ];

    for (const item of readmePaths) {
      const readmeText = await fs.readFile(item.path, "utf8");
      expect(readmeText.trim().length).toBeGreaterThan(200);
      expect(readmeText).toContain(item.archAsset);
      expect(readmeText).toContain("./docs/assets/demo-crabui.gif");
      expect(readmeText).toContain("./docs/assets/demo-traditional.gif");
      expect(readmeText).not.toMatch(/[\u2014\u2013]/);
      expect(readmeText).not.toContain("——");
      for (const phrase of forbiddenPhrases) {
        expect(readmeText).not.toContain(phrase);
      }
    }
  });

  it("verifies all 11 official Crab App manifests and permissions.yaml seed template completeness", async () => {
    expect(Array.from(OFFICIAL_CRAB_APP_IDS).sort()).toEqual(
      EXPECTED_ALL_11_APPS
    );

    for (const appId of EXPECTED_ALL_11_APPS) {
      const manifestPath = path.join(
        MAIN_ROOT,
        "builtin-apps",
        appId,
        "manifest.yaml"
      );
      const rawManifest = await fs.readFile(manifestPath, "utf8");
      const parsed = AppManifestSchema.parse(YAML.parse(rawManifest));
      expect(parsed.vibe?.supported).toBe(true);
      expect(parsed.attachable).toBe(true);

      if (appId === "model-3d") {
        expect(parsed.tools?.length).toBe(5);
      } else if (appId === "web") {
        expect(parsed.tools?.length).toBe(4);
      }
    }

    const permTemplatePath = path.join(
      MAIN_ROOT,
      "assets",
      "configs-template",
      "permissions.yaml"
    );
    const rawPerms = await fs.readFile(permTemplatePath, "utf8");
    const parsedPerms = PermissionsConfigSchema.parse(YAML.parse(rawPerms));
    expect(Object.keys(parsedPerms.apps).sort()).toEqual(EXPECTED_ALL_11_APPS);

    for (const appId of EXPECTED_ALL_11_APPS) {
      const appPerm = parsedPerms.apps[appId];
      expect(appPerm.network).toBeUndefined();
      expect(appPerm.notification).toBeUndefined();
      expect(Object.keys(appPerm.directories ?? {})).toEqual([
        "workspaces/desktop",
      ]);
      expect(appPerm.directories?.["workspaces/desktop"]).toBe(
        EXPECTED_READ_WRITE_APPS.has(appId) ? "read_write" : "read"
      );
    }

    const preinstalledRoot = path.join(
      MAIN_ROOT,
      "assets",
      "preinstalled-apps"
    );
    if (await pathExists(preinstalledRoot)) {
      const builtDirs = (
        await fs.readdir(preinstalledRoot, { withFileTypes: true })
      )
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
      if (builtDirs.length === EXPECTED_ALL_11_APPS.length) {
        for (const appId of EXPECTED_ALL_11_APPS) {
          const entryHtml = path.join(
            preinstalledRoot,
            appId,
            "dist",
            "index.html"
          );
          const stat = await fs.stat(entryHtml);
          expect(stat.size).toBeGreaterThan(0);
        }
      }
    }
  });

  it(
    "passes typecheck, production build, and unit tests in an isolated copy with packages/host-electron physically removed",
    async () => {
      const isoRoot = path.join(
        TMP_ROOT,
        `t17-no-electron-${crypto.randomUUID()}`
      );
      const isoHome = path.join(isoRoot, ".isolated-home");
      const isoTmp = path.join(isoRoot, ".tmp");
      await fs.mkdir(isoHome, { recursive: true });
      await fs.mkdir(isoTmp, { recursive: true });

      try {
        const rootFiles = [
          "README.md",
          "package.json",
          "pnpm-workspace.yaml",
          "tsconfig.base.json",
          "eslint.config.js",
          "vitest.config.ts",
        ];
        for (const filename of rootFiles) {
          await fs.copyFile(
            path.join(MAIN_ROOT, filename),
            path.join(isoRoot, filename)
          );
        }

        await fs.cp(
          path.join(MAIN_ROOT, "scripts"),
          path.join(isoRoot, "scripts"),
          { recursive: true }
        );

        await fs.mkdir(path.join(isoRoot, "assets"), { recursive: true });
        for (const assetSub of [
          "configs-template",
          "crabui-md-template",
          "onboarding-template",
        ]) {
          await fs.cp(
            path.join(MAIN_ROOT, "assets", assetSub),
            path.join(isoRoot, "assets", assetSub),
            { recursive: true }
          );
        }

        // 构造剔除任何 electron* 条目的根 node_modules 视图
        const isoNodeModules = path.join(isoRoot, "node_modules");
        await fs.mkdir(isoNodeModules, { recursive: true });
        const rootNmEntries = await fs.readdir(
          path.join(MAIN_ROOT, "node_modules"),
          { withFileTypes: true }
        );
        for (const entry of rootNmEntries) {
          if (entry.name.startsWith("electron")) continue;
          await fs.symlink(
            path.join(MAIN_ROOT, "node_modules", entry.name),
            path.join(isoNodeModules, entry.name)
          );
        }

        const copyWorkspaceMemberWithoutDist = async (relDir: string) => {
          const srcDir = path.join(MAIN_ROOT, relDir);
          const dstDir = path.join(isoRoot, relDir);
          await fs.mkdir(dstDir, { recursive: true });
          const entries = await fs.readdir(srcDir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.name === "dist") continue;
            const srcChild = path.join(srcDir, entry.name);
            const dstChild = path.join(dstDir, entry.name);
            if (entry.name === "node_modules") {
              await fs.symlink(srcChild, dstChild);
            } else {
              await fs.cp(srcChild, dstChild, { recursive: true });
            }
          }
        };

        for (const pkg of ["ui", "shell-bridge", "sdk", "l1", "l2-shell"]) {
          await copyWorkspaceMemberWithoutDist(path.join("packages", pkg));
        }

        for (const appId of EXPECTED_ALL_11_APPS) {
          await copyWorkspaceMemberWithoutDist(
            path.join("builtin-apps", appId)
          );
        }

        expect(
          await pathExists(path.join(isoRoot, "packages", "host-electron"))
        ).toBe(false);

        const isolatedEnv: NodeJS.ProcessEnv = {
          ...process.env,
          HOME: isoHome,
          USERPROFILE: isoHome,
          TMPDIR: isoTmp,
        };

        const tcRes = await runSubprocess(
          process.execPath,
          [path.join(isoRoot, "scripts", "typecheck-all.mjs")],
          isoRoot,
          isolatedEnv
        );
        expect(tcRes.code, `typecheck failed: ${tcRes.stderr}\n${tcRes.stdout}`).toBe(0);

        const buildRes = await runSubprocess(
          process.execPath,
          [path.join(isoRoot, "scripts", "build-all.mjs")],
          isoRoot,
          isolatedEnv
        );
        expect(
          buildRes.code,
          `build failed without host-electron: ${buildRes.stderr}\n${buildRes.stdout}`
        ).toBe(0);

        expect(
          await pathExists(path.join(isoRoot, "packages", "l1", "dist", "cli.js"))
        ).toBe(true);
        expect(
          await pathExists(
            path.join(isoRoot, "packages", "l2-shell", "dist", "index.html")
          )
        ).toBe(true);
        for (const appId of EXPECTED_ALL_11_APPS) {
          expect(
            await pathExists(
              path.join(
                isoRoot,
                "assets",
                "preinstalled-apps",
                appId,
                "dist",
                "index.html"
              )
            )
          ).toBe(true);
        }

        const vitestBin = path.join(
          isoRoot,
          "node_modules",
          "vitest",
          "vitest.mjs"
        );
        const testRes = await runSubprocess(
          process.execPath,
          [
            vitestBin,
            "run",
            "packages/l1/src/__tests__/eslint-boundaries.test.ts",
          ],
          isoRoot,
          isolatedEnv
        );
        expect(
          testRes.code,
          `vitest failed without host-electron: ${testRes.stderr}\n${testRes.stdout}`
        ).toBe(0);
      } finally {
        await fs.rm(isoRoot, { recursive: true, force: true });
      }
    },
    180000
  );
});
