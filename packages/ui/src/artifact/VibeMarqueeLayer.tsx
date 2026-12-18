import React from "react";
import { useTheme } from "../theme/themeTokens";
import { beginWindowPointerDrag } from "../utils/pointerDrag";
import { clientToStagePoint } from "../utils/stage";

export interface VibeMarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function beginPercentMarqueeDrag({
  e,
  boxEl,
  enabled,
  onStart,
  onDraftChange,
  onFinish,
}: {
  e: React.PointerEvent<HTMLElement>;
  boxEl: HTMLElement | null;
  enabled: boolean;
  onStart?: () => void;
  onDraftChange: (rect: VibeMarqueeRect | null) => void;
  onFinish: (params: {
    latest: VibeMarqueeRect;
    boxRect: DOMRect;
    upEvent: PointerEvent;
  }) => void;
}) {
  if (!enabled || e.button !== 0 || !boxEl) return;
  const boxRect = boxEl.getBoundingClientRect();
  if (boxRect.width <= 0 || boxRect.height <= 0) return;
  e.preventDefault();

  const toPct = (clientX: number, clientY: number) => ({
    x: Math.max(
      0,
      Math.min(100, ((clientX - boxRect.left) / boxRect.width) * 100)
    ),
    y: Math.max(
      0,
      Math.min(100, ((clientY - boxRect.top) / boxRect.height) * 100)
    ),
  });

  const start = toPct(e.clientX, e.clientY);
  let latest: VibeMarqueeRect = {
    left: start.x,
    top: start.y,
    width: 0,
    height: 0,
  };

  beginWindowPointerDrag(e, {
    onStart: () => {
      onStart?.();
      onDraftChange(latest);
    },
    onMove: (ev) => {
      const cur = toPct(ev.clientX, ev.clientY);
      latest = {
        left: Math.min(start.x, cur.x),
        top: Math.min(start.y, cur.y),
        width: Math.abs(cur.x - start.x),
        height: Math.abs(cur.y - start.y),
      };
      onDraftChange(latest);
    },
    onEnd: (ev) => {
      onDraftChange(null);
      onFinish({ latest, boxRect, upEvent: ev });
    },
  });
}

export function resolveMarqueeSelection({
  latest,
  boxRect,
  upEvent,
  allowPointClick = false,
  anchorYOffset = -14,
}: {
  latest: VibeMarqueeRect;
  boxRect: DOMRect;
  upEvent: PointerEvent;
  allowPointClick?: boolean;
  anchorYOffset?: number;
}): {
  isPointClick: boolean;
  finalRect: VibeMarqueeRect;
  rounded: { l: number; topPct: number; w: number; h: number };
  anchorPt: { x: number; y: number };
} | null {
  const isPointClick = latest.width < 3 || latest.height < 3;
  if (isPointClick && !allowPointClick) {
    return null;
  }
  const finalRect: VibeMarqueeRect = isPointClick
    ? { left: 1.5, top: 1.5, width: 97, height: 97 }
    : latest;
  const anchorPt = isPointClick
    ? clientToStagePoint(upEvent.clientX + 12, upEvent.clientY + 12)
    : clientToStagePoint(
        boxRect.left +
          ((finalRect.left + finalRect.width) / 100) * boxRect.width +
          10,
        boxRect.top +
          ((finalRect.top + finalRect.height) / 100) * boxRect.height +
          anchorYOffset
      );
  return {
    isPointClick,
    finalRect,
    rounded: {
      l: Math.round(finalRect.left),
      topPct: Math.round(finalRect.top),
      w: Math.round(finalRect.width),
      h: Math.round(finalRect.height),
    },
    anchorPt,
  };
}

export function VibeMarqueeOverlays({
  committedRect,
  drawingRect,
  committedLabel,
  committedDataAttr,
}: {
  committedRect: VibeMarqueeRect | null;
  drawingRect: VibeMarqueeRect | null;
  committedLabel?: string;
  committedDataAttr?: string;
}) {
  const theme = useTheme();

  return (
    <>
      {committedRect && (
        <div
          {...(committedDataAttr ? { [committedDataAttr]: "true" } : {})}
          style={{
            position: "absolute",
            left: `${committedRect.left}%`,
            top: `${committedRect.top}%`,
            width: `${committedRect.width}%`,
            height: `${committedRect.height}%`,
            border: `2px solid ${theme.accentCoral}`,
            background: "rgba(255, 77, 45, 0.16)",
            pointerEvents: "none",
          }}
        >
          {committedLabel && (
            <span
              style={{
                position: "absolute",
                top: committedRect.top < 12 ? 4 : -23,
                left: 0,
                background: theme.accentCoral,
                color: "#FFFFFF",
                fontSize: 12,
                fontWeight: 780,
                padding: "1px 6px",
                whiteSpace: "nowrap",
                fontFamily: "var(--crabui-font-mono)",
              }}
            >
              {committedLabel}
            </span>
          )}
        </div>
      )}

      {drawingRect && drawingRect.width > 0.5 && drawingRect.height > 0.5 && (
        <div
          style={{
            position: "absolute",
            left: `${drawingRect.left}%`,
            top: `${drawingRect.top}%`,
            width: `${drawingRect.width}%`,
            height: `${drawingRect.height}%`,
            border: `2px dashed ${theme.accentCoral}`,
            background: "rgba(255, 77, 45, 0.12)",
            pointerEvents: "none",
          }}
        />
      )}
    </>
  );
}
