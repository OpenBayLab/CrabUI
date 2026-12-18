import React, { useMemo, useRef } from "react";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import { Button, useTheme, type LocaleId } from "@crabui/ui";
import { beginOrbitDrag, buildGizmoGeometry } from "./viewCubeMath";

export function ViewCubeGizmo({
  yaw,
  pitch,
  locale = "zh-CN",
  onOrbitChange,
  onResetIsometric,
}: {
  yaw: number;
  pitch: number;
  locale?: LocaleId;
  onOrbitChange: (nextYaw: number, nextPitch: number) => void;
  onResetIsometric: () => void;
}) {
  const theme = useTheme();
  const isEn = locale === "en-US";
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const gizmoDraggedRef = useRef(false);

  const gizmoGeometry = useMemo(
    () => buildGizmoGeometry(yaw, pitch),
    [pitch, yaw]
  );

  const snapCameraDirection = (targetYaw: number, targetPitch: number) => {
    if (gizmoDraggedRef.current) return;
    onOrbitChange(targetYaw, targetPitch);
  };

  const beginGizmoDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    beginOrbitDrag(e, {
      startYaw: yaw,
      startPitch: pitch,
      yawSpeed: -0.02,
      pitchSpeed: 0.018,
      threshold: 3.5,
      movedRef: gizmoDraggedRef,
      onOrbitChange,
    });
  };

  return (
    <div
      role="region"
      aria-label={t("三维视图立方体导航器", "3D ViewCube Gizmo")}
      style={{
        position: "absolute",
        top: 12,
        right: 12,
        width: 124,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 6,
        zIndex: 5,
        pointerEvents: "none",
      }}
    >
      <div
        data-xyz-viewcube="true"
        onPointerDown={beginGizmoDrag}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (!gizmoDraggedRef.current) {
            onResetIsometric();
          }
        }}
        title={t(
          "点选轴向/立方体面切换视角 · 拖拽旋转 · 双击恢复轴测",
          "Click axis or cube face to snap view · Drag to orbit · Double-click for isometric"
        )}
        style={{
          width: 124,
          height: 124,
          cursor: "grab",
          pointerEvents: "auto",
        }}
      >
        <svg
          width={124}
          height={124}
          viewBox="0 0 124 124"
          style={{ display: "block" }}
        >
          <circle
            cx="62"
            cy="62"
            r="56"
            fill={
              theme.isDarkText
                ? "rgba(255, 255, 255, 0.72)"
                : "rgba(24, 28, 38, 0.76)"
            }
            stroke={theme.divider}
            strokeWidth="1.1"
          />

          {gizmoGeometry.axes.map(({ ax, origin, tip }) => (
            <line
              key={`line-${ax.id}`}
              x1={origin.sx}
              y1={origin.sy}
              x2={tip.sx}
              y2={tip.sy}
              stroke={ax.color}
              strokeWidth="2"
              strokeOpacity="0.72"
              aria-hidden="true"
            />
          ))}

          {gizmoGeometry.visibleFaces.map(({ face, pointsStr, center }) => {
            const faceLabel = t(
              `切换至 ${face.nameZh}`,
              `Snap to ${face.nameEn}`
            );
            return (
              <g
                key={face.id}
                role="button"
                tabIndex={0}
                aria-label={faceLabel}
                data-viewcube-face={face.id}
                onClick={(e) => {
                  e.stopPropagation();
                  snapCameraDirection(face.targetYaw, face.targetPitch);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onOrbitChange(face.targetYaw, face.targetPitch);
                  }
                }}
                style={{ cursor: "pointer" }}
              >
                <polygon
                  points={pointsStr}
                  fill={theme.isDarkText ? face.fillLight : face.fillDark}
                  stroke={
                    theme.isDarkText
                      ? "rgba(30, 41, 59, 0.36)"
                      : "rgba(255, 255, 255, 0.34)"
                  }
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
                {face.label.startsWith("-") && (
                  <text
                    x={center.x}
                    y={center.y + 4.1}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="800"
                    fill={face.textColor}
                    aria-hidden="true"
                    style={{ pointerEvents: "none" }}
                  >
                    {face.label}
                  </text>
                )}
              </g>
            );
          })}

          {gizmoGeometry.axes.map(({ ax, tip }) => {
            const axisLabel = t(`切换至 ${ax.nameZh}`, `Snap to ${ax.nameEn}`);
            return (
              <g
                key={`cap-${ax.id}`}
                role="button"
                tabIndex={0}
                aria-label={axisLabel}
                data-viewcube-axis={ax.label}
                onClick={(e) => {
                  e.stopPropagation();
                  snapCameraDirection(ax.targetYaw, ax.targetPitch);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onOrbitChange(ax.targetYaw, ax.targetPitch);
                  }
                }}
                style={{ cursor: "pointer" }}
              >
                <circle
                  cx={tip.sx}
                  cy={tip.sy}
                  r="10.8"
                  fill={ax.color}
                  stroke={theme.isDarkText ? "#FFFFFF" : "#181C26"}
                  strokeWidth="1.5"
                />
                <text
                  x={tip.sx}
                  y={tip.sy + 4.2}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="900"
                  fill="#FFFFFF"
                  aria-hidden="true"
                  style={{ pointerEvents: "none" }}
                >
                  {ax.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        style={{ pointerEvents: "auto" }}
      >
        <Button
          data-model3d-reset-view="true"
          size="sm"
          variant="secondary"
          aria-label={t("视图归位", "Reset View")}
          title={t("恢复默认视角与 100% 缩放", "Reset default angle & 100% zoom")}
          icon={
            <ArrowCounterClockwise
              size={12.5}
              weight="bold"
              aria-hidden="true"
            />
          }
          onClick={(e) => {
            e.stopPropagation();
            onResetIsometric();
          }}
        >
          {t("视图归位", "Reset View")}
        </Button>
      </div>
    </div>
  );
}
