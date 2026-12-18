import type {
  HarnessModelOption,
  PreferenceLocale,
} from "@crabui/shell-bridge";

export type CliPlaceholderKey =
  | "prompt"
  | "session"
  | "workspace"
  | "model"
  | "effort"
  | "newName";

const VALID_PLACEHOLDERS = new Set<string>([
  "prompt",
  "session",
  "workspace",
  "model",
  "effort",
  "newName",
]);

const STANDARD_EFFORT_ORDER = new Map<string, number>([
  ["off", 0],
  ["minimal", 1],
  ["low", 2],
  ["medium", 3],
  ["high", 4],
  ["xhigh", 5],
  ["max", 6],
]);

export function sanitizeEffortToken(raw: string): string {
  const trimmed = raw.trim();
  return /^[A-Za-z0-9._:-]{1,48}$/.test(trimmed) ? trimmed : "";
}

export function normalizeModelEffortsList(efforts: readonly string[]): string[] {
  const seen = new Set<string>();
  const presets: string[] = [];
  const customs: string[] = [];
  for (const raw of efforts) {
    const token = sanitizeEffortToken(raw);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    if (STANDARD_EFFORT_ORDER.has(token)) {
      presets.push(token);
    } else {
      customs.push(token);
    }
  }
  presets.sort(
    (a, b) =>
      (STANDARD_EFFORT_ORDER.get(a) ?? 0) - (STANDARD_EFFORT_ORDER.get(b) ?? 0)
  );
  return [...presets, ...customs];
}

export function harnessTemplatesUseEffort(cliMappings?: {
  sendMessage?: string;
  setReasoningEffort?: string;
}): boolean {
  if (!cliMappings) return false;
  return Boolean(
    cliMappings.sendMessage?.includes("{effort}") ||
      cliMappings.setReasoningEffort?.includes("{effort}")
  );
}

export function resolveConfiguredModelEfforts(
  model: { efforts?: readonly string[] } | undefined
): string[] {
  return normalizeModelEffortsList(model?.efforts ?? []);
}

export function resolveEffectiveModelEfforts(
  model: { efforts?: readonly string[] } | undefined,
  harness?: {
    id?: string;
    binary?: string;
    cli_mappings?: { sendMessage?: string; setReasoningEffort?: string };
  }
): string[] {
  if (!harnessTemplatesUseEffort(harness?.cli_mappings)) {
    return [];
  }
  return resolveConfiguredModelEfforts(model);
}

export function pickPreferredEffort(
  efforts: readonly string[],
  currentEffort?: string
): string {
  if (efforts.length === 0) return "";
  if (currentEffort && efforts.includes(currentEffort)) {
    return currentEffort;
  }
  if (efforts.includes("high")) return "high";
  if (efforts.includes("medium")) return "medium";
  const nonOff = efforts.filter((e) => e !== "off");
  return nonOff.length > 0 ? nonOff[nonOff.length - 1] : efforts[0];
}

export class InvalidCliTemplateError extends Error {
  readonly code = "InvalidCliTemplate";

  constructor(message: string) {
    super(message);
    this.name = "InvalidCliTemplate";
  }
}

type TokenSegment =
  | { kind: "literal"; value: string }
  | { kind: "placeholder"; key: CliPlaceholderKey };

function parseSegmentsWithPlaceholders(raw: string): TokenSegment[] {
  const segments: TokenSegment[] = [];
  const regex = /\{(prompt|session|workspace|model|effort|newName)\}/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      segments.push({
        kind: "literal",
        value: raw.slice(lastIdx, match.index),
      });
    }
    const key = match[1];
    if (VALID_PLACEHOLDERS.has(key)) {
      segments.push({
        kind: "placeholder",
        key: key as CliPlaceholderKey,
      });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < raw.length) {
    segments.push({
      kind: "literal",
      value: raw.slice(lastIdx),
    });
  }

  return segments;
}

function isWindowsPathPrefix(value: string): boolean {
  return /(?:^|=)(?:[A-Za-z]:|\\\\|\.{1,2}(?:\\|$))/.test(value);
}

export function tokenizeCliTemplate(template: string): TokenSegment[][] {
  const tokens: TokenSegment[][] = [];
  let currentBuf = "";
  let currentSegments: TokenSegment[] = [];
  let tokenStarted = false;
  let quote: "'" | '"' | null = null;

  const flushLiteralBuf = () => {
    if (currentBuf.length > 0) {
      if (tokens.length === 0 && /^(?:[a-z]:[\\/]|\\\\)/i.test(currentBuf)) {
        currentSegments.push({ kind: "literal", value: currentBuf });
      } else {
        currentSegments.push(...parseSegmentsWithPlaceholders(currentBuf));
      }
      currentBuf = "";
    }
  };

  const commitToken = () => {
    flushLiteralBuf();
    if (tokenStarted || currentSegments.length > 0) {
      tokens.push(currentSegments);
    }
    currentSegments = [];
    tokenStarted = false;
  };

  for (let i = 0; i < template.length; i++) {
    const ch = template[i];

    if (
      quote !== "'" && ch === "\\" && template[i + 1] === "\\" &&
      (!currentBuf || currentBuf.endsWith("=")) &&
      template[i + 2] !== "\\" && template[i + 2] !== '"'
    ) {
      tokenStarted = true;
      currentBuf += "\\\\";
      i++;
      continue;
    }

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        currentBuf += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === "\\") {
        if (i + 1 >= template.length) {
          throw new InvalidCliTemplateError(
            "Trailing backslash inside double quotes in CLI template"
          );
        }
        const next = template[i + 1];
        if (next === '"' && isWindowsPathPrefix(currentBuf) &&
            (i + 2 === template.length || /\s/.test(template[i + 2]))) {
          currentBuf += ch;
        } else if (next === '"' || next === "\\" || ((next === "$" || next === "`") && !isWindowsPathPrefix(currentBuf))) {
          currentBuf += next;
          i++;
        } else {
          currentBuf += ch;
        }
      } else {
        currentBuf += ch;
      }
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      if (tokenStarted) {
        commitToken();
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      tokenStarted = true;
      quote = ch;
      continue;
    }

    if (ch === "\\") {
      tokenStarted = true;
      const next = template[i + 1];
      const windowsPath = isWindowsPathPrefix(currentBuf);
      if ((windowsPath && next !== "\\" && next !== "'") ||
          (next && /[\p{L}\p{N}_]/u.test(next) && currentBuf.length > 0)) {
        currentBuf += ch;
        continue;
      }
      if (!next) {
        throw new InvalidCliTemplateError("Trailing escape backslash in CLI template");
      }
      currentBuf += template[++i];
      continue;
    }

    tokenStarted = true;
    currentBuf += ch;
  }

  if (quote !== null) {
    throw new InvalidCliTemplateError(
      `Unclosed ${quote === '"' ? "double" : "single"} quote in CLI template`
    );
  }

  if (tokenStarted) {
    commitToken();
  }

  return tokens;
}

const OPTIONAL_FLAG_PLACEHOLDERS = new Set<CliPlaceholderKey>([
  "model",
  "effort",
]);

function isStandaloneFlagToken(segments: TokenSegment[]): boolean {
  return (
    segments.length === 1 &&
    segments[0].kind === "literal" &&
    /^(?:-[A-Za-z0-9]|--[A-Za-z0-9][\w-]*)$/.test(segments[0].value)
  );
}

export function parseAndInjectCliTemplate(
  template: string,
  vars: Partial<Record<CliPlaceholderKey, string>>
): { file: string; args: string[] } | null {
  const trimmed = template.trim();
  if (!trimmed) {
    return null;
  }

  const tokens = tokenizeCliTemplate(trimmed);
  if (tokens.length === 0) {
    return null;
  }

  const firstToken = tokens[0];
  if (
    firstToken.some(
      (seg) =>
        seg.kind === "placeholder" &&
        (seg.key === "prompt" || seg.key === "newName")
    )
  ) {
    throw new InvalidCliTemplateError(
      "CLI executable position must not use untrusted user text placeholders"
    );
  }

  const droppedIndices = new Set<number>();

  for (let i = 1; i < tokens.length; i++) {
    const segs = tokens[i];
    const placeholders = segs.filter(
      (s): s is { kind: "placeholder"; key: CliPlaceholderKey } =>
        s.kind === "placeholder"
    );
    if (placeholders.length === 0) continue;
    const allOptionalAndEmpty = placeholders.every(
      (p) => OPTIONAL_FLAG_PLACEHOLDERS.has(p.key) && !vars[p.key]
    );
    if (!allOptionalAndEmpty) continue;

    droppedIndices.add(i);
    const startsWithDash =
      segs[0]?.kind === "literal" && segs[0].value.startsWith("-");
    if (
      !startsWithDash &&
      i - 1 >= 1 &&
      !droppedIndices.has(i - 1) &&
      isStandaloneFlagToken(tokens[i - 1])
    ) {
      droppedIndices.add(i - 1);
    }
  }

  const argv: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (droppedIndices.has(i)) continue;
    const segments = tokens[i];
    if (segments.length === 0) {
      argv.push("");
      continue;
    }
    const rendered = segments
      .map((seg, idx) => {
        if (seg.kind === "placeholder") {
          return String(vars[seg.key] ?? "");
        }
        let val = seg.value;
        const nextSeg = segments[idx + 1];
        const prevSeg = idx > 0 ? segments[idx - 1] : undefined;
        if (
          nextSeg?.kind === "placeholder" &&
          OPTIONAL_FLAG_PLACEHOLDERS.has(nextSeg.key) &&
          !vars[nextSeg.key] &&
          val.endsWith(":")
        ) {
          val = val.slice(0, -1);
        }
        if (
          prevSeg?.kind === "placeholder" &&
          OPTIONAL_FLAG_PLACEHOLDERS.has(prevSeg.key) &&
          !vars[prevSeg.key] &&
          val.startsWith(":")
        ) {
          val = val.slice(1);
        }
        return val;
      })
      .join("");
    argv.push(rendered);
  }

  const file = argv[0];
  if (!file) {
    throw new InvalidCliTemplateError("CLI template executable cannot be empty");
  }

  return {
    file,
    args: argv.slice(1),
  };
}

export function stripAnsiSequences(raw: string): string {
  let out = "";
  let i = 0;
  const len = raw.length;

  while (i < len) {
    const code = raw.charCodeAt(i);
    if (code === 0x0d) {
      i++;
      continue;
    }
    if (code !== 0x1b) {
      out += raw[i++];
      continue;
    }

    if (i + 1 >= len) {
      i++;
      break;
    }
    const next = raw[i + 1];

    if (next === "[") {
      let j = i + 2;
      while (j < len) {
        const c = raw.charCodeAt(j);
        if (c >= 0x40 && c <= 0x7e) {
          j++;
          break;
        }
        j++;
      }
      i = j;
      continue;
    }

    if (next === "]") {
      let j = i + 2;
      while (j < len) {
        const c = raw.charCodeAt(j);
        if (c === 0x07) {
          j++;
          break;
        }
        if (c === 0x1b && raw[j + 1] === "\\") {
          j += 2;
          break;
        }
        j++;
      }
      i = j;
      continue;
    }

    i += 2;
  }

  return out;
}

function coerceModelOption(
  item: unknown,
  fallbackVendor: string
): HarnessModelOption | null {
  if (typeof item === "string") {
    const clean = item.trim();
    if (!clean) return null;
    return {
      id: clean,
      label: clean,
      vendor: fallbackVendor,
    };
  }
  if (!item || typeof item !== "object") return null;
  const rec = item as Record<string, unknown>;
  const rawId =
    typeof rec.id === "string"
      ? rec.id
      : typeof rec.model === "string"
        ? rec.model
        : typeof rec.name === "string"
          ? rec.name
          : "";
  const id = rawId.trim();
  if (!id) return null;
  const label =
    typeof rec.label === "string" && rec.label.trim()
      ? rec.label.trim()
      : typeof rec.name === "string" && rec.name.trim()
        ? rec.name.trim()
        : id;
  const vendor =
    typeof rec.vendor === "string" && rec.vendor.trim()
      ? rec.vendor.trim()
      : typeof rec.provider === "string" && rec.provider.trim()
        ? rec.provider.trim()
        : fallbackVendor;

  const rawEffortsCandidate =
    rec.efforts ??
    rec.reasoning_efforts ??
    rec.thinking_levels ??
    rec.reasoningEfforts ??
    rec.thinkingLevels;
  let efforts: string[] | undefined;
  if (Array.isArray(rawEffortsCandidate)) {
    efforts = normalizeModelEffortsList(
      rawEffortsCandidate.filter((v): v is string => typeof v === "string")
    );
  } else if (
    rec.thinking === false ||
    rec.reasoning === false ||
    rec.supports_thinking === false ||
    rec.supportsReasoning === false
  ) {
    efforts = [];
  }

  return {
    id,
    label,
    vendor,
    ...(efforts !== undefined ? { efforts } : {}),
  };
}

export function parseModelListOutput(
  rawStdout: string,
  fallbackVendor: string
): HarnessModelOption[] {
  const cleaned = stripAnsiSequences(rawStdout).trim();
  if (!cleaned) return [];

  const dedupe = (items: HarnessModelOption[]): HarnessModelOption[] => {
    const seen = new Set<string>();
    const out: HarnessModelOption[] = [];
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  };

  try {
    const parsed: unknown = JSON.parse(cleaned);
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? Array.isArray((parsed as { models?: unknown }).models)
          ? (parsed as { models: unknown[] }).models
          : Array.isArray((parsed as { items?: unknown }).items)
            ? (parsed as { items: unknown[] }).items
            : Array.isArray((parsed as { data?: unknown }).data)
              ? (parsed as { data: unknown[] }).data
              : null
        : null;
    if (arr) {
      const mapped = arr
        .map((entry) =>
          coerceModelOption(entry, fallbackVendor)
        )
        .filter((m): m is HarnessModelOption => m !== null);
      return dedupe(mapped);
    }
  } catch {
    // not a single JSON payload; try JSONL or plain text lines
  }

  const lines = cleaned
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const jsonlItems: HarnessModelOption[] = [];
  let allJsonl = lines.length > 0;
  for (const line of lines) {
    if (!line.startsWith("{") && !line.startsWith('"')) {
      allJsonl = false;
      break;
    }
    try {
      const item = coerceModelOption(
        JSON.parse(line),
        fallbackVendor
      );
      if (item) {
        jsonlItems.push(item);
      } else {
        allJsonl = false;
        break;
      }
    } catch {
      allJsonl = false;
      break;
    }
  }
  if (allJsonl && jsonlItems.length > 0) {
    return dedupe(jsonlItems);
  }

  if (
    lines.length >= 2 &&
    /^provider\s+model(\s|$)/i.test(lines[0])
  ) {
    const headerCols = lines[0].toLowerCase().split(/\s+/);
    const thinkingColIdx = headerCols.indexOf("thinking");
    const tableItems: HarnessModelOption[] = [];
    for (let idx = 1; idx < lines.length; idx++) {
      const row = lines[idx];
      if (/^[-=|+]+$/.test(row)) continue;
      const cols = row.split(/\s+/);
      if (cols.length >= 2 && cols[0] && cols[1]) {
        const provider = cols[0].trim();
        const model = cols[1].trim();
        let efforts: string[] | undefined;
        if (thinkingColIdx >= 0 && cols[thinkingColIdx]) {
          const cell = cols[thinkingColIdx].trim().toLowerCase();
          if (
            cell === "no" ||
            cell === "false" ||
            cell === "none" ||
            cell === "0" ||
            cell === "-"
          ) {
            efforts = [];
          }
        }
        tableItems.push({
          id: `${provider}/${model}`,
          label: model,
          vendor: provider,
          ...(efforts !== undefined ? { efforts } : {}),
        });
      }
    }
    if (tableItems.length > 0) {
      return dedupe(tableItems);
    }
  }

  const plainItems: HarnessModelOption[] = [];
  for (const line of lines) {
    if (/^[-=|+]+$/.test(line)) continue;
    if (line.endsWith(":")) continue;
    if (/^(model|id|name)\s+(provider|vendor|description|context|size|status)(\s|$)/i.test(line)) {
      continue;
    }
    const unbulleted = line.replace(/^[*-]\s+/, "");
    const token = unbulleted.split(/\s+/)[0]?.trim() ?? "";
    if (!token) continue;
    plainItems.push({
      id: token,
      label: token,
      vendor: fallbackVendor,
    });
  }
  return dedupe(plainItems);
}

export { emptyCliMappings } from "@crabui/shell-bridge";

export function deriveSessionTitle(rawText: string): string {
  const clean = rawText.trim().replace(/\s+/g, " ");
  if (!clean) return "New Session";
  return clean.length > 18 ? `${clean.slice(0, 18)}...` : clean;
}

export function formatPromptWithContext(params: {
  content: string;
  locale: PreferenceLocale;
  resolvedAttachedWindows?: Array<{
    appId: string;
    appName: string;
    hostPath?: string;
    active?: boolean;
  }>;
  resolvedAttachments: Array<{
    kind: "file" | "folder";
    hostPath: string;
  }>;
  resolvedVibes: Array<{
    kind: string;
    hostPath?: string;
    sourceLabel: string;
    targetSummary: string;
    comment: string;
    metadata?: Record<string, unknown>;
  }>;
}): {
  finalPrompt: string;
  displayContent: string;
} {
  const trimmed = params.content.trim();
  const isEn = params.locale === "en-US";
  const attachedWindows = params.resolvedAttachedWindows ?? [];
  const hasAttachedWindows = attachedWindows.length > 0;
  const hasAttachments = params.resolvedAttachments.length > 0;
  const hasVibes = params.resolvedVibes.length > 0;

  const defaultGuidance =
    hasAttachments && hasVibes
      ? isEn
        ? "Please update the corresponding files based on the attached paths and Vibe annotations above, and deliver the updated artifacts."
        : "请结合以上附带路径与批注修改对应文件并回传更新后的产物。"
      : hasVibes
        ? isEn
          ? "Please update the corresponding content based on the Vibe annotations above, and deliver the updated artifacts."
          : "请结合以上批注修改对应内容并回传更新后的产物。"
        : isEn
          ? "Please inspect the attached paths above and proceed."
          : "请查看以上附带路径并继续处理。";

  const displayContent = trimmed || defaultGuidance;

  if (!hasAttachedWindows && !hasAttachments && !hasVibes) {
    return {
      finalPrompt: displayContent,
      displayContent,
    };
  }

  const blocks: string[] = [
    "[CrabUI Context: Read ./CRABUI.md to deliver created/updated files back to the UI via SendFiles.]",
  ];

  if (hasAttachedWindows) {
    const lines = attachedWindows.map((win, idx) => {
      const stateTag = win.active ? "active" : "tab";
      const pathPart = win.hostPath
        ? ` path=${JSON.stringify(win.hostPath)}`
        : "";
      return `${idx + 1}. [${stateTag}] app=${JSON.stringify(win.appName)} (${win.appId})${pathPart}`;
    });
    blocks.push(
      `<attached_windows count="${attachedWindows.length}">\n${lines.join(
        "\n"
      )}\n</attached_windows>`
    );
  }

  if (hasAttachments) {
    const lines = params.resolvedAttachments.map(
      (att, idx) =>
        `${idx + 1}. [${att.kind}] path=${JSON.stringify(att.hostPath)}`
    );
    blocks.push(
      `<attached_paths count="${params.resolvedAttachments.length}">\n${lines.join(
        "\n"
      )}\n</attached_paths>`
    );
  }

  if (hasVibes) {
    const lines = params.resolvedVibes.map((vibe, idx) => {
      const srcAttr = vibe.hostPath
        ? `path=${JSON.stringify(vibe.hostPath)}`
        : `window=${JSON.stringify(vibe.sourceLabel)}`;
      const hasMeta =
        Boolean(vibe.metadata) &&
        Object.keys(vibe.metadata as Record<string, unknown>).length > 0;
      const metaLine = hasMeta
        ? `\n   meta: ${JSON.stringify(vibe.metadata)}`
        : "";
      return `${idx + 1}. [${vibe.kind}] ${srcAttr} target=${JSON.stringify(
        vibe.targetSummary
      )}${metaLine}\n   note: ${vibe.comment}`;
    });
    blocks.push(
      `<vibe_annotations count="${params.resolvedVibes.length}">\n${lines.join(
        "\n"
      )}\n</vibe_annotations>`
    );
  }

  blocks.push(displayContent);

  return {
    finalPrompt: blocks.join("\n\n"),
    displayContent,
  };
}
