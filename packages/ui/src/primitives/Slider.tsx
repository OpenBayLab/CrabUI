import React, { useRef } from "react";
import { useTheme } from "../theme/themeTokens";
import { Superellipse } from "./Superellipse";

export interface SliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  size?: "sm" | "md";
  tone?: "accent" | "neutral";
  onChange: (value: number) => void;
  width?: number | string;
  ariaLabel?: string;
  valueText?: string;
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  size = "md",
  tone = "accent",
  onChange,
  width = 120,
  ariaLabel,
  valueText,
}: SliderProps) {
  const theme = useTheme();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const ratio = Math.max(0, Math.min(1, (value - min) / (max - min || 1)));
  const isSmall = size === "sm";
  const isNeutral = tone === "neutral";
  const trackHeight = isSmall ? 4.5 : 6;
  const thumbSize = isSmall ? 12.5 : 15;
  const fillBg = isNeutral
    ? theme.isDarkText
      ? "#475569"
      : "#94A3B8"
    : theme.accentCoral;
  const thumbBorder = isNeutral
    ? theme.isDarkText
      ? "#94A3B8"
      : "#475569"
    : theme.accentCoral;

  const snapValue = (raw: number) => {
    const s = step > 0 ? step : 1;
    const snapped = Math.round((raw - min) / s) * s + min;
    return Math.max(min, Math.min(max, Number(snapped.toFixed(4))));
  };

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const r = Math.max(
      0,
      Math.min(1, (clientX - rect.left) / (rect.width || 1))
    );
    onChange(snapValue(min + r * (max - min)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return;
    updateFromClientX(e.clientX);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const baseStep = step > 0 ? step : 1;
    const delta = e.shiftKey ? baseStep * 10 : baseStep;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowUp":
        e.preventDefault();
        onChange(snapValue(value + delta));
        break;
      case "ArrowLeft":
      case "ArrowDown":
        e.preventDefault();
        onChange(snapValue(value - delta));
        break;
      case "PageUp":
        e.preventDefault();
        onChange(snapValue(value + baseStep * 10));
        break;
      case "PageDown":
        e.preventDefault();
        onChange(snapValue(value - baseStep * 10));
        break;
      case "Home":
        e.preventDefault();
        onChange(min);
        break;
      case "End":
        e.preventDefault();
        onChange(max);
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText ?? `${value}%`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onKeyDown={handleKeyDown}
      style={{
        position: "relative",
        width,
        height: isSmall ? 18 : 22,
        display: "flex",
        alignItems: "center",
        cursor: "pointer",
      }}
    >
      <Superellipse
        radius={isSmall ? 2.5 : 3}
        fill={theme.tabRail.fill}
        rim={false}
        style={{ width: "100%", height: trackHeight }}
      >
        <div
          style={{
            width: `${ratio * 100}%`,
            height: "100%",
            background: fillBg,
          }}
        />
      </Superellipse>

      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          left: `calc(${ratio * 100}% - ${thumbSize / 2}px)`,
          width: thumbSize,
          height: thumbSize,
          borderRadius: "50%",
          background: "#FFFFFF",
          border: `${isNeutral ? 1.1 : 2}px solid ${thumbBorder}`,
          zIndex: 3,
          pointerEvents: "none",
        }}
      />
    </div>
  );
}
