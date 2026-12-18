import React, { forwardRef } from "react";

export interface CircleButtonProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "children" | "style"
  > {
  size: number;
  fill?: string;
  borderColor?: string;
  borderWidth?: number;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

export const CircleButton = forwardRef<HTMLButtonElement, CircleButtonProps>(
  function CircleButton(
    {
      size,
      fill = "transparent",
      borderColor,
      borderWidth = 1,
      style,
      children,
      type = "button",
      ...buttonProps
    },
    ref
  ) {
    return (
      <button
        ref={ref}
        type={type}
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          background: fill,
          border: borderColor ? `${borderWidth}px solid ${borderColor}` : "none",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          padding: 0,
          cursor: buttonProps.disabled
            ? "not-allowed"
            : buttonProps.onClick
              ? "pointer"
              : "default",
          ...style,
        }}
        {...buttonProps}
      >
        {children}
      </button>
    );
  }
);

export function CircleDot({
  size,
  fill,
  style,
}: {
  size: number;
  fill: string;
  style?: React.CSSProperties;
}) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: fill,
        display: "inline-block",
        flexShrink: 0,
        ...style,
      }}
    />
  );
}
