import { stripAnsiSequences } from "./cli-template";

type Frame = Record<string, unknown>;

export function errorText(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || depth > 4) return "";
  const row = value as Frame;
  for (const key of ["message", "error", "detail", "description", "data", "cause", "errors"]) {
    const result = errorText(row[key], depth + 1);
    if (result.trim()) return result;
  }
  return Array.isArray(value) ? value.map(v => errorText(v, depth + 1)).filter(Boolean).join("\n") : "";
}

export function publicDiagnostic(raw: string, token?: string): string {
  let text = stripAnsiSequences(raw).split("\n").map(line => {
    if (!line.trimStart().startsWith("{")) return line;
    try {
      const data = JSON.parse(line);
      const kind = data.type ?? data.event;
      if (/^(?:tool|reasoning|thinking|step|item|assistant|user|stream_event|message|session|agent)(?:[._-]|$)/i.test(kind)) return "";
      return ["error", "turn.failed", "result"].includes(kind) ? errorText(data) || line : line;
    } catch {
      return line;
    }
  }).join("\n");
  for (const [name, secret] of Object.entries({ ...process.env, CRABUI_TOKEN: token })) {
    if (secret && secret.length >= 6 && /(?:KEY|PASSWORD|SECRET|TOKEN|CREDENTIAL|AUTH)/i.test(name)) {
      text = text.replaceAll(secret, "[redacted]");
    }
  }
  return text.replace(/(Bearer\s+|(?:api[_-]?key|token|password|secret|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]")
    .replace(/\bsk-[\w.-]+/g, "[redacted]").replaceAll("\0", "");
}
