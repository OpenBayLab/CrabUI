import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { DataRootMigrationProgressEvent } from "@crabui/shell-bridge";
import {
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
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-dataroot-migration");
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const createdDirs: string[] = [];

async function createMigrationSandbox() {
  const root = path.join(TMP_BASE, crypto.randomUUID());
  const homeDir = path.join(root, "home");
  const initialDataRoot = path.join(homeDir, ".crabui_data");
  const externalWorkspaceDir = path.join(root, "external-project");
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(externalWorkspaceDir, { recursive: true });
  await fs.writeFile(
    path.join(externalWorkspaceDir, "README.md"),
    "# Mounted External Project\n",
    "utf8"
  );
  createdDirs.push(root);
  return { root, homeDir, initialDataRoot, externalWorkspaceDir };
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("object-runtime DATA_ROOT online migration, fence mode, and reset to default", () => {
  it("rejects filesystem root, homedir root, identical path, nested parent/child paths, and non-empty conflicting targets", async () => {
    const { root, homeDir } = await createMigrationSandbox();
    const nestedInitial = path.join(root, "parent-box", "active-data");
    const runtime = createObjectRuntime({
      dataRoot: nestedInitial,
      assetsRoot: ASSETS_ROOT,
      homedir: homeDir,
    });
    await runtime.init();

    try {
      await expect(
        runtime.migrateDataRoot({ targetDir: "/" })
      ).rejects.toThrow(/filesystem root/i);

      await expect(
        runtime.migrateDataRoot({ targetDir: homeDir })
      ).rejects.toThrow(/home directory root/i);

      await expect(
        runtime.migrateDataRoot({ targetDir: nestedInitial })
      ).rejects.toThrow(/identical/i);

      await expect(
        runtime.migrateDataRoot({
          targetDir: path.join(nestedInitial, "workspaces", "sub-root"),
        })
      ).rejects.toThrow(/nested inside or be an ancestor/i);

      await expect(
        runtime.migrateDataRoot({
          targetDir: path.join(root, "parent-box"),
        })
      ).rejects.toThrow(/nested inside or be an ancestor/i);

      const conflictDir = path.join(root, "non-empty-conflict");
      await fs.mkdir(conflictDir, { recursive: true });
      await fs.writeFile(
        path.join(conflictDir, "unrelated.txt"),
        "do not clobber",
        "utf8"
      );
      await expect(
        runtime.migrateDataRoot({ targetDir: conflictDir })
      ).rejects.toThrow(/contains conflicting files/i);

      expect(runtime.dataRoot).toBe(nestedInitial);
      expect(runtime.isMigrating()).toBe(false);
    } finally {
      await runtime.close();
    }
  });

  it("fences writes and path waiters, migrates all 6 plural dirs (both rename and EXDEV copy+verify), updates bootstrap pointer, remounts watchers, and resets to default", async () => {
    const { root, homeDir, initialDataRoot, externalWorkspaceDir } =
      await createMigrationSandbox();

    const runtime = createObjectRuntime({
      dataRoot: initialDataRoot,
      assetsRoot: ASSETS_ROOT,
      homedir: homeDir,
    });
    await runtime.init();

    try {
      await runtime.updatePreference({ theme: "dark", volume: 64 });
      await runtime.createWorkspace("alpha-lab");
      await runtime.mountWorkspace(externalWorkspaceDir);
      await runtime.toolWriteFile({
        path: "workspaces/desktop/notes.md",
        content: "Desktop persistence before migration",
      });
      await runtime.toolWriteFile({
        path: "workspaces/alpha-lab/experiment.txt",
        content: "Managed workspace payload",
      });
      await runtime.savePermissionsConfig({
        apps: {
          editor: {
            directories: {
              "workspaces/desktop": "read_write",
              "workspaces/alpha-lab": "read",
            },
            network: "allowed",
          },
        },
      });
      const nowIso = new Date().toISOString();
      await runtime.saveSessionMeta({
        id: "sess-mig-1",
        title: "Migration Continuity Session",
        workspace_id: "ws-desktop",
        harness_id: "codex",
        external_session_id: "ext-1",
        created_at: nowIso,
        updated_at: nowIso,
      });
      await runtime.appendSessionMessage("sess-mig-1", {
        id: "msg-1",
        role: "user",
        timestamp: nowIso,
        content: "Verify session survives DATA_ROOT migration",
      });

      const activeWaitPromise = runtime.toolWaitPathChange({
        path: "workspaces/desktop/notes.md",
        timeoutMs: 15_000,
      });

      const targetRootA = path.join(root, "migrated-ssd-a", ".crabui_data");
      const progressStages: DataRootMigrationProgressEvent[] = [];
      let queuedWriteDuringFence!: Promise<{ path: string; bytes_written: number }>;

      const migResA = await runtime.migrateDataRoot({
        targetDir: targetRootA,
        onBeforeMove: async () => {
          expect(runtime.isMigrating()).toBe(true);
          queuedWriteDuringFence = runtime.toolWriteFile({
            path: "workspaces/desktop/written-after-fence.txt",
            content: "landed in new root after fence",
          });
        },
        onProgress: (evt) => {
          progressStages.push(evt);
        },
      });

      const waitOutcome = await activeWaitPromise;
      expect(waitOutcome).toEqual({ changed: false });

      const fencedWriteRes = await queuedWriteDuringFence;
      expect(fencedWriteRes.path).toBe(
        "workspaces/desktop/written-after-fence.txt"
      );

      expect(runtime.isMigrating()).toBe(false);
      expect(runtime.dataRoot).toBe(migResA.dataRoot);
      const distinctStages = progressStages
        .map((p) => p.stage)
        .filter((s, idx, arr) => idx === 0 || arr[idx - 1] !== s);
      expect(distinctStages).toEqual([
        "quiescing",
        "configs_sessions",
        "workspaces_apps",
        "pointer",
        "reloading",
        "completed",
      ]);
      expect(progressStages[progressStages.length - 1]?.percent).toBe(100);
      expect(migResA.storageOverview.items).toHaveLength(6);
      expect(migResA.storageOverview.total_bytes).toBeGreaterThan(0);

      const pointerAfterA = await resolveBootstrapDataRoot({
        homedir: homeDir,
      });
      expect(await fs.realpath(pointerAfterA.dataRoot)).toBe(
        await fs.realpath(targetRootA)
      );

      const desktopNote = await runtime.toolReadFile({
        path: "workspaces/desktop/notes.md",
      });
      expect(desktopNote.content).toBe("Desktop persistence before migration");

      const fencedFileOnNewDisk = await fs.readFile(
        path.join(
          targetRootA,
          "workspaces",
          "desktop",
          "written-after-fence.txt"
        ),
        "utf8"
      );
      expect(fencedFileOnNewDisk).toBe("landed in new root after fence");

      const externalMountedNote = await runtime.toolReadFile({
        path: "workspaces/external-project/README.md",
      });
      expect(externalMountedNote.content).toBe("# Mounted External Project\n");

      expect(runtime.getPermissionsConfig().apps.editor?.network).toBe(
        "allowed"
      );
      const sessionsAfterA = await runtime.loadAllSessions();
      expect(sessionsAfterA).toHaveLength(1);
      expect(sessionsAfterA[0]?.meta.id).toBe("sess-mig-1");
      expect(sessionsAfterA[0]?.messages).toHaveLength(1);

      const targetRootB = path.join(root, "cross-volume-sim", "crabui_store");
      await runtime.migrateDataRoot({
        targetDir: targetRootB,
        forceCrossDeviceCopy: true,
      });
      expect(await fs.realpath(runtime.dataRoot)).toBe(
        await fs.realpath(targetRootB)
      );
      await expect(
        fs.access(path.join(targetRootA, "configs"))
      ).rejects.toThrow();

      const reloadedPrefs: PreferenceData[] = [];
      const offPref = runtime.onPreferenceChanged((p) => reloadedPrefs.push(p));
      const prefYamlPath = path.join(targetRootB, "configs", "preference.yaml");
      const rawPref = await fs.readFile(prefYamlPath, "utf8");
      await fs.writeFile(
        prefYamlPath,
        rawPref.replace("volume: 64", "volume: 91"),
        "utf8"
      );
      const deadline = Date.now() + 4000;
      while (reloadedPrefs.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 40));
      }
      offPref();
      expect(runtime.getPreference().volume).toBe(91);

      const resetRes = await runtime.resetDataRoot();
      expect(await fs.realpath(resetRes.dataRoot)).toBe(
        await fs.realpath(initialDataRoot)
      );
      await expect(
        fs.access(path.join(homeDir, ".crabui_bootstrap.json"))
      ).rejects.toThrow();

      const resolvedAfterReset = await resolveBootstrapDataRoot({
        homedir: homeDir,
      });
      expect(resolvedAfterReset.dataRoot).toBe(initialDataRoot);

      const managedAfterReset = await runtime.toolReadFile({
        path: "workspaces/alpha-lab/experiment.txt",
      });
      expect(managedAfterReset.content).toBe("Managed workspace payload");
    } finally {
      await runtime.close();
    }
  });
});
