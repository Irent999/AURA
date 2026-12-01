import * as THREE from "three";

const _downRayOrigin = new THREE.Vector3();
const _downRayDir = new THREE.Vector3(0, -1, 0);
const _downRaycaster = new THREE.Raycaster();

const _horizOrigin = new THREE.Vector3();
const _horizDir = new THREE.Vector3();
const _horizRaycaster = new THREE.Raycaster();

/**
 * Dynamically samples surface elevation (Y) at world (x, z) using downward Raycaster
 * against ground pads and structure decks. Always returns a finite height.
 */
export function sampleSurfaceY(
  x: number,
  z: number,
  groundTargets: THREE.Object3D[],
  fallbackY: number,
  rayStartY = 3.0,
): number {
  if (groundTargets.length === 0) return fallbackY;

  _downRayOrigin.set(x, rayStartY, z);
  _downRaycaster.set(_downRayOrigin, _downRayDir);
  _downRaycaster.near = 0;
  _downRaycaster.far = rayStartY - fallbackY + 4.0;

  const hits = _downRaycaster.intersectObjects(groundTargets, false);
  if (hits.length > 0) {
    // Prefer hit nearest expected site ground level if multiple layers overlap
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
