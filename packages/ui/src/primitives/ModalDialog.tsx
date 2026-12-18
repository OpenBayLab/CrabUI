import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { useTheme } from "../theme/themeTokens";
import { getStagePortalRoot } from "../utils/stage";
import { CircleButton } from "./Circle";
import { SurfaceBox } from "./Superellipse";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ModalDialog({
  title,
  role = "alertdialog",
  closeLabel = "Close",
  width = 360,
  zIndex = 9500,
  onClose,
  onEnterConfirm,
  backdropProps,
  cardWrapperProps,
  footer,
  children,
}: {
  title: React.ReactNode;
  role?: "dialog" | "alertdialog";
  closeLabel?: string;
  width?: number;
  zIndex?: number;
  onClose: () => void;
  onEnterConfirm?: () => void;
  backdropProps?: React.HTMLAttributes<HTMLDivElement> &
    Record<string, unknown>;
  cardWrapperProps?: React.HTMLAttributes<HTMLDivElement> &
    Record<string, unknown>;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  const backdropDownRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const previousActive =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const cardEl = dialogRef.current;
    if (cardEl) {
      const autoTarget =
        cardEl.querySelector<HTMLElement>('[data-autofocus="true"]') ??
        cardEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)[1] ??
        cardEl.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      autoTarget?.focus();
    }

    return () => {
      previousActive?.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab") {
        const cardEl = dialogRef.current;
        if (!cardEl) return;
        const focusables = Array.from(
          cardEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
      if (
        e.key === "Enter" &&
        onEnterConfirm &&
        !(e.target instanceof HTMLButtonElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        onEnterConfirm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, onEnterConfirm]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      {...backdropProps}
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
        backdropProps?.onMouseDown?.(e);
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropDownRef.current = false;
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex,
        background: theme.isDarkText
          ? "rgba(15, 20, 30, 0.2)"
          : "rgba(0, 0, 0, 0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        {...cardWrapperProps}
        onClick={(e) => e.stopPropagation()}
      >
        <SurfaceBox
          token={theme.popoverSurface}
          radius={22}
          style={{ width }}
          innerStyle={{
            padding: "18px 20px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <span
              id={titleId}
              style={{
                fontSize: 13.5,
                fontWeight: 780,
                color: theme.textPrimary,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {title}
            </span>
            <CircleButton
              size={22}
              fill={theme.inputWell.fill}
              borderColor={theme.divider}
              aria-label={closeLabel}
              onClick={onClose}
              style={{ color: theme.textSecondary }}
            >
              <X size={11} weight="bold" aria-hidden="true" />
            </CircleButton>
          </div>

          <div id={bodyId}>{children}</div>

          {footer && (
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
              }}
            >
              {footer}
            </div>
          )}
        </SurfaceBox>
      </div>
    </div>,
    getStagePortalRoot()
  );
}
