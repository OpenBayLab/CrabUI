import React, { useEffect, useRef, useState } from "react";
import { useTheme } from "../theme/themeTokens";
import { EASE_FLUID_CSS, interpLiquidInterval } from "../utils/motion";

export interface SwitchProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "onChange" | "children"
  > {
  checked: boolean;
  onChange: (checked: boolean) => void;
  size?: "sm" | "md";
  label?: React.ReactNode;
  [key: `data-${string}`]: string | undefined;
}

export function Switch({
  checked,
  onChange,
  disabled = false,
  size = "md",
  label,
  style,
  onClick,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  ...rest
}: SwitchProps) {
  const theme = useTheme();

  const isSmall = size === "sm";
  const trackWidth = isSmall ? 32 : 38;
  const trackHeight = isSmall ? 18 : 22;
  const knobSize = isSmall ? 14 : 18;
  const inset = 2;
  const travel = trackWidth - knobSize - inset * 2;
  const pressStretch = isSmall ? 3 : 3.8;
  const flightStretch = isSmall ? 5.5 : 7;

  const restingStart = checked ? travel : 0;
  const restingEnd = restingStart + knobSize;

  const liveIntervalRef = useRef<{ start: number; end: number }>({
    start: restingStart,
    end: restingEnd,
  });
  const prevCheckedRef = useRef<boolean>(checked);
  const prevSizeRef = useRef<"sm" | "md">(size);
  const rafRef = useRef<number | null>(null);

  const [knobInterval, setKnobInterval] = useState<{
    start: number;
    end: number;
  }>(liveIntervalRef.current);

  const animateIntervalTo = (
    toStart: number,
    toEnd: number,
    durationMs: number,
    extraStretch: number
  ) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const fromStart = liveIntervalRef.current.start;
    const fromEnd = liveIntervalRef.current.end;
    if (
      Math.abs(toStart - fromStart) < 0.2 &&
      Math.abs(toEnd - fromEnd) < 0.2
    ) {
      const snapped = { start: toStart, end: toEnd };
      liveIntervalRef.current = snapped;
      setKnobInterval(snapped);
      return;
    }

    const t0 = performance.now();
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / durationMs);
      const next = interpLiquidInterval(
        fromStart,
        fromEnd,
        toStart,
        toEnd,
        u,
        extraStretch
      );
      liveIntervalRef.current = next;
      setKnobInterval(next);
      if (u < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(step);
  };

  useEffect(() => {
    if (prevSizeRef.current !== size) {
      prevSizeRef.current = size;
      prevCheckedRef.current = checked;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const snapped = { start: restingStart, end: restingEnd };
      liveIntervalRef.current = snapped;
      setKnobInterval(snapped);
      return;
    }

    if (prevCheckedRef.current === checked) return;
    prevCheckedRef.current = checked;
    animateIntervalTo(restingStart, restingEnd, 245, flightStretch);
  }, [checked, flightStretch, restingEnd, restingStart, size]);

  useEffect(
    () => () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    },
    []
  );

  const activeFill = theme.accentCoral;
  const inactiveFill = theme.isDarkText ? "#D7DEE9" : "#2B3140";
  const trackRim = checked
    ? "inset 0 0 0 1px rgba(0, 0, 0, 0.06)"
    : theme.isDarkText
      ? "inset 0 0 0 1px rgba(20, 28, 44, 0.13)"
      : "inset 0 0 0 1px rgba(255, 255, 255, 0.15)";

  const knobX = knobInterval.start;
  const knobW = Math.max(knobSize, knobInterval.end - knobInterval.start);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onPointerDown={(e) => {
        onPointerDown?.(e);
        if (disabled || e.button !== 0) return;
        if (checked) {
          animateIntervalTo(travel - pressStretch, travel + knobSize, 130, 0);
        } else {
          animateIntervalTo(0, knobSize + pressStretch, 130, 0);
        }
      }}
      onPointerUp={(e) => {
        onPointerUp?.(e);
      }}
      onPointerLeave={(e) => {
        onPointerLeave?.(e);
        if (disabled) return;
        const targetStart = prevCheckedRef.current ? travel : 0;
        const targetEnd = targetStart + knobSize;
        if (
          rafRef.current === null &&
          (Math.abs(liveIntervalRef.current.start - targetStart) > 0.25 ||
            Math.abs(liveIntervalRef.current.end - targetEnd) > 0.25)
        ) {
          animateIntervalTo(targetStart, targetEnd, 160, 0);
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
        if (!disabled) {
          onChange(!checked);
        }
      }}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: isSmall ? 6 : 7,
        padding: 0,
        border: "none",
        background: "transparent",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 1,
        flexShrink: 0,
        userSelect: "none",
        ...style,
      }}
      {...rest}
    >
      {label && (
        <span
          style={{
            display: "block",
            fontSize: 12,
            fontWeight: checked ? 730 : 660,
            color: checked ? theme.textPrimary : theme.textSecondary,
            transition: `color 190ms ${EASE_FLUID_CSS}`,
            whiteSpace: "nowrap",
            lineHeight: 1,
            transform: "translateY(1px)",
          }}
        >
          {label}
        </span>
      )}

      <span
        aria-hidden="true"
        style={{
          position: "relative",
          width: trackWidth,
          height: trackHeight,
          borderRadius: 9999,
          background: checked ? activeFill : inactiveFill,
          boxShadow: trackRim,
          transition: `background-color 230ms ${EASE_FLUID_CSS}, box-shadow 230ms ${EASE_FLUID_CSS}`,
          display: "inline-block",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: "absolute",
            top: inset,
            left: inset,
            width: knobW,
            height: knobSize,
            transform: `translate3d(${knobX}px, 0, 0)`,
            borderRadius: 9999,
            background: "#FFFFFF",
            boxShadow:
              "0 1px 2.5px rgba(0, 0, 0, 0.22), 0 0 0.5px rgba(0, 0, 0, 0.14)",
            willChange: "transform, width",
          }}
        />
      </span>
    </button>
  );
}
