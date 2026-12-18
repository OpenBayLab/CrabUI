import { useEffect, useRef, useState } from "react";
import { DownloadSimple, UploadSimple } from "@phosphor-icons/react";
import type { HostFsListResult, HostTransferProgress } from "@crabui/shell-bridge";
import { Button, ModalDialog, formatBytesLabel, useTheme, type ContextMenuItem } from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { HostFolderBrowser } from "./HostFolderBrowser";

export type TransferTarget = { workspaceDir: string; download?: string[] };

export function transferMenuItem(
  target: TransferTarget,
  open: (target: TransferTarget) => void,
  t: (zh: string, en: string) => string
): ContextMenuItem {
  const Icon = target.download ? DownloadSimple : UploadSimple;
  return {
    id: target.download ? "download" : "upload",
    icon: <Icon size={15} weight="duotone" aria-hidden="true" />,
    label: target.download ? t("下载到本地", "Download to host") : t("上传本地文件或文件夹", "Upload files or folders"),
    onClick: () => open(target),
  };
}

export function HostTransferModal({ target, onClose }: { target: TransferTarget; onClose: () => void }) {
  const { t } = useI18n();
  const theme = useTheme();
  const { listHostDirectories, transferFiles, pushStatusNotice } = useShellStore();
  const [segments, navigate] = useState<string[]>();
  const [listing, setListing] = useState<HostFsListResult>();
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<HostTransferProgress>();
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const upload = !target.download;
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setSelected([]);
    setError("");
    void listHostDirectories(segments, upload).then(result => {
      if (active) setListing(result);
    }).catch(err => {
      if (active) setError(String(err));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [listHostDirectories, segments, upload]);
  useEffect(() => () => abort.current?.abort(), []);
  const cancel = () => {
    if (abort.current) abort.current.abort();
    else onClose();
  };
  const names = target.download ?? selected;
  const folder = !upload && listing?.entries.find(entry => entry.name === selected[0]);
  const submit = async () => {
    if (!listing || loading || abort.current || !names.length) return;
    const controller = new AbortController();
    abort.current = controller;
    const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
    setProgress({ id, bytes: 0, completed: 0, total: names.length, current: names[0] });
    setError("");
    try {
      const result = await transferFiles({
        id, names, direction: upload ? "import" : "export", workspaceDir: target.workspaceDir,
        hostSegments: folder ? folder.segments : listing.segments,
      }, controller.signal, setProgress);
      const summary = result.slice(0, 3).join(t("、", ", ")) + (result.length > 3 ? "…" : "");
      pushStatusNotice(t(`已复制 ${result.length} 项：${summary}`, `Copied ${result.length} items: ${summary}`));
      onClose();
    } catch (err) {
      setError(controller.signal.aborted ? t("传输已取消", "Transfer cancelled") : String(err));
    } finally {
      abort.current = null;
      setProgress(undefined);
    }
  };
  return <ModalDialog role="dialog" width={590} zIndex={9650} onClose={cancel}
    title={upload ? t("上传本地文件或文件夹", "Upload files or folders") : t("下载到本地", "Download to host")}
    closeLabel={t("关闭", "Close")} footer={<>
      <Button variant="secondary" onClick={cancel}>{t("取消", "Cancel")}</Button>
      {!progress && <Button disabled={!names.length || loading || !listing} onClick={() => void submit()}>
        {upload ? t("上传", "Upload") : t("下载", "Download")}
      </Button>}
    </>}>
    {progress ? <div role="status" style={{ overflowWrap: "anywhere" }}>
      {progress.current} · {progress.completed}/{progress.total} · {formatBytesLabel(progress.bytes)}
      <progress style={{ width: "100%" }} aria-label={t("文件传输进度", "Transfer progress")}
        max={progress.total} value={progress.completed} />
    </div> : <>
      <p style={{ fontSize: 13, overflowWrap: "anywhere" }}>{upload
        ? t("选择文件或文件夹，可多选。上传至 ", "Select one or more items. Upload to ") + target.workspaceDir
        : t("选择下载目录，默认使用当前目录。", "Select a folder or use the current directory.")}</p>
      <HostFolderBrowser currentSegments={listing?.segments ?? []} entries={listing?.entries ?? []}
        locations={listing?.locations ?? []} loading={loading} selectedChildName={selected[0] ?? null}
        selectedNames={upload ? selected : undefined} onNavigateSegments={navigate} height={285}
        emptyHint={t("空目录", "Empty folder")}
        onSelectChildName={name => setSelected(prev => !name ? [] : !upload ? [name] :
          prev.includes(name) ? prev.filter(x => x !== name) : [...prev, name])} />
      <div style={{ fontSize: 12, color: theme.textSecondary, overflowWrap: "anywhere", marginTop: 10 }}>
        {upload ? t(`已选 ${selected.length} 项`, `${selected.length} selected`) : (folder ? folder.hostPath : listing?.hostPath)}
        {t(" · 同名时保留两份", " · Keep both on conflict")}
      </div>
    </>}
    {error && <div role="alert" style={{ color: theme.accentCoral }}>{error}</div>}
  </ModalDialog>;
}
