import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const HOST_ELECTRON_DIR = path.join(ROOT_DIR, "packages", "host-electron");

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

let wasmInitialized = false;

async function ensureResvgInitialized(hostRequire) {
  const resvgMod = hostRequire("@resvg/resvg-wasm");
  if (!wasmInitialized) {
    const wasmPath = hostRequire.resolve("@resvg/resvg-wasm/index_bg.wasm");
    const wasmBytes = await fs.readFile(wasmPath);
    await resvgMod.initWasm(wasmBytes);
    wasmInitialized = true;
  }
  return resvgMod.Resvg;
}

async function renderPng(Resvg, svgPath, widthPx) {
  const svgText = await fs.readFile(svgPath, "utf8");
  const renderer = new Resvg(svgText, {
    fitTo: {
      mode: "width",
      value: widthPx,
    },
    font: {
      loadSystemFonts: false,
    },
  });
  const rendered = renderer.render();
  return rendered.asPng();
}

async function renderSvgToPng(Resvg, svgPath, outPngPath, widthPx) {
  const pngBytes = await renderPng(Resvg, svgPath, widthPx);
  await fs.mkdir(path.dirname(outPngPath), { recursive: true });
  await fs.writeFile(outPngPath, pngBytes);
}

async function renderWindowsIcon(Resvg, svgPath, output) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const parts = [header];
  let offset = header.length;
  for (const [index, size] of sizes.entries()) {
    const png = await renderPng(Resvg, svgPath, size);
    const entry = 6 + index * 16;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    parts.push(png);
    offset += png.length;
  }
  await fs.writeFile(output, Buffer.concat(parts));
}

export async function buildCore(outfile) {
  await esbuild({
    entryPoints: [path.join(HOST_ELECTRON_DIR, "src", "core-worker.ts")],
    outfile, bundle: true, platform: "node", target: "node20", format: "cjs",
    conditions: ["crabui-src"],
    external: ["cpu-features", "bufferutil", "utf-8-validate"],
    loader: { ".node": "empty" },
  });
}

export async function buildHostElectron() {
  const hostPkgJsonPath = path.join(HOST_ELECTRON_DIR, "package.json");
  if (!(await pathExists(hostPkgJsonPath))) {
    return false;
  }

  const hostDistDir = path.join(HOST_ELECTRON_DIR, "dist");
  const appStageDir = path.join(hostDistDir, "app");
  const buildIconsDir = path.join(hostDistDir, "build-icons");
  const trayIconsDir = path.join(hostDistDir, "tray-icons");
  const iconsSrcDir = path.join(HOST_ELECTRON_DIR, "icons");

  await fs.rm(hostDistDir, { recursive: true, force: true });
  await Promise.all([
    fs.mkdir(appStageDir, { recursive: true }),
    fs.mkdir(buildIconsDir, { recursive: true }),
    fs.mkdir(trayIconsDir, { recursive: true }),
  ]);

  const hostRequire = createRequire(hostPkgJsonPath);
  const Resvg = await ensureResvgInitialized(hostRequire);

  await renderWindowsIcon(Resvg, path.join(iconsSrcDir, "logo.svg"), path.join(buildIconsDir, "icon.ico"));
  await renderSvgToPng(
    Resvg,
    path.join(iconsSrcDir, "logo.svg"),
    path.join(buildIconsDir, "icon.png"),
    1024
  );

  const traySpecs = [
    { svg: "logo-tray.svg", base: "tray-light" },
    { svg: "logo-tray-dark.svg", base: "tray-dark" },
    { svg: "logo-tray-template.svg", base: "tray-templateTemplate" },
    { svg: "logo-tray-template-dark.svg", base: "tray-template-dark" },
  ];

  for (const spec of traySpecs) {
    const srcSvg = path.join(iconsSrcDir, spec.svg);
    await renderSvgToPng(
      Resvg,
      srcSvg,
      path.join(trayIconsDir, `${spec.base}.png`),
      16
    );
    await renderSvgToPng(
      Resvg,
      srcSvg,
      path.join(trayIconsDir, `${spec.base}@2x.png`),
      32
    );
  }

  await buildCore(path.join(hostDistDir, "core.cjs"));
  await esbuild({
    entryPoints: [path.join(HOST_ELECTRON_DIR, "src", "main.ts")],
    outfile: path.join(appStageDir, "main.cjs"),
    bundle: true,
    platform: "node",
    target: "node20",
    format: "cjs",
    conditions: ["crabui-src"],
    external: ["electron", "cpu-features", "bufferutil", "utf-8-validate"],
    loader: {
      ".node": "empty",
    },
    sourcemap: true,
  });

  const rootPkg = JSON.parse(
    await fs.readFile(path.join(ROOT_DIR, "package.json"), "utf8")
  );
  const stagedAppPkg = {
    name: "crabui",
    productName: "CrabUI",
    version: rootPkg.version || "0.2.0",
    description: "CrabUI Desktop Shell and App Runtime for CLI Harnesses",
    author: "CrabUI Contributors <noreply@crabui.local>",
    homepage: "https://crabui.local",
    license: "MIT",
    main: "main.cjs",
  };

  await fs.writeFile(
    path.join(appStageDir, "package.json"),
    `${JSON.stringify(stagedAppPkg, null, 2)}\n`,
    "utf8"
  );

  return true;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildHostElectron();
}
