import * as THREE from "three";
import type { HitPointInfo } from "three-mesh-bvh";

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function vecToTuple4(v: THREE.Vector3): [number, number, number] {
  return [round4(v.x), round4(v.y), round4(v.z)];
}

function collectSubtreeMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      const pos = m.geometry.getAttribute("position");
      if (pos && pos.count >= 3) {
        if (!m.geometry.boundsTree) {
          m.geometry.computeBoundsTree();
        }
        out.push(m);
      }
    }
  });
  return out;
}

export function computeSubtreeWorldBox(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const temp = new THREE.Box3();
  let hadMesh = false;

  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    const gb = m.geometry.boundingBox;
    if (!gb || gb.isEmpty()) return;
    hadMesh = true;
    temp.copy(gb).applyMatrix4(m.matrixWorld);
    box.union(temp);
  });

  if (!hadMesh) {
    const p = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
    box.min.copy(p);
    box.max.copy(p);
  }
  return box;
}

export function measurePairwiseSpatialRelation(
  nodeA: THREE.Object3D,
  nodeB: THREE.Object3D,
  idA: string,
  idB: string
): Record<string, unknown> {
  nodeA.updateMatrixWorld(true);
  nodeB.updateMatrixWorld(true);

  const boxA = computeSubtreeWorldBox(nodeA);
  const boxB = computeSubtreeWorldBox(nodeB);
  const centerA = boxA.getCenter(new THREE.Vector3());
  const centerB = boxB.getCenter(new THREE.Vector3());
  const sizeA = boxA.getSize(new THREE.Vector3());
  const sizeB = boxB.getSize(new THREE.Vector3());

  const pivotA = new THREE.Vector3().setFromMatrixPosition(nodeA.matrixWorld);
  const pivotB = new THREE.Vector3().setFromMatrixPosition(nodeB.matrixWorld);

  const centerOffset = new THREE.Vector3().subVectors(centerB, centerA);
  const pivotOffset = new THREE.Vector3().subVectors(pivotB, pivotA);

  const axisGap1d = (min1: number, max1: number, min2: number, max2: number) => {
    if (max1 < min2) return min2 - max1;
    if (max2 < min1) return min1 - max2;
    return -Math.min(max1 - min2, max2 - min1);
  };

  const gapX = axisGap1d(boxA.min.x, boxA.max.x, boxB.min.x, boxB.max.x);
  const gapY = axisGap1d(boxA.min.y, boxA.max.y, boxB.min.y, boxB.max.y);
  const gapZ = axisGap1d(boxA.min.z, boxA.max.z, boxB.min.z, boxB.max.z);

  const meshesA = collectSubtreeMeshes(nodeA);
  const meshesB = collectSubtreeMeshes(nodeB);

  let intersecting = false;
  let bestDist = Number.POSITIVE_INFINITY;
  let closestWorldA = centerA.clone();
  let closestWorldB = centerB.clone();

  if (meshesA.length > 0 && meshesB.length > 0) {
    // closestPointToGeometry 返回的 target1 位于 BVH 局部空间而 target2 位于 otherGeometry 局部空间，必须分别左乘各自 matrixWorld 转回世界坐标再求真实距离
    const hit1: HitPointInfo = {
      point: new THREE.Vector3(),
      distance: 0,
      faceIndex: 0,
    };
    const hit2: HitPointInfo = {
      point: new THREE.Vector3(),
      distance: 0,
      faceIndex: 0,
    };
    const invMatA = new THREE.Matrix4();
    const matBtoA = new THREE.Matrix4();

    for (const mA of meshesA) {
      const bvhA = mA.geometry.boundsTree;
      if (!bvhA) continue;
      invMatA.copy(mA.matrixWorld).invert();

      for (const mB of meshesB) {
        if (!mB.geometry.boundsTree) continue;
        matBtoA.multiplyMatrices(invMatA, mB.matrixWorld);

        if (!intersecting && bvhA.intersectsGeometry(mB.geometry, matBtoA)) {
          intersecting = true;
        }

        const res = bvhA.closestPointToGeometry(
          mB.geometry,
          matBtoA,
          hit1,
          hit2
        );
        if (res) {
          const wA = hit1.point.clone().applyMatrix4(mA.matrixWorld);
          const wB = hit2.point.clone().applyMatrix4(mB.matrixWorld);
          const d = wA.distanceTo(wB);
          if (d < bestDist) {
            bestDist = d;
            closestWorldA = wA;
            closestWorldB = wB;
          }
        }
      }
    }
  } else if (meshesA.length > 0 || meshesB.length > 0) {
    const targetPt = meshesA.length > 0 ? pivotB : pivotA;
    const meshList = meshesA.length > 0 ? meshesA : meshesB;
    const hit: HitPointInfo = {
      point: new THREE.Vector3(),
      distance: 0,
      faceIndex: 0,
    };
    const invM = new THREE.Matrix4();
    for (const m of meshList) {
      const bvh = m.geometry.boundsTree;
      if (!bvh) continue;
      invM.copy(m.matrixWorld).invert();
      const localPt = targetPt.clone().applyMatrix4(invM);
      if (bvh.closestPointToPoint(localPt, hit)) {
        const wSurf = hit.point.clone().applyMatrix4(m.matrixWorld);
        const d = wSurf.distanceTo(targetPt);
        if (d < bestDist) {
          bestDist = d;
          if (meshesA.length > 0) {
            closestWorldA = wSurf;
            closestWorldB = targetPt.clone();
          } else {
            closestWorldA = targetPt.clone();
            closestWorldB = wSurf;
          }
        }
      }
    }
  } else {
    bestDist = pivotA.distanceTo(pivotB);
    closestWorldA = pivotA.clone();
    closestWorldB = pivotB.clone();
  }

  const surfaceDistance = intersecting
    ? 0
    : Number.isFinite(bestDist)
      ? round4(bestDist)
      : round4(centerA.distanceTo(centerB));

  const aabbPenetration =
    gapX < 0 && gapY < 0 && gapZ < 0
      ? round4(Math.min(Math.abs(gapX), Math.abs(gapY), Math.abs(gapZ)))
      : 0;
  const penetrationDepth = intersecting ? Math.max(0.0001, aabbPenetration) : 0;

  const contactState: "intersecting" | "touching" | "separated" = intersecting
    ? "intersecting"
    : surfaceDistance <= 0.004
      ? "touching"
      : "separated";

  const surfaceContactDelta = new THREE.Vector3().subVectors(
    closestWorldB,
    closestWorldA
  );

  return {
    ok: true,
    mode: "pair",
    node_a: {
      id: idA,
      name: nodeA.name || idA,
      pivot_world: vecToTuple4(pivotA),
      bounds: {
        min: vecToTuple4(boxA.min),
        max: vecToTuple4(boxA.max),
        center: vecToTuple4(centerA),
        size: vecToTuple4(sizeA),
      },
    },
    node_b: {
      id: idB,
      name: nodeB.name || idB,
      pivot_world: vecToTuple4(pivotB),
      bounds: {
        min: vecToTuple4(boxB.min),
        max: vecToTuple4(boxB.max),
        center: vecToTuple4(centerB),
        size: vecToTuple4(sizeB),
      },
    },
    center_offset: vecToTuple4(centerOffset),
    center_distance: round4(centerOffset.length()),
    pivot_offset: vecToTuple4(pivotOffset),
    axis_gaps: {
      x: round4(gapX),
      y: round4(gapY),
      z: round4(gapZ),
    },
    contact_state: contactState,
    intersecting,
    surface_distance: surfaceDistance,
    penetration_depth: penetrationDepth,
    closest_point_a: vecToTuple4(closestWorldA),
    closest_point_b: vecToTuple4(closestWorldB),
    snap_delta: {
      move_a_to_contact_b: vecToTuple4(surfaceContactDelta),
      place_a_on_top_of_b: [
        round4(centerB.x - centerA.x),
        round4(boxB.max.y - boxA.min.y),
        round4(centerB.z - centerA.z),
      ],
      align_a_center_to_b: vecToTuple4(centerOffset),
    },
  };
}

export function probeDirectionalSurfaceRay(params: {
  root: THREE.Object3D;
  targetObjects?: THREE.Object3D[];
  origin: [number, number, number];
  direction: [number, number, number];
  maxDistance?: number;
}): Record<string, unknown> {
  params.root.updateMatrixWorld(true);
  const originVec = new THREE.Vector3(
    params.origin[0],
    params.origin[1],
    params.origin[2]
  );
  const dirVec = new THREE.Vector3(
    params.direction[0],
    params.direction[1],
    params.direction[2]
  );
  if (dirVec.lengthSq() < 1e-10) {
    throw new Error("measure_spatial ray direction vector must be non-zero");
  }
  dirVec.normalize();

  const candidateMeshes: THREE.Mesh[] = [];
  const roots =
    params.targetObjects && params.targetObjects.length > 0
      ? params.targetObjects
      : [params.root];
  for (const r of roots) {
    for (const m of collectSubtreeMeshes(r)) {
      if (!candidateMeshes.includes(m)) {
        candidateMeshes.push(m);
      }
    }
  }

  const raycaster = new THREE.Raycaster(
    originVec,
    dirVec,
    0,
    typeof params.maxDistance === "number" && params.maxDistance > 0
      ? params.maxDistance
      : 1000
  );
  const prevSides = candidateMeshes.map((m) => {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    return mats.map((mat) => {
      const prev = mat.side;
      mat.side = THREE.DoubleSide;
      return { mat, prev };
    });
  });

  let rawHits: THREE.Intersection[] = [];
  try {
    rawHits = raycaster.intersectObjects(candidateMeshes, false);
  } finally {
    for (const group of prevSides) {
      for (const item of group) {
        item.mat.side = item.prev;
      }
    }
  }

  const hits = rawHits.slice(0, 12).map((h) => {
    const obj = h.object as THREE.Mesh;
    const worldNormal = new THREE.Vector3(0, 1, 0);
    if (h.face) {
      const normalMat = new THREE.Matrix3().getNormalMatrix(obj.matrixWorld);
      worldNormal.copy(h.face.normal).applyMatrix3(normalMat).normalize();
    }
    return {
      node_id: String(obj.userData?.nodeId || obj.name || obj.uuid),
      node_name: obj.name || String(obj.userData?.nodeId || "Mesh"),
      distance: round4(h.distance),
      point: vecToTuple4(h.point),
      normal: vecToTuple4(worldNormal),
    };
  });

  return {
    ok: true,
    mode: "ray",
    origin: vecToTuple4(originVec),
    direction: vecToTuple4(dirVec),
    hit_count: hits.length,
    first_hit: hits[0] ?? null,
    hits,
  };
}

export function probeCameraSightlineOcclusion(params: {
  root: THREE.Object3D;
  targetObject: THREE.Object3D;
  targetId: string;
  viewOrigin: [number, number, number];
  ignoreObjects?: ReadonlySet<THREE.Object3D>;
}): Record<string, unknown> {
  params.root.updateMatrixWorld(true);
  params.targetObject.updateMatrixWorld(true);

  const targetMeshes = new Set<THREE.Mesh>(collectSubtreeMeshes(params.targetObject));
  const ignoredSet = new Set<THREE.Object3D>();
  if (params.ignoreObjects) {
    for (const ig of params.ignoreObjects) {
      ig.traverse((o) => ignoredSet.add(o));
    }
  }

  const allMeshes = collectSubtreeMeshes(params.root).filter(
    (m) => !ignoredSet.has(m)
  );

  const targetBox = computeSubtreeWorldBox(params.targetObject);
  const center = targetBox.getCenter(new THREE.Vector3());
  const size = targetBox.getSize(new THREE.Vector3());
  const originVec = new THREE.Vector3(
    params.viewOrigin[0],
    params.viewOrigin[1],
    params.viewOrigin[2]
  );

  const sampleTargets: THREE.Vector3[] = [
    center.clone(),
    center.clone().add(new THREE.Vector3(size.x * 0.28, 0, 0)),
    center.clone().add(new THREE.Vector3(-size.x * 0.28, 0, 0)),
    center.clone().add(new THREE.Vector3(0, size.y * 0.28, 0)),
    center.clone().add(new THREE.Vector3(0, -size.y * 0.28, 0)),
  ];

  const prevSides = allMeshes.map((m) => {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    return mats.map((mat) => {
      const prev = mat.side;
      mat.side = THREE.DoubleSide;
      return { mat, prev };
    });
  });

  let visibleSamples = 0;
  let centerVisible = false;
  const blockerNames = new Set<string>();
  let firstBlocker: Record<string, unknown> | null = null;
  const raycaster = new THREE.Raycaster();

  try {
    sampleTargets.forEach((pt, idx) => {
      const dir = new THREE.Vector3().subVectors(pt, originVec);
      const maxDist = dir.length();
      if (maxDist < 1e-6) {
        visibleSamples += 1;
        if (idx === 0) centerVisible = true;
        return;
      }
      dir.normalize();
      raycaster.set(originVec, dir);
      raycaster.near = 0;
      raycaster.far = maxDist + Math.max(0.5, size.length());

      const hits = raycaster.intersectObjects(allMeshes, false);
      if (hits.length === 0) return;

      const first = hits[0];
      const firstMesh = first.object as THREE.Mesh;
      if (targetMeshes.has(firstMesh)) {
        visibleSamples += 1;
        if (idx === 0) centerVisible = true;
      } else {
        const bid = String(
          firstMesh.userData?.nodeId || firstMesh.name || firstMesh.uuid
        );
        blockerNames.add(bid);
        if (!firstBlocker) {
          firstBlocker = {
            node_id: bid,
            node_name: firstMesh.name || bid,
            distance: round4(first.distance),
            point: vecToTuple4(first.point),
          };
        }
      }
    });
  } finally {
    for (const group of prevSides) {
      for (const item of group) {
        item.mat.side = item.prev;
      }
    }
  }

  const visibilityRatio = round4(visibleSamples / sampleTargets.length);

  return {
    ok: true,
    mode: "sightline",
    target_id: params.targetId,
    target_name: params.targetObject.name || params.targetId,
    view_origin: vecToTuple4(originVec),
    target_center: vecToTuple4(center),
    visible: visibleSamples > 0,
    center_visible: centerVisible,
    visibility_ratio: visibilityRatio,
    occluded: visibleSamples === 0,
    partially_occluded:
      visibleSamples > 0 && visibleSamples < sampleTargets.length,
    occluded_by: Array.from(blockerNames),
    first_blocker: firstBlocker,
  };
}
