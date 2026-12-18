import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE_MODULES_FONTSOURCE = path.join(ROOT_DIR, "node_modules", "@fontsource");
const OUT_DIR = path.join(ROOT_DIR, "assets", "fonts");
const OUT_FILES_DIR = path.join(OUT_DIR, "files");
const STAMP_PATH = path.join(OUT_DIR, ".stamp.json");

const FONT_SPECS = [
  { pkg: "inter", weights: ["400", "500", "600", "700", "800"] },
  { pkg: "jetbrains-mono", weights: ["400", "500", "600", "700"] },
  { pkg: "lora", weights: ["400", "500", "600", "700"] },
  { pkg: "lxgw-wenkai-tc", weights: ["400", "700"], aliasFamily: "LXGW WenKai" },
  { pkg: "m-plus-rounded-1c", weights: ["400", "500", "700"] },
  { pkg: "noto-sans-mono", weights: ["400", "500", "600", "700"] },
  { pkg: "noto-sans-sc", weights: ["400", "500", "600", "700"] },
  { pkg: "noto-serif-sc", weights: ["400", "500", "600", "700"] },
  { pkg: "nunito", weights: ["400", "500", "600", "700", "800"] },
  { pkg: "source-serif-4", weights: ["400", "600", "700"] },
  { pkg: "zcool-xiaowei", weights: ["400"] },
];

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function collectFonts() {
  const expectedStamp = JSON.stringify(FONT_SPECS);
  if (
    (await fileExists(STAMP_PATH)) &&
    (await fileExists(path.join(OUT_DIR, "fonts.css")))
  ) {
    const existing = await fs.readFile(STAMP_PATH, "utf8");
    if (existing === expectedStamp) {
      return;
    }
  }

  await fs.mkdir(OUT_FILES_DIR, { recursive: true });

  const cssChunks = [];
  const copiedFiles = new Set();

  for (const spec of FONT_SPECS) {
    const pkgDir = path.join(NODE_MODULES_FONTSOURCE, spec.pkg);
    const pkgFilesDir = path.join(pkgDir, "files");

    for (const weight of spec.weights) {
      const cssFile = path.join(pkgDir, `${weight}.css`);
      if (!(await fileExists(cssFile))) {
        continue;
      }
      let rawCss = await fs.readFile(cssFile, "utf8");
      const urlRegex = /url\((['"]?)\.\/files\/([^)'"]+\.woff2)\1\)/g;
      for (const match of rawCss.matchAll(urlRegex)) {
        const woff2Name = match[2];
        if (!copiedFiles.has(woff2Name)) {
          await fs.copyFile(
            path.join(pkgFilesDir, woff2Name),
            path.join(OUT_FILES_DIR, woff2Name)
          );
          copiedFiles.add(woff2Name);
        }
      }

      rawCss = rawCss.replace(
        /,\s*url\((['"]?)\.\/files\/[^)'"]+\.woff\1\)\s*format\((['"]?)woff\2\)/g,
        ""
      );
      cssChunks.push(rawCss.trim());

      if (spec.aliasFamily) {
        const aliased = rawCss
          .replace(
            /font-family:\s*(['"])[^'"]+\1/g,
            `font-family: '${spec.aliasFamily}'`
          )
          .trim();
        cssChunks.push(aliased);
      }
    }
  }

  await fs.writeFile(
    path.join(OUT_DIR, "fonts.css"),
    `${cssChunks.join("\n\n")}\n`,
    "utf8"
  );
  await fs.writeFile(STAMP_PATH, expectedStamp, "utf8");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await collectFonts();
}
