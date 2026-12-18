import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapL1 } from "./bootstrap";
import { pathExists, resolveBootstrapDataRoot } from "./object-runtime/index";

interface ParsedCliArgs {
  command: string | undefined;
  dataDir?: string;
  port?: number;
  explicitPort: boolean;
  help: boolean;
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
  let command: string | undefined;
  let dataDir: string | undefined;
  let port: number | undefined;
  let explicitPort = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--data-dir") {
      const next = argv[++i];
      if (!next) {
        throw new Error("Missing value for --data-dir");
      }
      dataDir = next;
      continue;
    }
    if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
      continue;
    }
    if (arg === "--port") {
      const next = argv[++i];
      if (!next || !/^\d+$/.test(next)) {
        throw new Error("Invalid value for --port");
      }
      port = Number(next);
      explicitPort = true;
      continue;
    }
    if (arg.startsWith("--port=")) {
      const val = arg.slice("--port=".length);
      if (!/^\d+$/.test(val)) {
        throw new Error("Invalid value for --port");
      }
      port = Number(val);
      explicitPort = true;
      continue;
    }
    if (!arg.startsWith("-") && !command) {
      command = arg;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return { command, dataDir, port, explicitPort, help };
}

async function resolveDefaultPaths(): Promise<{
  assetsRoot: string;
  l2DistDir: string | undefined;
}> {
  const cliDir = path.dirname(fileURLToPath(import.meta.url));

  const bundledAssets = path.resolve(cliDir, "assets");
  const repoAssets = path.resolve(cliDir, "..", "..", "..", "assets");
  const assetsRoot = (await pathExists(bundledAssets))
    ? bundledAssets
    : repoAssets;

  const bundledL2 = path.resolve(cliDir, "l2-shell");
  const repoL2 = path.resolve(cliDir, "..", "..", "l2-shell", "dist");
  const l2DistDir = (await pathExists(bundledL2))
    ? bundledL2
    : (await pathExists(repoL2))
      ? repoL2
      : undefined;

  return { assetsRoot, l2DistDir };
}

async function main(): Promise<void> {
  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(
      `${err instanceof Error ? err.message : String(err)}\nUsage: crabui start [--data-dir <dir>] [--port <port>]\n`
    );
    process.exit(1);
    return;
  }

  if (parsed.help) {
    process.stdout.write(
      "Usage: crabui start [--data-dir <dir>] [--port <port>]\n"
    );
    return;
  }

  if (parsed.command !== "start") {
    process.stderr.write(
      "Usage: crabui start [--data-dir <dir>] [--port <port>]\n"
    );
    process.exit(1);
    return;
  }

  const { dataRoot } = await resolveBootstrapDataRoot({
    explicitDataDir: parsed.dataDir,
  });
  const { assetsRoot, l2DistDir } = await resolveDefaultPaths();

  const runtime = await bootstrapL1({
    dataRoot,
    assetsRoot,
    l2DistDir,
    port: parsed.port,
    explicitPort: parsed.explicitPort,
    onQuit: () => {
      setImmediate(() => {
        process.exit(0);
      });
    },
  });

  process.stdout.write(`CrabUI listening on ${runtime.url}\n`);

  let shuttingDown = false;
  const handleSignal = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void runtime.close().finally(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);
}

void main();
