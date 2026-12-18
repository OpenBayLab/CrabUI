import React, { useMemo } from "react";
import { FastForward, Pause, Play, Rewind } from "@phosphor-icons/react";
import { ArtifactToolbar, ToolbarDivider } from "../primitives/ArtifactToolbar";
import { CircleButton } from "../primitives/Circle";
import { SurfaceBox } from "../primitives/Superellipse";
import { Switch } from "../primitives/Switch";
import { useTheme } from "../theme/themeTokens";
import type { LocaleId } from "../utils/presets";

export interface VibeTimeRange {
  startSec: number;
  endSec: number;
}

export function formatMediaTime(sec: number, showTenths = true): string {
  const safe = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const wholeSec = Math.floor(rem);
  const mm = String(mins).padStart(2, "0");
  const ss = String(wholeSec).padStart(2, "0");
  if (!showTenths) {
    return `${mm}:${ss}`;
  }
  const tenths = Math.min(9, Math.floor((rem - wholeSec) * 10 + 1e-6));
  return `${mm}:${ss}.${tenths}`;
}

export function MediaTransportToolbar({
  currentTime,
  durationSec,
  isPlaying,
  speedLabel,
  loop,
  locale = "zh-CN",
  onTogglePlay,
  onStepBackward,
  onStepForward,
  onCycleSpeed,
  onToggleLoop,
  rightExtra,
  dataPrefix,
}: {
  currentTime: number;
  durationSec: number;
  isPlaying: boolean;
  speedLabel: string;
  loop: boolean;
  locale?: LocaleId;
  onTogglePlay: () => void;
  onStepBackward: () => void;
  onStepForward: () => void;
  onCycleSpeed: () => void;
  onToggleLoop: (next: boolean) => void;
  rightExtra?: React.ReactNode;
  dataPrefix: "video" | "audio";
}) {
  const theme = useTheme();
  const isEn = locale === "en-US";
  const backLabel = isEn ? "Back 5s" : "快退 5 秒";
  const playLabel = isPlaying
    ? isEn
      ? "Pause"
      : "暂停"
    : isEn
      ? "Play"
      : "播放";
  const fwdLabel = isEn ? "Forward 5s" : "快进 5 秒";
  const speedTitle = isEn ? "Cycle Playback Speed" : "切换播放倍速";
  const loopLabel = isEn ? "Loop" : "循环播放";

  return (
    <ArtifactToolbar
      left={
        <>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <CircleButton
              size={24}
              fill={theme.pillControl.fill}
              borderColor={theme.pillControl.rimStops.mid}
              title={backLabel}
              aria-label={backLabel}
              onClick={onStepBackward}
              style={{ color: theme.textPrimary }}
            >
              <Rewind size={11} weight="fill" aria-hidden="true" />
            </CircleButton>

            <CircleButton
              {...{ [`data-${dataPrefix}-play-btn`]: "true" }}
              size={26}
              fill={theme.primaryAction.fill}
              borderColor={theme.primaryAction.rimStops.mid}
              title={playLabel}
              aria-label={playLabel}
              onClick={onTogglePlay}
              style={{ color: theme.primaryActionText }}
            >
              {isPlaying ? (
                <Pause size={12} weight="fill" aria-hidden="true" />
              ) : (
                <Play size={12} weight="fill" aria-hidden="true" />
              )}
            </CircleButton>

            <CircleButton
              size={24}
              fill={theme.pillControl.fill}
              borderColor={theme.pillControl.rimStops.mid}
              title={fwdLabel}
              aria-label={fwdLabel}
              onClick={onStepForward}
              style={{ color: theme.textPrimary }}
            >
              <FastForward size={11} weight="fill" aria-hidden="true" />
            </CircleButton>
          </div>

          <SurfaceBox
            {...{ [`data-${dataPrefix}-timecode`]: "true" }}
            token={theme.pillControl}
            radius={7.5}
            style={{ height: 24, flexShrink: 0 }}
            innerStyle={{
              padding: "0 9px",
              display: "inline-flex",
              alignItems: "center",
              fontSize: 12,
              fontWeight: 730,
              color: theme.textPrimary,
              fontFamily: "var(--crabui-font-mono)",
            }}
          >
            {formatMediaTime(currentTime)} / {formatMediaTime(durationSec, false)}
          </SurfaceBox>
        </>
      }
      right={
        <>
          {rightExtra && (
            <>
              {rightExtra}
              <ToolbarDivider />
            </>
          )}

          <button
            type="button"
            {...{ [`data-${dataPrefix}-speed-btn`]: "true" }}
            title={speedTitle}
            aria-label={`${speedTitle} (${speedLabel})`}
            onClick={onCycleSpeed}
            style={{
              height: 24,
              padding: 0,
              border: "none",
              background: "transparent",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <SurfaceBox
              token={theme.pillControl}
              radius={7.5}
              style={{ height: "100%" }}
              innerStyle={{
                padding: "0 8px",
                display: "inline-flex",
                alignItems: "center",
                fontSize: 12,
                fontWeight: 740,
                color: theme.textPrimary,
                fontFamily: "var(--crabui-font-mono)",
              }}
            >
              {speedLabel}
            </SurfaceBox>
          </button>

          <ToolbarDivider />

          <Switch
            {...{ [`data-${dataPrefix}-loop-toggle`]: "true" }}
            size="sm"
            label={loopLabel}
            checked={loop}
            onChange={onToggleLoop}
          />
        </>
      }
    />
  );
}

export function MediaEnvelopeTrack({
  trackRef,
  samples,
  durationSec,
  currentTime,
  activeTimeRange,
  vibeActive,
  height,
  rulerSteps,
  playheadColor,
  playedBarColor,
  symmetricWaveform = false,
  highlightBorderWhenVibe = false,
  showSpanInBadge = false,
  trackDataAttr,
  selectionDataAttr,
  badgeDataAttr,
  ariaLabel,
  onPointerDown,
}: {
  trackRef: React.RefObject<HTMLDivElement>;
  samples?: number[];
  durationSec: number;
  currentTime: number;
  activeTimeRange: VibeTimeRange | null;
  vibeActive: boolean;
  height: number;
  rulerSteps: number;
  playheadColor: string;
  playedBarColor: string;
  symmetricWaveform?: boolean;
  highlightBorderWhenVibe?: boolean;
  showSpanInBadge?: boolean;
  trackDataAttr: string;
  selectionDataAttr: string;
  badgeDataAttr?: string;
  ariaLabel?: string;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const theme = useTheme();
  const safeDur = Math.max(0.01, durationSec);
  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDur) * 100));

  const rulerTicks = useMemo(
    () =>
      Array.from({ length: rulerSteps + 1 }, (_, i) =>
        formatMediaTime((safeDur / rulerSteps) * i, false)
      ),
    [rulerSteps, safeDur]
  );

  const unplayedColor = theme.isDarkText ? "#CBD5E1" : "#334155";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: symmetricWaveform ? 10 : 5,
      }}
    >
      <div
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDur)}
        aria-valuenow={Math.round(currentTime)}
        {...{ [trackDataAttr]: "true" }}
        ref={trackRef}
        onPointerDown={onPointerDown}
        style={{
          position: "relative",
          height,
          background: theme.inputWell.fill,
          border: `1px solid ${
            highlightBorderWhenVibe && (activeTimeRange || vibeActive)
              ? theme.accentCoral
              : theme.divider
          }`,
          cursor: vibeActive ? "ew-resize" : "pointer",
          userSelect: "none",
          overflow: "hidden",
        }}
      >
        {symmetricWaveform && (
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: "50%",
              height: 1,
              background: theme.divider,
              pointerEvents: "none",
            }}
          />
        )}

        {samples ? (
          <div
            style={{
              position: "absolute",
              left: symmetricWaveform ? 12 : 6,
              right: symmetricWaveform ? 12 : 6,
              top: symmetricWaveform ? 16 : 6,
              bottom: symmetricWaveform ? 16 : 5,
              display: "flex",
              alignItems: symmetricWaveform ? "center" : "flex-end",
              gap: symmetricWaveform ? 2.5 : 2,
              pointerEvents: "none",
            }}
          >
            {samples.map((amp, i) => {
              const barSec = ((i + 0.5) / samples.length) * safeDur;
              const inRange =
                activeTimeRange !== null &&
                barSec >= activeTimeRange.startSec &&
                barSec <= activeTimeRange.endSec;
              const played = barSec <= currentTime;
              const pctHeight = symmetricWaveform
                ? Math.max(8, Math.round(amp * 92))
                : Math.round(amp * 100);

              return (
                <div
                  key={i}
                  style={{
                    flex: 1,
                    height: `${pctHeight}%`,
                    background: inRange
                      ? theme.accentCoral
                      : played
                        ? playedBarColor
                        : unplayedColor,
                  }}
                />
              );
            })}
          </div>
        ) : (
          <div
            style={{
              position: "absolute",
              left: 10,
              right: 10,
              top: "50%",
              height: 6,
              transform: "translateY(-50%)",
              borderRadius: 999,
              background: unplayedColor,
              overflow: "hidden",
              pointerEvents: "none",
            }}
          >
            <div
              style={{
                width: `${playheadPct}%`,
                height: "100%",
                background: playedBarColor,
              }}
            />
          </div>
        )}

        {activeTimeRange && (
          <div
            {...{ [selectionDataAttr]: "true" }}
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: `${(activeTimeRange.startSec / safeDur) * 100}%`,
              width: `${Math.max(
                0.8,
                ((activeTimeRange.endSec - activeTimeRange.startSec) / safeDur) *
                  100
              )}%`,
              background: symmetricWaveform
                ? "rgba(255, 77, 45, 0.18)"
                : "rgba(255, 77, 45, 0.2)",
              borderLeft: `2.5px solid ${theme.accentCoral}`,
              borderRight: `2.5px solid ${theme.accentCoral}`,
              pointerEvents: "none",
            }}
          >
            <span
              {...(badgeDataAttr ? { [badgeDataAttr]: "true" } : {})}
              style={{
                position: "absolute",
                top: symmetricWaveform ? 8 : 3,
                left: 5,
                background: theme.accentCoral,
                color: "#FFFFFF",
                fontSize: 12,
                fontWeight: 780,
                padding: symmetricWaveform ? "1px 6px" : "0 5px",
                whiteSpace: "nowrap",
                fontFamily: "var(--crabui-font-mono)",
              }}
            >
              {formatMediaTime(activeTimeRange.startSec)} ~{" "}
              {formatMediaTime(activeTimeRange.endSec)}
              {showSpanInBadge
                ? ` (${(
                    activeTimeRange.endSec - activeTimeRange.startSec
                  ).toFixed(1)}s)`
                : ""}
            </span>
          </div>
        )}

        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${playheadPct}%`,
            width: 2,
            background: playheadColor,
            pointerEvents: "none",
          }}
        />
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 12,
          color: theme.textMuted,
          fontFamily: "var(--crabui-font-mono)",
        }}
      >
        {rulerTicks.map((tick, idx) => (
          <span key={idx}>{tick}</span>
        ))}
      </div>
    </div>
  );
}
