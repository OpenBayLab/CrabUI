import { solidRim, useTheme } from "../theme/themeTokens";
import { SurfaceBox } from "./Superellipse";

export function KeycapBadge({
  label,
  size = "md",
  tone = "neutral",
}: {
  label: string;
  size?: "sm" | "md";
  tone?: "neutral" | "accent" | "coral-solid" | "danger";
}) {
  const theme = useTheme();
  const isSm = size === "sm";

  const token =
    tone === "coral-solid"
      ? {
          fill: theme.accentCoral,
          rimStops: solidRim(theme.accentCoral),
          rimWidth: 1,
        }
      : theme.tabActive;

  const textColor =
    tone === "coral-solid"
      ? "#FFFFFF"
      : tone === "accent"
        ? theme.accentCoral
        : tone === "danger"
          ? theme.dangerText
          : theme.textPrimary;

  return (
    <SurfaceBox
      aria-hidden="true"
      token={token}
      radius={isSm ? 5 : 6}
      style={{
        height: isSm ? 21 : 23,
        minWidth: isSm ? 21 : 23,
        flexShrink: 0,
      }}
      innerStyle={{
        padding: isSm ? "0 6px" : "0 7px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 12,
        fontWeight: 800,
        fontFamily: "var(--crabui-font-mono)",
        color: textColor,
      }}
    >
      {label}
    </SurfaceBox>
  );
}
