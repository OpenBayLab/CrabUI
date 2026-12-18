import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import YAML from "yaml";
import {
  PathOutOfBoundsError,
  transferHostEntries,
  createObjectRuntime,
  resolveBootstrapDataRoot,
  type PreferenceData,
} from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-object-runtime");
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const createdDirs: string[] = [];

async function makeIsolatedSandbox() {
  const root = path.join(TMP_BASE, crypto.randomUUID());
  const homeDir = path.join(root, "home");
  const dataRoot = path.join(root, "data");
  await fs.mkdir(homeDir, { recursive: true });
  createdDirs.push(root);
  return { root, homeDir, dataRoot };
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("object-runtime L0 lifecycle, atomic writes, and chokidar reload", () => {
  it("rolls back transfers on cancellation, symlinks and invalid paths without replacing existing entries", async () => {
    const { homeDir, dataRoot } = await makeIsolatedSandbox();
    const runtime = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT, homedir: homeDir });
    await runtime.init();
    try {
      const desktop = path.join(dataRoot, "workspaces/desktop");
      const listing = await runtime.listHostDirectories();
      const upload = (names: string[], cancel = false, workspaceDir = "workspaces/desktop") => {
        const controller = new AbortController();
        return transferHostEntries(runtime, {
          id: "test", hostSegments: listing.segments, direction: "import", workspaceDir, names,
        }, controller.signal, () => { if (cancel) controller.abort(); });
      };
      await fs.writeFile(path.join(homeDir, "a.bin"), Buffer.alloc(512 * 1024, 8));
      await fs.writeFile(path.join(desktop, "a.bin"), "original");
      await expect(upload(["a.bin"], true)).rejects.toThrow();
      await expect(upload(["../a.bin"])).rejects.toThrow();
      await expect(upload(["a.bin"], false, "configs")).rejects.toThrow();
      await fs.mkdir(path.join(homeDir, "folder"));
      await fs.symlink(homeDir, path.join(homeDir, "folder/loop"), "junction");
      await expect(upload(["a.bin", "folder"])).rejects.toThrow();
      expect(await fs.readFile(path.join(desktop, "a.bin"), "utf8")).toBe("original");
      expect((await fs.readdir(desktop)).filter(n => n.endsWith(".bin") || n === "folder")).toEqual(["a.bin"]);
    } finally {
      await runtime.close();
    }
  });

  it("isolates DATA_ROOT resolution via homedir and never writes ~/.crabui_bootstrap.json when explicitDataDir is passed", async () => {
    const { homeDir, dataRoot } = await makeIsolatedSandbox();

    const defaultRes = await resolveBootstrapDataRoot({ homedir: homeDir });
    expect(defaultRes.dataRoot).toBe(path.join(homeDir, ".crabui_data"));

    const customTarget = path.join(homeDir, "custom-crabui-data");
    await fs.writeFile(
      path.join(homeDir, ".crabui_bootstrap.json"),
      JSON.stringify({ data_root: customTarget }),
      "utf8"
    );
    const pointerRes = await resolveBootstrapDataRoot({ homedir: homeDir });
    expect(pointerRes.dataRoot).toBe(customTarget);

    const overrideRes = await resolveBootstrapDataRoot({
      explicitDataDir: dataRoot,
      homedir: homeDir,
    });
    expect(overrideRes.dataRoot).toBe(dataRoot);
    expect(overrideRes.isExplicitOverride).toBe(true);
    const pointerStillIntact = JSON.parse(
      await fs.readFile(path.join(homeDir, ".crabui_bootstrap.json"), "utf8")
    );
    expect(pointerStillIntact.data_root).toBe(customTarget);
  });

  it("initializes 6 plural L0 subdirectories, config templates, and onboarding guide", async () => {
    const { dataRoot } = await makeIsolatedSandbox();
    const runtime = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await runtime.init();

    try {
      for (const dir of [
        "configs",
        "workspaces",
        "apps",
        "sessions",
        "notifications",
        "logs",
      ]) {
        const stat = await fs.stat(path.join(dataRoot, dir));
        expect(stat.isDirectory()).toBe(true);
      }

      const guideStat = await fs.stat(
        path.join(dataRoot, "workspaces", "desktop", "CrabUI 快速上手指南.md")
      );
      expect(guideStat.isFile()).toBe(true);

      const desktopSnap = await runtime.getDesktopSnapshot();
      expect(
        desktopSnap.items
          .filter((item) => item.crablink?.kind === "app")
          .map((item) => item.crablink?.target_id)
          .sort()
      ).toEqual(["agent-chat", "files", "settings"]);
      expect(desktopSnap.layout["Agent 会话.crablink"]).toMatchObject({
        col: 0,
        row: 0,
      });
      expect(desktopSnap.layout["文件.crablink"]).toMatchObject({
        col: 0,
        row: 1,
      });
      expect(desktopSnap.layout["设置.crablink"]).toMatchObject({
        col: 0,
        row: 2,
      });
      expect(desktopSnap.layout["CrabUI 快速上手指南.md"]).toMatchObject({
        col: 0,
        row: 3,
      });

      const initialHarnesses = runtime.getHarnessesConfig();
      expect(initialHarnesses.default_harness_id).toBe("");
      expect(initialHarnesses.items.map((h) => h.id)).toEqual([
        "codex",
        "claude-code",
        "antigravity",
        "opencode",
        "pi",
        "deepseek-harness",
        "openclaw",
        "hermes",
      ]);
      for (const harness of initialHarnesses.items) {
        expect(harness).toMatchObject({ enabled: false, binary: "", models: [], slash_commands: [] });
        expect(Object.values(harness.cli_mappings)).toEqual(Array(11).fill(""));
      }

      expect(runtime.getPreference()).toMatchObject({
        theme: "light",
        wallpaper_id: "00-starry-cosmos",
        locale: "zh-CN",
        font_preset_id: "modern-sans",
        ui_scale: 100,
        volume: 76,
        onboarding_completed: false,
      });

      expect(runtime.getWorkspaces()).toEqual([
        {
          id: "ws-desktop",
          name: "desktop",
          source: "crabui",
          locked: true,
        },
      ]);

      const seededApps = runtime.getPermissionsConfig().apps;
      expect(Object.keys(seededApps).sort()).toEqual([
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
      ]);
      for (const roApp of [
        "audio",
        "docs",
        "images",
        "pdf",
        "sheets",
        "slides",
        "vector",
        "videos",
      ]) {
        expect(seededApps[roApp]).toEqual({
          directories: {
            "workspaces/desktop": "read",
          },
        });
      }
      for (const rwApp of ["editor", "model-3d", "web"]) {
        expect(seededApps[rwApp]).toEqual({
          directories: {
            "workspaces/desktop": "read_write",
          },
        });
      }
    } finally {
      await runtime.close();
    }
  });

  it("serializes concurrent preference patches atomically without file tearing or leftover temp files", async () => {
    const { dataRoot } = await makeIsolatedSandbox();
    const runtime = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await runtime.init();

    try {
      await Promise.all([
        runtime.updatePreference({ theme: "dark" }),
        runtime.updatePreference({ wallpaper_id: "04-coral-dunes" }),
        runtime.updatePreference({ locale: "en-US" }),
        runtime.updatePreference({ font_preset_id: "engineer-mono" }),
        runtime.updatePreference({ ui_scale: 125 }),
        runtime.updatePreference({ volume: 33 }),
        runtime.updatePreference({ onboarding_completed: true }),
      ]);

      const finalMem = runtime.getPreference();
      expect(finalMem).toEqual({
        theme: "dark",
        wallpaper_id: "04-coral-dunes",
        locale: "en-US",
        font_preset_id: "engineer-mono",
        ui_scale: 125,
        volume: 33,
        default_vibe_apps: {},
        onboarding_completed: true,
      });

      const diskYaml = YAML.parse(
        await fs.readFile(
          path.join(dataRoot, "configs", "preference.yaml"),
          "utf8"
        )
      );
      expect(diskYaml).toEqual(finalMem);

      const configEntries = await fs.readdir(path.join(dataRoot, "configs"));
      expect(configEntries.some((name) => name.endsWith(".tmp"))).toBe(false);
    } finally {
      await runtime.close();
    }
  });

  it("hot-reloads external direct writes and atomic rename replacements via chokidar", async () => {
    const { dataRoot } = await makeIsolatedSandbox();
    const runtime = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await runtime.init();

    try {
      const events: PreferenceData[] = [];
      runtime.onPreferenceChanged((next) => {
        events.push(next);
      });

      await new Promise((r) => setTimeout(r, 80));

      const prefPath = path.join(dataRoot, "configs", "preference.yaml");
      await fs.writeFile(
        prefPath,
        YAML.stringify({
          theme: "dark",
          wallpaper_id: "03-squircle-prism",
          locale: "en-US",
          font_preset_id: "humanist-serif",
          ui_scale: 150,
          volume: 42,
          default_vibe_apps: {},
          onboarding_completed: true,
        }),
        "utf8"
      );

      await expect
        .poll(() => runtime.getPreference().volume, { timeout: 4000 })
        .toBe(42);
      expect(runtime.getPreference().theme).toBe("dark");
      expect(events.length).toBeGreaterThanOrEqual(1);

      const atomicTmp = path.join(
        dataRoot,
        "configs",
        ".external-atomic-pref.tmp"
      );
      await fs.writeFile(
        atomicTmp,
        YAML.stringify({
          theme: "light",
          wallpaper_id: "01-ceramic-flow",
          locale: "zh-CN",
          font_preset_id: "wenkai-calligraphy",
          ui_scale: 90,
          volume: 64,
          default_vibe_apps: {},
          onboarding_completed: true,
        }),
        "utf8"
      );
      await fs.rename(atomicTmp, prefPath);

      await expect
        .poll(() => runtime.getPreference().volume, { timeout: 4000 })
        .toBe(64);
      expect(runtime.getPreference().font_preset_id).toBe("wenkai-calligraphy");
    } finally {
      await runtime.close();
    }
  });

  it("exhaustively rejects .., absolute paths, bare 'workspaces', unregistered workspaces, and escaping/dangling symlinks with PathOutOfBounds", async () => {
    const { root, homeDir, dataRoot } = await makeIsolatedSandbox();
    const outsideDir = path.join(root, "outside-secret");
    const mountedHostDir = path.join(homeDir, "projects", "ext-repo");
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.mkdir(mountedHostDir, { recursive: true });
    await fs.writeFile(
      path.join(outsideDir, "secret.txt"),
      "TOP_SECRET",
      "utf8"
    );

    const runtime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      homedir: homeDir,
    });
    await runtime.init();

    try {
      await runtime.createWorkspace("managed-proj");
      await runtime.mountWorkspace(mountedHostDir);

      const invalidPaths = [
        "",
        ".",
        "..",
        "/",
        "/etc/passwd",
        outsideDir,
        "~/projects/ext-repo",
        "C:\\Windows\\System32",
        "D:/secret/file.txt",
        "workspaces",
        "workspaces/",
        "workspaces/nonexistent/file.txt",
        "workspaces/desktop/..",
        "workspaces/desktop/../configs/preference.yaml",
        "workspaces/desktop/../../outside.txt",
        "workspaces/managed-proj/sub/../../..",
        "workspaces/ext-repo/../secret.txt",
        "configs/../outside.txt",
        "unknown_plural/file.txt",
        "workspaces\\desktop\\file.txt",
        "workspaces/desktop/bad\0file.txt",
      ];

      for (const badPath of invalidPaths) {
        await expect(
          runtime.resolveDataPath(badPath),
          `Expected PathOutOfBounds for "${badPath}"`
        ).rejects.toThrow(PathOutOfBoundsError);
        await expect(runtime.resolveDataPath(badPath)).rejects.toMatchObject({
          name: "PathOutOfBounds",
        });
      }

      // 指向工作区外部已存在文件与目录的软链
      await fs.symlink(
        path.join(outsideDir, "secret.txt"),
        path.join(dataRoot, "workspaces", "desktop", "escape-file-link")
      );
      await fs.symlink(
        outsideDir,
        path.join(mountedHostDir, "escape-dir-link")
      );
      // 指向工作区外部尚不存在路径的悬空软链（防写入穿透）
      await fs.symlink(
        path.join(outsideDir, "dangling-created.txt"),
        path.join(dataRoot, "workspaces", "managed-proj", "dangling-escape")
      );

      await expect(
        runtime.readFileBytes("workspaces/desktop/escape-file-link")
      ).rejects.toMatchObject({ name: "PathOutOfBounds" });

      await expect(
        runtime.statPath("workspaces/desktop/escape-file-link")
      ).rejects.toMatchObject({ name: "PathOutOfBounds" });

      await expect(
        runtime.listDirectory("workspaces/ext-repo/escape-dir-link")
      ).rejects.toMatchObject({ name: "PathOutOfBounds" });

      // 不存在的新建嵌套目标通过越界祖先软链回溯校验拦截
      await expect(
        runtime.writeFileBytes(
          "workspaces/ext-repo/escape-dir-link/deep/new-child.txt",
          "hack"
        )
      ).rejects.toMatchObject({ name: "PathOutOfBounds" });

      await expect(
        runtime.writeFileBytes(
          "workspaces/managed-proj/dangling-escape",
          "hack"
        )
      ).rejects.toMatchObject({ name: "PathOutOfBounds" });
      await expect(
        fs.access(path.join(outsideDir, "dangling-created.txt"))
      ).rejects.toThrow();

      // 工作区内合法新建多级子文件可正常回溯已存在祖先并落盘
      await runtime.writeFileBytes(
        "workspaces/managed-proj/deep/nested/ok.txt",
        "hello fence"
      );
      const buf = await runtime.readFileBytes(
        "workspaces/managed-proj/deep/nested/ok.txt"
      );
      expect(buf.toString("utf8")).toBe("hello fence");

      // 硬性禁止直接改写 configs/permissions.yaml
      await expect(
        runtime.writeFileBytes("configs/permissions.yaml", "apps: {}")
      ).rejects.toMatchObject({ name: "PermissionDenied" });
    } finally {
      await runtime.close();
    }
  });

  it("auto-numbers duplicate mounted folder names case-insensitively, blocks forbidden mount roots, and preserves host directory on removal", async () => {
    const { root, homeDir, dataRoot } = await makeIsolatedSandbox();
    const dirA = path.join(homeDir, "team-a", "crab-core");
    const dirB = path.join(homeDir, "team-b", "Crab-Core");
    const dirDesktopNamed = path.join(root, "ext", "Desktop");
    await fs.mkdir(dirA, { recursive: true });
    await fs.mkdir(dirB, { recursive: true });
    await fs.mkdir(dirDesktopNamed, { recursive: true });
    await fs.writeFile(
      path.join(dirA, "keep-me.md"),
      "# Host File Must Survive Workspace Removal",
      "utf8"
    );

    const runtime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      homedir: homeDir,
    });
    await runtime.init();

    try {
      const hostRootListing = await runtime.listHostDirectories([]);
      expect(hostRootListing.mountable).toBe(false);
      const homeListing = await runtime.listHostDirectories();
      expect(homeListing.hostPath).toBe(homeDir);
      expect(homeListing.mountable).toBe(false);

      await expect(runtime.mountWorkspace("/")).rejects.toMatchObject({
        name: "PathOutOfBounds",
      });
      await expect(runtime.mountWorkspace(homeDir)).rejects.toMatchObject({
        name: "PathOutOfBounds",
      });
      await expect(runtime.mountWorkspace(dataRoot)).rejects.toMatchObject({
        name: "PathOutOfBounds",
      });
      await expect(
        runtime.mountWorkspace(path.join(dataRoot, "configs"))
      ).rejects.toMatchObject({
        name: "PathOutOfBounds",
      });
      await expect(
        runtime.mountWorkspace(path.join(dataRoot, "workspaces"))
      ).rejects.toMatchObject({
        name: "PathOutOfBounds",
      });

      const ws1 = await runtime.mountWorkspace(dirA);
      expect(ws1.name).toBe("crab-core");
      expect(ws1.source).toBe("mounted");

      const ws2 = await runtime.mountWorkspace(dirB);
      expect(ws2.name).toBe("Crab-Core-2");

      await runtime.createWorkspace("demo-app");
      const dirDemoMount = path.join(homeDir, "ext", "demo-app");
      await fs.mkdir(dirDemoMount, { recursive: true });
      const ws3 = await runtime.mountWorkspace(dirDemoMount);
      expect(ws3.name).toBe("demo-app-2");

      const wsDesktopMount = await runtime.mountWorkspace(dirDesktopNamed);
      expect(wsDesktopMount.name).toBe("Desktop-2");

      // 创建指向挂载工作区的桌面 .crablink 快捷方式
      const shortcutRes = await runtime.createDesktopShortcut({
        kind: "workspace",
        targetId: ws1.id,
      });
      expect(shortcutRes.entry.name).toBe("crab-core.crablink");
      expect(shortcutRes.entry.displayName).toBe("crab-core");

      // 移除挂载工作区后：桌面 .crablink 自动清理，且宿主机源目录与文件完好无损
      await runtime.removeWorkspace(ws1.id);
      const afterDesktop = await runtime.getDesktopSnapshot();
      expect(
        afterDesktop.items.some((i) => i.name === "crab-core.crablink")
      ).toBe(false);
      expect(afterDesktop.layout["crab-core.crablink"]).toBeUndefined();

      const hostFileContent = await fs.readFile(
        path.join(dirA, "keep-me.md"),
        "utf8"
      );
      expect(hostFileContent).toContain("Host File Must Survive");
    } finally {
      await runtime.close();
    }
  });

  it("auto-recreates workspaces/desktop when externally deleted and pushes chokidar fs/desktop events", async () => {
    const { dataRoot, homeDir } = await makeIsolatedSandbox();
    const runtime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      homedir: homeDir,
    });
    await runtime.init();

    try {
      const fsEvents: string[][] = [];
      let desktopEvents = 0;
      runtime.onFsChanged((e) => fsEvents.push(e.paths));
      runtime.onDesktopChanged(() => {
        desktopEvents += 1;
      });

      await new Promise((r) => setTimeout(r, 80));

      const desktopAbs = path.join(dataRoot, "workspaces", "desktop");
      await fs.rm(desktopAbs, { recursive: true, force: true });

      await expect
        .poll(
          async () => {
            try {
              const st = await fs.stat(desktopAbs);
              return st.isDirectory();
            } catch {
              return false;
            }
          },
          { timeout: 4000 }
        )
        .toBe(true);

      const created = await runtime.createEntry({
        parentPath: "workspaces/desktop",
        kind: "file",
        content: "# Rebuilt desktop",
      });
      expect(created.relPath).toBe("workspaces/desktop/新建文稿.md");

      await fs.writeFile(
        path.join(desktopAbs, "external-drop.txt"),
        "from host",
        "utf8"
      );
      await expect
        .poll(() => desktopEvents, { timeout: 4000 })
        .toBeGreaterThanOrEqual(1);
      expect(fsEvents.flat()).toContain("workspaces/desktop");
    } finally {
      await runtime.close();
    }
  });
});
