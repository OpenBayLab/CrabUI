import { bootstrapL1, resolveBootstrapDataRoot, type L1RuntimeInstance, type BootstrapL1Options } from "@crabui/l1";

const parent = process.parentPort;
let runtime: L1RuntimeInstance | undefined;
let prepared: Parameters<NonNullable<BootstrapL1Options["onUpdate"]>>[1] | undefined;

let resolveRestart: ((accepted: boolean) => void) | undefined;

async function boot(paths: { assetsRoot: string; l2DistDir: string; automatic: boolean; running?: string; canRestart?: boolean }) {
  const { dataRoot } = await resolveBootstrapDataRoot({ explicitDataDir: process.env.CRABUI_DATA_DIR?.trim() || undefined });
  runtime = await bootstrapL1({
    dataRoot,
    assetsRoot: paths.assetsRoot,
    l2DistDir: paths.l2DistDir,
    onOpenExternalUrl: url => parent.postMessage({ type: "open", url }),
    currentVersion: paths.running,
    onQuit: restart => parent.postMessage({ type: "quit", restart }),
    onRestartForUpdate: paths.canRestart ? version => new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolveRestart?.(false), 8000);
      resolveRestart = accepted => {
        clearTimeout(timer);
        resolveRestart = undefined;
        resolve(accepted);
      };
      parent.postMessage({ type: "prepareRestart", version });
    }) : undefined,
    onUpdate: paths.automatic ? (info, done) => {
      prepared = done;
      parent.postMessage({ type: "update", info });
    } : undefined,
  });
  runtime.onPreferenceSummaryChanged(pref => parent.postMessage({ type: "preference", pref }));
  parent.postMessage({ type: "ready", port: runtime.port, url: runtime.url, pref: runtime.getPreferenceSummary() });
}

parent.on("message", ({ data }) => {
  if (data.type === "start") {
    void boot(data.paths).catch(err => parent.postMessage({ type: "error", message: String(err) }));
  } else if (data.type === "close") {
    void runtime?.close().finally(() => process.exit(0));
  } else if (data.type === "log") {
    void runtime?.appendAppConsoleLog(data.entry).catch(() => undefined);
  } else if (data.type === "restartPrepared") {
    resolveRestart?.(data.accepted === true);
  } else if (data.type === "updated") {
    prepared?.(data.info);
  }
});
