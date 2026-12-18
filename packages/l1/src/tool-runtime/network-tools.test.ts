import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type {
  PermissionDecision,
  PermissionPromptPayload,
} from "@crabui/shell-bridge";
import {
  createObjectRuntime,
  type ObjectRuntime,
} from "../object-runtime/index";
import { createToolRuntime } from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-network-tools");
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const activeRuntimes: ObjectRuntime[] = [];
const activeHttpServers: http.Server[] = [];

async function startLocalTestHttpServer(selfBlockedPort: number): Promise<{
  port: number;
  baseUrl: string;
}> {
  const binaryEchoFixture = Buffer.from([
    0x00, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x7f,
  ]);

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const bodyBuf = Buffer.concat(chunks);

    if (reqUrl.pathname === "/json-echo") {
      const payload = JSON.stringify({
        method: req.method,
        customHeader: req.headers["x-crab-test"] ?? null,
        textBody: bodyBuf.toString("utf8"),
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "X-Echo-Server": "crabui-loopback-stub",
      });
      res.end(payload);
      return;
    }

    if (reqUrl.pathname === "/binary-echo") {
      const combined = Buffer.concat([binaryEchoFixture, bodyBuf]);
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
      });
      res.end(combined);
      return;
    }

    if (reqUrl.pathname === "/download-asset") {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "X-Asset-Tag": "v1",
      });
      res.end(binaryEchoFixture);
      return;
    }

    if (reqUrl.pathname === "/upload-raw") {
      const sha = crypto.createHash("sha256").update(bodyBuf).digest("hex");
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          bytes: bodyBuf.byteLength,
          sha256: sha,
          contentType: req.headers["content-type"] ?? "",
        })
      );
      return;
    }

    if (reqUrl.pathname === "/upload-multipart") {
      const ct = String(req.headers["content-type"] ?? "");
      const rawLatin1 = bodyBuf.toString("latin1");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          contentType: ct,
          totalBytes: bodyBuf.byteLength,
          hasProjectField: rawLatin1.includes('name="project"\r\n\r\ncrabui'),
          hasFileDisposition: rawLatin1.includes(
            'name="artifact"; filename="report.bin"'
          ),
          containsBinaryMagic: bodyBuf.includes(binaryEchoFixture),
        })
      );
      return;
    }

    if (reqUrl.pathname === "/redirect-safe") {
      res.writeHead(302, {
        Location: "/json-echo",
      });
      res.end();
      return;
    }

    if (reqUrl.pathname === "/redirect-ssrf-self") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${selfBlockedPort}/harness/invoke`,
      });
      res.end();
      return;
    }

    if (reqUrl.pathname === "/redirect-ssrf-sub") {
      res.writeHead(307, {
        Location: `http://editor.localhost:${selfBlockedPort}/invoke`,
      });
      res.end();
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed binding loopback HTTP test server"));
        return;
      }
      resolve(addr.port);
    });
  });

  activeHttpServers.push(server);
  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
  };
}

afterEach(async () => {
  while (activeHttpServers.length > 0) {
    const srv = activeHttpServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  while (activeRuntimes.length > 0) {
    const rt = activeRuntimes.pop();
    if (rt) {
      await rt.close();
    }
  }
});

describe("tool-runtime outbound network tools & self-loopback SSRF protection", () => {
  it("gates FetchUrl, DownloadFile, UploadFile, and OpenExternalUrl on network + directory permissions and handles binary base64 & multipart streams", async () => {
    const SELF_PORT = 19791;
    const stub = await startLocalTestHttpServer(SELF_PORT);
    const sandboxId = crypto.randomUUID();
    const dataRoot = path.join(TMP_BASE, sandboxId, "data");
    const homeDir = path.join(TMP_BASE, sandboxId, "home");

    const objectRuntime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      homedir: homeDir,
    });
    await objectRuntime.init();
    activeRuntimes.push(objectRuntime);

    const prompts: PermissionPromptPayload[] = [];
    const interceptedUrls: string[] = [];
    let decisionPlan: PermissionDecision = "deny";

    const toolRuntime = createToolRuntime({
      objectRuntime,
      selfLoopbackPort: SELF_PORT,
      onPromptPermission: async (payload) => {
        prompts.push(payload);
        return decisionPlan;
      },
      onOpenExternalUrl: (url) => {
        interceptedUrls.push(url);
      },
    });

    await expect(
      toolRuntime.invokeFromApp({
        appId: "net-tester",
        windowId: "win-net-1",
        toolName: "FetchUrl",
        args: { url: `${stub.baseUrl}/json-echo` },
      })
    ).rejects.toMatchObject({ code: "PermissionDenied" });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.category).toBe("network");

    await toolRuntime.updatePermissionSetting({
      appId: "net-tester",
      category: "network",
      state: "unset",
    });
    decisionPlan = "always_allow";

    const utf8Res = (await toolRuntime.invokeFromApp({
      appId: "net-tester",
      windowId: "win-net-1",
      toolName: "FetchUrl",
      args: {
        url: `${stub.baseUrl}/json-echo`,
        method: "POST",
        headers: { "X-Crab-Test": "utf8-ok" },
        body: "hello crabui",
      },
    })) as {
      status: number;
      headers: Record<string, string>;
      body: string;
      encoding: string;
    };
    expect(utf8Res.status).toBe(200);
    expect(utf8Res.encoding).toBe("utf8");
    expect(utf8Res.headers["x-echo-server"]).toBe("crabui-loopback-stub");
    expect(JSON.parse(utf8Res.body)).toEqual({
      method: "POST",
      customHeader: "utf8-ok",
      textBody: "hello crabui",
    });

    const reqBytes = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x00, 0x42]);
    const binRes = (await toolRuntime.invokeFromApp({
      appId: "net-tester",
      windowId: "win-net-1",
      toolName: "FetchUrl",
      args: {
        url: `${stub.baseUrl}/binary-echo`,
        method: "POST",
        body: reqBytes.toString("base64"),
        body_encoding: "base64",
        response_encoding: "base64",
      },
    })) as { status: number; body: string; encoding: string };
    expect(binRes.status).toBe(200);
    expect(binRes.encoding).toBe("base64");
    const decodedEcho = Buffer.from(binRes.body, "base64");
    expect(decodedEcho.subarray(decodedEcho.length - reqBytes.length)).toEqual(
      reqBytes
    );

    const redirectSafeRes = (await toolRuntime.invokeFromApp({
      appId: "net-tester",
      windowId: "win-net-1",
      toolName: "FetchUrl",
      args: { url: `${stub.baseUrl}/redirect-safe` },
    })) as { status: number; body: string };
    expect(redirectSafeRes.status).toBe(200);
    expect(JSON.parse(redirectSafeRes.body).method).toBe("GET");

    const promptsBeforeWorkspaceDl = prompts.length;
    const dlRes = (await toolRuntime.invokeFromApp({
      appId: "net-tester",
      windowId: "win-net-1",
      toolName: "DownloadFile",
      args: {
        url: `${stub.baseUrl}/download-asset`,
        local_path: "workspaces/desktop/downloads/sample.bin",
        create_parents: true,
      },
    })) as { path: string; bytes_written: number; status: number };
    expect(prompts.length).toBe(promptsBeforeWorkspaceDl + 1);
    expect(prompts[prompts.length - 1]).toMatchObject({
      category: "directory",
      scope_key: "workspaces/desktop",
      required_access: "read_write",
    });
    expect(dlRes.path).toBe("workspaces/desktop/downloads/sample.bin");
    expect(dlRes.bytes_written).toBe(12);

    await expect(
      toolRuntime.invokeFromApp({
        appId: "net-tester",
        windowId: "win-net-1",
        toolName: "DownloadFile",
        args: {
          url: `${stub.baseUrl}/download-asset`,
          local_path: "workspaces/desktop/downloads/sample.bin",
        },
      })
    ).rejects.toMatchObject({ code: "AlreadyExists" });

    const rawUploadRes = (await toolRuntime.invokeFromApp({
      appId: "net-tester",
      windowId: "win-net-1",
      toolName: "UploadFile",
      args: {
        url: `${stub.baseUrl}/upload-raw`,
        local_path: "workspaces/desktop/downloads/sample.bin",
        method: "PUT",
      },
    })) as { status: number; body: string; bytes_uploaded: number };
    expect(rawUploadRes.status).toBe(201);
    expect(rawUploadRes.bytes_uploaded).toBe(12);
    expect(JSON.parse(rawUploadRes.body).bytes).toBe(12);

    const multipartRes = (await toolRuntime.invokeFromApp({
      appId: "net-tester",
      windowId: "win-net-1",
      toolName: "UploadFile",
      args: {
        url: `${stub.baseUrl}/upload-multipart`,
        local_path: "workspaces/desktop/downloads/sample.bin",
        multipart: {
          file_field: "artifact",
          filename: "report.bin",
          content_type: "application/octet-stream",
          fields: { project: "crabui" },
        },
      },
    })) as { status: number; body: string; bytes_uploaded: number };
    expect(multipartRes.status).toBe(200);
    const mpJson = JSON.parse(multipartRes.body) as {
      hasProjectField: boolean;
      hasFileDisposition: boolean;
      containsBinaryMagic: boolean;
    };
    expect(mpJson.hasProjectField).toBe(true);
    expect(mpJson.hasFileDisposition).toBe(true);
    expect(mpJson.containsBinaryMagic).toBe(true);

    for (const forbiddenUrl of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>x</h1>",
      "ftp://127.0.0.1/pub",
    ]) {
      await expect(
        toolRuntime.invokeFromApp({
          appId: "net-tester",
          windowId: "win-net-1",
          toolName: "OpenExternalUrl",
          args: { url: forbiddenUrl },
        })
      ).rejects.toMatchObject({ code: "InvalidArgs" });
    }

    const extRes = (await toolRuntime.invokeFromApp({
      appId: "net-tester",
      windowId: "win-net-1",
      toolName: "OpenExternalUrl",
      args: { url: "https://crabui.example.org/guide?tab=ssh" },
    })) as { url: string; opened: boolean; intercepted?: boolean };
    expect(extRes.opened).toBe(true);
    expect(extRes.intercepted).toBe(true);
    expect(interceptedUrls).toEqual([
      "https://crabui.example.org/guide?tab=ssh",
    ]);
  });

  it("hard-blocks SSRF against CrabUI own loopback port across IPv4, IPv6, IPv4-mapped IPv6, *.localhost, and HTTP 30x redirects", async () => {
    const SELF_PORT = 19823;
    const stub = await startLocalTestHttpServer(SELF_PORT);
    const sandboxId = crypto.randomUUID();
    const objectRuntime = createObjectRuntime({
      dataRoot: path.join(TMP_BASE, sandboxId, "data"),
      assetsRoot: ASSETS_ROOT,
      homedir: path.join(TMP_BASE, sandboxId, "home"),
    });
    await objectRuntime.init();
    activeRuntimes.push(objectRuntime);

    const toolRuntime = createToolRuntime({
      objectRuntime,
      selfLoopbackPort: SELF_PORT,
      onPromptPermission: async () => "always_allow" as const,
    });

    await objectRuntime.toolWriteFile({
      path: "apps/ssrf-probe/data/payload.txt",
      content: "probe",
      ensure_app_private_dir: "ssrf-probe",
    });

    const selfPortTargets = [
      `http://127.0.0.1:${SELF_PORT}/ws/bridge`,
      `http://127.0.0.2:${SELF_PORT}/harness/invoke`,
      `http://0.0.0.0:${SELF_PORT}/`,
      `http://[::1]:${SELF_PORT}/`,
      `http://[::ffff:127.0.0.1]:${SELF_PORT}/harness/invoke`,
      `http://localhost:${SELF_PORT}/`,
      `http://editor.localhost:${SELF_PORT}/invoke`,
      `${stub.baseUrl}/redirect-ssrf-self`,
      `${stub.baseUrl}/redirect-ssrf-sub`,
    ];

    for (const targetUrl of selfPortTargets) {
      await expect(
        toolRuntime.invokeFromApp({
          appId: "ssrf-probe",
          windowId: "win-ssrf-1",
          toolName: "FetchUrl",
          args: { url: targetUrl },
        })
      ).rejects.toMatchObject({ code: "InvalidArgs" });

      await expect(
        toolRuntime.invokeFromApp({
          appId: "ssrf-probe",
          windowId: "win-ssrf-1",
          toolName: "DownloadFile",
          args: {
            url: targetUrl,
            local_path: "apps/ssrf-probe/data/blocked.bin",
            overwrite: true,
          },
        })
      ).rejects.toMatchObject({ code: "InvalidArgs" });

      await expect(
        toolRuntime.invokeFromApp({
          appId: "ssrf-probe",
          windowId: "win-ssrf-1",
          toolName: "UploadFile",
          args: {
            url: targetUrl,
            local_path: "apps/ssrf-probe/data/payload.txt",
          },
        })
      ).rejects.toMatchObject({ code: "InvalidArgs" });
    }
  });
});
