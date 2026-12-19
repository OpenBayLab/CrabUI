import { PendingMessages } from "./TurnActivity";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  FolderOpen,
  FolderPlus,
  PencilSimpleLine,
  SlidersHorizontal,
  Sparkle,
} from "@phosphor-icons/react";
import {
  Button,
  CircleButton,
  ContextMenu,
  CrabBrandLogo,
  Dropdown,
  InlineRenameInput,
  SidebarToggleButton,
  SurfaceBox,
  easeFluidOut,
  getHarnessDescription,
  solidRim,
  useInlineRename,
  useTheme,
  type ContextMenuItem,
  type DropdownOption,
} from "@crabui/ui";
import {
  WorkspaceActionModal,
  type WorkspaceModalMode,
} from "../../primitives/AddWorkspaceModal";
import { useI18n, useShellStore } from "../../state/shellStore";
import {
  getWindowTitleElementId,
  useWindowTitlebarDrag,
} from "../../wm/AppWindow";
import { WindowControls } from "../../wm/WindowControls";
import { consumeRightPaneCollapseWidth } from "../../wm/windowMotion";
import {
  PathAttachmentChipList,
  VibeCommentCardList,
} from "./AgentAttachmentChips";
import { AgentComposer } from "./AgentComposer";
import { AgentMessageStream } from "./AgentMessageStream";
import { AgentRightPane } from "./AgentRightPane";
import { AgentWorkspaceSidebar } from "./AgentWorkspaceSidebar";

export function AgentChatApp({
  winId = "win-agent-chat",
}: {
  winId?: string;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    onTitlebarPointerDown,
    onTitlebarDoubleClick,
    isResizeLocked,
  } = useWindowTitlebarDrag();
  const {
    workspaces,
    resolveWorkspacePhysicalPath,
    sessions,
    activeSessionId,
    draftInput,
    setDraftInput,
    draftWorkspaceId,
    setDraftWorkspaceId,
    draftHarnessId,
    setDraftHarnessId,
    startNewSession,
    renameSession,
    openSettingsTo,
    harnesses,
    agentRightTabs,
    openWorkspaceDirectory,
    pathAttachments,
    removePathAttachment,
    vibeComments,
    removeVibeComment,
    activeFsDrag,
  } = useShellStore();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [collapsedWorkspaces, setCollapsedWorkspaces] = useState<
    Record<string, boolean>
  >({});
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const [workspaceModalMode, setWorkspaceModalMode] =
    useState<WorkspaceModalMode>(null);

  const {
    renamingId: renamingHeaderSessionId,
    renameDraft,
    setRenameDraft,
    beginRename: beginHeaderRenameById,
    commitRename: commitHeaderRename,
    cancelRename: cancelHeaderRename,
  } = useInlineRename((id, nextTitle) => {
    void renameSession(id, nextTitle);
  });

  const heroInputRef = useRef<HTMLTextAreaElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSelection = useRef<[number, number] | null>(null);

  const hasRightPane = agentRightTabs.length > 0;
  const [collapsingPaneW, setCollapsingPaneW] = useState(0);
  const collapseRafRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (hasRightPane) {
      if (collapseRafRef.current !== null) {
        cancelAnimationFrame(collapseRafRef.current);
        collapseRafRef.current = null;
      }
      setCollapsingPaneW(0);
      return;
    }
    const initialW = consumeRightPaneCollapseWidth();
    if (initialW <= 0) return;

    if (collapseRafRef.current !== null) {
      cancelAnimationFrame(collapseRafRef.current);
    }
    setCollapsingPaneW(initialW);
    const t0 = performance.now();
    const duration = 235;
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / duration);
      const nextW = u >= 1 ? 0 : Math.round(initialW * (1 - easeFluidOut(u)));
      setCollapsingPaneW(nextW);
      if (u < 1) {
        collapseRafRef.current = requestAnimationFrame(step);
      } else {
        collapseRafRef.current = null;
      }
    };
    collapseRafRef.current = requestAnimationFrame(step);
  }, [hasRightPane]);

  useEffect(
    () => () => {
      if (collapseRafRef.current !== null) {
        cancelAnimationFrame(collapseRafRef.current);
      }
    },
    []
  );

  const activeSession =
    activeSessionId !== null
      ? sessions.find((s) => s.id === activeSessionId) ?? null
      : null;

  const isRenamingHeader =
    activeSession !== null && renamingHeaderSessionId === activeSession.id;

  const beginHeaderRename = () => {
    if (!activeSession) return;
    beginHeaderRenameById(activeSession.id, activeSession.title);
  };

  const enabledHarnesses = harnesses.filter((h) => h.enabled);
  const activeDraftHarness =
    (draftHarnessId
      ? enabledHarnesses.find((h) => h.id === draftHarnessId)
      : undefined) ??
    enabledHarnesses[0] ??
    null;
  const activeSessionHarness = activeSession
    ? harnesses.find((h) => h.id === activeSession.harness_id) ?? null
    : null;
  const activeSessionHarnessReady = Boolean(activeSessionHarness?.enabled);
  const currentHarnessIdForSidebar = activeSession
    ? activeSession.harness_id
    : activeDraftHarness?.id ?? "";
  const isComposerDropHovered =
    activeFsDrag?.hoverTarget?.location === "agent-input" &&
    !(activeFsDrag.kind === "shortcut" && Boolean(activeFsDrag.shortcutAppId));

  const currentWorkspaceId = activeSession
    ? activeSession.workspace_id
    : draftWorkspaceId;
  const currentWorkspace =
    workspaces.find((w) => w.id === currentWorkspaceId) ??
    workspaces[0] ?? {
      id: "ws-desktop",
      name: "desktop",
      source: "crabui" as const,
      locked: true,
    };

  const orderedWorkspaces = [
    ...workspaces.filter((w) => w.id === currentWorkspace.id),
    ...workspaces.filter((w) => w.id !== currentWorkspace.id),
  ];

  const workspaceOptions: DropdownOption[] = [
    ...orderedWorkspaces.map((w) => ({
      id: w.id,
      label: w.name,
      description: resolveWorkspacePhysicalPath(w),
      icon: (
        <FolderOpen
          size={14}
          weight="duotone"
          color={theme.textSecondary}
          aria-hidden="true"
          style={{ flexShrink: 0 }}
        />
      ),
      action: {
        label: t("打开", "Open"),
        title: t(`打开工作区 ${w.name}`, `Open workspace ${w.name}`),
        icon: <ArrowUpRight size={11.5} weight="bold" aria-hidden="true" />,
        onClick: () => openWorkspaceDirectory(w.id),
      },
    })),
    {
      id: "__create_workspace__",
      label: t("新建工作区...", "New Workspace..."),
      icon: (
        <FolderPlus
          size={14}
          weight="duotone"
          color={theme.textSecondary}
          aria-hidden="true"
        />
      ),
      dividerBefore: orderedWorkspaces.length > 0,
    },
    {
      id: "__mount_workspace__",
      label: t("添加工作区...", "Add Workspace..."),
      icon: (
        <FolderOpen
          size={14}
          weight="duotone"
          color={theme.textSecondary}
          aria-hidden="true"
        />
      ),
    },
  ];

  const handleSelectWorkspace = (selectedId: string) => {
    if (selectedId === "__create_workspace__") {
      setWorkspaceModalMode("create");
      return;
    }
    if (selectedId === "__mount_workspace__") {
      setWorkspaceModalMode("mount");
      return;
    }
    setCollapsedWorkspaces((prev) => ({ ...prev, [selectedId]: false }));
    setDraftWorkspaceId(selectedId);
  };

  const harnessOptions: DropdownOption[] = [
    ...enabledHarnesses.map((h) => {
      const customDesc = h.is_custom
        ? getHarnessDescription(h.id, h.description, locale).trim()
        : "";
      return {
        id: h.id,
        label: h.name,
        description: customDesc || h.vendor,
      };
    }),
    {
      id: "__harness_settings__",
      label: t("Harness 管理...", "Manage Harnesses..."),
      icon: (
        <ArrowUpRight
          size={13.5}
          weight="bold"
          color={theme.textSecondary}
          aria-hidden="true"
        />
      ),
      dividerBefore: enabledHarnesses.length > 0,
    },
  ];

  const handleSelectHarness = (selectedId: string) => {
    if (selectedId === "__harness_settings__") {
      openSettingsTo("harness");
      return;
    }
    setDraftHarnessId(selectedId);
  };

  const draftHeaderSelectors = (
    <div
      data-no-drag="true"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        flexShrink: 0,
      }}
    >
      <div data-workspace-selector="new">
        <Dropdown
          align="right"
          size="sm"
          variant="ghost"
          width={324}
          ariaLabel={t("选择工作区", "Select Workspace")}
          highlightSelected
          selectedBadge={t("当前", "Current")}
          value={currentWorkspace.id}
          triggerIcon={
            <FolderOpen
              size={13.5}
              weight="duotone"
              color={theme.textSecondary}
              aria-hidden="true"
            />
          }
          triggerLabel={currentWorkspace.name}
          options={workspaceOptions}
          onSelect={handleSelectWorkspace}
        />
      </div>
      <div data-harness-selector="new">
        <Dropdown
          align="right"
          size="sm"
          variant="ghost"
          width={256}
          ariaLabel={t("选择 Harness", "Select Harness")}
          value={activeDraftHarness?.id}
          triggerIcon={
            <Sparkle
              size={13}
              weight="duotone"
              color={theme.textSecondary}
              aria-hidden="true"
            />
          }
          triggerLabel={
            activeDraftHarness
              ? activeDraftHarness.name
              : t("未配置 Harness", "No Harness")
          }
          options={harnessOptions}
          onSelect={handleSelectHarness}
        />
      </div>
    </div>
  );

  const collapsedSidebarControls = sidebarCollapsed ? (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <WindowControls winId={winId} />
      <SidebarToggleButton
        collapsed={true}
        label={t("展开侧栏", "Expand Sidebar")}
        onToggle={() => setSidebarCollapsed(false)}
      />
    </div>
  ) : null;

  return (
    <div style={{ width: "100%", height: "100%", display: "flex" }}>
      <h1
        id={getWindowTitleElementId(winId)}
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {t("Agent 会话", "Agent Chat")}
      </h1>

      {!sidebarCollapsed && (
        <AgentWorkspaceSidebar
          winId={winId}
          hasRightPane={hasRightPane}
          activeSession={activeSession}
          currentHarnessId={currentHarnessIdForSidebar}
          currentWorkspaceId={currentWorkspace.id}
          collapsedWorkspaces={collapsedWorkspaces}
          setCollapsedWorkspaces={setCollapsedWorkspaces}
          onCollapseSidebar={() => setSidebarCollapsed(true)}
          onCancelHeaderRename={cancelHeaderRename}
          onOpenWorkspaceModal={setWorkspaceModalMode}
          onOpenContextMenu={setCtxMenu}
        />
      )}

      <div
        style={{
          flex: hasRightPane ? "0.95 1 46%" : 1,
          height: "100%",
          padding: sidebarCollapsed
            ? hasRightPane
              ? "10px 8px 10px 10px"
              : 10
            : hasRightPane
              ? "10px 8px 10px 0"
              : "10px 10px 10px 0",
          minWidth: 320,
        }}
      >
        <SurfaceBox
          token={theme.windowInnerSheet}
          radius={theme.radii.windowInner}
          style={{ width: "100%", height: "100%" }}
          innerStyle={{
            display: "flex",
            flexDirection: "column",
          }}
        >
          {activeSession === null ? (
            <>
              <div
                onPointerDown={onTitlebarPointerDown}
                onDoubleClick={onTitlebarDoubleClick}
                style={{
                  height: 50,
                  padding: "0 20px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  flexShrink: 0,
                  cursor: isResizeLocked ? "default" : "grab",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {collapsedSidebarControls}
                </div>

                {draftHeaderSelectors}
              </div>

              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  padding: "0 26px 24px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 16,
                  overflowY: "auto",
                }}
              >
                {activeDraftHarness ? (
                  <>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        textAlign: "center",
                      }}
                    >
                      <CrabBrandLogo theme={theme.id} size={50} />
                      <div
                        style={{
                          fontSize: 20,
                          fontWeight: 800,
                          color: theme.textPrimary,
                          letterSpacing: "-0.02em",
                          marginTop: 11,
                        }}
                      >
                        {t(
                          `与 ${activeDraftHarness.name} 开启新会话`,
                          `Start a New Session with ${activeDraftHarness.name}`
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 12.8,
                          color: theme.textSecondary,
                          marginTop: 5,
                        }}
                      >
                        {t(
                          "输入任务目标或从右侧应用添加 Vibe 批注，发送首条消息即可开始",
                          "Describe your goal or add Vibe annotations from preview apps to begin"
                        )}
                      </div>
                    </div>

                    <AgentComposer
                      variant="hero"
                      currentHarness={activeDraftHarness}
                      activeSession={null}
                      draftInput={draftInput}
                      setDraftInput={setDraftInput}
                      heroInputRef={heroInputRef}
                      chatInputRef={chatInputRef}
                      pendingSelection={pendingSelection}
                    />
                  </>
                ) : (
                  <>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        textAlign: "center",
                        maxWidth: 480,
                      }}
                    >
                      <CrabBrandLogo theme={theme.id} size={50} />
                      <div
                        style={{
                          fontSize: 20,
                          fontWeight: 800,
                          color: theme.textPrimary,
                          letterSpacing: "-0.02em",
                          marginTop: 11,
                        }}
                      >
                        {t("尚未配置可用 Harness", "No Harness Configured")}
                      </div>
                      <div
                        style={{
                          fontSize: 12.8,
                          lineHeight: 1.6,
                          color: theme.textSecondary,
                          marginTop: 6,
                        }}
                      >
                        {t(
                          "请在设置中使用 Agent 自动配置接入或手动配置本机的 Harness。",
                          "Use Agent Auto-Setup or configure a local Harness manually in Settings."
                        )}
                      </div>
                    </div>

                    <div
                      style={{
                        width: "100%",
                        maxWidth: 520,
                        display: "flex",
                        flexDirection: "column",
                        flexShrink: 0,
                      }}
                    >
                      <SurfaceBox
                        data-agent-composer-dropzone="true"
                        data-unconfigured-harness-card="true"
                        token={
                          isComposerDropHovered
                            ? {
                                ...theme.inputWell,
                                fill: theme.dangerSoftBg,
                                rimStops: solidRim(theme.accentCoral),
                                rimWidth: 1.7,
                              }
                            : theme.inputWell
                        }
                        radius={20}
                        style={{ width: "100%" }}
                        innerStyle={{
                          padding: "16px 18px",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          gap: 12,
                        }}
                      >
                        {(isComposerDropHovered ||
                          pathAttachments.length > 0 ||
                          vibeComments.length > 0) && (
                          <div
                            style={{
                              width: "100%",
                              display: "flex",
                              flexDirection: "column",
                              gap: 8,
                            }}
                          >
                            {isComposerDropHovered && (
                              <div
                                style={{
                                  fontSize: 12,
                                  fontWeight: 720,
                                  color: theme.accentCoral,
                                }}
                              >
                                {t(
                                  "松开鼠标，将文件或文件夹暂存至待发送队列",
                                  "Release to queue file or folder for your next session"
                                )}
                              </div>
                            )}
                            <PathAttachmentChipList
                              items={pathAttachments}
                              onRemove={removePathAttachment}
                            />
                            <VibeCommentCardList
                              items={vibeComments}
                              onRemove={removeVibeComment}
                            />
                          </div>
                        )}

                        <Button
                          data-configure-harness-btn="true"
                          variant="primary"
                          size="lg"
                          icon={
                            <SlidersHorizontal
                              size={15.5}
                              weight="bold"
                              aria-hidden="true"
                            />
                          }
                          onClick={() => openSettingsTo("harness")}
                        >
                          {t("前往配置 Harness", "Configure Harness")}
                        </Button>
                      </SurfaceBox>
                    </div>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div
                onPointerDown={onTitlebarPointerDown}
                onDoubleClick={onTitlebarDoubleClick}
                style={{
                  height: 58,
                  padding: "0 20px",
                  borderBottom: `1px solid ${theme.divider}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  flexShrink: 0,
                  cursor: isResizeLocked ? "default" : "grab",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 11,
                    minWidth: 0,
                  }}
                >
                  {collapsedSidebarControls}

                  <div style={{ minWidth: 0 }}>
                    <div
                      data-no-drag="true"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        minWidth: 0,
                      }}
                    >
                      {isRenamingHeader ? (
                        <InlineRenameInput
                          ariaLabel={t("重命名会话", "Rename Session")}
                          value={renameDraft}
                          onChange={setRenameDraft}
                          onCommit={commitHeaderRename}
                          onCancel={cancelHeaderRename}
                          style={{
                            width: 240,
                            fontSize: 14,
                            fontWeight: 740,
                            padding: "2px 8px",
                          }}
                        />
                      ) : (
                        <>
                          <div
                            onDoubleClick={beginHeaderRename}
                            style={{
                              fontSize: 14.5,
                              fontWeight: 760,
                              color: theme.textPrimary,
                              letterSpacing: "-0.01em",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {activeSession.title}
                          </div>
                          <CircleButton
                            size={22}
                            title={t("修改会话名称", "Rename Session")}
                            aria-label={t("修改会话名称", "Rename Session")}
                            onClick={beginHeaderRename}
                            style={{ color: theme.textMuted }}
                          >
                            <PencilSimpleLine
                              size={12.5}
                              weight="bold"
                              aria-hidden="true"
                            />
                          </CircleButton>
                        </>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: 12,
                        color: theme.textMuted,
                        marginTop: 2,
                        fontFamily: "var(--crabui-font-mono)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {resolveWorkspacePhysicalPath(currentWorkspace)}
                    </div>
                  </div>
                </div>

                <div data-no-drag="true" style={{ flexShrink: 0 }}>
                  <Button
                    data-open-session-workspace="true"
                    variant="ghost"
                    size="sm"
                    icon={
                      <FolderOpen
                        size={13.5}
                        weight="duotone"
                        aria-hidden="true"
                      />
                    }
                    onClick={() => openWorkspaceDirectory(currentWorkspace.id)}
                  >
                    {t("打开工作区", "Open Workspace")}
                  </Button>
                </div>
              </div>

              <AgentMessageStream
                session={activeSession}
                currentHarnessName={
                  activeSessionHarness?.name ?? activeSession.harness_id
                }
              />

              <PendingMessages session={activeSession} />
              {!activeSession.external_session_id.trim() && !activeSession.running ? (
                <div role="status" style={{ padding: "14px 22px", color: theme.textSecondary }}>
                  {t("缺少原生会话 ID，历史记录仅供查看。请核对 Harness 配置后新建会话。", "Missing native session ID. This history is read-only. Check the Harness settings and start a new session.")}
                </div>
              ) : activeSessionHarness && activeSessionHarnessReady ? (
                <AgentComposer
                  variant="session"
                  currentHarness={activeSessionHarness}
                  activeSession={activeSession}
                  draftInput={draftInput}
                  setDraftInput={setDraftInput}
                  heroInputRef={heroInputRef}
                  chatInputRef={chatInputRef}
                  pendingSelection={pendingSelection}
                />
              ) : (
                <div style={{ padding: "8px 22px 18px", flexShrink: 0 }}>
                  <SurfaceBox
                    data-agent-composer-dropzone="true"
                    data-unconfigured-harness-card="true"
                    token={
                      isComposerDropHovered
                        ? {
                            ...theme.inputWell,
                            fill: theme.dangerSoftBg,
                            rimStops: solidRim(theme.accentCoral),
                            rimWidth: 1.7,
                          }
                        : theme.inputWell
                    }
                    radius={theme.radii.composer}
                    innerStyle={{
                      padding: "11px 14px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <PathAttachmentChipList
                      items={pathAttachments}
                      onRemove={removePathAttachment}
                    />
                    <VibeCommentCardList
                      items={vibeComments}
                      onRemove={removeVibeComment}
                    />
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12.6,
                          color: theme.textSecondary,
                        }}
                      >
                        {t(
                          `当前会话绑定的 Harness「${activeSessionHarness?.name ?? activeSession.harness_id}」尚未启用，请先完成配置。`,
                          `The Harness "${activeSessionHarness?.name ?? activeSession.harness_id}" for this session is not enabled yet.`
                        )}
                      </span>
                      <Button
                        data-configure-harness-btn="true"
                        variant="primary"
                        size="sm"
                        icon={
                          <SlidersHorizontal
                            size={13.5}
                            weight="bold"
                            aria-hidden="true"
                          />
                        }
                        onClick={() =>
                          openSettingsTo(
                            "harness",
                            activeSessionHarness
                              ? { harnessId: activeSessionHarness.id }
                              : undefined
                          )
                        }
                      >
                        {t("前往配置 Harness", "Configure Harness")}
                      </Button>
                    </div>
                  </SurfaceBox>
                </div>
              )}
            </>
          )}
        </SurfaceBox>
      </div>

      <AgentRightPane winId={winId} />
      {!hasRightPane && collapsingPaneW > 0 && (
        <div
          aria-hidden="true"
          style={{ width: collapsingPaneW, height: "100%", flexShrink: 0 }}
        />
      )}

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          ariaLabel={t("会话菜单", "Session Menu")}
          items={ctxMenu.items}
          onClose={() => setCtxMenu(null)}
        />
      )}

      <WorkspaceActionModal
        mode={workspaceModalMode}
        onClose={() => setWorkspaceModalMode(null)}
        onSuccess={(created) => {
          setCollapsedWorkspaces((prev) => ({
            ...prev,
            [created.id]: false,
          }));
          if (activeSession) {
            cancelHeaderRename();
            startNewSession(currentHarnessIdForSidebar, created.id);
          } else {
            setDraftWorkspaceId(created.id);
          }
          setWorkspaceModalMode(null);
        }}
      />
    </div>
  );
}
