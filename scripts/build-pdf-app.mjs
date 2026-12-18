import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PDF_APP_DIR = path.join(ROOT_DIR, "builtin-apps", "pdf");
const PDF_DIST_DIR = path.join(PDF_APP_DIR, "dist");
const VITE_BIN = path.join(ROOT_DIR, "node_modules", "vite", "bin", "vite.js");

function runViteBuild() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [VITE_BIN, "build"], {
      cwd: PDF_APP_DIR,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`vite build failed for builtin-apps/pdf (code ${code})`));
    });
  });
}

export async function buildPdfApp() {
  await runViteBuild();

  const requireFromPdfApp = createRequire(path.join(PDF_APP_DIR, "package.json"));
  const pdfjsPkgJson = requireFromPdfApp.resolve("pdfjs-dist/package.json");
  const pdfjsRoot = path.dirname(pdfjsPkgJson);

  await Promise.all([
    fs.copyFile(
      path.join(pdfjsRoot, "build", "pdf.worker.min.mjs"),
      path.join(PDF_DIST_DIR, "pdf.worker.min.mjs")
    ),
    fs.cp(path.join(pdfjsRoot, "cmaps"), path.join(PDF_DIST_DIR, "cmaps"), {
      recursive: true,
    }),
    fs.cp(
      path.join(pdfjsRoot, "standard_fonts"),
      path.join(PDF_DIST_DIR, "standard_fonts"),
      { recursive: true }
    ),
  ]);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildPdfApp();
}
