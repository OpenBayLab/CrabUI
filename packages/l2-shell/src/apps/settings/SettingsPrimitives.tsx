import React, { useState } from "react";
import { ArrowLeft, CaretRight } from "@phosphor-icons/react";
import { CircleButton, SurfaceBox, solidRim, useTheme } from "@crabui/ui";

export function SettingsBreadcrumbHeader({
  backDataAttr,
  backTitle,
  parentLabel,
  currentLabel,
  onBack,
}: {
  backDataAttr: string;
  backTitle: string;
  parentLabel: string | undefined;
  currentLabel: string;
  onBack: () => void;
}) {
  const theme = useTheme();
  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        cursor: "default",
      }}
    >
      <CircleButton
        {...{ [backDataAttr]: "true" }}
        size={27}
        fill={theme.inputWell.fill}
        borderColor={theme.divider}
        title={backTitle}
        aria-label={backTitle}
        onClick={onBack}
        style={{ color: theme.textPrimary }}
      >
        <ArrowLeft size={13.5} weight="bold" aria-hidden="true" />
      </CircleButton>
      <button
        type="button"
        onClick={onBack}
        style={{
          fontSize: 14,
          fontWeight: 650,
          color: theme.textSecondary,
          cursor: "pointer",
        }}
      >
        {parentLabel}
      </button>
      <CaretRight
        size={12}
        weight="bold"
        color={theme.textMuted}
        aria-hidden="true"
      />
      <span
        style={{
          fontSize: 15,
          fontWeight: 780,
          color: theme.textPrimary,
        }}
      >
        {currentLabel}
      </span>
    </div>
  );
}

export function SettingsBadgePill({
  icon,
  children,
  height = 21,
  fontSize = 11.4,
  fontWeight = 680,
  color,
  monospace = false,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  height?: number;
  fontSize?: number;
  fontWeight?: number;
  color?: string;
  monospace?: boolean;
}) {
  const theme = useTheme();
  return (
    <SurfaceBox
      token={theme.pillControl}
      radius={6}
      style={{ height, flexShrink: 0 }}
      innerStyle={{
        padding: height <= 19 ? "0 6px" : "0 7px",
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        fontSize,
        fontWeight,
        fontFamily: monospace ? "var(--crabui-font-mono)" : undefined,
        color: color ?? theme.textSecondary,
      }}
    >
      {icon}
      <span>{children}</span>
    </SurfaceBox>
  );
}

export function SettingsRowCard({
  icon,
  title,
  description,
  control,
  radius = 14,
  padding = "14px 16px",
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  control: React.ReactNode;
  radius?: number;
  padding?: string;
}) {
  const theme = useTheme();
  return (
    <SurfaceBox
      token={theme.inputWell}
      radius={radius}
      innerStyle={{
        padding,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 14,
        flexWrap: "wrap",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 11,
          minWidth: 0,
          flex: 1,
        }}
      >
        {icon}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              fontSize: 13,
              fontWeight: 730,
              color: theme.textPrimary,
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontSize: 12,
              color: theme.textMuted,
              marginTop: 2,
            }}
          >
            {description}
          </div>
        </div>
      </div>
      {control}
    </SurfaceBox>
  );
}

export function SettingsEntityListRow({
  dataAttr,
  dataVal,
  ariaLabel,
  icon,
  title,
  badges,
  subtitle,
  dimmed = false,
  onClick,
}: {
  dataAttr: string;
  dataVal: string;
  ariaLabel?: string;
  icon: React.ReactNode;
  title: string;
  badges?: React.ReactNode;
  subtitle: string;
  dimmed?: boolean;
  onClick: () => void;
}) {
  const theme = useTheme();
  const [hovered, setHovered] = useState(false);

  return (
    <button
      type="button"
      {...{ [dataAttr]: dataVal }}
      aria-label={ariaLabel ?? title}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onClick}
      style={{
        width: "100%",
        padding: 0,
        cursor: "pointer",
        opacity: dimmed ? 0.7 : 1,
        textAlign: "left",
      }}
    >
      <SurfaceBox
        token={
          hovered
            ? {
                ...theme.inputWell,
                rimStops: solidRim(theme.accentCoral),
                rimWidth: 1.15,
              }
            : theme.inputWell
        }
        radius={14}
        style={{ width: "100%" }}
        innerStyle={{
          padding: "12px 15px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            minWidth: 0,
            flex: 1,
          }}
        >
          {icon}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                flexWrap: "wrap",
              }}
            >
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 740,
                  color: theme.textPrimary,
                }}
              >
                {title}
              </span>
              {badges}
            </div>
            <div
              style={{
                fontSize: 12,
                color: theme.textSecondary,
                marginTop: 3,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {subtitle}
            </div>
          </div>
        </div>

        <CaretRight
          size={15}
          weight="bold"
          color={hovered ? theme.accentCoral : theme.textMuted}
          aria-hidden="true"
          style={{ flexShrink: 0 }}
        />
      </SurfaceBox>
    </button>
  );
}

export function SettingsDetailHeroCard({
  icon,
  title,
  badges,
  description,
  actions,
}: {
  icon: React.ReactNode;
  title: string;
  badges?: React.ReactNode;
  description?: React.ReactNode;
  actions: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <SurfaceBox
      token={theme.inputWell}
      radius={16}
      innerStyle={{
        padding: "16px 18px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        flexWrap: "wrap",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 13,
          minWidth: 0,
          flex: 1,
        }}
      >
        {icon}
        <div style={{ minWidth: 0, flex: 1, textAlign: "left" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span
              style={{
                fontSize: 14.5,
                fontWeight: 780,
                color: theme.textPrimary,
              }}
            >
              {title}
            </span>
            {badges}
          </div>
          {Boolean(description) && (
            <div
              style={{
                fontSize: 12.2,
                lineHeight: 1.5,
                color: theme.textSecondary,
                marginTop: 4,
                textAlign: "left",
              }}
            >
              {description}
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
          flexWrap: "wrap",
        }}
      >
        {actions}
      </div>
    </SurfaceBox>
  );
}
