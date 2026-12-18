import { canBindSession } from "@crabui/shell-bridge";
import React, { useState, useRef, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import {
  Button, SurfaceBox, TASKBAR_HEIGHT, TOPBAR_HEIGHT, beginStageFloatingDrag,
  getStagePortalRoot, getStageViewport, useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

export function OnboardingGuide() {
  const theme = useTheme();
  const { t, isEn, setLocale } = useI18n();
  const {
    booting, snapshotReady, onboardingStage, harnesses, defaultHarnessId,
    openSettingsTo, startNewSession, openApp, settingsSection, focusedWinId,
  } = useShellStore();
  const [cardOffset, setCardOffset] = useState<{ x: number; y: number } | null>(null);
  const portalRoot = getStagePortalRoot();
  const visible = Boolean(portalRoot && !booting && snapshotReady && onboardingStage !== "done");

  const ready = harnesses.filter(h => h.enabled && canBindSession(h));
  const harness = ready.find(h => h.id === defaultHarnessId) ?? ready[0];
  const waiting = onboardingStage === "waiting";
  const failed = onboardingStage === "failed";
  const configuring = focusedWinId === "win-settings" && settingsSection === "harness";
  const step = harness ? 2 : configuring ? 1 : 0;
  const { vw, vh } = getStageViewport();
  const cardW = Math.min(312, vw - 32);
  const cardRef = useRef<HTMLDivElement>(null);
  const [avoidLeft, setAvoidLeft] = useState(false);
  const target = waiting ? "" : !harness
    ? configuring ? "[data-harness-setup-card]" : "[data-setup-settings]"
    : focusedWinId === "win-agent-chat" ? "[data-agent-composer-dropzone]" : "[data-setup-chat]";
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !target || !portalRoot) return;
    let current: HTMLElement | undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = Array.from(portalRoot.querySelectorAll<HTMLElement>(target))
        .find(node => node.getClientRects().length > 0) ?? card.querySelector<HTMLElement>("button[data-setup-settings]") ?? undefined;
      if (next !== current) {
        current?.removeAttribute("data-guide-target");
        current = next;
        if (current) {
          current.dataset.guideTarget = "true";
          if (!card.contains(current)) current.scrollIntoView({ block: "nearest" });
        }
      }
      if (current && !card.contains(current)) {
        const box = current.getBoundingClientRect();
        const bounds = portalRoot.getBoundingClientRect();
        const scale = bounds.width / vw || 1;
        setAvoidLeft(box.left < bounds.left + (cardW + 32) * scale &&
          box.top < bounds.top + (TOPBAR_HEIGHT + 32) * scale + card.getBoundingClientRect().height &&
          box.right < bounds.right - (cardW + 12) * scale);
      } else setAvoidLeft(false);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const observer = new MutationObserver(schedule);
    observer.observe(portalRoot, { childList: true, attributes: true, attributeFilter: ["style", "hidden"], subtree: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    update();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      current?.removeAttribute("data-guide-target");
    };
  }, [target, portalRoot, cardW, vw, visible]);
  if (!portalRoot || !visible) return null;
  const cardLeft = Math.min(cardOffset?.x ?? (avoidLeft ? vw - cardW - 16 : 16), vw - cardW - 8);
  const cardTop = Math.min(cardOffset?.y ?? TOPBAR_HEIGHT + 16, vh - TASKBAR_HEIGHT - 230);

  const beginCardDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    beginStageFloatingDrag(e, {
      pos: { x: cardLeft, y: cardTop },
      setPos: setCardOffset,
      width: cardW,
      minTopOffset: 8,
      minBottomClearance: 160,
    });
  };

  const steps = [t("准备", "Start"), t("自动配置", "Auto-setup"), t("首次对话", "First chat")];
  const message = waiting
    ? t("正在等待 Harness 回复。收到有效回复后将自动完成引导。", "Waiting for a reply. Setup finishes automatically after a successful response.")
    : failed
      ? t("未能完成验证。请查看会话中的错误信息，检查命令路径、登录状态和模型设置，然后重新发送。", "Verification failed. Check the chat, CLI path, sign-in and model settings, then send another message.")
      : harness
        ? t(`已检测到 ${harness.name}。请发送第一条消息，例如「你好」。成功收到回复后，引导将自动结束。`, `${harness.name} detected. Send your first message, for example “Hello”. A successful reply completes setup.`)
        : configuring
          ? t("点击「复制配置提示词」，粘贴到已登录的本地 Coding Agent 并发送。配置写入后，CrabUI 会自动检测。", "Copy the setup prompt and send it to your signed-in local Coding Agent. CrabUI will detect the saved configuration.")
          : t("请先在本机安装并登录一款 CLI Harness，例如 Codex 或 Claude Code。接下来让它自动配置 CrabUI。", "Install and sign in to a local CLI Harness such as Codex or Claude Code. Then let it configure CrabUI.");

  return createPortal(
    <div ref={cardRef} role="dialog" aria-modal="false" aria-label={t("Harness 配置引导", "Harness Setup Guide")}
      onMouseDown={e => e.stopPropagation()}
      style={{ position: "fixed", left: cardLeft, top: cardTop, width: cardW, zIndex: 9420, userSelect: "none" }}>
      <style>{`
        [data-guide-target] {
          outline: 3px solid #2585e6 !important;
          outline-offset: 3px;
          box-shadow: 0 0 0 8px rgba(37,133,230,.16) !important;
        }
        [data-guide-target] [data-copy-harness-setup-prompt],
        [data-guide-target] [data-agent-send-btn]:enabled { outline: 2px solid #2585e6; outline-offset: 2px; }
        @media (prefers-reduced-motion: no-preference) {
          [data-guide-target] { animation: guide-pulse 1.2s ease-in-out 3; }
          @keyframes guide-pulse { 50% { outline-offset: 6px; } }
        }
      `}</style>
      <SurfaceBox token={theme.popoverSurface} radius={18}
        innerStyle={{ padding: 16, display: "grid", gap: 12, color: theme.textPrimary }}>
        <div onPointerDown={beginCardDrag} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "grab" }}>
          <strong style={{ fontSize: 16 }}>{t("接入你的 Harness", "Connect your Harness")}</strong>
          <button type="button" aria-label={t("切换引导语言", "Switch Guide Language")}
            onPointerDown={e => e.stopPropagation()} onClick={() => setLocale(isEn ? "zh-CN" : "en-US")}
            style={{ color: theme.textSecondary, fontSize: 12, cursor: "pointer" }}>
            {isEn ? "中文" : "EN"}
          </button>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {steps.map((label, i) => (
            <span key={label} aria-current={i === step ? "step" : undefined}
              style={{ flex: 1, borderTop: "3px solid " + (i <= step ? theme.accentCoral : theme.divider),
                paddingTop: 6, fontSize: 12, fontWeight: 650, color: i === step ? theme.textPrimary : theme.textSecondary }}>
              {i + 1}. {label}
            </span>
          ))}
        </div>
        <div role="status" style={{ fontWeight: 600, fontSize: 14, lineHeight: 1.6, color: theme.textSecondary }}>{message}</div>
        {!waiting && (
          <div style={{ display: "flex", gap: 6 }}>
            {harness && <Button data-setup-chat="true" variant="primary" size="sm" onClick={() => {
              startNewSession(harness.id);
              openApp("agent-chat");
            }}>{t("前往 Agent 会话", "Open Agent Chat")}</Button>}
            <Button data-setup-settings="true" variant={harness ? "ghost" : "primary"} size="sm" onClick={() => openSettingsTo("harness")}>
              {t("Harness 设置", "Harness Settings")}
            </Button>
          </div>
        )}
      </SurfaceBox>
    </div>,
    portalRoot
  );
}
