import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import type { ObjectRuntime } from "../object-runtime/index";

export type NetworkToolErrorMaker = (
  code:
    | "InvalidArgs"
    | "NotFound"
    | "AlreadyExists"
    | "PermissionDenied"
    | "PathOutOfBounds"
    | "Timeout"
    | "RemoteError",
  message: string
) => Error;

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  const bare =
    lower.startsWith("[") && lower.endsWith("]") ? lower.slice(1, -1) : lower;
  const dnsClean = bare.replace(/\.+$/, "");

  if (dnsClean === "localhost" || dnsClean.endsWith(".localhost")) {
    return true;
  }
  if (bare === "0.0.0.0" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(bare)) {
    return true;
  }
  if (
    bare === "::1" ||
    bare === "::" ||
    /^(?:0+:){7}0*1$/i.test(bare) ||
    /^(?:0+:){7}0+$/i.test(bare)
  ) {
    return true;
  }
  // WHATWG URL 会将 ::ffff:127.0.0.1 规范化为十六进制 ::ffff:7f00:1，需同时拦截点分与十六进制 IPv4-mapped IPv6
  if (
    bare.startsWith("::ffff:127.") ||
    /^(?:0*:)*:?ffff:7f[0-9a-f]{1,2}:[0-9a-f]{1,4}$/i.test(bare)
  ) {
    return true;
  }
  return false;
}

export function parseAndAssertSafeOutboundUrl(
  rawUrl: string,
  selfLoopbackPort: number | null,
  makeError: NetworkToolErrorMaker
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw makeError("InvalidArgs", `Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw makeError(
      "InvalidArgs",
      `Unsupported URL protocol "${parsed.protocol}"; only http: and https: are allowed`
    );
  }

  if (!parsed.hostname) {
    throw makeError("InvalidArgs", `URL is missing hostname: ${rawUrl}`);
  }

  const effectivePort = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === "https:"
      ? 443
      : 80;

  if (
    selfLoopbackPort !== null &&
    selfLoopbackPort > 0 &&
    effectivePort === selfLoopbackPort &&
    isLoopbackHost(parsed.hostname)
  ) {
    throw makeError(
      "InvalidArgs",
      `Requests targeting CrabUI own loopback listener (${parsed.host}) are forbidden`
    );
  }

  return parsed;
}

export function parseAndAssertExternalBrowserUrl(
  rawUrl: string,
  makeError: NetworkToolErrorMaker
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw makeError("InvalidArgs", `Invalid external URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw makeError(
      "InvalidArgs",
      `OpenExternalUrl only accepts http: or https: URLs (received "${parsed.protocol}")`
    );
  }

  if (!parsed.hostname) {
    throw makeError("InvalidArgs", `External URL is missing hostname: ${rawUrl}`);
  }

  return parsed;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 10;

type FetchBody = NonNullable<RequestInit["body"]>;

interface RequestInitWithDuplex extends RequestInit {
  duplex?: "half";
}

async function fetchWithSafeRedirects(params: {
  initialUrl: string;
  method: string;
  headers: Record<string, string>;
  createBody?: () => FetchBody | undefined;
  selfLoopbackPort: number | null;
  signal: AbortSignal;
  makeError: NetworkToolErrorMaker;
}): Promise<Response> {
  const { selfLoopbackPort, signal, makeError } = params;
  let currentUrl = parseAndAssertSafeOutboundUrl(
    params.initialUrl,
    selfLoopbackPort,
    makeError
  ).toString();
  let currentMethod = params.method.toUpperCase();
  let currentHeaders: Record<string, string> = { ...params.headers };
  let bodyFactory = params.createBody;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const body = bodyFactory ? bodyFactory() : undefined;
    const reqInit: RequestInitWithDuplex = {
      method: currentMethod,
      headers: currentHeaders,
      redirect: "manual",
      signal,
    };
    if (body !== undefined) {
      reqInit.body = body;
      if (typeof body !== "string" && !(body instanceof Uint8Array)) {
        reqInit.duplex = "half";
      }
    }

    let response: Response;
    try {
      response = await fetch(currentUrl, reqInit);
    } catch (err) {
      if (signal.aborted) {
        throw makeError("Timeout", "Network request timed out");
      }
      throw makeError(
        "RemoteError",
        `HTTP transport failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (!REDIRECT_STATUSES.has(response.status)) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) {
      return response;
    }

    await response.body?.cancel().catch(() => undefined);

    if (hop === MAX_REDIRECT_HOPS) {
      throw makeError(
        "RemoteError",
        `Exceeded maximum redirect count (${MAX_REDIRECT_HOPS})`
      );
    }

    let resolvedNext: URL;
    try {
      resolvedNext = new URL(location, currentUrl);
    } catch {
      throw makeError("InvalidArgs", `Malformed redirect Location: ${location}`);
    }

    parseAndAssertSafeOutboundUrl(
      resolvedNext.toString(),
      selfLoopbackPort,
      makeError
    );
    currentUrl = resolvedNext.toString();

    if (
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) &&
        currentMethod === "POST")
    ) {
      currentMethod = "GET";
      bodyFactory = undefined;
      const stripped: Record<string, string> = {};
      for (const [k, v] of Object.entries(currentHeaders)) {
        const lk = k.toLowerCase();
        if (lk !== "content-type" && lk !== "content-length") {
          stripped[k] = v;
        }
      }
      currentHeaders = stripped;
    }
  }

  throw makeError("RemoteError", "Unexpected redirect loop termination");
}

function collectResponseHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function decodeInputBody(
  body: string | undefined,
  encoding: "utf8" | "base64",
  method: string,
  makeError: NetworkToolErrorMaker
): Buffer | undefined {
  if (body === undefined) return undefined;
  const upper = method.toUpperCase();
  if (upper === "GET" || upper === "HEAD") {
    throw makeError("InvalidArgs", `${upper} request cannot include a body`);
  }
  if (encoding === "base64") {
    const compact = body.replace(/\s+/g, "");
    if (
      compact.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)
    ) {
      throw makeError("InvalidArgs", "Invalid base64 request body");
    }
    return Buffer.from(compact, "base64");
  }
  return Buffer.from(body, "utf8");
}

export async function executeFetchUrl(params: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  bodyEncoding?: "utf8" | "base64";
  responseEncoding?: "utf8" | "base64";
  selfLoopbackPort: number | null;
  signal: AbortSignal;
  makeError: NetworkToolErrorMaker;
}): Promise<{
  status: number;
  headers: Record<string, string>;
  body: string;
  encoding: "utf8" | "base64";
}> {
  const method = (params.method ?? "GET").trim().toUpperCase();
  const bodyEncoding = params.bodyEncoding ?? "utf8";
  const responseEncoding = params.responseEncoding ?? "utf8";
  const bodyBuf = decodeInputBody(
    params.body,
    bodyEncoding,
    method,
    params.makeError
  );

  const response = await fetchWithSafeRedirects({
    initialUrl: params.url,
    method,
    headers: params.headers ?? {},
    createBody: bodyBuf ? () => new Uint8Array(bodyBuf) : undefined,
    selfLoopbackPort: params.selfLoopbackPort,
    signal: params.signal,
    makeError: params.makeError,
  });

  let rawBytes: Buffer;
  try {
    rawBytes = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    if (params.signal.aborted) {
      throw params.makeError("Timeout", "Reading HTTP response body timed out");
    }
    throw params.makeError(
      "RemoteError",
      `Failed reading HTTP response body: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  return {
    status: response.status,
    headers: collectResponseHeaders(response.headers),
    body:
      responseEncoding === "base64"
        ? rawBytes.toString("base64")
        : rawBytes.toString("utf8"),
    encoding: responseEncoding,
  };
}

export async function executeDownloadFile(params: {
  objectRuntime: ObjectRuntime;
  url: string;
  normalizedRelPath: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  overwrite?: boolean;
  createParents?: boolean;
  ensureAppPrivateDir?: string;
  selfLoopbackPort: number | null;
  signal: AbortSignal;
  makeError: NetworkToolErrorMaker;
}): Promise<{
  path: string;
  bytes_written: number;
  status: number;
  headers: Record<string, string>;
}> {
  const method = (params.method ?? "GET").trim().toUpperCase();
  const bodyBuf = decodeInputBody(
    params.body,
    "utf8",
    method,
    params.makeError
  );

  const response = await fetchWithSafeRedirects({
    initialUrl: params.url,
    method,
    headers: params.headers ?? {},
    createBody: bodyBuf ? () => new Uint8Array(bodyBuf) : undefined,
    selfLoopbackPort: params.selfLoopbackPort,
    signal: params.signal,
    makeError: params.makeError,
  });

  if (response.status < 200 || response.status >= 300) {
    await response.body?.cancel().catch(() => undefined);
    throw params.makeError(
      "RemoteError",
      `Remote server returned HTTP ${response.status} while downloading file`
    );
  }

  const nodeStream: NodeJS.ReadableStream = response.body
    ? Readable.fromWeb(response.body as unknown as NodeWebReadableStream)
    : Readable.from([]);

  try {
    const written = await params.objectRuntime.writeFileFromStream({
      path: params.normalizedRelPath,
      stream: nodeStream,
      overwrite: params.overwrite,
      create_parents: params.createParents,
      ensure_app_private_dir: params.ensureAppPrivateDir,
      signal: params.signal,
    });

    return {
      path: written.path,
      bytes_written: written.bytes_written,
      status: response.status,
      headers: collectResponseHeaders(response.headers),
    };
  } catch (err) {
    if ("destroy" in nodeStream && typeof nodeStream.destroy === "function") {
      nodeStream.destroy();
    }
    if (params.signal.aborted) {
      throw params.makeError("Timeout", "DownloadFile stream timed out");
    }
    throw err;
  }
}

function escapeMultipartHeaderValue(raw: string): string {
  return raw.replace(/[\r\n"]/g, "_");
}

export async function executeUploadFile(params: {
  objectRuntime: ObjectRuntime;
  url: string;
  normalizedRelPath: string;
  method?: string;
  headers?: Record<string, string>;
  multipart?: {
    file_field: string;
    fields?: Record<string, string>;
    filename?: string;
    content_type?: string;
  };
  selfLoopbackPort: number | null;
  signal: AbortSignal;
  makeError: NetworkToolErrorMaker;
}): Promise<{
  status: number;
  headers: Record<string, string>;
  body: string;
  bytes_uploaded: number;
}> {
  const method = (params.method ?? "POST").trim().toUpperCase();
  if (method === "GET" || method === "HEAD") {
    throw params.makeError(
      "InvalidArgs",
      `UploadFile cannot use HTTP method ${method}`
    );
  }

  const fileSource = await params.objectRuntime.openFileReadStream(
    params.normalizedRelPath
  );

  const mergedHeaders: Record<string, string> = {};
  let hasContentType = false;
  let hasContentLength = false;
  for (const [k, v] of Object.entries(params.headers ?? {})) {
    const lk = k.toLowerCase();
    if (lk === "content-type") hasContentType = true;
    if (lk === "content-length") hasContentLength = true;
    mergedHeaders[k] = v;
  }

  let createBody: () => FetchBody;

  if (!params.multipart) {
    if (!hasContentType) {
      mergedHeaders["Content-Type"] = "application/octet-stream";
    }
    if (!hasContentLength) {
      mergedHeaders["Content-Length"] = String(fileSource.size);
    }
    createBody = () =>
      Readable.toWeb(
        fileSource.createStream() as unknown as Readable
      ) as unknown as FetchBody;
  } else {
    const boundary = `----CrabUIBoundary${crypto.randomBytes(12).toString("hex")}`;
    for (const k of Object.keys(mergedHeaders)) {
      const lk = k.toLowerCase();
      if (lk === "content-type" || lk === "content-length") {
        delete mergedHeaders[k];
      }
    }

    const preambleChunks: Buffer[] = [];
    if (params.multipart.fields) {
      for (const [fieldKey, fieldVal] of Object.entries(
        params.multipart.fields
      )) {
        const safeKey = escapeMultipartHeaderValue(fieldKey);
        preambleChunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${safeKey}"\r\n\r\n${fieldVal}\r\n`,
            "utf8"
          )
        );
      }
    }

    const safeFileField = escapeMultipartHeaderValue(
      params.multipart.file_field
    );
    const safeFilename = escapeMultipartHeaderValue(
      params.multipart.filename ?? fileSource.filename
    );
    const fileContentType = (
      params.multipart.content_type ?? "application/octet-stream"
    ).replace(/[\r\n]/g, "");

    preambleChunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${safeFileField}"; filename="${safeFilename}"\r\nContent-Type: ${fileContentType}\r\n\r\n`,
        "utf8"
      )
    );

    const epilogueBuf = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
    const preambleBuf = Buffer.concat(preambleChunks);
    const totalMultipartLength =
      preambleBuf.byteLength + fileSource.size + epilogueBuf.byteLength;

    mergedHeaders["Content-Type"] = `multipart/form-data; boundary=${boundary}`;
    mergedHeaders["Content-Length"] = String(totalMultipartLength);

    createBody = () => {
      async function* generateMultipart() {
        yield preambleBuf;
        const rs = fileSource.createStream();
        for await (const chunk of rs) {
          yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        }
        yield epilogueBuf;
      }
      return Readable.toWeb(
        Readable.from(generateMultipart())
      ) as unknown as FetchBody;
    };
  }

  const response = await fetchWithSafeRedirects({
    initialUrl: params.url,
    method,
    headers: mergedHeaders,
    createBody,
    selfLoopbackPort: params.selfLoopbackPort,
    signal: params.signal,
    makeError: params.makeError,
  });

  let respText: string;
  try {
    respText = Buffer.from(await response.arrayBuffer()).toString("utf8");
  } catch (err) {
    if (params.signal.aborted) {
      throw params.makeError("Timeout", "Reading upload response timed out");
    }
    throw params.makeError(
      "RemoteError",
      `Failed reading upload response: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  return {
    status: response.status,
    headers: collectResponseHeaders(response.headers),
    body: respText,
    bytes_uploaded: fileSource.size,
  };
}

function launchHostDefaultBrowser(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let cmd: string;
    let args: string[];
    if (process.platform === "darwin") {
      cmd = "open";
      args = [url];
    } else if (process.platform === "win32") {
      // 使用 rundll32 FileProtocolHandler 直传 argv，规避 cmd.exe /c start 对 URL 中 & 等元字符的命令注入风险
      cmd = "rundll32";
      args = ["url.dll,FileProtocolHandler", url];
    } else {
      cmd = "xdg-open";
      args = [url];
    }

    try {
      const child = spawn(cmd, args, {
        shell: false,
        detached: true,
        stdio: "ignore",
      });
      child.once("error", (err) => reject(err));
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
}

export async function executeOpenExternalUrl(params: {
  objectRuntime: ObjectRuntime;
  appId: string;
  windowId: string;
  url: string;
  onOpenExternalUrlOverride?: (url: string) => void | Promise<void>;
  onNotifyShell?: (payload: { url: string; intercepted: boolean }) => void;
  makeError: NetworkToolErrorMaker;
}): Promise<{ url: string; opened: true; intercepted?: boolean }> {
  const parsed = parseAndAssertExternalBrowserUrl(params.url, params.makeError);
  const normalizedUrl = parsed.toString();

  if (params.onOpenExternalUrlOverride) {
    await params.onOpenExternalUrlOverride(normalizedUrl);
    params.onNotifyShell?.({ url: normalizedUrl, intercepted: true });
    return { url: normalizedUrl, opened: true, intercepted: true };
  }

  const externalLogFile = process.env.CRABUI_EXTERNAL_URL_LOG?.trim();
  const isAutomatedTestEnv =
    Boolean(externalLogFile) ||
    Boolean(process.env.VITEST) ||
    process.env.CRABUI_DISABLE_HOST_BROWSER === "1";

  if (isAutomatedTestEnv) {
    if (externalLogFile) {
      await params.objectRuntime.recordInterceptedExternalUrl(externalLogFile, {
        url: normalizedUrl,
        app_id: params.appId,
        window_id: params.windowId,
        timestamp: new Date().toISOString(),
      });
    }
    params.onNotifyShell?.({ url: normalizedUrl, intercepted: true });
    return { url: normalizedUrl, opened: true, intercepted: true };
  }

  try {
    await launchHostDefaultBrowser(normalizedUrl);
  } catch (err) {
    throw params.makeError(
      "RemoteError",
      `Failed to launch system default browser: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  params.onNotifyShell?.({ url: normalizedUrl, intercepted: false });
  return { url: normalizedUrl, opened: true };
}
