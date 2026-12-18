import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createObjectRuntime, type ObjectRuntime } from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");
const TMP_ROOT = path.join(MAIN_ROOT, ".tmp");

const activeSandboxes: string[] = [];
const activeRuntimes: ObjectRuntime[] = [];

afterEach(async () => {
  while (activeRuntimes.length > 0) {
    const rt = activeRuntimes.pop();
    if (rt) {
      await rt.close().catch(() => undefined);
    }
  }
  while (activeSandboxes.length > 0) {
    const dir = activeSandboxes.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

async function makeSandbox() {
  const root = path.join(TMP_ROOT, `ws-skills-${crypto.randomUUID()}`);
  const homeDir = path.join(root, "home");
  const dataRoot = path.join(root, "data");
  const externalMountDir = path.join(homeDir, "projects", "ext-repo");
  await fs.mkdir(externalMountDir, { recursive: true });
  activeSandboxes.push(root);
  return { root, homeDir, dataRoot, externalMountDir };
}

async function assertWorkspaceCrabuiSkillsTree(
  wsRoot: string,
  expectedDynamicAppIds: string[]
) {
  const crabuiMd = await fs.readFile(path.join(wsRoot, "CRABUI.md"), "utf8");
  expect(crabuiMd).toContain("./.crabui/skills/");
  expect(crabuiMd).toContain("crabui-app-dev");

  const skillsDir = path.join(wsRoot, ".crabui", "skills");
  const skillEntries = (await fs.readdir(skillsDir)).sort();
  const expectedDirs = [
    "crabui-app-dev",
    ...expectedDynamicAppIds.map((id) => `crabui-app-${id}`),
  ].sort();
  expect(skillEntries).toEqual(expectedDirs);

  const devSkillDir = path.join(skillsDir, "crabui-app-dev");
  const devTopEntries = (await fs.readdir(devSkillDir)).sort();
  expect(devTopEntries).toEqual(["SKILL.md", "sdk"]);

  const devSkillMd = await fs.readFile(
    path.join(devSkillDir, "SKILL.md"),
    "utf8"
  );
  expect(devSkillMd).toContain("name: crabui-app-dev");
  expect(devSkillMd).toContain("<DATA_ROOT>/apps/<app_id>/");

  const sdkFiles = (await fs.readdir(path.join(devSkillDir, "sdk"))).sort();
  expect(sdkFiles).toEqual(["crabui-sdk.js", "index.d.ts"]);

  const sdkDts = await fs.readFile(
    path.join(devSkillDir, "sdk", "index.d.ts"),
    "utf8"
  );
  expect(sdkDts).toContain("registerTools");
  expect(sdkDts).toContain("invoke");

  for (const appId of expectedDynamicAppIds) {
    const dynMd = await fs.readFile(
      path.join(skillsDir, `crabui-app-${appId}`, "SKILL.md"),
      "utf8"
    );
    expect(dynMd).toContain(`name: crabui-app-${appId}`);
    expect(dynMd).toContain("CallAppTool");
  }
}

describe("Workspace CRABUI.md and .crabui/skills injection, auto-replacement, and dynamic app skills sync", () => {
  it("repairs concurrent workspace changes without deleting unmanaged skills", async () => {
    const { homeDir, dataRoot } = await makeSandbox();
    const runtime = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT, homedir: homeDir });
    await runtime.init();
    activeRuntimes.push(runtime);
    const root = path.join(dataRoot, "workspaces", "desktop");
    const custom = path.join(root, ".crabui", "skills", "user-review");
    await fs.mkdir(custom);
    await fs.writeFile(path.join(custom, "SKILL.md"), "local instructions");
    const managed = path.join(root, "CRABUI.md");
    const expected = await fs.readFile(managed, "utf8");
    await fs.writeFile(managed, "stale");
    await Promise.all(Array.from({ length: 5 }, () => runtime.ensureWorkspaceCrabuiMd("desktop")));
    expect(await fs.readFile(managed, "utf8")).toBe(expected);
    expect(await fs.readFile(path.join(custom, "SKILL.md"), "utf8")).toBe("local instructions");
    expect((await runtime.ensureWorkspaceCrabuiMd("desktop")).changed).toBe(false);
  });

  it("injects into desktop, created, and mounted workspaces, hides metadata from DesktopCanvas, replaces outdated files, and dynamically adds/removes app tool skills", async () => {
    const { homeDir, dataRoot, externalMountDir } = await makeSandbox();
    const runtime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      homedir: homeDir,
    });
    await runtime.init();
    activeRuntimes.push(runtime);

    const desktopRoot = path.join(dataRoot, "workspaces", "desktop");
    await assertWorkspaceCrabuiSkillsTree(desktopRoot, ["model-3d", "web"]);

    // 桌面壁纸快照隐藏 .crabui 与 CRABUI.md，而目录列表接口仍正常可见
    const desktopSnap = await runtime.getDesktopSnapshot();
    expect(desktopSnap.items.some((i) => i.name === ".crabui")).toBe(false);
    expect(desktopSnap.items.some((i) => i.name === "CRABUI.md")).toBe(false);
    const dirListing = await runtime.listDirectory("workspaces/desktop");
    expect(dirListing.entries.some((i) => i.name === ".crabui")).toBe(true);
    expect(dirListing.entries.some((i) => i.name === "CRABUI.md")).toBe(true);

    // 新建托管工作区与挂载外部工作区立即自动写入 CRABUI.md 与 .crabui/skills/
    const createdWs = await runtime.createWorkspace("alpha-lab");
    const createdRoot = path.join(dataRoot, "workspaces", createdWs.name);
    await assertWorkspaceCrabuiSkillsTree(createdRoot, ["model-3d", "web"]);

    await runtime.mountWorkspace(externalMountDir);
    await assertWorkspaceCrabuiSkillsTree(externalMountDir, [
      "model-3d",
      "web",
    ]);

    // 文件已是最新时重复检测返回 changed = false（零冗余写盘）
    const unchangedCheck = await runtime.ensureWorkspaceCrabuiMd("alpha-lab");
    expect(unchangedCheck.changed).toBe(false);

    // 当 CRABUI.md 或 .crabui/skills/ 内文件被篡改或过期时，自动检测并原子替换为最新内容
    await fs.writeFile(
      path.join(createdRoot, "CRABUI.md"),
      "# Outdated legacy CRABUI.md\n",
      "utf8"
    );
    await fs.writeFile(
      path.join(
        createdRoot,
        ".crabui",
        "skills",
        "crabui-app-model-3d",
        "SKILL.md"
      ),
      "stale-skill",
      "utf8"
    );
    await fs.mkdir(
      path.join(createdRoot, ".crabui", "skills", "crabui-app-ghost-removed"),
      { recursive: true }
    );

    const repairedCheck = await runtime.ensureWorkspaceCrabuiMd("alpha-lab");
    expect(repairedCheck.changed).toBe(true);
    await assertWorkspaceCrabuiSkillsTree(createdRoot, ["model-3d", "web"]);

    // 安装带 tools 的第三方应用后同步新增对应 skill；安装无 tools 的第三方应用不生成 skill；卸载 model-3d 后同步移除旧 skill
    const customToolAppDir = path.join(dataRoot, "apps", "shader-bench");
    await fs.mkdir(path.join(customToolAppDir, "dist"), { recursive: true });
    await fs.writeFile(
      path.join(customToolAppDir, "manifest.yaml"),
      [
        'version: "1.0.0"',
        "title:",
        '  zh-CN: "着色器工作台"',
        '  en-US: "Shader Bench"',
        "description:",
        '  zh-CN: "离线 GLSL 着色器评测工具"',
        '  en-US: "Offline GLSL shader benchmark"',
        "icons:",
        '  light: "icons/light.svg"',
        '  dark: "icons/dark.svg"',
        "attachable: true",
        "multi_window: true",
        "file_extensions:",
        "  - glsl",
        "tools:",
        "  - name: compile_shader",
        '    description: "Compile a GLSL fragment shader and return diagnostics"',
        "    input_schema:",
        "      type: object",
        "      required: [source]",
        "      properties:",
        "        source: { type: string }",
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(customToolAppDir, "dist", "index.html"),
      "<!doctype html><html><body>ok</body></html>",
      "utf8"
    );

    const customNoToolDir = path.join(dataRoot, "apps", "plain-viewer");
    await fs.mkdir(path.join(customNoToolDir, "dist"), { recursive: true });
    await fs.writeFile(
      path.join(customNoToolDir, "manifest.yaml"),
      [
        'version: "1.0.0"',
        "title:",
        '  zh-CN: "纯查看器"',
        '  en-US: "Plain Viewer"',
        "description:",
        '  zh-CN: "无暴露工具的查看器"',
        '  en-US: "Viewer without Harness tools"',
        "icons:",
        '  light: "icons/light.svg"',
        '  dark: "icons/dark.svg"',
        "attachable: true",
        "multi_window: false",
        "file_extensions: []",
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(customNoToolDir, "dist", "index.html"),
      "<!doctype html><html><body>ok</body></html>",
      "utf8"
    );

    await runtime.uninstallApp("model-3d");
    await runtime.syncAllWorkspacesCrabuiFiles();

    for (const rootDir of [desktopRoot, createdRoot, externalMountDir]) {
      await assertWorkspaceCrabuiSkillsTree(rootDir, ["shader-bench", "web"]);
    }
  });
});
