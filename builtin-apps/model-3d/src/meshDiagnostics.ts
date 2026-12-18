import * as THREE from "three";
import type { MeshTopologySummary } from "./types";

export interface AnalyzedMeshTopology extends MeshTopologySummary {
  openEdgePositions: Float32Array;
}

export function analyzeGeometryTopology(
  geometry: THREE.BufferGeometry,
  weldEpsilon = 1e-5
): AnalyzedMeshTopology {
  const posAttr = geometry.getAttribute("position");
  if (!posAttr || posAttr.count < 3) {
    return {
      isManifold: false,
      openEdgeCount: 0,
      nonManifoldEdgeCount: 0,
      windingConflictCount: 0,
      degenerateTriCount: 0,
      openEdgePositions: new Float32Array(0),
    };
  }

  const invEps = 1 / Math.max(1e-8, weldEpsilon);
  const vertMap = new Map<string, number>();
  const uniqueCoords: number[] = [];
  const remap = new Uint32Array(posAttr.count);
  let uniqueCount = 0;

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const key = `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = uniqueCount++;
      vertMap.set(key, idx);
      uniqueCoords.push(x, y, z);
    }
    remap[i] = idx;
  }

  const indexAttr = geometry.getIndex();
  const rawTriCount = indexAttr
    ? Math.floor(indexAttr.count / 3)
    : Math.floor(posAttr.count / 3);

  interface EdgeStats {
    u: number;
    v: number;
    forwardCount: number;
    backwardCount: number;
  }

  const edgeMap = new Map<string, EdgeStats>();
  let validTriCount = 0;
  let degenerateTriCount = 0;

  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cross = new THREE.Vector3();

  const recordDirectedEdge = (from: number, to: number) => {
    const u = Math.min(from, to);
    const v = Math.max(from, to);
    const key = `${u}_${v}`;
    let entry = edgeMap.get(key);
    if (!entry) {
      entry = { u, v, forwardCount: 0, backwardCount: 0 };
      edgeMap.set(key, entry);
    }
    if (from === u) {
      entry.forwardCount += 1;
    } else {
      entry.backwardCount += 1;
    }
  };

  for (let t = 0; t < rawTriCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
    const a = remap[i0];
    const b = remap[i1];
    const c = remap[i2];
    if (a === b || b === c || c === a) {
      degenerateTriCount += 1;
      continue;
    }

    pA.set(uniqueCoords[a * 3], uniqueCoords[a * 3 + 1], uniqueCoords[a * 3 + 2]);
    pB.set(uniqueCoords[b * 3], uniqueCoords[b * 3 + 1], uniqueCoords[b * 3 + 2]);
    pC.set(uniqueCoords[c * 3], uniqueCoords[c * 3 + 1], uniqueCoords[c * 3 + 2]);
    e1.subVectors(pB, pA);
    e2.subVectors(pC, pA);
    cross.crossVectors(e1, e2);
    if (cross.lengthSq() < 1e-18) {
      degenerateTriCount += 1;
      continue;
    }

    validTriCount += 1;
    recordDirectedEdge(a, b);
    recordDirectedEdge(b, c);
    recordDirectedEdge(c, a);
  }

  let openEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  let windingConflictCount = 0;
  const openCoords: number[] = [];

  for (const st of edgeMap.values()) {
    const total = st.forwardCount + st.backwardCount;
    if (total === 1) {
      openEdgeCount += 1;
      if (openCoords.length < 12000) {
        openCoords.push(
          uniqueCoords[st.u * 3],
          uniqueCoords[st.u * 3 + 1],
          uniqueCoords[st.u * 3 + 2],
          uniqueCoords[st.v * 3],
          uniqueCoords[st.v * 3 + 1],
          uniqueCoords[st.v * 3 + 2]
        );
      }
    } else if (total > 2) {
      nonManifoldEdgeCount += 1;
    } else if (st.forwardCount !== 1 || st.backwardCount !== 1) {
      windingConflictCount += 1;
    }
  }

  const isManifold =
    validTriCount > 0 &&
    openEdgeCount === 0 &&
    nonManifoldEdgeCount === 0 &&
    windingConflictCount === 0;

  return {
    isManifold,
    openEdgeCount,
    nonManifoldEdgeCount,
    windingConflictCount,
    degenerateTriCount,
    openEdgePositions: new Float32Array(openCoords),
  };
}

export function createNormalsDefectShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    clipping: true,
    vertexShader: `
      #include <common>
      #include <skinning_pars_vertex>
      #include <clipping_planes_pars_vertex>
      varying vec3 vWorldNormal;
      void main() {
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        #include <clipping_planes_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <clipping_planes_pars_fragment>
      varying vec3 vWorldNormal;
      void main() {
        #include <clipping_planes_fragment>
        if (gl_FrontFacing) {
          vec3 n = normalize(vWorldNormal);
          gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
        } else {
          gl_FragColor = vec4(1.0, 0.118, 0.557, 1.0);
        }
      }
    `,
  });
}

export function createUvCheckerTexture(size = 256): THREE.DataTexture {
  const cells = 8;
  const cellSize = Math.max(2, Math.floor(size / cells));
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cellSize);
      const cy = Math.floor(y / cellSize);
      const even = (cx + cy) % 2 === 0;
      const border = x % cellSize === 0 || y % cellSize === 0;
      const idx = (y * size + x) * 4;
      if (border) {
        data[idx] = 56;
        data[idx + 1] = 189;
        data[idx + 2] = 248;
      } else if (even) {
        data[idx] = 226;
        data[idx + 1] = 232;
        data[idx + 2] = 240;
      } else {
        data[idx] = 71;
        data[idx + 1] = 85;
        data[idx + 2] = 105;
      }
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSectionHatchTexture(isDark = false): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const stripe = (x + y) % 8 < 2;
      const idx = (y * size + x) * 4;
      if (stripe) {
        data[idx] = isDark ? 226 : 51;
        data[idx + 1] = isDark ? 232 : 65;
        data[idx + 2] = isDark ? 240 : 85;
      } else {
        data[idx] = isDark ? 71 : 203;
        data[idx + 1] = isDark ? 85 : 213;
        data[idx + 2] = isDark ? 105 : 225;
      }
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function ensureGeometryHasUvs(geometry: THREE.BufferGeometry): void {
  if (geometry.getAttribute("uv")) return;
  const pos = geometry.getAttribute("position");
  if (!pos || pos.count === 0) return;
  geometry.computeBoundingBox();
  const bb =
    geometry.boundingBox ??
    new THREE.Box3(
      new THREE.Vector3(-0.5, -0.5, -0.5),
      new THREE.Vector3(0.5, 0.5, 0.5)
    );
  const sx = Math.max(1e-4, bb.max.x - bb.min.x);
  const sy = Math.max(1e-4, bb.max.y - bb.min.y);
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = (pos.getX(i) - bb.min.x) / sx;
    uvs[i * 2 + 1] = (pos.getY(i) - bb.min.y) / sy;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
}

export function computeSkinWeightPreviewColors(
  geometry: THREE.BufferGeometry,
  boneColorsHex: string[]
): Float32Array | null {
  const pos = geometry.getAttribute("position");
  const skinIdx = geometry.getAttribute("skinIndex");
  const skinWgt = geometry.getAttribute("skinWeight");
  if (!pos || !skinIdx || !skinWgt || pos.count === 0) {
    return null;
  }

  const palette =
    boneColorsHex.length > 0
      ? boneColorsHex.map((h) => new THREE.Color(h))
      : [new THREE.Color("#38BDF8")];
  const out = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const indices = [
      skinIdx.getX(i),
      skinIdx.getY(i),
      skinIdx.getZ(i),
      skinIdx.getW(i),
    ];
    const weights = [
      skinWgt.getX(i),
      skinWgt.getY(i),
      skinWgt.getZ(i),
      skinWgt.getW(i),
    ];
    let r = 0;
    let g = 0;
    let b = 0;
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights[k];
      if (w <= 1e-4) continue;
      const c = palette[Math.abs(Math.round(indices[k])) % palette.length];
      r += c.r * w;
      g += c.g * w;
      b += c.b * w;
      sum += w;
    }
    if (sum > 1e-5) {
      out[i * 3] = r / sum;
      out[i * 3 + 1] = g / sum;
      out[i * 3 + 2] = b / sum;
    } else {
      out[i * 3] = 0.4;
      out[i * 3 + 1] = 0.45;
      out[i * 3 + 2] = 0.52;
    }
  }
  return out;
}

export function computeBoneHeadTailWorld(bone: THREE.Bone): {
  head: [number, number, number];
  tail: [number, number, number];
} {
  bone.updateMatrixWorld(true);
  const headV = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  const childBones = bone.children.filter((c) => (c as THREE.Bone).isBone);

  const tailV = new THREE.Vector3();
  if (childBones.length > 0) {
    for (const cb of childBones) {
      tailV.add(new THREE.Vector3().setFromMatrixPosition(cb.matrixWorld));
    }
    tailV.divideScalar(childBones.length);
  } else if (bone.parent && (bone.parent as THREE.Bone).isBone) {
    const parentPos = new THREE.Vector3().setFromMatrixPosition(
      bone.parent.matrixWorld
    );
    const dir = new THREE.Vector3().subVectors(headV, parentPos);
    if (dir.lengthSq() > 1e-6) {
      tailV.copy(headV).addScaledVector(dir, 0.45);
    } else {
      tailV.copy(headV).add(new THREE.Vector3(0, 0.12, 0));
    }
  } else {
    tailV.copy(headV).add(new THREE.Vector3(0, 0.15, 0));
  }

  return {
    head: [headV.x, headV.y, headV.z],
    tail: [tailV.x, tailV.y, tailV.z],
  };
}

export function computeBoneSkinCoverageMap(
  root: THREE.Object3D
): Map<THREE.Bone, string> {
  const weightedVertSum = new Map<THREE.Bone, number>();
  const totalVertPool = new Map<THREE.Bone, number>();

  root.traverse((obj) => {
    const sk = obj as THREE.SkinnedMesh;
    if (!sk.isSkinnedMesh || !sk.skeleton || !sk.geometry) return;
    const pos = sk.geometry.getAttribute("position");
    const sIdx = sk.geometry.getAttribute("skinIndex");
    const sWgt = sk.geometry.getAttribute("skinWeight");
    if (!pos || !sIdx || !sWgt || pos.count === 0) return;

    const bones = sk.skeleton.bones;
    for (const b of bones) {
      totalVertPool.set(b, (totalVertPool.get(b) ?? 0) + pos.count);
    }
    for (let i = 0; i < pos.count; i++) {
      const idxs = [sIdx.getX(i), sIdx.getY(i), sIdx.getZ(i), sIdx.getW(i)];
      const wgts = [sWgt.getX(i), sWgt.getY(i), sWgt.getZ(i), sWgt.getW(i)];
      for (let k = 0; k < 4; k++) {
        const w = wgts[k];
        if (w <= 0.01) continue;
        const b = bones[Math.round(idxs[k])];
        if (b) {
          weightedVertSum.set(b, (weightedVertSum.get(b) ?? 0) + w);
        }
      }
    }
  });

  const out = new Map<THREE.Bone, string>();
  for (const [bone, pool] of totalVertPool.entries()) {
    if (pool <= 0) continue;
    const pct = ((weightedVertSum.get(bone) ?? 0) / pool) * 100;
    out.set(bone, `${pct.toFixed(1)}% Verts`);
  }
  return out;
}

export function inspectMaterialTextureMaps(
  mat: THREE.Material | THREE.Material[] | undefined
): { hasBaseColorTexture: boolean; textureMapNames: string[] } {
  const list = Array.isArray(mat) ? mat : mat ? [mat] : [];
  const found = new Set<string>();
  let hasBase = false;
  const slots = [
    "map",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "aoMap",
    "emissiveMap",
  ] as const;

  for (const m of list) {
    const rec = m as unknown as Record<string, unknown>;
    for (const slot of slots) {
      if (rec[slot] && (rec[slot] as THREE.Texture).isTexture) {
        found.add(slot);
        if (slot === "map") hasBase = true;
      }
    }
  }
  return {
    hasBaseColorTexture: hasBase,
    textureMapNames: Array.from(found),
  };
}
