import crypto from "node:crypto";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { StringDecoder } from "node:string_decoder";
// ssh2 为动态导出 CommonJS 包，原生 Node ESM 无法静态解析具名导出，必须走 default import
import ssh2Pkg, {
  type Client as SshClient,
  type ClientChannel,
  type ConnectConfig,
  type FileEntry,
  type SFTPWrapper,
  type Stats,
} from "ssh2";
import type { ObjectRuntime } from "../object-runtime/index";

export type SshErrorCode =
  | "InvalidArgs"
  | "NotFound"
  | "AlreadyExists"
  | "PermissionDenied"
  | "PathOutOfBounds"
  | "Timeout"
  | "RemoteError";

export class SshRuntimeError extends Error {
  readonly code: SshErrorCode;

  constructor(code: SshErrorCode, message: string) {
    super(message);
    this.name = code;
    this.code = code;
  }
}

const MAX_SHELL_BUFFER_CHARS = 4 * 1024 * 1024;
const SFTP_NO_SUCH_FILE = 2;
const SFTP_PERMISSION_DENIED = 3;

interface SshShellChunk {
  start: number;
  text: string;
}

interface SshShellRecord {
  shellId: string;
  connectionId: string;
  appId: string;
  windowId: string;
  runId: string;
  stream: ClientChannel;
  cols: number;
  rows: number;
  decoder: StringDecoder;
  chunks: SshShellChunk[];
  baseOffset: number;
  totalLength: number;
  lastConsumedOffset: number;
  closed: boolean;
  waiters: Set<() => void>;
}

interface SshConnectionRecord {
  connectionId: string;
  appId: string;
  windowId: string;
  runId: string;
  host: string;
  port: number;
  user: string;
  defaultWorkdir?: string;
  client: SshClient;
  sftpPromise: Promise<SFTPWrapper> | null;
  shellIds: Set<string>;
  closed: boolean;
}

export interface ConnectSshParams {
  appId: string;
  windowId: string;
  runId: string;
  host: string;
  port?: number;
  user: string;
  auth:
    | { kind: "password"; password: string }
    | {
        kind: "private_key";
        privateKeyContent: string;
        passphrase?: string;
      };
  defaultWorkdir?: string;
  connectTimeoutMs: number;
  signal: AbortSignal;
}

export interface SshRuntimeOptions {
  objectRuntime: ObjectRuntime;
}

export interface SshRuntime {
  notifyWindowRun(appId: string, windowId: string, runId: string): void;
  closeByWindow(windowId: string): void;
  closeByApp(appId: string): void;
  closeAll(): Promise<void>;
  getActiveConnectionCount(): number;
  getActiveShellCount(): number;

  connect(params: ConnectSshParams): Promise<{
    connection_id: string;
    host: string;
    port: number;
    user: string;
  }>;
  disconnect(params: {
    appId: string;
    windowId: string;
    runId?: string;
    connectionId: string;
  }): Promise<{
    connection_id: string;
    disconnected: boolean;
  }>;
  execCommand(params: {
    appId: string;
    windowId: string;
    runId?: string;
    connectionId: string;
    command: string;
    cwd?: string;
    signal: AbortSignal;
  }): Promise<{
    stdout: string;
    stderr: string;
    exit_code: number;
  }>;
  openShell(params: {
    appId: string;
    windowId: string;
    runId?: string;
    connectionId: string;
    cols?: number;
    rows?: number;
    signal: AbortSignal;
  }): Promise<{
    shell_id: string;
    cols: number;
    rows: number;
  }>;
  writeShell(params: {
    appId: string;
    windowId: string;
    runId?: string;
    shellId: string;
    data: string;
  }): Promise<{
    shell_id: string;
    bytes_written: number;
  }>;
  readShell(params: {
    appId: string;
    windowId: string;
    runId?: string;
    shellId: string;
    offset?: number;
    waitMs: number;
    signal: AbortSignal;
  }): Promise<{
    data: string;
    next_offset: number;
    closed: boolean;
  }>;
  resizeShell(params: {
    appId: string;
    windowId: string;
    runId?: string;
    shellId: string;
    cols: number;
    rows: number;
  }): Promise<{
    shell_id: string;
    cols: number;
    rows: number;
  }>;
  closeShell(params: {
    appId: string;
    windowId: string;
    runId?: string;
    shellId: string;
  }): Promise<{
    shell_id: string;
    closed: true;
  }>;
  uploadFile(params: {
    appId: string;
    windowId: string;
    runId?: string;
    connectionId: string;
    normalizedLocalPath: string;
    remotePath: string;
    recursive?: boolean;
    overwrite?: boolean;
    createParents?: boolean;
    signal: AbortSignal;
  }): Promise<{
    local_path: string;
    remote_path: string;
    bytes_transferred: number;
  }>;
  downloadFile(params: {
    appId: string;
    windowId: string;
    runId?: string;
    connectionId: string;
    remotePath: string;
    normalizedLocalPath: string;
    recursive?: boolean;
    overwrite?: boolean;
    createParents?: boolean;
    ensureAppPrivateDir?: string;
    signal: AbortSignal;
  }): Promise<{
    remote_path: string;
    local_path: string;
    bytes_transferred: number;
  }>;
}

function shellQuotePosix(raw: string): string {
  return `'${raw.replace(/'/g, "'\\''")}'`;
}

function normalizeRemoteAbsolutePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || !trimmed.startsWith("/")) {
    throw new SshRuntimeError(
      "InvalidArgs",
      `remote_path must be a POSIX absolute path starting with '/': ${rawPath}`
    );
  }
  const normalized = path.posix.normalize(trimmed);
  if (!normalized.startsWith("/")) {
    throw new SshRuntimeError("InvalidArgs", `Invalid remote_path: ${rawPath}`);
  }
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

function mapSftpError(err: unknown, fallbackMessage: string): SshRuntimeError {
  if (err instanceof SshRuntimeError) return err;
  const code =
    err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
  const msg = err instanceof Error ? err.message : fallbackMessage;
  if (code === SFTP_NO_SUCH_FILE) {
    return new SshRuntimeError("NotFound", msg);
  }
  if (code === SFTP_PERMISSION_DENIED) {
    return new SshRuntimeError("RemoteError", `Remote SFTP permission denied: ${msg}`);
  }
  return new SshRuntimeError("RemoteError", msg || fallbackMessage);
}

function sftpStatOrNull(
  sftp: SFTPWrapper,
  remotePath: string
): Promise<Stats | null> {
  return new Promise((resolve, reject) => {
    sftp.stat(remotePath, (err, stats) => {
      if (!err) {
        resolve(stats);
        return;
      }
      const errCode = (err as { code?: unknown }).code;
      if (errCode === SFTP_NO_SUCH_FILE) {
        resolve(null);
        return;
      }
      reject(mapSftpError(err, `Failed to stat remote path: ${remotePath}`));
    });
  });
}

function sftpMkdir(sftp: SFTPWrapper, remoteDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    sftp.mkdir(remoteDir, (err) => {
      if (!err) {
        resolve();
        return;
      }
      reject(mapSftpError(err, `Failed to create remote directory: ${remoteDir}`));
    });
  });
}

async function sftpMkdirp(sftp: SFTPWrapper, remoteDir: string): Promise<void> {
  const clean = normalizeRemoteAbsolutePath(remoteDir);
  if (clean === "/") return;
  const segments = clean.split("/").filter(Boolean);
  let cur = "";
  for (const seg of segments) {
    cur += `/${seg}`;
    const existing = await sftpStatOrNull(sftp, cur);
    if (existing) {
      if (!existing.isDirectory()) {
        throw new SshRuntimeError(
          "InvalidArgs",
          `Remote ancestor exists and is not a directory: ${cur}`
        );
      }
      continue;
    }
    await sftpMkdir(sftp, cur);
  }
}

function sftpUnlink(sftp: SFTPWrapper, remoteFile: string): Promise<void> {
  return new Promise((resolve, reject) => {
    sftp.unlink(remoteFile, (err) => {
      if (!err) {
        resolve();
        return;
      }
      reject(mapSftpError(err, `Failed to unlink remote file: ${remoteFile}`));
    });
  });
}

function sftpReaddir(
  sftp: SFTPWrapper,
  remoteDir: string
): Promise<FileEntry[]> {
  return new Promise((resolve, reject) => {
    sftp.readdir(remoteDir, (err, list) => {
      if (!err) {
        resolve(list ?? []);
        return;
      }
      reject(mapSftpError(err, `Failed to read remote directory: ${remoteDir}`));
    });
  });
}

export function createSshRuntime(options: SshRuntimeOptions): SshRuntime {
  const { objectRuntime } = options;

  const connections = new Map<string, SshConnectionRecord>();
  const shells = new Map<string, SshShellRecord>();
  const latestWindowRun = new Map<string, string>();
  const closedConnOwners = new Map<string, string>();
  const closedShellOwners = new Map<string, string>();

  function ownerKey(appId: string, windowId: string): string {
    return `${appId}::${windowId}`;
  }

  function wakeShellWaiters(shell: SshShellRecord): void {
    if (shell.waiters.size === 0) return;
    const pending = Array.from(shell.waiters);
    shell.waiters.clear();
    for (const wake of pending) {
      wake();
    }
  }

  function appendShellOutput(shell: SshShellRecord, text: string): void {
    if (!text) return;
    shell.chunks.push({
      start: shell.totalLength,
      text,
    });
    shell.totalLength += text.length;

    while (
      shell.chunks.length > 1 &&
      shell.totalLength - shell.baseOffset > MAX_SHELL_BUFFER_CHARS
    ) {
      const dropped = shell.chunks.shift();
      if (dropped) {
        shell.baseOffset = dropped.start + dropped.text.length;
      }
    }
    wakeShellWaiters(shell);
  }

  function sliceShellOutput(shell: SshShellRecord, fromOffset: number): string {
    if (fromOffset >= shell.totalLength || shell.chunks.length === 0) {
      return "";
    }
    const parts: string[] = [];
    for (const chunk of shell.chunks) {
      const chunkEnd = chunk.start + chunk.text.length;
      if (chunkEnd <= fromOffset) continue;
      if (chunk.start >= fromOffset) {
        parts.push(chunk.text);
      } else {
        parts.push(chunk.text.slice(fromOffset - chunk.start));
      }
    }
    return parts.join("");
  }

  function markShellStreamClosed(shell: SshShellRecord): void {
    if (shell.closed) return;
    const flushed = shell.decoder.end();
    if (flushed) {
      shell.chunks.push({
        start: shell.totalLength,
        text: flushed,
      });
      shell.totalLength += flushed.length;
    }
    shell.closed = true;
    wakeShellWaiters(shell);
  }

  function destroyShellRecord(shellId: string): void {
    const shell = shells.get(shellId);
    if (!shell) return;
    shells.delete(shellId);
    closedShellOwners.set(shellId, ownerKey(shell.appId, shell.windowId));
    const parent = connections.get(shell.connectionId);
    parent?.shellIds.delete(shellId);
    markShellStreamClosed(shell);
    try {
      shell.stream.end();
    } catch {
      // channel already closed
    }
    try {
      shell.stream.close();
    } catch {
      // channel already closed
    }
    try {
      shell.stream.destroy();
    } catch {
      // channel already destroyed
    }
  }

  function destroyConnectionRecord(connectionId: string): void {
    const conn = connections.get(connectionId);
    if (!conn) return;
    connections.delete(connectionId);
    conn.closed = true;
    closedConnOwners.set(connectionId, ownerKey(conn.appId, conn.windowId));

    for (const shellId of Array.from(conn.shellIds)) {
      destroyShellRecord(shellId);
    }
    conn.shellIds.clear();

    try {
      conn.client.end();
    } catch {
      // socket already ended
    }
    try {
      conn.client.destroy();
    } catch {
      // socket already destroyed
    }
  }

  function enforceWindowRunConsistency(
    appId: string,
    windowId: string,
    runId?: string
  ): void {
    if (!runId) return;
    const prevRun = latestWindowRun.get(windowId);
    if (prevRun && prevRun !== runId) {
      for (const [cid, conn] of Array.from(connections.entries())) {
        if (conn.windowId === windowId && conn.runId !== runId) {
          destroyConnectionRecord(cid);
        }
      }
      for (const [sid, sh] of Array.from(shells.entries())) {
        if (sh.windowId === windowId && sh.runId !== runId) {
          destroyShellRecord(sid);
        }
      }
    }
    latestWindowRun.set(windowId, runId);
    void appId;
  }

  function requireOwnedConnection(
    appId: string,
    windowId: string,
    runId: string | undefined,
    connectionId: string
  ): SshConnectionRecord {
    enforceWindowRunConsistency(appId, windowId, runId);
    const conn = connections.get(connectionId);
    if (
      !conn ||
      conn.closed ||
      conn.appId !== appId ||
      conn.windowId !== windowId ||
      (runId && conn.runId !== runId)
    ) {
      throw new SshRuntimeError(
        "NotFound",
        `Active SSH connection not found: ${connectionId}`
      );
    }
    return conn;
  }

  function requireOwnedShell(
    appId: string,
    windowId: string,
    runId: string | undefined,
    shellId: string
  ): SshShellRecord {
    enforceWindowRunConsistency(appId, windowId, runId);
    const shell = shells.get(shellId);
    if (
      !shell ||
      shell.appId !== appId ||
      shell.windowId !== windowId ||
      (runId && shell.runId !== runId)
    ) {
      throw new SshRuntimeError(
        "NotFound",
        `Active SSH PTY shell not found: ${shellId}`
      );
    }
    return shell;
  }

  async function getSftpForConnection(
    conn: SshConnectionRecord,
    signal: AbortSignal
  ): Promise<SFTPWrapper> {
    if (!conn.sftpPromise) {
      conn.sftpPromise = new Promise<SFTPWrapper>((resolve, reject) => {
        conn.client.sftp((err, sftp) => {
          if (err || !sftp) {
            conn.sftpPromise = null;
            reject(
              new SshRuntimeError(
                "RemoteError",
                `Failed to initialize SFTP subsystem: ${err ? err.message : "unknown error"}`
              )
            );
            return;
          }
          sftp.on("close", () => {
            conn.sftpPromise = null;
          });
          resolve(sftp);
        });
      });
    }

    if (signal.aborted) {
      throw new SshRuntimeError("Timeout", "SFTP session request timed out");
    }

    return conn.sftpPromise;
  }

  return {
    notifyWindowRun(appId: string, windowId: string, runId: string): void {
      enforceWindowRunConsistency(appId, windowId, runId);
    },

    closeByWindow(windowId: string): void {
      latestWindowRun.delete(windowId);
      for (const [cid, conn] of Array.from(connections.entries())) {
        if (conn.windowId === windowId) {
          destroyConnectionRecord(cid);
        }
      }
      for (const [sid, sh] of Array.from(shells.entries())) {
        if (sh.windowId === windowId) {
          destroyShellRecord(sid);
        }
      }
    },

    closeByApp(appId: string): void {
      for (const [cid, conn] of Array.from(connections.entries())) {
        if (conn.appId === appId) {
          destroyConnectionRecord(cid);
        }
      }
      for (const [sid, sh] of Array.from(shells.entries())) {
        if (sh.appId === appId) {
          destroyShellRecord(sid);
        }
      }
    },

    async closeAll(): Promise<void> {
      latestWindowRun.clear();
      for (const cid of Array.from(connections.keys())) {
        destroyConnectionRecord(cid);
      }
      for (const sid of Array.from(shells.keys())) {
        destroyShellRecord(sid);
      }
    },

    getActiveConnectionCount(): number {
      return connections.size;
    },

    getActiveShellCount(): number {
      return shells.size;
    },

    async connect(params: ConnectSshParams) {
      const {
        appId,
        windowId,
        runId,
        host,
        port = 22,
        user,
        auth,
        defaultWorkdir,
        connectTimeoutMs,
        signal,
      } = params;

      enforceWindowRunConsistency(appId, windowId, runId);

      if (signal.aborted) {
        throw new SshRuntimeError("Timeout", "SSH connection aborted by timeout");
      }

      const client = new ssh2Pkg.Client();
      const connectConfig: ConnectConfig = {
        host,
        port,
        username: user,
        readyTimeout: connectTimeoutMs,
        keepaliveInterval: 15_000,
      };

      if (auth.kind === "password") {
        connectConfig.password = auth.password;
      } else {
        connectConfig.privateKey = auth.privateKeyContent;
        if (auth.passphrase !== undefined) {
          connectConfig.passphrase = auth.passphrase;
        }
      }

      await new Promise<void>((resolve, reject) => {
        let settled = false;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanupHandshake();
          try {
            client.destroy();
          } catch {
            // ignore
          }
          reject(
            new SshRuntimeError(
              "Timeout",
              `SSH handshake with ${host}:${port} timed out`
            )
          );
        }, connectTimeoutMs);

        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanupHandshake();
          try {
            client.destroy();
          } catch {
            // ignore
          }
          reject(new SshRuntimeError("Timeout", "SSH connection timed out"));
        };

        const onReady = () => {
          if (settled) return;
          settled = true;
          cleanupHandshake();
          resolve();
        };

        const onError = (err: Error) => {
          if (settled) return;
          settled = true;
          cleanupHandshake();
          try {
            client.destroy();
          } catch {
            // ignore
          }
          const isTimeout =
            /timed out/i.test(err.message) || signal.aborted;
          reject(
            new SshRuntimeError(
              isTimeout ? "Timeout" : "RemoteError",
              `SSH connection failed: ${err.message}`
            )
          );
        };

        const onClose = () => {
          if (settled) return;
          settled = true;
          cleanupHandshake();
          reject(
            new SshRuntimeError(
              "RemoteError",
              `SSH connection closed before handshake completed (${host}:${port})`
            )
          );
        };

        function cleanupHandshake() {
          clearTimeout(timer);
          signal.removeEventListener("abort", onAbort);
          client.off("ready", onReady);
          client.off("error", onError);
          client.off("close", onClose);
        }

        signal.addEventListener("abort", onAbort, { once: true });
        client.once("ready", onReady);
        client.once("error", onError);
        client.once("close", onClose);

        try {
          client.connect(connectConfig);
        } catch (err) {
          if (!settled) {
            settled = true;
            cleanupHandshake();
            reject(
              new SshRuntimeError(
                "RemoteError",
                `SSH client failed to initiate connection: ${err instanceof Error ? err.message : String(err)}`
              )
            );
          }
        }
      });

      if (
        latestWindowRun.has(windowId) &&
        latestWindowRun.get(windowId) !== runId
      ) {
        try {
          client.destroy();
        } catch {
          // ignore
        }
        throw new SshRuntimeError(
          "RemoteError",
          "Window reloaded while SSH connection was establishing"
        );
      }

      const connectionId = `ssh-conn-${crypto.randomUUID()}`;
      const record: SshConnectionRecord = {
        connectionId,
        appId,
        windowId,
        runId,
        host,
        port,
        user,
        defaultWorkdir,
        client,
        sftpPromise: null,
        shellIds: new Set(),
        closed: false,
      };

      connections.set(connectionId, record);

      client.on("error", () => {
        destroyConnectionRecord(connectionId);
      });
      client.on("close", () => {
        if (connections.has(connectionId)) {
          connections.delete(connectionId);
          record.closed = true;
          closedConnOwners.set(connectionId, ownerKey(appId, windowId));
          for (const sid of Array.from(record.shellIds)) {
            const sh = shells.get(sid);
            if (sh) {
              markShellStreamClosed(sh);
            }
          }
        }
      });

      return {
        connection_id: connectionId,
        host,
        port,
        user,
      };
    },

    async disconnect(params) {
      const { appId, windowId, runId, connectionId } = params;
      enforceWindowRunConsistency(appId, windowId, runId);

      const active = connections.get(connectionId);
      if (active) {
        if (active.appId !== appId || active.windowId !== windowId) {
          throw new SshRuntimeError(
            "NotFound",
            `SSH connection not found: ${connectionId}`
          );
        }
        destroyConnectionRecord(connectionId);
        return {
          connection_id: connectionId,
          disconnected: true,
        };
      }

      if (closedConnOwners.get(connectionId) === ownerKey(appId, windowId)) {
        return {
          connection_id: connectionId,
          disconnected: true,
        };
      }

      return {
        connection_id: connectionId,
        disconnected: false,
      };
    },

    async execCommand(params) {
      const { appId, windowId, runId, connectionId, command, cwd, signal } =
        params;
      const conn = requireOwnedConnection(appId, windowId, runId, connectionId);

      const effectiveCwd = cwd ?? conn.defaultWorkdir;
      const fullCommand = effectiveCwd
        ? `cd -- ${shellQuotePosix(effectiveCwd)} && (\n${command}\n)`
        : command;

      return new Promise<{
        stdout: string;
        stderr: string;
        exit_code: number;
      }>((resolve, reject) => {
        if (signal.aborted) {
          reject(new SshRuntimeError("Timeout", "SSH command timed out"));
          return;
        }

        let settled = false;
        let activeChannel: ClientChannel | null = null;

        const onAbort = () => {
          if (settled) return;
          settled = true;
          if (activeChannel) {
            try {
              activeChannel.signal("KILL");
            } catch {
              // optional SSH signal extension
            }
            try {
              activeChannel.close();
            } catch {
              // ignore
            }
            try {
              activeChannel.destroy();
            } catch {
              // ignore
            }
          }
          reject(
            new SshRuntimeError(
              "Timeout",
              "ExecSshCommand exceeded timeout and remote channel was terminated"
            )
          );
        };

        signal.addEventListener("abort", onAbort, { once: true });

        conn.client.exec(fullCommand, (err, stream) => {
          if (err || !stream) {
            if (!settled) {
              settled = true;
              signal.removeEventListener("abort", onAbort);
              reject(
                new SshRuntimeError(
                  "RemoteError",
                  `Failed to start remote SSH command: ${err ? err.message : "no channel"}`
                )
              );
            }
            return;
          }

          if (settled) {
            try {
              stream.close();
              stream.destroy();
            } catch {
              // ignore
            }
            return;
          }

          activeChannel = stream;
          const stdoutChunks: Buffer[] = [];
          const stderrChunks: Buffer[] = [];
          let exitCode: number | null = null;
          let exitSignal: string | null = null;

          stream.on("data", (chunk: Buffer) => {
            stdoutChunks.push(
              Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            );
          });
          stream.stderr.on("data", (chunk: Buffer) => {
            stderrChunks.push(
              Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            );
          });

          // ssh2 v1.x 在 exit 事件传递退出码而在 close 事件才排空全部 stdout/stderr，必须分别捕获并在 close 时结算
          stream.on("exit", (code: number | null, sig?: string) => {
            if (typeof code === "number") {
              exitCode = code;
            }
            if (sig) {
              exitSignal = sig;
            }
          });

          stream.on("error", (chanErr: Error) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener("abort", onAbort);
            reject(
              new SshRuntimeError(
                "RemoteError",
                `SSH command channel error: ${chanErr.message}`
              )
            );
          });

          stream.on("close", (closeCode?: number | null) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener("abort", onAbort);
            const finalCode =
              exitCode !== null
                ? exitCode
                : typeof closeCode === "number"
                  ? closeCode
                  : exitSignal
                    ? 128
                    : 0;
            resolve({
              stdout: Buffer.concat(stdoutChunks).toString("utf8"),
              stderr: Buffer.concat(stderrChunks).toString("utf8"),
              exit_code: finalCode,
            });
          });
        });
      });
    },

    async openShell(params) {
      const {
        appId,
        windowId,
        runId,
        connectionId,
        cols = 80,
        rows = 24,
        signal,
      } = params;
      const conn = requireOwnedConnection(appId, windowId, runId, connectionId);

      const stream = await new Promise<ClientChannel>((resolve, reject) => {
        if (signal.aborted) {
          reject(new SshRuntimeError("Timeout", "OpenSshShell timed out"));
          return;
        }
        conn.client.shell(
          { term: "xterm-256color", cols, rows },
          (err, channel) => {
            if (err || !channel) {
              reject(
                new SshRuntimeError(
                  "RemoteError",
                  `Failed to open SSH PTY shell: ${err ? err.message : "no channel"}`
                )
              );
              return;
            }
            resolve(channel);
          }
        );
      });

      const shellId = `ssh-shell-${crypto.randomUUID()}`;
      const shellRecord: SshShellRecord = {
        shellId,
        connectionId,
        appId,
        windowId,
        runId: conn.runId,
        stream,
        cols,
        rows,
        decoder: new StringDecoder("utf8"),
        chunks: [],
        baseOffset: 0,
        totalLength: 0,
        lastConsumedOffset: 0,
        closed: false,
        waiters: new Set(),
      };

      const onData = (chunk: Buffer) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const decoded = shellRecord.decoder.write(buf);
        if (decoded) {
          appendShellOutput(shellRecord, decoded);
        }
      };

      stream.on("data", onData);
      stream.stderr.on("data", onData);
      stream.on("close", () => {
        markShellStreamClosed(shellRecord);
      });
      stream.on("end", () => {
        markShellStreamClosed(shellRecord);
      });
      stream.on("error", () => {
        markShellStreamClosed(shellRecord);
      });

      shells.set(shellId, shellRecord);
      conn.shellIds.add(shellId);

      return {
        shell_id: shellId,
        cols,
        rows,
      };
    },

    async writeShell(params) {
      const { appId, windowId, runId, shellId, data } = params;
      const shell = requireOwnedShell(appId, windowId, runId, shellId);
      if (shell.closed) {
        throw new SshRuntimeError("RemoteError", "SSH PTY shell is already closed");
      }

      const payload = Buffer.from(data, "utf8");
      await new Promise<void>((resolve, reject) => {
        shell.stream.write(payload, (err?: Error | null) => {
          if (err) {
            reject(
              new SshRuntimeError(
                "RemoteError",
                `Failed writing to SSH PTY shell: ${err.message}`
              )
            );
            return;
          }
          resolve();
        });
      });

      return {
        shell_id: shellId,
        bytes_written: payload.byteLength,
      };
    },

    async readShell(params) {
      const { appId, windowId, runId, shellId, offset, waitMs, signal } =
        params;
      const shell = requireOwnedShell(appId, windowId, runId, shellId);

      const targetOffset =
        offset !== undefined
          ? Math.max(shell.baseOffset, offset)
          : Math.max(shell.baseOffset, shell.lastConsumedOffset);

      if (shell.totalLength <= targetOffset && !shell.closed && waitMs > 0) {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            shell.waiters.delete(finish);
            signal.removeEventListener("abort", finish);
            resolve();
          };
          const timer = setTimeout(finish, waitMs);
          if (signal.aborted) {
            finish();
            return;
          }
          shell.waiters.add(finish);
          signal.addEventListener("abort", finish, { once: true });
        });
      }

      const data = sliceShellOutput(shell, targetOffset);
      const nextOffset = Math.max(targetOffset, shell.totalLength);
      shell.lastConsumedOffset = Math.max(shell.lastConsumedOffset, nextOffset);

      return {
        data,
        next_offset: nextOffset,
        closed: shell.closed,
      };
    },

    async resizeShell(params) {
      const { appId, windowId, runId, shellId, cols, rows } = params;
      const shell = requireOwnedShell(appId, windowId, runId, shellId);
      if (shell.closed) {
        throw new SshRuntimeError("RemoteError", "SSH PTY shell is already closed");
      }

      // ssh2 ClientChannel.setWindow 参数顺序为 (rows, cols, height, width)，与常规 (cols, rows) 相反
      shell.stream.setWindow(rows, cols, 0, 0);
      shell.cols = cols;
      shell.rows = rows;

      return {
        shell_id: shellId,
        cols,
        rows,
      };
    },

    async closeShell(params) {
      const { appId, windowId, runId, shellId } = params;
      enforceWindowRunConsistency(appId, windowId, runId);

      const active = shells.get(shellId);
      if (active) {
        if (active.appId !== appId || active.windowId !== windowId) {
          throw new SshRuntimeError(
            "NotFound",
            `SSH PTY shell not found: ${shellId}`
          );
        }
        destroyShellRecord(shellId);
        return {
          shell_id: shellId,
          closed: true,
        };
      }

      if (closedShellOwners.get(shellId) === ownerKey(appId, windowId)) {
        return {
          shell_id: shellId,
          closed: true,
        };
      }

      throw new SshRuntimeError("NotFound", `SSH PTY shell not found: ${shellId}`);
    },

    async uploadFile(params) {
      const {
        appId,
        windowId,
        runId,
        connectionId,
        normalizedLocalPath,
        remotePath,
        recursive = true,
        overwrite = false,
        createParents = false,
        signal,
      } = params;

      const conn = requireOwnedConnection(appId, windowId, runId, connectionId);
      const cleanRemote = normalizeRemoteAbsolutePath(remotePath);
      const localStat = await objectRuntime.toolStatPath(normalizedLocalPath);
      const sftp = await getSftpForConnection(conn, signal);

      let bytesTransferred = 0;

      const uploadSingleFile = async (
        localRel: string,
        destRemote: string,
        allowCreateParents: boolean
      ): Promise<void> => {
        const remoteParent = path.posix.dirname(destRemote);
        const parentStat = await sftpStatOrNull(sftp, remoteParent);
        if (!parentStat) {
          if (!allowCreateParents) {
            throw new SshRuntimeError(
              "NotFound",
              `Remote parent directory does not exist: ${remoteParent}`
            );
          }
          await sftpMkdirp(sftp, remoteParent);
        } else if (!parentStat.isDirectory()) {
          throw new SshRuntimeError(
            "InvalidArgs",
            `Remote parent path is not a directory: ${remoteParent}`
          );
        }

        const existingRemote = await sftpStatOrNull(sftp, destRemote);
        if (existingRemote) {
          if (existingRemote.isDirectory()) {
            throw new SshRuntimeError(
              "InvalidArgs",
              `Remote target is a directory: ${destRemote}`
            );
          }
          if (!overwrite) {
            throw new SshRuntimeError(
              "AlreadyExists",
              `Remote file already exists: ${destRemote}`
            );
          }
        }

        const srcStreamInfo = await objectRuntime.openFileReadStream(localRel);
        const remoteWrite = sftp.createWriteStream(destRemote);
        try {
          await pipeline(srcStreamInfo.createStream(), remoteWrite, { signal });
          bytesTransferred += srcStreamInfo.size;
        } catch (err) {
          if (signal.aborted) {
            throw new SshRuntimeError("Timeout", "UploadSshFile timed out");
          }
          throw mapSftpError(err, `Failed uploading to ${destRemote}`);
        }
      };

      if (!localStat.is_directory) {
        await uploadSingleFile(normalizedLocalPath, cleanRemote, createParents);
        return {
          local_path: normalizedLocalPath,
          remote_path: cleanRemote,
          bytes_transferred: bytesTransferred,
        };
      }

      if (!recursive) {
        throw new SshRuntimeError(
          "InvalidArgs",
          "Uploading a directory requires recursive: true"
        );
      }

      const remoteParent = path.posix.dirname(cleanRemote);
      const parentStat = await sftpStatOrNull(sftp, remoteParent);
      if (!parentStat && !createParents) {
        throw new SshRuntimeError(
          "NotFound",
          `Remote parent directory does not exist: ${remoteParent}`
        );
      }

      const existingRoot = await sftpStatOrNull(sftp, cleanRemote);
      if (existingRoot) {
        if (!existingRoot.isDirectory()) {
          if (!overwrite) {
            throw new SshRuntimeError(
              "AlreadyExists",
              `Remote path already exists as a file: ${cleanRemote}`
            );
          }
          await sftpUnlink(sftp, cleanRemote);
          await sftpMkdirp(sftp, cleanRemote);
        } else if (!overwrite) {
          throw new SshRuntimeError(
            "AlreadyExists",
            `Remote directory already exists: ${cleanRemote}`
          );
        }
      } else {
        await sftpMkdirp(sftp, cleanRemote);
      }

      const listing = await objectRuntime.toolListDirectory({
        path: normalizedLocalPath,
        recursive: true,
        max_results: 10000,
      });

      for (const item of listing.entries) {
        const relSub = item.path.slice(normalizedLocalPath.length + 1);
        const childRemote = path.posix.join(cleanRemote, relSub);
        if (item.is_directory) {
          await sftpMkdirp(sftp, childRemote);
        } else {
          await uploadSingleFile(item.path, childRemote, true);
        }
      }

      return {
        local_path: normalizedLocalPath,
        remote_path: cleanRemote,
        bytes_transferred: bytesTransferred,
      };
    },

    async downloadFile(params) {
      const {
        appId,
        windowId,
        runId,
        connectionId,
        remotePath,
        normalizedLocalPath,
        recursive = true,
        overwrite = false,
        createParents = false,
        ensureAppPrivateDir,
        signal,
      } = params;

      const conn = requireOwnedConnection(appId, windowId, runId, connectionId);
      const cleanRemote = normalizeRemoteAbsolutePath(remotePath);
      const sftp = await getSftpForConnection(conn, signal);

      const remoteRootStat = await sftpStatOrNull(sftp, cleanRemote);
      if (!remoteRootStat) {
        throw new SshRuntimeError(
          "NotFound",
          `Remote path does not exist: ${cleanRemote}`
        );
      }

      let bytesTransferred = 0;

      const downloadSingleFile = async (
        srcRemote: string,
        destLocalRel: string,
        allowCreateParents: boolean
      ): Promise<void> => {
        const readStream = sftp.createReadStream(srcRemote);
        try {
          const written = await objectRuntime.writeFileFromStream({
            path: destLocalRel,
            stream: readStream,
            overwrite,
            create_parents: allowCreateParents,
            ensure_app_private_dir: ensureAppPrivateDir,
            signal,
          });
          bytesTransferred += written.bytes_written;
        } catch (err) {
          if ("destroy" in readStream && typeof readStream.destroy === "function") {
            readStream.destroy();
          }
          if (signal.aborted) {
            throw new SshRuntimeError("Timeout", "DownloadSshFile timed out");
          }
          if (
            err instanceof Error &&
            (err.name === "AlreadyExists" ||
              err.name === "NotFound" ||
              err.name === "InvalidArgs" ||
              err.name === "PermissionDenied" ||
              err.name === "PathOutOfBounds")
          ) {
            throw err;
          }
          throw mapSftpError(err, `Failed downloading ${srcRemote}`);
        }
      };

      if (remoteRootStat.isFile()) {
        await downloadSingleFile(cleanRemote, normalizedLocalPath, createParents);
        return {
          remote_path: cleanRemote,
          local_path: normalizedLocalPath,
          bytes_transferred: bytesTransferred,
        };
      }

      if (!remoteRootStat.isDirectory()) {
        throw new SshRuntimeError(
          "InvalidArgs",
          `Unsupported remote entry type at ${cleanRemote}`
        );
      }

      if (!recursive) {
        throw new SshRuntimeError(
          "InvalidArgs",
          "Downloading a directory requires recursive: true"
        );
      }

      let localRootExists = false;
      try {
        const existingLocal = await objectRuntime.toolStatPath(normalizedLocalPath);
        if (!existingLocal.is_directory) {
          throw new SshRuntimeError(
            "InvalidArgs",
            `Local destination exists and is a file: ${normalizedLocalPath}`
          );
        }
        if (!overwrite) {
          throw new SshRuntimeError(
            "AlreadyExists",
            `Local directory already exists: ${normalizedLocalPath}`
          );
        }
        localRootExists = true;
      } catch (err) {
        if (err instanceof SshRuntimeError) throw err;
        if (err instanceof Error && err.name !== "NotFound") throw err;
      }

      if (!localRootExists) {
        await objectRuntime.toolCreateDirectory({
          path: normalizedLocalPath,
          create_parents: createParents || Boolean(ensureAppPrivateDir),
        });
      }

      const walkRemoteDir = async (
        curRemoteDir: string,
        curLocalDir: string
      ): Promise<void> => {
        const entries = await sftpReaddir(sftp, curRemoteDir);
        for (const item of entries) {
          const name = item.filename;
          if (
            !name ||
            name === "." ||
            name === ".." ||
            name.includes("/") ||
            name.includes("\\") ||
            name.includes("\0")
          ) {
            continue;
          }
          const childRemote = path.posix.join(curRemoteDir, name);
          const childLocal = `${curLocalDir}/${name}`;
          const childStat = await sftpStatOrNull(sftp, childRemote);
          if (!childStat) continue;
          if (childStat.isDirectory()) {
            await objectRuntime.toolCreateDirectory({
              path: childLocal,
              create_parents: true,
            });
            await walkRemoteDir(childRemote, childLocal);
          } else if (childStat.isFile()) {
            await downloadSingleFile(childRemote, childLocal, true);
          }
        }
      };

      await walkRemoteDir(cleanRemote, normalizedLocalPath);

      return {
        remote_path: cleanRemote,
        local_path: normalizedLocalPath,
        bytes_transferred: bytesTransferred,
      };
    },
  };
}
