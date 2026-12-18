import { invoke } from "@crabui/sdk";
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree,
} from "three-mesh-bvh";
import { auditAnimationClips } from "./animationAudit";
import {
  analyzeGeometryTopology,
  computeBoneHeadTailWorld,
  computeBoneSkinCoverageMap,
  computeSkinWeightPreviewColors,
  createNormalsDefectShaderMaterial,
  createSectionHatchTexture,
  createUvCheckerTexture,
  ensureGeometryHasUvs,
  inspectMaterialTextureMaps,
  type AnalyzedMeshTopology,
} from "./meshDiagnostics";
import {
  measurePairwiseSpatialRelation,
  probeCameraSightlineOcclusion,
  probeDirectionalSurfaceRay,
} from "./spatialMeasure";
import {
  NONE_ANIM_ID,
  type AabbOverlapItem,
  type HoverDiagnosticItem,
  type SceneAnimClipMeta,
  type SceneSnapshot,
  type SceneSpatialDiagnostics,
  type SceneTreeGroupNode,
  type SceneTreeJointNode,
  type SceneTreeMeshNode,
  type SectionCutSpec,
  type ViewportLayoutMode,
  type ViewportShadingMode,
  type WorldBoundingBoxSummary,
} from "./types";

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const GROUP_ACCENT_PALETTE = [
  "#3B82F6",
  "#10B981",
  "#FF4D2D",
  "#F59E0B",
  "#8B5CF6",
  "#06B6D4",
  "#64748B",
];

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return buf;
}

function formatNumber(n: number, digits = 2): number {
  return Number(n.toFixed(digits));
}

function formatTrisLabel(tris: number): string {
  return `${tris.toLocaleString("en-US")} Tris`;
}

function formatBoundsDimensions(size: THREE.Vector3): string {
  return `${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} m`;
}

function boxToSummary(box: THREE.Box3): WorldBoundingBoxSummary {
  if (box.isEmpty()) {
    return {
      min: [0, 0, 0],
      max: [0, 0, 0],
      center: [0, 0, 0],
      size: [0, 0, 0],
    };
  }
  const c = box.getCenter(new THREE.Vector3());
  const s = box.getSize(new THREE.Vector3());
  return {
    min: [
      formatNumber(box.min.x, 4),
      formatNumber(box.min.y, 4),
      formatNumber(box.min.z, 4),
    ],
    max: [
      formatNumber(box.max.x, 4),
      formatNumber(box.max.y, 4),
      formatNumber(box.max.z, 4),
    ],
    center: [formatNumber(c.x, 4), formatNumber(c.y, 4), formatNumber(c.z, 4)],
    size: [formatNumber(s.x, 4), formatNumber(s.y, 4), formatNumber(s.z, 4)],
  };
}

function countGeometryTriangles(geom: THREE.BufferGeometry): number {
  const idx = geom.getIndex();
  if (idx) return Math.floor(idx.count / 3);
  const pos = geom.getAttribute("position");
  return pos ? Math.floor(pos.count / 3) : 0;
}

function extractMaterialHex(
  mat: THREE.Material | THREE.Material[] | undefined
): string {
  const single = Array.isArray(mat) ? mat[0] : mat;
  if (
    single &&
    "color" in single &&
    (single as THREE.MeshStandardMaterial).color instanceof THREE.Color
  ) {
    return `#${(single as THREE.MeshStandardMaterial).color.getHexString().toUpperCase()}`;
  }
  return "#64748B";
}

function snapshotRestTransformsRecursive(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj !== root) {
      obj.userData.__restPos = obj.position.toArray();
      obj.userData.__restQuat = obj.quaternion.toArray();
      obj.userData.__restScale = obj.scale.toArray();
    }
  });
}

function restoreRestTransformsRecursive(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj === root) return;
    const rp = obj.userData?.__restPos;
    const rq = obj.userData?.__restQuat;
    const rs = obj.userData?.__restScale;
    if (Array.isArray(rp) && rp.length === 3) {
      obj.position.set(rp[0], rp[1], rp[2]);
    }
    if (Array.isArray(rq) && rq.length === 4) {
      obj.quaternion.set(rq[0], rq[1], rq[2], rq[3]);
    }
    if (Array.isArray(rs) && rs.length === 3) {
      obj.scale.set(rs[0], rs[1], rs[2]);
    }
  });
}

export function computeAccurateWorldBox(
  root: THREE.Object3D,
  meshFilter?: (mesh: THREE.Mesh) => boolean
): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const tempBox = new THREE.Box3();
  const instMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (mesh.userData?.__isDiagnosticHelper) return;
    if (meshFilter && !meshFilter(mesh)) return;
    if (!mesh.geometry.boundingBox) {
      mesh.geometry.computeBoundingBox();
    }
    const gBox = mesh.geometry.boundingBox;
    if (!gBox || gBox.isEmpty()) return;

    const inst = obj as THREE.InstancedMesh;
    if (inst.isInstancedMesh && inst.count > 0) {
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, instMat);
        worldMat.multiplyMatrices(inst.matrixWorld, instMat);
        tempBox.copy(gBox).applyMatrix4(worldMat);
        box.union(tempBox);
      }
    } else {
      tempBox.copy(gBox).applyMatrix4(mesh.matrixWorld);
      box.union(tempBox);
    }
  });

  return box;
}

interface StoredClipEntry {
  id: string;
  clip: THREE.AnimationClip;
  modelGroupId: string;
  modelLabel: string;
  fps: number;
  isLoop: boolean;
}

interface DisplayOverrideSpec {
  shading: ViewportShadingMode;
  hiddenIds: ReadonlySet<string>;
  isolateIds: ReadonlySet<string> | null;
  ghostContext: boolean;
  highlightIds: ReadonlySet<string>;
  sectionCut: SectionCutSpec | null;
  explodeFactor: number;
}

export interface ProjectedJointOverlay {
  joint: SceneTreeJointNode;
  sx: number;
  sy: number;
  parentSx?: number;
  parentSy?: number;
  visible: boolean;
}

export interface ViewportPickHit {
  kind: "mesh";
  meshNode: SceneTreeMeshNode;
  point: [number, number, number];
  clientX: number;
  clientY: number;
}

export class Model3dStudio {
  private scene: THREE.Scene;
  private contentRoot: THREE.Group;
  private helperRoot: THREE.Group;
  private sectionStencilRoot: THREE.Group;
  private defectEdgeRoot: THREE.Group;
  private lightsRoot: THREE.Group;
  private gridHelper: THREE.GridHelper;
  private skeletonHelpers: THREE.SkeletonHelper[] = [];

  private renderer: THREE.WebGLRenderer | null = null;
  private perspCamera: THREE.PerspectiveCamera;
  private orthoOrbitCam: THREE.OrthographicCamera;
  private orthoTopCam: THREE.OrthographicCamera;
  private orthoBottomCam: THREE.OrthographicCamera;
  private orthoFrontCam: THREE.OrthographicCamera;
  private orthoBackCam: THREE.OrthographicCamera;
  private orthoRightCam: THREE.OrthographicCamera;
  private orthoLeftCam: THREE.OrthographicCamera;

  private ghostMaterial: THREE.MeshBasicMaterial;
  private uvCheckerMaterial: THREE.MeshStandardMaterial | null = null;
  private skinWeightMaterial: THREE.MeshBasicMaterial;
  private normalsDefectMaterial: THREE.ShaderMaterial;
  private defectEdgeMaterial: THREE.LineBasicMaterial;
  private sectionHatchLightTex: THREE.DataTexture | null = null;
  private sectionHatchDarkTex: THREE.DataTexture | null = null;

  private activeClipPlane: THREE.Plane | null = null;
  private unexplodedRestBox: THREE.Box3 = new THREE.Box3();
  private meshRestCenterMap = new Map<THREE.Mesh, THREE.Vector3>();
  private meshRestVolumeMap = new Map<THREE.Mesh, number>();
  private meshBasePreExplodePos = new Map<THREE.Mesh, THREE.Vector3>();

  private gltfLoader: GLTFLoader;
  private dracoLoader: DRACOLoader;

  private mixer: THREE.AnimationMixer;
  private clipEntries: StoredClipEntry[] = [];

  private activePath: string | null = null;
  private latestMtimeMs = 0;
  private sceneName = "Untitled_Asset";
  private hasScene = false;
  private revision = 1;

  private yaw = -0.66;
  private pitch = 0.46;
  private zoom = 100;
  private layoutMode: ViewportLayoutMode = "orbit";
  private shadingMode: ViewportShadingMode = "lit";
  private sectionCut: SectionCutSpec | null = null;
  private explodePercent = 0;
  private xrayJoints = true;
  private isDarkTheme = false;
  private selectedAnimId: string = NONE_ANIM_ID;
  private currentTimeSec = 0;
  private highlightedNodeIds = new Set<string>();
  private hiddenNodeIds = new Set<string>();
  private soloNodeIds: Set<string> | null = null;
  private soloGhostContext = true;

  private cachedSnapshot: SceneSnapshot | null = null;
  private listeners = new Set<(snap: SceneSnapshot) => void>();

  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#EEF1F7");

    this.lightsRoot = new THREE.Group();
    this.lightsRoot.name = "__studio_lights__";
    const hemi = new THREE.HemisphereLight(0xffffff, 0x64748b, 1.05);
    hemi.position.set(0, 18, 0);
    const dirMain = new THREE.DirectionalLight(0xffffff, 1.45);
    dirMain.position.set(8, 14, 10);
    dirMain.castShadow = true;
    dirMain.shadow.mapSize.set(1024, 1024);
    const dirFill = new THREE.DirectionalLight(0x93c5fd, 0.55);
    dirFill.position.set(-9, 6, -8);
    this.lightsRoot.add(hemi, dirMain, dirFill);

    this.helperRoot = new THREE.Group();
    this.helperRoot.name = "__studio_helpers__";
    this.gridHelper = new THREE.GridHelper(16, 16, 0x64748b, 0xcbd5e1);
    (this.gridHelper.material as THREE.Material).transparent = true;
    (this.gridHelper.material as THREE.Material).opacity = 0.35;
    this.helperRoot.add(this.gridHelper);

    this.sectionStencilRoot = new THREE.Group();
    this.sectionStencilRoot.name = "__section_stencil__";
    this.defectEdgeRoot = new THREE.Group();
    this.defectEdgeRoot.name = "__defect_edges__";
    this.helperRoot.add(this.sectionStencilRoot, this.defectEdgeRoot);

    this.contentRoot = new THREE.Group();
    this.contentRoot.name = "Asset_Root";

    this.scene.add(this.lightsRoot, this.helperRoot, this.contentRoot);

    this.perspCamera = new THREE.PerspectiveCamera(42, 16 / 10, 0.05, 500);
    this.orthoOrbitCam = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.05, 500);
    this.orthoTopCam = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.05, 500);
    this.orthoBottomCam = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.05, 500);
    this.orthoFrontCam = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.05, 500);
    this.orthoBackCam = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.05, 500);
    this.orthoRightCam = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.05, 500);
    this.orthoLeftCam = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.05, 500);

    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      wireframe: true,
      transparent: true,
      opacity: 0.17,
      depthWrite: false,
    });
    this.skinWeightMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    this.normalsDefectMaterial = createNormalsDefectShaderMaterial();
    this.defectEdgeMaterial = new THREE.LineBasicMaterial({
      color: 0xfacc15,
      depthTest: true,
    });

    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath("./draco/");
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    this.mixer = new THREE.AnimationMixer(this.contentRoot);
  }

  private getUvCheckerMaterial(): THREE.MeshStandardMaterial {
    if (!this.uvCheckerMaterial) {
      this.uvCheckerMaterial = new THREE.MeshStandardMaterial({
        map: createUvCheckerTexture(256),
        roughness: 0.65,
        metalness: 0.05,
        side: THREE.DoubleSide,
      });
    }
    return this.uvCheckerMaterial;
  }

  private getSectionHatchTexture(dark: boolean): THREE.DataTexture {
    if (dark) {
      if (!this.sectionHatchDarkTex) {
        this.sectionHatchDarkTex = createSectionHatchTexture(true);
      }
      return this.sectionHatchDarkTex;
    }
    if (!this.sectionHatchLightTex) {
      this.sectionHatchLightTex = createSectionHatchTexture(false);
    }
    return this.sectionHatchLightTex;
  }

  subscribe(listener: (snap: SceneSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    this.revision += 1;
    this.cachedSnapshot = null;
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      fn(snap);
    }
  }

  private ensureRenderer(): THREE.WebGLRenderer {
    if (!this.renderer) {
      // 开启 preserveDrawingBuffer 与 stencil 缓冲，保障 1280x800 Headless 后台态同步回读 PNG 像素且支持任意水密网格双通道模板剖切横截面封口
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
        stencil: true,
      });
      this.renderer.setPixelRatio(
        Math.min(
          2,
          typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1
        )
      );
      this.renderer.localClippingEnabled = true;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    return this.renderer;
  }

  attachCanvasContainer(container: HTMLElement | null): void {
    if (!container) return;
    const renderer = this.ensureRenderer();
    const canvas = renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    if (canvas.parentElement !== container) {
      container.innerHTML = "";
      container.appendChild(canvas);
    }
    const rect = container.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || 800));
    const h = Math.max(220, Math.round(rect.height || 520));
    renderer.setSize(w, h, false);
    this.renderInteractiveFrame();
  }

  resizeViewport(width: number, height: number): void {
    if (!this.renderer) return;
    const w = Math.max(160, Math.round(width));
    const h = Math.max(120, Math.round(height));
    this.renderer.setSize(w, h, false);
    this.renderInteractiveFrame();
  }

  setViewportState(patch: {
    yaw?: number;
    pitch?: number;
    zoom?: number;
    layoutMode?: ViewportLayoutMode;
    shadingMode?: ViewportShadingMode;
    sectionCut?: SectionCutSpec | null;
    explodePercent?: number;
    xrayJoints?: boolean;
    isDarkTheme?: boolean;
    highlightedNodeIds?: Iterable<string>;
    hiddenNodeIds?: Iterable<string>;
    soloNodeIds?: Iterable<string> | null;
    soloGhostContext?: boolean;
  }): void {
    if (patch.yaw !== undefined) this.yaw = patch.yaw;
    if (patch.pitch !== undefined) this.pitch = patch.pitch;
    if (patch.zoom !== undefined) this.zoom = patch.zoom;
    if (patch.layoutMode !== undefined) this.layoutMode = patch.layoutMode;
    if (patch.xrayJoints !== undefined) {
      this.xrayJoints = patch.xrayJoints;
      for (const sh of this.skeletonHelpers) {
        sh.visible = this.xrayJoints;
      }
    }

    let needDisplayRefresh = false;
    if (
      patch.isDarkTheme !== undefined &&
      patch.isDarkTheme !== this.isDarkTheme
    ) {
      this.isDarkTheme = patch.isDarkTheme;
      this.scene.background = new THREE.Color(
        this.isDarkTheme ? "#11141C" : "#EEF1F7"
      );
      this.helperRoot.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      this.gridHelper = new THREE.GridHelper(
        16,
        16,
        this.isDarkTheme ? 0x475569 : 0x64748b,
        this.isDarkTheme ? 0x1e293b : 0xcbd5e1
      );
      (this.gridHelper.material as THREE.Material).transparent = true;
      (this.gridHelper.material as THREE.Material).opacity = 0.35;
      this.helperRoot.add(this.gridHelper);
      needDisplayRefresh = true;
    }

    if (patch.shadingMode !== undefined && patch.shadingMode !== this.shadingMode) {
      this.shadingMode = patch.shadingMode;
      needDisplayRefresh = true;
    }
    if (patch.sectionCut !== undefined) {
      this.sectionCut = patch.sectionCut;
      needDisplayRefresh = true;
    }
    if (
      patch.explodePercent !== undefined &&
      patch.explodePercent !== this.explodePercent
    ) {
      this.explodePercent = Math.max(0, Math.min(100, patch.explodePercent));
      needDisplayRefresh = true;
    }
    if (patch.highlightedNodeIds !== undefined) {
      this.highlightedNodeIds = new Set(patch.highlightedNodeIds);
      needDisplayRefresh = true;
    }
    if (patch.hiddenNodeIds !== undefined) {
      this.hiddenNodeIds = new Set(patch.hiddenNodeIds);
      needDisplayRefresh = true;
    }
    if (patch.soloNodeIds !== undefined) {
      const nextSolo = patch.soloNodeIds ? new Set(patch.soloNodeIds) : null;
      this.soloNodeIds = nextSolo && nextSolo.size > 0 ? nextSolo : null;
      needDisplayRefresh = true;
    }
    if (
      patch.soloGhostContext !== undefined &&
      patch.soloGhostContext !== this.soloGhostContext
    ) {
      this.soloGhostContext = patch.soloGhostContext;
      needDisplayRefresh = true;
    }
    if (needDisplayRefresh) {
      this.applyInteractiveDisplayOverrides();
    }
    this.renderInteractiveFrame();
  }

  private rememberAuthoredMeshState(mesh: THREE.Mesh): void {
    mesh.userData.__authoredMaterial = mesh.material;
    mesh.userData.__authoredColorAttr =
      mesh.geometry.getAttribute("color") ?? null;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (m && m.userData.__authoredSide === undefined) {
        m.userData.__authoredSide = m.side;
      }
    }
  }

  private captureRestExplodeMetrics(): void {
    this.meshRestCenterMap.clear();
    this.meshRestVolumeMap.clear();
    this.meshBasePreExplodePos.clear();
    this.contentRoot.updateMatrixWorld(true);
    this.unexplodedRestBox = computeAccurateWorldBox(this.contentRoot);

    this.contentRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry || mesh.userData?.__isDiagnosticHelper) {
        return;
      }
      const box = computeAccurateWorldBox(mesh);
      if (box.isEmpty()) return;
      const c = box.getCenter(new THREE.Vector3());
      const s = box.getSize(new THREE.Vector3());
      this.meshRestCenterMap.set(mesh, c);
      this.meshRestVolumeMap.set(mesh, Math.max(1e-6, s.x * s.y * s.z));
    });
  }

  private clearExplodeOffsets(): void {
    for (const [mesh, origPos] of this.meshBasePreExplodePos.entries()) {
      mesh.position.copy(origPos);
    }
    this.meshBasePreExplodePos.clear();
    this.contentRoot.updateMatrixWorld(true);
  }

  private applyExplodeFactor(factor: number): void {
    this.clearExplodeOffsets();
    const clamped = Math.max(0, Math.min(1.2, factor));
    if (clamped <= 0.001 || this.unexplodedRestBox.isEmpty()) return;

    const modelCenter = this.unexplodedRestBox.getCenter(new THREE.Vector3());
    const modelSize = this.unexplodedRestBox.getSize(new THREE.Vector3());
    const modelDiag = Math.max(0.25, modelSize.length());
    const modelVol = Math.max(1e-5, modelSize.x * modelSize.y * modelSize.z);
    const parentRotMat = new THREE.Matrix4();
    const invParentQuat = new THREE.Quaternion();

    for (const [mesh, restCenter] of this.meshRestCenterMap.entries()) {
      this.meshBasePreExplodePos.set(mesh, mesh.position.clone());
      const radial = new THREE.Vector3().subVectors(restCenter, modelCenter);
      const radialLen = radial.length();
      const meshVol = this.meshRestVolumeMap.get(mesh) ?? modelVol;
      const worldDelta = new THREE.Vector3();

      if (radialLen < modelDiag * 0.08) {
        const isSmallCore = meshVol < modelVol * 0.12;
        worldDelta.set(
          0,
          isSmallCore ? modelDiag * 0.06 * clamped : 0,
          (isSmallCore ? 0.36 : -0.1) * modelDiag * clamped
        );
      } else {
        worldDelta.set(
          radial.x * clamped * 1.1,
          radial.y * clamped * 0.82,
          radial.z * clamped * 1.1
        );
      }

      if (mesh.parent) {
        mesh.parent.updateMatrixWorld(true);
        parentRotMat.extractRotation(mesh.parent.matrixWorld);
        invParentQuat.setFromRotationMatrix(parentRotMat).invert();
        const parentScale = new THREE.Vector3().setFromMatrixScale(
          mesh.parent.matrixWorld
        );
        worldDelta.applyQuaternion(invParentQuat);
        worldDelta.set(
          worldDelta.x / (Math.abs(parentScale.x) > 1e-5 ? parentScale.x : 1),
          worldDelta.y / (Math.abs(parentScale.y) > 1e-5 ? parentScale.y : 1),
          worldDelta.z / (Math.abs(parentScale.z) > 1e-5 ? parentScale.z : 1)
        );
      }
      mesh.position.add(worldDelta);
    }
    this.contentRoot.updateMatrixWorld(true);
  }

  private clearSectionStencilHelpers(): void {
    for (const child of [...this.sectionStencilRoot.children]) {
      const m = child as THREE.Mesh;
      if (m.material) {
        const list = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of list) mat.dispose();
      }
      if (m.userData?.__ownsCapGeometry && m.geometry) {
        m.geometry.dispose();
      }
      this.sectionStencilRoot.remove(child);
    }
  }

  private clearDefectEdgeHelpers(): void {
    for (const child of [...this.defectEdgeRoot.children]) {
      const ls = child as THREE.LineSegments;
      ls.geometry?.dispose();
      this.defectEdgeRoot.remove(child);
    }
  }

  private buildClipPlaneFromSpec(spec: SectionCutSpec | null): THREE.Plane | null {
    if (!spec) return null;
    const refBox = !this.unexplodedRestBox.isEmpty()
      ? this.unexplodedRestBox
      : computeAccurateWorldBox(this.contentRoot);
    const center = refBox.isEmpty()
      ? new THREE.Vector3(0, 0.5, 0)
      : refBox.getCenter(new THREE.Vector3());
    const size = refBox.isEmpty()
      ? new THREE.Vector3(2, 2, 2)
      : refBox.getSize(new THREE.Vector3());

    const axisIdx = spec.axis === "x" ? 0 : spec.axis === "y" ? 1 : 2;
    const span = Math.max(
      0.2,
      axisIdx === 0 ? size.x : axisIdx === 1 ? size.y : size.z
    );
    const baseCoord =
      axisIdx === 0 ? center.x : axisIdx === 1 ? center.y : center.z;
    const cutCoord = baseCoord + (spec.offsetPercent / 100) * span;

    const normal = new THREE.Vector3(
      axisIdx === 0 ? (spec.flip ? 1 : -1) : 0,
      axisIdx === 1 ? (spec.flip ? 1 : -1) : 0,
      axisIdx === 2 ? (spec.flip ? 1 : -1) : 0
    );
    const constant = spec.flip ? -cutCoord : cutCoord;
    return new THREE.Plane(normal, constant);
  }

  private rebuildSectionStencilCap(
    clipPlane: THREE.Plane,
    shading: ViewportShadingMode
  ): void {
    this.clearSectionStencilHelpers();
    const visibleMeshes: THREE.Mesh[] = [];
    this.contentRoot.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (
        m.isMesh &&
        m.geometry &&
        m.visible &&
        !m.userData.__isGhosted &&
        !m.userData.__isDiagnosticHelper
      ) {
        visibleMeshes.push(m);
      }
    });
    if (visibleMeshes.length === 0) return;

    const baseStencilProps: THREE.MeshBasicMaterialParameters = {
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      clippingPlanes: [clipPlane],
    };

    for (const src of visibleMeshes) {
      const backMat = new THREE.MeshBasicMaterial({
        ...baseStencilProps,
        side: THREE.BackSide,
        stencilFail: THREE.IncrementWrapStencilOp,
        stencilZFail: THREE.IncrementWrapStencilOp,
        stencilZPass: THREE.IncrementWrapStencilOp,
      });
      const frontMat = new THREE.MeshBasicMaterial({
        ...baseStencilProps,
        side: THREE.FrontSide,
        stencilFail: THREE.DecrementWrapStencilOp,
        stencilZFail: THREE.DecrementWrapStencilOp,
        stencilZPass: THREE.DecrementWrapStencilOp,
      });

      const sk = src as THREE.SkinnedMesh;
      let backMesh: THREE.Mesh;
      let frontMesh: THREE.Mesh;
      if (sk.isSkinnedMesh && sk.skeleton) {
        const bSk = new THREE.SkinnedMesh(sk.geometry, backMat);
        bSk.bind(sk.skeleton, sk.bindMatrix);
        const fSk = new THREE.SkinnedMesh(sk.geometry, frontMat);
        fSk.bind(sk.skeleton, sk.bindMatrix);
        backMesh = bSk;
        frontMesh = fSk;
      } else {
        backMesh = new THREE.Mesh(src.geometry, backMat);
        frontMesh = new THREE.Mesh(src.geometry, frontMat);
      }

      for (const hm of [backMesh, frontMesh]) {
        hm.userData.__isDiagnosticHelper = true;
        hm.matrixAutoUpdate = false;
        hm.matrix.copy(src.matrixWorld);
        hm.matrixWorld.copy(src.matrixWorld);
        hm.frustumCulled = false;
      }
      backMesh.renderOrder = 1;
      frontMesh.renderOrder = 2;
      this.sectionStencilRoot.add(backMesh, frontMesh);
    }

    const refBox = computeAccurateWorldBox(this.contentRoot);
    const center = refBox.isEmpty()
      ? new THREE.Vector3(0, 0.5, 0)
      : refBox.getCenter(new THREE.Vector3());
    const extent = Math.max(8, refBox.getSize(new THREE.Vector3()).length() * 3);

    const capGeom = new THREE.PlaneGeometry(extent, extent);
    const capMat =
      shading === "normals_defect"
        ? new THREE.MeshBasicMaterial({
            color: 0xff1e8e,
            side: THREE.DoubleSide,
            stencilWrite: true,
            stencilRef: 0,
            stencilFunc: THREE.NotEqualStencilFunc,
            stencilFail: THREE.ReplaceStencilOp,
            stencilZFail: THREE.ReplaceStencilOp,
            stencilZPass: THREE.ReplaceStencilOp,
          })
        : new THREE.MeshStandardMaterial({
            color: this.isDarkTheme ? 0xcbd5e1 : 0x64748b,
            map: this.getSectionHatchTexture(this.isDarkTheme),
            roughness: 0.78,
            metalness: 0.1,
            side: THREE.DoubleSide,
            stencilWrite: true,
            stencilRef: 0,
            stencilFunc: THREE.NotEqualStencilFunc,
            stencilFail: THREE.ReplaceStencilOp,
            stencilZFail: THREE.ReplaceStencilOp,
            stencilZPass: THREE.ReplaceStencilOp,
          });

    const capQuad = new THREE.Mesh(capGeom, capMat);
    capQuad.userData.__isDiagnosticHelper = true;
    capQuad.userData.__ownsCapGeometry = true;
    capQuad.renderOrder = 3;
    clipPlane.coplanarPoint(capQuad.position);
    if (capQuad.position.lengthSq() > extent * extent * 4) {
      capQuad.position.copy(center);
    }
    capQuad.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      clipPlane.normal.clone().negate()
    );
    capQuad.onAfterRender = (renderer) => {
      renderer.clearStencil();
    };
    this.sectionStencilRoot.add(capQuad);
  }

  private rebuildDefectEdgeOverlays(clipPlanes: THREE.Plane[]): void {
    this.clearDefectEdgeHelpers();
    this.defectEdgeMaterial.clippingPlanes = clipPlanes;

    this.contentRoot.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (
        !m.isMesh ||
        !m.geometry ||
        !m.visible ||
        m.userData.__isGhosted ||
        m.userData.__isDiagnosticHelper
      ) {
        return;
      }
      const topo = this.getOrAnalyzeMeshTopology(m);
      if (topo.openEdgePositions.length === 0) return;

      const edgeGeom = new THREE.BufferGeometry();
      edgeGeom.setAttribute(
        "position",
        new THREE.BufferAttribute(topo.openEdgePositions, 3)
      );
      const lines = new THREE.LineSegments(edgeGeom, this.defectEdgeMaterial);
      lines.userData.__isDiagnosticHelper = true;
      lines.matrixAutoUpdate = false;
      lines.matrix.copy(m.matrixWorld);
      lines.matrixWorld.copy(m.matrixWorld);
      lines.frustumCulled = false;
      lines.renderOrder = 4;
      this.defectEdgeRoot.add(lines);
    });
  }

  private getOrAnalyzeMeshTopology(mesh: THREE.Mesh): AnalyzedMeshTopology {
    if (!mesh.userData.__topologyCache) {
      mesh.userData.__topologyCache = analyzeGeometryTopology(mesh.geometry);
    }
    return mesh.userData.__topologyCache as AnalyzedMeshTopology;
  }

  private isNodeOrAncestorInSet(
    obj: THREE.Object3D,
    idSet: ReadonlySet<string>
  ): boolean {
    let curr: THREE.Object3D | null = obj;
    while (curr && curr !== this.contentRoot) {
      const cid = String(curr.userData?.nodeId || curr.name || curr.uuid);
      if (idSet.has(cid) || (curr.name && idSet.has(curr.name))) {
        return true;
      }
      curr = curr.parent;
    }
    return false;
  }

  private applyDisplaySpec(spec: DisplayOverrideSpec): void {
    this.applyExplodeFactor(spec.explodeFactor);
    const clipPlane = this.buildClipPlaneFromSpec(spec.sectionCut);
    this.activeClipPlane = clipPlane;
    const clipPlanes = clipPlane ? [clipPlane] : [];
    if (this.renderer) {
      this.renderer.clippingPlanes = [];
    }

    this.ghostMaterial.clippingPlanes = clipPlanes;
    this.skinWeightMaterial.clippingPlanes = clipPlanes;
    this.normalsDefectMaterial.clippingPlanes = clipPlanes;
    if (this.uvCheckerMaterial) {
      this.uvCheckerMaterial.clippingPlanes = clipPlanes;
    }

    this.contentRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry || mesh.userData.__isDiagnosticHelper) {
        return;
      }

      if (!mesh.userData.__authoredMaterial) {
        this.rememberAuthoredMeshState(mesh);
      }

      const authoredMat = mesh.userData.__authoredMaterial as
        | THREE.Material
        | THREE.Material[];
      const authoredColorAttr = mesh.userData
        .__authoredColorAttr as THREE.BufferAttribute | null;

      if (mesh.userData.__showingWeightColors) {
        if (authoredColorAttr) {
          mesh.geometry.setAttribute("color", authoredColorAttr);
        } else {
          mesh.geometry.deleteAttribute("color");
        }
        mesh.userData.__showingWeightColors = false;
      }

      const isHidden =
        spec.hiddenIds.size > 0 &&
        this.isNodeOrAncestorInSet(mesh, spec.hiddenIds);
      if (isHidden) {
        mesh.visible = false;
        mesh.userData.__isGhosted = false;
        return;
      }

      const isIsolated =
        !spec.isolateIds ||
        spec.isolateIds.size === 0 ||
        this.isNodeOrAncestorInSet(mesh, spec.isolateIds);

      if (!isIsolated) {
        if (!spec.ghostContext) {
          mesh.visible = false;
          mesh.userData.__isGhosted = false;
          return;
        }
        mesh.visible = true;
        mesh.userData.__isGhosted = true;
        mesh.material = this.ghostMaterial;
        return;
      }

      mesh.visible = true;
      mesh.userData.__isGhosted = false;

      if (spec.shading === "normals_defect") {
        mesh.material = this.normalsDefectMaterial;
        return;
      }

      if (spec.shading === "uv_checker") {
        ensureGeometryHasUvs(mesh.geometry);
        const uvMat = this.getUvCheckerMaterial();
        uvMat.clippingPlanes = clipPlanes;
        mesh.material = uvMat;
        return;
      }

      if (spec.shading === "skin_weights") {
        const sk = mesh as THREE.SkinnedMesh;
        const palette =
          sk.isSkinnedMesh && sk.skeleton
            ? sk.skeleton.bones.map((b) =>
                String(b.userData?.heatColor || "#38BDF8")
              )
            : ["#64748B"];
        const wColors = computeSkinWeightPreviewColors(mesh.geometry, palette);
        if (wColors) {
          mesh.geometry.setAttribute(
            "color",
            new THREE.BufferAttribute(wColors, 3)
          );
          mesh.userData.__showingWeightColors = true;
          mesh.material = this.skinWeightMaterial;
          return;
        }
      }

      mesh.material = authoredMat;
      const mats = Array.isArray(authoredMat) ? authoredMat : [authoredMat];
      const isHighlighted =
        spec.highlightIds.size > 0 &&
        this.isNodeOrAncestorInSet(mesh, spec.highlightIds);
      const wantWire = spec.shading === "wireframe_overlay";

      for (const mat of mats) {
        mat.clippingPlanes = clipPlanes;
        mat.side = clipPlane
          ? THREE.DoubleSide
          : ((mat.userData.__authoredSide as THREE.Side | undefined) ??
            THREE.FrontSide);
        const std = mat as THREE.MeshStandardMaterial;
        if ("wireframe" in std) {
          std.wireframe = wantWire;
        }
        if (std.emissive instanceof THREE.Color) {
          if (std.userData.__baseEmissiveHex === undefined) {
            std.userData.__baseEmissiveHex = std.emissive.getHex();
            std.userData.__baseEmissiveIntensity = std.emissiveIntensity ?? 0;
          }
          if (isHighlighted) {
            std.emissive.setHex(0xff4d2d);
            std.emissiveIntensity = 0.38;
          } else {
            std.emissive.setHex(std.userData.__baseEmissiveHex);
            std.emissiveIntensity = std.userData.__baseEmissiveIntensity;
          }
        }
      }
    });

    if (clipPlane && spec.shading !== "wireframe_overlay") {
      this.rebuildSectionStencilCap(clipPlane, spec.shading);
    } else {
      this.clearSectionStencilHelpers();
    }

    if (spec.shading === "normals_defect") {
      this.rebuildDefectEdgeOverlays(clipPlanes);
    } else {
      this.clearDefectEdgeHelpers();
    }
  }

  private syncHelperWorldMatrices(): void {
    if (
      this.sectionStencilRoot.children.length === 0 &&
      this.defectEdgeRoot.children.length === 0
    ) {
      return;
    }
    this.applyInteractiveDisplayOverrides();
  }

  private applyInteractiveDisplayOverrides(): void {
    this.applyDisplaySpec({
      shading: this.shadingMode,
      hiddenIds: this.hiddenNodeIds,
      isolateIds: this.soloNodeIds,
      ghostContext: this.soloGhostContext,
      highlightIds: this.highlightedNodeIds,
      sectionCut: this.sectionCut,
      explodeFactor: (this.explodePercent / 100) * 0.95,
    });
  }

  selectAnimation(animId: string): void {
    this.selectedAnimId = animId;
    this.currentTimeSec = 0;
    this.applyAnimationTimeSync(this.selectedAnimId, 0);
    this.syncHelperWorldMatrices();
    this.emitChange();
    this.renderInteractiveFrame();
  }

  setPlaybackTime(timeSec: number): void {
    this.currentTimeSec = Math.max(0, timeSec);
    this.applyAnimationTimeSync(this.selectedAnimId, this.currentTimeSec);
    if (this.explodePercent > 0) {
      this.applyExplodeFactor((this.explodePercent / 100) * 0.95);
    }
    if (this.activeClipPlane && this.shadingMode !== "wireframe_overlay") {
      this.rebuildSectionStencilCap(this.activeClipPlane, this.shadingMode);
    }
    this.renderInteractiveFrame();
  }

  private rebuildSkeletonHelpers(): void {
    for (const sh of this.skeletonHelpers) {
      this.helperRoot.remove(sh);
      sh.dispose();
    }
    this.skeletonHelpers = [];

    this.contentRoot.traverse((obj) => {
      if (
        obj.userData?.nodeKind === "armature" ||
        obj.children.some((c) => (c as THREE.Bone).isBone)
      ) {
        const hasBone = obj.children.some((c) => (c as THREE.Bone).isBone);
        if (hasBone) {
          const helper = new THREE.SkeletonHelper(obj);
          helper.visible = this.xrayJoints;
          this.helperRoot.add(helper);
          this.skeletonHelpers.push(helper);
        }
      }
    });
  }

  // Headless 后台态下浏览器会节流 requestAnimationFrame，动画采样必须通过 mixer.setTime 同步推进并立即刷新骨骼世界矩阵
  private applyAnimationTimeSync(animId: string, timeSec: number): void {
    this.clearExplodeOffsets();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.contentRoot);
    restoreRestTransformsRecursive(this.contentRoot);

    if (this.clipEntries.length === 0 || animId === NONE_ANIM_ID) {
      this.contentRoot.updateMatrixWorld(true);
      this.updateSkinnedMeshesSync();
      return;
    }

    const found =
      this.clipEntries.find(
        (c) => c.id === animId || c.clip.name === animId
      ) ?? this.clipEntries[0];

    if (found) {
      const action = this.mixer.clipAction(found.clip, this.contentRoot);
      action.reset();
      action.setLoop(
        found.isLoop ? THREE.LoopRepeat : THREE.LoopOnce,
        found.isLoop ? Infinity : 1
      );
      action.clampWhenFinished = !found.isLoop;
      action.enabled = true;
      action.setEffectiveWeight(1);
      action.play();
    }

    this.mixer.setTime(Math.max(0, timeSec));
    this.contentRoot.updateMatrixWorld(true);
    this.updateSkinnedMeshesSync();
  }

  private updateSkinnedMeshesSync(): void {
    this.contentRoot.traverse((obj) => {
      const sk = obj as THREE.SkinnedMesh;
      if (sk.isSkinnedMesh && sk.skeleton && !sk.userData.__isDiagnosticHelper) {
        sk.skeleton.update();
      }
    });
  }

  private computeSceneFraming(explicitFocusIds?: ReadonlySet<string> | null): {
    center: THREE.Vector3;
    radius: number;
    embeddedCamera: THREE.Camera | null;
  } {
    let embeddedCamera: THREE.Camera | null = null;
    this.contentRoot.traverse((obj) => {
      if (!embeddedCamera && (obj as THREE.Camera).isCamera) {
        embeddedCamera = obj as THREE.Camera;
      }
    });

    const activeFocusSet =
      explicitFocusIds !== undefined ? explicitFocusIds : this.soloNodeIds;

    let box = new THREE.Box3();
    if (activeFocusSet && activeFocusSet.size > 0) {
      box = computeAccurateWorldBox(
        this.contentRoot,
        (m) =>
          m.visible &&
          !m.userData.__isGhosted &&
          this.isNodeOrAncestorInSet(m, activeFocusSet)
      );
    }
    if (box.isEmpty()) {
      box = computeAccurateWorldBox(
        this.contentRoot,
        (m) => m.visible && !m.userData.__isGhosted
      );
    }
    if (box.isEmpty()) {
      box = computeAccurateWorldBox(this.contentRoot);
    }
    if (box.isEmpty()) {
      return {
        center: new THREE.Vector3(0, 0.6, 0),
        radius: 2.2,
        embeddedCamera,
      };
    }

    const center = new THREE.Vector3();
    box.getCenter(center);
    const size = new THREE.Vector3();
    box.getSize(size);
    const radius = Math.max(0.25, size.length() * 0.55);
    return { center, radius, embeddedCamera };
  }

  private configureCamerasForSize(
    width: number,
    height: number,
    customYaw?: number,
    customPitch?: number,
    explicitFocusIds?: ReadonlySet<string> | null,
    ignoreInteractiveZoom = false,
    forceProjection?: "perspective" | "orthographic"
  ): THREE.Camera {
    const aspect = Math.max(0.25, width / Math.max(1, height));
    const { center, radius } = this.computeSceneFraming(explicitFocusIds);
    const zoomScale = ignoreInteractiveZoom
      ? 1
      : 100 / Math.max(25, this.zoom);

    const effYaw = customYaw ?? this.yaw;
    const effPitch = customPitch ?? this.pitch;
    const dist = radius * 2.45 * zoomScale;

    const cosP = Math.cos(effPitch);
    const sinP = Math.sin(effPitch);
    const sinY = Math.sin(effYaw);
    const cosY = Math.cos(effYaw);

    this.perspCamera.fov = 42;
    this.perspCamera.aspect = aspect;
    this.perspCamera.near = Math.max(0.01, radius * 0.01);
    this.perspCamera.far = Math.max(200, radius * 30);
    this.perspCamera.position.set(
      center.x - sinY * cosP * dist,
      center.y + sinP * dist,
      center.z + cosY * cosP * dist
    );
    this.perspCamera.lookAt(center);
    this.perspCamera.updateProjectionMatrix();

    const halfExtent = radius * 1.24 * zoomScale;
    const halfW = halfExtent * aspect;
    const halfH = halfExtent;
    const orthoDist = radius * 4;

    this.orthoOrbitCam.left = -halfW;
    this.orthoOrbitCam.right = halfW;
    this.orthoOrbitCam.top = halfH;
    this.orthoOrbitCam.bottom = -halfH;
    this.orthoOrbitCam.near = 0.01;
    this.orthoOrbitCam.far = Math.max(200, radius * 30);
    this.orthoOrbitCam.position.set(
      center.x - sinY * cosP * orthoDist,
      center.y + sinP * orthoDist,
      center.z + cosY * cosP * orthoDist
    );
    this.orthoOrbitCam.up.set(0, 1, 0);
    this.orthoOrbitCam.lookAt(center);
    this.orthoOrbitCam.updateProjectionMatrix();

    for (const cam of [
      this.orthoTopCam,
      this.orthoBottomCam,
      this.orthoFrontCam,
      this.orthoBackCam,
      this.orthoRightCam,
      this.orthoLeftCam,
    ]) {
      cam.left = -halfW;
      cam.right = halfW;
      cam.top = halfH;
      cam.bottom = -halfH;
      cam.near = 0.01;
      cam.far = Math.max(200, radius * 25);
      cam.updateProjectionMatrix();
    }

    this.orthoTopCam.position.set(
      center.x,
      center.y + orthoDist,
      center.z + 1e-4
    );
    this.orthoTopCam.up.set(0, 0, -1);
    this.orthoTopCam.lookAt(center);

    this.orthoBottomCam.position.set(
      center.x,
      center.y - orthoDist,
      center.z + 1e-4
    );
    this.orthoBottomCam.up.set(0, 0, 1);
    this.orthoBottomCam.lookAt(center);

    this.orthoFrontCam.position.set(center.x, center.y, center.z + orthoDist);
    this.orthoFrontCam.up.set(0, 1, 0);
    this.orthoFrontCam.lookAt(center);

    this.orthoBackCam.position.set(center.x, center.y, center.z - orthoDist);
    this.orthoBackCam.up.set(0, 1, 0);
    this.orthoBackCam.lookAt(center);

    this.orthoRightCam.position.set(center.x + orthoDist, center.y, center.z);
    this.orthoRightCam.up.set(0, 1, 0);
    this.orthoRightCam.lookAt(center);

    this.orthoLeftCam.position.set(center.x - orthoDist, center.y, center.z);
    this.orthoLeftCam.up.set(0, 1, 0);
    this.orthoLeftCam.lookAt(center);

    const useOrtho =
      forceProjection === "orthographic" ||
      (forceProjection === undefined && this.layoutMode === "ortho");
    return useOrtho ? this.orthoOrbitCam : this.perspCamera;
  }

  renderInteractiveFrame(): void {
    if (!this.renderer) return;
    const canvas = this.renderer.domElement;
    const width = canvas.clientWidth || canvas.width || 800;
    const height = canvas.clientHeight || canvas.height || 520;
    if (width <= 0 || height <= 0) return;

    if (this.layoutMode !== "quad") {
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, width, height);
      const activeCam = this.configureCamerasForSize(width, height);
      this.renderer.clearStencil();
      this.renderer.render(this.scene, activeCam);
      return;
    }

    const halfW = Math.floor(width / 2);
    const halfH = Math.floor(height / 2);
    this.configureCamerasForSize(halfW, halfH);

    this.renderer.setScissorTest(true);

    const tiles: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      cam: THREE.Camera;
    }> = [
      { x: 0, y: halfH, w: halfW, h: height - halfH, cam: this.orthoTopCam },
      {
        x: halfW,
        y: halfH,
        w: width - halfW,
        h: height - halfH,
        cam: this.orthoFrontCam,
      },
      { x: 0, y: 0, w: halfW, h: halfH, cam: this.orthoRightCam },
      {
        x: halfW,
        y: 0,
        w: width - halfW,
        h: halfH,
        cam: this.perspCamera,
      },
    ];

    for (const tile of tiles) {
      this.renderer.setViewport(tile.x, tile.y, tile.w, tile.h);
      this.renderer.setScissor(tile.x, tile.y, tile.w, tile.h);
      this.renderer.clearStencil();
      this.renderer.render(this.scene, tile.cam);
    }
    this.renderer.setScissorTest(false);
  }

  computeProjectedJoints(
    viewportWidth: number,
    viewportHeight: number
  ): ProjectedJointOverlay[] {
    if (
      viewportWidth <= 10 ||
      viewportHeight <= 10 ||
      this.layoutMode === "quad"
    ) {
      return [];
    }
    const activeCam = this.configureCamerasForSize(
      viewportWidth,
      viewportHeight
    );
    activeCam.updateMatrixWorld(true);
    this.contentRoot.updateMatrixWorld(true);

    const snap = this.getSnapshot();
    if (snap.joints.length === 0) return [];

    const pos2dById = new Map<
      string,
      { sx: number; sy: number; visible: boolean }
    >();
    const vec = new THREE.Vector3();

    for (const j of snap.joints) {
      const boneObj = this.findNodeByIdOrName(j.id);
      if (!boneObj) continue;
      vec.setFromMatrixPosition(boneObj.matrixWorld);
      vec.project(activeCam);
      const visible = vec.z >= -1 && vec.z <= 1.05;
      const sx = (vec.x * 0.5 + 0.5) * viewportWidth;
      const sy = (-vec.y * 0.5 + 0.5) * viewportHeight;
      pos2dById.set(j.id, { sx, sy, visible });
    }

    const overlays: ProjectedJointOverlay[] = [];
    for (const j of snap.joints) {
      const cur = pos2dById.get(j.id);
      if (!cur) continue;
      const par = j.parentId ? pos2dById.get(j.parentId) : undefined;
      overlays.push({
        joint: j,
        sx: cur.sx,
        sy: cur.sy,
        parentSx: par?.sx,
        parentSy: par?.sy,
        visible: cur.visible,
      });
    }
    return overlays;
  }

  pickViewportMeshAtClientPoint(
    clientX: number,
    clientY: number
  ): ViewportPickHit | null {
    if (!this.renderer) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 4 || rect.height <= 4) return null;

    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    if (
      localX < 0 ||
      localY < 0 ||
      localX > rect.width ||
      localY > rect.height
    ) {
      return null;
    }

    let cam: THREE.Camera = this.perspCamera;
    let ndcX = (localX / rect.width) * 2 - 1;
    let ndcY = -(localY / rect.height) * 2 + 1;

    if (this.layoutMode === "quad") {
      const halfW = rect.width * 0.5;
      const halfH = rect.height * 0.5;
      this.configureCamerasForSize(halfW, halfH);
      const isRight = localX >= halfW;
      const isBottom = localY >= halfH;
      const subX = isRight ? localX - halfW : localX;
      const subY = isBottom ? localY - halfH : localY;
      ndcX = (subX / halfW) * 2 - 1;
      ndcY = -(subY / halfH) * 2 + 1;
      if (!isRight && !isBottom) cam = this.orthoTopCam;
      else if (isRight && !isBottom) cam = this.orthoFrontCam;
      else if (!isRight && isBottom) cam = this.orthoRightCam;
      else cam = this.perspCamera;
    } else {
      cam = this.configureCamerasForSize(rect.width, rect.height);
    }

    cam.updateMatrixWorld(true);
    this.contentRoot.updateMatrixWorld(true);

    const pickableMeshes: THREE.Object3D[] = [];
    this.contentRoot.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (
        m.isMesh &&
        m.visible &&
        !m.userData.__isGhosted &&
        !m.userData.__isDiagnosticHelper
      ) {
        pickableMeshes.push(m);
      }
    });
    if (pickableMeshes.length === 0) return null;

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), cam);
    const hits = raycaster.intersectObjects(pickableMeshes, false);
    if (hits.length === 0) return null;

    const clipPlane = this.activeClipPlane;
    const validHit = clipPlane
      ? hits.find((h) => clipPlane.distanceToPoint(h.point) >= -1e-4)
      : hits[0];
    if (!validHit) return null;

    const hitObj = validHit.object;
    const nodeId = String(hitObj.userData?.nodeId || hitObj.name || hitObj.uuid);
    const snap = this.getSnapshot();
    const meshNode = snap.meshes.find((m) => m.id === nodeId);
    if (!meshNode) return null;

    return {
      kind: "mesh",
      meshNode,
      point: [
        formatNumber(validHit.point.x, 3),
        formatNumber(validHit.point.y, 3),
        formatNumber(validHit.point.z, 3),
      ],
      clientX,
      clientY,
    };
  }

  projectNodeScreenPoint(nodeId: string): { x: number; y: number } | null {
    if (!this.renderer) return null;
    const obj = this.findNodeByIdOrName(nodeId);
    if (!obj) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 4 || rect.height <= 4) return null;

    const activeCam = this.configureCamerasForSize(rect.width, rect.height);
    activeCam.updateMatrixWorld(true);
    obj.updateMatrixWorld(true);

    const box = computeAccurateWorldBox(obj);
    const worldPt = new THREE.Vector3();
    if (!box.isEmpty()) {
      box.getCenter(worldPt);
    } else {
      worldPt.setFromMatrixPosition(obj.matrixWorld);
    }
    worldPt.project(activeCam);

    const sx = rect.left + (worldPt.x * 0.5 + 0.5) * rect.width;
    const sy = rect.top + (-worldPt.y * 0.5 + 0.5) * rect.height;
    return {
      x: Math.max(rect.left + 16, Math.min(rect.right - 24, sx)),
      y: Math.max(rect.top + 16, Math.min(rect.bottom - 24, sy)),
    };
  }

  private clearSceneContents(preserveSelectedAnimName = false): string | null {
    let prevClipName: string | null = null;
    if (preserveSelectedAnimName && this.selectedAnimId !== NONE_ANIM_ID) {
      const found = this.clipEntries.find((c) => c.id === this.selectedAnimId);
      prevClipName = found?.clip.name ?? null;
    }

    this.clearExplodeOffsets();
    this.clearSectionStencilHelpers();
    this.clearDefectEdgeHelpers();
    this.meshRestCenterMap.clear();
    this.meshRestVolumeMap.clear();
    this.unexplodedRestBox.makeEmpty();

    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.contentRoot);
    this.clipEntries = [];
    this.selectedAnimId = NONE_ANIM_ID;
    if (!preserveSelectedAnimName) {
      this.currentTimeSec = 0;
    }

    for (const sh of this.skeletonHelpers) {
      this.helperRoot.remove(sh);
      sh.dispose();
    }
    this.skeletonHelpers = [];

    const toDispose: THREE.Object3D[] = [...this.contentRoot.children];
    for (const child of toDispose) {
      this.disposeSubtree(child);
      this.contentRoot.remove(child);
    }
    return prevClipName;
  }

  private disposeSubtree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        if (mesh.geometry) {
          mesh.geometry.disposeBoundsTree?.();
          mesh.geometry.dispose();
        }
        const authored = mesh.userData?.__authoredMaterial ?? mesh.material;
        const mats = Array.isArray(authored)
          ? authored
          : authored
            ? [authored]
            : [];
        for (const m of mats) {
          if (
            m !== this.ghostMaterial &&
            m !== this.uvCheckerMaterial &&
            m !== this.skinWeightMaterial &&
            m !== this.normalsDefectMaterial
          ) {
            m.dispose();
          }
        }
      }
    });
  }

  private findNodeByIdOrName(
    idOrName: string,
    withinSubtree?: THREE.Object3D
  ): THREE.Object3D | null {
    const scopeRoot = withinSubtree ?? this.contentRoot;
    let found: THREE.Object3D | null = null;
    scopeRoot.traverse((obj) => {
      if (found || obj === this.contentRoot || obj.userData?.__isDiagnosticHelper) {
        return;
      }
      if (
        obj.userData?.nodeId === idOrName ||
        obj.name === idOrName ||
        obj.userData?.rawBoneName === idOrName
      ) {
        found = obj;
      }
    });
    return found;
  }

  private findTopLevelModelGroup(obj: THREE.Object3D): THREE.Object3D {
    let curr: THREE.Object3D = obj;
    while (curr.parent && curr.parent !== this.contentRoot) {
      curr = curr.parent;
    }
    return curr;
  }

  private computeDownwardSupportY(
    targetSubtree: THREE.Object3D,
    targetBox: THREE.Box3,
    groundY: number
  ): number {
    const excludeSet = new Set<THREE.Object3D>();
    targetSubtree.traverse((o) => excludeSet.add(o));

    const supportMeshes: THREE.Object3D[] = [];
    this.contentRoot.traverse((o) => {
      if (excludeSet.has(o) || o.userData?.__isDiagnosticHelper) return;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.geometry && !m.geometry.boundsTree) {
          const pos = m.geometry.getAttribute("position");
          if (pos && pos.count >= 3) {
            m.geometry.computeBoundsTree();
          }
        }
        supportMeshes.push(m);
      }
    });

    if (supportMeshes.length === 0) {
      return groundY;
    }

    const minX = targetBox.min.x;
    const maxX = targetBox.max.x;
    const minZ = targetBox.min.z;
    const maxZ = targetBox.max.z;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const insetX = (maxX - minX) * 0.1;
    const insetZ = (maxZ - minZ) * 0.1;

    const samplePoints: Array<[number, number]> = [
      [cx, cz],
      [minX + insetX, minZ + insetZ],
      [maxX - insetX, minZ + insetZ],
      [minX + insetX, maxZ - insetZ],
      [maxX - insetX, maxZ - insetZ],
    ];

    const rayOriginY = targetBox.max.y + 50;
    const raycaster = new THREE.Raycaster();
    const downDir = new THREE.Vector3(0, -1, 0);
    let highestHitY = Number.NEGATIVE_INFINITY;

    for (const [sx, sz] of samplePoints) {
      raycaster.set(new THREE.Vector3(sx, rayOriginY, sz), downDir);
      const hits = raycaster.intersectObjects(supportMeshes, false);
      for (const hit of hits) {
        if (hit.point.y <= targetBox.max.y + 0.05 && hit.point.y > highestHitY) {
          highestHitY = hit.point.y;
        }
      }
    }

    return Number.isFinite(highestHitY) ? highestHitY : groundY;
  }

  private normalizeImportedGltfScene(
    importedScene: THREE.Group,
    fallbackStem: string
  ): void {
    const directMeshes = importedScene.children.filter(
      (c) => (c as THREE.Mesh).isMesh
    );
    const directGroups = importedScene.children.filter(
      (c) => !(c as THREE.Mesh).isMesh && !(c as THREE.Camera).isCamera
    );

    if (directMeshes.length > 0 && directGroups.length === 0) {
      const wrapper = new THREE.Group();
      wrapper.name = importedScene.name || fallbackStem;
      wrapper.userData = {
        nodeId: wrapper.name,
        nodeKind: "model",
        badge: "Model",
        accent: GROUP_ACCENT_PALETTE[0],
      };
      for (const m of [...importedScene.children]) {
        if ((m as THREE.Camera).isCamera) {
          this.contentRoot.add(m);
        } else {
          wrapper.add(m);
        }
      }
      this.contentRoot.add(wrapper);
    } else {
      for (const child of [...importedScene.children]) {
        this.contentRoot.add(child);
      }
    }

    const boneCoverageMap = computeBoneSkinCoverageMap(this.contentRoot);
    let autoIdx = 1;

    this.contentRoot.traverse((obj) => {
      if (obj === this.contentRoot) return;
      if (!obj.name) {
        obj.name = `Node_${autoIdx}`;
      }
      if (!obj.userData) obj.userData = {};
      if (!obj.userData.nodeId) {
        obj.userData.nodeId = obj.name;
      }

      if ((obj as THREE.Bone).isBone) {
        const bone = obj as THREE.Bone;
        obj.userData.nodeKind = "bone";
        if (!obj.userData.axisConstraint) {
          obj.userData.axisConstraint =
            obj.parent && (obj.parent as THREE.Bone).isBone
              ? "3-DOF Ball"
              : "6-DOF Root";
        }
        if (!obj.userData.heatColor) {
          obj.userData.heatColor =
            GROUP_ACCENT_PALETTE[autoIdx % GROUP_ACCENT_PALETTE.length];
        }
        obj.userData.weightCoverage =
          boneCoverageMap.get(bone) ||
          obj.userData.weightCoverage ||
          "0.0% Verts";
      } else if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        if (m.geometry && !m.geometry.boundsTree) {
          const pos = m.geometry.getAttribute("position");
          if (pos && pos.count >= 3) {
            m.geometry.computeBoundsTree();
          }
        }
        this.rememberAuthoredMeshState(m);
        if (!obj.userData.operator) {
          const texInfo = inspectMaterialTextureMaps(m.material);
          if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
            obj.userData.operator = texInfo.hasBaseColorTexture
              ? "骨骼蒙皮 · PBR 贴图"
              : "骨骼蒙皮网格";
          } else {
            obj.userData.operator = texInfo.hasBaseColorTexture
              ? "glTF 网格 · PBR 贴图"
              : "glTF 标准网格";
          }
        }
      } else if (!(obj as THREE.Camera).isCamera) {
        const hasDirectBone = obj.children.some(
          (c) => (c as THREE.Bone).isBone
        );
        if (hasDirectBone || obj.userData.badge === "Armature") {
          obj.userData.nodeKind = "armature";
          obj.userData.badge = "Armature";
          obj.userData.accent = "#38BDF8";
        } else if (
          obj.userData.badge === "Socket" ||
          obj.name.startsWith("Socket_")
        ) {
          obj.userData.nodeKind = "socket";
          obj.userData.badge = "Socket";
          obj.userData.accent = "#F59E0B";
        } else if (obj.parent === this.contentRoot) {
          obj.userData.nodeKind = obj.userData.nodeKind || "model";
          obj.userData.badge = obj.userData.badge || "Model";
        } else {
          obj.userData.nodeKind = obj.userData.nodeKind || "group";
          obj.userData.badge = obj.userData.badge || "Group";
        }
      }
      autoIdx += 1;
    });

    snapshotRestTransformsRecursive(this.contentRoot);
    this.captureRestExplodeMetrics();
  }

  private registerImportedClips(
    animations: THREE.AnimationClip[],
    preferredClipName?: string | null
  ): void {
    for (const clip of animations) {
      let ownerGroup: THREE.Object3D | null = null;
      if (clip.tracks.length > 0) {
        for (const tr of clip.tracks) {
          const parsed = THREE.PropertyBinding.parseTrackName(tr.name);
          const targetNode = THREE.PropertyBinding.findNode(
            this.contentRoot,
            parsed.nodeName
          ) as THREE.Object3D | null;
          if (targetNode && targetNode !== this.contentRoot) {
            ownerGroup = this.findTopLevelModelGroup(targetNode);
            break;
          }
        }
      }
      if (!ownerGroup && this.contentRoot.children.length > 0) {
        ownerGroup = this.contentRoot.children[0];
      }

      const modelGroupId = ownerGroup
        ? String(ownerGroup.userData?.nodeId || ownerGroup.name)
        : "asset_root";
      const modelLabel = ownerGroup ? ownerGroup.name : this.sceneName;
      const clipId = `${modelGroupId}::${clip.name}`;

      const entry: StoredClipEntry = {
        id: clipId,
        clip,
        modelGroupId,
        modelLabel,
        fps: 30,
        isLoop: true,
      };
      const existingIdx = this.clipEntries.findIndex(
        (c) => c.id === clipId || c.clip.name === clip.name
      );
      if (existingIdx >= 0) {
        this.clipEntries[existingIdx] = entry;
      } else {
        this.clipEntries.push(entry);
      }
    }

    if (preferredClipName) {
      const matched = this.clipEntries.find(
        (c) => c.clip.name === preferredClipName
      );
      if (matched) {
        this.selectedAnimId = matched.id;
        return;
      }
    }
    this.syncDefaultSelectedAnim();
  }

  private syncDefaultSelectedAnim(): void {
    if (this.clipEntries.length === 0) {
      this.selectedAnimId = NONE_ANIM_ID;
      return;
    }
    if (
      this.selectedAnimId === NONE_ANIM_ID ||
      !this.clipEntries.some((c) => c.id === this.selectedAnimId)
    ) {
      this.selectedAnimId = this.clipEntries[0].id;
    }
  }

  private async runWithCleanRestPose<T>(fn: () => T): Promise<T> {
    const savedExplode = this.explodePercent;
    const savedTime = this.currentTimeSec;
    const savedAnim = this.selectedAnimId;

    this.clearExplodeOffsets();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.contentRoot);
    restoreRestTransformsRecursive(this.contentRoot);
    this.contentRoot.updateMatrixWorld(true);
    this.updateSkinnedMeshesSync();

    try {
      return fn();
    } finally {
      this.applyAnimationTimeSync(savedAnim, savedTime);
      if (savedExplode > 0) {
        this.applyExplodeFactor((savedExplode / 100) * 0.95);
      }
    }
  }

  computeDiagnostics(
    groundY = 0,
    overlapTolerance = 0.005
  ): SceneSpatialDiagnostics {
    const savedExplode = this.explodePercent;
    if (savedExplode > 0) {
      this.clearExplodeOffsets();
    }

    try {
      this.contentRoot.updateMatrixWorld(true);

      let totalTriangles = 0;
      let meshCount = 0;
      let drawCallCount = 0;
      let boneCount = 0;
      let openEdgeTotal = 0;
      let nonManifoldEdgeTotal = 0;
      let windingConflictTotal = 0;
      let degenerateTriTotal = 0;
      const nonManifoldNodes: string[] = [];
      const missingUvNodes: string[] = [];
      const unskinnedCandidateNodes: string[] = [];

      this.contentRoot.traverse((obj) => {
        if (obj.userData?.__isDiagnosticHelper) return;
        if ((obj as THREE.Bone).isBone) {
          boneCount += 1;
          return;
        }
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        meshCount += 1;
        const mats = Array.isArray(mesh.material) ? mesh.material.length : 1;
        drawCallCount += Math.max(1, mats);
        const nodeId = String(mesh.userData?.nodeId || mesh.name || mesh.uuid);

        const instCount = (obj as THREE.InstancedMesh).isInstancedMesh
          ? Math.max(1, (obj as THREE.InstancedMesh).count)
          : 1;
        totalTriangles += countGeometryTriangles(mesh.geometry) * instCount;

        const topo = this.getOrAnalyzeMeshTopology(mesh);
        openEdgeTotal += topo.openEdgeCount;
        nonManifoldEdgeTotal += topo.nonManifoldEdgeCount;
        windingConflictTotal += topo.windingConflictCount;
        degenerateTriTotal += topo.degenerateTriCount;
        if (!topo.isManifold) {
          nonManifoldNodes.push(nodeId);
        }
        if (!mesh.geometry.getAttribute("uv")) {
          missingUvNodes.push(nodeId);
        }
        const hasBoneAncestor = (() => {
          let p = mesh.parent;
          while (p && p !== this.contentRoot) {
            if ((p as THREE.Bone).isBone) return true;
            p = p.parent;
          }
          return false;
        })();
        if (!(mesh as THREE.SkinnedMesh).isSkinnedMesh && !hasBoneAncestor) {
          unskinnedCandidateNodes.push(nodeId);
        }
      });

      const unskinnedNodes = boneCount > 0 ? unskinnedCandidateNodes : [];

      const sceneBox = computeAccurateWorldBox(this.contentRoot);
      const groundOffsetY = sceneBox.isEmpty()
        ? 0
        : formatNumber(sceneBox.min.y - groundY, 4);

      const minArr: [number, number, number] = sceneBox.isEmpty()
        ? [0, 0, 0]
        : [
            formatNumber(sceneBox.min.x, 3),
            formatNumber(sceneBox.min.y, 3),
            formatNumber(sceneBox.min.z, 3),
          ];
      const maxArr: [number, number, number] = sceneBox.isEmpty()
        ? [0, 0, 0]
        : [
            formatNumber(sceneBox.max.x, 3),
            formatNumber(sceneBox.max.y, 3),
            formatNumber(sceneBox.max.z, 3),
          ];
      const sizeVec = sceneBox.isEmpty()
        ? new THREE.Vector3(0, 0, 0)
        : sceneBox.getSize(new THREE.Vector3());
      const sizeArr: [number, number, number] = [
        formatNumber(sizeVec.x, 3),
        formatNumber(sizeVec.y, 3),
        formatNumber(sizeVec.z, 3),
      ];

      const topAssemblies = this.contentRoot.children.filter(
        (c) => !(c as THREE.Camera).isCamera && !c.userData?.__isDiagnosticHelper
      );
      const assemblyBoxes: Array<{
        obj: THREE.Object3D;
        id: string;
        name: string;
        box: THREE.Box3;
      }> = [];

      for (const asm of topAssemblies) {
        const b = computeAccurateWorldBox(asm);
        if (!b.isEmpty()) {
          assemblyBoxes.push({
            obj: asm,
            id: String(asm.userData?.nodeId || asm.name),
            name: asm.name || String(asm.userData?.nodeId || "Model"),
            box: b,
          });
        }
      }

      const overlaps: AabbOverlapItem[] = [];
      for (let i = 0; i < assemblyBoxes.length; i++) {
        for (let j = i + 1; j < assemblyBoxes.length; j++) {
          const a = assemblyBoxes[i];
          const b = assemblyBoxes[j];
          if (
            a.obj.userData?.badge === "Group" ||
            b.obj.userData?.badge === "Group"
          ) {
            continue;
          }
          const shrinkA = a.box.clone().expandByScalar(-overlapTolerance);
          const shrinkB = b.box.clone().expandByScalar(-overlapTolerance);
          if (
            shrinkA.max.x > shrinkA.min.x &&
            shrinkA.max.y > shrinkA.min.y &&
            shrinkA.max.z > shrinkA.min.z &&
            shrinkB.max.x > shrinkB.min.x &&
            shrinkB.max.y > shrinkB.min.y &&
            shrinkB.max.z > shrinkB.min.z &&
            shrinkA.intersectsBox(shrinkB)
          ) {
            const inter = shrinkA.intersect(shrinkB);
            const interSize = inter.getSize(new THREE.Vector3());
            const vol = interSize.x * interSize.y * interSize.z;
            if (vol > 1e-6) {
              overlaps.push({
                node_a: a.id,
                node_b: b.id,
                intersection_volume: formatNumber(vol, 5),
              });
            }
          }
        }
      }

      const hoverItems: HoverDiagnosticItem[] = [];
      let maxHoverGap = 0;
      for (const item of assemblyBoxes) {
        const supportY = this.computeDownwardSupportY(
          item.obj,
          item.box,
          groundY
        );
        const rawGap = item.box.min.y - supportY;
        const gap =
          Math.abs(rawGap) <= 0.005 ? 0 : formatNumber(Math.max(0, rawGap), 4);
        if (gap > maxHoverGap) {
          maxHoverGap = gap;
        }
        hoverItems.push({
          id: item.id,
          name: item.name,
          min_y: formatNumber(item.box.min.y, 4),
          support_y: formatNumber(supportY, 4),
          hover_gap: gap,
          grounded: gap <= 0.015,
        });
      }

      return {
        isManifold: meshCount > 0 && nonManifoldNodes.length === 0,
        nonManifoldNodes,
        openEdgeTotal,
        nonManifoldEdgeTotal,
        windingConflictTotal,
        degenerateTriTotal,
        totalTriangles,
        totalTrianglesLabel: formatTrisLabel(totalTriangles),
        meshCount,
        drawCallCount,
        missingUvNodes,
        unskinnedNodes,
        groundOffsetY,
        boneCount,
        dofCount: boneCount * 3,
        boundingBoxMin: minArr,
        boundingBoxMax: maxArr,
        boundingBoxSize: sizeArr,
        boundingBoxLabel: formatBoundsDimensions(sizeVec),
        overlapCount: overlaps.length,
        overlaps,
        maxHoverGap,
        isGrounded: maxHoverGap <= 0.015,
        hoverItems,
      };
    } finally {
      if (savedExplode > 0) {
        this.applyExplodeFactor((savedExplode / 100) * 0.95);
      }
    }
  }

  getSnapshot(): SceneSnapshot {
    if (this.cachedSnapshot) {
      return this.cachedSnapshot;
    }

    const savedExplode = this.explodePercent;
    if (savedExplode > 0) {
      this.clearExplodeOffsets();
    }

    try {
      this.contentRoot.updateMatrixWorld(true);
      const groups: SceneTreeGroupNode[] = [];
      const meshes: SceneTreeMeshNode[] = [];
      const joints: SceneTreeJointNode[] = [];
      let embeddedCameraFound = false;
      let groupColorSeq = 0;

      const recordMeshNode = (
        m: THREE.Mesh,
        parentGroupId: string | null,
        nodePath: string,
        parentBoneName?: string
      ) => {
        const childId = String(m.userData?.nodeId || m.name || m.uuid);
        const childName = m.name || childId;
        const tris = countGeometryTriangles(m.geometry);
        const mBox = computeAccurateWorldBox(m);
        const mSize = mBox.isEmpty()
          ? new THREE.Vector3(0, 0, 0)
          : mBox.getSize(new THREE.Vector3());
        const pivotW = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld);
        const authoredMat = (m.userData?.__authoredMaterial ?? m.material) as
          | THREE.Material
          | THREE.Material[]
          | undefined;
        const topo = this.getOrAnalyzeMeshTopology(m);
        const texInfo = inspectMaterialTextureMaps(authoredMat);

        meshes.push({
          id: childId,
          groupId: parentGroupId,
          ...(parentBoneName ? { parentBoneName } : {}),
          name: childName,
          nodePath,
          operator: String(m.userData?.operator || "glTF 标准网格"),
          triangles: tris,
          trianglesLabel: formatTrisLabel(tris),
          dimensionsLabel: formatBoundsDimensions(mSize),
          isSkinned: Boolean((m as THREE.SkinnedMesh).isSkinnedMesh),
          isManifold: topo.isManifold,
          topology: {
            isManifold: topo.isManifold,
            openEdgeCount: topo.openEdgeCount,
            nonManifoldEdgeCount: topo.nonManifoldEdgeCount,
            windingConflictCount: topo.windingConflictCount,
            degenerateTriCount: topo.degenerateTriCount,
          },
          hasUv: Boolean(m.geometry.getAttribute("uv")),
          hasVertexColors: Boolean(
            m.userData?.__authoredColorAttr ?? m.geometry.getAttribute("color")
          ),
          hasBaseColorTexture: texInfo.hasBaseColorTexture,
          textureMapNames: texInfo.textureMapNames,
          colorHex: extractMaterialHex(authoredMat),
          localPivotWorld: [
            formatNumber(pivotW.x, 4),
            formatNumber(pivotW.y, 4),
            formatNumber(pivotW.z, 4),
          ],
          worldBounds: boxToSummary(mBox),
        });
      };

      const visitGroupChildren = (
        container: THREE.Object3D,
        parentGroupId: string | null,
        parentPath: string,
        parentBoneName?: string
      ) => {
        for (const child of container.children) {
          if (child.userData?.__isDiagnosticHelper) continue;
          if ((child as THREE.Camera).isCamera) {
            embeddedCameraFound = true;
            continue;
          }
          if ((child as THREE.Bone).isBone) {
            continue;
          }

          const childId = String(
            child.userData?.nodeId || child.name || child.uuid
          );
          const childName = child.name || childId;
          const nodePath = `${parentPath}/${childName}`;

          if ((child as THREE.Mesh).isMesh) {
            recordMeshNode(
              child as THREE.Mesh,
              parentGroupId,
              nodePath,
              parentBoneName
            );
            continue;
          }

          const hasDirectBone = child.children.some(
            (c) => (c as THREE.Bone).isBone
          );
          const badge: "Model" | "Group" | "Socket" | "Armature" =
            hasDirectBone || child.userData?.badge === "Armature"
              ? "Armature"
              : child.userData?.badge === "Socket" ||
                  child.userData?.nodeKind === "socket" ||
                  childName.startsWith("Socket_")
                ? "Socket"
                : child.userData?.badge === "Group"
                  ? "Group"
                  : parentGroupId === null
                    ? "Model"
                    : "Group";
          const accent =
            badge === "Armature"
              ? "#38BDF8"
              : badge === "Socket"
                ? "#F59E0B"
                : String(
                    child.userData?.accent ||
                      GROUP_ACCENT_PALETTE[
                        groupColorSeq++ % GROUP_ACCENT_PALETTE.length
                      ]
                  );

          const wp = new THREE.Vector3().setFromMatrixPosition(
            child.matrixWorld
          );
          groups.push({
            id: childId,
            parentGroupId,
            name: childName,
            nodePath,
            badge,
            accent,
            operator:
              typeof child.userData?.operator === "string"
                ? child.userData.operator
                : undefined,
            position: [
              formatNumber(child.position.x, 4),
              formatNumber(child.position.y, 4),
              formatNumber(child.position.z, 4),
            ],
            worldPosition: [
              formatNumber(wp.x, 4),
              formatNumber(wp.y, 4),
              formatNumber(wp.z, 4),
            ],
          });

          if (hasDirectBone) {
            const topModel = this.findTopLevelModelGroup(child);
            const topModelId =
              topModel !== this.contentRoot
                ? String(topModel.userData?.nodeId || topModel.name)
                : null;

            const visitBones = (
              bone: THREE.Bone,
              parentBoneId: string | null,
              parentBoneLabel: string | null,
              boneBasePath: string
            ) => {
              const bId = String(
                bone.userData?.nodeId || bone.name || bone.uuid
              );
              const bName = bone.name || bId;
              const bPath = `${boneBasePath}/${bName}`;
              const { head, tail } = computeBoneHeadTailWorld(bone);
              joints.push({
                id: bId,
                armatureGroupId: childId,
                modelGroupId: topModelId,
                name: bName,
                parentId: parentBoneId,
                parentName: parentBoneLabel,
                nodePath: bPath,
                axisConstraint: String(
                  bone.userData?.axisConstraint || "3-DOF Ball"
                ),
                weightCoverage: String(
                  bone.userData?.weightCoverage || "0.0% Verts"
                ),
                heatColor: String(bone.userData?.heatColor || "#38BDF8"),
                headWorld: [
                  formatNumber(head[0], 4),
                  formatNumber(head[1], 4),
                  formatNumber(head[2], 4),
                ],
                tailWorld: [
                  formatNumber(tail[0], 4),
                  formatNumber(tail[1], 4),
                  formatNumber(tail[2], 4),
                ],
              });
              for (const sub of bone.children) {
                if ((sub as THREE.Bone).isBone) {
                  visitBones(sub as THREE.Bone, bId, bName, bPath);
                }
              }
              visitGroupChildren(bone, childId, bPath, bName);
            };

            for (const bChild of child.children) {
              if ((bChild as THREE.Bone).isBone) {
                visitBones(bChild as THREE.Bone, null, null, nodePath);
              }
            }
          }

          visitGroupChildren(child, childId, nodePath);
        }
      };

      const rootName = this.sceneName || "Asset_Root";
      visitGroupChildren(this.contentRoot, null, `/${rootName}`);

      const clips: SceneAnimClipMeta[] = this.clipEntries.map((entry) => {
        const dur = Math.max(0.1, Number(entry.clip.duration.toFixed(3)));
        const timeSet = new Set<number>([0, 1]);
        for (const tr of entry.clip.tracks) {
          for (let i = 0; i < tr.times.length; i++) {
            const norm = Math.max(0, Math.min(1, tr.times[i] / dur));
            timeSet.add(Number(norm.toFixed(3)));
          }
        }
        const keyframes = Array.from(timeSet).sort((a, b) => a - b);
        return {
          id: entry.id,
          clipName: entry.clip.name,
          modelGroupId: entry.modelGroupId,
          modelLabel: entry.modelLabel,
          durationSec: dur,
          fps: entry.fps,
          trackCount: entry.clip.tracks.length,
          keyframeNormalized: keyframes.slice(0, 24),
          isLoop: entry.isLoop,
        };
      });

      const diagnostics = this.computeDiagnostics(0, 0.005);
      const fileName = this.activePath
        ? (this.activePath.split("/").pop() ?? this.activePath)
        : `${this.sceneName}.glb`;

      const snap: SceneSnapshot = {
        revision: this.revision,
        hasScene: this.hasScene,
        activePath: this.activePath,
        latestMtimeMs: this.latestMtimeMs,
        fileName,
        rootLabel: `Asset · ${rootName}`,
        hasEmbeddedCamera: embeddedCameraFound,
        selectedAnimId: this.selectedAnimId,
        groups,
        meshes,
        joints,
        clips,
        diagnostics,
      };

      this.cachedSnapshot = snap;
      return snap;
    } finally {
      if (savedExplode > 0) {
        this.applyExplodeFactor((savedExplode / 100) * 0.95);
      }
    }
  }

  private async loadWorkspaceGlbInternal(
    targetPath: string,
    preserveViewportState: boolean
  ): Promise<SceneSnapshot> {
    const [statRes, readRes] = await Promise.all([
      invoke<{ path: string; name: string; size: number; mtime_ms?: number }>(
        "StatPath",
        { path: targetPath }
      ),
      invoke<{ content: string }>("ReadFile", {
        path: targetPath,
        encoding: "base64",
      }),
    ]);

    const glbBuf = base64ToArrayBuffer(readRes.content);
    const gltf = await this.gltfLoader.parseAsync(glbBuf, "./");

    const prevClipName = this.clearSceneContents(preserveViewportState);
    const stem = statRes.name.replace(/\.glb$/i, "") || "Asset";
    this.activePath = statRes.path;
    this.latestMtimeMs =
      typeof statRes.mtime_ms === "number" ? statRes.mtime_ms : Date.now();
    this.sceneName = gltf.scene.name || stem;
    this.contentRoot.name = this.sceneName;
    this.hasScene = true;

    this.normalizeImportedGltfScene(gltf.scene, stem);
    this.rebuildSkeletonHelpers();
    this.registerImportedClips(gltf.animations ?? [], prevClipName);
    this.applyAnimationTimeSync(
      this.selectedAnimId,
      preserveViewportState ? this.currentTimeSec : 0
    );
    this.applyInteractiveDisplayOverrides();

    await invoke("SetAppWindowState", {
      title: statRes.name,
      target: { path: statRes.path },
      close_guard: false,
    }).catch(() => undefined);

    this.emitChange();
    this.renderInteractiveFrame();
    return this.getSnapshot();
  }

  async reloadActiveGlbFromDisk(): Promise<SceneSnapshot | null> {
    if (!this.activePath) return null;
    return this.loadWorkspaceGlbInternal(this.activePath, true);
  }

  async toolOpenGlb(args: Record<string, unknown>): Promise<unknown> {
    const targetPath =
      typeof args.path === "string" && args.path.trim()
        ? args.path.trim()
        : this.activePath;
    if (!targetPath) {
      throw new Error(
        "open_glb requires a workspace .glb path (e.g. workspaces/desktop/asset.glb)"
      );
    }

    const isReload = Boolean(args.reload) || targetPath === this.activePath;
    const snap = await this.loadWorkspaceGlbInternal(targetPath, isReload);

    return {
      ok: true,
      path: snap.activePath,
      scene_name: this.sceneName,
      reloaded: isReload,
      mesh_count: snap.diagnostics.meshCount,
      bone_count: snap.diagnostics.boneCount,
      triangle_count: snap.diagnostics.totalTriangles,
      is_manifold: snap.diagnostics.isManifold,
      open_edge_total: snap.diagnostics.openEdgeTotal,
      winding_conflict_total: snap.diagnostics.windingConflictTotal,
      clip_names: snap.clips.map((c) => c.clipName),
    };
  }

  async toolInspectGlb(args: Record<string, unknown>): Promise<unknown> {
    const groundY = typeof args.ground_y === "number" ? args.ground_y : 0;
    const overlapTol =
      typeof args.overlap_tolerance === "number"
        ? args.overlap_tolerance
        : 0.005;
    const diag = await this.runWithCleanRestPose(() =>
      this.computeDiagnostics(groundY, overlapTol)
    );
    const snap = this.getSnapshot();

    return {
      ok: true,
      path: this.activePath,
      scene_name: this.sceneName,
      is_manifold: diag.isManifold,
      non_manifold_nodes: diag.nonManifoldNodes,
      topology_summary: {
        is_manifold: diag.isManifold,
        open_edge_total: diag.openEdgeTotal,
        non_manifold_edge_total: diag.nonManifoldEdgeTotal,
        winding_conflict_total: diag.windingConflictTotal,
        degenerate_tri_total: diag.degenerateTriTotal,
      },
      triangle_count: diag.totalTriangles,
      mesh_count: diag.meshCount,
      draw_call_count: diag.drawCallCount,
      missing_uv_nodes: diag.missingUvNodes,
      unskinned_nodes: diag.unskinnedNodes,
      ground_offset_y: diag.groundOffsetY,
      bone_count: diag.boneCount,
      dof_count: diag.dofCount,
      bounding_box: {
        min: diag.boundingBoxMin,
        max: diag.boundingBoxMax,
        size: diag.boundingBoxSize,
      },
      overlap_count: diag.overlapCount,
      aabb_overlaps: diag.overlaps,
      max_hover_gap: diag.maxHoverGap,
      is_grounded: diag.isGrounded,
      hover_diagnostics: diag.hoverItems,
      groups: snap.groups,
      meshes: snap.meshes.map((m) => ({
        id: m.id,
        name: m.name,
        node_path: m.nodePath,
        group_id: m.groupId,
        ...(m.parentBoneName ? { parent_bone: m.parentBoneName } : {}),
        operator: m.operator,
        triangles: m.triangles,
        is_skinned: m.isSkinned,
        is_manifold: m.isManifold,
        open_edge_count: m.topology.openEdgeCount,
        non_manifold_edge_count: m.topology.nonManifoldEdgeCount,
        winding_conflict_count: m.topology.windingConflictCount,
        degenerate_tri_count: m.topology.degenerateTriCount,
        has_uv: m.hasUv,
        has_vertex_colors: m.hasVertexColors,
        has_base_color_texture: m.hasBaseColorTexture,
        texture_maps: m.textureMapNames,
        local_pivot_world: m.localPivotWorld,
        world_bounds: m.worldBounds,
      })),
      bones: snap.joints.map((j) => ({
        id: j.id,
        name: j.name,
        parent: j.parentName,
        armature_id: j.armatureGroupId,
        axis_constraint: j.axisConstraint,
        weight_coverage: j.weightCoverage,
        head_world: j.headWorld,
        tail_world: j.tailWorld,
      })),
      animations: snap.clips.map((c) => ({
        id: c.id,
        name: c.clipName,
        model_group_id: c.modelGroupId,
        duration_sec: c.durationSec,
        track_count: c.trackCount,
        is_loop: c.isLoop,
      })),
    };
  }

  async toolMeasureSpatial(args: Record<string, unknown>): Promise<unknown> {
    return this.runWithCleanRestPose(() => {
      this.contentRoot.updateMatrixWorld(true);
      const explicitMode = typeof args.mode === "string" ? args.mode : "";

      if (explicitMode === "sightline" || typeof args.target_id === "string") {
        const targetId =
          typeof args.target_id === "string" ? args.target_id.trim() : "";
        if (!targetId) {
          throw new Error("measure_spatial sightline mode requires target_id");
        }
        const targetObj = this.findNodeByIdOrName(targetId);
        if (!targetObj) {
          throw new Error(`Target node "${targetId}" not found`);
        }

        let viewOrigin: [number, number, number];
        if (Array.isArray(args.origin) && args.origin.length >= 3) {
          viewOrigin = [
            Number(args.origin[0]),
            Number(args.origin[1]),
            Number(args.origin[2]),
          ];
        } else {
          const { center, radius } = this.computeSceneFraming(null);
          const yawRad =
            typeof args.yaw_deg === "number"
              ? THREE.MathUtils.degToRad(args.yaw_deg)
              : this.yaw;
          const pitchRad =
            typeof args.pitch_deg === "number"
              ? THREE.MathUtils.degToRad(args.pitch_deg)
              : this.pitch;
          const dist = radius * 2.45;
          const cp = Math.cos(pitchRad);
          viewOrigin = [
            center.x - Math.sin(yawRad) * cp * dist,
            center.y + Math.sin(pitchRad) * dist,
            center.z + Math.cos(yawRad) * cp * dist,
          ];
        }

        const ignoreSet = new Set<THREE.Object3D>();
        if (Array.isArray(args.ignore_ids)) {
          for (const rawId of args.ignore_ids as unknown[]) {
            const obj = this.findNodeByIdOrName(String(rawId ?? ""));
            if (obj) ignoreSet.add(obj);
          }
        }

        return probeCameraSightlineOcclusion({
          root: this.contentRoot,
          targetObject: targetObj,
          targetId,
          viewOrigin,
          ignoreObjects: ignoreSet.size > 0 ? ignoreSet : undefined,
        });
      }

      const isRay =
        explicitMode === "ray" ||
        (Array.isArray(args.origin) && Array.isArray(args.direction));

      if (isRay) {
        if (
          !Array.isArray(args.origin) ||
          args.origin.length < 3 ||
          !Array.isArray(args.direction) ||
          args.direction.length < 3
        ) {
          throw new Error(
            "measure_spatial ray mode requires [x,y,z] origin and [dx,dy,dz] direction"
          );
        }
        const targetIds = Array.isArray(args.target_ids)
          ? (args.target_ids as unknown[]).map((v) => String(v))
          : [];
        const targetObjects = targetIds
          .map((tid) => this.findNodeByIdOrName(tid))
          .filter((o): o is THREE.Object3D => o !== null);
        return probeDirectionalSurfaceRay({
          root: this.contentRoot,
          targetObjects: targetObjects.length > 0 ? targetObjects : undefined,
          origin: [
            Number(args.origin[0]),
            Number(args.origin[1]),
            Number(args.origin[2]),
          ],
          direction: [
            Number(args.direction[0]),
            Number(args.direction[1]),
            Number(args.direction[2]),
          ],
          maxDistance:
            typeof args.max_distance === "number"
              ? args.max_distance
              : undefined,
        });
      }

      const idA = typeof args.node_a === "string" ? args.node_a.trim() : "";
      const idB = typeof args.node_b === "string" ? args.node_b.trim() : "";
      if (!idA || !idB) {
        throw new Error("measure_spatial pair mode requires node_a and node_b");
      }
      const nodeA = this.findNodeByIdOrName(idA);
      const nodeB = this.findNodeByIdOrName(idB);
      if (!nodeA) throw new Error(`Node "${idA}" not found`);
      if (!nodeB) throw new Error(`Node "${idB}" not found`);
      return measurePairwiseSpatialRelation(nodeA, nodeB, idA, idB);
    });
  }

  async toolAuditAnimation(args: Record<string, unknown>): Promise<unknown> {
    if (this.clipEntries.length === 0) {
      return {
        ok: true,
        clip_count: 0,
        all_passed: true,
        clips: [],
      };
    }

    const reqName =
      typeof args.clip_name === "string" && args.clip_name.trim()
        ? args.clip_name.trim()
        : null;
    const selectedEntries = reqName
      ? this.clipEntries.filter(
          (c) => c.clip.name === reqName || c.id === reqName
        )
      : this.clipEntries;

    if (reqName && selectedEntries.length === 0) {
      throw new Error(`Animation clip "${reqName}" not found`);
    }

    const sampleFrames =
      typeof args.sample_frames === "number" ? args.sample_frames : 20;
    const groundY = typeof args.ground_y === "number" ? args.ground_y : 0;
    const stretchThreshold =
      typeof args.stretch_threshold === "number"
        ? args.stretch_threshold
        : 1.65;

    const clipReports = await this.runWithCleanRestPose(() =>
      auditAnimationClips({
        contentRoot: this.contentRoot,
        clips: selectedEntries.map((e) => e.clip),
        restoreRestPose: () =>
          restoreRestTransformsRecursive(this.contentRoot),
        sampleFrames,
        groundY,
        stretchThreshold,
      })
    );

    const allPassed = clipReports.every((rep) => {
      const seam = rep.loop_seam as { seam_closed?: boolean };
      const ground = rep.ground_envelope as {
        has_ground_penetration?: boolean;
      };
      const skin = rep.skin_distortion as {
        has_severe_distortion?: boolean;
      };
      return (
        Boolean(seam?.seam_closed) &&
        !ground?.has_ground_penetration &&
        !skin?.has_severe_distortion
      );
    });

    this.applyInteractiveDisplayOverrides();
    this.renderInteractiveFrame();

    return {
      ok: true,
      path: this.activePath,
      clip_count: clipReports.length,
      all_passed: allPassed,
      clips: clipReports,
    };
  }

  async toolRenderViews(args: Record<string, unknown>): Promise<unknown> {
    const outputPath =
      typeof args.output_path === "string" ? args.output_path.trim() : "";
    if (!outputPath) {
      throw new Error("render_views requires output_path");
    }

    const mode: "quad" | "six_ortho" | "turntable" | "sequence" | "single" =
      args.mode === "six_ortho" ||
      args.mode === "turntable" ||
      args.mode === "sequence" ||
      args.mode === "single"
        ? args.mode
        : "quad";
    const tileW = Math.max(
      120,
      Math.min(1280, Math.round(Number(args.tile_width ?? 480)))
    );
    const tileH = Math.max(
      90,
      Math.min(960, Math.round(Number(args.tile_height ?? 360)))
    );
    const customYaw =
      typeof args.yaw_deg === "number"
        ? THREE.MathUtils.degToRad(args.yaw_deg)
        : undefined;
    const customPitch =
      typeof args.pitch_deg === "number"
        ? THREE.MathUtils.degToRad(args.pitch_deg)
        : undefined;
    const forceProj: "perspective" | "orthographic" | undefined =
      args.projection === "orthographic" || args.projection === "perspective"
        ? args.projection
        : undefined;

    const requestedClipArg =
      typeof args.clip_name === "string" && args.clip_name.trim()
        ? args.clip_name.trim()
        : this.selectedAnimId;

    const tempIsolate = Array.isArray(args.isolate_ids)
      ? new Set(
          (args.isolate_ids as unknown[])
            .map((v) => String(v ?? "").trim())
            .filter(Boolean)
        )
      : null;
    const tempHide = Array.isArray(args.hide_ids)
      ? new Set(
          (args.hide_ids as unknown[])
            .map((v) => String(v ?? "").trim())
            .filter(Boolean)
        )
      : new Set<string>();
    const tempFocus =
      typeof args.focus_id === "string" && args.focus_id.trim()
        ? new Set([args.focus_id.trim()])
        : tempIsolate && tempIsolate.size > 0
          ? tempIsolate
          : null;
    const tempGhostContext = args.context_mode === "ghost";
    const tempShading: ViewportShadingMode =
      args.shading === "wireframe_overlay" ||
      args.shading === "uv_checker" ||
      args.shading === "skin_weights" ||
      args.shading === "normals_defect"
        ? args.shading
        : "lit";

    let tempSectionCut: SectionCutSpec | null = null;
    if (args.clip_plane && typeof args.clip_plane === "object") {
      const cpObj = args.clip_plane as Record<string, unknown>;
      const ax: "x" | "y" | "z" =
        cpObj.axis === "x" || cpObj.axis === "z" ? cpObj.axis : "y";
      const rawOff = typeof cpObj.offset === "number" ? cpObj.offset : 0;
      const pct =
        Math.abs(rawOff) <= 1 && rawOff !== 0 ? rawOff * 100 : rawOff;
      tempSectionCut = {
        axis: ax,
        offsetPercent: Math.max(-48, Math.min(48, pct)),
        flip: Boolean(cpObj.flip),
      };
    }

    const tempExplodeFactor =
      typeof args.explode_factor === "number"
        ? Math.max(0, Math.min(1, args.explode_factor)) * 0.95
        : 0;

    const renderer = this.ensureRenderer();
    const prevSize = renderer.getSize(new THREE.Vector2());
    const prevPixelRatio = renderer.getPixelRatio();
    const prevAnimId = this.selectedAnimId;
    const prevTime = this.currentTimeSec;

    let outWidth = tileW;
    let outHeight = tileH;
    let frameCount = 1;

    if (mode === "quad") {
      outWidth = tileW * 2;
      outHeight = tileH * 2;
    } else if (mode === "six_ortho") {
      outWidth = tileW * 3;
      outHeight = tileH * 2;
    } else if (mode === "turntable" || mode === "sequence") {
      frameCount = Math.max(
        2,
        Math.min(
          12,
          Math.round(
            Number(args.frame_count ?? (mode === "turntable" ? 6 : 4))
          )
        )
      );
      outWidth = tileW * frameCount;
      outHeight = tileH;
    }

    const compositeCanvas = document.createElement("canvas");
    compositeCanvas.width = outWidth;
    compositeCanvas.height = outHeight;
    const ctx2d = compositeCanvas.getContext("2d");
    if (!ctx2d) {
      throw new Error("Failed to allocate 2D composite canvas");
    }

    const applyTempSpec = () => {
      this.applyDisplaySpec({
        shading: tempShading,
        hiddenIds: tempHide,
        isolateIds: tempIsolate && tempIsolate.size > 0 ? tempIsolate : null,
        ghostContext: tempGhostContext,
        highlightIds: new Set<string>(),
        sectionCut: tempSectionCut,
        explodeFactor: tempExplodeFactor,
      });
    };

    try {
      renderer.setPixelRatio(1);
      renderer.setSize(tileW, tileH, false);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, tileW, tileH);

      const drawTileStamp = (x: number, y: number, label: string) => {
        ctx2d.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx2d.fillRect(
          x + 8,
          y + 8,
          Math.min(tileW - 16, label.length * 8 + 16),
          22
        );
        ctx2d.fillStyle = "#F8FAFC";
        ctx2d.font = "bold 12px monospace";
        ctx2d.fillText(label, x + 15, y + 23);
      };

      const sampleTime =
        typeof args.time_sec === "number" ? args.time_sec : this.currentTimeSec;

      if (mode === "single") {
        this.applyAnimationTimeSync(requestedClipArg, sampleTime);
        applyTempSpec();
        const cam = this.configureCamerasForSize(
          tileW,
          tileH,
          customYaw,
          customPitch,
          tempFocus,
          true,
          forceProj
        );
        renderer.clearStencil();
        renderer.render(this.scene, cam);
        ctx2d.drawImage(renderer.domElement, 0, 0, tileW, tileH);
      } else if (mode === "quad") {
        this.applyAnimationTimeSync(requestedClipArg, sampleTime);
        applyTempSpec();
        const singleCam = this.configureCamerasForSize(
          tileW,
          tileH,
          customYaw,
          customPitch,
          tempFocus,
          true,
          forceProj
        );

        const quadSpecs: Array<{
          x: number;
          y: number;
          label: string;
          cam: THREE.Camera;
        }> = [
          { x: 0, y: 0, label: "TOP", cam: this.orthoTopCam },
          { x: tileW, y: 0, label: "FRONT", cam: this.orthoFrontCam },
          { x: 0, y: tileH, label: "RIGHT", cam: this.orthoRightCam },
          {
            x: tileW,
            y: tileH,
            label: forceProj === "orthographic" ? "ORTHO" : "PERSPECTIVE",
            cam: singleCam,
          },
        ];

        for (const q of quadSpecs) {
          renderer.clearStencil();
          renderer.render(this.scene, q.cam);
          ctx2d.drawImage(renderer.domElement, q.x, q.y, tileW, tileH);
          drawTileStamp(q.x, q.y, q.label);
        }
      } else if (mode === "six_ortho") {
        this.applyAnimationTimeSync(requestedClipArg, sampleTime);
        applyTempSpec();
        this.configureCamerasForSize(
          tileW,
          tileH,
          customYaw,
          customPitch,
          tempFocus,
          true,
          forceProj
        );

        const sixSpecs: Array<{
          x: number;
          y: number;
          label: string;
          cam: THREE.Camera;
        }> = [
          { x: 0, y: 0, label: "FRONT (+Z)", cam: this.orthoFrontCam },
          { x: tileW, y: 0, label: "BACK (-Z)", cam: this.orthoBackCam },
          { x: tileW * 2, y: 0, label: "RIGHT (+X)", cam: this.orthoRightCam },
          { x: 0, y: tileH, label: "LEFT (-X)", cam: this.orthoLeftCam },
          { x: tileW, y: tileH, label: "TOP (+Y)", cam: this.orthoTopCam },
          {
            x: tileW * 2,
            y: tileH,
            label: "BOTTOM (-Y)",
            cam: this.orthoBottomCam,
          },
        ];

        for (const s of sixSpecs) {
          renderer.clearStencil();
          renderer.render(this.scene, s.cam);
          ctx2d.drawImage(renderer.domElement, s.x, s.y, tileW, tileH);
          drawTileStamp(s.x, s.y, s.label);
        }
      } else if (mode === "turntable") {
        this.applyAnimationTimeSync(requestedClipArg, sampleTime);
        applyTempSpec();
        const basePitch = customPitch ?? 0.36;
        const baseYaw = customYaw ?? 0;

        for (let i = 0; i < frameCount; i++) {
          const angleRad = baseYaw + (i / frameCount) * Math.PI * 2;
          const angleDeg = Math.round(
            THREE.MathUtils.radToDeg((i / frameCount) * Math.PI * 2)
          );
          const cam = this.configureCamerasForSize(
            tileW,
            tileH,
            angleRad,
            basePitch,
            tempFocus,
            true,
            forceProj
          );
          renderer.clearStencil();
          renderer.render(this.scene, cam);
          const destX = i * tileW;
          ctx2d.drawImage(renderer.domElement, destX, 0, tileW, tileH);
          drawTileStamp(destX, 0, `YAW ${angleDeg}deg`);
        }
      } else {
        let totalDuration = 2.0;
        if (this.clipEntries.length > 0) {
          const targetEntry =
            this.clipEntries.find(
              (c) =>
                c.id === requestedClipArg || c.clip.name === requestedClipArg
            ) ?? this.clipEntries[0];
          totalDuration = Math.max(0.2, targetEntry.clip.duration);
        }

        for (let i = 0; i < frameCount; i++) {
          const ratio = frameCount > 1 ? i / frameCount : 0;
          const t = totalDuration * ratio;
          this.applyAnimationTimeSync(requestedClipArg, t);
          applyTempSpec();
          const cam = this.configureCamerasForSize(
            tileW,
            tileH,
            customYaw,
            customPitch,
            tempFocus,
            true,
            forceProj
          );
          renderer.clearStencil();
          renderer.render(this.scene, cam);
          const destX = i * tileW;
          ctx2d.drawImage(renderer.domElement, destX, 0, tileW, tileH);
          drawTileStamp(
            destX,
            0,
            `F${Math.round(t * 30)} (${t.toFixed(2)}s)`
          );
        }
      }
    } finally {
      renderer.setPixelRatio(prevPixelRatio);
      if (prevSize.x > 0 && prevSize.y > 0) {
        renderer.setSize(prevSize.x, prevSize.y, false);
      }
      this.applyAnimationTimeSync(prevAnimId, prevTime);
      this.applyInteractiveDisplayOverrides();
      this.renderInteractiveFrame();
    }

    const dataUrl = compositeCanvas.toDataURL("image/png");
    const commaIdx = dataUrl.indexOf(",");
    const base64Png = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

    await invoke("WriteFile", {
      path: outputPath,
      content: base64Png,
      encoding: "base64",
      create_parents: true,
    });

    return {
      ok: true,
      output_path: outputPath,
      mode,
      shading: tempShading,
      section_cut: tempSectionCut,
      explode_factor: formatNumber(tempExplodeFactor / 0.95, 3),
      isolated_count: tempIsolate ? tempIsolate.size : 0,
      width: outWidth,
      height: outHeight,
      frame_count: frameCount,
      clip_name: requestedClipArg,
    };
  }

  buildToolHandlers(): Record<
    string,
    (args: Record<string, unknown>) => Promise<unknown>
  > {
    return {
      open_glb: (args) => this.toolOpenGlb(args),
      inspect_glb: (args) => this.toolInspectGlb(args),
      measure_spatial: (args) => this.toolMeasureSpatial(args),
      audit_animation: (args) => this.toolAuditAnimation(args),
      render_views: (args) => this.toolRenderViews(args),
    };
  }
}
