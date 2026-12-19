import { errorText } from "./diagnostics";
import { StringDecoder } from "node:string_decoder";
import { stripAnsiSequences } from "./cli-template";

import type { ExecutionEvent } from "@crabui/shell-bridge";

type Progress = (kind: ExecutionEvent["kind"], text?: string) => void;
type Frame = Record<string, unknown>;

function object(value: unknown): Frame {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Frame : {};
}

export function validSessionId(value: unknown): value is string {
  return typeof value === "string" && /^[\p{L}\p{N}_][\p{L}\p{N}._:-]{0,511}$/u.test(value);
}

export function extractExternalSessionId(raw: string): string {
  const text = stripAnsiSequences(raw).trim();
  try {
    const parsed: unknown = JSON.parse(text);
    const row = object(parsed);
    const id = row.session_id ?? row.sessionId ?? row.sessionID ?? row.id ?? parsed;
    if (validSessionId(id)) return id;
  } catch {
    // Only a bare identifier is valid outside a structured response.
  }
  return validSessionId(text) ? text : "";
}

function textBlocks(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value.map(part => {
    const block = object(part);
    return block.type === "text" && typeof block.text === "string" ? block.text : "";
  }).join("");
}

function createEventReader(emit: (text: string) => void, requireSession: boolean, report: Progress) {
  let nativeId = "";
  let mismatch = false;
  let diagnostic = "";
  let unstructured = "";
  let failed = false;
  let truncated = false;
  const hitLimit = (reason: unknown) => reason === "length" || reason === "max_tokens" || reason === "max_output_tokens";
  let protocol: "generic" | "pi" | "dsh" | "opencode" | "codex" | "claude" | "agy" | "openclaw" = "generic";
  let streamed = false;
  let terminal = false;
  let answer = "";
  let stepText = "";
  let stepId = "";
  const seenParts = new Set<string>();

  function bind(value: unknown) {
    if (!validSessionId(value) || (nativeId && value !== nativeId)) mismatch = true;
    else nativeId = value;
  }

  function consume(row: Frame, raw: string) {
    const type = row.type ?? row.event;
    const meta = object(row.meta);
    if (type === "error" || type === "turn.failed" || (type === "result" && (row.is_error ||
        row.status === "error" || (typeof row.exit_code === "number" && row.exit_code !== 0)))) {
      diagnostic = errorText(row) || errorText(row.result) || errorText(row.text) || raw;
    } else if (typeof type === "string" && (/error|fail|fatal|panic|denied/i.test(type) || row.error || row.severity === "error")) {
      diagnostic = raw;
    }
    if (row.event === "init" && row.conversation_id) {
      protocol = "agy";
      bind(row.conversation_id);
    }
    if (protocol === "agy") {
      const step = object(row.step_update);
      if (step.tool_name) report(step.duration_seconds === undefined ? "tool" : "tool_done");
      else if (step.step_type === "agent_response" && typeof step.text_delta === "string") report("writing", step.text_delta);
      if (type === "result") {
        const result = object(row.result);
        bind(result.conversation_id);
        truncated = hitLimit(result.stop_reason) || result.status === "MAX_TOKENS";
        terminal = result.status === "SUCCESS";
        if (!terminal) diagnostic = errorText(result) || errorText(result.response);
        answer = typeof result.response === "string" ? result.response : "";
      }
      return;
    }
    if (Array.isArray(row.payloads) && meta.agentMeta) {
      protocol = "openclaw";
      bind(object(meta.agentMeta).sessionId);
      // OpenClaw can flag tool transcripts as non-replayable even on a completed turn.
      diagnostic = errorText(meta.error);
      truncated = hitLimit(meta.stopReason);
      terminal = meta.stopReason === "stop" && !meta.aborted && !meta.error && !meta.yielded;
      answer = typeof meta.finalAssistantVisibleText === "string" ? meta.finalAssistantVisibleText : "";
      return;
    }
    if (type === "tool_result") {
      report("tool_done");
      return;
    }
    if (type === "error" || type === "turn.failed" || row.is_error === true ||
        (type === "result" && row.status === "error")) {
      failed = true;
      return;
    }

    if (type === "session" && "sessionId" in row) {
      protocol = "dsh";
      bind(row.sessionId);
    } else if (type === "session" && "id" in row) {
      protocol = "pi";
      bind(row.id);
    } else if (type === "thread.started") {
      protocol = "codex";
      bind(row.thread_id);
    } else if (type === "system" && row.subtype === "init") {
      protocol = "claude";
      // Hermes leaves init.session_id empty until the first result.
      if (row.session_id !== "") bind(row.session_id);
    } else if (type === "session.created") {
      bind(row.session_id ?? row.sessionId ?? row.id);
    } else if (type === "turn.started" && row.session !== undefined) {
      bind(row.session);
    }

    if (typeof row.sessionID === "string" && row.part) {
      protocol = "opencode";
      bind(row.sessionID);
    }
    const item = object(row.item);
    const delta = object(row.assistantMessageEvent);
    const stream = object(row.event);
    const block = object(stream.delta);
    const tool = (name: unknown) => report("tool",
      typeof name === "string" && /^(?:bash|shell|read|write|edit|grep|glob|ls|file_change|command_execution|mcp_tool_call|web_search|read_file|write_file|terminal|search|apply_patch)$/i.test(name) ? name : undefined);
    if (type === "thinking" || type === "reasoning" || item.type === "reasoning" ||
        delta.type === "thinking_delta" || block.type === "thinking_delta") report("thinking");
    if (type === "tool_call" || type === "tool_use" || type === "tool_execution_start") {
      tool(row.tool ?? row.name ?? row.toolName ?? object(row.part).tool);
    }
    if (type === "tool_execution_end") report("tool_done");
    if (protocol === "opencode") {
      const part = object(row.part);
      if (part.sessionID !== undefined) bind(part.sessionID);
      if (type === "step_start") {
        terminal = false;
        truncated = false;
        stepText = "";
        stepId = typeof part.messageID === "string" ? part.messageID : "";
      }
      if (type === "text" || type === "step_finish") {
        if (stepId && part.messageID !== stepId) failed = true;
        if (type === "text" && typeof part.text === "string") {
          if (typeof part.id === "string") {
            if (seenParts.has(part.id)) return;
            seenParts.add(part.id);
          }
          report("writing", part.text);
          stepText += part.text;
        } else if (type === "step_finish") {
          truncated = hitLimit(part.reason);
          terminal = part.reason === "stop";
          answer = terminal ? stepText : "";
          stepText = "";
        }
      }
    } else if (protocol === "dsh") {
      if (type === "text" && typeof row.text === "string") report("writing", row.text);
      if (type === "final") {
        bind(row.sessionId);
        truncated = hitLimit(object(row.reason).kind);
        terminal = object(row.reason).kind === "completed";
        answer = typeof row.text === "string" ? row.text : "";
      }
    } else if (protocol === "pi") {
      if (type === "message_update" && delta.type === "text_delta" && typeof delta.delta === "string") report("writing", delta.delta);
      if (type === "agent_start" || type === "turn_start") {
        terminal = false;
        truncated = false;
        answer = "";
      }
      if (type === "message_end" && object(row.message).role === "assistant") {
        const message = object(row.message);
        if (message.stopReason === "error") diagnostic = errorText(message.errorMessage);
        truncated = hitLimit(message.stopReason);
        answer = message.stopReason === "stop" ? textBlocks(message.content) : "";
      }
      if (type === "agent_end" && row.willRetry === true) answer = "";
      if (type === "agent_settled") terminal = row.aborted === false;
    } else if (protocol === "codex") {
      if (type === "item.started" && item.type !== "reasoning" && item.type !== "agent_message") tool(item.type);
      if (type === "item.completed" && item.type === "agent_message" && typeof item.text === "string") {
        report("writing", item.text);
        answer = item.phase === "commentary" ? "" : item.text;
      }
      if (type === "turn.completed") terminal = true;
    } else if (protocol === "claude") {
      if (type === "text" && typeof row.text === "string") report("writing", row.text);
      if (type === "stream_event" && block.type === "text_delta" && typeof block.text === "string") {
        streamed = true;
        report("writing", block.text);
      }
      if (type === "assistant") {
        const blocks = object(row.message).content;
        if (Array.isArray(blocks)) for (const entry of blocks.map(object)) {
          if (entry.type === "thinking") report("thinking");
          if (entry.type === "tool_use") tool(entry.name);
          if (entry.type === "text" && typeof entry.text === "string" && !streamed) report("writing", entry.text);
        }
        streamed = false;
      }
      if (type === "result" && "exit_code" in row) {
        bind(row.session_id);
        truncated = hitLimit(row.stop_reason);
        terminal = row.exit_code === 0;
        answer = typeof row.text === "string" ? row.text : "";
      } else if (type === "result") {
        bind(row.session_id);
        truncated = hitLimit(row.stop_reason) || row.subtype === "error_max_turns";
        terminal = row.subtype === "success" && row.stop_reason !== "tool_use";
        answer = typeof row.result === "string" ? row.result : "";
      }
    } else if (type === "delta" || type === "content.delta") {
      if (typeof row.delta === "string") emit(row.delta);
    } else if (type === "turn.completed" || type === "final") {
      if (row.session !== undefined) bind(row.session);
      if (row.sessionId !== undefined) bind(row.sessionId);
      if (row.session_id !== undefined) bind(row.session_id);
      truncated = hitLimit(row.reason);
      if (row.status === "error") failed = true;
      terminal = true;
      if (type === "final" && typeof row.text === "string") answer = row.text;
    }
  }

  return {
    get sessionId() { return nativeId; },
    get diagnostic() { return diagnostic || (protocol === "generic" ? unstructured : ""); },
    plainText(text: string) { unstructured = (unstructured + text).slice(-65536); },
    get invalidSession() { return mismatch || (requireSession && !nativeId); },
    get truncated() { return truncated; },
    get incomplete() { return failed || (!terminal && (requireSession || protocol !== "generic")); },
    get failed() { return truncated || failed || (requireSession && !terminal) ||
      (protocol !== "generic" && (!terminal || !answer.trim())); },
    get finalText() { return !truncated && terminal && answer ? answer : undefined; },
    get plain() { return !requireSession && protocol === "generic"; },
    consume,
  };
}

function isIncompleteAnsiTail(tail: string): boolean {
  if (tail.length === 0 || tail.charCodeAt(0) !== 0x1b) return false;
  if (tail.length === 1) return true;
  const second = tail[1];
  if (second === "[") {
    for (let i = 2; i < tail.length; i++) {
      const c = tail.charCodeAt(i);
      if (c >= 0x40 && c <= 0x7e) return false;
      if (c < 0x20 || c > 0x3f) return false;
    }
    return true;
  }
  if (second === "]") {
    for (let i = 2; i < tail.length; i++) {
      const c = tail.charCodeAt(i);
      if (c === 0x07) return false;
      if (c === 0x1b && tail[i + 1] === "\\") return false;
    }
    return true;
  }
  return false;
}

function splitIncompleteAnsiTail(raw: string): {
  ready: string;
  pendingAnsi: string;
} {
  const escChar = String.fromCharCode(0x1b);
  const lastEsc = raw.lastIndexOf(escChar);
  if (lastEsc < 0 || raw.length - lastEsc > 32) {
    return { ready: raw, pendingAnsi: "" };
  }
  const tail = raw.slice(lastEsc);
  // 跨 chunk 边界截断的 CSI/OSC 转义序列若直接清洗会残留半截控制字符，需留到下一块闭合后再剥离
  if (isIncompleteAnsiTail(tail)) {
    return {
      ready: raw.slice(0, lastEsc),
      pendingAnsi: tail,
    };
  }
  return { ready: raw, pendingAnsi: "" };
}

export interface HarnessStreamDecoder {
  push(chunk: Buffer | string): void;
  flush(): void;
  readonly sessionId: string;
  readonly invalidSession: boolean;
  readonly finalText: string | undefined;
  readonly failed: boolean;
  readonly truncated: boolean;
  readonly incomplete: boolean;
  readonly diagnostic: string;
}

export function createHarnessStreamDecoder(
  onDelta: (delta: string) => void,
  requireSession = false,
  report: Progress = () => undefined
): HarnessStreamDecoder {
  const utf8 = new StringDecoder("utf8");
  const events = createEventReader(onDelta, requireSession, report);
  let multiline = "";
  let pendingAnsi = "";
  let lineBuf = "";
  let lineMode: "undecided" | "json-candidate" | "plain" = "undecided";

  const emit = (text: string) => {
    events.plainText(text);
    if (events.plain && text.length > 0) {
      onDelta(text);
    }
  };

  const emitJsonLine = (line: string) => {
    try {
      const row = object(JSON.parse(line));
      if (typeof row.type !== "string" && typeof row.event !== "string" && !Array.isArray(row.payloads)) return false;
      events.consume(row, line);
      return true;
    } catch {
      return false;
    }
  };

  const processCleanText = (clean: string) => {
    let cursor = 0;
    while (cursor < clean.length) {
      const nlIdx = clean.indexOf("\n", cursor);
      if (nlIdx < 0) {
        const rest = clean.slice(cursor);
        cursor = clean.length;
        if (lineMode === "plain") {
          emit(rest);
          continue;
        }
        lineBuf += rest;
        if (lineMode === "undecided" && !multiline) {
          const lead = lineBuf.trimStart();
          if (lead.length > 0) {
            if (lead.startsWith("{")) {
              lineMode = "json-candidate";
            } else {
              lineMode = "plain";
              emit(lineBuf);
              lineBuf = "";
            }
          }
        }
        continue;
      }

      const segment = clean.slice(cursor, nlIdx);
      cursor = nlIdx + 1;

      if (lineMode === "plain") {
        emit(`${segment}\n`);
        lineMode = "undecided";
        lineBuf = "";
        continue;
      }

      const fullLine = lineBuf + segment;
      lineBuf = "";
      const lead = fullLine.trimStart();

      if (multiline || lead.trim() === "{") {
        multiline += fullLine + "\n";
        if (fullLine.trimEnd() === "}") {
          if (!emitJsonLine(multiline)) emit(multiline);
          multiline = "";
        }
      } else if (!lead.startsWith("{") || !emitJsonLine(fullLine.trim())) {
        emit(`${fullLine}\n`);
      }
      lineMode = "undecided";
    }
  };

  return {
    get failed() { return events.failed; },
    get diagnostic() { return events.diagnostic; },
    get truncated() { return events.truncated; },
    get incomplete() { return events.incomplete; },
    get sessionId() { return events.sessionId; },
    get invalidSession() { return events.invalidSession; },
    get finalText() { return events.finalText; },
    push(chunk: string | Buffer): void {
      const rawChunk = typeof chunk === "string" ? chunk : utf8.write(chunk);
      if (!rawChunk) return;
      const combined = pendingAnsi + rawChunk;
      const { ready, pendingAnsi: nextPending } = splitIncompleteAnsiTail(combined);
      pendingAnsi = nextPending;
      if (!ready) return;
      processCleanText(stripAnsiSequences(ready));
    },

    flush(): void {
      const remaining = utf8.end();
      if (remaining) processCleanText(remaining);
      if (pendingAnsi) {
        const cleanedTail = stripAnsiSequences(pendingAnsi);
        pendingAnsi = "";
        if (cleanedTail) {
          processCleanText(cleanedTail);
        }
      }
      if (multiline) lineBuf = multiline + lineBuf;
      if (lineBuf.length > 0) {
        const trimmed = lineBuf.trim();
        if (!trimmed.startsWith("{") || !emitJsonLine(trimmed)) emit(lineBuf);
        lineBuf = "";
      }
      lineMode = "undecided";
    },
  };
}
