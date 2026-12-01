import * as THREE from "three";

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

const ANCHOR_PROBE_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [0.025, 0],
  [-0.025, 0],
  [0, 0.025],
  [0, -0.025],
];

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
  if (!targetMeshes || targetMeshes.length === 0) {
    return expectedElevationY ?? fallbackY;
  }

  if (mode === "interior_exact" && expectedElevationY !== undefined) {
    // Raycast from just above expected internal equipment level to seat directly onto the equipment surface
    const rayTop = expectedElevationY + 8 * unitScale;
    let bestInteriorY: number | null = null;
    for (const [ox, oz] of ANCHOR_PROBE_OFFSETS) {
      _downRayOrigin.set(x + ox, rayTop, z + oz);
      _downRaycaster.set(_downRayOrigin, _downRayDir);
      _downRaycaster.near = 0;
      _downRaycaster.far = rayTop - fallbackY + 0.5;
      const hits = _downRaycaster.intersectObjects(targetMeshes, false);
      if (hits.length > 0) {
        const hitY = hits[0]!.point.y;
        if (
          hitY >= fallbackY + 2 * unitScale &&
          (bestInteriorY === null ||
            Math.abs(hitY - expectedElevationY) < Math.abs(bestInteriorY - expectedElevationY))
        ) {
          bestInteriorY = hitY;
        }
      }
    }
    return bestInteriorY !== null ? bestInteriorY - 0.5 * unitScale : expectedElevationY;
  }

  // Roof / top-surface mode: find highest real geometry triangle hit on the target structure
  let highestHitY: number | null = null;
  for (const [ox, oz] of ANCHOR_PROBE_OFFSETS) {
    _downRayOrigin.set(x + ox, 3.0, z + oz);
    _downRaycaster.set(_downRayOrigin, _downRayDir);
    _downRaycaster.near = 0;
    _downRaycaster.far = 3.5;
    const hits = _downRaycaster.intersectObjects(targetMeshes, false);
    if (hits.length > 0) {
      const y = hits[0]!.point.y;
      if (highestHitY === null || y > highestHitY) {
        highestHitY = y;
      }
    }
  }

  if (highestHitY !== null) {
    // Seat slightly (0.45m) into roof surface so flames sit firmly on geometry without any visible gap
    return Math.max(fallbackY, highestHitY - 0.45 * unitScale);
  }

  return expectedElevationY ?? fallbackY;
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
): THREE.Vector3 {
  const out = desiredPos.clone();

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
