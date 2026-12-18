import fs from "node:fs/promises";
import path from "node:path";
import type { AppCatalogEntry } from "@crabui/shell-bridge";
import { scanAppCatalogOnDisk } from "./app-fs-tools";
import { resolveDataRelativePath } from "./path-fence";
import type { WorkspaceEntryData } from "./schemas";
import type { KeyedSerialQueue } from "./serial-lock";

const FALLBACK_CRABUI_MD = `# CrabUI Workspace Collaboration Protocol

This workspace is managed by CrabUI. When executing tasks inside this workspace, use the local CrabUI loopback API and workspace skills to collaborate with desktop windows, \`Crab App\` tools, artifact cards, and notifications.

Endpoint: POST $CRABUI_API_URL/harness/invoke
Headers:
- Authorization: Bearer $CRABUI_TOKEN
- Content-Type: application/json

Supported actions: SendFiles, ListApps, ListAppWindows, OpenAppWindow, CallAppTool, CloseAppWindow, SendNotification.

Workspace skills directory: ./.crabui/skills/
- ./.crabui/skills/crabui-app-dev/SKILL.md (with ./sdk/crabui-sdk.js and ./sdk/index.d.ts)
- ./.crabui/skills/crabui-app-<app_id>/SKILL.md (for installed Crab Apps exposing Harness tools)
`;

const FALLBACK_APP_DEV_SKILL_MD = `---
name: crabui-app-dev
description: Develop, bundle, install, and debug standalone Crab App packages for CrabUI without CrabUI source code, using the bundled @crabui/sdk runtime and TypeScript declarations.
---

# Standalone Crab App Development & Installation Guide

Install built Crab App packages under \`<DATA_ROOT>/apps/<app_id>/\` (where \`<DATA_ROOT>\` is defined in \`~/.crabui_bootstrap.json\` or defaults to \`~/.crabui_data\`) containing \`manifest.yaml\` and \`dist/index.html\`. Reference \`./sdk/crabui-sdk.js\` and \`./sdk/index.d.ts\` for the runtime SDK and TypeScript definitions.
`;

const FALLBACK_SDK_JS = `export async function invoke(toolName, args = {}) {
  const res = await fetch("/invoke", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tool_name: toolName, args }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw Object.assign(new Error(data?.error?.message || "Invoke failed"), { code: data?.error?.code || "InvokeNetworkError" });
  return data.result;
}
`;

const FALLBACK_SDK_DTS = `export type InvokeErrorCode = "UnknownTool" | "InvalidArgs" | "PermissionDenied" | "PathOutOfBounds" | "NotFound" | "AlreadyExists" | "Timeout" | "RemoteError" | "AppExecutionError" | "InvokeNetworkError";
export interface InvokeError extends Error { code: InvokeErrorCode; }
export interface CrabSystemEnv { theme: "light" | "dark"; locale: "zh-CN" | "en-US"; font_family: string; volume: number; }
export interface WindowTarget { path?: string; params?: Record<string, unknown>; }
export interface CrabLaunchContext { window_id: string; app_data_dir: string; target: WindowTarget | null; vibe_mode: boolean; env: CrabSystemEnv; }
export type AppToolHandler = (args: Record<string, unknown>) => Promise<unknown> | unknown;
export declare function invoke<T = unknown>(toolName: string, args?: Record<string, unknown>): Promise<T>;
export declare function getAppId(): string;
export declare function getLaunchContext(): CrabLaunchContext;
export declare function registerTools(handlers: Record<string, AppToolHandler>): () => void;
export declare function onOpenTarget(handler: (target: WindowTarget) => void): () => void;
export declare function onVibeModeChange(handler: (enabled: boolean) => void): () => void;
export declare function onVibeSelectionClear(handler: () => void): () => void;
export declare function onSystemEnvChange(handler: (env: CrabSystemEnv) => void): () => void;
`;

let skillTmpSeq = 1;

async function readFirstExistingBuffer(
  candidates: string[],
  fallbackUtf8: string
): Promise<Buffer> {
  for (const candidate of candidates) {
    try {
      const st = await fs.stat(candidate);
      if (st.isFile()) {
        return await fs.readFile(candidate);
      }
    } catch {
      // try next candidate
    }
  }
  return Buffer.from(fallbackUtf8, "utf8");
}

async function ensureRealDirectory(dirPath: string): Promise<boolean> {
  let changed = false;
  try {
    const lst = await fs.lstat(dirPath);
    if (lst.isSymbolicLink() || !lst.isDirectory()) {
      await fs.rm(dirPath, { recursive: true, force: true });
      changed = true;
    } else {
      return false;
    }
  } catch {
    changed = true;
  }
  await fs.mkdir(dirPath, { recursive: true });
  return changed;
}

async function syncExactFileBuffer(
  targetPath: string,
  expected: Buffer
): Promise<{ existedAsFile: boolean; written: boolean }> {
  let existedAsFile = false;
  try {
    const lst = await fs.lstat(targetPath);
    if (!lst.isSymbolicLink() && lst.isFile()) {
      existedAsFile = true;
      const current = await fs.readFile(targetPath);
      if (current.equals(expected)) {
        return { existedAsFile: true, written: false };
      }
    } else {
      await fs.rm(targetPath, { recursive: true, force: true });
    }
  } catch {
    // target does not exist yet
  }

  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpPath = path.join(
    dir,
    `.${base}.${process.pid}.sk.${skillTmpSeq++}.tmp`
  );
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(tmpPath, expected);
  await fs.rename(tmpPath, targetPath);
  return { existedAsFile, written: true };
}

async function removeUnexpectedChildren(
  dirPath: string,
  allowedNames: ReadonlySet<string>
): Promise<boolean> {
  let changed = false;
  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") && entry.name.endsWith(".tmp")) continue;
    if (!allowedNames.has(entry.name)) {
      await fs.rm(path.join(dirPath, entry.name), {
        recursive: true,
        force: true,
      });
      changed = true;
    }
  }
  return changed;
}

function escapeYamlDoubleQuoted(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, " ")
    .trim();
}

export function renderCrabAppToolSkillMarkdown(app: AppCatalogEntry): string {
  const skillName = `crabui-app-${app.app_id}`;
  const enTitle = app.title["en-US"] || app.app_id;
  const zhTitle = app.title["zh-CN"] || enTitle;
  const enDesc = app.description["en-US"] || app.description["zh-CN"] || "";
  const zhDesc = app.description["zh-CN"] || "";
  const toolNamesList = app.tools.map((t) => t.name).join(", ");
  const summaryDesc = escapeYamlDoubleQuoted(
    `Use tools exposed by the installed "${enTitle}" (${zhTitle}, app_id: "${app.app_id}") Crab App (${toolNamesList}) via the CrabUI loopback Harness collaboration API.`
  );

  const extLine =
    app.file_extensions.length > 0
      ? app.file_extensions.map((ext) => `\`.${ext}\``).join(", ")
      : "None";

  const lines: string[] = [
    "---",
    `name: ${skillName}`,
    `description: "${summaryDesc}"`,
    "---",
    "",
    `# Crab App Tool Skill: ${enTitle} (\`${app.app_id}\`)`,
    "",
    `- **App ID**: \`${app.app_id}\` (v${app.version})`,
    `- **Title**: ${enTitle} / ${zhTitle}`,
    ...(enDesc ? [`- **Description (EN)**: ${enDesc}`] : []),
    ...(zhDesc && zhDesc !== enDesc ? [`- **Description (ZH)**: ${zhDesc}`] : []),
    `- **Supported File Extensions**: ${extLine}`,
    "",
    "## 1. Invocation Workflow (`POST $CRABUI_API_URL/harness/invoke`)",
    "",
    "Send JSON requests to `$CRABUI_API_URL/harness/invoke` with header `Authorization: Bearer $CRABUI_TOKEN` and `Content-Type: application/json`:",
    "",
    `1. **Reuse or open an instance** of \`${app.app_id}\`:`,
    `   - Inspect running windows: \`{ "tool_name": "ListAppWindows", "args": { "app_id": "${app.app_id}" } }\``,
    `   - Or launch a background \`1280x800\` \`headless\` window (recommended for automated diagnostics/rendering without stealing user focus):`,
    "     ```json",
    "     {",
    '       "tool_name": "OpenAppWindow",',
    "       \"args\": {",
    `         "app_id": "${app.app_id}",`,
    '         "location": "headless"',
    "       }",
    "     }",
    "     ```",
    `2. **Invoke a tool** on the returned \`window_id\` via \`CallAppTool\`:`,
    "   ```json",
    "   {",
    '     "tool_name": "CallAppTool",',
    "     \"args\": {",
    '       "window_id": "<window_id>",',
    `       "tool_name": "${app.tools[0]?.name ?? "tool_name"}",`,
    '       "args": {}',
    "     }",
    "   }",
    "   ```",
    "   - Note: `OpenAppWindow.target.path` and `SendFiles.paths` on `/harness/invoke` take **host absolute paths** inside a registered workspace, whereas file path fields inside `CallAppTool.args` follow each tool's schema below (typically `DATA_ROOT`-relative paths such as `workspaces/<workspace_name>/...`).",
    "3. **Deliver artifacts & clean up**:",
    "   - Deliver final files to the user chat bubble via `SendFiles` (`{ \"paths\": [\"/abs/path/...\"] }`).",
    "   - Close temporary `headless` windows when done via `CloseAppWindow` (`{ \"window_id\": \"<window_id>\" }`).",
    "",
    `## 2. Exposed Tools (${app.tools.length})`,
    "",
  ];

  app.tools.forEach((tool, idx) => {
    lines.push(`### 2.${idx + 1} \`${tool.name}\``);
    lines.push("");
    lines.push(tool.description.trim());
    lines.push("");
    lines.push("Input JSON Schema:");
    lines.push("```json");
    lines.push(JSON.stringify(tool.input_schema ?? { type: "object" }, null, 2));
    lines.push("```");
    lines.push("");
  });

  return `${lines.join("\n").trimEnd()}\n`;
}

interface PreparedStaticPayloads {
  crabuiMdBuf: Buffer;
  appDevSkillMdBuf: Buffer;
  sdkJsBuf: Buffer;
  sdkDtsBuf: Buffer;
}

async function loadStaticWorkspacePayloads(
  assetsRoot: string
): Promise<PreparedStaticPayloads> {
  const repoPackagesSdkDist = path.resolve(
    assetsRoot,
    "..",
    "packages",
    "sdk",
    "dist"
  );

  const [crabuiMdBuf, appDevSkillMdBuf, sdkJsBuf, sdkDtsBuf] = await Promise.all(
    [
      readFirstExistingBuffer(
        [path.join(assetsRoot, "crabui-md-template", "CRABUI.md")],
        FALLBACK_CRABUI_MD
      ),
      readFirstExistingBuffer(
        [
          path.join(
            assetsRoot,
            "crabui-skills-template",
            "crabui-app-dev",
            "SKILL.md"
          ),
        ],
        FALLBACK_APP_DEV_SKILL_MD
      ),
      readFirstExistingBuffer(
        [
          path.join(assetsRoot, "sdk", "crabui-sdk.js"),
          path.join(repoPackagesSdkDist, "crabui-sdk.js"),
        ],
        FALLBACK_SDK_JS
      ),
      readFirstExistingBuffer(
        [
          path.join(assetsRoot, "sdk", "index.d.ts"),
          path.join(repoPackagesSdkDist, "index.d.ts"),
        ],
        FALLBACK_SDK_DTS
      ),
    ]
  );

  return {
    crabuiMdBuf,
    appDevSkillMdBuf,
    sdkJsBuf,
    sdkDtsBuf,
  };
}

async function syncSingleWorkspaceRoot(params: {
  ws: WorkspaceEntryData;
  workspaceRootAbs: string;
  staticPayloads: PreparedStaticPayloads;
  toolApps: AppCatalogEntry[];
  serialQueue: KeyedSerialQueue;
}): Promise<{
  crabuiMdPath: string;
  created: boolean;
  changed: boolean;
}> {
  const { ws, workspaceRootAbs, staticPayloads, toolApps, serialQueue } = params;
  void ws;

  return serialQueue.run(
    `workspace-crabui-sync:${workspaceRootAbs}`,
    async () => {
      let changed = false;

      const crabuiMdPath = path.join(workspaceRootAbs, "CRABUI.md");
      const mdRes = await syncExactFileBuffer(
        crabuiMdPath,
        staticPayloads.crabuiMdBuf
      );
      if (mdRes.written) changed = true;

      const dotCrabuiDir = path.join(workspaceRootAbs, ".crabui");
      const skillsDir = path.join(dotCrabuiDir, "skills");
      if (await ensureRealDirectory(dotCrabuiDir)) changed = true;
      if (await ensureRealDirectory(skillsDir)) changed = true;

      const appDevDir = path.join(skillsDir, "crabui-app-dev");
      const appDevSdkDir = path.join(appDevDir, "sdk");
      if (await ensureRealDirectory(appDevDir)) changed = true;
      if (await ensureRealDirectory(appDevSdkDir)) changed = true;

      const devSkillRes = await syncExactFileBuffer(
        path.join(appDevDir, "SKILL.md"),
        staticPayloads.appDevSkillMdBuf
      );
      if (devSkillRes.written) changed = true;

      const sdkJsRes = await syncExactFileBuffer(
        path.join(appDevSdkDir, "crabui-sdk.js"),
        staticPayloads.sdkJsBuf
      );
      if (sdkJsRes.written) changed = true;

      const sdkDtsRes = await syncExactFileBuffer(
        path.join(appDevSdkDir, "index.d.ts"),
        staticPayloads.sdkDtsBuf
      );
      if (sdkDtsRes.written) changed = true;

      if (
        await removeUnexpectedChildren(
          appDevSdkDir,
          new Set(["crabui-sdk.js", "index.d.ts"])
        )
      ) {
        changed = true;
      }
      if (
        await removeUnexpectedChildren(appDevDir, new Set(["SKILL.md", "sdk"]))
      ) {
        changed = true;
      }

      const activeManagedSkillDirs = new Set<string>(["crabui-app-dev"]);

      for (const app of toolApps) {
        const dirName = `crabui-app-${app.app_id}`;
        activeManagedSkillDirs.add(dirName);
        const appSkillDir = path.join(skillsDir, dirName);
        if (await ensureRealDirectory(appSkillDir)) changed = true;

        const skillBuf = Buffer.from(
          renderCrabAppToolSkillMarkdown(app),
          "utf8"
        );
        const appSkillRes = await syncExactFileBuffer(
          path.join(appSkillDir, "SKILL.md"),
          skillBuf
        );
        if (appSkillRes.written) changed = true;

        if (
          await removeUnexpectedChildren(appSkillDir, new Set(["SKILL.md"]))
        ) {
          changed = true;
        }
      }

      try {
        const existingSkillEntries = await fs.readdir(skillsDir, {
          withFileTypes: true,
        });
        for (const entry of existingSkillEntries) {
          if (entry.name.startsWith(".") && entry.name.endsWith(".tmp")) {
            continue;
          }
          if (
            entry.name.startsWith("crabui-app-") &&
            !activeManagedSkillDirs.has(entry.name)
          ) {
            await fs.rm(path.join(skillsDir, entry.name), {
              recursive: true,
              force: true,
            });
            changed = true;
          }
        }
      } catch {
        // skillsDir already ensured above
      }

      return {
        crabuiMdPath,
        created: !mdRes.existedAsFile,
        changed,
      };
    }
  );
}

function selectAppsWithTools(catalog: AppCatalogEntry[]): AppCatalogEntry[] {
  return catalog
    .filter(
      (app) => app.installed && Array.isArray(app.tools) && app.tools.length > 0
    )
    .sort((a, b) => a.app_id.localeCompare(b.app_id));
}

export async function syncWorkspaceCrabuiFilesOnDisk(options: {
  dataRoot: string;
  appsDir?: string;
  assetsRoot: string;
  workspaces: WorkspaceEntryData[];
  workspaceIdOrName: string;
  appCatalog?: AppCatalogEntry[];
  ensureDesktopDir: () => Promise<void>;
  serialQueue: KeyedSerialQueue;
}): Promise<{
  workspace: WorkspaceEntryData;
  workspaceHostRoot: string;
  crabuiMdPath: string;
  created: boolean;
  changed: boolean;
}> {
  const {
    dataRoot,
    assetsRoot,
    workspaces,
    workspaceIdOrName,
    ensureDesktopDir,
    serialQueue,
  } = options;

  const ws = workspaces.find(
    (item) =>
      item.id === workspaceIdOrName || item.name === workspaceIdOrName
  );
  if (!ws) {
    const err = new Error(`Workspace not found: ${workspaceIdOrName}`);
    err.name = "NotFound";
    throw err;
  }

  const resolvedWs = await resolveDataRelativePath({
    dataRoot,
    workspaces,
    relPath: `workspaces/${ws.name}`,
    ensureDesktopDir,
  });

  const [staticPayloads, catalog] = await Promise.all([
    loadStaticWorkspacePayloads(assetsRoot),
    options.appCatalog
      ? Promise.resolve(options.appCatalog)
      : scanAppCatalogOnDisk({ dataRoot, assetsRoot }),
  ]);
  const toolApps = selectAppsWithTools(catalog);

  const syncRes = await syncSingleWorkspaceRoot({
    ws,
    workspaceRootAbs: resolvedWs.realRoot,
    staticPayloads,
    toolApps,
    serialQueue,
  });

  return {
    workspace: { ...ws },
    workspaceHostRoot: resolvedWs.realRoot,
    crabuiMdPath: syncRes.crabuiMdPath,
    created: syncRes.created,
    changed: syncRes.changed,
  };
}

export async function syncAllWorkspacesCrabuiFilesOnDisk(options: {
  dataRoot: string;
  appsDir?: string;
  assetsRoot: string;
  workspaces: WorkspaceEntryData[];
  appCatalog?: AppCatalogEntry[];
  ensureDesktopDir: () => Promise<void>;
  serialQueue: KeyedSerialQueue;
}): Promise<{ changedWorkspaceNames: string[] }> {
  const {
    dataRoot,
    assetsRoot,
    workspaces,
    ensureDesktopDir,
    serialQueue,
  } = options;

  const [staticPayloads, catalog] = await Promise.all([
    loadStaticWorkspacePayloads(assetsRoot),
    options.appCatalog
      ? Promise.resolve(options.appCatalog)
      : scanAppCatalogOnDisk({ dataRoot, assetsRoot }),
  ]);
  const toolApps = selectAppsWithTools(catalog);

  const changedWorkspaceNames: string[] = [];

  for (const ws of workspaces) {
    try {
      const resolvedWs = await resolveDataRelativePath({
        dataRoot,
        workspaces,
        relPath: `workspaces/${ws.name}`,
        ensureDesktopDir,
      });
      const res = await syncSingleWorkspaceRoot({
        ws,
        workspaceRootAbs: resolvedWs.realRoot,
        staticPayloads,
        toolApps,
        serialQueue,
      });
      if (res.changed) {
        changedWorkspaceNames.push(ws.name);
      }
    } catch {
      // skip unavailable unmounted external directory without blocking other workspaces
    }
  }

  return { changedWorkspaceNames };
}
