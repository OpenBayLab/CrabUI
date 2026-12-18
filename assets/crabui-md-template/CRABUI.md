# CrabUI Workspace Collaboration Protocol

This workspace is managed by CrabUI. When executing tasks inside this workspace, use the local CrabUI loopback API and workspace skills to collaborate with desktop windows, `Crab App` tools, artifact cards, and notifications.

## 1. Environment Variables

CrabUI injects the following environment variables into each `Harness` execution turn:

- `CRABUI_API_URL`: Loopback base URL, for example `http://127.0.0.1:19720`.
- `CRABUI_TOKEN`: Single-turn Bearer token bound to the current session turn.
- `CRABUI_WORKSPACE`: Active CrabUI workspace name.

## 2. Invocation Endpoint

- Endpoint: `POST $CRABUI_API_URL/harness/invoke`
- Headers:
  - `Authorization: Bearer $CRABUI_TOKEN`
  - `Content-Type: application/json`
- Request Body:
  ```json
  {
    "tool_name": "SendFiles",
    "args": {
      "paths": [
        "/abs/path/in/workspace/report.md"
      ]
    }
  }
  ```

All local file or directory path arguments passed to `/harness/invoke` actions (`SendFiles`, `OpenAppWindow.target.path`, `SendNotification.target.path`) must be host absolute paths located inside a registered CrabUI workspace.

## 3. Desktop and App Collaboration Actions

1. `SendFiles`: `{ "paths": string[] }`
   - Deliver created or updated files or directories to the current chat reply bubble as interactive artifact cards.
2. `ListApps`: `{ "app_id"?: string }`
   - Inspect installed `Crab App` packages, supported file extensions, and exposed tool JSON Schemas.
3. `ListAppWindows`: `{ "app_id"?: string }`
   - List running desktop, right-pane, and `headless` instances.
4. `OpenAppWindow`: `{ "window_id"?: string, "app_id"?: string, "target"?: { "path"?: string, "params"?: object }, "location"?: "desktop" | "agent_right" | "headless", "new_window"?: boolean, "reload"?: boolean }`
   - Open, switch, or reload a foreground or `1280x800` `headless` `Crab App` instance.
5. `CallAppTool`: `{ "window_id": string, "tool_name": string, "args"?: object, "timeout_seconds"?: number }`
   - Invoke a tool exposed by a running `Crab App` instance synchronously.
6. `CloseAppWindow`: `{ "window_id": string, "force"?: boolean }`
   - Close a window or recycle a `headless` instance after completion.
7. `SendNotification`: `{ "title": string, "detail": string, "target_app_id"?: string, "target"?: { "path"?: string, "params"?: object } }`
   - Push a persistent notification to the CrabUI Notification Center.

## 4. Workspace Skills (`./.crabui/skills/`)

CrabUI automatically maintains standard Agent skills under `./.crabui/skills/` in this workspace:

- `./.crabui/skills/crabui-app-dev/SKILL.md` (with bundled SDK runtime `./.crabui/skills/crabui-app-dev/sdk/crabui-sdk.js` and TypeScript declarations `./.crabui/skills/crabui-app-dev/sdk/index.d.ts`): Standalone guide for developing, bundling, installing, and debugging new `Crab App` packages directly into CrabUI without needing CrabUI source code.
- `./.crabui/skills/crabui-app-<app_id>/SKILL.md`: Dynamically generated tool specifications for each installed `Crab App` that exposes `Harness` tools (for example `crabui-app-model-3d` and `crabui-app-web`). Read the corresponding skill before calling `CallAppTool` on that app.
