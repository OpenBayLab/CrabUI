import React from "react";
import {
  TASKBAR_HEIGHT,
  TOPBAR_HEIGHT,
  getStageViewport,
  getUiScaleFactor,
} from "./stage";

export function beginWindowPointerDrag(
  e: {
    button: number;
    clientX: number;
    clientY: number;
    target: EventTarget | null;
  },
  opts: {
    threshold?: number;
    ignoreSelector?: string;
    suppressClickRef?: React.MutableRefObject<boolean>;
    onStart?: () => void;
    onMove: (ev: PointerEvent, delta: { dx: number; dy: number }) => void;
    onEnd?: (ev: PointerEvent, didMove: boolean) => void;
  }
): boolean {
  if (e.button !== 0) return false;
  if (
    opts.ignoreSelector &&
    e.target instanceof HTMLElement &&
    e.target.closest(opts.ignoreSelector)
  ) {
    return false;
  }

  const startX = e.clientX;
  const startY = e.clientY;
  const threshold = opts.threshold ?? 0;
  let active = threshold <= 0;

  if (active) {
    opts.onStart?.();
  }

  const handleMove = (ev: PointerEvent) => {
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (!active) {
      if (Math.hypot(dx, dy) < threshold) return;
      active = true;
      opts.onStart?.();
    }
    opts.onMove(ev, { dx, dy });
  };

  const handleUp = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", handleMove);
    window.removeEventListener("pointerup", handleUp);
    window.removeEventListener("pointercancel", handleUp);
    if (active && opts.suppressClickRef) {
      const ref = opts.suppressClickRef;
      ref.current = true;
      requestAnimationFrame(() => {
        ref.current = false;
      });
    }
    opts.onEnd?.(ev, active);
  };

  window.addEventListener("pointermove", handleMove);
  window.addEventListener("pointerup", handleUp);
  window.addEventListener("pointercancel", handleUp);
  return true;
}

export function beginStageFloatingDrag(
  e: React.PointerEvent<HTMLElement>,
  opts: {
    pos: { x: number; y: number };
    setPos: (next: { x: number; y: number }) => void;
    width: number;
    minTopOffset?: number;
    minBottomClearance?: number;
  }
): void {
  const origX = opts.pos.x;
  const origY = opts.pos.y;
  const marginX = 10;
  const topOffset = opts.minTopOffset ?? 6;
  const bottomClearance = opts.minBottomClearance ?? 120;

  beginWindowPointerDrag(e, {
    ignoreSelector: "button",
    onMove: (_ev, { dx, dy }) => {
      const s = getUiScaleFactor();
      const { vw, vh } = getStageViewport();
      const nx = Math.max(
        marginX,
        Math.min(vw - opts.width - marginX, Math.round(origX + dx / s))
      );
      const ny = Math.max(
        TOPBAR_HEIGHT + topOffset,
        Math.min(
          vh - TASKBAR_HEIGHT - bottomClearance,
          Math.round(origY + dy / s)
        )
      );
      opts.setPos({ x: nx, y: ny });
    },
  });
}
