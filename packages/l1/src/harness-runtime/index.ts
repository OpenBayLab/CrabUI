import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import type {
  AttachedWindowContext,
  ChatPathAttachment,
  ChatSessionRecord,
  HarnessConfigItem,
  HarnessModelOption,
  HarnessesConfig,
  MessageArtifact,
  PreferenceLocale,
  ReasoningEffortLevel,
  SessionMessageRecord,
  SessionMetaRecord,
  SystemNotificationRecord,
  VibeCommentItem,
  WindowTarget,
} from "@crabui/shell-bridge";
import {
  PathOutOfBoundsError,
  type ObjectRuntime,
} from "../object-runtime/index";
import {
  InvalidCliTemplateError,
  emptyCliMappings,
  deriveSessionTitle,
  formatPromptWithContext,
  harnessTemplatesUseEffort,
  normalizeModelEffortsList,
  parseAndInjectCliTemplate,
  parseModelListOutput,
  pickPreferredEffort,
  resolveConfiguredModelEfforts,
  resolveEffectiveModelEfforts,
  sanitizeEffortToken,
  stripAnsiSequences,
  tokenizeCliTemplate,
  type CliPlaceholderKey,
} from "./cli-template";
import { canBindSession } from "@crabui/shell-bridge";
import { createHarnessStreamDecoder, extractExternalSessionId, validSessionId } from "./stream-decoder";

export {
  InvalidCliTemplateError,
  emptyCliMappings,
  createHarnessStreamDecoder,
  deriveSessionTitle,
  formatPromptWithContext,
  harnessTemplatesUseEffort,
  normalizeModelEffortsList,
  parseAndInjectCliTemplate,
  parseModelListOutput,
  pickPreferredEffort,
  resolveConfiguredModelEfforts,
  resolveEffectiveModelEfforts,
  sanitizeEffortToken,
  stripAnsiSequences,
  tokenizeCliTemplate,
  type CliPlaceholderKey,
};

interface TurnTokenContext {
  token: string;
  turnId: string;
  sessionId: string;
  agentMessageId: string;
  workspaceId: string;
  workspaceName: string;
  harnessId: string;
  harnessName: string;
}

interface RunningTurnState extends TurnTokenContext {
  child: ChildProcess;
  aborted: boolean;
  settled: boolean;
  accumulatedContent: string;
  artifacts: MessageArtifact[];
  donePromise: Promise<SessionMessageRecord>;
  killTimer: ReturnType<typeof setTimeout> | null;
}

export interface HarnessInvokeHttpResult {
  httpStatus: number;
  payload: {
    ok: boolean;
    result?: unknown;
    error?: {
      code: string;
      message: string;
    };
  };
}

export interface HarnessRuntimeCallbacks {
  onHarnessesChanged?: (harnesses: HarnessesConfig) => void;
  onSessionsChanged?: (sessions: ChatSessionRecord[]) => void;
  onStreamChunk?: (event: {
    session_id: string;
    turn_id: string;
    message_id: string;
    chunk: string;
    content: string;
  }) => void;
  onArtifactsDelivered?: (event: {
    session_id: string;
    turn_id: string;
    message_id: string;
    artifacts: MessageArtifact[];
  }) => void;
  onTurnCompleted?: (event: {
    session_id: string;
    turn_id: string;
    message: SessionMessageRecord;
    aborted: boolean;
    succeeded: boolean;
  }) => void;
  onNotificationsPushed?: (event: {
    notification?: SystemNotificationRecord;
    notifications: SystemNotificationRecord[];
  }) => void;
}

export interface HarnessRuntimeOptions extends HarnessRuntimeCallbacks {
  objectRuntime: ObjectRuntime;
  apiUrl?: string;
}

export interface SendSessionMessageParams {
  session_id?: string;
  workspace_id: string;
  harness_id: string;
  content: string;
  model_id?: string;
  reasoning_effort?: ReasoningEffortLevel;
  attached_windows?: AttachedWindowContext[];
  path_attachments?: ChatPathAttachment[];
  vibe_comments?: VibeCommentItem[];
}

export interface SendSessionMessageResult {
  session: ChatSessionRecord;
  turn_id: string;
  user_message: SessionMessageRecord;
  agent_message: SessionMessageRecord;
  completion: Promise<SessionMessageRecord>;
}

export interface HarnessAppCollaborationHandlers {
  listApps(args: Record<string, unknown>): unknown | Promise<unknown>;
  listAppWindows(args: Record<string, unknown>): Promise<unknown>;
  openAppWindow(args: Record<string, unknown>): Promise<unknown>;
  callAppTool(
    args: Record<string, unknown>,
    harnessLabel: string
  ): Promise<unknown>;
  closeAppWindow(args: Record<string, unknown>): Promise<unknown>;
}

export interface HarnessRuntime {
  init(): Promise<void>;
  setApiUrl(url: string): void;
  attachAppCollaborationHandlers(
    handlers: HarnessAppCollaborationHandlers
  ): void;
  getHarnessesConfig(): HarnessesConfig;
  saveConfig(nextConfig: unknown): Promise<HarnessesConfig>;
  resetCliMappings(harnessId: string): Promise<HarnessesConfig>;
  refreshModels(harnessId: string): Promise<{
    harnesses: HarnessesConfig;
    models: HarnessModelOption[];
    refreshed: boolean;
    diagnostic?: string;
  }>;

  listSessions(): ChatSessionRecord[];
  activateSession(sessionId: string): Promise<ChatSessionRecord | null>;
  selectSessionModel(
    sessionId: string,
    modelId: string
  ): Promise<{ ok: boolean }>;
  setSessionReasoningEffort(
    sessionId: string,
    effort: ReasoningEffortLevel
  ): Promise<{ ok: boolean }>;
  renameSession(
    sessionId: string,
    title: string
  ): Promise<ChatSessionRecord | null>;
  deleteSession(sessionId: string): Promise<boolean>;
  clearSessionsByWorkspace(workspaceId: string): Promise<number>;

  sendMessage(
    params: SendSessionMessageParams
  ): Promise<SendSessionMessageResult>;
  abortSession(sessionId: string): Promise<boolean>;
  abortAllRunningTurns(): Promise<void>;
  reloadSessionsFromDisk(): Promise<void>;
  handleHarnessInvoke(params: {
    authHeader: string | undefined;
    body: unknown;
  }): Promise<HarnessInvokeHttpResult>;
  close(): Promise<void>;
}

function constantTimeTokenMatch(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function formatEffortBadge(
  effort: ReasoningEffortLevel,
  locale: PreferenceLocale
): string {
  if (locale === "en-US") {
    switch (effort) {
      case "off":
        return "Off Effort";
      case "minimal":
        return "Min Effort";
      case "low":
        return "Low Effort";
      case "medium":
        return "Med Effort";
      case "high":
        return "High Effort";
      case "xhigh":
        return "X-High Effort";
      case "max":
        return "Max Effort";
      default:
        return `Effort ${effort}`;
    }
  }
  switch (effort) {
    case "off":
      return "关闭思考";
    case "minimal":
      return "极低思考";
    case "low":
      return "低思考";
    case "medium":
      return "中思考";
    case "high":
      return "高思考";
    case "xhigh":
      return "超高思考";
    case "max":
      return "极高思考";
    default:
      return `思考 ${effort}`;
  }
}

function sendSignalToProcessTree(
  child: ChildProcess,
  signal: NodeJS.Signals
): void {
  if (child.pid && process.platform !== "win32") {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // fall through to direct child signal
    }
  }
  try {
    child.kill(signal);
  } catch {
    // child already exited
  }
}

async function runShortCliCommand(options: {
  template: string;
  vars: Partial<Record<CliPlaceholderKey, string>>;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  errorMessage?: string;
}> {
  const parsed = parseAndInjectCliTemplate(options.template, options.vars);
  if (!parsed) {
    return { ok: false, code: null, stdout: "", stderr: "" };
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let finished = false;

    let child: ChildProcess;
    try {
      child = spawn(parsed.file, parsed.args, {
        shell: false,
        detached: process.platform !== "win32",
        cwd: options.cwd,
        env: options.env ?? process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      resolve({
        ok: false,
        code: null,
        stdout: "",
        stderr: "",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const timer = setTimeout(() => {
      if (finished) return;
      sendSignalToProcessTree(child, "SIGTERM");
      setTimeout(() => {
        if (!finished) {
          sendSignalToProcessTree(child, "SIGKILL");
        }
      }, 600).unref();
    }, options.timeoutMs ?? 8000);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < 512 * 1024) {
        stdout += chunk.toString("utf8");
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 256 * 1024) {
        stderr += chunk.toString("utf8");
      }
    });

    child.once("error", (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        code: null,
        stdout,
        stderr,
        errorMessage: err.message,
      });
    });

    child.once("close", (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code,
        stdout,
        stderr,
      });
    });
  });
}

function cloneSession(record: ChatSessionRecord): ChatSessionRecord {
  return {
    ...record,
    messages: record.messages.map((m) => ({
      ...m,
      ...(m.path_attachments
        ? { path_attachments: m.path_attachments.map((p) => ({ ...p })) }
        : {}),
      ...(m.vibe_comments
        ? { vibe_comments: m.vibe_comments.map((v) => ({ ...v })) }
        : {}),
      ...(m.artifacts
        ? { artifacts: m.artifacts.map((a) => ({ ...a })) }
        : {}),
    })),
  };
}

export function createHarnessRuntime(
  options: HarnessRuntimeOptions
): HarnessRuntime {
  const { objectRuntime } = options;
  let apiUrl = options.apiUrl ?? "http://127.0.0.1:19720";
  let appCollabHandlers: HarnessAppCollaborationHandlers | null = null;
  let closed = false;
  let unsubscribeHarnesses: (() => void) | null = null;

  const sessionsMap = new Map<string, ChatSessionRecord>();
  const runningTurns = new Map<string, RunningTurnState>();
  const activeTokens = new Map<string, TurnTokenContext>();

  function getSortedSessionsSnapshot(): ChatSessionRecord[] {
    return Array.from(sessionsMap.values())
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((s) => ({
        ...cloneSession(s),
        running: runningTurns.has(s.id),
      }));
  }

  function emitSessionsChanged(): void {
    if (closed) return;
    options.onSessionsChanged?.(getSortedSessionsSnapshot());
  }

  function revokeTurnToken(token: string): void {
    activeTokens.delete(token);
  }

  function resolveTokenContext(
    authHeader: string | undefined
  ): TurnTokenContext | null {
    if (!authHeader) return null;
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (!match) return null;
    const candidate = match[1];
    for (const [token, ctx] of activeTokens.entries()) {
      if (constantTimeTokenMatch(candidate, token)) {
        return ctx;
      }
    }
    return null;
  }

  function findHarnessById(id: string): HarnessConfigItem | undefined {
    return objectRuntime
      .getHarnessesConfig()
      .items.find((item) => item.id === id);
  }

  async function resolveWorkspaceHostRoot(
    workspaceId: string
  ): Promise<string | undefined> {
    const ws = objectRuntime
      .getWorkspaces()
      .find((w) => w.id === workspaceId);
    if (!ws) return undefined;
    try {
      const resolved = await objectRuntime.resolveDataPath(
        `workspaces/${ws.name}`
      );
      return resolved.realRoot;
    } catch {
      return undefined;
    }
  }

  async function terminateRunningTurn(
    turn: RunningTurnState,
    invokeStopCli: boolean
  ): Promise<void> {
    if (turn.settled) return;
    turn.aborted = true;
    revokeTurnToken(turn.token);

    if (invokeStopCli) {
      const harness = findHarnessById(turn.harnessId);
      const sess = sessionsMap.get(turn.sessionId);
      const stopTpl = harness?.cli_mappings.stopExecution.trim() ?? "";
      if (stopTpl && sess?.external_session_id) {
        const cwd = sess
          ? await resolveWorkspaceHostRoot(sess.workspace_id)
          : undefined;
        void runShortCliCommand({
          template: stopTpl,
          vars: { session: sess.external_session_id },
          cwd,
          timeoutMs: 2000,
        }).catch(() => undefined);
      }
    }

    sendSignalToProcessTree(turn.child, "SIGTERM");
    if (turn.killTimer === null) {
      turn.killTimer = setTimeout(() => {
        turn.killTimer = null;
        if (!turn.settled) {
          sendSignalToProcessTree(turn.child, "SIGKILL");
        }
      }, 3000);
    }

    await turn.donePromise.catch(() => undefined);
  }

  const starting = new Set<string>();

  function sessionInUse(harnessId: string, nativeId: string): boolean {
    return Array.from(sessionsMap.values()).some(
      session => session.harness_id === harnessId && session.external_session_id === nativeId
    );
  }

  function guardTurnStart(startTurn: HarnessRuntime["sendMessage"]): HarnessRuntime["sendMessage"] {
    return async (params) => {
      const id = params.session_id;
      if (!id) return startTurn(params);
      if (starting.has(id)) {
        const err = new Error("Session is already starting a turn");
        err.name = "TurnAlreadyRunning";
        throw err;
      }
      starting.add(id);
      try {
        return await startTurn(params);
      } finally {
        starting.delete(id);
      }
    };
  }

  return {
    async init(): Promise<void> {
      const diskSessions = await objectRuntime.loadAllSessions();
      sessionsMap.clear();
      for (const entry of diskSessions) {
        sessionsMap.set(entry.meta.id, {
          ...entry.meta,
          messages: entry.messages,
          running: false,
        });
      }

      unsubscribeHarnesses = objectRuntime.onHarnessesChanged((cfg) => {
        if (!closed) {
          options.onHarnessesChanged?.(cfg);
        }
      });
    },

    setApiUrl(url: string): void {
      apiUrl = url.replace(/\/+$/, "");
    },

    attachAppCollaborationHandlers(
      handlers: HarnessAppCollaborationHandlers
    ): void {
      appCollabHandlers = handlers;
    },

    getHarnessesConfig(): HarnessesConfig {
      return objectRuntime.getHarnessesConfig();
    },

    async saveConfig(nextConfig: unknown): Promise<HarnessesConfig> {
      if (nextConfig && typeof nextConfig === "object") {
        const candidate = nextConfig as { items?: Array<{ cli_mappings?: Record<string, string> }> };
        if (Array.isArray(candidate.items)) {
          for (const item of candidate.items) {
            if (item?.cli_mappings) {
              for (const tpl of Object.values(item.cli_mappings)) {
                if (typeof tpl === "string" && tpl.trim()) {
                  tokenizeCliTemplate(tpl);
                }
              }
            }
          }
        }
      }
      return objectRuntime.saveHarnessesConfig(nextConfig);
    },

    async resetCliMappings(harnessId: string): Promise<HarnessesConfig> {
      const current = objectRuntime.getHarnessesConfig();
      const nextItems = current.items.map((item) =>
        item.id === harnessId ? { ...item, enabled: false, cli_mappings: emptyCliMappings() } : item
      );

      return objectRuntime.saveHarnessesConfig({
        default_harness_id: current.default_harness_id,
        items: nextItems,
      });
    },

    async refreshModels(harnessId: string) {
      const current = objectRuntime.getHarnessesConfig();
      const target = current.items.find((i) => i.id === harnessId);
      if (!target) {
        const err = new Error(`Harness not found: ${harnessId}`);
        err.name = "NotFound";
        throw err;
      }

      const tpl = target.cli_mappings.listModels.trim();
      if (!tpl) {
        return {
          harnesses: current,
          models: target.models,
          refreshed: false,
          diagnostic: "listModels template is empty; keeping configured models",
        };
      }

      let execRes;
      try {
        execRes = await runShortCliCommand({
          template: tpl,
          vars: {},
          timeoutMs: 6000,
        });
      } catch (err) {
        return {
          harnesses: current,
          models: target.models,
          refreshed: false,
          diagnostic: err instanceof Error ? err.message : String(err),
        };
      }

      if (!execRes.ok) {
        return {
          harnesses: current,
          models: target.models,
          refreshed: false,
          diagnostic:
            execRes.errorMessage ||
            stripAnsiSequences(execRes.stderr).trim() ||
            `listModels exited with code ${String(execRes.code)}`,
        };
      }

      const parsedModels = parseModelListOutput(
        execRes.stdout,
        target.vendor
      );
      if (parsedModels.length === 0) {
        return {
          harnesses: current,
          models: target.models,
          refreshed: false,
          diagnostic: "No models parsed from stdout; keeping configured models",
        };
      }

      const latest = objectRuntime.getHarnessesConfig();
      const latestTarget = latest.items.find((i) => i.id === harnessId);
      const prevById = new Map(
        (latestTarget?.models ?? target.models).map((m) => [m.id, m])
      );
      const mergedModels: HarnessModelOption[] = parsedModels.map((parsed) => {
        const prev = prevById.get(parsed.id);
        if (prev && Array.isArray(prev.efforts)) {
          return { ...parsed, label: prev.label, efforts: [...prev.efforts] };
        }
        return parsed;
      });

      const updated = await objectRuntime.saveHarnessesConfig({
        default_harness_id: latest.default_harness_id,
        items: latest.items.map((item) =>
          item.id === harnessId ? { ...item, models: mergedModels } : item
        ),
      });

      return {
        harnesses: updated,
        models: mergedModels,
        refreshed: true,
      };
    },

    listSessions(): ChatSessionRecord[] {
      return getSortedSessionsSnapshot();
    },

    async activateSession(
      sessionId: string
    ): Promise<ChatSessionRecord | null> {
      const sess = sessionsMap.get(sessionId);
      if (!sess) return null;

      const harness = findHarnessById(sess.harness_id);
      const resumeTpl = harness?.cli_mappings.resumeSession.trim() ?? "";
      if (resumeTpl && sess.external_session_id) {
        const cwd = await resolveWorkspaceHostRoot(sess.workspace_id);
        if (cwd) {
          void runShortCliCommand({
            template: resumeTpl,
            vars: {
              session: sess.external_session_id,
              workspace: cwd,
            },
            cwd,
            timeoutMs: 5000,
          }).catch(() => undefined);
        }
      }

      return {
        ...cloneSession(sess),
        running: runningTurns.has(sess.id),
      };
    },

    async selectSessionModel(
      sessionId: string,
      modelId: string
    ): Promise<{ ok: boolean }> {
      const sess = sessionsMap.get(sessionId);
      if (!sess) return { ok: false };
      const cleanModel = modelId.trim();
      if (!cleanModel) return { ok: true };
      const harness = findHarnessById(sess.harness_id);
      const tpl = harness?.cli_mappings.selectModel.trim() ?? "";
      if (tpl && sess.external_session_id) {
        const cwd = await resolveWorkspaceHostRoot(sess.workspace_id);
        void runShortCliCommand({
          template: tpl,
          vars: {
            model: cleanModel,
            session: sess.external_session_id,
          },
          cwd,
          timeoutMs: 4000,
        }).catch(() => undefined);
      }
      return { ok: true };
    },

    async setSessionReasoningEffort(
      sessionId: string,
      effort: ReasoningEffortLevel
    ): Promise<{ ok: boolean }> {
      const sess = sessionsMap.get(sessionId);
      if (!sess) return { ok: false };
      const cleanEffort = sanitizeEffortToken(String(effort ?? ""));
      if (!cleanEffort) return { ok: true };
      const harness = findHarnessById(sess.harness_id);
      const tpl = harness?.cli_mappings.setReasoningEffort.trim() ?? "";
      if (tpl && sess.external_session_id) {
        const cwd = await resolveWorkspaceHostRoot(sess.workspace_id);
        void runShortCliCommand({
          template: tpl,
          vars: {
            effort: cleanEffort,
            session: sess.external_session_id,
          },
          cwd,
          timeoutMs: 4000,
        }).catch(() => undefined);
      }
      return { ok: true };
    },

    async renameSession(
      sessionId: string,
      rawTitle: string
    ): Promise<ChatSessionRecord | null> {
      const sess = sessionsMap.get(sessionId);
      if (!sess) return null;
      const cleanTitle = rawTitle.trim();
      if (!cleanTitle) {
        return {
          ...cloneSession(sess),
          running: runningTurns.has(sess.id),
        };
      }

      const updatedMeta: SessionMetaRecord = {
        id: sess.id,
        title: cleanTitle,
        workspace_id: sess.workspace_id,
        harness_id: sess.harness_id,
        external_session_id: sess.external_session_id,
        created_at: sess.created_at,
        updated_at: new Date().toISOString(),
      };
      await objectRuntime.saveSessionMeta(updatedMeta);
      const nextSess: ChatSessionRecord = {
        ...updatedMeta,
        messages: sess.messages,
        running: runningTurns.has(sess.id),
      };
      sessionsMap.set(sessionId, nextSess);

      const harness = findHarnessById(sess.harness_id);
      const renameTpl = harness?.cli_mappings.renameSession.trim() ?? "";
      if (renameTpl && sess.external_session_id) {
        const cwd = await resolveWorkspaceHostRoot(sess.workspace_id);
        void runShortCliCommand({
          template: renameTpl,
          vars: {
            session: sess.external_session_id,
            newName: cleanTitle,
          },
          cwd,
          timeoutMs: 4000,
        }).catch(() => undefined);
      }

      emitSessionsChanged();
      return cloneSession(nextSess);
    },

    async deleteSession(sessionId: string): Promise<boolean> {
      const sess = sessionsMap.get(sessionId);
      if (!sess) return false;

      const activeTurn = runningTurns.get(sessionId);
      if (activeTurn) {
        await terminateRunningTurn(activeTurn, true);
      }

      const cwd = await resolveWorkspaceHostRoot(sess.workspace_id);
      sessionsMap.delete(sessionId);
      await objectRuntime.deleteSessionRecord(sessionId);

      const harness = findHarnessById(sess.harness_id);
      const deleteTpl = harness?.cli_mappings.deleteSession.trim() ?? "";
      if (deleteTpl && sess.external_session_id) {
        void runShortCliCommand({
          template: deleteTpl,
          vars: {
            session: sess.external_session_id,
          },
          cwd,
          timeoutMs: 4000,
        }).catch(() => undefined);
      }

      emitSessionsChanged();
      return true;
    },

    async clearSessionsByWorkspace(workspaceId: string): Promise<number> {
      const matching = Array.from(sessionsMap.values()).filter(
        (s) => s.workspace_id === workspaceId
      );
      if (matching.length === 0) return 0;

      const cwd = await resolveWorkspaceHostRoot(workspaceId);

      for (const sess of matching) {
        const activeTurn = runningTurns.get(sess.id);
        if (activeTurn) {
          await terminateRunningTurn(activeTurn, true);
        }
        sessionsMap.delete(sess.id);
        await objectRuntime.deleteSessionRecord(sess.id);

        const harness = findHarnessById(sess.harness_id);
        const deleteTpl = harness?.cli_mappings.deleteSession.trim() ?? "";
        if (deleteTpl && sess.external_session_id) {
          void runShortCliCommand({
            template: deleteTpl,
            vars: {
              session: sess.external_session_id,
            },
            cwd,
            timeoutMs: 4000,
          }).catch(() => undefined);
        }
      }

      emitSessionsChanged();
      return matching.length;
    },

    sendMessage: guardTurnStart(async (
      params: SendSessionMessageParams
    ): Promise<SendSessionMessageResult> => {
      const rawContent = String(params.content ?? "");
      const attachedWindows = Array.isArray(params.attached_windows)
        ? params.attached_windows
        : [];
      const pathAttachments = Array.isArray(params.path_attachments)
        ? params.path_attachments
        : [];
      const vibeComments = Array.isArray(params.vibe_comments)
        ? params.vibe_comments
        : [];

      if (!rawContent.trim() && vibeComments.length === 0) {
        const err = new Error(
          "Message requires non-empty text, slash command, or Vibe annotations"
        );
        err.name = "InvalidArgs";
        throw err;
      }

      const existingSession = params.session_id
        ? sessionsMap.get(params.session_id)
        : undefined;
      if (params.session_id && !existingSession) {
        const err = new Error(`Session not found: ${params.session_id}`);
        err.name = "NotFound";
        throw err;
      }

      if (existingSession && runningTurns.has(existingSession.id)) {
        const err = new Error(
          `Session already has an active turn: ${existingSession.id}`
        );
        err.name = "TurnAlreadyRunning";
        throw err;
      }

      const effectiveWorkspaceId = existingSession
        ? existingSession.workspace_id
        : params.workspace_id;
      const effectiveHarnessId = existingSession
        ? existingSession.harness_id
        : params.harness_id;

      const harness = findHarnessById(effectiveHarnessId);
      if (!harness) {
        const err = new Error(`Harness not found: ${effectiveHarnessId}`);
        err.name = "NotFound";
        throw err;
      }

      if (existingSession && !validSessionId(existingSession.external_session_id)) {
        throw new InvalidCliTemplateError("Missing native session ID. This conversation is read-only.");
      }
      const firstTpl = harness.cli_mappings.sendFirstMessage.trim();
      const sendTpl = !existingSession && firstTpl ? firstTpl : harness.cli_mappings.sendMessage.trim();
      if (!harness.enabled || !canBindSession(harness)) {
        throw new InvalidCliTemplateError(
          `Harness "${harness.name}" requires a native session configuration`
        );
      }

      const crabuiMdInfo = await objectRuntime.ensureWorkspaceCrabuiMd(
        effectiveWorkspaceId
      );
      const workspace = crabuiMdInfo.workspace;
      const workspaceHostRoot = crabuiMdInfo.workspaceHostRoot;

      const resolvedAttachments: Array<{
        kind: "file" | "folder";
        hostPath: string;
      }> = [];
      for (const att of pathAttachments) {
        const resolved = await objectRuntime.resolveDataPath(att.path);
        resolvedAttachments.push({
          kind: att.kind === "folder" ? "folder" : "file",
          hostPath: resolved.targetPath,
        });
      }

      const resolvedVibes: Array<{
        kind: string;
        hostPath?: string;
        sourceLabel: string;
        targetSummary: string;
        comment: string;
        metadata?: Record<string, unknown>;
      }> = [];
      for (const vibe of vibeComments) {
        let hostPath: string | undefined;
        if (vibe.source_path) {
          const resolved = await objectRuntime.resolveDataPath(
            vibe.source_path
          );
          hostPath = resolved.targetPath;
        }
        resolvedVibes.push({
          kind: vibe.kind,
          hostPath,
          sourceLabel: vibe.source_label,
          targetSummary: vibe.target_summary,
          comment: vibe.comment,
          ...(vibe.metadata ? { metadata: vibe.metadata } : {}),
        });
      }

      const resolvedAttachedWindows: Array<{
        appId: string;
        appName: string;
        hostPath?: string;
        active?: boolean;
      }> = [];
      for (const win of attachedWindows) {
        if (!win || typeof win !== "object") continue;
        const appId = String(win.app_id ?? "").trim();
        const appName = String(win.app_name ?? "").trim() || appId;
        if (!appId && !appName) continue;
        let hostPath: string | undefined;
        if (typeof win.path === "string" && win.path.trim()) {
          try {
            const resolved = await objectRuntime.resolveDataPath(win.path.trim());
            hostPath = resolved.targetPath;
          } catch {
            hostPath = undefined;
          }
        }
        resolvedAttachedWindows.push({
          appId: appId || appName,
          appName,
          ...(hostPath ? { hostPath } : {}),
          active: Boolean(win.active),
        });
      }

      const locale = objectRuntime.getPreference().locale;
      const { finalPrompt, displayContent } = formatPromptWithContext({
        content: rawContent,
        locale,
        resolvedAttachedWindows,
        resolvedAttachments,
        resolvedVibes,
      });

      const nowIso = new Date().toISOString();
      let sessionRecord: ChatSessionRecord;

      if (existingSession) {
        sessionRecord = existingSession;
      } else {
        const titleSeed =
          rawContent.trim() ||
          vibeComments[0]?.comment ||
          (locale === "en-US" ? "Vibe Annotation Task" : "Vibe 批注任务");
        const title = deriveSessionTitle(titleSeed);
        const sessionId = `sess-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
        let externalSessionId = "";

        const createTpl = harness.cli_mappings.createSession.trim();
        if (createTpl) {
          const createRes = await runShortCliCommand({
            template: createTpl,
            vars: {
              session: title,
              workspace: workspaceHostRoot,
            },
            cwd: workspaceHostRoot,
            timeoutMs: 6000,
          });
          externalSessionId = createRes.ok ? extractExternalSessionId(createRes.stdout) : "";
          if (!externalSessionId || sessionInUse(harness.id, externalSessionId)) {
            throw new InvalidCliTemplateError("Cannot create a unique native session. Check the Harness settings.");
          }
        }

        const meta: SessionMetaRecord = {
          id: sessionId,
          title,
          workspace_id: workspace.id,
          harness_id: harness.id,
          external_session_id: externalSessionId,
          created_at: nowIso,
          updated_at: nowIso,
        };
        await objectRuntime.saveSessionMeta(meta);
        sessionRecord = {
          ...meta,
          messages: [],
          running: true,
        };
        sessionsMap.set(sessionId, sessionRecord);
      }

      const explicitModelId = params.model_id?.trim() ?? "";
      const modelOption: HarnessModelOption | undefined =
        (explicitModelId
          ? harness.models.find((m) => m.id === explicitModelId)
          : undefined) ??
        (explicitModelId
          ? {
              id: explicitModelId,
              label: explicitModelId,
              vendor: harness.vendor,
            }
          : harness.models[0]);
      const effectiveEfforts = modelOption
        ? resolveEffectiveModelEfforts(modelOption, harness)
        : [];
      const requestedEffort = params.reasoning_effort
        ? sanitizeEffortToken(String(params.reasoning_effort))
        : "";
      const effectiveEffort = pickPreferredEffort(
        effectiveEfforts,
        requestedEffort
      );
      const matchedSlash = harness.slash_commands.find(
        (cmd) =>
          displayContent === cmd.command ||
          displayContent.startsWith(`${cmd.command} `)
      );
      const baseBadge = modelOption
        ? effectiveEffort
          ? `${modelOption.label} · ${formatEffortBadge(effectiveEffort, locale)}`
          : modelOption.label
        : "";
      const metaBadge =
        matchedSlash && baseBadge
          ? `${matchedSlash.command} · ${baseBadge}`
          : matchedSlash
            ? matchedSlash.command
            : baseBadge || undefined;

      const userMessage: SessionMessageRecord = {
        id: `msg-u-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        role: "user",
        timestamp: nowIso,
        content: displayContent,
        ...(pathAttachments.length > 0
          ? { path_attachments: pathAttachments }
          : {}),
        ...(vibeComments.length > 0 ? { vibe_comments: vibeComments } : {}),
      };

      await objectRuntime.appendSessionMessage(sessionRecord.id, userMessage);
      sessionRecord.messages = [...sessionRecord.messages, userMessage];
      sessionRecord.updated_at = nowIso;
      await objectRuntime.saveSessionMeta({
        id: sessionRecord.id,
        title: sessionRecord.title,
        workspace_id: sessionRecord.workspace_id,
        harness_id: sessionRecord.harness_id,
        external_session_id: sessionRecord.external_session_id,
        created_at: sessionRecord.created_at,
        updated_at: sessionRecord.updated_at,
      });

      const agentMessageId = `msg-a-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      const turnId = `turn-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
      const placeholderAgentMessage: SessionMessageRecord = {
        id: agentMessageId,
        role: "agent",
        timestamp: new Date().toISOString(),
        content: "",
        harness_name: harness.name,
        ...(metaBadge ? { meta_badge: metaBadge } : {}),
      };
      sessionRecord.messages = [
        ...sessionRecord.messages,
        placeholderAgentMessage,
      ];

      const commandSpec = parseAndInjectCliTemplate(sendTpl, {
        prompt: finalPrompt,
        session: sessionRecord.external_session_id,
        workspace: workspaceHostRoot,
        model: modelOption?.id ?? "",
        effort: effectiveEffort,
      });
      if (!commandSpec) {
        throw new InvalidCliTemplateError("Invalid sendMessage CLI template");
      }

      const token = crypto.randomBytes(32).toString("base64url");
      const tokenCtx: TurnTokenContext = {
        token,
        turnId,
        sessionId: sessionRecord.id,
        agentMessageId,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        harnessId: harness.id,
        harnessName: harness.name,
      };
      activeTokens.set(token, tokenCtx);

      const child = spawn(commandSpec.file, commandSpec.args, {
        shell: false,
        detached: process.platform !== "win32",
        cwd: workspaceHostRoot,
        env: {
          ...process.env,
          CRABUI_API_URL: apiUrl,
          CRABUI_TOKEN: token,
          CRABUI_WORKSPACE: workspace.name,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      let resolveCompletion!: (msg: SessionMessageRecord) => void;
      const donePromise = new Promise<SessionMessageRecord>((resolve) => {
        resolveCompletion = resolve;
      });

      const turnState: RunningTurnState = {
        ...tokenCtx,
        child,
        aborted: false,
        settled: false,
        accumulatedContent: "",
        artifacts: [],
        donePromise,
        killTimer: null,
      };
      runningTurns.set(sessionRecord.id, turnState);
      emitSessionsChanged();

      let failure: string | undefined;

      const syncInMemoryAgentMessage = (): SessionMessageRecord => {
        const finalMsg: SessionMessageRecord = {
          id: agentMessageId,
          role: "agent",
          timestamp: placeholderAgentMessage.timestamp,
          content: turnState.accumulatedContent,
          harness_name: harness.name,
          ...(metaBadge ? { meta_badge: metaBadge } : {}),
          ...(turnState.artifacts.length > 0
            ? { artifacts: turnState.artifacts.map((a) => ({ ...a })) }
            : {}),
          ...(turnState.aborted ? { aborted: true } : {}),
          ...(failure ? { failure } : {}),
        };
        const liveSess = sessionsMap.get(sessionRecord.id);
        if (liveSess) {
          liveSess.messages = liveSess.messages.map((m) =>
            m.id === agentMessageId ? finalMsg : m
          );
        }
        return finalMsg;
      };

      const decoder = createHarnessStreamDecoder((delta) => {
        if (turnState.settled) return;
        turnState.accumulatedContent += delta;
        syncInMemoryAgentMessage();
        if (!closed) {
          options.onStreamChunk?.({
            session_id: sessionRecord.id,
            turn_id: turnId,
            message_id: agentMessageId,
            chunk: delta,
            content: turnState.accumulatedContent,
          });
        }
      }, Boolean(firstTpl));

      child.stdout?.on("data", (chunk: Buffer) => decoder.push(chunk));
      child.stderr?.resume();

      const finalizeTurn = async (exitCode: number | null, spawnError?: Error) => {
        if (turnState.settled) return;
        decoder.flush();
        turnState.settled = true;
        revokeTurnToken(token);
        if (turnState.killTimer !== null) {
          clearTimeout(turnState.killTimer);
          turnState.killTimer = null;
        }
        const externalId = sessionRecord.external_session_id;
        const returnedId = decoder.sessionId;
        const wrongSession = decoder.invalidSession || Boolean(returnedId &&
          (externalId ? returnedId !== externalId : sessionInUse(harness.id, returnedId)));
        const answer = decoder.finalText ?? turnState.accumulatedContent;
        const succeeded = exitCode === 0 && !turnState.aborted && !decoder.failed &&
          !wrongSession && Boolean(answer.trim());
        turnState.accumulatedContent = succeeded ? answer : "";

        if (!succeeded && !turnState.aborted) {
          const en = locale === "en-US";
          if (spawnError) {
            failure = en ? "Failed to launch CLI. Check the executable path." : "无法启动 CLI，请检查可执行文件路径。";
          } else if (wrongSession) {
            failure = en ? "Native session ID missing or mismatched. Check the Harness settings." : "原生会话 ID 缺失或不匹配，请检查 Harness 配置。";
          } else {
            failure = en ? "The CLI did not return a complete reply. Check the native session." : "CLI 未返回完整回复，请检查原生会话。";
          }
        }
        const persistedMsg = syncInMemoryAgentMessage();
        const liveSess = sessionsMap.get(sessionRecord.id);

        if (liveSess) {
          const completedAt = new Date().toISOString();
          if (succeeded && !externalId) liveSess.external_session_id = returnedId;
          liveSess.updated_at = completedAt;
          liveSess.running = false;
          await objectRuntime.appendSessionMessage(liveSess.id, persistedMsg);
          await objectRuntime.saveSessionMeta({
            id: liveSess.id,
            title: liveSess.title,
            workspace_id: liveSess.workspace_id,
            harness_id: liveSess.harness_id,
            external_session_id: liveSess.external_session_id,
            created_at: liveSess.created_at,
            updated_at: completedAt,
          });
        }

        runningTurns.delete(sessionRecord.id);
        if (!closed) {
          options.onTurnCompleted?.({
            session_id: sessionRecord.id,
            turn_id: turnId,
            message: persistedMsg,
            aborted: turnState.aborted,
            succeeded,
          });
          emitSessionsChanged();
        }

        resolveCompletion(persistedMsg);
      };

      child.once("error", (err) => {
        void finalizeTurn(null, err);
      });
      child.once("close", (code) => {
        void finalizeTurn(code);
      });

      return {
        session: {
          ...cloneSession(sessionRecord),
          running: true,
        },
        turn_id: turnId,
        user_message: userMessage,
        agent_message: placeholderAgentMessage,
        completion: donePromise,
      };
    }),

    async abortSession(sessionId: string): Promise<boolean> {
      const turn = runningTurns.get(sessionId);
      if (!turn) return false;
      await terminateRunningTurn(turn, true);
      return true;
    },

    async abortAllRunningTurns(): Promise<void> {
      const turns = Array.from(runningTurns.values());
      if (turns.length === 0) return;
      await Promise.allSettled(
        turns.map((turn) => terminateRunningTurn(turn, true))
      );
    },

    async reloadSessionsFromDisk(): Promise<void> {
      const diskSessions = await objectRuntime.loadAllSessions();
      sessionsMap.clear();
      for (const entry of diskSessions) {
        sessionsMap.set(entry.meta.id, {
          ...entry.meta,
          messages: entry.messages,
          running: runningTurns.has(entry.meta.id),
        });
      }
      emitSessionsChanged();
    },

    async handleHarnessInvoke(params: {
      authHeader: string | undefined;
      body: unknown;
    }): Promise<HarnessInvokeHttpResult> {
      const tokenCtx = resolveTokenContext(params.authHeader);
      if (!tokenCtx) {
        return {
          httpStatus: 401,
          payload: {
            ok: false,
            error: {
              code: "Unauthorized",
              message: "Invalid, missing, or expired CRABUI_TOKEN",
            },
          },
        };
      }

      if (!params.body || typeof params.body !== "object") {
        return {
          httpStatus: 400,
          payload: {
            ok: false,
            error: {
              code: "InvalidArgs",
              message: "Request body must be a JSON object",
            },
          },
        };
      }

      const rawBody = params.body as {
        tool_name?: unknown;
        args?: unknown;
      };
      const toolName =
        typeof rawBody.tool_name === "string" ? rawBody.tool_name : "";
      const rawArgs =
        rawBody.args && typeof rawBody.args === "object"
          ? (rawBody.args as Record<string, unknown>)
          : {};

      const startedAt = Date.now();
      const writeAudit = async (status: "ok" | "error", errorCode?: string) => {
        await objectRuntime
          .appendToolAuditLog({
            callerKind: "harness",
            callerId: tokenCtx.harnessId,
            entry: {
              session_id: tokenCtx.sessionId,
              turn_id: tokenCtx.turnId,
              tool_name: toolName,
              args: rawArgs,
              status,
              ...(errorCode ? { error_code: errorCode } : {}),
              duration_ms: Date.now() - startedAt,
            },
          })
          .catch(() => undefined);
      };

      if (toolName === "SendFiles") {
        if (
          !Array.isArray(rawArgs.paths) ||
          rawArgs.paths.length === 0 ||
          !rawArgs.paths.every((p) => typeof p === "string" && p.length > 0)
        ) {
          await writeAudit("error", "InvalidArgs");
          return {
            httpStatus: 400,
            payload: {
              ok: false,
              error: {
                code: "InvalidArgs",
                message: "SendFiles requires a non-empty paths string array",
              },
            },
          };
        }

        const delivered: MessageArtifact[] = [];
        try {
          for (const hostPath of rawArgs.paths as string[]) {
            const resolved =
              await objectRuntime.resolveHostPathToWorkspaceRelPath(hostPath);
            const dirPath = resolved.entry.isDirectory
              ? resolved.relPath
              : resolved.relPath.split("/").slice(0, -1).join("/");
            const dirLabel = dirPath.replace(/^workspaces\//, "");
            delivered.push({
              path: resolved.relPath,
              dir_path: dirPath,
              name: resolved.entry.displayName,
              dir_label: dirLabel,
              kind: resolved.entry.visualKind,
            });
          }
        } catch (err) {
          const code =
            err instanceof PathOutOfBoundsError
              ? "PathOutOfBounds"
              : (err as { name?: string }).name ?? "PathOutOfBounds";
          await writeAudit("error", code);
          return {
            httpStatus: code === "PathOutOfBounds" ? 403 : 400,
            payload: {
              ok: false,
              error: {
                code,
                message: err instanceof Error ? err.message : String(err),
              },
            },
          };
        }

        const runningTurn = runningTurns.get(tokenCtx.sessionId);
        if (runningTurn && runningTurn.turnId === tokenCtx.turnId) {
          const existingPaths = new Set(
            runningTurn.artifacts.map((a) => a.path)
          );
          for (const item of delivered) {
            if (!existingPaths.has(item.path)) {
              existingPaths.add(item.path);
              runningTurn.artifacts.push(item);
            }
          }
          const liveSess = sessionsMap.get(tokenCtx.sessionId);
          if (liveSess) {
            liveSess.messages = liveSess.messages.map((m) =>
              m.id === tokenCtx.agentMessageId
                ? {
                    ...m,
                    artifacts: runningTurn.artifacts.map((a) => ({ ...a })),
                  }
                : m
            );
          }
          if (!closed) {
            options.onArtifactsDelivered?.({
              session_id: tokenCtx.sessionId,
              turn_id: tokenCtx.turnId,
              message_id: tokenCtx.agentMessageId,
              artifacts: runningTurn.artifacts.map((a) => ({ ...a })),
            });
          }
        }

        await writeAudit("ok");
        return {
          httpStatus: 200,
          payload: {
            ok: true,
            result: {
              artifacts: delivered,
            },
          },
        };
      }

      if (toolName === "SendNotification") {
        const title =
          typeof rawArgs.title === "string" ? rawArgs.title.trim() : "";
        const detail =
          typeof rawArgs.detail === "string" ? rawArgs.detail : "";
        if (!title) {
          await writeAudit("error", "InvalidArgs");
          return {
            httpStatus: 400,
            payload: {
              ok: false,
              error: {
                code: "InvalidArgs",
                message: "SendNotification requires a non-empty title",
              },
            },
          };
        }

        const targetAppId =
          typeof rawArgs.target_app_id === "string" &&
          rawArgs.target_app_id.trim()
            ? rawArgs.target_app_id.trim()
            : undefined;

        let normalizedTarget: WindowTarget | undefined;
        if (rawArgs.target !== undefined) {
          if (!rawArgs.target || typeof rawArgs.target !== "object") {
            await writeAudit("error", "InvalidArgs");
            return {
              httpStatus: 400,
              payload: {
                ok: false,
                error: {
                  code: "InvalidArgs",
                  message: "target must be an object",
                },
              },
            };
          }
          const tObj = rawArgs.target as {
            path?: unknown;
            params?: unknown;
          };
          let relTargetPath: string | undefined;
          if (tObj.path !== undefined) {
            if (typeof tObj.path !== "string" || !tObj.path) {
              await writeAudit("error", "PathOutOfBounds");
              return {
                httpStatus: 403,
                payload: {
                  ok: false,
                  error: {
                    code: "PathOutOfBounds",
                    message: "target.path must be a non-empty host absolute path",
                  },
                },
              };
            }
            try {
              const resolved =
                await objectRuntime.resolveHostPathToWorkspaceRelPath(
                  tObj.path
                );
              relTargetPath = resolved.relPath;
            } catch (err) {
              await writeAudit("error", "PathOutOfBounds");
              return {
                httpStatus: 403,
                payload: {
                  ok: false,
                  error: {
                    code: "PathOutOfBounds",
                    message: err instanceof Error ? err.message : String(err),
                  },
                },
              };
            }
          }

          const targetParams =
            tObj.params &&
            typeof tObj.params === "object" &&
            !Array.isArray(tObj.params)
              ? (tObj.params as Record<string, unknown>)
              : undefined;

          if (relTargetPath || targetParams) {
            normalizedTarget = {
              ...(relTargetPath ? { path: relTargetPath } : {}),
              ...(targetParams ? { params: targetParams } : {}),
            };
          }
        }

        const notification = await objectRuntime.createNotification({
          sender_app_id: "agent-chat",
          source: {
            harness_id: tokenCtx.harnessId,
            session_id: tokenCtx.sessionId,
          },
          ...(targetAppId ? { target_app_id: targetAppId } : {}),
          title,
          detail,
          ...(normalizedTarget ? { target: normalizedTarget } : {}),
        });
        const notifications = await objectRuntime.listNotifications();
        if (!closed) {
          options.onNotificationsPushed?.({
            notification,
            notifications,
          });
        }

        await writeAudit("ok");
        return {
          httpStatus: 200,
          payload: {
            ok: true,
            result: {
              notification,
            },
          },
        };
      }

      if (
        toolName === "ListApps" ||
        toolName === "ListAppWindows" ||
        toolName === "OpenAppWindow" ||
        toolName === "CallAppTool" ||
        toolName === "CloseAppWindow"
      ) {
        if (!appCollabHandlers) {
          await writeAudit("error", "RemoteError");
          return {
            httpStatus: 503,
            payload: {
              ok: false,
              error: {
                code: "RemoteError",
                message: "App runtime collaboration bridge is unavailable",
              },
            },
          };
        }

        try {
          let result: unknown;
          if (toolName === "ListApps") {
            result = await appCollabHandlers.listApps(rawArgs);
          } else if (toolName === "ListAppWindows") {
            result = await appCollabHandlers.listAppWindows(rawArgs);
          } else if (toolName === "OpenAppWindow") {
            result = await appCollabHandlers.openAppWindow(rawArgs);
          } else if (toolName === "CallAppTool") {
            result = await appCollabHandlers.callAppTool(
              rawArgs,
              tokenCtx.harnessName
            );
          } else {
            result = await appCollabHandlers.closeAppWindow(rawArgs);
          }

          await writeAudit("ok");
          return {
            httpStatus: 200,
            payload: {
              ok: true,
              result,
            },
          };
        } catch (err) {
          const rawCode =
            err instanceof PathOutOfBoundsError
              ? "PathOutOfBounds"
              : (err as { code?: unknown; name?: unknown }).code &&
                  typeof (err as { code?: unknown }).code === "string"
                ? ((err as { code: string }).code)
                : err instanceof Error && err.name && err.name !== "Error"
                  ? err.name
                  : "AppExecutionError";
          await writeAudit("error", rawCode);
          const status =
            rawCode === "PathOutOfBounds" || rawCode === "PermissionDenied"
              ? 403
              : rawCode === "NotFound" || rawCode === "UnknownTool"
                ? 404
                : rawCode === "Timeout"
                  ? 504
                  : rawCode === "AppExecutionError"
                    ? 500
                    : 400;
          return {
            httpStatus: status,
            payload: {
              ok: false,
              error: {
                code: rawCode,
                message: err instanceof Error ? err.message : String(err),
              },
            },
          };
        }
      }

      await writeAudit("error", "UnsupportedTool");
      return {
        httpStatus: 400,
        payload: {
          ok: false,
          error: {
            code: "UnsupportedTool",
            message: `Unsupported harness collaboration tool: ${toolName}`,
          },
        },
      };
    },

    async close(): Promise<void> {
      closed = true;
      activeTokens.clear();
      if (unsubscribeHarnesses) {
        unsubscribeHarnesses();
        unsubscribeHarnesses = null;
      }
      const turns = Array.from(runningTurns.values());
      await Promise.allSettled(
        turns.map((turn) => terminateRunningTurn(turn, true))
      );
      runningTurns.clear();
    },
  };
}
