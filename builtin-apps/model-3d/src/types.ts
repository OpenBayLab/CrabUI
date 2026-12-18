export type ViewportLayoutMode = "orbit" | "ortho" | "quad";

export type ViewportShadingMode =
  | "lit"
  | "wireframe_overlay"
  | "uv_checker"
  | "skin_weights"
  | "normals_defect";

export type PlaybackSpeedRate = "0.5" | "1.0" | "1.5" | "2.0";

export interface SectionCutSpec {
  axis: "x" | "y" | "z";
  offsetPercent: number;
  flip: boolean;
}

export const NONE_ANIM_ID = "__none__";

export interface WorldBoundingBoxSummary {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
}

export interface MeshTopologySummary {
  isManifold: boolean;
  openEdgeCount: number;
  nonManifoldEdgeCount: number;
  windingConflictCount: number;
  degenerateTriCount: number;
}

export interface SceneTreeGroupNode {
  id: string;
  parentGroupId: string | null;
  name: string;
  nodePath: string;
  badge: "Model" | "Group" | "Socket" | "Armature";
  accent: string;
  operator?: string;
  position: [number, number, number];
  worldPosition: [number, number, number];
}

export interface SceneTreeMeshNode {
  id: string;
  groupId: string | null;
  parentBoneName?: string;
  name: string;
  nodePath: string;
  operator: string;
  triangles: number;
  trianglesLabel: string;
  dimensionsLabel: string;
  isSkinned: boolean;
  isManifold: boolean;
  topology: MeshTopologySummary;
  hasUv: boolean;
  hasVertexColors: boolean;
  hasBaseColorTexture: boolean;
  textureMapNames: string[];
  colorHex: string;
  localPivotWorld: [number, number, number];
  worldBounds: WorldBoundingBoxSummary;
}

export interface SceneTreeJointNode {
  id: string;
  armatureGroupId: string;
  modelGroupId: string | null;
  name: string;
  parentId: string | null;
  parentName: string | null;
  nodePath: string;
  axisConstraint: string;
  weightCoverage: string;
  heatColor: string;
  headWorld: [number, number, number];
  tailWorld: [number, number, number];
}

export interface SceneAnimClipMeta {
  id: string;
  clipName: string;
  modelGroupId: string;
  modelLabel: string;
  durationSec: number;
  fps: number;
  trackCount: number;
  keyframeNormalized: number[];
  isLoop: boolean;
}

export interface HoverDiagnosticItem {
  id: string;
  name: string;
  min_y: number;
  support_y: number;
  hover_gap: number;
  grounded: boolean;
}

export interface AabbOverlapItem {
  node_a: string;
  node_b: string;
  intersection_volume: number;
}

export interface SceneSpatialDiagnostics {
  isManifold: boolean;
  nonManifoldNodes: string[];
  openEdgeTotal: number;
  nonManifoldEdgeTotal: number;
  windingConflictTotal: number;
  degenerateTriTotal: number;
  totalTriangles: number;
  totalTrianglesLabel: string;
  meshCount: number;
  drawCallCount: number;
  missingUvNodes: string[];
  unskinnedNodes: string[];
  groundOffsetY: number;
  boneCount: number;
  dofCount: number;
  boundingBoxMin: [number, number, number];
  boundingBoxMax: [number, number, number];
  boundingBoxSize: [number, number, number];
  boundingBoxLabel: string;
  overlapCount: number;
  overlaps: AabbOverlapItem[];
  maxHoverGap: number;
  isGrounded: boolean;
  hoverItems: HoverDiagnosticItem[];
}

export interface SceneSnapshot {
  revision: number;
  hasScene: boolean;
  activePath: string | null;
  latestMtimeMs: number;
  fileName: string;
  rootLabel: string;
  hasEmbeddedCamera: boolean;
  selectedAnimId: string;
  groups: SceneTreeGroupNode[];
  meshes: SceneTreeMeshNode[];
  joints: SceneTreeJointNode[];
  clips: SceneAnimClipMeta[];
  diagnostics: SceneSpatialDiagnostics;
}
