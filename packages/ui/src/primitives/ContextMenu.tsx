import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "../theme/themeTokens";
import { getStagePortalRoot, getStageViewport } from "../utils/stage";
import { useOutsideAndEscapeDismiss } from "./AnchoredPopover";
import { Superellipse, SurfaceBox } from "./Superellipse";

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

export function ContextMenu({
  x,
  y,
  items,
  ariaLabel = "上下文菜单",
  onClose,
}: {
  x: number;
  y: number;
  items: ContextMenuItem[];
  ariaLabel?: string;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useOutsideAndEscapeDismiss({
    active: true,
    onDismiss: onClose,
    ignoreRefs: [menuRef],
  });

  const menuW = 216;
  const menuH = items.length * 36 + 16;
  const { vw, vh } = getStageViewport();
  const clampedX = Math.min(x, vw - menuW - 12);
  const clampedY = Math.min(y, vh - menuH - 56);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      data-context-menu="true"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: Math.max(8, clampedX),
        top: Math.max(40, clampedY),
        zIndex: 9500,
      }}
    >
      <SurfaceBox
        token={theme.popoverSurface}
        radius={theme.radii.popover}
        style={{ width: menuW }}
        innerStyle={{
          padding: 6,
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        {items.map((item) => {
          const hovered = hoveredId === item.id && !item.disabled;
          return (
            <React.Fragment key={item.id}>
              {item.dividerBefore && (
                <div
                  role="separator"
                  style={{
                    height: 1,
                    background: theme.divider,
                    margin: "4px 6px",
                  }}
                />
              )}
              <button
                type="button"
                role="menuitem"
                data-context-item={item.id}
                disabled={item.disabled}
                aria-disabled={item.disabled || undefined}
                onMouseEnter={() => setHoveredId(item.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => {
                  if (item.disabled) return;
                  item.onClick();
                  onClose();
                }}
                style={{
                  width: "100%",
                  padding: 0,
                  textAlign: "left",
                  cursor: item.disabled ? "not-allowed" : "pointer",
                  opacity: item.disabled ? 0.5 : 1,
                }}
              >
                <Superellipse
                  radius={theme.radii.menuItem}
                  fill={hovered ? theme.hoverBg : "transparent"}
                  rim={false}
                  innerStyle={{
                    padding: "8px 10px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    {item.icon && (
                      <span
                        aria-hidden="true"
                        style={{ display: "inline-flex", flexShrink: 0 }}
                      >
                        {item.icon}
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: item.danger
                          ? theme.dangerText
                          : theme.textPrimary,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item.label}
                    </span>
                  </span>
                  {item.shortcut && (
                    <span
                      aria-hidden="true"
                      style={{
                        fontSize: 12,
                        color: theme.textMuted,
                        flexShrink: 0,
                      }}
                    >
                      {item.shortcut}
                    </span>
                  )}
                </Superellipse>
              </button>
            </React.Fragment>
          );
        })}
      </SurfaceBox>
    </div>,
    getStagePortalRoot()
  );
}
