import { useRef, useState } from "react";
import type { SessionMessageRecord } from "@crabui/shell-bridge";
import {
  EASE_FLUID_CSS,
  SurfaceBox,
  formatShortClockOrRelative,
  useTheme,
} from "@crabui/ui";
import { useI18n } from "../../state/shellStore";

const TIMELINE_ROW_H = 14;
const TIMELINE_PAD_Y = 4;
const TIMELINE_VIEWPORT_MARGIN_Y = 12;
const PREVIEW_CARD_EST_H = 78;

export function MessageTimelineRail({
  messages,
  activeIdx,
  viewportHeight,
  currentHarnessName,
  onSelectIndex,
}: {
  messages: SessionMessageRecord[];
  activeIdx: number;
  viewportHeight: number;
  currentHarnessName: string;
  onSelectIndex: (index: number, immediate?: boolean) => void;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const railRef = useRef<HTMLDivElement | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const scrubbingRef = useRef<{
    active: boolean;
    captured: boolean;
    startY: number;
  }>({ active: false, captured: false, startY: 0 });

  if (messages.length === 0) return null;

  const maxVisibleTicks =
    viewportHeight > 0
      ? Math.max(
          1,
          Math.floor(
            Math.max(
              TIMELINE_ROW_H,
              viewportHeight -
                TIMELINE_VIEWPORT_MARGIN_Y * 2 -
                TIMELINE_PAD_Y * 2
            ) / TIMELINE_ROW_H
          )
        )
      : messages.length;
  const visibleCount = Math.min(messages.length, maxVisibleTicks);
  const startIdx = messages.length - visibleCount;
  const visibleMessages = startIdx > 0 ? messages.slice(startIdx) : messages;
  const railHeight = visibleCount * TIMELINE_ROW_H + TIMELINE_PAD_Y * 2;

  const resolveIndexFromClientY = (clientY: number): number => {
    const el = railRef.current;
    if (!el || visibleCount === 0) return startIdx;
    const rect = el.getBoundingClientRect();
    const scale = rect.height > 0 ? rect.height / railHeight : 1;
    const relY = (clientY - rect.top) / scale - TIMELINE_PAD_Y;
    const localIdx = Math.max(
      0,
      Math.min(visibleCount - 1, Math.floor(relY / TIMELINE_ROW_H))
    );
    return startIdx + localIdx;
  };

  const effectiveHoveredIdx =
    hoveredIdx !== null && hoveredIdx >= startIdx && hoveredIdx < messages.length
      ? hoveredIdx
      : null;
  const hoveredLocalIdx =
    effectiveHoveredIdx !== null ? effectiveHoveredIdx - startIdx : null;
  const hoveredMsg =
    effectiveHoveredIdx !== null ? messages[effectiveHoveredIdx] ?? null : null;

  const effectiveViewportH =
    viewportHeight > 0
      ? viewportHeight
      : Math.max(railHeight + TIMELINE_VIEWPORT_MARGIN_Y * 2, 240);
  const railTopInViewport = (effectiveViewportH - railHeight) * 0.5;
  const rawPreviewTop =
    hoveredLocalIdx !== null
      ? TIMELINE_PAD_Y +
        hoveredLocalIdx * TIMELINE_ROW_H +
        TIMELINE_ROW_H * 0.5 -
        PREVIEW_CARD_EST_H * 0.5
      : 0;
  const minPreviewTop = 8 - railTopInViewport;
  const maxPreviewTop = Math.max(
    minPreviewTop,
    effectiveViewportH - PREVIEW_CARD_EST_H - 8 - railTopInViewport
  );
  const clampedPreviewTop = Math.max(
    minPreviewTop,
    Math.min(maxPreviewTop, rawPreviewTop)
  );

  const extraCountLabel = hoveredMsg
    ? hoveredMsg.artifacts && hoveredMsg.artifacts.length > 0
      ? t(
          `${hoveredMsg.artifacts.length} 项交付物`,
          `${hoveredMsg.artifacts.length} artifacts`
        )
      : hoveredMsg.vibe_comments && hoveredMsg.vibe_comments.length > 0
        ? t(
            `${hoveredMsg.vibe_comments.length} 条批注`,
            `${hoveredMsg.vibe_comments.length} notes`
          )
        : hoveredMsg.path_attachments && hoveredMsg.path_attachments.length > 0
          ? t(
              `${hoveredMsg.path_attachments.length} 个附件`,
              `${hoveredMsg.path_attachments.length} paths`
            )
          : null
    : null;

  return (
    <nav
      aria-label={t("消息时间轴", "Message timeline")}
      data-message-timeline="true"
      onMouseLeave={() => {
        if (!scrubbingRef.current.active) {
          setHoveredIdx(null);
        }
      }}
      style={{
        position: "absolute",
        right: 5,
        top: "50%",
        transform: "translateY(-50%)",
        zIndex: 24,
        display: "flex",
        alignItems: "center",
        userSelect: "none",
      }}
    >
      {hoveredMsg && effectiveHoveredIdx !== null && (
        <div
          data-timeline-preview="true"
          style={{
            position: "absolute",
            right: 26,
            top: 0,
            transform: `translate3d(0, ${Math.round(clampedPreviewTop)}px, 0)`,
            transition: `transform 120ms ${EASE_FLUID_CSS}`,
            pointerEvents: "none",
            width: 246,
          }}
        >
          <SurfaceBox
            token={theme.popoverSurface}
            radius={12}
            style={{ width: "100%" }}
            innerStyle={{
              padding: "9px 11px",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                fontSize: 11.2,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontWeight: 740,
                    color:
                      hoveredMsg.role === "user"
                        ? theme.accentCoral
                        : theme.textPrimary,
                    whiteSpace: "nowrap",
                  }}
                >
                  {hoveredMsg.role === "user"
                    ? t("你", "You")
                    : hoveredMsg.harness_name ?? currentHarnessName}
                </span>
                <span
                  style={{
                    color: theme.textMuted,
                    fontFamily: "var(--crabui-font-mono)",
                    fontSize: 10.8,
                  }}
                >
                  #{effectiveHoveredIdx + 1}/{messages.length}
                </span>
                {extraCountLabel && (
                  <span
                    style={{
                      color: theme.textSecondary,
                      fontSize: 10.8,
                      fontWeight: 620,
                      whiteSpace: "nowrap",
                    }}
                  >
                    · {extraCountLabel}
                  </span>
                )}
              </div>
              <span
                style={{
                  color: theme.textMuted,
                  fontVariantNumeric: "tabular-nums",
                  flexShrink: 0,
                }}
              >
                {formatShortClockOrRelative(hoveredMsg.timestamp, locale)}
              </span>
            </div>

            <div
              style={{
                fontSize: 12,
                lineHeight: 1.42,
                color: theme.textSecondary,
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
                wordBreak: "break-word",
              }}
            >
              {hoveredMsg.content}
            </div>
          </SurfaceBox>
        </div>
      )}

      <div
        ref={railRef}
        onPointerMove={(e) => {
          const idx = resolveIndexFromClientY(e.clientY);
          setHoveredIdx(idx);
          if (scrubbingRef.current.active) {
            if (
              !scrubbingRef.current.captured &&
              Math.abs(e.clientY - scrubbingRef.current.startY) > 3
            ) {
              scrubbingRef.current.captured = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }
            if (scrubbingRef.current.captured) {
              onSelectIndex(idx, true);
            }
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          scrubbingRef.current = {
            active: true,
            captured: false,
            startY: e.clientY,
          };
          const idx = resolveIndexFromClientY(e.clientY);
          setHoveredIdx(idx);
        }}
        onPointerUp={(e) => {
          if (scrubbingRef.current.active) {
            if (
              scrubbingRef.current.captured &&
              e.currentTarget.hasPointerCapture(e.pointerId)
            ) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            scrubbingRef.current = {
              active: false,
              captured: false,
              startY: 0,
            };
            const rect = e.currentTarget.getBoundingClientRect();
            const inside =
              e.clientX >= rect.left &&
              e.clientX <= rect.right &&
              e.clientY >= rect.top &&
              e.clientY <= rect.bottom;
            if (!inside) {
              setHoveredIdx(null);
            }
          }
        }}
        onPointerCancel={() => {
          scrubbingRef.current = { active: false, captured: false, startY: 0 };
          setHoveredIdx(null);
        }}
        style={{
          display: "flex",
          flexDirection: "column",
          padding: `${TIMELINE_PAD_Y}px 0`,
          cursor: "pointer",
        }}
      >
        {visibleMessages.map((msg, localIdx) => {
          const globalIdx = startIdx + localIdx;
          const isHovered = effectiveHoveredIdx === globalIdx;
          const isNeighbor =
            effectiveHoveredIdx !== null &&
            Math.abs(effectiveHoveredIdx - globalIdx) === 1;
          const isActive = activeIdx === globalIdx;
          const isUser = msg.role === "user";

          const barWidth = isHovered
            ? 18
            : isNeighbor || isActive
              ? 13
              : isUser
                ? 9.5
                : 6;
          const barHeight = isHovered ? 2.5 : 2;
          const barColor = isHovered
            ? theme.accentCoral
            : isActive || isNeighbor
              ? theme.textPrimary
              : theme.textMuted;
          const barOpacity = isHovered
            ? 1
            : isNeighbor
              ? 0.8
              : isActive
                ? 0.74
                : effectiveHoveredIdx !== null
                  ? isUser
                    ? 0.56
                    : 0.36
                  : isUser
                    ? 0.46
                    : 0.26;

          const roleLabel = isUser
            ? t("用户提问", "User prompt")
            : msg.harness_name ?? currentHarnessName;
          const cleanPreview = msg.content.replace(/\s+/g, " ").trim();

          return (
            <button
              key={msg.id}
              type="button"
              data-timeline-tick={globalIdx}
              aria-label={`${roleLabel} #${globalIdx + 1}: ${cleanPreview.slice(0, 36)}`}
              aria-current={isActive ? "true" : undefined}
              onFocus={() => setHoveredIdx(globalIdx)}
              onBlur={() =>
                setHoveredIdx((cur) => (cur === globalIdx ? null : cur))
              }
              onClick={() => onSelectIndex(globalIdx, false)}
              style={{
                width: 24,
                height: TIMELINE_ROW_H,
                padding: "0 3px",
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                cursor: "pointer",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: barWidth,
                  height: barHeight,
                  borderRadius: 999,
                  background: barColor,
                  opacity: barOpacity,
                  transition: `width 150ms ${EASE_FLUID_CSS}, height 150ms ${EASE_FLUID_CSS}, opacity 150ms ${EASE_FLUID_CSS}, background-color 150ms ${EASE_FLUID_CSS}`,
                }}
              />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
