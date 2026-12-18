import React from "react";
import { useTheme } from "../theme/themeTokens";
import { EASE_FLUID_CSS, useLiquidPill } from "../utils/motion";
import { SurfaceBox } from "./Superellipse";

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  withRail = true,
  variant = "tab",
  activeTextColor,
  itemDataAttr,
  ariaLabel,
}: {
  options: Array<SegmentedTabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  withRail?: boolean;
  variant?: "tab" | "action";
  activeTextColor?: string;
  itemDataAttr?: string;
  ariaLabel?: string;
}) {
  const theme = useTheme();
  const isAction = variant === "action";
  const pill = useLiquidPill({
    activeKey: value,
    axis: "x",
    durationMs: 245,
    maxStretchPx: isAction ? 28 : 22,
  });

  const itemHeight = isAction ? 30 : withRail ? 22 : 24;
  const activeRadius = isAction ? 8 : 6.5;
  const activeToken = isAction ? theme.primaryAction : theme.tabActive;

  const indicatorNode =
    pill.ready && pill.span > 0 ? (
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 0,
          top: pill.crossPos,
          width: pill.span,
          height: pill.crossSpan || itemHeight,
          transform: `translate3d(${pill.pos}px, 0, 0)`,
          pointerEvents: "none",
          zIndex: 1,
          willChange: "transform, width",
        }}
      >
        <SurfaceBox
          token={activeToken}
          radius={activeRadius}
          exactSize={{ w: pill.span, h: pill.crossSpan || itemHeight }}
          style={{ width: "100%", height: "100%" }}
        />
      </div>
    ) : null;

  const items = options.map((opt) => {
    const active = opt.id === value;
    const dataAttrs = itemDataAttr ? { [itemDataAttr]: opt.id } : undefined;

    const textColor = isAction
      ? active
        ? theme.primaryActionText
        : theme.textPrimary
      : active
        ? activeTextColor ?? theme.textPrimary
        : withRail
          ? theme.textSecondary
          : theme.textMuted;

    return (
      <button
        key={opt.id}
        ref={(node) => pill.registerItem(opt.id, node)}
        type="button"
        role="tab"
        aria-selected={active}
        {...dataAttrs}
        onClick={() => onChange(opt.id)}
        style={{
          position: "relative",
          padding: 0,
          height: itemHeight,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          flexShrink: 0,
          zIndex: 2,
        }}
      >
        {isAction && (
          <SurfaceBox
            token={theme.pillControl}
            radius={8}
            style={{
              position: "absolute",
              inset: 0,
              opacity: active && pill.ready ? 0 : 1,
              transition: `opacity 180ms ${EASE_FLUID_CSS}`,
              pointerEvents: "none",
            }}
          />
        )}
        {!pill.ready && active && (
          <SurfaceBox
            token={activeToken}
            radius={activeRadius}
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
            }}
          />
        )}
        <span
          style={{
            position: "relative",
            zIndex: 2,
            padding: isAction ? "0 11px" : "0 10px",
            height: "100%",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 12,
            fontWeight: isAction ? (active ? 740 : 620) : active ? 735 : 610,
            color: textColor,
            transition: `color 190ms ${EASE_FLUID_CSS}`,
            whiteSpace: "nowrap",
          }}
        >
          {opt.icon}
          <span>{opt.label}</span>
        </span>
      </button>
    );
  });

  if (!withRail || isAction) {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        style={{
          position: "relative",
          display: "inline-flex",
          alignItems: "center",
          gap: isAction ? 6 : 4,
          flexShrink: 0,
        }}
      >
        {indicatorNode}
        {items}
      </div>
    );
  }

  return (
    <SurfaceBox
      role="tablist"
      aria-label={ariaLabel}
      token={theme.tabRail}
      radius={9}
      style={{ height: 28, flexShrink: 0 }}
      innerStyle={{
        position: "relative",
        padding: 3,
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
      }}
    >
      {indicatorNode}
      {items}
    </SurfaceBox>
  );
}
