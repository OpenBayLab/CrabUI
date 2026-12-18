import {
  AppWindow as AppWindowIcon,
  ArrowsClockwise,
  ClipboardText,
  Copy,
  FilePlus,
  FolderPlus,
  Info,
  LockKey,
  PencilSimpleLine,
  Scissors,
  Trash,
} from "@phosphor-icons/react";
import type { FsEntryItem } from "@crabui/shell-bridge";
import {
  APP_CATALOG_META,
  FileKindIcon,
  isBuiltinAppId,
  type AppId,
  type ContextMenuItem,
} from "@crabui/ui";
import { isCrabAppId, isL2BuiltinApp } from "../state/windowHelpers";

export function buildSingleFsEntryMenuItems({
  entry,
  t,
  isAppMultiWindow,
  isAppInstalled,
  onOpen,
  onRename,
  onCopy,
  onCut,
  onDelete,
  onUninstallApp,
  onProperties,
}: {
  entry: FsEntryItem;
  t: (zh: string, en: string) => string;
  isAppMultiWindow?: (appId: AppId) => boolean;
  isAppInstalled?: (appId: AppId) => boolean;
  onOpen: () => void;
  onRename: () => void;
  onCopy: () => void;
  onCut: () => void;
  onDelete: () => void;
  onUninstallApp?: (appId: AppId) => void;
  onProperties: () => void;
}): ContextMenuItem[] {
  const isAppShortcut = entry.crablink?.kind === "app";
  const isWorkspaceShortcut = entry.crablink?.kind === "workspace";
  const isAnyShortcut = Boolean(isAppShortcut || isWorkspaceShortcut);
  const targetAppId =
    isAppShortcut && entry.crablink
      ? (entry.crablink.target_id as AppId)
      : undefined;
  const multiInstance = targetAppId
    ? isAppMultiWindow
      ? isAppMultiWindow(targetAppId)
      : isBuiltinAppId(targetAppId)
        ? APP_CATALOG_META[targetAppId].multiInstance
        : true
    : false;
  const canUninstallShortcutApp = Boolean(
    targetAppId &&
      isCrabAppId(targetAppId) &&
      onUninstallApp &&
      (!isAppInstalled || isAppInstalled(targetAppId))
  );

  return [
    {
      id: "open",
      label: multiInstance
        ? t("打开新窗口", "Open New Window")
        : t("打开", "Open"),
      icon: isAppShortcut ? (
        <AppWindowIcon size={15} weight="duotone" aria-hidden="true" />
      ) : (
        <FileKindIcon kind={entry.visualKind} size={15} />
      ),
      onClick: onOpen,
    },
    {
      id: "rename",
      label: t("重命名", "Rename"),
      icon: <PencilSimpleLine size={15} weight="duotone" aria-hidden="true" />,
      dividerBefore: true,
      onClick: onRename,
    },
    {
      id: "copy",
      label: t("复制", "Copy"),
      icon: <Copy size={15} weight="duotone" aria-hidden="true" />,
      shortcut: "⌘C",
      onClick: onCopy,
    },
    {
      id: "cut",
      label: t("剪切", "Cut"),
      icon: <Scissors size={15} weight="duotone" aria-hidden="true" />,
      shortcut: "⌘X",
      onClick: onCut,
    },
    {
      id: "delete",
      label: isAnyShortcut
        ? t("删除快捷方式", "Delete Shortcut")
        : t("删除", "Delete"),
      icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
      danger: !isAnyShortcut,
      dividerBefore: true,
      onClick: onDelete,
    },
    ...(canUninstallShortcutApp && targetAppId && onUninstallApp
      ? [
          {
            id: "uninstall-app",
            label: t("卸载应用", "Uninstall App"),
            icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
            danger: true,
            dividerBefore: true,
            onClick: () => onUninstallApp(targetAppId),
          },
        ]
      : []),
    ...(targetAppId && isL2BuiltinApp(targetAppId)
      ? [
          {
            id: "locked-app",
            label: t("系统核心应用（不可卸载）", "System Core App (Locked)"),
            icon: <LockKey size={15} weight="fill" aria-hidden="true" />,
            disabled: true,
            dividerBefore: true,
            onClick: () => {},
          },
        ]
      : []),
    {
      id: "props",
      label: t("属性", "Properties"),
      icon: <Info size={15} weight="duotone" aria-hidden="true" />,
      dividerBefore: true,
      onClick: onProperties,
    },
  ];
}

export function buildFsSurfaceBaseMenuItems({
  clipName,
  hasClipboard,
  t,
  onRefresh,
  onNewFile,
  onNewFolder,
  onPaste,
}: {
  clipName?: string;
  hasClipboard: boolean;
  t: (zh: string, en: string) => string;
  onRefresh: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onPaste: () => void;
}): ContextMenuItem[] {
  return [
    {
      id: "refresh",
      label: t("刷新", "Refresh"),
      icon: <ArrowsClockwise size={15} weight="bold" aria-hidden="true" />,
      shortcut: "F5",
      onClick: onRefresh,
    },
    {
      id: "new-file",
      label: t("新建文件", "New File"),
      icon: <FilePlus size={15} weight="duotone" aria-hidden="true" />,
      dividerBefore: true,
      onClick: onNewFile,
    },
    {
      id: "new-folder",
      label: t("新建文件夹", "New Folder"),
      icon: <FolderPlus size={15} weight="duotone" aria-hidden="true" />,
      onClick: onNewFolder,
    },
    {
      id: "paste",
      label: clipName
        ? t(`粘贴「${clipName}」`, `Paste "${clipName}"`)
        : t("粘贴", "Paste"),
      icon: <ClipboardText size={15} weight="duotone" aria-hidden="true" />,
      shortcut: "⌘V",
      disabled: !hasClipboard,
      dividerBefore: true,
      onClick: onPaste,
    },
  ];
}
