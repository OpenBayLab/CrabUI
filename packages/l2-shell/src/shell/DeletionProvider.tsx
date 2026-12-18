import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { ModalDialog, Button } from "@crabui/ui";
import { useI18n } from "../state/shellStore";

type Deletion = {
  kind: "session" | "sessions" | "workspace" | "mounted" | "file" | "folder" | "shortcut" | "items";
  names: string[];
  execute: () => Promise<void> | void;
};

const DeleteContext = createContext<(request: Deletion) => void>(() => undefined);
export const useDeleteConfirm = () => useContext(DeleteContext);

export function DeletionProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [request, setRequest] = useState<Deletion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const cancel = () => {
    if (!running.current) {
      setRequest(null);
      setError("");
    }
  };
  const confirm = async () => {
    if (!request || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await request.execute();
      setRequest(null);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const labels = {
    session: t("删除会话", "Delete session"),
    sessions: t("清空工作区会话", "Clear workspace sessions"),
    workspace: t("删除工作区", "Delete workspace"),
    mounted: t("解除工作区挂载", "Unmount workspace"),
    file: t("删除文件", "Delete file"),
    folder: t("删除文件夹", "Delete folder"),
    shortcut: t("删除快捷方式", "Delete shortcut"),
    items: t("删除所选项目", "Delete selected items"),
  };
  const kind = request?.kind;
  const consequence = kind === "mounted"
    ? t("解除挂载后将删除该工作区的会话历史，宿主机上的文件会保留。", "Chat history will be deleted. Files on the host will be kept.")
    : kind === "shortcut"
      ? t("只删除快捷方式，目标将保留。", "Only shortcuts are removed. Their targets are kept.")
      : kind === "workspace"
        ? t("工作区内的文件、子目录和会话历史将一并删除，无法撤销。", "All workspace files, folders and chat history will be permanently deleted.")
      : kind === "folder" || kind === "items"
        ? t("包含的文件和子目录将一并删除，无法撤销。", "All contents will be deleted. This cannot be undone.")
        : kind === "session" || kind === "sessions"
          ? t("会话历史将被删除，无法撤销。", "Conversation history will be deleted permanently.")
          : t("文件将被删除，无法撤销。", "The file will be permanently deleted.");
  return (
    <DeleteContext.Provider value={setRequest}>
      {children}
      {request && <ModalDialog title={labels[request.kind]} role="alertdialog" zIndex={9680}
        closeLabel={t("关闭", "Close")} onClose={cancel} footer={<>
          <Button data-autofocus="true" disabled={busy} variant="secondary" onClick={cancel}>{t("取消", "Cancel")}</Button>
          <Button disabled={busy} variant="danger" onClick={() => void confirm()}>
            {kind === "mounted" ? t("确认解除挂载", "Unmount") : t("确认删除", "Delete")}
          </Button>
        </>}>
        <div style={{ overflowWrap: "anywhere", fontWeight: 700 }}>
          {request.names.slice(0, 3).join(t("、", ", "))}
          {request.names.length > 1 && t(`（共 ${request.names.length} 项）`, ` (${request.names.length} items)`)}
        </div>
        <p>{consequence}</p>
        {error && <div role="alert" style={{ overflowWrap: "anywhere" }}>{error}</div>}
      </ModalDialog>}
    </DeleteContext.Provider>
  );
}
