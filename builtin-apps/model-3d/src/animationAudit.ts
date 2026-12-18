import * as THREE from "three";

function round4(n: number): number {
  return Number(n.toFixed(4));
}

interface SampledSkinEdges {
  mesh: THREE.SkinnedMesh;
  name: string;
  pairs: Uint32Array;
  restLengths: Float32Array;
}

function collectSampledSkinEdges(root: THREE.Object3D): SampledSkinEdges[] {
  const out: SampledSkinEdges[] = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();

  root.traverse((obj) => {
    const sk = obj as THREE.SkinnedMesh;
    if (!sk.isSkinnedMesh || !sk.geometry) return;
    const pos = sk.geometry.getAttribute("position");
    if (!pos || pos.count < 2) return;

    const indexAttr = sk.geometry.getIndex();
    const triCount = indexAttr
      ? Math.floor(indexAttr.count / 3)
      : Math.floor(pos.count / 3);
    if (triCount === 0) return;

    const step = Math.max(1, Math.floor(triCount / 500));
    const seen = new Set<string>();
    const rawPairs: number[] = [];

    for (let t = 0; t < triCount; t += step) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
      const edges: Array<[number, number]> = [
        [i0, i1],
        [i1, i2],
        [i2, i0],
      ];
      for (const [a, b] of edges) {
        if (a === b) continue;
        const u = Math.min(a, b);
        const v = Math.max(a, b);
        const key = `${u}_${v}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rawPairs.push(u, v);
        if (rawPairs.length >= 2400) break;
      }
      if (rawPairs.length >= 2400) break;
    }

    if (rawPairs.length === 0) return;
    const edgeCount = rawPairs.length / 2;
    const pairs = new Uint32Array(rawPairs);
    const restLengths = new Float32Array(edgeCount);

    sk.updateMatrixWorld(true);
    sk.skeleton?.update();

    for (let e = 0; e < edgeCount; e++) {
      const u = pairs[e * 2];
      const v = pairs[e * 2 + 1];
      pA.fromBufferAttribute(pos, u).applyMatrix4(sk.matrixWorld);
      pB.fromBufferAttribute(pos, v).applyMatrix4(sk.matrixWorld);
      restLengths[e] = Math.max(1e-6, pA.distanceTo(pB));
    }

    out.push({
      mesh: sk,
      name: sk.name || String(sk.userData?.nodeId || "SkinnedMesh"),
      pairs,
      restLengths,
    });
  });

  return out;
}

// SkinnedMesh 的 geometry.boundingBox 仅反映静态绑定姿态，逐帧动态审计必须执行 CPU 骨骼蒙皮变换获取真实变形后世界包围盒
function computeDeformedWorldMinMaxY(root: THREE.Object3D): {
  minY: number;
  maxY: number;
} {
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const v = new THREE.Vector3();
  const tempBox = new THREE.Box3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute("position");
    if (!pos || pos.count === 0) return;

    const sk = obj as THREE.SkinnedMesh;
    if (sk.isSkinnedMesh && sk.skeleton) {
      const stride = Math.max(1, Math.floor(pos.count / 600));
      for (let i = 0; i < pos.count; i += stride) {
        v.fromBufferAttribute(pos, i);
        sk.applyBoneTransform(i, v);
        v.applyMatrix4(sk.matrixWorld);
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
      }
    } else {
      if (!mesh.geometry.boundingBox) {
        mesh.geometry.computeBoundingBox();
      }
      if (mesh.geometry.boundingBox && !mesh.geometry.boundingBox.isEmpty()) {
        tempBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        if (tempBox.min.y < minY) minY = tempBox.min.y;
        if (tempBox.max.y > maxY) maxY = tempBox.max.y;
      }
    }
  });

  if (!Number.isFinite(minY)) {
    return { minY: 0, maxY: 0 };
  }
  return { minY, maxY };
}

export function auditAnimationClips(params: {
  contentRoot: THREE.Object3D;
  clips: THREE.AnimationClip[];
  restoreRestPose: () => void;
  sampleFrames?: number;
  groundY?: number;
  stretchThreshold?: number;
}): Array<Record<string, unknown>> {
  const {
    contentRoot,
    clips,
    restoreRestPose,
    sampleFrames = 20,
    groundY = 0,
    stretchThreshold = 1.65,
  } = params;

  const frameSteps = Math.max(4, Math.min(120, Math.round(sampleFrames)));
  const squashThreshold = 0.45;

  restoreRestPose();
  contentRoot.updateMatrixWorld(true);
  const skinEdgeSamples = collectSampledSkinEdges(contentRoot);

  const trackedNodes: THREE.Object3D[] = [];
  contentRoot.traverse((obj) => {
    if (obj !== contentRoot && ((obj as THREE.Bone).isBone || obj.children.length > 0 || (obj as THREE.Mesh).isMesh)) {
      trackedNodes.push(obj);
    }
  });

  const mixer = new THREE.AnimationMixer(contentRoot);
  const results: Array<Record<string, unknown>> = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();

  for (const clip of clips) {
    const duration = Math.max(0.001, clip.duration);

    // 使用 LoopOnce + clampWhenFinished 采样末尾帧 t=duration，避免 LoopRepeat 将 t=duration 模运算回绕到 t=0 掩盖首尾跳变
    const evaluateAt = (tSec: number) => {
      mixer.stopAllAction();
      mixer.uncacheRoot(contentRoot);
      restoreRestPose();
      const action = mixer.clipAction(clip, contentRoot);
      action.reset();
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.enabled = true;
      action.setEffectiveWeight(1);
      action.play();
      mixer.setTime(Math.max(0, Math.min(duration, tSec)));
      contentRoot.updateMatrixWorld(true);
      contentRoot.traverse((o) => {
        const sk = o as THREE.SkinnedMesh;
        if (sk.isSkinnedMesh && sk.skeleton) {
          sk.skeleton.update();
        }
      });
    };

    evaluateAt(0);
    const startPos = trackedNodes.map((n) =>
      new THREE.Vector3().setFromMatrixPosition(n.matrixWorld)
    );
    const startQuat = trackedNodes.map((n) =>
      new THREE.Quaternion().setFromRotationMatrix(n.matrixWorld)
    );

    evaluateAt(duration);
    let maxPosJump = 0;
    let maxAngleJumpDeg = 0;
    let offendingSeamNode: string | null = null;
    const endPos = new THREE.Vector3();
    const endQuat = new THREE.Quaternion();

    for (let idx = 0; idx < trackedNodes.length; idx++) {
      const node = trackedNodes[idx];
      endPos.setFromMatrixPosition(node.matrixWorld);
      endQuat.setFromRotationMatrix(node.matrixWorld);
      const posDelta = endPos.distanceTo(startPos[idx]);
      const dot = Math.min(1, Math.abs(startQuat[idx].dot(endQuat)));
      const angDeg = THREE.MathUtils.radToDeg(2 * Math.acos(dot));
      if (posDelta > maxPosJump || angDeg > maxAngleJumpDeg) {
        if (posDelta > maxPosJump) maxPosJump = posDelta;
        if (angDeg > maxAngleJumpDeg) maxAngleJumpDeg = angDeg;
        if (posDelta > 0.015 || angDeg > 3.0) {
          offendingSeamNode = node.name || String(node.userData?.nodeId || "Node");
        }
      }
    }

    let minClipY = Number.POSITIVE_INFINITY;
    let maxGroundPenetration = 0;
    let minHoverGap = Number.POSITIVE_INFINITY;
    let maxHoverGap = 0;
    const penetrationFrames: number[] = [];

    let maxStretchRatio = 1;
    let minSquashRatio = 1;
    let worstStretchTime = 0;
    const distortedMeshes = new Set<string>();

    for (let f = 0; f <= frameSteps; f++) {
      const t = (f / frameSteps) * duration;
      evaluateAt(t);

      const { minY } = computeDeformedWorldMinMaxY(contentRoot);
      if (minY < minClipY) minClipY = minY;
      if (minY < groundY - 0.005) {
        const pen = groundY - minY;
        if (pen > maxGroundPenetration) maxGroundPenetration = pen;
        penetrationFrames.push(f);
      }
      const hover = Math.max(0, minY - groundY);
      if (hover < minHoverGap) minHoverGap = hover;
      if (hover > maxHoverGap) maxHoverGap = hover;

      for (const sample of skinEdgeSamples) {
        const pos = sample.mesh.geometry.getAttribute("position");
        const edgeCount = sample.restLengths.length;
        for (let e = 0; e < edgeCount; e++) {
          const u = sample.pairs[e * 2];
          const v = sample.pairs[e * 2 + 1];
          pA.fromBufferAttribute(pos, u);
          sample.mesh.applyBoneTransform(u, pA);
          pA.applyMatrix4(sample.mesh.matrixWorld);

          pB.fromBufferAttribute(pos, v);
          sample.mesh.applyBoneTransform(v, pB);
          pB.applyMatrix4(sample.mesh.matrixWorld);

          const ratio = pA.distanceTo(pB) / sample.restLengths[e];
          if (ratio > maxStretchRatio) {
            maxStretchRatio = ratio;
            worstStretchTime = t;
          }
          if (ratio < minSquashRatio) {
            minSquashRatio = ratio;
          }
          if (ratio > stretchThreshold || ratio < squashThreshold) {
            distortedMeshes.add(sample.name);
          }
        }
      }
    }

    const seamClosed = maxPosJump <= 0.015 && maxAngleJumpDeg <= 3.0;
    results.push({
      clip_name: clip.name,
      duration_sec: round4(duration),
      track_count: clip.tracks.length,
      sampled_frames: frameSteps + 1,
      loop_seam: {
        seam_closed: seamClosed,
        max_position_jump: round4(maxPosJump),
        max_angle_jump_deg: round4(maxAngleJumpDeg),
        offending_node: offendingSeamNode,
      },
      ground_envelope: {
        ground_y: groundY,
        min_y: Number.isFinite(minClipY) ? round4(minClipY) : 0,
        max_ground_penetration: round4(maxGroundPenetration),
        has_ground_penetration: maxGroundPenetration > 0.005,
        penetration_frame_indices: penetrationFrames,
        min_hover_gap: Number.isFinite(minHoverGap) ? round4(minHoverGap) : 0,
        max_hover_gap: round4(maxHoverGap),
        permanently_airborne: Number.isFinite(minHoverGap) && minHoverGap > 0.03,
      },
      skin_distortion: {
        max_stretch_ratio: round4(maxStretchRatio),
        min_squash_ratio: round4(minSquashRatio),
        has_severe_distortion: distortedMeshes.size > 0,
        distorted_meshes: Array.from(distortedMeshes),
        worst_frame_time_sec: round4(worstStretchTime),
      },
    });
  }

  mixer.stopAllAction();
  mixer.uncacheRoot(contentRoot);
  restoreRestPose();
  contentRoot.updateMatrixWorld(true);
  contentRoot.traverse((o) => {
    const sk = o as THREE.SkinnedMesh;
    if (sk.isSkinnedMesh && sk.skeleton) {
      sk.skeleton.update();
    }
  });

  return results;
}
