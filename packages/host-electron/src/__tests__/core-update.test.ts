import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { compatible, extractCore, stageCore } from "../core-update";

const info = { latest_version: "1.1.0", release_url: "https://github.com/OpenBayLab/CrabUI/releases/tag/1.1.0" };
const manifest = {
  host: { min_api: 1, max_api: 1, min_version: "0.9.0" },
  version: "1.1.0", desktop_release: "1.0.0",
  core: { filename: "crabui-core-1.1.0.tar.gz", size: 100, sha256: "a".repeat(64) },
};

const entries = ["core.cjs", "l2-shell/index.html", "assets/sdk/crabui-sdk.js", "assets/fonts/fonts.css",
  ...Array.from({ length: 11 }, (_, i) => ["manifest.yaml", "dist/index.html", "icons/light.svg", "icons/dark.svg"]
    .map(file => "assets/preinstalled-apps/app" + i + "/" + file)).flat()];

function archive(files = entries, empty?: string) {
  const blocks: Buffer[] = [];
  for (const name of files) {
    const block = Buffer.alloc(512);
    block.write(name);
    block.write(name === empty ? "00000000000" : "00000000001", 124);
    block.write("        0", 148);
    block.write("ustar", 257);
    block.write(block.reduce((n, b) => n + b, 0).toString(8).padStart(6, "0"), 148);
    blocks.push(block);
    if (name !== empty) blocks.push(Buffer.alloc(512, 42));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

describe("Core updates", () => {
  it("checks Host version and API independently and directs older hosts to the required release", async () => {
    expect(compatible(manifest, "1.1.0", "0.9.1")).toBe(true);
    expect(compatible({ ...manifest, host: { ...manifest.host, min_api: 2, max_api: 2 } }, "1.1.0", "3.0.0")).toBe(false);
    expect(() => compatible(manifest, "1.0.0", "1.1.0")).toThrow();
    const next = await stageCore("", "1.0.1", "0.8.0", info, async url => {
      expect(url).toMatch(/\/download\/1\.1\.0\/crabui-update-1\.1\.0\.json$/);
      return Buffer.from(JSON.stringify(manifest));
    });
    expect(next.mode).toBe("desktop");
    expect(next.release_url.endsWith("/1.0.0")).toBe(true);
    await expect(stageCore("", "1.0.1", "1.0.1", { ...info, release_url: "http://example.org" })).rejects.toThrow();
  });

  it("validates manifest field types before trusting a release", () => {
    for (const malformed of [
      { ...manifest, desktop_release: ["1.1.0"] },
      { ...manifest, host: { ...manifest.host, min_version: ["0.9.0"] } },
      { ...manifest, core: { ...manifest.core, sha256: [manifest.core.sha256] } },
    ]) {
      expect(() => compatible(malformed as unknown as typeof manifest, "1.1.0", "1.0.1")).toThrow("Invalid Core manifest");
    }
  });

  it("rejects unsafe redirects, oversized metadata and incomplete downloads without moving the pointer", async () => {
    const base = path.resolve(".tmp");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, "interrupted-"));
    const pointer = path.join(dir, "current.json");
    const prior = JSON.stringify({ version: "1.0.0" });
    try {
      await fs.writeFile(pointer, prior);
      const fetch = vi.fn<typeof globalThis.fetch>();
      vi.stubGlobal("fetch", fetch);
      const stage = () => stageCore(dir, "1.0.1", "1.0.1", info);
      for (const location of ["http://github.com/x", "https://github.com.other.invalid/x", "https://127.0.0.1/x"]) {
        fetch.mockClear().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location } }));
        await expect(stage()).rejects.toThrow("Untrusted");
        expect(fetch).toHaveBeenCalledTimes(1);
      }
      fetch.mockResolvedValueOnce(new Response("x".repeat(65537)));
      await expect(stage()).rejects.toThrow("size limit");
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(manifest))).mockRejectedValueOnce(new Error("offline"));
      await expect(stage()).rejects.toThrow("offline");
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(manifest))).mockResolvedValueOnce(new Response("short"));
      await expect(stage()).rejects.toThrow("checksum");
      fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
      await expect(stage()).resolves.toMatchObject({ mode: "desktop" });
      expect(await fs.readFile(pointer, "utf8")).toBe(prior);
      expect(await fs.readdir(dir)).toEqual(["current.json"]);
    } finally {
      vi.unstubAllGlobals();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("publishes the pointer only after verifying the complete archive, even across repeated checks", async () => {
    const bytes = archive();
    const descriptor = { ...manifest, core: { ...manifest.core,
      size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } };
    const base = path.resolve(".tmp");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, "core-stage-"));
    const stage = (payload: Buffer | null) => stageCore(dir, "1.0.1", "1.0.1", info, async url =>
      url.endsWith(".json") ? Buffer.from(JSON.stringify(descriptor)) : payload && Buffer.from(payload));
    try {
      await expect(stage(null)).rejects.toThrow("Missing");
      await expect(stage(bytes.subarray(1))).rejects.toThrow("checksum");
      await expect(fs.access(path.join(dir, "current.json"))).rejects.toThrow();
      await expect(stage(bytes)).resolves.toMatchObject({ mode: "ready" });
      await expect(stage(null)).resolves.toMatchObject({ mode: "ready" });
      expect(JSON.parse(await fs.readFile(path.join(dir, "current.json"), "utf8"))).toEqual(descriptor);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("never publishes an incomplete update even with a matching release hash", async () => {
    const base = path.resolve(".tmp");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, "core-incomplete-"));
    const prior = JSON.stringify({ ...manifest, version: "1.0.1" });
    try {
      const current = path.join(dir, "current.json");
      await fs.writeFile(current, prior);
      const missing = "assets/preinstalled-apps/app0/dist/index.html";
      for (const bytes of [archive(entries.filter(name => name !== missing)), archive(entries, "core.cjs"),
        archive(entries, "l2-shell/index.html"), archive(entries, missing), archive(entries.map(f => f === missing ? f.toUpperCase() : f)),
        archive([...entries, "assets/SDK/CrabUI-SDK.js"])]) {
        const descriptor = { ...manifest, core: { ...manifest.core,
          size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } };
        await expect(stageCore(dir, "1.0.1", "1.0.1", info, async url =>
          url.endsWith(".json") ? Buffer.from(JSON.stringify(descriptor)) : Buffer.from(bytes))).rejects.toThrow();
        expect(await fs.readFile(current, "utf8")).toBe(prior);
        expect(await fs.readdir(dir)).toEqual(["current.json"]);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects invalid hashes, symlinks, traversal, device names and incomplete archives", async () => {
    await expect(extractCore(Buffer.alloc(100), manifest.core, "")).rejects.toThrow("checksum");
    for (const [name, flag] of [["assets/../a", "0"], ["assets/a", "2"], ["assets/COM1.txt", "0"], ["l2-shell/a\\b", "0"]]) {
      const raw = Buffer.alloc(1536);
      raw.write(name);
      raw.write("00000000000", 124);
      raw.write("        " + flag, 148);
      raw.write("ustar", 257);
      raw.write(raw.reduce((n, b) => n + b, 0).toString(8).padStart(6, "0"), 148);
      const bytes = gzipSync(raw);
      await expect(extractCore(bytes, {
        ...manifest.core, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
      }, "")).rejects.toThrow("Invalid Core archive");
    }
  });
});
