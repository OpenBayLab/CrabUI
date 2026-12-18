import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { PathOutOfBoundsError, createObjectRuntime } from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-t04-object-fs");
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const createdDirs: string[] = [];

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("object-runtime T04 symlink stream fence, uninstall/reinstall & console/tool logs", () => {
  it("rejects symlink escaping directory stream root and restores official app permission seed on reinstall", async () => {
    const sandbox = path.join(TMP_BASE, crypto.randomUUID());
    const dataRoot = path.join(sandbox, "data");
    const outsideFile = path.join(sandbox, "outside-secret.txt");
    createdDirs.push(sandbox);

    await fs.mkdir(sandbox, { recursive: true });
    await fs.writeFile(outsideFile, "TOP_SECRET_HOST_DATA", "utf8");

    const runtime = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await runtime.init();

    try {
      const bundleDir = path.join(dataRoot, "workspaces", "desktop", "site");
      await fs.mkdir(bundleDir, { recursive: true });
      await fs.symlink(outsideFile, path.join(bundleDir, "escape.txt"));

      await expect(
        runtime.prepareStreamTarget("workspaces/desktop/site", "escape.txt")
      ).rejects.toBeInstanceOf(PathOutOfBoundsError);

      expect(
        runtime.getPermissionsConfig().apps.editor?.directories?.[
          "workspaces/desktop"
        ]
      ).toBe("read_write");

      await runtime.uninstallApp("editor");
      expect(runtime.getPermissionsConfig().apps.editor).toBeUndefined();
      const catalogAfterUninstall = await runtime.scanAppCatalog();
      const editorUninstalled = catalogAfterUninstall.find(
        (c) => c.app_id === "editor"
      );
      expect(editorUninstalled?.installed).toBe(false);
      expect(editorUninstalled?.can_reinstall).toBe(true);

      await runtime.reinstallOfficialApp("editor");
      expect(
        runtime.getPermissionsConfig().apps.editor?.directories?.[
          "workspaces/desktop"
        ]
      ).toBe("read_write");

      const logFilename = await runtime.createAppConsoleFile(
        "editor",
        "run-test-1"
      );
      expect(logFilename).toBeTruthy();
      await runtime.appendAppConsoleLines(
        "editor",
        logFilename!,
        "[2026-01-01T00:00:00.000Z] [info] editor booted\n"
      );
      const readConsole = await runtime.toolReadFile({
        path: `apps/editor/console/${logFilename!}`,
      });
      expect(readConsole.content).toContain("editor booted");
    } finally {
      await runtime.close();
    }
  });
});
