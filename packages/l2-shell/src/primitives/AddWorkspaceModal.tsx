import { hostPathKey, joinHostPath } from "../hostPath";
import { useCallback, useEffect, useRef, useState } from "react";
import { FolderOpen, FolderPlus, LockSimple } from "@phosphor-icons/react";
import type { HostFsListResult, WorkspaceSummary } from "@crabui/shell-bridge";
import {
  Button,
  CircleButton,
  ModalDialog,
  TextField,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { HostFolderBrowser } from "./HostFolderBrowser";

export type WorkspaceModalMode = "create" | "mount" | null;

export function WorkspaceHeaderActions({
  size = 24,
  iconSize = 12.5,
  onOpenMode,
}: {
  size?: number;
  iconSize?: number;
  onOpenMode: (mode: "create" | "mount") => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const createLabel = t("新建工作区", "New Workspace");
  const mountLabel = t("添加工作区", "Add Workspace");

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
      <CircleButton
        data-fm-create-workspace="true"
        size={size}
        title={createLabel}
        aria-label={createLabel}
        onClick={() => onOpenMode("create")}
        style={{ color: theme.textSecondary }}
      >
        <FolderPlus size={iconSize} weight="bold" aria-hidden="true" />
      </CircleButton>
      <CircleButton
        data-fm-mount-workspace="true"
        size={size}
        title={mountLabel}
        aria-label={mountLabel}
        onClick={() => onOpenMode("mount")}
        style={{ color: theme.textSecondary }}
      >
        <FolderOpen size={iconSize} weight="bold" aria-hidden="true" />
      </CircleButton>
    </div>
  );
}

export function WorkspaceActionModal({
  mode,
  onClose,
  onSuccess,
}: {
  mode: WorkspaceModalMode;
  onClose: () => void;
  onSuccess: (created: WorkspaceSummary) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const { dataRoot, createWorkspace, mountWorkspace, listHostDirectories } =
    useShellStore();

  const [projectName, setProjectName] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [hostListing, setHostListing] = useState<HostFsListResult | null>(null);
  const [hostLoading, setHostLoading] = useState(false);
  const [selectedChildName, setSelectedChildName] = useState<string | null>(
    null
  );

  const createInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);

  const loadSegments = useCallback(
    (segments?: string[]) => {
      const seq = ++loadSeqRef.current;
      setHostLoading(true);
      setErrorText(null);
      void listHostDirectories(segments)
        .then((res) => {
          if (seq !== loadSeqRef.current) return;
          setHostListing(res);
          const firstMountable = res.entries.find((e) => e.mountable);
          setSelectedChildName(firstMountable ? firstMountable.name : null);
        })
        .catch((err) => {
          if (seq !== loadSeqRef.current) return;
          setErrorText(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (seq === loadSeqRef.current) {
            setHostLoading(false);
          }
        });
    },
    [listHostDirectories]
  );

  useEffect(() => {
    setErrorText(null);
    setSubmitting(false);
    if (mode === "create") {
      setProjectName("");
      const id = requestAnimationFrame(() => {
        createInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
    if (mode === "mount") {
      setHostListing(null);
      setSelectedChildName(null);
      loadSegments(undefined);
    }
  }, [loadSegments, mode]);

  if (!mode) return null;

  const workspaceRootLabel = dataRoot
    ? joinHostPath(dataRoot, "workspaces")
    : "~/.crabui_data/workspaces";

  if (mode === "create") {
    const cleanCreateName = projectName
      .trim()
      .replace(/[\\/]+/g, "-")
      .replace(/^\.+/, "");
    const canCreate = Boolean(cleanCreateName) && !submitting;

    const handleConfirmCreate = () => {
      if (!canCreate) return;
      setSubmitting(true);
      setErrorText(null);
      void createWorkspace(cleanCreateName)
        .then((ws) => {
          onSuccess(ws);
        })
        .catch((err) => {
          setErrorText(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          setSubmitting(false);
        });
    };

    return (
      <ModalDialog
        role="dialog"
        title={t("新建工作区", "New Workspace")}
        closeLabel={t("关闭", "Close")}
        width={416}
        onClose={onClose}
        onEnterConfirm={handleConfirmCreate}
        cardWrapperProps={{ "data-create-workspace-modal": "true" }}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={onClose}>
              {t("取消", "Cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!canCreate}
              data-confirm-workspace="true"
              onClick={handleConfirmCreate}
            >
              {t("创建工作区", "Create Workspace")}
            </Button>
          </>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: theme.textSecondary,
              }}
            >
              {t("工作区目录名称", "Workspace Directory Name")}
            </span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 12,
                fontWeight: 660,
                color: theme.accentCoral,
              }}
            >
              <LockSimple size={11} weight="fill" aria-hidden="true" />
              {t("固定在 CrabUI 数据目录下", "Locked to CrabUI data root")}
            </span>
          </div>

          <TextField
            ref={createInputRef}
            data-autofocus="true"
            aria-label={t("工作区目录名称", "Workspace Directory Name")}
            token={theme.inputWell}
            height={34}
            monospace
            prefix={
              <span
                aria-hidden="true"
                style={{
                  fontSize: 12,
                  fontWeight: 680,
                  color: theme.textMuted,
                  fontFamily: "var(--crabui-font-mono)",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  maxWidth: 196,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                workspaces/
              </span>
            }
            value={projectName}
            onChange={(e) => {
              setProjectName(e.target.value);
              if (errorText) setErrorText(null);
            }}
            placeholder="test_workspace"
            data-ws-name-input="true"
          />

          {errorText && (
            <div
              role="alert"
              style={{
                fontSize: 12,
                fontWeight: 650,
                color: theme.dangerText,
              }}
            >
              {errorText}
            </div>
          )}

          <div
            style={{
              fontSize: 12,
              lineHeight: 1.48,
              color: theme.textMuted,
              wordBreak: "break-all",
            }}
          >
            {t(
              `工作区根目录将锁定为 ${joinHostPath(workspaceRootLabel, cleanCreateName || "<项目名>")}，仅可浏览该目录及其子目录。`,
              `Workspace root is locked to ${joinHostPath(workspaceRootLabel, cleanCreateName || "<name>")} (parent directories are inaccessible).`
            )}
          </div>
        </div>
      </ModalDialog>
    );
  }

  const selectedChild = selectedChildName
    ? hostListing?.entries.find((e) => e.name === selectedChildName) ?? null
    : null;
  const canMount =
    !submitting &&
    Boolean(selectedChild ? selectedChild.mountable : hostListing?.mountable);
  const resolvedMountPath = selectedChild
    ? selectedChild.hostPath
    : hostListing?.hostPath ?? "";

  const handleConfirmMount = () => {
    if (!canMount || !resolvedMountPath) return;
    setSubmitting(true);
    setErrorText(null);
    void mountWorkspace(resolvedMountPath)
      .then((ws) => {
        onSuccess(ws);
      })
      .catch((err) => {
        setErrorText(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setSubmitting(false);
      });
  };

  return (
    <ModalDialog
      role="dialog"
      title={t(
        "添加工作区 · 选择设备文件夹",
        "Add Workspace · Choose Device Folder"
      )}
      closeLabel={t("关闭", "Close")}
      width={544}
      onClose={onClose}
      onEnterConfirm={handleConfirmMount}
      cardWrapperProps={{ "data-mount-workspace-modal": "true" }}
      footer={
        <div
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <div
            data-mount-selected-path="true"
            style={{
              minWidth: 0,
              flex: 1,
              fontSize: 12,
              fontFamily: "var(--crabui-font-mono)",
              color: canMount ? theme.textSecondary : theme.textMuted,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {canMount
              ? `${t("已选：", "Selected: ")}${resolvedMountPath}`
              : t(
                  "请选择一个非系统根/非数据根的项目文件夹",
                  "Select a valid project folder"
                )}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexShrink: 0,
            }}
          >
            <Button variant="secondary" size="sm" onClick={onClose}>
              {t("取消", "Cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!canMount}
              data-confirm-workspace="true"
              onClick={handleConfirmMount}
            >
              {t("选择此文件夹", "Choose Folder")}
            </Button>
          </div>
        </div>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <HostFolderBrowser
          currentSegments={hostListing?.segments ?? []}
          entries={hostListing?.entries ?? []}
          locations={hostListing?.locations ?? []}
          loading={hostLoading}
          selectedChildName={selectedChildName}
          onSelectChildName={setSelectedChildName}
          onNavigateSegments={(nextSegs) => loadSegments(nextSegs)}
          height={252}
          rowHeight={34}
          emptyHint={t(
            "当前文件夹下无子目录 · 可直接选择当前文件夹",
            "No subfolders · You can choose this folder directly"
          )}
        />
        {errorText && (
          <div
            role="alert"
            style={{
              fontSize: 12,
              fontWeight: 650,
              color: theme.dangerText,
            }}
          >
            {errorText}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}

export function DataRootMigrateModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const { dataRoot, listHostDirectories, migrateDataRoot } = useShellStore();

  const [hostListing, setHostListing] = useState<HostFsListResult | null>(null);
  const [hostLoading, setHostLoading] = useState(false);
  const [selectedChildName, setSelectedChildName] = useState<string | null>(
    null
  );
  const [folderName, setFolderName] = useState(".crabui_data");
  const [errorText, setErrorText] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadSegments = useCallback(
    (segments?: string[]) => {
      const seq = ++loadSeqRef.current;
      setHostLoading(true);
      setErrorText(null);
      void listHostDirectories(segments)
        .then((res) => {
          if (seq !== loadSeqRef.current) return;
          setHostListing(res);
          setSelectedChildName(null);
        })
        .catch((err) => {
          if (seq !== loadSeqRef.current) return;
          setErrorText(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (seq === loadSeqRef.current) {
            setHostLoading(false);
          }
        });
    },
    [listHostDirectories]
  );

  useEffect(() => {
    if (!open) return;
    setHostListing(null);
    setSelectedChildName(null);
    setFolderName(".crabui_data");
    setErrorText(null);
    loadSegments(undefined);
  }, [loadSegments, open]);

  if (!open) return null;

  const selectedChild = selectedChildName
    ? hostListing?.entries.find((e) => e.name === selectedChildName) ?? null
    : null;
  const parentPath = selectedChild
    ? selectedChild.hostPath
    : hostListing?.hostPath ?? "";
  const validParent = Boolean(parentPath && parentPath !== "/");
  const cleanLeaf = folderName.trim().replace(/[\\/]+/g, "-");
  const candidateRoot =
    validParent && cleanLeaf && cleanLeaf !== "." && cleanLeaf !== ".."
      ? joinHostPath(parentPath, cleanLeaf)
      : "";

  const curNorm = hostPathKey(dataRoot);
  const nextNorm = hostPathKey(candidateRoot);
  const isSame = Boolean(candidateRoot && curNorm === nextNorm);
  const isNested = Boolean(
    candidateRoot &&
      (nextNorm.startsWith(`${curNorm}/`) || curNorm.startsWith(`${nextNorm}/`))
  );
  const canMigrate = Boolean(candidateRoot && !isSame && !isNested);

  const handleConfirm = () => {
    if (!canMigrate) return;
    onClose();
    void migrateDataRoot(candidateRoot).catch(() => undefined);
  };

  const folderInputLabel = t("数据目录文件夹名", "Data Directory Folder Name");

  return (
    <ModalDialog
      role="dialog"
      title={t(
        "更改数据存储根目录 · 自动迁移",
        "Change Data Root · Auto-Migrate"
      )}
      closeLabel={t("关闭", "Close")}
      width={548}
      onClose={onClose}
      onEnterConfirm={handleConfirm}
      cardWrapperProps={{ "data-migrate-dataroot-modal": "true" }}
      footer={
        <div
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <div
            data-migrate-target-preview="true"
            style={{
              minWidth: 0,
              flex: 1,
              fontSize: 12,
              fontFamily: "var(--crabui-font-mono)",
              color: canMigrate ? theme.textSecondary : theme.textMuted,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {canMigrate
              ? `${t("迁移至：", "Migrate to: ")}${candidateRoot}`
              : isSame
                ? t("目标路径与当前数据目录相同", "Same as current data root")
                : isNested
                  ? t(
                      "目标路径不可与当前数据目录互相嵌套",
                      "Target path cannot nest with current data root"
                    )
                  : t(
                      "请选择有效的目标父目录与名称",
                      "Select a valid target location"
                    )}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexShrink: 0,
            }}
          >
            <Button variant="secondary" size="sm" onClick={onClose}>
              {t("取消", "Cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!canMigrate}
              data-confirm-migrate-dataroot="true"
              onClick={handleConfirm}
            >
              {t("确认并自动迁移", "Confirm & Migrate")}
            </Button>
          </div>
        </div>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <HostFolderBrowser
          currentSegments={hostListing?.segments ?? []}
          entries={hostListing?.entries ?? []}
          locations={hostListing?.locations ?? []}
          loading={hostLoading}
          selectedChildName={selectedChildName}
          onSelectChildName={setSelectedChildName}
          onNavigateSegments={(nextSegs) => loadSegments(nextSegs)}
          height={214}
          rowHeight={33}
          emptyHint={t(
            "将在当前目录下创建数据根目录",
            "Data root will be placed inside this folder"
          )}
        />

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: theme.textSecondary,
            }}
          >
            {folderInputLabel}
          </span>
          <TextField
            aria-label={folderInputLabel}
            token={theme.inputWell}
            height={32}
            monospace
            prefix={
              <span
                aria-hidden="true"
                style={{
                  fontSize: 12,
                  fontWeight: 660,
                  color: theme.textMuted,
                  fontFamily: "var(--crabui-font-mono)",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  maxWidth: 260,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {parentPath
                  ? parentPath === "/"
                    ? "/"
                    : `${parentPath}/`
                  : "/"}
              </span>
            }
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            data-dataroot-folder-input="true"
          />
          {errorText && (
            <div
              role="alert"
              style={{
                fontSize: 12,
                fontWeight: 650,
                color: theme.dangerText,
              }}
            >
              {errorText}
            </div>
          )}
          <span style={{ fontSize: 12, color: theme.textMuted }}>
            {t(
              "确认后 CrabUI 将自动把 configs/、workspaces/、apps/、sessions/、notifications/、logs/ 完整迁移至新位置（外部挂载工作区原路径保持不变）。",
              "CrabUI will automatically migrate configs/, workspaces/, apps/, sessions/, notifications/, and logs/ to the new root (mounted external workspaces remain in place)."
            )}
          </span>
        </div>
      </div>
    </ModalDialog>
  );
}
