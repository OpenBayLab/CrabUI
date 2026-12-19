import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { buildCore } from "./build-host-electron.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { version } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const host = JSON.parse(await fs.readFile(path.join(root, "packages/host-electron/core-compatibility.json"), "utf8"));
const output = path.join(root, "dist/core");
const worker = path.join(root, "packages/host-electron/dist/core.cjs");
await buildCore(worker);

const blocks = [];
async function add(source, name) {
  const stat = await fs.lstat(source);
  if (stat.isDirectory()) {
    for (const entry of (await fs.readdir(source)).sort()) {
      if (!entry.startsWith(".") && entry !== "node_modules") await add(path.join(source, entry), name + "/" + entry);
    }
    return;
  }
  if (!stat.isFile()) throw new Error("Unexpected archive entry: " + name);
  const bytes = await fs.readFile(source);
  const header = Buffer.alloc(512);
  const split = name.lastIndexOf("/");
  const prefix = name.slice(0, Math.max(0, split));
  const base = name.slice(split + 1);
  if (Buffer.byteLength(prefix) > 155 || Buffer.byteLength(base) > 100) throw new Error("Path too long: " + name);
  header.write(base);
  header.write(prefix, 345);
  header.write("0000644\0" + "0000000\0".repeat(2), 100);
  header.write(bytes.length.toString(8).padStart(11, "0"), 124);
  header.write("00000000000\0        0", 136);
  header.write("ustar\x0000", 257);
  header.write(header.reduce((sum, b) => sum + b, 0).toString(8).padStart(6, "0") + "\0 ", 148);
  blocks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
}
await add(worker, "core.cjs");
await add(path.join(root, "assets"), "assets");
await add(path.join(root, "packages/l2-shell/dist"), "l2-shell");
blocks.push(Buffer.alloc(1024));
const archive = gzipSync(Buffer.concat(blocks));
const filename = "crabui-core-" + version + ".tar.gz";
const manifest = {
  version, host,
  core: { filename, size: archive.length, sha256: createHash("sha256").update(archive).digest("hex") },
  desktop_release: version,
};
await fs.mkdir(output, { recursive: true });
await fs.writeFile(path.join(output, filename), archive);
await fs.writeFile(path.join(output, "crabui-update-" + version + ".json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("Core release", version, filename, archive.length, "bytes");
