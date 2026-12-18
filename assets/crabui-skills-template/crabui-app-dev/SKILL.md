---
name: crabui-app-dev
description: Develop, bundle, install, and debug standalone Crab App packages for CrabUI without CrabUI source code, using the bundled @crabui/sdk runtime and TypeScript declarations.
---

# Standalone Crab App Development & Installation Guide

A `Crab App` is a self-contained static web application package running inside CrabUI's isolated `http://<app_id>.localhost:<port>` sandbox. Every `Crab App` can provide both a human-facing visual UI (including `Vibe Mode` region/element annotation) and an optional stateful WASM/WebGL/DOM tool execution surface callable by external `Harness` agents via `CallAppTool`.

You do **not** need CrabUI's own source repository to build or install a `Crab App`. Build a static bundle with `manifest.yaml` and `dist/index.html`, copy it into CrabUI's `<DATA_ROOT>/apps/<app_id>/` directory, and CrabUI hot-discovers it immediately without restarting.

---

## 1. Locating `<DATA_ROOT>` and Installing Your App

1. Check `~/.crabui_bootstrap.json` on the host machine:
   - If present, read its `"data_root"` field (for example `{"data_root":"/Users/alice/CrabData"}`).
   - If absent, `<DATA_ROOT>` defaults to `~/.crabui_data`.
2. Choose a valid `<app_id>`:
   - Must match `^[a-z0-9]+(?:-[a-z0-9]+)*$` (lowercase letters, digits, hyphens only, because it maps to `<app_id>.localhost`).
   - Reserved system window IDs (`agent-chat`, `files`, `settings`) are forbidden.
3. Place your built package at `<DATA_ROOT>/apps/<app_id>/`:
   ```text
   <DATA_ROOT>/apps/<app_id>/
     manifest.yaml
     icons/
       light.svg
       dark.svg
     dist/
       index.html
       assets/...
   ```
   - CrabUI automatically creates `data/` (private persistent storage) and `console/` (runtime console & error logs) under `<DATA_ROOT>/apps/<app_id>/`.
   - As soon as `manifest.yaml` and `dist/index.html` exist and pass schema validation, CrabUI registers the app in the Start Menu, `ListApps`, and (if `tools` are declared) auto-generates `.crabui/skills/crabui-app-<app_id>/SKILL.md`.

---

## 2. Offline Sandbox & CSP Constraints

CrabUI serves `dist/*` under `http://<app_id>.localhost:<port>/` with a strict network-locked `Content-Security-Policy` (and Electron `webRequest` blockade):

- **Zero direct internet access from the browser**: `fetch`, `<script src="https://...">`, external CDNs, Google Fonts, and WebSockets to external origins or other local ports are blocked.
- **Bundle all frontend dependencies offline**: All JS, CSS, images, WASM binaries, and Web Workers must be bundled inside `dist/` and loaded via relative URLs (or `blob:` / `data:`).
- **Shared offline system fonts**: You may optionally load `/crabui-fonts/fonts.css` same-origin without bundling font files yourself.
- **Outbound HTTP / SSH when needed**: Never use browser `fetch` for external URLs; call `await invoke("FetchUrl", { url, ... })`, `DownloadFile`, `UploadFile`, `OpenExternalUrl`, or `ConnectSsh` so CrabUI's `L1` kernel executes the request after user permission approval.

---

## 3. `manifest.yaml` Specification

```yaml
version: "1.0.0" # Required: strict MAJOR.MINOR.PATCH (no pre-release suffix)
title:
  zh-CN: "电路仿真"
  en-US: "Circuit Sim"
description:
  zh-CN: "离线交互式电路原理图审阅与仿真分析工具"
  en-US: "Offline interactive schematic viewer and circuit simulator"
icons:
  light: "icons/light.svg"
  dark: "icons/dark.svg"
attachable: true       # Can embed into Agent Chat right pane
multi_window: true     # Allow multiple concurrent instances
file_extensions:       # Optional extensions without leading dot (auto-routes double-click & OpenAppWindow)
  - cir
  - spice
vibe:
  supported: true
  tips:
    zh-CN:
      idle: "点选元器件或框选支路发起批注"
      active: "已选定器件 · 重新点选可切换"
    en-US:
      idle: "Click a component or drag over a branch to annotate"
      active: "Component selected · Click another to switch"
help:
  zh-CN:
    - title: "实时仿真与 Vibe 批注"
      body: "支持拖拽探针查看波形，开启 Vibe 模式后可直接点选器件向 Agent 发送修改批注。"
  en-US:
    - title: "Simulation & Vibe Annotations"
      body: "Inspect waveforms interactively, or turn on Vibe Mode to click components and send annotations."
tools:                 # Optional: tools exposed to external Harnesses via CallAppTool
  - name: run_dc_analysis
    description: "Load a workspace circuit file (DATA_ROOT-relative path, e.g. workspaces/<name>/amp.cir) and return node voltages."
    input_schema:
      type: object
      required:
        - path
      properties:
        path:
          type: string
```

---

## 4. Using the Bundled SDK (`./sdk/crabui-sdk.js` & `./sdk/index.d.ts`)

This skill directory bundles the compiled standalone SDK files in `./sdk/`:
- `./sdk/crabui-sdk.js` — Browser-ready ESM module.
- `./sdk/index.d.ts` — Complete TypeScript type declarations (zero external dependencies).

### Option A: Zero-Build Vanilla HTML / ESM
CrabUI serves `/crabui-sdk.js` on every `<app_id>.localhost:<port>` origin:
```html
<script type="module">
  import {
    getLaunchContext,
    invoke,
    onOpenTarget,
    onSystemEnvChange,
    onVibeModeChange,
    onVibeSelectionClear,
    registerTools,
  } from "/crabui-sdk.js";

  const ctx = getLaunchContext();
  console.log("Window:", ctx.window_id, "Target:", ctx.target);
</script>
```

### Option B: Standalone Vite / React / TypeScript Project
Copy `./sdk/crabui-sdk.js` and `./sdk/index.d.ts` (renamed to `crabui-sdk.d.ts` alongside `crabui-sdk.js`, or kept as `src/crabui-sdk/index.js` + `src/crabui-sdk/index.d.ts`) into your standalone project and import from `./crabui-sdk` so TypeScript typechecks and Vite bundles offline with zero monorepo dependency.

---

## 5. `DATA_ROOT` Relative Path Fence & On-Demand Permissions

**Critical difference between `Crab App` SDK `invoke(...)` and `Harness` `/harness/invoke`:**
- Inside a `Crab App`, **every local file/directory tool argument and return value uses a POSIX relative path rooted at `DATA_ROOT`** (forward slashes `/`, NO leading `/`, `~/`, or drive letter):
  - `"workspaces/desktop"` or `"workspaces/desktop/notes.md"`
  - `"workspaces/<workspace_name>/assets/model.glb"`
  - `"apps/<your_app_id>/data/settings.json"` (exempt from permission prompts: R/W)
  - `"apps/<your_app_id>/console/..."` (exempt from permission prompts: Read-only)
  - `"configs/..."`, `"sessions/..."`, `"notifications/..."`, `"logs/..."`
- Passing a host absolute path (like `/Users/...` or `C:\...`) or `..` traversal to `invoke(...)` throws `InvokeError` with `code: "PathOutOfBounds"`.
- Accessing `"workspaces/<name>"`, outbound network tools, or notifications automatically triggers CrabUI's user permission prompt (`Deny` / `Allow Once` / `Always Allow`) when not yet granted.

---

## 6. System Tools Callable via `await invoke(toolName, args)`

All tool names use **PascalCase** and argument fields use **`snake_case`** (optional `timeout_seconds` on every call, default `60`, max `600`):

- **Filesystem (`object-runtime` / `app-runtime`)**:
  - `StatPath`: `{ path }` -> entry metadata (`is_directory`, `size`, `mtime_ms`).
  - `ListDirectory`: `{ path, recursive?, max_results? }` -> `{ path, entries, truncated }`.
  - `ReadFile`: `{ path, encoding?: "utf8" | "base64", offset_bytes?, limit_bytes? }` -> `{ content, encoding, size, bytes_read, eof }` (use for files <= 8 MB).
  - `GetFileStreamUrl`: `{ path }` -> `{ url }` returning same-origin `/stream/<token>` (or `/stream/<token>/` for directories) with HTTP `206 Range` streaming for large media, PDFs, `.glb`, or multi-file HTML assets.
  - `Glob`: `{ path, pattern, max_results? }` -> `{ path, matches, truncated }`.
  - `Grep`: `{ path, pattern, fixed_strings?, glob?, case_insensitive?, max_results? }` -> `{ path, matches, truncated }`.
  - `WaitPathChange`: `{ path, recursive?, timeout_seconds? }` -> `{ changed: true, path, kind } | { changed: false }` (use to auto-hot-reload when an agent updates the open file on disk!).
  - `WriteFile`: `{ path, content, encoding?: "utf8" | "base64", append?, create_parents? }` -> `{ path, bytes_written }`.
  - `CreateDirectory`: `{ path, create_parents? }`.
  - `MovePath`: `{ from, to, overwrite?, create_parents? }`.
  - `CopyPath`: `{ from, to, recursive?, overwrite?, create_parents? }`.
  - `DeletePath`: `{ path, recursive?, ignore_missing? }`.
- **Workspaces**:
  - `ListWorkspaces`: `{}` -> `[{ name, path: "workspaces/<name>", source, locked, access }]`.
- **Window, Vibe & Recent Records**:
  - `SetAppWindowState`: `{ title?: string, target?: { path?: string, params?: object } | null, close_guard?: boolean }` (pass non-empty `target.path` when a file is opened to enable the titlebar `Vibe Mode` switch and record `Open Recent`; set `close_guard: true` when unsaved edits exist).
  - `OpenAppWindow`: `{ app_id?, target?: { path?, params? }, location?: "desktop" | "agent_right", new_window? }`.
  - `CloseAppWindow`: `{ force?: boolean }` (closes own window).
  - `OpenVibeComment`: `{ kind, source_path?, target_summary, anchor_rect: { x, y, width, height }, metadata? }` (`anchor_rect` in iframe viewport CSS pixels).
  - `CloseVibeComment`: `{}`.
  - `ListRecentRecords`: `{}` -> recent files opened by this `app_id`.
  - `SendNotification`: `{ title, detail, target_app_id?, target? }`.
- **Outbound Network & SSH/SFTP** (requires `network` permission):
  - `FetchUrl`: `{ url, method?, headers?, body?, body_encoding?, response_encoding? }`.
  - `DownloadFile`: `{ url, local_path, method?, headers?, body?, overwrite?, create_parents? }`.
  - `UploadFile`: `{ url, local_path, method?, headers?, multipart? }`.
  - `OpenExternalUrl`: `{ url }` (always intercept `<a href="https://...">` clicks and call `OpenExternalUrl`).
  - `ConnectSsh`, `DisconnectSsh`, `ExecSshCommand`, `OpenSshShell`, `WriteSshShell`, `ReadSshShell`, `ResizeSshShell`, `CloseSshShell`, `UploadSshFile`, `DownloadSshFile`.

---

## 7. Lifecycle, `Headless` Tool Execution & Live Debugging

1. **Target Handling**: Read `getLaunchContext().target` on startup, and subscribe to `onOpenTarget((target) => ...)` so reusing an open window or picking from `Open Recent` switches files without reloading. When `target` is `null`, render a welcome / file-picker view using `ListRecentRecords` and `ListWorkspaces`.
2. **Theme & Locale Sync**: Subscribe to `onSystemEnvChange((env) => ...)` (`env.theme` is `"light" | "dark"`, `env.locale` is `"zh-CN" | "en-US"`, `env.volume` is `0..100`).
3. **Zero-Race `registerTools` & `Headless` Rendering**:
   - Call `registerTools({ tool_name: async (args) => { ... } })` as soon as your app finishes initializing (including WASM init). CrabUI queues incoming `CallAppTool` requests until `registerTools` signals `tools.ready`.
   - `Headless` instances run in a hidden `1280x800` viewport where browser `requestAnimationFrame` is throttled. For WebGL/Canvas screenshot or diagnostic tools, render a frame synchronously inside the tool handler, write output PNGs to the workspace via `WriteFile` (`encoding: "base64"`), and return compact structured JSON + workspace paths (avoid returning multi-MB Base64 strings in tool JSON).
4. **Fast Debugging Loop**:
   - Uncaught errors or rejected tool promises automatically return `AppExecutionError` with full stack trace and recent `console.warn`/`console.error` lines to `CallAppTool`, and persist full logs under `<DATA_ROOT>/apps/<app_id>/console/`.
   - After rebuilding `dist/`, call `OpenAppWindow({ window_id, reload: true })` via `/harness/invoke` to hot-reload the running instance in place.
