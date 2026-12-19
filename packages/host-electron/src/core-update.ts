import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";

const hostApi = 1;
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const repo = "https://github.com/OpenBayLab/CrabUI/releases/";
const maxSize = 128 * 1024 * 1024;

interface Manifest {
  version: string;
  host: { min_api: number; max_api: number; min_version: string };
  core: { filename: string; size: number; sha256: string };
  desktop_release: string;
}

function newer(a: string, b: string) {
  if (!stable.test(a) || !stable.test(b)) throw new Error("Invalid Core version");
  const diff = a.split(".").map((v, i) => Number(v) - Number(b.split(".")[i]));
  return (diff.find(n => n !== 0) ?? 0) > 0;
}

export function compatible(manifest: Manifest, version: string, hostVersion: string) {
  const { host, core, desktop_release } = manifest;
  if (typeof version !== "string" || version !== manifest.version || !stable.test(version) ||
      typeof desktop_release !== "string" || !stable.test(desktop_release) ||
      typeof host?.min_version !== "string" || !stable.test(host.min_version) ||
      typeof core?.sha256 !== "string" ||
      !Number.isSafeInteger(host.min_api) || !Number.isSafeInteger(host.max_api) ||
      host.min_api <= 0 || host.max_api < host.min_api ||
      !Number.isSafeInteger(core.size) || core.size < 1 || core.size > maxSize ||
      core.filename !== "crabui-core-" + version + ".tar.gz" || !/^[0-9a-f]{64}$/.test(core.sha256)) {
    throw new Error("Invalid Core manifest");
  }
  return host.min_api <= hostApi && hostApi <= host.max_api && !newer(host.min_version, hostVersion);
}

export async function extractCore(bytes: Buffer, spec: Manifest["core"], dest: string) {
  if (bytes.length !== spec.size || createHash("sha256").update(bytes).digest("hex") !== spec.sha256) {
    throw new Error("Core checksum mismatch");
  }
  const data = gunzipSync(bytes, { maxOutputLength: maxSize * 3 });
  const paths = new Set<string>();
  const nonempty = new Set<string>();
  let pos = 0;
  while (pos + 512 <= data.length) {
    const header = data.subarray(pos, pos + 512);
    if (header.every(b => b === 0)) break;
    const field = (start: number, length: number) => header.toString("utf8", start, start + length).split("\0")[0]!;
    const name = [field(345, 155), field(0, 100)].filter(Boolean).join("/");
    const size = parseInt(field(124, 12), 8);
    const checksum = header.reduce((sum, b, i) => sum + (i >= 148 && i < 156 ? 32 : b), 0);
    if (header[156] !== 48 || field(257, 6) !== "ustar" || checksum !== parseInt(field(148, 8), 8) ||
        !/^[0-7]{1,11}$/.test(field(124, 12)) || pos + 512 + size > data.length ||
        !/^(core\.cjs$|assets\/|l2-shell\/)/.test(name) ||
        name.split("/").some(part => !part || [...part].some(c => c.charCodeAt(0) < 32) || /[. ]$|[<>:"\\|?*]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)) ||
        paths.has(name.toLowerCase()) || paths.size >= 15000) throw new Error("Invalid Core archive");
    paths.add(name.toLowerCase());
    if (size) nonempty.add(name);
    pos += 512;
    const file = path.join(dest, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data.subarray(pos, pos + size), { flag: "wx" });
    pos += Math.ceil(size / 512) * 512;
  }
  const apps = [...nonempty].filter(f => /^assets\/preinstalled-apps\/[^/]+\/manifest\.yaml$/.test(f));
  if (pos + 1024 !== data.length || !data.subarray(pos).every(b => b === 0) ||
      !["core.cjs", "l2-shell/index.html", "assets/sdk/crabui-sdk.js", "assets/fonts/fonts.css"].every(f => nonempty.has(f)) ||
      apps.length < 11 || apps.some(f => !nonempty.has(path.posix.join(path.posix.dirname(f), "dist/index.html")))) {
    throw new Error("Incomplete Core archive");
  }
}

async function download(url: string, limit: number) {
  const signal = AbortSignal.timeout(120000);
  for (let redirects = 0; redirects < 4; redirects++) {
    const target = new URL(url);
    if (target.protocol !== "https:" || !["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(target.host)) {
      throw new Error("Untrusted Core download");
    }
    const res = await fetch(target, { signal, redirect: "manual" });
    if (res.status >= 300 && res.status < 400 && res.headers.has("location")) {
      url = new URL(res.headers.get("location")!, target).href;
      await res.body?.cancel();
      continue;
    }
    if (res.status === 404 && limit === 65536) return null;
    if (!res.ok || !res.body) throw new Error("Core download failed");
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body.getReader();
    while (true) {
      const next = await reader.read();
      if (next.done) return Buffer.concat(chunks);
      size += next.value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Core archive exceeds size limit");
      }
      chunks.push(Buffer.from(next.value));
    }
  }
  throw new Error("Too many Core redirects");
}

export async function selectCore(dir: string, bundled: string, hostVersion: string) {
  const current = path.join(dir, "current.json");
  const raw = await fs.readFile(current, "utf8").catch(err => {
    if (err.code !== "ENOENT") throw err;
    return "";
  });
  if (!raw) return;
  const manifest: Manifest = JSON.parse(raw);
  if (!newer(manifest.version, bundled)) return;
  if (!compatible(manifest, manifest.version, hostVersion)) throw new Error("Installed Core requires a different desktop version");
  return path.join(dir, manifest.version);
}

export function updateError(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code && ["ENOSPC", "EPERM", "EROFS", "EACCES"].includes(code)) return "storage";
  if (error instanceof Error && /fetch|download|timeout|redirect|network/i.test(error.message)) return "download";
  return "validation";
}

export async function stagedVersion(dir: string, running: string, hostVersion: string) {
  const current = await selectCore(dir, running, hostVersion);
  if (!current) return;
  for (const entry of ["core.cjs", "l2-shell/index.html", "assets/sdk/crabui-sdk.js"]) {
    const stat = await fs.lstat(path.join(current, entry));
    if (!stat.isFile() || !stat.size) throw new Error("Incomplete Core archive");
  }
  return path.basename(current);
}

export async function stageCore(dir: string, running: string, hostVersion: string,
  info: { latest_version: string; release_url: string }, fetchAsset = download) {
  const version = info.latest_version;
  const tag = info.release_url === repo + "tag/v" + version ? "v" + version : version;
  if (info.release_url !== repo + "tag/" + tag || !newer(version, running)) throw new Error("Invalid release");
  const installed = await stagedVersion(dir, running, hostVersion);
  if (installed && !newer(version, installed)) return { ...info, latest_version: installed, mode: "ready" };
  const base = repo + "download/" + tag + "/";
  const raw = await fetchAsset(base + "crabui-update-" + version + ".json", 65536);
  if (!raw) return { ...info, mode: "desktop" };
  const manifest: Manifest = JSON.parse(raw.toString("utf8"));
  if (!compatible(manifest, version, hostVersion)) {
    return { ...info, mode: "desktop", release_url: repo + "tag/" + manifest.desktop_release };
  }
  const bytes = await fetchAsset(base + manifest.core.filename, manifest.core.size);
  if (!bytes) throw new Error("Missing Core archive");
  await fs.mkdir(dir, { recursive: true });
  const temp = await fs.mkdtemp(path.join(dir, ".stage-"));
  try {
    await extractCore(bytes, manifest.core, temp);
    const next = path.join(dir, version);
    await fs.rm(next, { recursive: true, force: true });
    await fs.rename(temp, next);
    const pointer = path.join(dir, randomUUID() + ".json");
    await fs.writeFile(pointer, JSON.stringify(manifest), { flag: "wx" });
    await fs.rename(pointer, path.join(dir, "current.json"));
    return { ...info, mode: "ready" };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}
