import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  getStagePortalRoot,
  getStageViewport,
  getUiScaleFactor,
} from "../utils/stage";

export function useOutsideAndEscapeDismiss({
  active,
  onDismiss,
  ignoreRefs = [],
  ignoreSelector,
}: {
  active: boolean;
  onDismiss: () => void;
  ignoreRefs?: Array<React.RefObject<Element | null>>;
  ignoreSelector?: string;
}) {
  const latestRef = useRef({ onDismiss, ignoreRefs, ignoreSelector });
  latestRef.current = { onDismiss, ignoreRefs, ignoreSelector };

  useEffect(() => {
    if (!active) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target) {
        const {
          ignoreRefs: refs,
          ignoreSelector: sel,
          onDismiss: close,
        } = latestRef.current;
        if (refs.some((r) => r.current?.contains(target))) return;
        if (sel && target.closest(sel)) return;
        close();
        return;
      }
      latestRef.current.onDismiss();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        latestRef.current.onDismiss();
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);
}

export function AnchoredPopover({
  open,
  onClose,
  anchorRef,
  width,
  align = "right",
  placement = "bottom",
  estimatedHeight = 240,
  zIndex = 9400,
  popoverProps,
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  width: number;
  align?: "left" | "right";
  placement?: "bottom" | "top";
  estimatedHeight?: number;
  zIndex?: number;
  popoverProps?: React.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
  children: (layout: { maxHeight: number }) => React.ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState({
    left: 0,
    top: 0,
    maxHeight: 360,
  });

  const updatePosition = useCallback(() => {
    const el = anchorRef.current;
    if (!el || typeof window === "undefined") return;
    const scale = getUiScaleFactor();
    const rawRect = el.getBoundingClientRect();
    const rect = {
      left: rawRect.left / scale,
      right: rawRect.right / scale,
      top: rawRect.top / scale,
      bottom: rawRect.bottom / scale,
    };
    const { vw, vh } = getStageViewport();
    const actualH = menuRef.current?.offsetHeight;
    const estH =
      actualH && actualH > 0 ? actualH : Math.min(380, estimatedHeight);

    let left = align === "left" ? rect.left : rect.right - width;
    left = Math.max(8, Math.min(vw - width - 8, left));

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    let top = rect.bottom + 6;
    let maxHeight = Math.max(160, spaceBelow);

    if (placement === "top") {
      if (spaceAbove >= estH || spaceAbove >= spaceBelow) {
        maxHeight = Math.min(380, Math.max(120, spaceAbove));
        top = Math.max(8, rect.top - Math.min(estH, maxHeight) - 6);
      }
    } else if (spaceBelow < estH && spaceAbove > spaceBelow) {
      maxHeight = Math.min(380, spaceAbove);
      top = Math.max(8, rect.top - Math.min(estH, maxHeight) - 6);
    }

    setCoords({ left: Math.round(left), top: Math.round(top), maxHeight });
  }, [align, anchorRef, estimatedHeight, placement, width]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const id = requestAnimationFrame(() => updatePosition());
    return () => cancelAnimationFrame(id);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  useOutsideAndEscapeDismiss({
    active: open,
    onDismiss: onClose,
    ignoreRefs: [anchorRef, menuRef],
  });

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      {...popoverProps}
      style={{
        position: "fixed",
        left: coords.left,
        top: coords.top,
        width,
        zIndex,
        ...popoverProps?.style,
      }}
    >
      {children({ maxHeight: coords.maxHeight })}
    </div>,
    getStagePortalRoot()
  );
}
