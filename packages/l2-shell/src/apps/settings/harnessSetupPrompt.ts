import { joinHostPath } from "../../hostPath";
import type { LocaleId } from "@crabui/ui";

function resolveHarnessesYamlPath(dataRoot: string): string {
  return joinHostPath(dataRoot.trim() || "~/.crabui_data", "configs", "harnesses.yaml");
}

export function buildHarnessAutoSetupPrompt(params: {
  dataRoot: string;
  locale: LocaleId;
}): string {
  const configPath = resolveHarnessesYamlPath(params.dataRoot);

  if (params.locale === "en-US") {
    return [
      "Please configure and enable my current CLI Coding Agent (or the local CLI Agent I specify) in CrabUI's Harness configuration file. CrabUI watches this file on disk and hot-reloads changes immediately without a restart.",
      "",
      "1. Locate the configuration file:",
      `- Active CrabUI config path: ${configPath}`,
      "- Only if the active path is unavailable, inspect `~/.crabui_bootstrap.json` (`data_root` field); if that file does not exist, default to `~/.crabui_data` (or `%USERPROFILE%\\.crabui_data` on Windows), then open `<DATA_ROOT>/configs/harnesses.yaml`.",
      "",
      "2. Verify local CLI flags before editing:",
      "- Locate the local CLI binary on this machine and run `<binary> --help` (and relevant subcommand `--help`) to verify the real non-interactive one-shot execution flags, workspace write auto-approval flags, model selection flag, and reasoning effort flag. Do not guess CLI flags.",
      "",
      "3. Read and idempotently update `harnesses.yaml`:",
      "- Read the existing `harnesses.yaml` first and preserve all other entries in `items`.",
      "- If the target Agent already exists in `items` (`codex`, `claude-code`, `antigravity`, `opencode`, `pi`, `deepseek-harness`, `openclaw`, `hermes`), update that entry in place (`enabled: true`, verify `binary`, `models`, and `cli_mappings`, keep `is_custom: false`); otherwise upsert an entry by unique `id` with `is_custom: true` and `enabled: true`.",
      "- If top-level `default_harness_id` is empty or points to a disabled entry, set `default_harness_id` to this enabled `id`.",
      "",
      "4. Entry YAML schema & runtime execution rules:",
      "```yaml",
      "default_harness_id: my-agent",
      "items:",
      "  - id: my-agent",
      "    name: My Agent",
      "    vendor: Vendor Name",
      "    binary: my-cli",
      '    website: ""',
      "    description: Custom CLI Harness",
      "    enabled: true",
      "    is_custom: true",
      "    models:",
      "      - id: reasoning-model-id",
      "        label: Reasoning Model",
      "        vendor: Vendor Name",
      "        efforts: [low, medium, high]",
      "      - id: fast-chat-model-id",
      "        label: Fast Chat Model",
      "        vendor: Vendor Name",
      "        efforts: []",
      "    cli_mappings:",
      '      listModels: ""',
      '      selectModel: ""',
      '      setReasoningEffort: ""',
      '      listSessions: ""',
      '      createSession: ""',
      '      resumeSession: ""',
      '      renameSession: ""',
      '      deleteSession: ""',
      '      sendFirstMessage: "my-cli --json --model {model} --effort {effort} {prompt}"',
      '      sendMessage: "my-cli --json --resume {session} --model {model} --effort {effort} {prompt}"',
      '      stopExecution: ""',
      "    slash_commands:",
      "      - id: cmd-my-plan",
      "        command: /plan",
      "        label: Plan Mode",
      "        description: Propose a structured plan before editing files",
      "```",
      "- Native sessions are mandatory. Verify the installed CLI's JSON event and exact session resume options. Do not use the latest session, disable persistence, or replay history. If unsupported, leave the entry disabled and explain.",
      "- Use sendFirstMessage for the first turn with {prompt} and no {session}. It must emit a native ID and the final reply as JSONL. Use sendMessage for every later turn with both {session} and {prompt} and the same JSON output mode. For DSH, Pi and OpenCode use their native JSON events. Pi must resume an existing session by exact ID, never create on missing ID.",
      "- Only for CLIs that can create a session separately, use createSession returning a native ID instead of sendFirstMessage. Leave the unused command empty. A separate resumeSession does not carry context into the next process. Generic JSONL can emit session.created with session_id followed by final with text.",
      "- One entry per real model ID. Never create a separate model for each reasoning level. For a separate effort flag, use e.g. {id: model-x, label: Model X, efforts: [low, high]} with --model {model} --effort {effort}. Do not add 'Model X (high)' or 'model-x:low' as variants. If the CLI only accepts a combined identifier, keep its exact ID and set efforts: [].",
      "- Use only verified effort values. Omit efforts when unknown, set [] if unsupported. A thinking=yes column does not specify levels. Check the rendered command with and without effort before saving. Leave unsupported CLI actions empty.",
      "- Windows: prefer a native executable. Use a YAML block scalar for each template and quote the full executable path, e.g. |- followed on the next indented line by 'C:\\Program Files\\Agent\\agent.exe' run {prompt}. Preserve backslashes. For npm wrappers use node.exe with the quoted JS entry point.",
      "- Direct process spawn (`shell: false`): CrabUI launches processes directly with `shell: false`, `cwd: <workspace_root>`, and `stdio: [\"ignore\", \"pipe\", \"pipe\"]`. Token 0 must be the executable name or quoted absolute path; never use shell operators (`&&`, `;`, `|`, `>`, `$()`, or inline `ENV=1`) inside `cli_mappings`.",
      "- Non-interactive headless requirement: `stdin` is closed, so `sendMessage` (required) must run one-shot non-interactively with workspace file writes auto-approved (e.g. `--full-auto`, `--permission-mode acceptEdits`, `--mode accept-edits`, `--approval-policy never`, `--yolo`, `-p`), streaming plain text or JSONL to `stdout` and exiting cleanly.",
      "- Per-model thinking effort tiers (`efforts`): each entry in `models` accepts `efforts: [...]` listing the exact CLI effort tokens supported by that model on this CLI (built-in presets: `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, or any custom CLI token such as `auto` or `16384`). Set `efforts: []` for non-reasoning models; CrabUI will automatically hide the effort selector and strip `{effort}` together with its paired CLI flag (`--effort {effort}`, `--thinking {effort}`, `--effort={effort}`, `-c 'model_reasoning_effort=\"{effort}\"'`) at runtime.",
      "- Valid placeholders closed set (leave unsupported optional actions as `\"\"`):",
      "  - `sendFirstMessage` uses the same placeholders except `{session}`. `sendMessage` (required): `{prompt}`, `{session}`, `{workspace}`, `{model}`, `{effort}` (`{effort}` injects the selected token from the active model's `efforts` list, or strips the flag automatically when `efforts` is `[]`)",
      "  - `listModels` (optional, no placeholders; outputs JSON, JSONL, `provider model` table including `thinking` yes/no column, or one model ID per line; leave `\"\"` if unsupported and populate `models` directly)",
      "  - `selectModel` (optional): `{model}`, `{session}` | `setReasoningEffort` (optional): `{effort}`, `{session}`",
      "  - `listSessions` (optional): `{workspace}` | `createSession` / `resumeSession` (optional): `{session}`, `{workspace}` | `renameSession` (optional): `{session}`, `{newName}` | `deleteSession` / `stopExecution` (optional): `{session}`",
      "",
      "5. Atomic write:",
      "- Write the updated YAML to a temporary file in the same directory (`<DATA_ROOT>/configs/.harnesses.yaml.tmp`) and atomically rename it over `<DATA_ROOT>/configs/harnesses.yaml`, then confirm which Harness ID and models are now enabled.",
    ].join("\n");
  }

  return [
    "请帮我将当前正在使用的 CLI Coding Agent（或我指定的本地 CLI Agent）接入并启用到 CrabUI 的 Harness 配置文件中。CrabUI 实时监听该配置文件，保存后会立即热加载生效，无需重启客户端。",
    "",
    "1. 配置文件路径定位：",
    `- 当前 CrabUI 配置文件路径：${configPath}`,
    "- 仅在当前路径不可用时读取 `~/.crabui_bootstrap.json` 中的 `data_root` 字段；若该文件不存在，则默认取 `~/.crabui_data`（Windows 为 `%USERPROFILE%\\.crabui_data`），目标文件为 `<DATA_ROOT>/configs/harnesses.yaml`。",
    "",
    "2. 探测本机 CLI 真实参数（修改前必做）：",
    "- 先确认本机对应 CLI 可执行程序名称或绝对路径，并运行 `<binary> --help`（及子命令 `--help`）核实真实的单轮非交互执行参数、工作区写文件免确认放行参数、模型指定参数与思考强度参数，切勿凭印象臆造参数。",
    "",
    "3. 读取并幂等更新 `harnesses.yaml`：",
    "- 先完整读取现有 `harnesses.yaml`，保留原有其他 `items` 条目。",
    "- 若目标 Agent 已存在于预置 `items`（`codex`、`claude-code`、`antigravity`、`opencode`、`pi`、`deepseek-harness`、`openclaw`、`hermes`），直接就地更新该条目（设 `enabled: true`，按本机实际版本校对 `binary`、`models` 与 `cli_mappings`，保持 `is_custom: false`）；否则按唯一 `id` 新增或更新条目（设 `is_custom: true`、`enabled: true`）。",
    "- 若顶层 `default_harness_id` 为空或指向未启用项，将其设为本次启用的 `id`。",
    "",
    "4. 单条目 YAML 结构与运行时硬性约束：",
    "```yaml",
    "default_harness_id: my-agent",
    "items:",
    "  - id: my-agent",
    "    name: My Agent",
    "    vendor: Vendor Name",
    "    binary: my-cli",
    '    website: ""',
    "    description: 自定义 CLI Harness",
    "    enabled: true",
    "    is_custom: true",
    "    models:",
    "      - id: reasoning-model-id",
    "        label: Reasoning Model",
    "        vendor: Vendor Name",
    "        efforts: [low, medium, high]",
    "      - id: fast-chat-model-id",
    "        label: Fast Chat Model",
    "        vendor: Vendor Name",
    "        efforts: []",
    "    cli_mappings:",
    '      listModels: ""',
    '      selectModel: ""',
    '      setReasoningEffort: ""',
    '      listSessions: ""',
    '      createSession: ""',
    '      resumeSession: ""',
    '      renameSession: ""',
    '      deleteSession: ""',
    '      sendFirstMessage: "my-cli --json --model {model} --effort {effort} {prompt}"',
    '      sendMessage: "my-cli --json --resume {session} --model {model} --effort {effort} {prompt}"',
    '      stopExecution: ""',
    "    slash_commands:",
    "      - id: cmd-my-plan",
    "        command: /plan",
    "        label: 方案规划",
    "        description: 先输出结构化实施方案再修改代码",
    "```",
    "- 必须绑定原生会话。核实已安装 CLI 的 JSON 事件输出及按精确 ID 恢复会话参数，禁止选择最近会话、禁用持久化或回放历史。不支持时保持停用并说明原因。",
    "- 首轮使用 sendFirstMessage，含 {prompt} 不含 {session}，必须输出含原生 ID 和最终回复的 JSONL。续聊使用 sendMessage，必须同时含 {session} 和 {prompt}，以相同 JSON 模式恢复指定原生会话。DSH、Pi、OpenCode 使用各自的原生 JSON 事件。Pi 续聊需按完整 ID 打开已有会话，不要使用 ID 不存在时自动创建的参数。",
    "- 只有支持独立创建会话的 CLI 才可改用 createSession 返回原生 ID，与 sendFirstMessage 二选一，未使用的命令留空。单独调用 resumeSession 无法将上下文带入另一个进程。自定义 JSONL 可输出带 session_id 的 session.created 和带 text 的 final 事件。",
    "- 每个真实模型 ID 只写一项。若档位可单独设置，正确示例为 {id: model-x, label: Model X, efforts: [low, high]}，命令写 --model {model} --effort {effort}。不要再生成 Model X (high)、model-x:low 等档位变体。若 CLI 只接受组合 ID，则原样保留该 ID 并设 efforts: []，不要再传第二份档位。",
    "- 仅填写已核实的档位值。未知时省略 efforts，不支持时写 []，thinking=yes 并不代表支持哪些档位。写入前分别检查带档位和不带档位的实际参数，不支持的 CLI 动作留空。",
    "- Windows 优先使用原生可执行文件。每个模板采用 YAML 块标量 |-，下一行缩进写入 'C:\\Program Files\\Agent\\agent.exe' run {prompt} 这样的命令，完整路径加单引号并保留反斜杠。npm 包装脚本请改用 node.exe 加引号包裹的 JS 入口路径。",
    "- 无 Shell 直接进程拉起：CrabUI 以 `shell: false`、`cwd: <当前工作区目录>`、`stdio: [\"ignore\", \"pipe\", \"pipe\"]` 直接分词拉起子进程。模板首词必须是可执行程序名或绝对路径（路径含空格需加引号），严禁在模板中使用 `&&`、`;`、`|`、`>`、`$()` 或前置 `ENV=1` 等 Shell 语法。",
    "- 非交互免确认要求：`stdin` 已关闭，`sendMessage`（必填）必须采用单轮非交互模式并开启工作区文件写入自动放行（如 `--full-auto`、`--permission-mode acceptEdits`、`--mode accept-edits`、`--approval-policy never`、`--yolo`、`-p` 等），向 `stdout` 输出纯文本或 JSONL 流并在完成后正常退出。",
    "- 按模型独立配置思考档位（`efforts`）：`models` 中每个模型均支持配置 `efforts: [...]`，填写该 CLI 下该模型真实支持的档位参数值（内置标准档位包含 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`，也可填入 `auto`、`16384` 等任意自定义无空格参数值）。不支持思考的模型请设为 `efforts: []`，CrabUI 会在界面自动隐藏思考强度菜单，并在执行命令时自动剥离 `{effort}` 及其配对参数开关（如 `--effort {effort}`、`--thinking {effort}`、`--effort={effort}`、`-c 'model_reasoning_effort=\"{effort}\"'`）。",
    "- 合法占位符闭集（仅支持以下 6 个，其余不支持的可选动作键一律留空字符串 `\"\"`）：",
    "  - `sendFirstMessage` 与续聊占位符相同但不含 `{session}`。`sendMessage`（必填）：`{prompt}`、`{session}`、`{workspace}`、`{model}`、`{effort}`（`{effort}` 运行时按当前选中模型的 `efforts` 列表传入所选档位值；当前模型为 `efforts: []` 时自动整组剥离该思考参数）",
    "  - `listModels`（可选，无占位符，输出 JSON、JSONL、含 `thinking` 列的 `provider model` 表格或按行模型 ID；不支持则留空 `\"\"` 并将可用模型与各自的 `efforts` 直接写入 `models` 列表）",
    "  - `selectModel`（可选）：`{model}`、`{session}` | `setReasoningEffort`（可选）：`{effort}`、`{session}`",
    "  - `listSessions`（可选）：`{workspace}` | `createSession` / `resumeSession`（可选）：`{session}`、`{workspace}` | `renameSession`（可选）：`{session}`、`{newName}` | `deleteSession` / `stopExecution`（可选）：`{session}`",
    "",
    "5. 原子写回：",
    "- 请先写入同目录临时文件 `<DATA_ROOT>/configs/.harnesses.yaml.tmp`，再原子重命名覆盖 `<DATA_ROOT>/configs/harnesses.yaml`，完成后告知我已启用的 Harness ID 与模型列表。",
  ].join("\n");
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Clipboard API may reject without explicit focus/permission; fall back to execCommand.
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}
