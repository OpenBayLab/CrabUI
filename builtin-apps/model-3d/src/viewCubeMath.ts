import type React from "react";
import { beginWindowPointerDrag } from "@crabui/ui";

export interface ViewCubeFaceSpec {
  id: string;
  label: string;
  nameZh: string;
  nameEn: string;
  corners: Array<[number, number, number]>;
  normal: [number, number, number];
  fillLight: string;
  fillDark: string;
  textColor: string;
  targetYaw: number;
  targetPitch: number;
}

export interface GizmoAxisSpec {
  id: string;
  label: string;
  nameZh: string;
  nameEn: string;
  dir: [number, number, number];
  color: string;
  targetYaw: number;
  targetPitch: number;
}

const GIZMO_FACES: ViewCubeFaceSpec[] = [
  {
    id: "pos-x",
    label: "X",
    nameZh: "+X 右视图",
    nameEn: "+X Right View",
    corners: [
      [1, -1, -1],
      [1, -1, 1],
      [1, 1, 1],
      [1, 1, -1],
    ],
    normal: [1, 0, 0],
    fillLight: "#FFE4DE",
    fillDark: "#4C221D",
    textColor: "#FF4D2D",
    targetYaw: Math.PI / 2,
    targetPitch: 0.1,
  },
  {
    id: "neg-x",
    label: "-X",
    nameZh: "-X 左视图",
    nameEn: "-X Left View",
    corners: [
      [-1, -1, 1],
      [-1, -1, -1],
      [-1, 1, -1],
      [-1, 1, 1],
    ],
    normal: [-1, 0, 0],
    fillLight: "#F1F5F9",
    fillDark: "#272E3D",
    textColor: "#FB7185",
    targetYaw: -Math.PI / 2,
    targetPitch: 0.1,
  },
  {
    id: "pos-y",
    label: "Y",
    nameZh: "+Y 顶视图",
    nameEn: "+Y Top View",
    corners: [
      [-1, 1, -1],
      [1, 1, -1],
      [1, 1, 1],
      [-1, 1, 1],
    ],
    normal: [0, 1, 0],
    fillLight: "#DCFCE7",
    fillDark: "#183A2C",
    textColor: "#10B981",
    targetYaw: 0,
    targetPitch: 1.32,
  },
  {
    id: "neg-y",
    label: "-Y",
    nameZh: "-Y 底视图",
    nameEn: "-Y Bottom View",
    corners: [
      [-1, -1, 1],
      [1, -1, 1],
      [1, -1, -1],
      [-1, -1, -1],
    ],
    normal: [0, -1, 0],
    fillLight: "#E2E8F0",
    fillDark: "#202634",
    textColor: "#34D399",
    targetYaw: 0,
    targetPitch: -1.24,
  },
  {
    id: "pos-z",
    label: "Z",
    nameZh: "+Z 前视图",
    nameEn: "+Z Front View",
    corners: [
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
    ],
    normal: [0, 0, 1],
    fillLight: "#DBEAFE",
    fillDark: "#1D2F52",
    textColor: "#3B82F6",
    targetYaw: 0,
    targetPitch: 0.12,
  },
  {
    id: "neg-z",
    label: "-Z",
    nameZh: "-Z 后视图",
    nameEn: "-Z Back View",
    corners: [
      [1, -1, -1],
      [-1, -1, -1],
      [-1, 1, -1],
      [1, 1, -1],
    ],
    normal: [0, 0, -1],
    fillLight: "#E8EEF7",
    fillDark: "#242B3B",
    textColor: "#60A5FA",
    targetYaw: Math.PI,
    targetPitch: 0.12,
  },
];

const GIZMO_AXES: GizmoAxisSpec[] = [
  {
    id: "axis-x",
    label: "X",
    nameZh: "X 轴向正交视角",
    nameEn: "X Axis View",
    dir: [2.15, 0, 0],
    color: "#FF4D2D",
    targetYaw: Math.PI / 2,
    targetPitch: 0.1,
  },
  {
    id: "axis-y",
    label: "Y",
    nameZh: "Y 轴向俯视视角",
    nameEn: "Y Axis View",
    dir: [0, 2.15, 0],
    color: "#10B981",
    targetYaw: 0,
    targetPitch: 1.32,
  },
  {
    id: "axis-z",
    label: "Z",
    nameZh: "Z 轴向正视视角",
    nameEn: "Z Axis View",
    dir: [0, 0, 2.15],
    color: "#3B82F6",
    targetYaw: 0,
    targetPitch: 0.12,
  },
];

export function clampPitch(pitch: number): number {
  return Math.max(-1.35, Math.min(1.38, pitch));
}

export function beginOrbitDrag(
  e: React.PointerEvent<HTMLElement>,
  {
    startYaw,
    startPitch,
    yawSpeed = 0.0095,
    pitchSpeed = 0.0085,
    threshold = 0,
    movedRef,
    onMoveStart,
    onOrbitChange,
  }: {
    startYaw: number;
    startPitch: number;
    yawSpeed?: number;
    pitchSpeed?: number;
    threshold?: number;
    movedRef?: { current: boolean };
    onMoveStart?: () => void;
    onOrbitChange: (nextYaw: number, nextPitch: number) => void;
  }
): void {
  if (e.button !== 0) return;
  if (movedRef) movedRef.current = false;
  const startX = e.clientX;
  const startY = e.clientY;
  let crossed = false;

  beginWindowPointerDrag(e, {
    onMove: (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const dist = Math.hypot(dx, dy);
      if (threshold > 0 && !crossed && dist < threshold) return;
      if (!crossed && dist >= Math.max(threshold, 3.5)) {
        crossed = true;
        if (movedRef) movedRef.current = true;
        onMoveStart?.();
      }
      onOrbitChange(
        startYaw + dx * yawSpeed,
        clampPitch(startPitch + dy * pitchSpeed)
      );
    },
    onEnd: () => {
      if (movedRef) {
        window.setTimeout(() => {
          movedRef.current = false;
        }, 40);
      }
    },
  });
}

function createEulerProjector(
  yaw: number,
  pitch: number,
  centerX: number,
  centerY: number,
  scale: number
) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const project = (x: number, y: number, z: number) => {
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    const ry = y * cp - rz * sp;
    const depth = y * sp + rz * cp;
    return {
      sx: centerX + rx * scale,
      sy: centerY - ry * scale,
      depth,
    };
  };

  const normalDepth = (nx: number, ny: number, nz: number) => {
    const rnz = nx * sy + nz * cy;
    return ny * sp + rnz * cp;
  };

  return { project, normalDepth };
}

export function buildGizmoGeometry(yaw: number, pitch: number) {
  const { project, normalDepth } = createEulerProjector(yaw, pitch, 62, 62, 19);

  const visibleFaces = GIZMO_FACES.map((face) => {
    const [nx, ny, nz] = face.normal;
    const nDepth = normalDepth(nx, ny, nz);
    const pts = face.corners.map(([x, y, z]) => project(x, y, z));
    const avgDepth = pts.reduce((acc, p) => acc + p.depth, 0) / pts.length;
    const center = {
      x: pts.reduce((acc, p) => acc + p.sx, 0) / pts.length,
      y: pts.reduce((acc, p) => acc + p.sy, 0) / pts.length,
    };
    return {
      face,
      nDepth,
      avgDepth,
      pointsStr: pts.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(" "),
      center,
    };
  })
    .filter((item) => item.nDepth > -0.02)
    .sort((a, b) => a.avgDepth - b.avgDepth);

  const origin = project(0, 0, 0);
  const axes = GIZMO_AXES.map((ax) => {
    const tip = project(ax.dir[0], ax.dir[1], ax.dir[2]);
    return { ax, origin, tip };
  }).sort((a, b) => a.tip.depth - b.tip.depth);

  return { visibleFaces, axes };
}

export function buildDescendantGroupIdMap<
  T extends { id: string; parentGroupId: string | null },
>(groups: readonly T[]): Map<string, Set<string>> {
  const childrenByParent = new Map<string, string[]>();
  for (const g of groups) {
    if (g.parentGroupId) {
      const list = childrenByParent.get(g.parentGroupId) ?? [];
      list.push(g.id);
      childrenByParent.set(g.parentGroupId, list);
    }
  }
  const collect = (gid: string): Set<string> => {
    const out = new Set<string>([gid]);
    for (const childId of childrenByParent.get(gid) ?? []) {
      for (const sub of collect(childId)) out.add(sub);
    }
    return out;
  };
  const res = new Map<string, Set<string>>();
  for (const g of groups) {
    res.set(g.id, collect(g.id));
  }
  return res;
}
