import React, { forwardRef, useState } from "react";
import { useTheme } from "../theme/themeTokens";
import { Superellipse, SurfaceBox } from "./Superellipse";

export interface ButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "style"> {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "sm" | "md" | "lg";
  fullWidth?: boolean;
  icon?: React.ReactNode;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    fullWidth = false,
    disabled = false,
    icon,
    onClick,
    style,
    children,
    type = "button",
    ...rest
  },
  ref
) {
  const theme = useTheme();
  const [hovered, setHovered] = useState(false);

  const height = size === "lg" ? 38 : size === "md" ? 32 : 26;
  const radius =
    size === "lg"
      ? theme.radii.barButton
      : size === "md"
        ? theme.radii.toolbarButton
        : theme.radii.compactChip;
  const fontSize = size === "lg" ? 13 : 12;
  const padX =
    variant === "ghost"
      ? size === "lg"
        ? 12
        : size === "md"
          ? 10
          : 8
      : size === "lg"
        ? 15
        : size === "md"
          ? 13
          : 10;

  const token =
    variant === "primary"
      ? theme.primaryAction
      : variant === "danger"
        ? theme.dangerAction
        : theme.pillControl;

  const textColor =
    variant === "primary"
      ? theme.primaryActionText
      : variant === "danger"
        ? theme.dangerText
        : theme.textPrimary;

  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={disabled ? undefined : onClick}
      style={{
        height,
        width: fullWidth ? "100%" : undefined,
        display: fullWidth ? "block" : "inline-block",
        padding: 0,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 1,
        ...style,
      }}
      {...rest}
    >
      {variant === "ghost" ? (
        <Superellipse
          radius={radius}
          fill={hovered && !disabled ? theme.hoverBg : "transparent"}
          rim={false}
          style={{ width: "100%", height: "100%" }}
          innerStyle={{
            padding: `0 ${padX}px`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            color: hovered ? theme.textPrimary : theme.textSecondary,
            fontSize,
            fontWeight: 620,
            whiteSpace: "nowrap",
          }}
        >
          {icon}
          {children && <span>{children}</span>}
        </Superellipse>
      ) : (
        <SurfaceBox
          token={token}
          radius={radius}
          style={{ width: "100%", height: "100%" }}
          innerStyle={{
            padding: `0 ${padX}px`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            color: textColor,
            fontSize,
            fontWeight: variant === "primary" ? 700 : 650,
            whiteSpace: "nowrap",
          }}
        >
          {icon}
          {children && <span>{children}</span>}
        </SurfaceBox>
      )}
    </button>
  );
});
