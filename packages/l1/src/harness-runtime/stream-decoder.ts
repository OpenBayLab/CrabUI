import { stripAnsiSequences } from "./cli-template";

const CONTROL_EVENT_TYPES = new Set([
  "turn.started",
  "turn.completed",
  "session.created",
  "status",
  "meta",
  "ping",
  "done",
]);

function decodeJsonLine(trimmedLine: string): {
  handledAsJson: boolean;
  failed?: boolean;
  delta: string;
} {
  if (!trimmedLine.startsWith("{") || !trimmedLine.endsWith("}")) {
    return { handledAsJson: false, delta: "" };
  }
  try {
    const parsed: unknown = JSON.parse(trimmedLine);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { handledAsJson: false, delta: "" };
    }
    const obj = parsed as Record<string, unknown>;
    if (
      obj.type === "error" || obj.type === "turn.failed" ||
      obj.is_error === true || (obj.type === "result" && obj.status === "error")
    ) {
      const message = [obj.message, obj.error, obj.result, obj.text, obj.content]
        .find((item): item is string => typeof item === "string" && Boolean(item.trim()));
      return { handledAsJson: true, failed: true, delta: message ?? trimmedLine };
    }
    if (typeof obj.type === "string" && CONTROL_EVENT_TYPES.has(obj.type)) {
      return { handledAsJson: true, delta: "" };
    }
    if (typeof obj.delta === "string") {
      return { handledAsJson: true, delta: obj.delta };
    }
    if (typeof obj.text === "string") {
      return { handledAsJson: true, delta: obj.text };
    }
    if (typeof obj.content === "string") {
      return { handledAsJson: true, delta: obj.content };
    }
    return { handledAsJson: false, delta: "" };
  } catch {
    return { handledAsJson: false, delta: "" };
  }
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
  push(chunk: string): void;
  flush(): void;
  readonly failed: boolean;
}

export function createHarnessStreamDecoder(
  onDelta: (delta: string) => void
): HarnessStreamDecoder {
  let failed = false;
  let pendingAnsi = "";
  let lineBuf = "";
  let lineMode: "undecided" | "json-candidate" | "plain" = "undecided";

  const emit = (text: string) => {
    if (text.length > 0) {
      onDelta(text);
    }
  };

  const emitJsonLine = (line: string) => {
    const result = decodeJsonLine(line);
    if (result.failed) failed = true;
    if (result.handledAsJson) emit(result.delta);
    return result.handledAsJson;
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
        if (lineMode === "undecided") {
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

      if (!lead.startsWith("{") || !emitJsonLine(fullLine.trim())) {
        emit(`${fullLine}\n`);
      }
      lineMode = "undecided";
    }
  };

  return {
    get failed() {
      return failed;
    },
    push(rawChunk: string): void {
      if (!rawChunk) return;
      const combined = pendingAnsi + rawChunk;
      const { ready, pendingAnsi: nextPending } = splitIncompleteAnsiTail(combined);
      pendingAnsi = nextPending;
      if (!ready) return;
      processCleanText(stripAnsiSequences(ready));
    },

    flush(): void {
      if (pendingAnsi) {
        const cleanedTail = stripAnsiSequences(pendingAnsi);
        pendingAnsi = "";
        if (cleanedTail) {
          processCleanText(cleanedTail);
        }
      }
      if (lineBuf.length > 0) {
        const trimmed = lineBuf.trim();
        if (!trimmed.startsWith("{") || !emitJsonLine(trimmed)) emit(lineBuf);
        lineBuf = "";
      }
      lineMode = "undecided";
    },
  };
}
