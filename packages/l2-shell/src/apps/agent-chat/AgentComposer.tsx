import React, { useEffect, useLayoutEffect, useRef } from "react";
import {
  ArrowUpRight,
  Brain,
  CaretDown,
  Command,
  PaperPlaneRight,
  Stop,
  X,
} from "@phosphor-icons/react";
import type {
  ChatSessionRecord,
  HarnessConfigItem,
  ReasoningEffortLevel,
} from "@crabui/shell-bridge";
import {
  CircleButton,
  Dropdown,
  Superellipse,
  SurfaceBox,
  getSlashCommandText,
  pickPreferredEffort,
  resolveEffectiveModelEfforts,
  resolveReasoningEffortDisplay,
  solidRim,
  useTheme,
  type DropdownOption,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../../state/shellStore";
import {
  PathAttachmentChipList,
  VibeCommentCardList,
} from "./AgentAttachmentChips";

export function AgentComposer({
  variant,
  currentHarness,
  activeSession,
  draftInput,
  setDraftInput,
  heroInputRef,
  chatInputRef,
  pendingSelection,
}: {
  variant: "hero" | "session";
  currentHarness: HarnessConfigItem;
  activeSession: ChatSessionRecord | null;
  draftInput: string;
  setDraftInput: React.Dispatch<React.SetStateAction<string>>;
  heroInputRef: React.RefObject<HTMLTextAreaElement>;
  chatInputRef: React.RefObject<HTMLInputElement>;
  pendingSelection: React.MutableRefObject<[number, number] | null>;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    agentModelId,
    setAgentModelId,
    reasoningEffortId,
    setReasoningEffortId,
    openSettingsTo,
    sendUserMessage,
    pushStatusNotice,
    abortSession,
    vibeComments,
    removeVibeComment,
    pathAttachments,
    removePathAttachment,
    activeFsDrag,
    composerFocusSeq,
  } = useShellStore();

  const composerWrapRef = useRef<HTMLDivElement | null>(null);

  const availableModels = currentHarness.models;
  const currentModel =
    availableModels.length > 0
      ? availableModels.find((m) => m.id === agentModelId) ?? availableModels[0]
      : null;
  const effectiveEfforts = currentModel
    ? resolveEffectiveModelEfforts(currentModel, currentHarness)
    : [];
  const activeEffortId = pickPreferredEffort(
    effectiveEfforts,
    reasoningEffortId
  );
  const currentReasoningText = activeEffortId
    ? resolveReasoningEffortDisplay(activeEffortId, locale)
    : null;

  const isComposerDropHovered =
    activeFsDrag?.hoverTarget?.location === "agent-input" &&
    !(activeFsDrag.kind === "shortcut" && Boolean(activeFsDrag.shortcutAppId));

  const trimmedLeadingDraft = draftInput.trimStart();
  const activeSlashCmd = currentHarness.slash_commands.find(
    (c) =>
      trimmedLeadingDraft === c.command ||
      trimmedLeadingDraft.startsWith(`${c.command} `)
  );

  const isSessionRunning = Boolean(activeSession?.running);
  const canSend =
    (draftInput.trim().length > 0 || vibeComments.length > 0);

  const sendButtonFill = canSend
    ? theme.primaryAction.fill
    : theme.isDarkText
      ? "#DFE4EE"
      : "#2A303D";
  const sendButtonBorder = canSend
    ? theme.primaryAction.rimStops.mid
    : theme.isDarkText
      ? "#D4DBE7"
      : "#353C4C";
  const sendButtonIconColor = canSend
    ? theme.primaryActionText
    : theme.isDarkText
      ? "#9AA2B3"
      : "#687183";

  useLayoutEffect(() => {
    const hero = heroInputRef.current;
    if (variant === "hero" && hero) {
      return () => {
        pendingSelection.current = document.activeElement === hero ? [hero.selectionStart, hero.selectionEnd] : null;
      };
    }
    const input = chatInputRef.current;
    const selection = pendingSelection.current;
    pendingSelection.current = null;
    if (input && selection) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(...selection);
    }
  }, [variant, heroInputRef, chatInputRef, pendingSelection]);

  const focusActiveComposer = () => {
    requestAnimationFrame(() => {
      if (variant === "session") {
        chatInputRef.current?.focus();
      } else {
        heroInputRef.current?.focus();
      }
    });
  };

  useEffect(() => {
    if (composerFocusSeq <= 0) return;
    const rafId = requestAnimationFrame(() => {
      if (variant === "session") {
        chatInputRef.current?.focus();
      } else {
        heroInputRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [chatInputRef, composerFocusSeq, heroInputRef, variant]);

  const handleSend = () => {
    if (!canSend) return;
    if (
      variant === "session" &&
      composerWrapRef.current &&
      typeof composerWrapRef.current.animate === "function"
    ) {
      composerWrapRef.current.animate(
        [
          {
            transform: "translate3d(0, 0, 0) scale3d(1, 1, 1)",
            easing: "cubic-bezier(0.25, 0.9, 0.4, 1)",
          },
          {
            offset: 0.24,
            transform: "translate3d(0, 2.8px, 0) scale3d(1.008, 0.966, 1)",
            easing: "cubic-bezier(0.22, 1.18, 0.36, 1)",
          },
          {
            transform: "translate3d(0, 0, 0) scale3d(1, 1, 1)",
          },
        ],
        { duration: 380 }
      );
    }
    void sendUserMessage(draftInput).catch(error => {
      pushStatusNotice(error instanceof Error && error.message ? error.message : t("无法启动会话，请检查 Harness 的原生会话配置。", "Cannot start this turn. Check the Harness session settings."));
    });
    if (variant === "hero") heroInputRef.current?.focus({ preventScroll: true });
  };

  const modelOptions: DropdownOption[] = [
    ...availableModels.map((m) => ({
      id: m.id,
      label: m.label,
      description: m.vendor,
    })),
    {
      id: "__manage_models__",
      label: t("管理模型与思考档位...", "Manage Models & Efforts..."),
      icon: (
        <ArrowUpRight
          size={13}
          weight="bold"
          color={theme.textSecondary}
          aria-hidden="true"
        />
      ),
      dividerBefore: availableModels.length > 0,
    },
  ];

  const reasoningOptions: DropdownOption[] = effectiveEfforts.map(
    (effortId) => {
      const rText = resolveReasoningEffortDisplay(effortId, locale);
      return {
        id: effortId,
        label: rText.fullLabel,
        description: rText.description,
      };
    }
  );

  const slashDropdownOptions: DropdownOption[] = [
    ...currentHarness.slash_commands.map((cmd) => {
      const cmdText = getSlashCommandText(cmd, locale);
      return {
        id: cmd.command,
        label: `${cmd.command} · ${cmdText.label}`,
        description: cmdText.description,
        icon: (
          <Command
            size={13.5}
            weight="bold"
            color={theme.textSecondary}
            aria-hidden="true"
          />
        ),
      };
    }),
    {
      id: "__manage_slash__",
      label: t("管理专属斜杠命令...", "Manage Slash Commands..."),
      icon: (
        <ArrowUpRight
          size={13}
          weight="bold"
          color={theme.textSecondary}
          aria-hidden="true"
        />
      ),
      dividerBefore: currentHarness.slash_commands.length > 0,
    },
  ];

  const handleSelectSlashCommand = (selectedId: string) => {
    if (selectedId === "__manage_slash__") {
      openSettingsTo("harness", { harnessId: currentHarness.id });
      return;
    }
    setDraftInput((prev) => {
      const rest = prev.trimStart().replace(/^\/\S+\s*/, "");
      return rest ? `${selectedId} ${rest}` : `${selectedId} `;
    });
    focusActiveComposer();
  };

  const handleClearSlashCommand = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDraftInput((prev) => prev.trimStart().replace(/^\/\S+\s*/, ""));
    focusActiveComposer();
  };

  const slashLabel = t("斜杠命令", "Slash Commands");

  const slashDropdown = (
    <Dropdown
      align="left"
      size="sm"
      width={272}
      menuRole="menu"
      ariaLabel={slashLabel}
      value={activeSlashCmd?.command}
      options={slashDropdownOptions}
      onSelect={handleSelectSlashCommand}
      renderTrigger={({ open, toggle }) =>
        activeSlashCmd ? (
          <SurfaceBox
            data-slash-dropdown-trigger="true"
            token={theme.dangerAction}
            radius={theme.radii.compactChip}
            style={{ height: 26, flexShrink: 0 }}
            innerStyle={{
              padding: "0 5px 0 9px",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <button
              type="button"
              aria-label={slashLabel}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={toggle}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 12,
                fontWeight: 720,
                fontFamily: "var(--crabui-font-mono)",
                color: theme.accentCoral,
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              <span style={{ fontWeight: 800 }}>/</span>
              <span>{activeSlashCmd.command.slice(1)}</span>
              <CaretDown
                size={10}
                weight="bold"
                color={theme.textMuted}
                aria-hidden="true"
              />
            </button>
            <CircleButton
              data-slash-clear="true"
              size={16}
              fill={theme.inputWell.fill}
              borderColor={theme.divider}
              title={t("清除斜杠命令", "Clear slash command")}
              aria-label={t("清除斜杠命令", "Clear slash command")}
              onClick={handleClearSlashCommand}
              style={{ color: theme.textSecondary, marginLeft: 1 }}
            >
              <X size={9.5} weight="bold" aria-hidden="true" />
            </CircleButton>
          </SurfaceBox>
        ) : (
          <button
            type="button"
            data-slash-dropdown-trigger="true"
            aria-label={slashLabel}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={toggle}
            style={{ height: 26, padding: 0, cursor: "pointer", flexShrink: 0 }}
          >
            <Superellipse
              radius={theme.radii.compactChip}
              fill={open ? theme.hoverBg : "transparent"}
              rim={false}
              style={{ height: "100%" }}
              innerStyle={{
                padding: "0 8px",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 12,
                fontWeight: 620,
                color: open ? theme.textPrimary : theme.textSecondary,
                whiteSpace: "nowrap",
              }}
            >
              <span
                style={{
                  fontFamily: "var(--crabui-font-mono)",
                  fontWeight: 760,
                  color: theme.textMuted,
                }}
              >
                /
              </span>
              <span>{t("指令", "Cmd")}</span>
              <CaretDown
                size={10}
                weight="bold"
                color={theme.textMuted}
                aria-hidden="true"
              />
            </Superellipse>
          </button>
        )
      }
    />
  );

  const renderExecutionControls = (includeSlash: boolean) => (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        flexWrap: "wrap",
      }}
    >
      {includeSlash && slashDropdown}

      <div data-model-selector="true">
        <Dropdown
          align="left"
          size="sm"
          variant="ghost"
          width={232}
          ariaLabel={t("选择模型", "Select Model")}
          value={currentModel?.id}
          triggerLabel={
            currentModel
              ? currentModel.label
              : t("默认模型", "Default Model")
          }
          options={modelOptions}
          onSelect={(selectedId) => {
            if (selectedId === "__manage_models__") {
              openSettingsTo("harness", { harnessId: currentHarness.id });
              return;
            }
            setAgentModelId(selectedId);
          }}
        />
      </div>

      {effectiveEfforts.length > 0 && currentReasoningText && (
        <div data-reasoning-selector="true">
          <Dropdown
            align="left"
            size="sm"
            variant="ghost"
            width={228}
            ariaLabel={t("选择思考强度", "Select Reasoning Effort")}
            value={activeEffortId}
            triggerIcon={
              <Brain
                size={13}
                weight="duotone"
                color={theme.textSecondary}
                aria-hidden="true"
              />
            }
            triggerLabel={currentReasoningText.fullLabel}
            options={reasoningOptions}
            onSelect={(id) => setReasoningEffortId(id as ReasoningEffortLevel)}
          />
        </div>
      )}
    </div>
  );

  const composerToken = isComposerDropHovered
    ? {
        ...theme.inputWell,
        fill: theme.dangerSoftBg,
        rimStops: solidRim(theme.accentCoral),
        rimWidth: 1.7,
      }
    : theme.inputWell;

  const attachmentsHeader = (
    <>
      {isComposerDropHovered && (
        <div
          style={{
            fontSize: 12,
            fontWeight: 720,
            color: theme.accentCoral,
            paddingLeft: variant === "session" ? 2 : 0,
          }}
        >
          {t(
            "松开鼠标，将文件或文件夹添加至输入框",
            "Release to attach file or folder to prompt"
          )}
        </div>
      )}
      <PathAttachmentChipList
        items={pathAttachments}
        onRemove={removePathAttachment}
      />
      <VibeCommentCardList items={vibeComments} onRemove={removeVibeComment} />
    </>
  );

  const inputAriaLabel = t("会话消息输入框", "Prompt Input");

  const renderActionBtn = (size: number) => {
    const stopLabel = t("停止生成", "Stop Execution");
    const stop = isSessionRunning && activeSession && (
        <CircleButton
          data-agent-stop-btn="true"
          size={size}
          fill={theme.dangerAction.fill}
          borderColor={theme.accentCoral}
          borderWidth={1.35}
          title={stopLabel}
          aria-label={stopLabel}
          onClick={() => {
            void abortSession(activeSession.id);
          }}
          style={{ color: theme.accentCoral }}
        >
          <Stop size={14.5} weight="fill" aria-hidden="true" />
        </CircleButton>
    );
    const sendLabel = t("发送消息", "Send Message");

    return (
      <>
      {stop}
      <CircleButton
        data-agent-send-btn="true"
        size={size}
        disabled={!canSend}
        aria-disabled={!canSend}
        fill={sendButtonFill}
        borderColor={sendButtonBorder}
        borderWidth={theme.primaryAction.rimWidth}
        title={
          variant === "hero"
            ? t("发送首条消息并开始会话", "Send and start session")
            : t("发送指令", "Send Message")
        }
        aria-label={sendLabel}
        onClick={handleSend}
        style={{ color: sendButtonIconColor }}
      >
        <PaperPlaneRight size={15.5} weight="fill" aria-hidden="true" />
      </CircleButton>
      </>
    );
  };

  if (variant === "hero") {
    return (
      <div
        style={{
          width: "100%",
          maxWidth: 572,
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
        }}
      >
        <SurfaceBox
          data-agent-composer-dropzone="true"
          token={composerToken}
          radius={20}
          style={{ width: "100%" }}
          innerStyle={{
            padding: "12px 14px 11px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          {attachmentsHeader}

          <textarea
            ref={heroInputRef}
            data-agent-composer-input="true"
            aria-label={inputAriaLabel}
            rows={2}
            value={draftInput}
            onChange={(e) => setDraftInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                if (!e.repeat) handleSend();
              }
            }}
            placeholder={t(
              `向 ${currentHarness.name} 描述需要执行的任务，按 Enter 发起会话...`,
              `Ask ${currentHarness.name} to execute a task, press Enter to start...`
            )}
            style={{
              width: "100%",
              minHeight: 44,
              resize: "none",
              fontSize: 13.5,
              lineHeight: 1.6,
              color: theme.textPrimary,
              padding: "0 2px",
              outline: "none",
            }}
          />

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            {renderExecutionControls(true)}

            {renderActionBtn(33)}
          </div>
        </SurfaceBox>
      </div>
    );
  }

  return (
    <div style={{ padding: "8px 22px 18px", flexShrink: 0 }}>
      <div style={{ marginBottom: 8 }}>{renderExecutionControls(false)}</div>

      <div ref={composerWrapRef} style={{ transformOrigin: "center bottom" }}>
        <SurfaceBox
          data-agent-composer-dropzone="true"
          token={composerToken}
          radius={theme.radii.composer}
          innerStyle={{
            padding:
              vibeComments.length > 0 ||
              pathAttachments.length > 0 ||
              isComposerDropHovered
                ? "10px 10px 9px 12px"
                : "7px 8px 7px 14px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {attachmentsHeader}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            {slashDropdown}

            <input
              ref={chatInputRef}
              data-agent-composer-input="true"
              aria-label={inputAriaLabel}
              value={draftInput}
              onChange={(e) => setDraftInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  if (!e.repeat) handleSend();
                }
              }}
              placeholder={t(
                `向 ${currentHarness.name} 发送指令...`,
                `Message ${currentHarness.name}...`
              )}
              style={{
                flex: 1,
                minWidth: 0,
                height: 34,
                fontSize: 13.5,
                color: theme.textPrimary,
                outline: "none",
              }}
            />

            {renderActionBtn(34)}
          </div>
        </SurfaceBox>
      </div>
    </div>
  );
}
