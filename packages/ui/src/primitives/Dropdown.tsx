import React, { useRef, useState } from "react";
import { CaretDown, CaretUp, Check } from "@phosphor-icons/react";
import { solidRim, useTheme } from "../theme/themeTokens";
import { AnchoredPopover } from "./AnchoredPopover";
import { Superellipse, SurfaceBox } from "./Superellipse";

export interface DropdownOption {
  id: string;
  label: string;
  description?: string;
  shortcut?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  dividerBefore?: boolean;
  action?: {
    label: string;
    title?: string;
    icon?: React.ReactNode;
    onClick: () => void;
  };
}

export interface DropdownProps {
  options: DropdownOption[];
  value?: string;
  onSelect: (id: string) => void;
  align?: "left" | "right";
  placement?: "bottom" | "top";
  width?: number;
  renderTrigger?: (props: {
    open: boolean;
    toggle: () => void;
  }) => React.ReactNode;
  triggerIcon?: React.ReactNode;
  triggerLabel?: string;
  ariaLabel?: string;
  menuRole?: "menu" | "listbox";
  size?: "sm" | "md";
  variant?: "pill" | "ghost";
  disabled?: boolean;
  highlightSelected?: boolean;
  selectedBadge?: string;
}

export function Dropdown({
  options,
  value,
  onSelect,
  align = "right",
  placement = "bottom",
  width = 224,
  renderTrigger,
  triggerIcon,
  triggerLabel,
  ariaLabel,
  menuRole,
  size = "md",
  variant = "pill",
  disabled = false,
  highlightSelected = false,
  selectedBadge,
}: DropdownProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [triggerHovered, setTriggerHovered] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredActionId, setHoveredActionId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const resolvedRole = menuRole ?? (value !== undefined ? "listbox" : "menu");
  const isListbox = resolvedRole === "listbox";
  const itemRole = isListbox ? "option" : "menuitem";

  const current = options.find((o) => o.id === value);
  const displayLabel = triggerLabel ?? current?.label ?? "选择";
  const triggerH = size === "sm" ? 26 : 32;
  const triggerR =
    size === "sm" ? theme.radii.compactChip : theme.radii.toolbarButton;
  const CaretIcon = placement === "top" ? CaretUp : CaretDown;

  return (
    <div
      ref={rootRef}
      data-no-drag="true"
      style={{ position: "relative", display: "inline-flex" }}
    >
      {renderTrigger ? (
        renderTrigger({ open, toggle: () => setOpen((v) => !v) })
      ) : (
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup={resolvedRole}
          aria-expanded={open}
          onMouseEnter={() => {
            if (!disabled) setTriggerHovered(true);
          }}
          onMouseLeave={() => setTriggerHovered(false)}
          onClick={() => {
            if (!disabled) setOpen((v) => !v);
          }}
          style={{
            height: triggerH,
            padding: 0,
            cursor: disabled ? "not-allowed" : "pointer",
            opacity: disabled ? 0.48 : 1,
          }}
        >
          {variant === "ghost" ? (
            <Superellipse
              radius={triggerR}
              fill={open || triggerHovered ? theme.hoverBg : "transparent"}
              rim={false}
              style={{ height: "100%" }}
              innerStyle={{
                padding: size === "sm" ? "0 8px" : "0 10px",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                color:
                  open || triggerHovered
                    ? theme.textPrimary
                    : theme.textSecondary,
                fontSize: size === "sm" ? 12 : 12.5,
                fontWeight: 620,
                whiteSpace: "nowrap",
              }}
            >
              {triggerIcon}
              <span>{displayLabel}</span>
              <CaretIcon
                size={11}
                weight="bold"
                color={theme.textMuted}
                aria-hidden="true"
              />
            </Superellipse>
          ) : (
            <SurfaceBox
              token={theme.pillControl}
              radius={triggerR}
              style={{ height: "100%" }}
              innerStyle={{
                padding: size === "sm" ? "0 10px" : "0 13px",
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                color: theme.textPrimary,
                fontSize: size === "sm" ? 12 : 12.5,
                fontWeight: 700,
                whiteSpace: "nowrap",
              }}
            >
              {triggerIcon}
              <span>{displayLabel}</span>
              <CaretIcon
                size={11.5}
                weight="bold"
                color={theme.textSecondary}
                aria-hidden="true"
              />
            </SurfaceBox>
          )}
        </button>
      )}

      <AnchoredPopover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={rootRef}
        width={width}
        align={align}
        placement={placement}
        estimatedHeight={options.length * 44 + 16}
        zIndex={9600}
        popoverProps={{ "data-no-drag": "true" }}
      >
        {({ maxHeight }) => (
          <SurfaceBox
            role={resolvedRole}
            aria-label={ariaLabel ?? triggerLabel}
            token={theme.popoverSurface}
            radius={theme.radii.popover}
            style={{ width }}
            innerStyle={{
              padding: 6,
              maxHeight,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 2,
            }}
          >
            {options.map((opt) => {
              const selected = value !== undefined && opt.id === value;
              const isHighlighted = highlightSelected && selected;
              const hovered = hoveredId === opt.id && !opt.disabled;
              const actionHovered = hoveredActionId === opt.id;

              const labelBody = (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minWidth: 0,
                    flex: 1,
                    textAlign: "left",
                  }}
                >
                  {opt.icon}
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 1,
                      minWidth: 0,
                      flex: 1,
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
                          fontSize: 12.5,
                          fontWeight: selected ? 740 : 580,
                          color: isHighlighted
                            ? theme.accentCoral
                            : theme.textPrimary,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {opt.label}
                      </span>
                      {selected && selectedBadge ? (
                        <SurfaceBox
                          token={theme.pillControl}
                          radius={5}
                          style={{ height: 18, flexShrink: 0 }}
                          innerStyle={{
                            padding: "0 5px",
                            display: "inline-flex",
                            alignItems: "center",
                            fontSize: 10.8,
                            fontWeight: 700,
                            color: theme.accentCoral,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {selectedBadge}
                        </SurfaceBox>
                      ) : selected && opt.action ? (
                        <Check
                          size={12.5}
                          weight="bold"
                          color={theme.accentCoral}
                          aria-hidden="true"
                          style={{ flexShrink: 0 }}
                        />
                      ) : null}
                    </div>
                    {opt.description && (
                      <span
                        style={{
                          fontSize: 11.5,
                          color: theme.textMuted,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {opt.description}
                      </span>
                    )}
                  </div>
                </div>
              );

              return (
                <React.Fragment key={opt.id}>
                  {opt.dividerBefore && (
                    <div
                      role="separator"
                      style={{
                        height: 1,
                        background: theme.divider,
                        margin: "4px 6px",
                        flexShrink: 0,
                      }}
                    />
                  )}
                  {opt.action ? (
                    <Superellipse
                      data-dropdown-option={opt.id}
                      radius={theme.radii.menuItem}
                      fill={
                        isHighlighted
                          ? theme.dangerSoftBg
                          : hovered
                            ? theme.hoverBg
                            : "transparent"
                      }
                      rim={isHighlighted}
                      rimColor={theme.accentCoral}
                      rimWidth={1}
                      onMouseEnter={() => setHoveredId(opt.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      style={{
                        opacity: opt.disabled ? 0.45 : 1,
                        flexShrink: 0,
                      }}
                      innerStyle={{
                        padding: "6px 10px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <button
                        type="button"
                        role={itemRole}
                        aria-selected={isListbox ? selected : undefined}
                        disabled={opt.disabled}
                        onClick={() => {
                          if (opt.disabled) return;
                          onSelect(opt.id);
                          setOpen(false);
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          cursor: opt.disabled ? "not-allowed" : "pointer",
                          display: "flex",
                          alignItems: "center",
                        }}
                      >
                        {labelBody}
                      </button>

                      <button
                        type="button"
                        data-dropdown-option-action={opt.id}
                        title={opt.action.title}
                        aria-label={opt.action.title ?? opt.action.label}
                        onMouseEnter={() => setHoveredActionId(opt.id)}
                        onMouseLeave={() =>
                          setHoveredActionId((cur) =>
                            cur === opt.id ? null : cur
                          )
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          opt.action!.onClick();
                          setOpen(false);
                        }}
                        style={{
                          height: 24,
                          padding: 0,
                          flexShrink: 0,
                          cursor: "pointer",
                        }}
                      >
                        <SurfaceBox
                          token={
                            actionHovered
                              ? {
                                  ...theme.pillControl,
                                  rimStops: solidRim(theme.accentCoral),
                                  rimWidth: 1.15,
                                }
                              : theme.pillControl
                          }
                          radius={7}
                          style={{ height: "100%" }}
                          innerStyle={{
                            padding: "0 8px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            fontSize: 11.5,
                            fontWeight: 680,
                            color: actionHovered
                              ? theme.accentCoral
                              : theme.textSecondary,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {opt.action.icon}
                          <span>{opt.action.label}</span>
                        </SurfaceBox>
                      </button>
                    </Superellipse>
                  ) : (
                    <button
                      type="button"
                      role={itemRole}
                      aria-selected={isListbox ? selected : undefined}
                      disabled={opt.disabled}
                      data-dropdown-option={opt.id}
                      onMouseEnter={() => setHoveredId(opt.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      onClick={() => {
                        if (opt.disabled) return;
                        onSelect(opt.id);
                        setOpen(false);
                      }}
                      style={{
                        width: "100%",
                        padding: 0,
                        cursor: opt.disabled ? "not-allowed" : "pointer",
                        opacity: opt.disabled ? 0.45 : 1,
                        flexShrink: 0,
                      }}
                    >
                      <Superellipse
                        radius={theme.radii.menuItem}
                        fill={
                          isHighlighted
                            ? theme.dangerSoftBg
                            : hovered
                              ? theme.hoverBg
                              : "transparent"
                        }
                        rim={isHighlighted}
                        rimColor={theme.accentCoral}
                        rimWidth={1}
                        innerStyle={{
                          padding: "8px 10px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        {labelBody}
                        {selected ? (
                          <Check
                            size={13.5}
                            weight="bold"
                            color={theme.accentCoral}
                            aria-hidden="true"
                          />
                        ) : opt.shortcut ? (
                          <span
                            aria-hidden="true"
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              color: theme.textMuted,
                              flexShrink: 0,
                            }}
                          >
                            {opt.shortcut}
                          </span>
                        ) : null}
                      </Superellipse>
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </SurfaceBox>
        )}
      </AnchoredPopover>
    </div>
  );
}
