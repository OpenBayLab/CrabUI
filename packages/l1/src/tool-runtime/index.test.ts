import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type {
  PermissionBlockedEvent,
  PermissionDecision,
  PermissionPromptPayload,
} from "@crabui/shell-bridge";
import { createObjectRuntime, type ObjectRuntime } from "../object-runtime/index";
import { ToolInvokeError, createToolRuntime } from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-tool-runtime");
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const activeRuntimes: ObjectRuntime[] = [];

async function setupToolTestEnv(
  promptDecider: (
    payload: PermissionPromptPayload
  ) => PermissionDecision | Promise<PermissionDecision>
) {
  const dataRoot = path.join(TMP_BASE, crypto.randomUUID());
  const objectRuntime = createObjectRuntime({
    dataRoot,
    assetsRoot: ASSETS_ROOT,
  });
  await objectRuntime.init();
  activeRuntimes.push(objectRuntime);

  const prompts: PermissionPromptPayload[] = [];
  const blockedEvents: PermissionBlockedEvent[] = [];

  const toolRuntime = createToolRuntime({
    objectRuntime,
    onPromptPermission: async (payload) => {
      prompts.push(payload);
      return promptDecider(payload);
    },
    onPermissionBlocked: (evt) => {
      blockedEvents.push(evt);
    },
  });

  return {
    dataRoot,
    objectRuntime,
    toolRuntime,
    prompts,
    blockedEvents,
  };
}

afterEach(async () => {
  while (activeRuntimes.length > 0) {
    const rt = activeRuntimes.pop();
    if (rt) {
      await rt.close();
    }
  }
});

describe("tool-runtime 3-category on-demand permission state machine & boundaries", () => {
  it("seeds workspaces/desktop for editor, exempts own apps/<self>/data R/W & console R, and prompts for other apps' private dirs", async () => {
    let nextDecision: PermissionDecision = "deny";
    const { toolRuntime, prompts } = await setupToolTestEnv(() => nextDecision);

    await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-editor-1",
      toolName: "WriteFile",
      args: {
        path: "workspaces/desktop/hello.md",
        content: "# Seeded Desktop Access\n",
      },
    });
    expect(prompts).toHaveLength(0);

    await toolRuntime.invokeFromApp({
      appId: "calc-studio",
      windowId: "win-calc-1",
      toolName: "WriteFile",
      args: {
        path: "apps/calc-studio/data/cache/state.json",
        content: '{"count":42}',
      },
    });
    const ownRead = (await toolRuntime.invokeFromApp({
      appId: "calc-studio",
      windowId: "win-calc-1",
      toolName: "ReadFile",
      args: {
        path: "apps/calc-studio/data/cache/state.json",
      },
    })) as { content: string };
    expect(ownRead.content).toBe('{"count":42}');
    expect(prompts).toHaveLength(0);

    nextDecision = "deny";
    await expect(
      toolRuntime.invokeFromApp({
        appId: "calc-studio",
        windowId: "win-calc-1",
        toolName: "ReadFile",
        args: {
          path: "apps/editor/data/other.json",
        },
      })
    ).rejects.toMatchObject({
      code: "PermissionDenied",
    });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatchObject({
      app_id: "calc-studio",
      category: "directory",
      scope_key: "apps",
      required_access: "read",
    });
  });

  it("hard-blocks writing, deleting, or moving configs/permissions.yaml even when configs has read_write", async () => {
    const { toolRuntime } = await setupToolTestEnv(() => "always_allow");

    await toolRuntime.updatePermissionSetting({
      appId: "editor",
      category: "directory",
      scopeKey: "configs",
      state: "read_write",
    });

    const readPerm = (await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-editor-1",
      toolName: "ReadFile",
      args: { path: "configs/permissions.yaml" },
    })) as { content: string };
    expect(readPerm.content).toContain("editor");

    for (const attempt of [
      {
        toolName: "WriteFile",
        args: { path: "configs/permissions.yaml", content: "apps: {}\n" },
      },
      {
        toolName: "DeletePath",
        args: { path: "configs/permissions.yaml" },
      },
      {
        toolName: "MovePath",
        args: {
          from: "configs/permissions.yaml",
          to: "configs/permissions-hijack.yaml",
        },
      },
      {
        toolName: "CopyPath",
        args: {
          from: "configs/preference.yaml",
          to: "configs/permissions.yaml",
          overwrite: true,
        },
      },
    ]) {
      await expect(
        toolRuntime.invokeFromApp({
          appId: "editor",
          windowId: "win-editor-1",
          toolName: attempt.toolName,
          args: attempt.args,
        })
      ).rejects.toBeInstanceOf(ToolInvokeError);
      await expect(
        toolRuntime.invokeFromApp({
          appId: "editor",
          windowId: "win-editor-1",
          toolName: attempt.toolName,
          args: attempt.args,
        })
      ).rejects.toMatchObject({
        code: "PermissionDenied",
      });
    }
  });

  it("binds allow_once strictly to window_id and revokes immediately upon window close", async () => {
    let decision: PermissionDecision = "allow_once";
    const { objectRuntime, toolRuntime, prompts } = await setupToolTestEnv(
      () => decision
    );

    await objectRuntime.createWorkspace("alpha");
    await objectRuntime.toolWriteFile({
      path: "workspaces/alpha/readme.md",
      content: "Alpha Doc",
    });

    const firstRead = (await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-a",
      toolName: "ReadFile",
      args: { path: "workspaces/alpha/readme.md" },
    })) as { content: string };
    expect(firstRead.content).toBe("Alpha Doc");
    expect(prompts).toHaveLength(1);

    await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-a",
      toolName: "ReadFile",
      args: { path: "workspaces/alpha/readme.md" },
    });
    expect(prompts).toHaveLength(1);

    expect(
      objectRuntime.getPermissionsConfig().apps.editor?.directories?.[
        "workspaces/alpha"
      ]
    ).toBeUndefined();

    decision = "allow_once";
    await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-b",
      toolName: "ReadFile",
      args: { path: "workspaces/alpha/readme.md" },
    });
    expect(prompts).toHaveLength(2);

    toolRuntime.clearWindowSessionGrants("win-a");
    await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-a",
      toolName: "ReadFile",
      args: { path: "workspaces/alpha/readme.md" },
    });
    expect(prompts).toHaveLength(3);
  });

  it("locks write_upgrade_denied when read -> read_write upgrade is denied, keeping read intact without re-prompting", async () => {
    let decision: PermissionDecision = "deny";
    const { objectRuntime, toolRuntime, prompts, blockedEvents } =
      await setupToolTestEnv(() => decision);

    const ws = await objectRuntime.createWorkspace("docs-ro");
    await objectRuntime.toolWriteFile({
      path: "workspaces/docs-ro/spec.md",
      content: "Original",
    });

    await toolRuntime.updatePermissionSetting({
      appId: "editor",
      category: "directory",
      scopeKey: "workspaces/docs-ro",
      state: "read",
    });

    const r1 = (await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-editor-1",
      toolName: "ReadFile",
      args: { path: "workspaces/docs-ro/spec.md" },
    })) as { content: string };
    expect(r1.content).toBe("Original");
    expect(prompts).toHaveLength(0);

    decision = "deny";
    await expect(
      toolRuntime.invokeFromApp({
        appId: "editor",
        windowId: "win-editor-1",
        toolName: "WriteFile",
        args: { path: "workspaces/docs-ro/spec.md", content: "Mutated" },
      })
    ).rejects.toMatchObject({ code: "PermissionDenied" });
    expect(prompts).toHaveLength(1);
    expect(blockedEvents).toHaveLength(1);

    const savedPerm = objectRuntime.getPermissionsConfig();
    expect(savedPerm.apps.editor?.directories?.["workspaces/docs-ro"]).toBe(
      "read"
    );
    expect(
      savedPerm.apps.editor?.write_upgrade_denied?.["workspaces/docs-ro"]
    ).toBe(true);

    const r2 = (await toolRuntime.invokeFromApp({
      appId: "editor",
      windowId: "win-editor-1",
      toolName: "ReadFile",
      args: { path: "workspaces/docs-ro/spec.md" },
    })) as { content: string };
    expect(r2.content).toBe("Original");

    await expect(
      toolRuntime.invokeFromApp({
        appId: "editor",
        windowId: "win-editor-1",
        toolName: "WriteFile",
        args: { path: "workspaces/docs-ro/spec.md", content: "Mutated2" },
      })
    ).rejects.toMatchObject({ code: "PermissionDenied" });
    expect(prompts).toHaveLength(1);
    expect(blockedEvents).toHaveLength(2);

    await objectRuntime.removeWorkspace(ws.id);
    const afterRemove = objectRuntime.getPermissionsConfig();
    expect(
      afterRemove.apps.editor?.directories?.["workspaces/docs-ro"]
    ).toBeUndefined();
    expect(
      afterRemove.apps.editor?.write_upgrade_denied?.["workspaces/docs-ro"]
    ).toBeUndefined();
  });

  it("handles notification permission deny -> silent PermissionDenied + blocked event -> Settings reset to allowed", async () => {
    let decision: PermissionDecision = "deny";
    const { toolRuntime, prompts, blockedEvents } = await setupToolTestEnv(
      () => decision
    );

    await expect(
      toolRuntime.invokeFromApp({
        appId: "calc-studio",
        windowId: "win-calc-1",
        toolName: "SendNotification",
        args: { title: "Job Done", detail: "Finished batch" },
      })
    ).rejects.toMatchObject({ code: "PermissionDenied" });
    expect(prompts).toHaveLength(1);
    expect(blockedEvents).toHaveLength(1);

    await expect(
      toolRuntime.invokeFromApp({
        appId: "calc-studio",
        windowId: "win-calc-1",
        toolName: "SendNotification",
        args: { title: "Job Done 2", detail: "Retry while denied" },
      })
    ).rejects.toMatchObject({ code: "PermissionDenied" });
    expect(prompts).toHaveLength(1);
    expect(blockedEvents).toHaveLength(2);

    await toolRuntime.updatePermissionSetting({
      appId: "calc-studio",
      category: "notification",
      state: "unset",
    });

    decision = "always_allow";
    const sent = (await toolRuntime.invokeFromApp({
      appId: "calc-studio",
      windowId: "win-calc-1",
      toolName: "SendNotification",
      args: { title: "Job Done 3", detail: "Now permitted" },
    })) as { notification: { title: string; sender_app_id: string } };
    expect(prompts).toHaveLength(2);
    expect(sent.notification).toMatchObject({
      title: "Job Done 3",
      sender_app_id: "calc-studio",
    });
  });
});
