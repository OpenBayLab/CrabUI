import React from "react";
import {
  ArrowsOut,
  CaretDown,
  CaretLeft,
  CaretRight,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
} from "@phosphor-icons/react";
import { useTheme, type SurfaceToken } from "../theme/themeTokens";
import type { LocaleId } from "../utils/presets";
import { CircleButton, CircleDot } from "./Circle";
import { APP_SIDEBAR_WIDTH } from "./SidebarToggleButton";
import { Superellipse, SurfaceBox } from "./Superellipse";
import { Switch } from "./Switch";

export function ArtifactFrame({
  embedded = false,
  token,
  rootProps,
  children,
}: {
  embedded?: boolean;
  token?: SurfaceToken;
  rootProps?: React.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
  children: React.ReactNode;
}) {
  const theme = useTheme();

  if (embedded) {
    const highlightRim =
      token && token !== theme.windowInnerSheet ? token.rimStops.mid : null;
    return (
      <div
        {...rootProps}
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          boxShadow: highlightRim
            ? `inset 0 0 0 2px ${highlightRim}`
            : undefined,
          ...rootProps?.style,
        }}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      {...rootProps}
      style={{
        width: "100%",
        height: "100%",
        ...rootProps?.style,
      }}
    >
      <SurfaceBox
        token={token ?? theme.windowInnerSheet}
        radius={24}
        style={{ width: "100%", height: "100%" }}
        innerStyle={{
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
        }}
      >
        {children}
      </SurfaceBox>
    </div>
  );
}

export function ArtifactSidebar({
  collapsed,
  embedded = false,
  width,
  gap = 4,
  scrollableX = false,
  navLabel,
  treeLabel,
  header,
  footer,
  onWheel,
  onContextMenu,
  children,
}: {
  collapsed: boolean;
  embedded?: boolean;
  width?: number;
  gap?: number;
  scrollableX?: boolean;
  navLabel?: string;
  treeLabel?: string;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  onWheel?: React.WheelEventHandler<HTMLElement>;
  onContextMenu?: React.MouseEventHandler<HTMLElement>;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  if (collapsed) return null;

  const resolvedWidth =
    width ??
    (embedded ? APP_SIDEBAR_WIDTH.embedded : APP_SIDEBAR_WIDTH.standalone);

  const bodyContent = treeLabel ? (
    <div
      role="tree"
      aria-label={treeLabel}
      style={{ display: "flex", flexDirection: "column", gap }}
    >
      {children}
    </div>
  ) : (
    children
  );

  const innerContent = footer ? (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap }}>
        {header}
        {bodyContent}
      </div>
      {footer}
    </>
  ) : (
    <>
      {header}
      {bodyContent}
    </>
  );

  const renderedContent = scrollableX ? (
    <div
      style={{
        minWidth: "100%",
        width: "max-content",
        padding: "12px 10px",
        display: "flex",
        flexDirection: "column",
        justifyContent: footer ? "space-between" : "flex-start",
        gap: footer ? 10 : gap,
        flex: footer ? 1 : undefined,
      }}
    >
      {innerContent}
    </div>
  ) : (
    innerContent
  );

  const containerStyle: React.CSSProperties = {
    width: resolvedWidth,
    borderRight: `1px solid ${theme.divider}`,
    padding: scrollableX ? 0 : "12px 10px",
    display: "flex",
    flexDirection: "column",
    justifyContent: !scrollableX && footer ? "space-between" : "flex-start",
    gap: !scrollableX ? (footer ? 10 : gap) : 0,
    flexShrink: 0,
    overflowX: scrollableX ? "auto" : "hidden",
    overflowY: "auto",
  };

  if (navLabel) {
    return (
      <nav
        role="navigation"
        aria-label={navLabel}
        data-artifact-sidebar="true"
        onWheel={onWheel}
        onContextMenu={onContextMenu}
        style={containerStyle}
      >
        {renderedContent}
      </nav>
    );
  }

  return (
    <div
      data-artifact-sidebar="true"
      onWheel={onWheel}
      onContextMenu={onContextMenu}
      style={containerStyle}
    >
      {renderedContent}
    </div>
  );
}

export function ArtifactStatusBar({
  left,
  right,
}: {
  left: React.ReactNode;
  right?: React.ReactNode;
}) {
  const theme = useTheme();

  return (
    <div
      style={{
        height: 30,
        padding: "0 14px",
        borderTop: `1px solid ${theme.divider}`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        fontSize: 12,
        color: theme.textMuted,
        flexShrink: 0,
      }}
    >
      <div
        style={{
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {left}
      </div>
      {right && (
        <div style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{right}</div>
      )}
    </div>
  );
}

export function ArtifactToolbar({
  left,
  right,
}: {
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  const theme = useTheme();

  return (
    <div
      style={{
        height: 40,
        padding: "0 12px",
        borderBottom: `1px solid ${theme.divider}`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          minWidth: 0,
          flex: 1,
        }}
      >
        {left}
      </div>

      {right && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexShrink: 0,
          }}
        >
          {right}
        </div>
      )}
    </div>
  );
}

export function ToolbarDivider() {
  const theme = useTheme();
  return (
    <div
      aria-hidden="true"
      style={{
        width: 1,
        height: 14,
        background: theme.divider,
        margin: "0 2px",
        flexShrink: 0,
      }}
    />
  );
}

export function ToolbarPager({
  current,
  total,
  locale = "zh-CN",
  onPrev,
  onNext,
  indicatorProps,
}: {
  current: number;
  total: number;
  locale?: LocaleId;
  onPrev: () => void;
  onNext: () => void;
  indicatorProps?: React.HTMLAttributes<HTMLSpanElement> &
    Record<string, unknown>;
}) {
  const theme = useTheme();
  const isEn = locale === "en-US";
  const prevDisabled = current <= 1;
  const nextDisabled = current >= total;
  const prevLabel = isEn ? "Previous" : "上一页";
  const nextLabel = isEn ? "Next" : "下一页";

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        flexShrink: 0,
      }}
    >
      <CircleButton
        size={24}
        fill={theme.pillControl.fill}
        borderColor={theme.pillControl.rimStops.mid}
        disabled={prevDisabled}
        title={prevLabel}
        aria-label={prevLabel}
        onClick={onPrev}
        style={{
          color: theme.textPrimary,
          opacity: prevDisabled ? 0.38 : 1,
        }}
      >
        <CaretLeft size={11.5} weight="bold" aria-hidden="true" />
      </CircleButton>

      <span
        {...indicatorProps}
        style={{
          minWidth: 38,
          textAlign: "center",
          fontSize: 12,
          fontWeight: 720,
          color: theme.textPrimary,
          padding: "0 2px",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
        }}
      >
        {current} / {total}
      </span>

      <CircleButton
        size={24}
        fill={theme.pillControl.fill}
        borderColor={theme.pillControl.rimStops.mid}
        disabled={nextDisabled}
        title={nextLabel}
        aria-label={nextLabel}
        onClick={onNext}
        style={{
          color: theme.textPrimary,
          opacity: nextDisabled ? 0.38 : 1,
        }}
      >
        <CaretRight size={11.5} weight="bold" aria-hidden="true" />
      </CircleButton>
    </div>
  );
}

export function ToolbarZoom({
  zoom,
  min,
  max,
  fitWidth,
  onToggleFitWidth,
  locale = "zh-CN",
  onZoomOut,
  onZoomIn,
  onReset,
  labelProps,
}: {
  zoom: number;
  min: number;
  max: number;
  fitWidth?: boolean;
  onToggleFitWidth?: () => void;
  locale?: LocaleId;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onReset?: () => void;
  labelProps?: React.HTMLAttributes<HTMLSpanElement> & Record<string, unknown>;
}) {
  const theme = useTheme();
  const isEn = locale === "en-US";
  const outDisabled = !fitWidth && zoom <= min;
  const inDisabled = !fitWidth && zoom >= max;
  const outLabel = isEn ? "Zoom Out" : "缩小";
  const inLabel = isEn ? "Zoom In" : "放大";
  const resetLabel = isEn ? "Reset Zoom" : "重置缩放";
  const fitWidthLabel = isEn ? "Fit Width" : "适应宽度";
  const fitWidthTitle = fitWidth
    ? isEn
      ? "Auto Fit Width enabled; turn off to switch to 100%"
      : "已开启适应宽度（随窗口宽度自动缩放），关闭切换为 100%"
    : isEn
      ? "Auto scale to fit window width"
      : "自动缩放占满窗口宽度";

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        flexShrink: 0,
      }}
    >
      {onToggleFitWidth && (
        <>
          <Switch
            data-zoom-fit-width={fitWidth ? "true" : "false"}
            size="sm"
            label={fitWidthLabel}
            checked={Boolean(fitWidth)}
            title={fitWidthTitle}
            onChange={() => onToggleFitWidth()}
          />
          <ToolbarDivider />
        </>
      )}

      <CircleButton
        size={24}
        fill={theme.pillControl.fill}
        borderColor={theme.pillControl.rimStops.mid}
        disabled={outDisabled}
        title={outLabel}
        aria-label={outLabel}
        onClick={onZoomOut}
        style={{
          color: theme.textPrimary,
          opacity: outDisabled ? 0.38 : 1,
        }}
      >
        <MagnifyingGlassMinus size={12} weight="bold" aria-hidden="true" />
      </CircleButton>

      {onReset ? (
        <button
          type="button"
          title={
            onToggleFitWidth
              ? isEn
                ? "Click to fit width"
                : "点击恢复适应宽度"
              : resetLabel
          }
          aria-label={resetLabel}
          onClick={onReset}
          style={{
            width: 44,
            padding: 0,
            textAlign: "center",
            fontSize: 12,
            fontWeight: 680,
            color: fitWidth ? theme.textPrimary : theme.textSecondary,
            fontVariantNumeric: "tabular-nums",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {zoom}%
        </button>
      ) : (
        <span
          {...labelProps}
          style={{
            width: 42,
            textAlign: "center",
            fontSize: 12,
            fontWeight: 680,
            color: fitWidth ? theme.textPrimary : theme.textSecondary,
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
          }}
        >
          {zoom}%
        </span>
      )}

      <CircleButton
        size={24}
        fill={theme.pillControl.fill}
        borderColor={theme.pillControl.rimStops.mid}
        disabled={inDisabled}
        title={inLabel}
        aria-label={inLabel}
        onClick={onZoomIn}
        style={{
          color: theme.textPrimary,
          opacity: inDisabled ? 0.38 : 1,
        }}
      >
        <MagnifyingGlassPlus size={12} weight="bold" aria-hidden="true" />
      </CircleButton>
    </div>
  );
}

export function ToolbarResetButton({
  title,
  onClick,
}: {
  title: string;
  onClick: () => void;
}) {
  const theme = useTheme();
  return (
    <CircleButton
      size={24}
      fill={theme.pillControl.fill}
      borderColor={theme.pillControl.rimStops.mid}
      title={title}
      aria-label={title}
      onClick={onClick}
      style={{ color: theme.textPrimary }}
    >
      <ArrowsOut size={12} weight="bold" aria-hidden="true" />
    </CircleButton>
  );
}

export function SidebarTreeRow({
  label,
  ariaLabel,
  depth = 0,
  hasChildren = false,
  expanded = false,
  groupId,
  toggleExpandLabel,
  onToggleExpand,
  dotColor,
  icon,
  tag,
  rightSlot,
  dimmed = false,
  selected = false,
  focused = false,
  interactive = true,
  dataAttrs,
  onClick,
}: {
  label: string;
  ariaLabel?: string;
  depth?: number;
  hasChildren?: boolean;
  expanded?: boolean;
  groupId?: string;
  toggleExpandLabel?: string;
  onToggleExpand?: () => void;
  dotColor?: string;
  icon?: React.ReactNode;
  tag?: string;
  rightSlot?: React.ReactNode;
  dimmed?: boolean;
  selected?: boolean;
  focused?: boolean;
  interactive?: boolean;
  dataAttrs?: Record<string, string | number | undefined>;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
}) {
  const theme = useTheme();
  const resolvedToggleLabel =
    toggleExpandLabel ?? (expanded ? `收起 ${label}` : `展开 ${label}`);

  return (
    <Superellipse
      {...dataAttrs}
      role="treeitem"
      tabIndex={0}
      aria-label={ariaLabel ?? label}
      aria-level={depth + 1}
      aria-expanded={hasChildren ? expanded : undefined}
      aria-owns={hasChildren && expanded && groupId ? groupId : undefined}
      aria-selected={selected || focused}
      radius={8}
      fill={
        selected
          ? theme.dangerSoftBg
          : focused
            ? theme.hoverBg
            : "transparent"
      }
      rim={selected}
      rimColor={theme.accentCoral}
      onClick={(e) => {
        if (onClick) {
          onClick(e);
        } else if (hasChildren && onToggleExpand) {
          onToggleExpand();
        }
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "ArrowRight" && hasChildren && !expanded) {
          e.preventDefault();
          onToggleExpand?.();
          return;
        }
        if (e.key === "ArrowLeft" && hasChildren && expanded) {
          e.preventDefault();
          onToggleExpand?.();
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (onClick) {
            onClick(e as unknown as React.MouseEvent<HTMLDivElement>);
          } else if (hasChildren && onToggleExpand) {
            onToggleExpand();
          }
        }
      }}
      style={{
        height: 29,
        cursor: interactive || hasChildren ? "pointer" : "default",
        flexShrink: 0,
        opacity: dimmed ? 0.46 : 1,
      }}
      innerStyle={{
        width: "max-content",
        minWidth: "100%",
        paddingLeft: 5 + depth * 12,
        paddingRight: 7,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 5,
          flexShrink: 0,
        }}
      >
        {hasChildren ? (
          <button
            type="button"
            title={resolvedToggleLabel}
            aria-label={resolvedToggleLabel}
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpand?.();
            }}
            style={{
              width: 18,
              height: 18,
              padding: 0,
              border: "none",
              background: "transparent",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: theme.textMuted,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            {expanded ? (
              <CaretDown size={10.5} weight="bold" aria-hidden="true" />
            ) : (
              <CaretRight size={10.5} weight="bold" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span aria-hidden="true" style={{ width: 18, flexShrink: 0 }} />
        )}
        {icon ?? (dotColor ? <CircleDot size={6.5} fill={dotColor} /> : null)}
        <span
          style={{
            fontSize: 11.8,
            fontWeight: selected || focused ? 730 : hasChildren ? 660 : 580,
            color: selected ? theme.accentCoral : theme.textPrimary,
            whiteSpace: "nowrap",
          }}
        >
          {label}
        </span>
      </div>
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          flexShrink: 0,
        }}
      >
        {tag && (
          <span
            aria-hidden="true"
            style={{
              fontSize: 10.2,
              fontWeight: 680,
              fontFamily: "var(--crabui-font-mono)",
              color: selected ? theme.accentCoral : theme.textMuted,
              flexShrink: 0,
            }}
          >
            {tag}
          </span>
        )}
        {rightSlot}
      </div>
    </Superellipse>
  );
}
