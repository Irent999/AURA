import * as THREE from "three";
import type { SiteBoundingBoxInfo, Vec3Tuple } from "./types";

const _downRayOrigin = new THREE.Vector3();
const _downRayDir = new THREE.Vector3(0, -1, 0);
const _downRaycaster = new THREE.Raycaster();

const _horizOrigin = new THREE.Vector3();
const _horizDir = new THREE.Vector3();
const _horizRaycaster = new THREE.Raycaster();

/**
 * Dynamically samples surface elevation (Y) at world (x, z) using downward Raycaster
 * against ground pads and walkable building decks.
 * When `rayStartY` is close to the player's current elevation, selects the highest hit below `rayStartY`
 * so elevated reactor/turbine decks stay solid without snapping to overhead roofs.
 */
export function sampleSurfaceY(
  x: number,
  z: number,
  targets: THREE.Object3D[],
  fallbackY: number,
  rayStartY = 3.0,
): number {
  if (targets.length === 0) return fallbackY;

  _downRayOrigin.set(x, rayStartY, z);
  _downRaycaster.set(_downRayOrigin, _downRayDir);
  _downRaycaster.near = 0;
  _downRaycaster.far = Math.max(0.5, rayStartY - fallbackY + 4.0);

  const hits = _downRaycaster.intersectObjects(targets, false);
  if (hits.length > 0) {
    // If raycast was cast from just above player's feet (< 1.5 scene units), pick the highest valid surface right under feet
    if (rayStartY < 1.5) {
      for (let i = 0; i < hits.length; i++) {
        const y = hits[i]!.point.y;
        if (y >= fallbackY - 0.05 && y <= rayStartY) {
          return y;
        }
      }
    }

    // Otherwise prefer hit nearest expected ground level
    let bestY = hits[0]!.point.y;
    let bestDist = Math.abs(bestY - fallbackY);
    for (let i = 1; i < hits.length; i++) {
      const y = hits[i]!.point.y;
      const dist = Math.abs(y - fallbackY);
      if (dist < bestDist) {
        bestDist = dist;
        bestY = y;
      }
    }
    return bestY;
  }
  return fallbackY;
}

const _anchorObjBox = new THREE.Box3();
const _anchorTempBox = new THREE.Box3();

function isEffectObjectOrHidden(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return true;
    const n = cur.name || "";
    if (n === "AURA_FIRE_RIG" || n === "Reactor_Core_Explosion") {
      return true;
    }
    cur = cur.parent;
  }
  return obj instanceof THREE.Points || obj instanceof THREE.Line || obj instanceof THREE.Sprite;
}

function filterSurfaceMeshes(meshes: THREE.Object3D[] | undefined): THREE.Object3D[] {
  if (!meshes || meshes.length === 0) return [];
  return meshes.filter((m) => !isEffectObjectOrHidden(m));
}

function computeBoundingBoxFromTargets(
  meshes: THREE.Object3D[],
  fallbackBounds?: SiteBoundingBoxInfo,
): THREE.Box3 | null {
  _anchorObjBox.makeEmpty();
  for (const m of meshes) {
    if (isEffectObjectOrHidden(m)) continue;
    _anchorTempBox.setFromObject(m);
    if (!_anchorTempBox.isEmpty()) {
      _anchorObjBox.union(_anchorTempBox);
    }
  }
  if (!_anchorObjBox.isEmpty()) {
    return _anchorObjBox.clone();
  }
  if (fallbackBounds) {
    return new THREE.Box3(
      new THREE.Vector3(fallbackBounds.min.x, fallbackBounds.min.y, fallbackBounds.min.z),
      new THREE.Vector3(fallbackBounds.max.x, fallbackBounds.max.y, fallbackBounds.max.z),
    );
  }
  return null;
}

export interface ResolveHotspotSurfaceParams {
  desiredX: number;
  desiredZ: number;
  elevationMeters?: number;
  anchorMode?: "ground" | "roof" | "interior_exact";
  targetCadPrefix?: string;
  targetMeshes?: THREE.Object3D[];
  allSiteMeshes: THREE.Object3D[];
  groundTargets: THREE.Object3D[];
  groundBaseY: number;
  unitScale: number;
  fallbackBounds?: SiteBoundingBoxInfo;
}

/**
 * Anchors a fire/smoke/explosion hotspot onto a real scene surface:
 * 1. Downward Raycaster against the target CAD building/equipment meshes (excluding effect rigs),
 *    scanning nearby radial offsets or the target footprint if the exact center falls on a gap.
 * 2. Downward Raycaster against all visible scene building/terrain meshes at (x, z).
 * 3. Box3 surface of the target building (with (x, z) clamped inside the box) or terrain height,
 *    always applying a small positive vertical offset so the base glow sits flush on the surface.
 */
export function resolveHotspotSurfacePosition(params: ResolveHotspotSurfaceParams): Vec3Tuple {
  const {
    desiredX,
    desiredZ,
    elevationMeters = 0,
    anchorMode = "roof",
    targetCadPrefix,
    targetMeshes,
    allSiteMeshes,
    groundTargets,
    groundBaseY,
    unitScale,
    fallbackBounds,
  } = params;

  const surfaceOffset = 0.08 * unitScale;
  const cleanTargetMeshes = filterSurfaceMeshes(targetMeshes);
  const cleanAllMeshes = filterSurfaceMeshes(allSiteMeshes);
  const cleanGroundTargets = filterSurfaceMeshes(groundTargets);

  const groundY = sampleSurfaceY(desiredX, desiredZ, cleanGroundTargets, groundBaseY);
  const minValidSurfaceY = groundBaseY - 2.0 * unitScale;
  const targetBox = computeBoundingBoxFromTargets(cleanTargetMeshes, fallbackBounds);
  const expectedY = groundY + elevationMeters * unitScale;
  const maxSceneY = Math.max(4.0, (targetBox?.max.y ?? expectedY) + 2.0);

  const castDownAllHits = (px: number, pz: number, meshes: THREE.Object3D[], rayTop: number) => {
    if (meshes.length === 0) return [] as THREE.Intersection[];
    _downRayOrigin.set(px, rayTop, pz);
    _downRaycaster.set(_downRayOrigin, _downRayDir);
    _downRaycaster.near = 0;
    _downRaycaster.far = Math.max(1.0, rayTop - (groundBaseY - 2.5));
    return _downRaycaster.intersectObjects(meshes, false);
  };

  // Build radial probe offsets around (desiredX, desiredZ)
  const radialRadiiMeters = [0, 2.5, 5.5, 9.5, 14.5];
  const probePoints: Array<{ x: number; z: number }> = [];
  for (const rm of radialRadiiMeters) {
    if (rm === 0) {
      probePoints.push({ x: desiredX, z: desiredZ });
      continue;
    }
    const rad = rm * unitScale;
    const count = rm <= 3 ? 4 : 8;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const px = desiredX + Math.cos(ang) * rad;
      const pz = desiredZ + Math.sin(ang) * rad;
      if (
        !targetBox ||
        (px >= targetBox.min.x - 1 * unitScale &&
          px <= targetBox.max.x + 1 * unitScale &&
          pz >= targetBox.min.z - 1 * unitScale &&
          pz <= targetBox.max.z + 1 * unitScale)
      ) {
        probePoints.push({ x: px, z: pz });
      }
    }
  }
  if (targetBox) {
    const cx = (targetBox.min.x + targetBox.max.x) * 0.5;
    const cz = (targetBox.min.z + targetBox.max.z) * 0.5;
    probePoints.push({ x: cx, z: cz });
  }

  const buildBoxGridPoints = (box: THREE.Box3, steps: number): Array<{ x: number; z: number }> => {
    const pts: Array<{ x: number; z: number }> = [];
    for (let ix = 0; ix < steps; ix++) {
      const fx = ix / (steps - 1);
      const px = box.min.x + (box.max.x - box.min.x) * (0.08 + 0.84 * fx);
      for (let iz = 0; iz < steps; iz++) {
        const fz = iz / (steps - 1);
        const pz = box.min.z + (box.max.z - box.min.z) * (0.08 + 0.84 * fz);
        pts.push({ x: px, z: pz });
      }
    }
    pts.sort(
      (a, b) =>
        Math.hypot(a.x - desiredX, a.z - desiredZ) - Math.hypot(b.x - desiredX, b.z - desiredZ),
    );
    return pts;
  };

  // --- Stage 1: Target Building / Equipment Raycaster ---
  if (cleanTargetMeshes.length > 0) {
    if (anchorMode === "ground") {
      for (const pt of probePoints) {
        const hits = castDownAllHits(pt.x, pt.z, cleanTargetMeshes, maxSceneY);
        const lowHit = hits.find((h) => h.point.y >= minValidSurfaceY);
        if (lowHit) {
          return {
            x: pt.x,
            y: Math.max(groundY + surfaceOffset, lowHit.point.y + surfaceOffset),
            z: pt.z,
          };
        }
      }
    } else if (anchorMode === "interior_exact") {
      // For interior equipment (TG-1, TG-2, Reactor Core): prefer internal surface hits near expectedY
      // while avoiding exterior roofs far above expectedY and never floating in empty air.
      const isCoreTarget = targetCadPrefix === "CAD 019";
      const rayTop = isCoreTarget
        ? Math.max(expectedY + 12 * unitScale, (targetBox?.max.y ?? expectedY) + 1.0)
        : Math.max(expectedY + 12 * unitScale, maxSceneY);

      const scanInterior = (pts: Array<{ x: number; z: number }>, breakEarly: boolean) => {
        let bestHit: { x: number; y: number; z: number; score: number } | null = null;
        for (let idx = 0; idx < pts.length; idx++) {
          const pt = pts[idx]!;
          const hits = castDownAllHits(pt.x, pt.z, cleanTargetMeshes, rayTop);
          for (const h of hits) {
            const hy = h.point.y;
            if (hy < minValidSurfaceY) continue;
            // For turbine halls (CAD 080 / CAD 125), ignore outer roof hits > 32m when anchoring interior TG
            if (!isCoreTarget && hy > groundY + 32 * unitScale) continue;
            const distFromDesired = Math.hypot(pt.x - desiredX, pt.z - desiredZ);
            const elevDiff = Math.abs(hy - expectedY);
            const score = elevDiff + distFromDesired * 0.45;
            if (!bestHit || score < bestHit.score) {
              bestHit = { x: pt.x, y: hy, z: pt.z, score };
            }
          }
          if (
            breakEarly &&
            idx === 0 &&
            bestHit &&
            Math.abs(bestHit.y - expectedY) <= 6 * unitScale
          ) {
            break;
          }
        }
        return bestHit;
      };

      let bestHit = scanInterior(probePoints, true);
      if (!bestHit && targetBox) {
        bestHit = scanInterior(buildBoxGridPoints(targetBox, 7), false);
      }

      if (bestHit) {
        return {
          x: bestHit.x,
          y: Math.max(minValidSurfaceY + surfaceOffset, bestHit.y + surfaceOffset),
          z: bestHit.z,
        };
      }
    } else {
      // "roof" mode: find real exterior roof / dome / stack top triangle
      // Tall narrow vent stack (CAD 169): concentric tight rings + 9x9 grid to lock directly onto stack rim
      if (targetCadPrefix === "CAD 169" && targetBox) {
        const stackCx = (targetBox.min.x + targetBox.max.x) * 0.5;
        const stackCz = (targetBox.min.z + targetBox.max.z) * 0.5;
        const stackProbes: Array<{ x: number; z: number }> = [{ x: stackCx, z: stackCz }];
        for (const rMeters of [0.6, 1.0, 1.25, 1.5, 2.0, 2.8]) {
          const rad = rMeters * unitScale;
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            stackProbes.push({
              x: stackCx + Math.cos(a) * rad,
              z: stackCz + Math.sin(a) * rad,
            });
          }
        }
        stackProbes.push(...buildBoxGridPoints(targetBox, 9));

        let highestStackHit: { x: number; y: number; z: number } | null = null;
        for (const pt of stackProbes) {
          const hits = castDownAllHits(pt.x, pt.z, cleanTargetMeshes, maxSceneY);
          if (hits.length > 0) {
            const topY = hits[0]!.point.y;
            if (!highestStackHit || topY > highestStackHit.y) {
              highestStackHit = { x: pt.x, y: topY, z: pt.z };
            }
          }
        }
        if (highestStackHit) {
          // If the stack mouth is a hollow ring centered at (stackCx, stackCz) within 3m, anchor at the stack centerline flush with the top rim
          const rimRadiusMeters =
            Math.hypot(highestStackHit.x - stackCx, highestStackHit.z - stackCz) / unitScale;
          if (rimRadiusMeters <= 3.0) {
            return {
              x: stackCx,
              y: highestStackHit.y + surfaceOffset,
              z: stackCz,
            };
          }
          return {
            x: highestStackHit.x,
            y: highestStackHit.y + surfaceOffset,
            z: highestStackHit.z,
          };
        }
      }

      // Open switchyards (CAD 1102 ORU / CAD 503): anchor onto solid transformer/equipment tops (2.5m..10m), avoiding high masts & thin wires
      if (targetCadPrefix === "CAD 1102" || targetCadPrefix === "CAD 503") {
        const searchPts = targetBox
          ? [...probePoints, ...buildBoxGridPoints(targetBox, 7)]
          : probePoints;
        let bestEquipHit: { x: number; y: number; z: number; dist: number } | null = null;
        for (const pt of searchPts) {
          const hits = castDownAllHits(pt.x, pt.z, cleanTargetMeshes, groundY + 14 * unitScale);
          for (const h of hits) {
            if (h.point.y >= groundY + 2.5 * unitScale && h.point.y <= groundY + 10.5 * unitScale) {
              const dist = Math.hypot(pt.x - desiredX, pt.z - desiredZ);
              if (!bestEquipHit || dist < bestEquipHit.dist) {
                bestEquipHit = { x: pt.x, y: h.point.y, z: pt.z, dist };
              }
              break;
            }
          }
          if (bestEquipHit && bestEquipHit.dist <= 3.0 * unitScale) break;
        }
        if (bestEquipHit) {
          return {
            x: bestEquipHit.x,
            y: bestEquipHit.y + surfaceOffset,
            z: bestEquipHit.z,
          };
        }
      }

      // Standard roofs & reactor containment domes
      const isTallStructure = Boolean(targetBox && targetBox.max.y > groundY + 4.0 * unitScale);
      const minRoofY = isTallStructure ? groundY + 2.0 * unitScale : minValidSurfaceY;
      const roofSearchPts = targetBox
        ? [...probePoints, ...buildBoxGridPoints(targetBox, 7)]
        : probePoints;

      for (const pt of roofSearchPts) {
        const hits = castDownAllHits(pt.x, pt.z, cleanTargetMeshes, maxSceneY);
        if (hits.length > 0) {
          const topY = hits[0]!.point.y;
          if (topY >= minRoofY) {
            return {
              x: pt.x,
              y: topY + surfaceOffset,
              z: pt.z,
            };
          }
        }
      }

      // Accept any valid surface hit on the target building if roof threshold was not met
      for (const pt of probePoints) {
        const hits = castDownAllHits(pt.x, pt.z, cleanTargetMeshes, maxSceneY);
        const valid = hits.find((h) => h.point.y >= minValidSurfaceY);
        if (valid) {
          return {
            x: pt.x,
            y: valid.point.y + surfaceOffset,
            z: pt.z,
          };
        }
      }
    }
  }

  // --- Stage 2: General Site Geometry Raycaster Fallback (excluding fire/smoke rigs) ---
  if (cleanAllMeshes.length > 0) {
    for (let i = 0; i < Math.min(probePoints.length, 9); i++) {
      const pt = probePoints[i]!;
      const hits = castDownAllHits(pt.x, pt.z, cleanAllMeshes, maxSceneY);
      if (hits.length > 0) {
        if (anchorMode === "interior_exact") {
          let closest = hits[0]!;
          let minDiff = Math.abs(closest.point.y - expectedY);
          for (const h of hits) {
            if (h.point.y < minValidSurfaceY) continue;
            const d = Math.abs(h.point.y - expectedY);
            if (d < minDiff) {
              minDiff = d;
              closest = h;
            }
          }
          if (closest.point.y >= minValidSurfaceY) {
            return {
              x: pt.x,
              y: closest.point.y + surfaceOffset,
              z: pt.z,
            };
          }
        } else {
          const valid = hits.find((h) => h.point.y >= minValidSurfaceY);
          if (valid) {
            return {
              x: pt.x,
              y: valid.point.y + surfaceOffset,
              z: pt.z,
            };
          }
        }
      }
    }
  }

  // --- Stage 3: Safe Ground Surface Fallback (NEVER float at Box3 max.y in empty air) ---
  const clampedX = targetBox
    ? Math.max(targetBox.min.x, Math.min(targetBox.max.x, desiredX))
    : desiredX;
  const clampedZ = targetBox
    ? Math.max(targetBox.min.z, Math.min(targetBox.max.z, desiredZ))
    : desiredZ;
  const safeGroundY = sampleSurfaceY(clampedX, clampedZ, cleanGroundTargets, groundBaseY);
  return {
    x: clampedX,
    y: safeGroundY + surfaceOffset,
    z: clampedZ,
  };
}

/**
 * Samples the exact geometric Y coordinate on a target building or internal equipment mesh via Raycaster,
 * preventing fire/smoke/explosion rigs from floating above roofs, domes, or vent stacks.
 */
export function sampleBuildingAnchorY(
  x: number,
  z: number,
  targetMeshes: THREE.Object3D[] | undefined,
  fallbackY: number,
  unitScale: number,
  mode: "ground" | "roof" | "interior_exact" = "roof",
  expectedElevationY?: number,
): number {
  const cleanMeshes = filterSurfaceMeshes(targetMeshes);
  if (cleanMeshes.length === 0) {
    return fallbackY + 0.08 * unitScale;
  }

  const resolved = resolveHotspotSurfacePosition({
    desiredX: x,
    desiredZ: z,
    elevationMeters:
      expectedElevationY !== undefined ? (expectedElevationY - fallbackY) / unitScale : 0,
    anchorMode: mode,
    targetMeshes: cleanMeshes,
    allSiteMeshes: cleanMeshes,
    groundTargets: cleanMeshes,
    groundBaseY: fallbackY,
    unitScale,
  });
  return resolved.y;
}

const COLLISION_ANGLES_RAD = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2];

/**
 * Resolves horizontal movement against site buildings/walls using multi-ray collision checks
 * scaled strictly to `unitScale`. Slides cleanly along walls when brushing obstacles.
 */
export function resolveHorizontalCollision(
  currentPos: THREE.Vector3,
  desiredPos: THREE.Vector3,
  collisionRadius: number,
  unitScale: number,
  wallTargets: THREE.Object3D[],
  siteBounds?: { minX: number; maxX: number; minZ: number; maxZ: number },
  outTarget?: THREE.Vector3,
): THREE.Vector3 {
  const out = outTarget ? outTarget.copy(desiredPos) : desiredPos.clone();

  if (siteBounds) {
    out.x = Math.max(siteBounds.minX, Math.min(siteBounds.maxX, out.x));
    out.z = Math.max(siteBounds.minZ, Math.min(siteBounds.maxZ, out.z));
  }

  if (wallTargets.length === 0) return out;

  const moveX = out.x - currentPos.x;
  const moveZ = out.z - currentPos.z;
  const moveLen = Math.hypot(moveX, moveZ);
  if (moveLen < 1e-6) return out;

  const probeHeight = currentPos.y + 1.0 * unitScale;
  const baseDirAngle = Math.atan2(moveZ, moveX);
  const probeFar = collisionRadius + moveLen;

  let blockedX = false;
  let blockedZ = false;

  for (const offset of COLLISION_ANGLES_RAD) {
    const angle = baseDirAngle + offset;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);

    _horizOrigin.set(currentPos.x, probeHeight, currentPos.z);
    _horizDir.set(dx, 0, dz);
    _horizRaycaster.set(_horizOrigin, _horizDir);
    _horizRaycaster.near = 0;
    _horizRaycaster.far = probeFar;

    const hits = _horizRaycaster.intersectObjects(wallTargets, false);
    if (hits.length > 0 && hits[0]!.distance < collisionRadius + moveLen * 0.8) {
      if (Math.abs(dx) > 0.35) blockedX = true;
      if (Math.abs(dz) > 0.35) blockedZ = true;
    }
  }

  if (blockedX) out.x = currentPos.x;
  if (blockedZ) out.z = currentPos.z;

  // Final axis check if full diagonal still hits
  if ((blockedX || blockedZ) && (out.x !== currentPos.x || out.z !== currentPos.z)) {
    const remX = out.x - currentPos.x;
    const remZ = out.z - currentPos.z;
    const remLen = Math.hypot(remX, remZ);
    if (remLen > 1e-6) {
      _horizOrigin.set(currentPos.x, probeHeight, currentPos.z);
      _horizDir.set(remX / remLen, 0, remZ / remLen);
      _horizRaycaster.set(_horizOrigin, _horizDir);
      _horizRaycaster.far = collisionRadius + remLen;
      const hits = _horizRaycaster.intersectObjects(wallTargets, false);
      if (hits.length > 0 && hits[0]!.distance < collisionRadius + remLen * 0.8) {
        out.x = currentPos.x;
        out.z = currentPos.z;
      }
    }
  }

  return out;
}
