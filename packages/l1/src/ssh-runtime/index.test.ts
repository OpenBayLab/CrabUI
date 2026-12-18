import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ssh2Pkg, {
  type Attributes,
  type FileEntry,
  type ParsedKey,
  type Server,
  type SFTPWrapper,
} from "ssh2";
const { Server: SshServer, utils } = ssh2Pkg;
import { afterEach, describe, expect, it } from "vitest";
import {
  createObjectRuntime,
  type ObjectRuntime,
} from "../object-runtime/index";
import { createToolRuntime } from "../tool-runtime/index";
import { createSshRuntime, type SshRuntime } from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-ssh-runtime");
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;

interface VirtualSftpNode {
  kind: "dir" | "file";
  data: Buffer;
  mtimeSec: number;
}

function createInMemorySftpFs() {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const nodes = new Map<string, VirtualSftpNode>([
    ["/", { kind: "dir", data: Buffer.alloc(0), mtimeSec: nowSec() }],
    ["/remote", { kind: "dir", data: Buffer.alloc(0), mtimeSec: nowSec() }],
    [
      "/remote/seed.txt",
      {
        kind: "file",
        data: Buffer.from("Seeded from SSH SFTP server\n", "utf8"),
        mtimeSec: nowSec(),
      },
    ],
  ]);

  function norm(p: string): string {
    const clean = path.posix.normalize(p.startsWith("/") ? p : `/${p}`);
    return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
  }

  function makeAttrs(node: VirtualSftpNode): Attributes {
    return {
      mode: node.kind === "dir" ? S_IFDIR | 0o755 : S_IFREG | 0o644,
      uid: 1000,
      gid: 1000,
      size: node.data.byteLength,
      atime: node.mtimeSec,
      mtime: node.mtimeSec,
    };
  }

  return {
    nodes,
    norm,
    makeAttrs,
    attach(sftp: SFTPWrapper) {
      let nextHandleId = 1;
      const openFiles = new Map<string, string>();
      const openDirs = new Map<string, { dirPath: string; emitted: boolean }>();

      const allocHandle = (): { key: string; buf: Buffer } => {
        const key = `h-${nextHandleId++}`;
        return { key, buf: Buffer.from(key, "utf8") };
      };

      sftp.on("STAT", (reqId: number, targetPath: string) => {
        const node = nodes.get(norm(targetPath));
        if (!node) {
          sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
          return;
        }
        sftp.attrs(reqId, makeAttrs(node));
      });

      sftp.on("LSTAT", (reqId: number, targetPath: string) => {
        const node = nodes.get(norm(targetPath));
        if (!node) {
          sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
          return;
        }
        sftp.attrs(reqId, makeAttrs(node));
      });

      sftp.on("FSTAT", (reqId: number, handle: Buffer) => {
        const fileKey = openFiles.get(handle.toString("utf8"));
        const node = fileKey ? nodes.get(fileKey) : undefined;
        if (!node) {
          sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
          return;
        }
        sftp.attrs(reqId, makeAttrs(node));
      });

      sftp.on("MKDIR", (reqId: number, dirPath: string) => {
        const target = norm(dirPath);
        const parent = path.posix.dirname(target);
        const parentNode = nodes.get(parent);
        if (!parentNode || parentNode.kind !== "dir") {
          sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
          return;
        }
        if (nodes.has(target)) {
          sftp.status(reqId, utils.sftp.STATUS_CODE.FAILURE);
          return;
        }
        nodes.set(target, {
          kind: "dir",
          data: Buffer.alloc(0),
          mtimeSec: nowSec(),
        });
        sftp.status(reqId, utils.sftp.STATUS_CODE.OK);
      });

      sftp.on("REMOVE", (reqId: number, filePath: string) => {
        const target = norm(filePath);
        const existing = nodes.get(target);
        if (!existing || existing.kind === "dir") {
          sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
          return;
        }
        nodes.delete(target);
        sftp.status(reqId, utils.sftp.STATUS_CODE.OK);
      });

      sftp.on("OPEN", (reqId: number, filePath: string, flags: number) => {
        const target = norm(filePath);
        const parent = path.posix.dirname(target);
        const parentNode = nodes.get(parent);
        if (!parentNode || parentNode.kind !== "dir") {
          sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
          return;
        }

        let existing = nodes.get(target);
        const isCreate = (flags & utils.sftp.OPEN_MODE.CREAT) !== 0;
        const isTrunc = (flags & utils.sftp.OPEN_MODE.TRUNC) !== 0;
        const isExcl = (flags & utils.sftp.OPEN_MODE.EXCL) !== 0;

        if (existing && existing.kind === "dir") {
          sftp.status(reqId, utils.sftp.STATUS_CODE.FAILURE);
          return;
        }
        if (existing && isCreate && isExcl) {
          sftp.status(reqId, utils.sftp.STATUS_CODE.FAILURE);
          return;
        }
        if (!existing) {
          if (!isCreate) {
            sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
            return;
          }
          existing = {
            kind: "file",
            data: Buffer.alloc(0),
            mtimeSec: nowSec(),
          };
          nodes.set(target, existing);
        } else if (isTrunc) {
          existing.data = Buffer.alloc(0);
          existing.mtimeSec = nowSec();
        }

        const h = allocHandle();
        openFiles.set(h.key, target);
        sftp.handle(reqId, h.buf);
      });

      sftp.on(
        "READ",
        (reqId: number, handle: Buffer, offset: number, length: number) => {
          const target = openFiles.get(handle.toString("utf8"));
          const node = target ? nodes.get(target) : undefined;
          if (!node || node.kind !== "file") {
            sftp.status(reqId, utils.sftp.STATUS_CODE.FAILURE);
            return;
          }
          if (offset >= node.data.byteLength) {
            sftp.status(reqId, utils.sftp.STATUS_CODE.EOF);
            return;
          }
          const slice = node.data.subarray(
            offset,
            Math.min(node.data.byteLength, offset + length)
          );
          sftp.data(reqId, slice);
        }
      );

      sftp.on(
        "WRITE",
        (reqId: number, handle: Buffer, offset: number, chunk: Buffer) => {
          const target = openFiles.get(handle.toString("utf8"));
          const node = target ? nodes.get(target) : undefined;
          if (!node || node.kind !== "file") {
            sftp.status(reqId, utils.sftp.STATUS_CODE.FAILURE);
            return;
          }
          const end = offset + chunk.byteLength;
          if (end > node.data.byteLength) {
            const nextBuf = Buffer.alloc(end);
            node.data.copy(nextBuf, 0);
            node.data = nextBuf;
          }
          chunk.copy(node.data, offset);
          node.mtimeSec = nowSec();
          sftp.status(reqId, utils.sftp.STATUS_CODE.OK);
        }
      );

      sftp.on("OPENDIR", (reqId: number, dirPath: string) => {
        const target = norm(dirPath);
        const node = nodes.get(target);
        if (!node || node.kind !== "dir") {
          sftp.status(reqId, utils.sftp.STATUS_CODE.NO_SUCH_FILE);
          return;
        }
        const h = allocHandle();
        openDirs.set(h.key, { dirPath: target, emitted: false });
        sftp.handle(reqId, h.buf);
      });

      sftp.on("READDIR", (reqId: number, handle: Buffer) => {
        const state = openDirs.get(handle.toString("utf8"));
        if (!state) {
          sftp.status(reqId, utils.sftp.STATUS_CODE.FAILURE);
          return;
        }
        if (state.emitted) {
          sftp.status(reqId, utils.sftp.STATUS_CODE.EOF);
          return;
        }
        state.emitted = true;
        const entries: FileEntry[] = [];
        for (const [p, node] of nodes.entries()) {
          if (p === "/" || p === state.dirPath) continue;
          if (path.posix.dirname(p) === state.dirPath) {
            const filename = path.posix.basename(p);
            entries.push({
              filename,
              longname: `${node.kind === "dir" ? "drwxr-xr-x" : "-rw-r--r--"} 1 crab crab ${node.data.byteLength} Jan 1 00:00 ${filename}`,
              attrs: makeAttrs(node),
            });
          }
        }
        sftp.name(reqId, entries);
      });

      sftp.on("CLOSE", (reqId: number, handle: Buffer) => {
        const key = handle.toString("utf8");
        openFiles.delete(key);
        openDirs.delete(key);
        sftp.status(reqId, utils.sftp.STATUS_CODE.OK);
      });
    },
  };
}

const activeServers: Server[] = [];
const activeSshRuntimes: SshRuntime[] = [];
const activeObjRuntimes: ObjectRuntime[] = [];

async function startLocalSshTestServer() {
  const hostKeys = utils.generateKeyPairSync("ed25519");
  const clientKeys = utils.generateKeyPairSync("ed25519");
  const encryptedPassphrase = "vault-key-passphrase-99";
  const encryptedClientKeys = utils.generateKeyPairSync("ed25519", {
    passphrase: encryptedPassphrase,
    cipher: "aes256-ctr",
    rounds: 16,
  });

  const parsedAllowedKeys = [
    utils.parseKey(clientKeys.public),
    utils.parseKey(encryptedClientKeys.public),
  ].filter((k): k is ParsedKey => !(k instanceof Error));

  const sftpFs = createInMemorySftpFs();
  let connectedClientCount = 0;
  let abortedSleepChannelCount = 0;
  const observedWindowResizes: Array<{ cols: number; rows: number }> = [];

  const server = new SshServer({ hostKeys: [hostKeys.private] }, (client) => {
    connectedClientCount += 1;
    let decremented = false;
    const dec = () => {
      if (!decremented) {
        decremented = true;
        connectedClientCount = Math.max(0, connectedClientCount - 1);
      }
    };
    client.on("close", dec);
    client.on("error", () => undefined);

    client.on("authentication", (ctx) => {
      if (ctx.username !== "crab") {
        ctx.reject(["password", "publickey"]);
        return;
      }
      if (ctx.method === "password") {
        if (ctx.password === "super-secret-pwd-42") {
          ctx.accept();
        } else {
          ctx.reject(["password", "publickey"]);
        }
        return;
      }
      if (ctx.method === "publickey") {
        const match = parsedAllowedKeys.find(
          (pk) =>
            ctx.key.algo === pk.type &&
            ctx.key.data.equals(pk.getPublicSSH())
        );
        if (!match) {
          ctx.reject(["password", "publickey"]);
          return;
        }
        if (
          ctx.signature &&
          ctx.blob &&
          match.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true
        ) {
          ctx.reject(["password", "publickey"]);
          return;
        }
        ctx.accept();
        return;
      }
      ctx.reject(["password", "publickey"]);
    });

    client.on("ready", () => {
      client.on("session", (acceptSession) => {
        const session = acceptSession();
        let ptyCols = 80;
        let ptyRows = 24;

        session.on("pty", (acceptPty, _rejectPty, info) => {
          ptyCols = info.cols;
          ptyRows = info.rows;
          acceptPty?.();
        });

        session.on("window-change", (acceptWin, _rejectWin, info) => {
          ptyCols = info.cols;
          ptyRows = info.rows;
          observedWindowResizes.push({ cols: info.cols, rows: info.rows });
          acceptWin?.();
        });

        session.on("exec", (acceptExec, _rejectExec, info) => {
          const stream = acceptExec();
          const cmd = info.command;

          if (cmd.includes("sleep_forever")) {
            let activeExecStream: ReturnType<typeof acceptExec> | null = stream;
            const terminateSleep = () => {
              if (!activeExecStream) return;
              const s = activeExecStream;
              activeExecStream = null;
              clearTimeout(timer);
              abortedSleepChannelCount += 1;
              try {
                s.close();
              } catch {
                // ignore
              }
            };
            const timer = setTimeout(() => {
              if (!activeExecStream) return;
              activeExecStream.exit(0);
              activeExecStream.end();
              activeExecStream = null;
            }, 30_000);
            session.on("signal", (acceptSig) => {
              acceptSig?.();
              terminateSleep();
            });
            stream.on("end", terminateSleep);
            stream.on("close", terminateSleep);
            stream.resume();
            return;
          }

          let cwdMatch = "/home/crab";
          const cdRegex = /^cd -- '([^']+)' && \(/;
          const m = cdRegex.exec(cmd);
          if (m) {
            cwdMatch = m[1];
          }

          if (cmd.includes("fail_cmd")) {
            stream.stderr.write("remote command failed\n");
            stream.exit(17);
            stream.end();
            return;
          }

          stream.write(`cwd=${cwdMatch};cmd=${cmd.trim()}\n`);
          stream.exit(0);
          stream.end();
        });

        session.on("shell", (acceptShell) => {
          const stream = acceptShell();
          stream.write(`READY(${ptyCols}x${ptyRows})> `);
          let lineAcc = "";
          stream.on("data", (chunk: Buffer) => {
            lineAcc += chunk.toString("utf8");
            while (lineAcc.includes("\n")) {
              const idx = lineAcc.indexOf("\n");
              const line = lineAcc.slice(0, idx).replace(/\r$/, "");
              lineAcc = lineAcc.slice(idx + 1);
              if (line === "exit") {
                stream.write("BYE\r\n");
                stream.exit(0);
                stream.end();
                return;
              }
              if (line === "size") {
                stream.write(`SIZE=${ptyCols}x${ptyRows}\r\n`);
              } else {
                stream.write(`ECHO:${line}\r\n`);
              }
            }
          });
        });

        session.on("sftp", (acceptSftp) => {
          const sftp = acceptSftp();
          sftpFs.attach(sftp);
        });
      });
    });
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed binding local ssh2.Server"));
        return;
      }
      resolve(addr.port);
    });
  });

  activeServers.push(server);
  return {
    port,
    clientKeys,
    encryptedClientKeys,
    encryptedPassphrase,
    sftpFs,
    getConnectedClientCount: () => connectedClientCount,
    getAbortedSleepChannelCount: () => abortedSleepChannelCount,
    observedWindowResizes,
  };
}

afterEach(async () => {
  while (activeSshRuntimes.length > 0) {
    const rt = activeSshRuntimes.pop();
    if (rt) {
      await rt.closeAll();
    }
  }
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  while (activeObjRuntimes.length > 0) {
    const obj = activeObjRuntimes.pop();
    if (obj) {
      await obj.close();
    }
  }
});

describe("ssh-runtime 10 SSH/PTY/SFTP tools, lifecycle teardown, and audit log redaction", () => {
  it("supports password & private key auth, ExecSshCommand with timeout abort, interactive PTY shell without audit spam, SFTP file/dir transfer, secret redaction, and window-close auto teardown", async () => {
    const sshStub = await startLocalSshTestServer();
    const sandboxId = crypto.randomUUID();
    const objectRuntime = createObjectRuntime({
      dataRoot: path.join(TMP_BASE, sandboxId, "data"),
      assetsRoot: ASSETS_ROOT,
      homedir: path.join(TMP_BASE, sandboxId, "home"),
    });
    await objectRuntime.init();
    activeObjRuntimes.push(objectRuntime);

    const sshRuntime = createSshRuntime({ objectRuntime });
    activeSshRuntimes.push(sshRuntime);

    const toolRuntime = createToolRuntime({
      objectRuntime,
      sshRuntime,
      onPromptPermission: async () => "always_allow" as const,
    });

    const connPwd = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "ConnectSsh",
      args: {
        host: "127.0.0.1",
        port: sshStub.port,
        user: "crab",
        auth: {
          kind: "password",
          password: "super-secret-pwd-42",
        },
        default_workdir: "/srv/app",
      },
    })) as { connection_id: string; port: number };
    expect(connPwd.connection_id).toMatch(/^ssh-conn-/);
    expect(connPwd.port).toBe(sshStub.port);

    const execOk = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "ExecSshCommand",
      args: {
        connection_id: connPwd.connection_id,
        command: "echo hello-ssh",
      },
    })) as { stdout: string; stderr: string; exit_code: number };
    expect(execOk.exit_code).toBe(0);
    expect(execOk.stdout).toContain("cwd=/srv/app;");
    expect(execOk.stdout).toContain("echo hello-ssh");

    const execFail = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "ExecSshCommand",
      args: {
        connection_id: connPwd.connection_id,
        command: "fail_cmd",
        cwd: "/var/log",
      },
    })) as { stdout: string; stderr: string; exit_code: number };
    expect(execFail.exit_code).toBe(17);
    expect(execFail.stderr).toContain("remote command failed");

    await expect(
      toolRuntime.invokeFromApp({
        appId: "ssh-studio",
        windowId: "win-ssh-1",
        runId: "run-1",
        toolName: "ExecSshCommand",
        args: {
          connection_id: connPwd.connection_id,
          command: "sleep_forever",
          timeout_seconds: 0.15,
        },
      })
    ).rejects.toMatchObject({ code: "Timeout" });

    const waitChannelCloseDeadline = Date.now() + 2000;
    while (
      sshStub.getAbortedSleepChannelCount() === 0 &&
      Date.now() < waitChannelCloseDeadline
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(sshStub.getAbortedSleepChannelCount()).toBeGreaterThanOrEqual(1);

    const shellOpened = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "OpenSshShell",
      args: {
        connection_id: connPwd.connection_id,
        cols: 100,
        rows: 30,
      },
    })) as { shell_id: string; cols: number; rows: number };
    expect(shellOpened.cols).toBe(100);
    expect(shellOpened.rows).toBe(30);

    const firstRead = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "ReadSshShell",
      args: {
        shell_id: shellOpened.shell_id,
        offset: 0,
        wait_ms: 500,
      },
    })) as { data: string; next_offset: number; closed: boolean };
    expect(firstRead.data).toContain("READY(100x30)>");
    expect(firstRead.closed).toBe(false);

    const idleRead = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "ReadSshShell",
      args: {
        shell_id: shellOpened.shell_id,
        offset: firstRead.next_offset,
        timeout_seconds: 0.08,
      },
    })) as { data: string; next_offset: number; closed: boolean };
    expect(idleRead.data).toBe("");
    expect(idleRead.next_offset).toBe(firstRead.next_offset);
    expect(idleRead.closed).toBe(false);

    await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "ResizeSshShell",
      args: {
        shell_id: shellOpened.shell_id,
        cols: 132,
        rows: 42,
      },
    });

    await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "WriteSshShell",
      args: {
        shell_id: shellOpened.shell_id,
        data: "uname -a\nsize\n",
      },
    });

    let ptyCombined = "";
    let curOffset = idleRead.next_offset;
    const ptyDeadline = Date.now() + 2500;
    while (!ptyCombined.includes("SIZE=132x42") && Date.now() < ptyDeadline) {
      const chunk = (await toolRuntime.invokeFromApp({
        appId: "ssh-studio",
        windowId: "win-ssh-1",
        runId: "run-1",
        toolName: "ReadSshShell",
        args: {
          shell_id: shellOpened.shell_id,
          offset: curOffset,
          wait_ms: 250,
        },
      })) as { data: string; next_offset: number };
      ptyCombined += chunk.data;
      curOffset = chunk.next_offset;
    }
    expect(ptyCombined).toContain("ECHO:uname -a");
    expect(ptyCombined).toContain("SIZE=132x42");
    expect(sshStub.observedWindowResizes).toContainEqual({
      cols: 132,
      rows: 42,
    });

    const closedShell = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "CloseSshShell",
      args: { shell_id: shellOpened.shell_id },
    })) as { closed: boolean };
    expect(closedShell.closed).toBe(true);

    await objectRuntime.toolWriteFile({
      path: "workspaces/desktop/deploy/config.json",
      content: '{"env":"production","replicas":3}',
      create_parents: true,
    });

    const sftpUp = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "UploadSshFile",
      args: {
        connection_id: connPwd.connection_id,
        local_path: "workspaces/desktop/deploy/config.json",
        remote_path: "/remote/releases/v1/config.json",
        create_parents: true,
      },
    })) as { bytes_transferred: number; remote_path: string };
    expect(sftpUp.remote_path).toBe("/remote/releases/v1/config.json");
    expect(sftpUp.bytes_transferred).toBeGreaterThan(10);

    const sftpDown = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "DownloadSshFile",
      args: {
        connection_id: connPwd.connection_id,
        remote_path: "/remote/seed.txt",
        local_path: "workspaces/desktop/pulled/seed.txt",
        create_parents: true,
      },
    })) as { bytes_transferred: number; local_path: string };
    expect(sftpDown.local_path).toBe("workspaces/desktop/pulled/seed.txt");
    const localPulled = await objectRuntime.toolReadFile({
      path: "workspaces/desktop/pulled/seed.txt",
    });
    expect(localPulled.content).toBe("Seeded from SSH SFTP server\n");

    const disc1 = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "DisconnectSsh",
      args: { connection_id: connPwd.connection_id },
    })) as { disconnected: boolean };
    expect(disc1.disconnected).toBe(true);
    const discIdempotent = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-1",
      runId: "run-1",
      toolName: "DisconnectSsh",
      args: { connection_id: connPwd.connection_id },
    })) as { disconnected: boolean };
    expect(discIdempotent.disconnected).toBe(true);

    await objectRuntime.toolWriteFile({
      path: "apps/ssh-studio/data/keys/id_ed25519",
      content: sshStub.encryptedClientKeys.private,
      create_parents: true,
      ensure_app_private_dir: "ssh-studio",
    });

    const connKeyPath = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-2",
      runId: "run-a",
      toolName: "ConnectSsh",
      args: {
        host: "127.0.0.1",
        port: sshStub.port,
        user: "crab",
        auth: {
          kind: "private_key",
          private_key_path: "apps/ssh-studio/data/keys/id_ed25519",
          passphrase: sshStub.encryptedPassphrase,
        },
      },
    })) as { connection_id: string };
    await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-2",
      runId: "run-a",
      toolName: "OpenSshShell",
      args: { connection_id: connKeyPath.connection_id },
    });
    expect(sshRuntime.getActiveConnectionCount()).toBe(1);
    expect(sshRuntime.getActiveShellCount()).toBe(1);

    const connMemKey = (await toolRuntime.invokeFromApp({
      appId: "ssh-studio",
      windowId: "win-ssh-3",
      runId: "run-initial",
      toolName: "ConnectSsh",
      args: {
        host: "127.0.0.1",
        port: sshStub.port,
        user: "crab",
        auth: {
          kind: "private_key",
          private_key: sshStub.clientKeys.private,
        },
      },
    })) as { connection_id: string };
    expect(connMemKey.connection_id).toMatch(/^ssh-conn-/);
    expect(sshRuntime.getActiveConnectionCount()).toBe(2);

    sshRuntime.notifyWindowRun("ssh-studio", "win-ssh-3", "run-reloaded");
    expect(sshRuntime.getActiveConnectionCount()).toBe(1);

    sshRuntime.closeByWindow("win-ssh-2");
    expect(sshRuntime.getActiveConnectionCount()).toBe(0);
    expect(sshRuntime.getActiveShellCount()).toBe(0);

    const clientDropDeadline = Date.now() + 2500;
    while (
      sshStub.getConnectedClientCount() > 0 &&
      Date.now() < clientDropDeadline
    ) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(sshStub.getConnectedClientCount()).toBe(0);

    const auditLogs = await objectRuntime.toolGlob({
      path: "logs",
      pattern: "**/*.jsonl",
    });
    expect(auditLogs.matches.length).toBeGreaterThan(0);

    let combinedAuditText = "";
    const loggedToolNames: string[] = [];
    for (const relLogPath of auditLogs.matches) {
      const readLog = await objectRuntime.toolReadFile({ path: relLogPath });
      combinedAuditText += readLog.content;
      for (const line of readLog.content.trim().split("\n").filter(Boolean)) {
        const parsed = JSON.parse(line) as {
          tool_name: string;
          args?: { auth?: Record<string, unknown> };
        };
        loggedToolNames.push(parsed.tool_name);
        if (parsed.tool_name === "ConnectSsh" && parsed.args?.auth) {
          if ("password" in parsed.args.auth) {
            expect(parsed.args.auth.password).toBe("[REDACTED]");
          }
          if ("private_key" in parsed.args.auth) {
            expect(parsed.args.auth.private_key).toBe("[REDACTED]");
          }
          if ("passphrase" in parsed.args.auth) {
            expect(parsed.args.auth.passphrase).toBe("[REDACTED]");
          }
        }
      }
    }

    expect(combinedAuditText).not.toContain("super-secret-pwd-42");
    expect(combinedAuditText).not.toContain(sshStub.encryptedPassphrase);
    expect(combinedAuditText).not.toContain("OPENSSH PRIVATE KEY");

    expect(loggedToolNames).not.toContain("WriteSshShell");
    expect(loggedToolNames).not.toContain("ReadSshShell");
    expect(loggedToolNames).not.toContain("ResizeSshShell");
  });
});
