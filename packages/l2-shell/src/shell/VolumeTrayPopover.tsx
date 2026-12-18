import { Slider, SurfaceBox, useTheme } from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

export function VolumeTrayPopover() {
  const theme = useTheme();
  const { t } = useI18n();
  const { volume, setVolume } = useShellStore();
  const label = t("系统输出音量", "Output Volume");

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={label}
      style={{
        position: "absolute",
        top: "calc(100% + 8px)",
        right: 76,
        zIndex: 880,
      }}
    >
      <SurfaceBox
        token={theme.popoverSurface}
        radius={14}
        style={{ width: 204 }}
        innerStyle={{
          padding: "12px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: 12,
            fontWeight: 680,
            color: theme.textPrimary,
          }}
        >
          <span>{label}</span>
          <span>{volume}%</span>
        </div>
        <Slider
          ariaLabel={label}
          value={volume}
          min={0}
          max={100}
          onChange={setVolume}
          width="100%"
        />
      </SurfaceBox>
    </div>
  );
}
