import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ChatSessionRecord, ExecutionEvent, QueuedMessage } from "@crabui/shell-bridge";
import { atomicWriteUtf8, sanitizeSafeSegment } from "./l0-objects";

function file(root: string, session: ChatSessionRecord, name: string) {
  return path.join(root, "sessions", sanitizeSafeSegment(session.id, "session_id"), name);
}

export async function restoreQueue(root: string, session: ChatSessionRecord) {
  const raw = await fs.readFile(file(root, session, "queue.json"), "utf8").catch(err => {
    if (err.code !== "ENOENT") throw err;
    return "[]";
  });
  let items: QueuedMessage[];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.some(item => typeof item?.id !== "string" || typeof item.content !== "string")) {
      throw new Error("Invalid message queue");
    }
    const ids = new Set(session.messages.map(m => m.request_id));
    items = parsed.filter(item => !ids.has(item.id) && ids.add(item.id));
  } catch {
    session.queue_error = true;
    return;
  }
  if (items.length) {
    session.queue = items;
    session.queue_paused = true;
  }
}

export async function saveQueue(root: string, session: ChatSessionRecord, items: QueuedMessage[]) {
  if (session.queue_error) throw new Error("Cannot overwrite an unreadable message queue");
  await atomicWriteUtf8(file(root, session, "queue.json"), JSON.stringify(items));
  session.queue = items;
  if (!items.length) session.queue_paused = false;
}

export function snapshot(params: Omit<QueuedMessage, "id"> & { request_id?: string }): QueuedMessage {
  const { content, model_id, reasoning_effort, attached_windows, path_attachments, vibe_comments } = params;
  if (!content.trim() && !vibe_comments?.length) throw new Error("Empty message");
  return structuredClone({ id: params.request_id ?? randomUUID(), content, model_id, reasoning_effort, attached_windows, path_attachments, vibe_comments });
}

export async function readExecution(root: string, session: ChatSessionRecord, messageId: string) {
  const result: ExecutionEvent[] = [];
  if (!session.messages.some(m => m.id === messageId && m.role === "agent")) return result;
  const raw = await fs.readFile(file(root, session, "execution.jsonl"), "utf8").catch(err => {
    if (err.code !== "ENOENT") throw err;
    return "";
  });
  for (const line of raw.split("\n")) {
    if (!line) continue;
    try {
      const row = JSON.parse(line);
      if (row.message_id === messageId) result.push(row.event);
    } catch {
      // A concurrent append can leave the last line incomplete.
    }
  }
  return result;
}

export function recordExecution(root: string, session: ChatSessionRecord, messageId: string,
  turnId: string, publish: (event: ExecutionEvent) => void) {
  const dest = file(root, session, "execution.jsonl");
  const started = performance.now();
  let tail = Promise.resolve();
  let previous: ExecutionEvent | undefined;
  let pending = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = () => Math.round(performance.now() - started);
  function append(kind: ExecutionEvent["kind"], text?: string) {
    if (!text && previous?.kind === kind && (kind === "thinking" || kind === "running")) return;
    const event: ExecutionEvent = { kind, elapsed_ms: elapsed(), ...(text ? { text } : {}) };
    previous = event;
    const line = JSON.stringify({ message_id: messageId, turn_id: turnId, event });
    tail = tail.then(() => fs.appendFile(dest, line + "\n", { mode: 0o600 })).catch(() => {
      console.error("Unable to persist session activity");
    });
    publish(event);
  }
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    const text = pending.replace(/(?:Bearer\s+|sk-|(?:api[_-]?key|token|password)\s*[:=]\s*)[^\s"',}]+/gi, "[redacted]");
    pending = "";
    append("writing", text);
  }
  function report(kind: ExecutionEvent["kind"], text?: string) {
    if (kind === "writing" && text) {
      pending += text;
      timer ??= setTimeout(flush, 200);
      return;
    }
    flush();
    append(kind, text);
  }
  return { report, last: () => previous, finish: () => tail };
}
