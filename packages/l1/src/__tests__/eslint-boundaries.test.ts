import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);

describe("ESLint 9 architectural physical isolation rules", () => {
  const eslint = new ESLint({ cwd: MAIN_ROOT });

  async function hasRestrictedImportError(
    relFilePath: string,
    code: string
  ): Promise<boolean> {
    const results = await eslint.lintText(code, {
      filePath: path.join(MAIN_ROOT, relFilePath),
    });
    return results.some((res) =>
      res.messages.some((msg) => msg.ruleId === "no-restricted-imports")
    );
  }

  it("blocks Node builtins and workspace runtime packages inside packages/ui", async () => {
    expect(
      await hasRestrictedImportError(
        "packages/ui/src/illegal.ts",
        'import fs from "node:fs";\nexport const x = fs;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "packages/ui/src/illegal.ts",
        'import { ShellBridgeClient } from "@crabui/shell-bridge";\nexport const x = ShellBridgeClient;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "packages/ui/src/illegal.ts",
        'import { bootstrapL1 } from "@crabui/l1";\nexport const x = bootstrapL1;\n'
      )
    ).toBe(true);
  });

  it("blocks ws, Node builtins, and cross-package dependencies inside packages/shell-bridge", async () => {
    expect(
      await hasRestrictedImportError(
        "packages/shell-bridge/src/illegal.ts",
        'import WebSocket from "ws";\nexport const x = WebSocket;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "packages/shell-bridge/src/illegal.ts",
        'import http from "node:http";\nexport const x = http;\n'
      )
    ).toBe(true);
  });

  it("allows node:fs only in object-runtime and blocks node:fs and deep submodule imports elsewhere in packages/l1", async () => {
    expect(
      await hasRestrictedImportError(
        "packages/l1/src/object-runtime/allowed.ts",
        'import fs from "node:fs/promises";\nexport const x = fs;\n'
      )
    ).toBe(false);

    expect(
      await hasRestrictedImportError(
        "packages/l1/src/server/illegal-fs.ts",
        'import fs from "node:fs/promises";\nexport const x = fs;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "packages/l1/src/server/illegal-deep.ts",
        'import { PreferenceSchema } from "../object-runtime/schemas";\nexport const x = PreferenceSchema;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "packages/l1/src/server/allowed-index.ts",
        'import { createObjectRuntime } from "../object-runtime/index";\nexport const x = createObjectRuntime;\n'
      )
    ).toBe(false);

    expect(
      await hasRestrictedImportError(
        "packages/l1/src/server/illegal-electron.ts",
        'import { app } from "electron";\nexport const x = app;\n'
      )
    ).toBe(true);
  });

  it("blocks Node builtins, electron, l1, and sdk inside packages/l2-shell", async () => {
    expect(
      await hasRestrictedImportError(
        "packages/l2-shell/src/illegal.ts",
        'import path from "node:path";\nexport const x = path;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "packages/l2-shell/src/illegal.ts",
        'import { ipcRenderer } from "electron";\nexport const x = ipcRenderer;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "packages/l2-shell/src/illegal.ts",
        'import { bootstrapL1 } from "@crabui/l1";\nexport const x = bootstrapL1;\n'
      )
    ).toBe(true);
  });

  it("enforces host-electron and builtin-apps boundaries", async () => {
    expect(
      await hasRestrictedImportError(
        "packages/host-electron/src/main.ts",
        'import { createObjectRuntime } from "@crabui/l1/object-runtime";\nexport const x = createObjectRuntime;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "builtin-apps/editor/src/App.tsx",
        'import { ShellBridgeClient } from "@crabui/shell-bridge";\nexport const x = ShellBridgeClient;\n'
      )
    ).toBe(true);

    expect(
      await hasRestrictedImportError(
        "builtin-apps/editor/src/App.tsx",
        'import { other } from "../../pdf/src/App";\nexport const x = other;\n'
      )
    ).toBe(true);

    const forbiddenTestRepoPath = ["..", "e2e", "fixtures", "crabui"].join("/");
    expect(
      await hasRestrictedImportError(
        "packages/l1/src/index.ts",
        `import { test } from "${forbiddenTestRepoPath}";\nexport const x = test;\n`
      )
    ).toBe(true);
  });
});
