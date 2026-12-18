import React, { useEffect, useRef, useState } from "react";
import { PaperPlaneRight, X } from "@phosphor-icons/react";
import {
  Button,
  CircleButton,
  CrabTrayGlyph,
  SurfaceBox,
  TASKBAR_HEIGHT,
  TOPBAR_HEIGHT,
  beginStageFloatingDrag,
  getStageViewport,
  getVibeKindLabel,
  useTheme,
} from "@crabui/ui";
import { VibeTargetIcon } from "../apps/agent-chat/AgentAttachmentChips";
import { useI18n, useShellStore } from "../state/shellStore";

export function VibeCommentWindow() {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const { pendingVibeDraft, closeVibeCommentDraft, submitVibeComment } =
    useShellStore();

  const [commentText, setCommentText] = useState("");
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 480, y: 260 });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastDraftSeqRef = useRef<number | null>(null);

  const modalW = 360;
  const modalEstH = 228;

  useEffect(() => {
    if (!pendingVibeDraft) {
      lastDraftSeqRef.current = null;
      return;
    }
    if (lastDraftSeqRef.current !== pendingVibeDraft.seq) {
      setCommentText("");
      lastDraftSeqRef.current = pendingVibeDraft.seq;
    }
    const { vw, vh } = getStageViewport();
    const clampedX = Math.max(
      14,
      Math.min(vw - modalW - 14, Math.round(pendingVibeDraft.anchorX))
    );
    const clampedY = Math.max(
      TOPBAR_HEIGHT + 10,
      Math.min(
        vh - TASKBAR_HEIGHT - modalEstH - 12,
        Math.round(pendingVibeDraft.anchorY)
      )
    );
    setPos({ x: clampedX, y: clampedY });

    const focusId = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(focusId);
  }, [pendingVibeDraft]);

  if (!pendingVibeDraft) return null;

  const beginDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    beginStageFloatingDrag(e, {
      pos,
      setPos,
      width: modalW,
      minBottomClearance: 120,
    });
  };

  const handleConfirm = () => {
    if (!commentText.trim()) return;
    submitVibeComment(commentText);
    setCommentText("");
  };

  const closeLabel = t("关闭批注并取消选择", "Close and clear selection");

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={t("系统批注", "Vibe Note")}
      data-vibe-modal="true"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: "fixed",
        left: pos.x,
        top: pos.y,
        zIndex: 9680,
      }}
    >
      <SurfaceBox
        token={theme.popoverSurface}
        radius={18}
        style={{ width: modalW }}
        innerStyle={{
          padding: "13px 15px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div
          onPointerDown={beginDrag}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            cursor: "grab",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <CrabTrayGlyph
              theme={theme.isDarkText ? "light" : "dark"}
              size={14}
            />
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 780,
                color: theme.textPrimary,
              }}
            >
              {t("系统批注", "Vibe Note")}
            </span>
            <SurfaceBox
              token={theme.inputWell}
              radius={6}
              style={{ height: 22 }}
              innerStyle={{
                padding: "0 6px",
                display: "inline-flex",
                alignItems: "center",
                fontSize: 12,
                fontWeight: 700,
                color: theme.accentCoral,
              }}
            >
              {getVibeKindLabel(pendingVibeDraft.kind, locale)}
            </SurfaceBox>
          </div>

          <CircleButton
            size={21}
            fill={theme.inputWell.fill}
            borderColor={theme.divider}
            title={closeLabel}
            aria-label={closeLabel}
            onClick={() => closeVibeCommentDraft(true)}
            style={{ color: theme.textSecondary }}
          >
            <X size={10.5} weight="bold" aria-hidden="true" />
          </CircleButton>
        </div>

        <SurfaceBox
          token={theme.inputWell}
          radius={10}
          innerStyle={{
            padding: "8px 10px",
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
          }}
        >
          <div style={{ marginTop: 1, flexShrink: 0 }}>
            <VibeTargetIcon kind={pendingVibeDraft.kind} size={15} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: theme.textMuted,
                fontFamily: "var(--crabui-font-mono)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {pendingVibeDraft.sourceLabel}
            </div>
            <div
              style={{
                fontSize: 12,
                fontWeight: 630,
                color: theme.textPrimary,
                marginTop: 1.5,
                lineHeight: 1.4,
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {pendingVibeDraft.targetSummary}
            </div>
          </div>
        </SurfaceBox>

        <SurfaceBox
          token={theme.inputWell}
          radius={12}
          innerStyle={{ padding: "8px 10px" }}
        >
          <textarea
            ref={textareaRef}
            aria-label={t("批注修改意见", "Review Feedback")}
            rows={2}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleConfirm();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                closeVibeCommentDraft(true);
              }
            }}
            placeholder={t(
              "输入针对当前选区的修改意见，按 Enter 发送...",
              "Add review feedback for this selection, press Enter to send..."
            )}
            style={{
              width: "100%",
              minHeight: 40,
              resize: "none",
              fontSize: 12.4,
              lineHeight: 1.52,
              color: theme.textPrimary,
            }}
          />
        </SurfaceBox>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12, color: theme.textMuted }}>
            {t("关闭小窗即取消选择", "Closing clears selection")}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => closeVibeCommentDraft(true)}
            >
              {t("取消", "Cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!commentText.trim()}
              icon={
                <PaperPlaneRight size={12} weight="fill" aria-hidden="true" />
              }
              onClick={handleConfirm}
            >
              {t("发送至 Agent 输入框", "Send to Agent")}
            </Button>
          </div>
        </div>
      </SurfaceBox>
    </div>
  );
}
