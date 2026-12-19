import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { canBindSession, type FsEntryItem } from "@crabui/shell-bridge";
import { PathOutOfBoundsError } from "./path-fence";
import {
  HarnessesConfigSchema,
  SessionMessageRecordSchema,
  SessionMetaRecordSchema,
  SystemNotificationRecordSchema,
  type HarnessesConfigData,
  type SessionMessageRecordData,
  type SessionMetaRecordData,
  type SystemNotificationRecordData,
  type WorkspaceEntryData,
} from "./schemas";
import type { KeyedSerialQueue } from "./serial-lock";

let tempSeq = 1;

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function atomicWriteUtf8(
  targetPath: string,
  content: string
): Promise<void> {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpPath = path.join(
    dir,
    `.${base}.${process.pid}.obj.${tempSeq++}.tmp`
  );
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(tmpPath, content, "utf8");
  await fs.rename(tmpPath, targetPath);
}

export function sanitizeSafeSegment(id: string, label: string): string {
  const trimmed = id.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0")
  ) {
    throw new PathOutOfBoundsError(`Invalid ${label}: ${id}`);
  }
  return trimmed;
}

const BUILTIN_HARNESS_WEBSITES: Record<string, string> = {
  codex: "https://developers.openai.com/codex",
  "claude-code": "https://code.claude.com",
  antigravity: "https://antigravity.google",
  opencode: "https://opencode.ai",
  pi: "https://pi.dev",
  "deepseek-harness": "https://github.com/deepseek-ai/deepseek-harness",
  openclaw: "https://openclaw.ai",
  hermes: "https://hermes-agent.nousresearch.com",
};

const STANDARD_EFFORT_ORDER = new Map<string, number>([
  ["off", 0],
  ["minimal", 1],
  ["low", 2],
  ["medium", 3],
  ["high", 4],
  ["xhigh", 5],
  ["max", 6],
]);

function normalizeModelEfforts(efforts: readonly string[]): string[] {
  const seen = new Set<string>();
  const presets: string[] = [];
  const customs: string[] = [];
  for (const raw of efforts) {
    const trimmed = raw.trim();
    if (!/^[A-Za-z0-9._:-]{1,48}$/.test(trimmed) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    if (STANDARD_EFFORT_ORDER.has(trimmed)) {
      presets.push(trimmed);
    } else {
      customs.push(trimmed);
    }
  }
  presets.sort(
    (a, b) =>
      (STANDARD_EFFORT_ORDER.get(a) ?? 0) - (STANDARD_EFFORT_ORDER.get(b) ?? 0)
  );
  return [...presets, ...customs];
}

export function normalizeHarnessesConfig(
  raw: HarnessesConfigData
): HarnessesConfigData {
  const parsed = HarnessesConfigSchema.parse(raw);
  const items = parsed.items.map((item) => ({
    ...item,
    enabled: item.enabled && canBindSession(item),
    website:
      item.website.trim() ||
      (!item.is_custom ? (BUILTIN_HARNESS_WEBSITES[item.id] ?? "") : ""),
    models: Array.from(new Map(item.models.map((m) => [m.id, m])).values(), (m) => ({
      id: m.id,
      label: m.label,
      vendor: m.vendor,
      ...(Array.isArray(m.efforts)
        ? { efforts: normalizeModelEfforts(m.efforts) }
        : {}),
    })),
    cli_mappings: { ...item.cli_mappings },
    slash_commands: item.slash_commands.map((cmd) => {
      const cleanCmd = cmd.command.trim().replace(/\s+/g, "-");
      return {
        ...cmd,
        command: cleanCmd.startsWith("/") ? cleanCmd : `/${cleanCmd}`,
      };
    }),
  }));

  const enabledItems = items.filter((i) => i.enabled);
  let defaultId = "";
  if (enabledItems.length > 0) {
    const defaultHit = enabledItems.find(
      (i) => i.id === parsed.default_harness_id
    );
    defaultId = (defaultHit ?? enabledItems[0]).id;
  }

  return {
    default_harness_id: defaultId,
    items,
  };
}

export function canonicalHarnessesJson(cfg: HarnessesConfigData): string {
  return JSON.stringify(cfg);
}

export async function resolveHostPathToWorkspaceRelPathOnDisk(options: {
  dataRoot: string;
  workspaces: WorkspaceEntryData[];
  hostAbsPath: string;
  ensureDesktopDir: () => Promise<void>;
  statPath: (relPath: string) => Promise<FsEntryItem>;
}): Promise<{
  relPath: string;
  entry: FsEntryItem;
  workspace: WorkspaceEntryData;
}> {
  const { dataRoot, workspaces, hostAbsPath, ensureDesktopDir, statPath } =
    options;

  if (
    typeof hostAbsPath !== "string" ||
    hostAbsPath.length === 0 ||
    hostAbsPath.includes("\0") ||
    !path.isAbsolute(hostAbsPath)
  ) {
    throw new PathOutOfBoundsError(
      `Host callback path must be an existing absolute path: ${String(hostAbsPath)}`
    );
  }

  let realTarget: string;
  try {
    realTarget = await fs.realpath(hostAbsPath);
  } catch {
    throw new PathOutOfBoundsError(
      `Target path does not exist or is inaccessible: ${hostAbsPath}`
    );
  }

  await ensureDesktopDir();
  let realWorkspacesParent: string | null = null;
  try {
    realWorkspacesParent = await fs.realpath(path.join(dataRoot, "workspaces"));
  } catch {
    realWorkspacesParent = null;
  }

  let bestMatch: {
    ws: WorkspaceEntryData;
    realWsRoot: string;
  } | null = null;

  for (const ws of workspaces) {
    const physicalRoot =
      ws.source === "mounted"
        ? path.resolve(ws.host_path ?? "")
        : path.join(dataRoot, "workspaces", ws.name);
    let realWsRoot: string;
    try {
      realWsRoot = await fs.realpath(physicalRoot);
    } catch {
      continue;
    }

    if (ws.source === "crabui" && realWorkspacesParent) {
      if (
        realWsRoot !== realWorkspacesParent &&
        !realWsRoot.startsWith(`${realWorkspacesParent}${path.sep}`)
      ) {
        continue;
      }
    }

    if (
      realTarget === realWsRoot ||
      realTarget.startsWith(`${realWsRoot}${path.sep}`)
    ) {
      if (!bestMatch || realWsRoot.length > bestMatch.realWsRoot.length) {
        bestMatch = { ws, realWsRoot };
      }
    }
  }

  if (!bestMatch) {
    throw new PathOutOfBoundsError(
      `Host path is outside all registered workspaces: ${hostAbsPath}`
    );
  }

  const relSub = path.relative(bestMatch.realWsRoot, realTarget);
  if (relSub.startsWith("..") || path.isAbsolute(relSub)) {
    throw new PathOutOfBoundsError(
      `Resolved path escaped workspace root: ${hostAbsPath}`
    );
  }

  const posixSub = relSub
    ? relSub.split(path.sep).filter(Boolean).join("/")
    : "";
  const relPath = posixSub
    ? `workspaces/${bestMatch.ws.name}/${posixSub}`
    : `workspaces/${bestMatch.ws.name}`;

  const entry = await statPath(relPath);
  return {
    relPath,
    entry,
    workspace: { ...bestMatch.ws },
  };
}

export async function loadAndRepairSessionMessagesOnDisk(
  messagesPath: string,
  serialQueue: KeyedSerialQueue
): Promise<SessionMessageRecordData[]> {
  return serialQueue.run(messagesPath, async () => {
    if (!(await fileExists(messagesPath))) {
      return [];
    }
    const raw = await fs.readFile(messagesPath, "utf8");
    if (!raw.trim()) {
      return [];
    }

    const rawLines = raw.split(/\r?\n/);
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
      rawLines.pop();
    }

    const validMessages: SessionMessageRecordData[] = [];
    const validSerializedLines: string[] = [];
    let needsRepair = !raw.endsWith("\n");

    for (let idx = 0; idx < rawLines.length; idx++) {
      const line = rawLines[idx];
      if (!line.trim()) {
        needsRepair = true;
        continue;
      }
      try {
        const parsedJson: unknown = JSON.parse(line);
        const validated = SessionMessageRecordSchema.safeParse(parsedJson);
        if (validated.success) {
          validMessages.push(validated.data);
          validSerializedLines.push(JSON.stringify(validated.data));
        } else {
          needsRepair = true;
        }
      } catch {
        needsRepair = true;
      }
    }

    if (needsRepair) {
      const repaired =
        validSerializedLines.length > 0
          ? `${validSerializedLines.join("\n")}\n`
          : "";
      await atomicWriteUtf8(messagesPath, repaired);
    }

    return validMessages;
  });
}

export async function loadAllSessionsOnDisk(
  sessionsDir: string,
  serialQueue: KeyedSerialQueue
): Promise<
  Array<{
    meta: SessionMetaRecordData;
    messages: SessionMessageRecordData[];
  }>
> {
  if (!(await fileExists(sessionsDir))) {
    return [];
  }
  const dirents = await fs.readdir(sessionsDir, { withFileTypes: true });
  const loaded: Array<{
    meta: SessionMetaRecordData;
    messages: SessionMessageRecordData[];
  }> = [];

  for (const dirent of dirents) {
    if (!dirent.isDirectory() || dirent.name.startsWith(".")) continue;
    const sidDir = path.join(sessionsDir, dirent.name);
    const metaPath = path.join(sidDir, "meta.json");
    const messagesPath = path.join(sidDir, "messages.jsonl");
    if (!(await fileExists(metaPath))) continue;

    try {
      const rawMeta = await fs.readFile(metaPath, "utf8");
      const parsedMeta = SessionMetaRecordSchema.safeParse(JSON.parse(rawMeta));
      if (!parsedMeta.success || parsedMeta.data.id !== dirent.name) continue;
      const messages = await loadAndRepairSessionMessagesOnDisk(
        messagesPath,
        serialQueue
      );
      loaded.push({
        meta: parsedMeta.data,
        messages,
      });
    } catch {
      // skip corrupted session meta directory
    }
  }

  loaded.sort((a, b) => b.meta.updated_at.localeCompare(a.meta.updated_at));
  return loaded;
}

export async function saveSessionMetaOnDisk(
  sessionsDir: string,
  serialQueue: KeyedSerialQueue,
  meta: SessionMetaRecordData
): Promise<SessionMetaRecordData> {
  const validated = SessionMetaRecordSchema.parse(meta);
  const sid = sanitizeSafeSegment(validated.id, "session_id");
  const metaPath = path.join(sessionsDir, sid, "meta.json");
  await serialQueue.run(metaPath, async () => {
    await atomicWriteUtf8(metaPath, `${JSON.stringify(validated, null, 2)}\n`);
  });
  return validated;
}

export async function appendSessionMessageOnDisk(
  sessionsDir: string,
  serialQueue: KeyedSerialQueue,
  sessionId: string,
  message: SessionMessageRecordData
): Promise<SessionMessageRecordData> {
  const sid = sanitizeSafeSegment(sessionId, "session_id");
  const validated = SessionMessageRecordSchema.parse(message);
  const messagesPath = path.join(sessionsDir, sid, "messages.jsonl");
  await serialQueue.run(messagesPath, async () => {
    await fs.mkdir(path.dirname(messagesPath), { recursive: true });
    await fs.appendFile(messagesPath, `${JSON.stringify(validated)}\n`, "utf8");
  });
  return validated;
}

export async function upsertSessionMessageOnDisk(
  sessionsDir: string,
  serialQueue: KeyedSerialQueue,
  sessionId: string,
  message: SessionMessageRecordData
): Promise<SessionMessageRecordData> {
  const sid = sanitizeSafeSegment(sessionId, "session_id");
  const validated = SessionMessageRecordSchema.parse(message);
  const messagesPath = path.join(sessionsDir, sid, "messages.jsonl");
  await serialQueue.run(messagesPath, async () => {
    const existing: SessionMessageRecordData[] = [];
    if (await fileExists(messagesPath)) {
      const raw = await fs.readFile(messagesPath, "utf8");
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const parsed = SessionMessageRecordSchema.safeParse(JSON.parse(line));
          if (parsed.success) {
            existing.push(parsed.data);
          }
        } catch {
          // drop malformed line on rewrite
        }
      }
    }
    const idx = existing.findIndex((m) => m.id === validated.id);
    if (idx >= 0) {
      existing[idx] = validated;
    } else {
      existing.push(validated);
    }
    const serialized = `${existing.map((m) => JSON.stringify(m)).join("\n")}\n`;
    await atomicWriteUtf8(messagesPath, serialized);
  });
  return validated;
}

export async function deleteSessionOnDisk(
  sessionsDir: string,
  serialQueue: KeyedSerialQueue,
  sessionId: string
): Promise<void> {
  const sid = sanitizeSafeSegment(sessionId, "session_id");
  const sidDir = path.join(sessionsDir, sid);
  const metaPath = path.join(sidDir, "meta.json");
  const messagesPath = path.join(sidDir, "messages.jsonl");
  await serialQueue.run(metaPath, async () => {
    await serialQueue.run(messagesPath, async () => {
      await fs.rm(sidDir, { recursive: true, force: true });
    });
  });
}

export async function listNotificationsOnDisk(
  notificationsDir: string
): Promise<SystemNotificationRecordData[]> {
  if (!(await fileExists(notificationsDir))) {
    return [];
  }
  const files = await fs.readdir(notificationsDir);
  const list: SystemNotificationRecordData[] = [];
  for (const file of files) {
    if (file.startsWith(".") || !file.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(notificationsDir, file), "utf8");
      const parsed = SystemNotificationRecordSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        list.push(parsed.data);
      }
    } catch {
      // skip concurrently removed or invalid notification file
    }
  }
  list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return list;
}

export async function createNotificationOnDisk(
  notificationsDir: string,
  serialQueue: KeyedSerialQueue,
  input: {
    id?: string;
    sender_app_id: string;
    source?: { harness_id: string; session_id: string };
    target_app_id?: string;
    title: string;
    detail: string;
    timestamp?: string;
    read?: boolean;
    target?: { path?: string; params?: Record<string, unknown> };
  }
): Promise<SystemNotificationRecordData> {
  const id = sanitizeSafeSegment(
    input.id ?? `notif-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    "notification_id"
  );
  const record = SystemNotificationRecordSchema.parse({
    id,
    sender_app_id: input.sender_app_id,
    ...(input.source ? { source: input.source } : {}),
    ...(input.target_app_id ? { target_app_id: input.target_app_id } : {}),
    title: input.title,
    detail: input.detail,
    timestamp: input.timestamp ?? new Date().toISOString(),
    read: input.read ?? false,
    ...(input.target ? { target: input.target } : {}),
  });
  const filePath = path.join(notificationsDir, `${id}.json`);
  await serialQueue.run(filePath, async () => {
    await atomicWriteUtf8(filePath, `${JSON.stringify(record, null, 2)}\n`);
  });
  return record;
}

export async function markNotificationReadOnDisk(
  notificationsDir: string,
  serialQueue: KeyedSerialQueue,
  notificationId: string
): Promise<SystemNotificationRecordData | null> {
  const id = sanitizeSafeSegment(notificationId, "notification_id");
  const filePath = path.join(notificationsDir, `${id}.json`);
  return serialQueue.run(filePath, async () => {
    if (!(await fileExists(filePath))) return null;
    try {
      const raw = await fs.readFile(filePath, "utf8");
      const parsed = SystemNotificationRecordSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return null;
      const updated: SystemNotificationRecordData = {
        ...parsed.data,
        read: true,
      };
      await atomicWriteUtf8(filePath, `${JSON.stringify(updated, null, 2)}\n`);
      return updated;
    } catch {
      return null;
    }
  });
}

export async function dismissNotificationOnDisk(
  notificationsDir: string,
  serialQueue: KeyedSerialQueue,
  notificationId: string
): Promise<boolean> {
  const id = sanitizeSafeSegment(notificationId, "notification_id");
  const filePath = path.join(notificationsDir, `${id}.json`);
  return serialQueue.run(filePath, async () => {
    const existed = await fileExists(filePath);
    if (existed) {
      await fs.rm(filePath, { force: true });
    }
    return existed;
  });
}

export async function clearAllNotificationsOnDisk(
  notificationsDir: string,
  serialQueue: KeyedSerialQueue
): Promise<void> {
  await serialQueue.run(notificationsDir, async () => {
    if (!(await fileExists(notificationsDir))) return;
    const files = await fs.readdir(notificationsDir);
    for (const file of files) {
      if (file.endsWith(".json")) {
        await fs.rm(path.join(notificationsDir, file), { force: true });
      }
    }
  });
}

const MAX_AUDIT_PART_BYTES = 5 * 1024 * 1024;

export async function appendToolAuditLogOnDisk(
  logsDir: string,
  serialQueue: KeyedSerialQueue,
  params: {
    callerKind: "app" | "harness";
    callerId: string;
    entry: Record<string, unknown>;
  }
): Promise<void> {
  const safeCallerId = params.callerId.replace(/[^a-zA-Z0-9._-]/g, "_") || "unknown";
  const now = new Date();
  const datePart = `${now.getUTCFullYear()}-${String(
    now.getUTCMonth() + 1
  ).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
  const bucketDir = path.join(
    logsDir,
    "tools",
    datePart,
    params.callerKind,
    safeCallerId
  );

  await serialQueue.run(bucketDir, async () => {
    await fs.mkdir(bucketDir, { recursive: true });
    const files = (await fs.readdir(bucketDir))
      .filter((f) => /^part-\d{4}\.jsonl$/.test(f))
      .sort();
    let partIdx = files.length > 0 ? Number(files[files.length - 1].slice(5, 9)) : 1;
    let targetFile = path.join(
      bucketDir,
      `part-${String(partIdx).padStart(4, "0")}.jsonl`
    );

    if (await fileExists(targetFile)) {
      const st = await fs.stat(targetFile);
      if (st.size >= MAX_AUDIT_PART_BYTES) {
        partIdx += 1;
        targetFile = path.join(
          bucketDir,
          `part-${String(partIdx).padStart(4, "0")}.jsonl`
        );
      }
    }

    const line = `${JSON.stringify({
      timestamp: now.toISOString(),
      caller_kind: params.callerKind,
      caller_id: params.callerId,
      ...params.entry,
    })}\n`;
    await fs.appendFile(targetFile, line, "utf8");
  });
}
