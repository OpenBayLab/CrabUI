import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bootstrapL1, type L1RuntimeInstance } from "../index";
import { createObjectRuntime, type ObjectRuntime } from "../object-runtime/index";
import {
  InvalidCliTemplateError,
  emptyCliMappings,
  formatPromptWithContext,
  parseAndInjectCliTemplate,
  parseModelListOutput,
} from "./cli-template";
import { cliExecutableToken } from "@crabui/shell-bridge";
import { createHarnessRuntime } from "./index";
import { createHarnessStreamDecoder } from "./stream-decoder";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-harness-runtime");

const activeRuntimes: L1RuntimeInstance[] = [];
const activeObjectRuntimes: ObjectRuntime[] = [];

afterEach(async () => {
  while (activeRuntimes.length > 0) {
    const rt = activeRuntimes.pop();
    if (rt) {
      await rt.close();
    }
  }
  while (activeObjectRuntimes.length > 0) {
    const ort = activeObjectRuntimes.pop();
    if (ort) {
      await ort.close();
    }
  }
});

function postHarnessInvoke(options: {
  port: number;
  token?: string;
  body: Record<string, unknown>;
}): Promise<{ statusCode: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(options.body);
    const headers: Record<string, string> = {
      Host: `127.0.0.1:${options.port}`,
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(payload)),
    };
    if (options.token !== undefined) {
      headers.Authorization = `Bearer ${options.token}`;
    }

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        path: "/harness/invoke",
        method: "POST",
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            statusCode: res.statusCode ?? 0,
            json: JSON.parse(text) as Record<string, unknown>,
          });
        });
      }
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

describe("harness-runtime CLI lexical safety, token lifecycle, PathOutOfBounds, and JSONL recovery", () => {
  it("preserves Windows paths in templates, generated commands and injected arguments", () => {
    const binary = "C:\\用户\\Agent Tools\\O'Brien\\agent.exe";
    const workspace = "D:\\projects\\中文 项目\\";
    const prompt = "Read \\\\server\\share\\a.md and C:\\Users\\me\\test.txt";
    const mapping = `${cliExecutableToken(binary)} run {prompt} --session {session} --cwd {workspace}`;
    expect(parseAndInjectCliTemplate(mapping, { workspace, prompt })?.file).toBe(binary);
    expect(parseAndInjectCliTemplate(mapping, { workspace, prompt })?.args)
      .toEqual(["run", prompt, "--session", "", "--cwd", workspace]);
    const tpl = 'C:\\Tools\\agent.exe run --input=D:\\docs\\稿件.md "\\\\host\\My Files\\a" \\\\server\\share\\b {prompt} {workspace}';
    expect(parseAndInjectCliTemplate(tpl, { prompt, workspace })).toEqual({
      file: "C:\\Tools\\agent.exe",
      args: ["run", "--input=D:\\docs\\稿件.md", "\\\\host\\My Files\\a", "\\\\server\\share\\b", prompt, workspace],
    });
    expect(parseAndInjectCliTemplate('"C:\\Program Files\\agent.exe" --cwd "D:\\工作区\\" --root C:\\ end', {}))
      .toEqual({ file: "C:\\Program Files\\agent.exe", args: ["--cwd", "D:\\工作区\\", "--root", "C:\\", "end"] });
    expect(parseAndInjectCliTemplate("cli a\\ b c\\&d", {})?.args).toEqual(["a b", "c&d"]);
  });

  it("keeps literal placeholder names inside Windows executable paths", () => {
    for (const binary of ["C:\\{model}\\tools\\agent.exe", "\\\\server\\{session}\\agent.exe"]) {
      const mapping = `${cliExecutableToken(binary)} run {prompt} --model {model} --session {session}`;
      const parsed = parseAndInjectCliTemplate(mapping, { model: "real", session: "one" });
      expect(parsed?.file).toBe(binary);
      expect(parsed?.args).toContain("real");
      expect(parsed?.args).toContain("one");
    }
  });

  it("keeps Windows relative paths and dollar-prefixed folders in CLI arguments", () => {
    expect(parseAndInjectCliTemplate(
      '.\\bin\\工具.exe --path=..\\data\\.crabui tools\\agent.js "C:\\$Recycle.Bin\\恢复" a\\ b',
      {}
    )).toEqual({
      file: ".\\bin\\工具.exe",
      args: ["--path=..\\data\\.crabui", "tools\\agent.js", "C:\\$Recycle.Bin\\恢复", "a b"],
    });
  });

  it("tokenizes CLI templates with spaces, quotes, escapes, and prevents shell/argument injection", async () => {
    const maliciousPrompt =
      'hello"; rm -rf /; $(whoami) `id` \'single\' --injected-flag \nline2';

    const parsed = parseAndInjectCliTemplate(
      '"/Applications/My Harness/bin/cli tool" run --prompt={prompt} "{prompt}" \'literal {model}\' --cwd {workspace} --tag a\\ b',
      {
        prompt: maliciousPrompt,
        model: "gpt-5.4",
        workspace: "/Users/test/My Workspace",
      }
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.file).toBe("/Applications/My Harness/bin/cli tool");
    expect(parsed!.args).toEqual([
      "run",
      `--prompt=${maliciousPrompt}`,
      maliciousPrompt,
      "literal gpt-5.4",
      "--cwd",
      "/Users/test/My Workspace",
      "--tag",
      "a b",
    ]);

    expect(() =>
      parseAndInjectCliTemplate('my-cli "unclosed quote {prompt}', {
        prompt: "hi",
      })
    ).toThrow(InvalidCliTemplateError);

    expect(() =>
      parseAndInjectCliTemplate("{prompt} --version", {
        prompt: "/bin/sh",
      })
    ).toThrow(InvalidCliTemplateError);

    expect(() =>
      parseAndInjectCliTemplate("{newName} --help", {
        newName: "evil",
      })
    ).toThrow(InvalidCliTemplateError);

    const ortBuiltin = createObjectRuntime({
      dataRoot: path.join(TMP_BASE, crypto.randomUUID(), "data"),
      assetsRoot: ASSETS_ROOT,
    });
    activeObjectRuntimes.push(ortBuiltin);
    const builtinCfg = await ortBuiltin.readBuiltinHarnessesTemplate();
    expect(builtinCfg).not.toBeNull();
    expect(builtinCfg!.items).toHaveLength(8);
    for (const item of builtinCfg!.items) {
      expect(item.is_custom).toBe(false);
      expect(item.description).toBe("");
      expect(item.website).toMatch(/^https:\/\/\S+$/);
      expect(item.models).toEqual([]);
      expect(item.enabled).toBe(false);
      expect(item.binary).toBe("");
      expect(item.slash_commands).toEqual([]);
      expect(Object.values(item.cli_mappings).every(value => value === "")).toBe(true);
    }
    const byId = {
      "codex": { cli_mappings: { sendMessage: "codex exec --model {model} -C {workspace} -c 'model_reasoning_effort=\"{effort}\"' --full-auto --skip-git-repo-check {prompt}" } },
      "claude-code": { cli_mappings: { sendMessage: "claude -p --permission-mode acceptEdits --model {model} --effort {effort} {prompt}" } },
      "pi": { cli_mappings: { sendMessage: "pi --model {model} --thinking {effort} -p {prompt}" } },
      "deepseek-harness": { cli_mappings: { sendMessage: "dsh --profile headless --permission-mode workspace-write --approval-policy never {prompt}" } },
      "hermes": { cli_mappings: { sendMessage: "hermes chat -Q --yolo --model {model} -q {prompt}" } },
    };
    expect(
      parseAndInjectCliTemplate(byId.codex.cli_mappings.sendMessage, {
        model: "gpt-5.4",
        workspace: "/Users/test/ws",
        effort: "high",
        prompt: "Fix bug",
      })?.args
    ).toEqual([
      "exec",
      "--model",
      "gpt-5.4",
      "-C",
      "/Users/test/ws",
      "-c",
      'model_reasoning_effort="high"',
      "--full-auto",
      "--skip-git-repo-check",
      "Fix bug",
    ]);
    expect(
      parseAndInjectCliTemplate(byId["claude-code"].cli_mappings.sendMessage, {
        model: "claude-sonnet-4-6",
        effort: "max",
        prompt: "Refactor",
      })?.args
    ).toEqual([
      "-p",
      "--permission-mode",
      "acceptEdits",
      "--model",
      "claude-sonnet-4-6",
      "--effort",
      "max",
      "Refactor",
    ]);
    expect(
      parseAndInjectCliTemplate(
        byId["deepseek-harness"].cli_mappings.sendMessage,
        {
          session: "sess-dsh-1",
          model: "deepseek-reasoner",
          prompt: "Audit code",
        }
      )?.args
    ).toEqual([
      "--profile",
      "headless",
      "--permission-mode",
      "workspace-write",
      "--approval-policy",
      "never",
      "Audit code",
    ]);
    expect(
      parseAndInjectCliTemplate(byId.hermes.cli_mappings.sendMessage, {
        model: "anthropic/claude-sonnet-4",
        prompt: "Check tests",
      })?.args
    ).toEqual([
      "chat",
      "-Q",
      "--yolo",
      "--model",
      "anthropic/claude-sonnet-4",
      "-q",
      "Check tests",
    ]);

    expect(
      parseAndInjectCliTemplate(byId.codex.cli_mappings.sendMessage, {
        model: "gpt-5.4",
        workspace: "/Users/test/ws",
        effort: "",
        prompt: "No effort flag",
      })?.args
    ).toEqual([
      "exec",
      "--model",
      "gpt-5.4",
      "-C",
      "/Users/test/ws",
      "--full-auto",
      "--skip-git-repo-check",
      "No effort flag",
    ]);

    expect(
      parseAndInjectCliTemplate(byId.codex.cli_mappings.sendMessage, {
        model: "",
        workspace: "/Users/test/ws",
        effort: "",
        prompt: "CLI default model without flags",
      })?.args
    ).toEqual([
      "exec",
      "-C",
      "/Users/test/ws",
      "--full-auto",
      "--skip-git-repo-check",
      "CLI default model without flags",
    ]);

    expect(
      parseAndInjectCliTemplate(byId["claude-code"].cli_mappings.sendMessage, {
        model: "claude-haiku-4-5",
        effort: "",
        prompt: "Quick answer",
      })?.args
    ).toEqual([
      "-p",
      "--permission-mode",
      "acceptEdits",
      "--model",
      "claude-haiku-4-5",
      "Quick answer",
    ]);

    expect(
      parseAndInjectCliTemplate(byId.pi.cli_mappings.sendMessage, {
        model: "openrouter/deepseek/deepseek-v4.1-flash-1017",
        effort: "",
        prompt: "Fast task",
      })?.args
    ).toEqual([
      "--model",
      "openrouter/deepseek/deepseek-v4.1-flash-1017",
      "-p",
      "Fast task",
    ]);

    expect(
      parseAndInjectCliTemplate(
        "agy --full-auto --effort={effort} -p {prompt}",
        {
          effort: "",
          prompt: "Inline equals flag",
        }
      )?.args
    ).toEqual(["--full-auto", "-p", "Inline equals flag"]);

    expect(
      parseAndInjectCliTemplate("pi --model {model}:{effort} -p {prompt}", {
        model: "deepseek/deepseek-chat",
        effort: "",
        prompt: "Colon suffix stripped",
      })?.args
    ).toEqual([
      "--model",
      "deepseek/deepseek-chat",
      "-p",
      "Colon suffix stripped",
    ]);
  });

  it("parses JSON/plain-text model lists and strips cross-chunk ANSI escape sequences", () => {
    const jsonModels = parseModelListOutput(
      JSON.stringify({
        models: [
          {
            id: "m-pro",
            label: "Model Pro",
            vendor: "TestVendor",
            efforts: ["high", "low", "16384"],
          },
          { id: "m-fast", name: "Model Fast", thinking: false },
        ],
      }),
      "FallbackVendor"
    );
    expect(jsonModels).toEqual([
      {
        id: "m-pro",
        label: "Model Pro",
        vendor: "TestVendor",
        efforts: ["low", "high", "16384"],
      },
      {
        id: "m-fast",
        label: "Model Fast",
        vendor: "FallbackVendor",
        efforts: [],
      },
    ]);

    const esc = String.fromCharCode(0x1b);
    const ansiTextModels = parseModelListOutput(
      `${esc}[32mansi-v1${esc}[0m\n${esc}[36mansi-v2${esc}[0m\n`,
      "AnsiLab"
    );
    expect(ansiTextModels).toEqual([
      { id: "ansi-v1", label: "ansi-v1", vendor: "AnsiLab" },
      { id: "ansi-v2", label: "ansi-v2", vendor: "AnsiLab" },
    ]);

    const piTableModels = parseModelListOutput(
      [
        "provider   model                context  max-out  thinking  images",
        "anthropic  claude-sonnet-4-6    200K     64K      yes       yes",
        "openai     gpt-5.4              272K     128K     yes       yes",
        "deepseek   deepseek-chat        128K     8K       no        no",
      ].join("\n"),
      "Mario Zechner"
    );
    expect(piTableModels).toEqual([
      {
        id: "anthropic/claude-sonnet-4-6",
        label: "claude-sonnet-4-6",
        vendor: "anthropic",
      },
      {
        id: "openai/gpt-5.4",
        label: "gpt-5.4",
        vendor: "openai",
      },
      {
        id: "deepseek/deepseek-chat",
        label: "deepseek-chat",
        vendor: "deepseek",
        efforts: [],
      },
    ]);

    const chunks: string[] = [];
    const decoder = createHarnessStreamDecoder((delta) => chunks.push(delta));
    decoder.push(`${esc}[38;5;`);
    decoder.push(`208mHello ${esc}[0m**CrabUI**\n`);
    decoder.push(`{"type":"delta","delta":"JSONL line"}\n`);
    decoder.flush();
    expect(chunks.join("")).toBe("Hello **CrabUI**\nJSONL line");
  });

  it("separates public results from hidden reasoning, tool data and incomplete turns", () => {
    for (const [input, result] of [
      [[{ event: "init", conversation_id: "sess" }, { event: "result", result: { conversation_id: "sess", status: "SUCCESS", response: "ok" } }], "ok"],
      [[{ type: "system", subtype: "init", session_id: "" }, { type: "tool_result", is_error: true, output: "secret" },
        { type: "result", session_id: "sess", exit_code: 0, text: "ok" }], "ok"],
      [[{ payloads: [{ text: "secret" }], meta: { agentMeta: { sessionId: "sess" }, stopReason: "stop", replayInvalid: true, finalAssistantVisibleText: "ok" } }], "ok"],
      [[{ type: "thread.started", thread_id: "sess" }, { type: "item.completed", item: { type: "agent_message", phase: "commentary", text: "working" } },
        { type: "turn.completed" }], undefined],
    ] as const) {
      const output: unknown[] = [];
      const decoder = createHarnessStreamDecoder(text => output.push(text), true, (...args) => output.push(args));
      const stream = input.map(row => JSON.stringify(row, null, "payloads" in row ? 2 : undefined)).join("\n");
      for (const c of stream) decoder.push(c);
      decoder.flush();
      expect(decoder.sessionId).toEqual("sess");
      expect(decoder.finalText).toEqual(result);
      expect(decoder.failed).toEqual(!result);
      expect(JSON.stringify(output)).not.toContain("secret");
    }
  });

  it("never promotes status frames to an assistant reply", () => {
    const chunks: string[] = [];
    const decoder = createHarnessStreamDecoder(chunk => chunks.push(chunk));
    decoder.push('{"type":"status","text":"Starting"}\n{"type":"ping","content":"alive"}\n');
    decoder.push('{"type":"turn.completed","delta":"finished"}');
    decoder.flush();
    expect(chunks).toEqual([]);
  });

  it("does not infer effort levels or merge distinct model IDs", () => {
    expect(parseModelListOutput('[{"id":"x:high","thinking":true},{"id":"x:low","efforts":[]}]', "CLI"))
      .toEqual([{id:"x:high",label:"x:high",vendor:"CLI"}, {id:"x:low",label:"x:low",vendor:"CLI",efforts:[]}]);
  });

  it("rejects structured failures without exposing diagnostic text", () => {
    const chunks: string[] = [];
    const decoder = createHarnessStreamDecoder(delta => chunks.push(delta));
    decoder.push('{"type":"error","message":"Login');
    decoder.push(' required"}');
    decoder.flush();
    expect(chunks).toEqual([]);
    expect(decoder.failed).toBe(true);
  });

  it("enforces per-turn CRABUI_TOKEN invalidation, CRABUI.md generation, SendFiles/SendNotification PathOutOfBounds, and abort persistence", async () => {
    const sandboxDir = path.join(TMP_BASE, crypto.randomUUID());
    const dataRoot = path.join(sandboxDir, "data");
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      explicitPort: true,
    });
    activeRuntimes.push(runtime);

    const probeReader = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
    });
    await probeReader.init();
    activeObjectRuntimes.push(probeReader);

    const workerScriptRel = "workspaces/desktop/test-harness-worker.mjs";
    const workerScriptCode = [
      'import fs from "node:fs/promises";',
      'import path from "node:path";',
      "const prompt = process.argv[2] ?? '';",
      "const ws = process.cwd();",
      "const wsName = process.env.CRABUI_WORKSPACE ?? '';",
      "const apiUrl = process.env.CRABUI_API_URL ?? '';",
      "const token = process.env.CRABUI_TOKEN ?? '';",
      "const crabMd = await fs.readFile(path.join(ws, 'CRABUI.md'), 'utf8');",
      "await fs.writeFile(path.join(ws, 'captured-token.txt'), token, 'utf8');",
      "if (prompt.includes('@hold')) {",
      "  console.log(JSON.stringify({ type: 'delta', delta: 'Streaming before abort...' }));",
      "  await new Promise((r) => setTimeout(r, 15000));",
      "  process.exit(0);",
      "}",
      "const validOut = path.join(ws, 'delivered.md');",
      "await fs.writeFile(validOut, '# Delivered Output', 'utf8');",
      "const invoke = async (toolName, args) => {",
      "  const r = await fetch(`${apiUrl}/harness/invoke`, {",
      "    method: 'POST',",
      "    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },",
      "    body: JSON.stringify({ tool_name: toolName, args }),",
      "  });",
      "  return { status: r.status, body: await r.json() };",
      "};",
      "const okDeliver = await invoke('SendFiles', { paths: [validOut] });",
      "const oobConfigPath = path.resolve(ws, '..', '..', 'configs', 'preference.yaml');",
      "const badDeliver = await invoke('SendFiles', { paths: [oobConfigPath] });",
      "const badNotify = await invoke('SendNotification', { title: 'OOB', detail: 'bad', target: { path: oobConfigPath } });",
      "const okNotify = await invoke('SendNotification', { title: 'Turn Done', detail: 'ok', target: { path: validOut } });",
      "await fs.writeFile(path.join(ws, 'probe-results.json'), JSON.stringify({ wsName, hasCrabMd: crabMd.includes('/harness/invoke'), okDeliver, badDeliver, badNotify, okNotify }), 'utf8');",
      "console.log(JSON.stringify({ type: 'delta', delta: 'Turn completed cleanly.' }));",
    ].join("\n");

    await probeReader.writeFileBytes(workerScriptRel, workerScriptCode);
    const workerHostPath = (await probeReader.statPath(workerScriptRel))
      .hostPath;

    const indexRes = await new Promise<string>((resolve, reject) => {
      http
        .get(
          {
            hostname: "127.0.0.1",
            port: runtime.port,
            path: "/",
            headers: { Host: `127.0.0.1:${runtime.port}` },
          },
          (res) => {
            const bufs: Buffer[] = [];
            res.on("data", (b: Buffer) => bufs.push(b));
            res.on("end", () => resolve(Buffer.concat(bufs).toString("utf8")));
          }
        )
        .on("error", reject);
    });
    const bootToken = /window\.__CRABUI_BOOT_TOKEN__="([^"]+)"/.exec(
      indexRes
    )![1];

    const WebSocketMod = await import("ws");
    const ws = new WebSocketMod.default(
      `ws://127.0.0.1:${runtime.port}/ws/bridge?token=${encodeURIComponent(bootToken)}`,
      {
        headers: {
          Host: `127.0.0.1:${runtime.port}`,
          Origin: `http://127.0.0.1:${runtime.port}`,
        },
      }
    );
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

    let rpcSeq = 1;
    const pendingRpc = new Map<
      string,
      {
        resolve: (val: unknown) => void;
        reject: (err: Error) => void;
      }
    >();
    const turnCompletedSessions: Array<{
      session_id: string;
      aborted: boolean;
    }> = [];

    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (typeof frame.ok === "boolean" && typeof frame.id === "string") {
        const waiter = pendingRpc.get(frame.id);
        if (waiter) {
          pendingRpc.delete(frame.id);
          if (frame.ok) waiter.resolve(frame.result);
          else
            waiter.reject(
              new Error(
                (frame.error as { message?: string })?.message ?? "RPC error"
              )
            );
        }
      } else if (frame.method === "session.turnCompleted") {
        const params = frame.params as {
          session_id: string;
          aborted: boolean;
        };
        turnCompletedSessions.push(params);
      }
    });

    const callRpc = <T>(method: string, params?: unknown): Promise<T> => {
      const id = `test_rpc_${rpcSeq++}`;
      return new Promise<T>((resolve, reject) => {
        pendingRpc.set(id, {
          resolve: (v) => resolve(v as T),
          reject,
        });
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            dir: "l2ToL1",
            method,
            params,
          })
        );
      });
    };

    const bootSnap = await callRpc<{
      harnesses: {
        default_harness_id: string;
        items: Array<Record<string, unknown>>;
      };
    }>("system.getBootstrapSnapshot");

    const customHarness = {
      id: "unit-probe-harness",
      name: "Unit Probe Harness",
      vendor: "Vitest",
      binary: process.execPath,
      description: "Test probe harness",
      enabled: true,
      is_custom: true,
      models: [{ id: "probe-1", label: "Probe 1", vendor: "Vitest" }],
      cli_mappings: {
        listModels: "",
        selectModel: "",
        setReasoningEffort: "",
        listSessions: "",
        createSession: `"${process.execPath}" -e "console.log(crypto.randomUUID())"`,
        resumeSession: "",
        renameSession: "",
        deleteSession: "",
        sendMessage: `"${process.execPath}" "${workerHostPath}" {prompt} {session}`,
        stopExecution: "",
      },
      slash_commands: [],
    };

    await callRpc("harness.saveConfig", {
      default_harness_id: "unit-probe-harness",
      items: [...bootSnap.harnesses.items, customHarness],
    });

    const sendRes = await callRpc<{
      session: { id: string };
      turn_id: string;
    }>("session.sendMessage", {
      workspace_id: "ws-desktop",
      harness_id: "unit-probe-harness",
      content: "Run turn 1 probe",
      model_id: "probe-1",
      reasoning_effort: "high",
    });

    await expect
      .poll(
        () =>
          turnCompletedSessions.some(
            (e) => e.session_id === sendRes.session.id
          ),
        { timeout: 6000 }
      )
      .toBe(true);

    const probeJsonRaw = (
      await probeReader.readFileBytes("workspaces/desktop/probe-results.json")
    ).toString("utf8");
    const probeResults = JSON.parse(probeJsonRaw) as {
      wsName: string;
      hasCrabMd: boolean;
      okDeliver: {
        status: number;
        body: {
          ok: boolean;
          result: { artifacts: Array<{ path: string }> };
        };
      };
      badDeliver: {
        status: number;
        body: { ok: boolean; error: { code: string } };
      };
      badNotify: {
        status: number;
        body: { ok: boolean; error: { code: string } };
      };
      okNotify: {
        status: number;
        body: {
          ok: boolean;
          result: { notification: { target?: { path?: string } } };
        };
      };
    };

    expect(probeResults.wsName).toBe("desktop");
    expect(probeResults.hasCrabMd).toBe(true);
    expect(probeResults.okDeliver.status).toBe(200);
    expect(probeResults.okDeliver.body.result.artifacts[0]?.path).toBe(
      "workspaces/desktop/delivered.md"
    );
    expect(probeResults.badDeliver.status).toBe(403);
    expect(probeResults.badDeliver.body.error.code).toBe("PathOutOfBounds");
    expect(probeResults.badNotify.status).toBe(403);
    expect(probeResults.badNotify.body.error.code).toBe("PathOutOfBounds");
    expect(probeResults.okNotify.status).toBe(200);
    expect(probeResults.okNotify.body.result.notification.target?.path).toBe(
      "workspaces/desktop/delivered.md"
    );

    const turn1Token = (
      await probeReader.readFileBytes("workspaces/desktop/captured-token.txt")
    )
      .toString("utf8")
      .trim();
    expect(turn1Token.length).toBeGreaterThanOrEqual(32);

    const replayAfterTurn1 = await postHarnessInvoke({
      port: runtime.port,
      token: turn1Token,
      body: {
        tool_name: "SendNotification",
        args: { title: "Replay", detail: "must fail" },
      },
    });
    expect(replayAfterTurn1.statusCode).toBe(401);

    turnCompletedSessions.length = 0;
    await callRpc("session.sendMessage", {
      session_id: sendRes.session.id,
      workspace_id: "ws-desktop",
      harness_id: "unit-probe-harness",
      content: "@hold long running turn 2",
      model_id: "probe-1",
      reasoning_effort: "high",
    });

    await expect
      .poll(
        async () => {
          const curTok = (
            await probeReader.readFileBytes(
              "workspaces/desktop/captured-token.txt"
            )
          )
            .toString("utf8")
            .trim();
          return curTok !== turn1Token && curTok.length > 0;
        },
        { timeout: 4000 }
      )
      .toBe(true);

    const replayTurn1DuringTurn2 = await postHarnessInvoke({
      port: runtime.port,
      token: turn1Token,
      body: {
        tool_name: "SendNotification",
        args: { title: "Cross-turn Replay", detail: "must fail" },
      },
    });
    expect(replayTurn1DuringTurn2.statusCode).toBe(401);

    const turn2Token = (
      await probeReader.readFileBytes("workspaces/desktop/captured-token.txt")
    )
      .toString("utf8")
      .trim();

    await callRpc("session.abort", { session_id: sendRes.session.id });

    await expect
      .poll(
        () =>
          turnCompletedSessions.some(
            (e) => e.session_id === sendRes.session.id && e.aborted === true
          ),
        { timeout: 5000 }
      )
      .toBe(true);

    const replayAfterAbort = await postHarnessInvoke({
      port: runtime.port,
      token: turn2Token,
      body: {
        tool_name: "SendNotification",
        args: { title: "Post-abort Replay", detail: "must fail" },
      },
    });
    expect(replayAfterAbort.statusCode).toBe(401);

    const sessionsAfterAbort = await callRpc<{
      sessions: Array<{
        id: string;
        messages: Array<{ role: string; aborted?: boolean }>;
      }>;
    }>("session.list");
    const targetSess = sessionsAfterAbort.sessions.find(
      (s) => s.id === sendRes.session.id
    );
    expect(targetSess).toBeDefined();
    const lastAgentMsg =
      targetSess!.messages[targetSess!.messages.length - 1];
    expect(lastAgentMsg?.role).toBe("agent");
    expect(lastAgentMsg?.aborted).toBe(true);

    ws.close();
  });

  it("preserves unbound legacy history without spawning a new native conversation", async () => {
    const ort = createObjectRuntime({
      dataRoot: path.join(TMP_BASE, crypto.randomUUID(), "data"),
      assetsRoot: ASSETS_ROOT,
    });
    await ort.init();
    activeObjectRuntimes.push(ort);
    const meta = {
      id: "legacy", title: "Old", workspace_id: "ws-desktop", harness_id: "pi",
      external_session_id: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    await ort.saveSessionMeta(meta);
    await ort.appendSessionMessage(meta.id, { id: "msg1", role: "user", content: "old", timestamp: meta.created_at });
    const rt = createHarnessRuntime({ objectRuntime: ort });
    await rt.init();
    try {
      const legacy = { id: "pi", name: "Pi", binary: "pi", enabled: true, cli_mappings: { sendMessage: "pi -p {prompt}" } };
      const cfg = await rt.saveConfig({ items: [legacy] });
      expect(cfg.items[0].enabled).toBe(false);
      expect(cfg.items[0].cli_mappings.sendMessage).toBe(legacy.cli_mappings.sendMessage);
      await rt.saveConfig({ items: [{ ...legacy, cli_mappings: {
        sendFirstMessage: "pi --mode json {prompt}",
        sendMessage: "pi --mode json --session {session} {prompt}",
      }}] });
      const params = { session_id: meta.id, harness_id: "pi", workspace_id: "ws-desktop", content: "new" };
      await expect(rt.sendMessage(params)).rejects.toThrow("read-only");
      expect(rt.listSessions()[0].messages.map(msg => msg.content)).toEqual(["old"]);
    } finally {
      await rt.close();
    }
  });

  it("auto-truncates and repairs corrupted trailing line in messages.jsonl on startup", async () => {
    const sandboxDir = path.join(TMP_BASE, crypto.randomUUID());
    const dataRoot = path.join(sandboxDir, "data");

    const ort1 = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await ort1.init();

    const sid = "sess-corrupt-recovery";
    await ort1.saveSessionMeta({
      id: sid,
      title: "Recovery Test",
      workspace_id: "ws-desktop",
      harness_id: "codex",
      external_session_id: sid,
      created_at: "2026-06-01T00:00:00.000Z",
      updated_at: "2026-06-01T00:01:00.000Z",
    });

    const validLine1 = JSON.stringify({
      id: "m1",
      role: "user",
      timestamp: "2026-06-01T00:00:01.000Z",
      content: "First valid message",
    });
    const validLine2 = JSON.stringify({
      id: "m2",
      role: "agent",
      timestamp: "2026-06-01T00:00:02.000Z",
      content: "Second valid reply",
    });
    const truncatedTail =
      '{"id":"m3","role":"agent","timestamp":"2026-06-01T00:00:03.000Z","content":"half-cut';

    await ort1.writeFileBytes(
      `sessions/${sid}/messages.jsonl`,
      `${validLine1}\n${validLine2}\n${truncatedTail}`
    );
    await ort1.close();

    const ort2 = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await ort2.init();
    activeObjectRuntimes.push(ort2);
    const hrt2 = createHarnessRuntime({ objectRuntime: ort2 });
    await hrt2.init();

    try {
      const sessions = hrt2.listSessions();
      const recovered = sessions.find((s) => s.id === sid);
      expect(recovered).toBeDefined();
      expect(recovered!.messages.map((m) => m.id)).toEqual(["m1", "m2"]);

      const repairedRaw = (
        await ort2.readFileBytes(`sessions/${sid}/messages.jsonl`)
      ).toString("utf8");
      expect(repairedRaw.endsWith("\n")).toBe(true);
      expect(repairedRaw).not.toContain("half-cut");
      expect(repairedRaw.trim().split("\n")).toHaveLength(2);
    } finally {
      await hrt2.close();
    }
  });

  it("serializes <attached_paths> + <vibe_annotations>, non-file window fallback, annotation-only questions, and onboarding guide restoration", async () => {
    const combinedZh = formatPromptWithContext({
      content: "",
      locale: "zh-CN",
      resolvedAttachments: [
        {
          kind: "file",
          hostPath: "/Users/me/projects/crabui/docs/whitepaper.md",
        },
        {
          kind: "folder",
          hostPath: "/Users/me/projects/crabui/src/runtime",
        },
      ],
      resolvedVibes: [
        {
          kind: "text",
          hostPath: "/Users/me/projects/crabui/docs/whitepaper.md",
          sourceLabel: "whitepaper.md",
          targetSummary: "L12-L15 「宿主合成器与沙箱预览运行时解耦」",
          comment: "补充浏览器模式与 Electron 模式共用单条 WebSocket 通道的说明。",
        },
        {
          kind: "dashboard-card",
          sourceLabel: "监控面板 · 实时吞吐",
          targetSummary: "Card #3 Latency P99",
          comment: "将阈值告警颜色改为珊瑚主色。",
        },
      ],
    });

    expect(combinedZh.displayContent).toBe("");
    expect(combinedZh.finalPrompt).toBe(
      [
        "[CrabUI Context: Read ./CRABUI.md to deliver created/updated files back to the UI via SendFiles.]",
        [
          '<attached_paths count="2">',
          '1. [file] path="/Users/me/projects/crabui/docs/whitepaper.md"',
          '2. [folder] path="/Users/me/projects/crabui/src/runtime"',
          "</attached_paths>",
        ].join("\n"),
        [
          '<vibe_annotations count="2">',
          '1. [text] path="/Users/me/projects/crabui/docs/whitepaper.md" target="L12-L15 「宿主合成器与沙箱预览运行时解耦」"',
          "   note: 补充浏览器模式与 Electron 模式共用单条 WebSocket 通道的说明。",
          '2. [dashboard-card] window="监控面板 · 实时吞吐" target="Card #3 Latency P99"',
          "   note: 将阈值告警颜色改为珊瑚主色。",
          "</vibe_annotations>",
        ].join("\n"),
      ].join("\n\n")
    );

    const withMeta = formatPromptWithContext({
      content: "核对文档表格数据",
      locale: "zh-CN",
      resolvedAttachments: [],
      resolvedVibes: [
        {
          kind: "doc-block",
          hostPath: "/Users/me/projects/crabui/docs/spec.docx",
          sourceLabel: "spec.docx",
          targetSummary: "表格 #2 「模块 职责 状态」",
          comment: "补充离线分页性能指标。",
          metadata: {
            block_index: 2,
            block_type: "table",
          },
        },
      ],
    });
    expect(withMeta.finalPrompt).toContain(
      '   meta: {"block_index":2,"block_type":"table"}\n   note: 补充离线分页性能指标。'
    );

    const pureVibeZh = formatPromptWithContext({
      content: "   ",
      locale: "zh-CN",
      resolvedAttachments: [],
      resolvedVibes: [
        {
          kind: "text",
          hostPath: "/tmp/ws/guide.md",
          sourceLabel: "guide.md",
          targetSummary: "L3 「快速上手」",
          comment: "精简首段措辞。",
        },
      ],
    });
    expect(pureVibeZh.displayContent).toBe("");
    expect(pureVibeZh.finalPrompt).not.toContain("<attached_paths");
    expect(pureVibeZh.finalPrompt).toContain('<vibe_annotations count="1">');
    expect(pureVibeZh.finalPrompt.endsWith("</vibe_annotations>")).toBe(
      true
    );

    const pureVibeEn = formatPromptWithContext({
      content: "",
      locale: "en-US",
      resolvedAttachments: [],
      resolvedVibes: [
        {
          kind: "widget",
          sourceLabel: "Analytics · Overview",
          targetSummary: "Header KPI",
          comment: "Align numbers right.",
        },
      ],
    });
    expect(pureVibeEn.displayContent).toBe("");
    expect(pureVibeEn.finalPrompt).toContain(
      '1. [widget] window="Analytics · Overview" target="Header KPI"'
    );

    const sandboxDir = path.join(TMP_BASE, crypto.randomUUID());
    const dataRoot = path.join(sandboxDir, "data");
    const ort = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await ort.init();
    activeObjectRuntimes.push(ort);

    const guideRel = "workspaces/desktop/CrabUI 快速上手指南.md";
    const initialStat = await ort.statPath(guideRel);
    expect(initialStat.isDirectory).toBe(false);

    await ort.updatePreference({ onboarding_completed: true });
    await ort.deleteEntries([guideRel]);
    await expect(ort.statPath(guideRel)).rejects.toThrow();

    await ort.updatePreference({ onboarding_completed: false });
    const restoredStat = await ort.statPath(guideRel);
    expect(restoredStat.isDirectory).toBe(false);
    expect(restoredStat.sizeBytes).toBeGreaterThan(50);
  });

  it("queues while running, survives restart, interrupts and drains on the original native ID", async () => {
    const ort = createObjectRuntime({ dataRoot: path.join(TMP_BASE, crypto.randomUUID()), assetsRoot: ASSETS_ROOT });
    activeObjectRuntimes.push(ort);
    await ort.init();
    let rt = createHarnessRuntime({ objectRuntime: ort });
    await rt.init();
    const cmd = "workspaces/desktop/queue.cjs";
    await ort.writeFileBytes(cmd, 'const [id,msg] = process.argv.slice(2); setTimeout(()=>console.log(id+msg),msg==="wait"?8000:10)');
    const host = (await ort.statPath(cmd)).hostPath;
    try {
      await rt.saveConfig({ default_harness_id: "queue", items: [{
        id: "queue", name: "Queue", vendor: "Test", binary: process.execPath, enabled: true, is_custom: true, description: "queue", models: [], slash_commands: [],
        cli_mappings: { ...emptyCliMappings(), createSession: `"${process.execPath}" -e "console.log('bound')"`,
          sendMessage: `"${process.execPath}" "${host}" {session} {prompt}` },
      }] });
      const args = { workspace_id: "ws-desktop", harness_id: "queue", content: "wait" };
      const request = { ...args, request_id: "first-accept" };
      const first = rt.submitMessage(request);
      await expect(rt.submitMessage({ ...request, session_id: "wrong-session" })).rejects.toThrow("Request already consumed");
      const [turn, duplicate] = await Promise.all([first, rt.submitMessage(request)]);
      expect(turn.session.id).toBe(duplicate.session.id);
      expect(rt.listSessions()).toHaveLength(1);
      const sid = turn.session.id;
      const enqueue = (content: string) => rt.submitMessage({ ...args, content, session_id: sid });
      await Promise.all([enqueue("a"), enqueue("b"), enqueue("c")]);
      await rt.abortSession(sid, "stale-turn");
      await rt.queueAction(sid, "sendNow", rt.listSessions()[0].queue![0].id, "stale-turn");
      expect(rt.listSessions()[0].running).toBe(true);
      const session = () => rt.listSessions()[0]!;
      expect(session().queue?.map(m => m.content)).toEqual(["a", "b", "c"]);
      await rt.queueAction(sid, "remove", session().queue![1]!.id);
      await rt.abortSession(sid);
      expect((await turn.completion)?.aborted).toBe(true);
      await rt.close();
      rt = createHarnessRuntime({ objectRuntime: ort });
      await rt.init();
      expect(session().queue_paused).toBe(true);
      await expect(rt.submitMessage({ ...request, workspace_id: "other" })).rejects.toThrow("Request already consumed");
      await expect(rt.submitMessage({ ...request, harness_id: "other" })).rejects.toThrow("Request already consumed");
      await expect(rt.submitMessage({ ...request, content: "changed" })).rejects.toThrow("Request already consumed");
      expect((await rt.submitMessage(request)).session.id).toBe(sid);
      expect(rt.listSessions()).toHaveLength(1);
      const queueFile = `sessions/${sid}/queue.json`;
      const queued = session().queue!;
      await rt.close();
      await ort.writeFileBytes(queueFile, JSON.stringify([{ id: request.request_id, content: "wait" }, ...queued, queued[0]]));
      rt = createHarnessRuntime({ objectRuntime: ort });
      await rt.init();
      expect(session().queue?.map(m => m.content)).toEqual(["a", "c"]);
      await Promise.all([rt.queueAction(sid, "resume", ""), rt.queueAction(sid, "resume", "")]);
      await vi.waitFor(() => {
        expect(session().messages.at(-1)?.content.trim()).toBe("boundc");
        expect(rt.isBusy()).toBe(false);
      }, { timeout: 6000 });
      expect(session().messages.filter(m => m.role === "user").map(m => m.content)).toEqual(["wait", "a", "c"]);
      const waiting = await enqueue("wait");
      expect(waiting.turn_id).toBeTruthy();
      await enqueue("interrupt");
      expect(session().queue?.map(m => m.content)).toEqual(["interrupt"]);
      await rt.queueAction(sid, "sendNow", session().queue![0]!.id, waiting.turn_id);
      expect((await waiting.completion)?.aborted).toBe(true);
      await vi.waitFor(() => {
        expect(session().messages.at(-1)?.content.trim()).toBe("boundinterrupt");
        expect(rt.isBusy()).toBe(false);
      }, { timeout: 6000 });
      const msg = session().messages.at(-1)!;
      expect(msg.duration_ms).toBeGreaterThan(0);
      expect((await rt.execution(sid, msg.id)).at(-1)?.kind).toBe("completed");
    } finally {
      await rt.close();
    }
  });

  it("clamps incompatible effort to per-model efforts, supports custom effort badges, and strips CLI effort flags when efforts is empty", async () => {
    const sandboxDir = path.join(TMP_BASE, crypto.randomUUID());
    const dataRoot = path.join(sandboxDir, "data");
    const ort = createObjectRuntime({ dataRoot, assetsRoot: ASSETS_ROOT });
    await ort.init();
    activeObjectRuntimes.push(ort);

    const echoScriptRel = "workspaces/desktop/effort-argv-probe.mjs";
    await ort.writeFileBytes(
      echoScriptRel,
      'console.log(JSON.stringify(process.argv.slice(3)));\n'
    );
    const echoScriptHost = (await ort.statPath(echoScriptRel)).hostPath;

    const hrt = createHarnessRuntime({ objectRuntime: ort });
    await hrt.init();

    try {
      await hrt.saveConfig({
        default_harness_id: "effort-probe",
        items: [
          {
            id: "effort-probe",
            name: "Effort Probe",
            vendor: "Vitest",
            binary: process.execPath,
            description: "Per-model effort probe",
            enabled: true,
            is_custom: true,
            models: [
              {
                id: "probe-reasoning",
                label: "Probe Reasoning",
                vendor: "Vitest",
                efforts: ["off", "xhigh", "16384"],
              },
              {
                id: "probe-nothink",
                label: "Probe NoThink",
                vendor: "Vitest",
                efforts: [],
              },
            ],
            cli_mappings: {
              listModels: "",
              selectModel: "",
              setReasoningEffort: "",
              listSessions: "",
              createSession: `"${process.execPath}" -e "console.log(crypto.randomUUID())"`,
              resumeSession: "",
              renameSession: "",
              deleteSession: "",
              sendMessage: `"${process.execPath}" "${echoScriptHost}" {session} --model {model} --thinking {effort} -p {prompt}`,
              stopExecution: "",
            },
            slash_commands: [],
          },
        ],
      });

      const turn1 = await hrt.sendMessage({
        workspace_id: "ws-desktop",
        harness_id: "effort-probe",
        content: "Check custom 16384",
        model_id: "probe-reasoning",
        reasoning_effort: "16384",
      });
      const msg1 = await turn1.completion;
      expect(msg1.meta_badge).toBe("Probe Reasoning · 思考 16384");
      expect(JSON.parse(msg1.content.trim())).toEqual([
        "--model",
        "probe-reasoning",
        "--thinking",
        "16384",
        "-p",
        "Check custom 16384",
      ]);

      const turn2 = await hrt.sendMessage({
        session_id: turn1.session.id,
        workspace_id: "ws-desktop",
        harness_id: "effort-probe",
        content: "Clamp incompatible max",
        model_id: "probe-reasoning",
        reasoning_effort: "max",
      });
      const msg2 = await turn2.completion;
      expect(msg2.meta_badge).toBe("Probe Reasoning · 思考 16384");
      expect(JSON.parse(msg2.content.trim())).toEqual([
        "--model",
        "probe-reasoning",
        "--thinking",
        "16384",
        "-p",
        "Clamp incompatible max",
      ]);

      const turn3 = await hrt.sendMessage({
        session_id: turn1.session.id,
        workspace_id: "ws-desktop",
        harness_id: "effort-probe",
        content: "Strip flag on non-thinking model",
        model_id: "probe-nothink",
        reasoning_effort: "high",
      });
      const msg3 = await turn3.completion;
      expect(msg3.meta_badge).toBe("Probe NoThink");
      expect(JSON.parse(msg3.content.trim())).toEqual([
        "--model",
        "probe-nothink",
        "-p",
        "Strip flag on non-thinking model",
      ]);

      await hrt.saveConfig({
        default_harness_id: "effort-probe-empty",
        items: [
          {
            id: "effort-probe-empty",
            name: "Effort Probe Empty Models",
            vendor: "Vitest",
            binary: process.execPath,
            description: "No pre-filled models",
            enabled: true,
            is_custom: true,
            models: [],
            cli_mappings: {
              listModels: "",
              selectModel: "",
              setReasoningEffort: "",
              listSessions: "",
              createSession: `"${process.execPath}" -e "console.log(crypto.randomUUID())"`,
              resumeSession: "",
              renameSession: "",
              deleteSession: "",
              sendMessage: `"${process.execPath}" "${echoScriptHost}" {session} --model {model} --thinking {effort} -p {prompt}`,
              stopExecution: "",
            },
            slash_commands: [],
          },
        ],
      });

      const turn4 = await hrt.sendMessage({
        workspace_id: "ws-desktop",
        harness_id: "effort-probe-empty",
        content: "Use CLI own default model",
      });
      const msg4 = await turn4.completion;
      expect(msg4.meta_badge).toBeUndefined();
      expect(JSON.parse(msg4.content.trim())).toEqual([
        "-p",
        "Use CLI own default model",
      ]);

      const turn5 = await hrt.sendMessage({
        workspace_id: "ws-desktop",
        harness_id: "effort-probe-empty",
        content: "Inspect attached windows context",
        attached_windows: [
          {
            app_id: "model-3d",
            app_name: "3D 模型",
            active: true,
          },
          {
            app_id: "editor",
            app_name: "文本",
            path: echoScriptRel,
            active: false,
          },
        ],
      });
      const msg5 = await turn5.completion;
      expect(msg5.path_attachments).toBeUndefined();
      expect(msg5.vibe_comments).toBeUndefined();
      const turn5Argv = JSON.parse(msg5.content.trim()) as string[];
      expect(turn5Argv[0]).toBe("-p");
      expect(turn5Argv[1]).toContain('<attached_windows count="2">');
      expect(turn5Argv[1]).toContain(
        '1. [active] app="3D 模型" (model-3d)\n'
      );
      expect(turn5Argv[1]).not.toContain('1. [active] app="3D 模型" (model-3d) path=');
      expect(turn5Argv[1]).toContain(
        `2. [tab] app="文本" (editor) path=${JSON.stringify(echoScriptHost)}`
      );
      expect(turn5Argv[1]).toContain("Inspect attached windows context");
    } finally {
      await hrt.close();
    }
  });
});
