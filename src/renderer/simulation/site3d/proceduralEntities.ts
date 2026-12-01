import * as THREE from "three";

let sharedParticleTex: THREE.CanvasTexture | null = null;

function getSoftParticleTexture(): THREE.CanvasTexture {
  if (sharedParticleTex) return sharedParticleTex;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.75)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  sharedParticleTex = tex;
  return tex;
}

export interface FireTruckRig {
  group: THREE.Group;
  wheels: THREE.Mesh[];
  monitorPivot: THREE.Group;
  nozzleTip: THREE.Object3D;
  beaconBlueMat: THREE.MeshStandardMaterial;
  beaconRedMat: THREE.MeshStandardMaterial;
  beaconBlueLight: THREE.PointLight;
  beaconRedLight: THREE.PointLight;
  dispose: () => void;
}

/**
 * Composite KAMAZ AC-40 fire truck scaled strictly to real-world meters * unitScale:
 * Length ~8.2 m, Width ~2.5 m, Height ~3.2 m, bottom-center pivoted at y = 0.
 */
export function createFireTruckRig(unitScale: number): FireTruckRig {
  const s = unitScale;
  const group = new THREE.Group();
  group.name = "MCHS_FireTruck";

  const disposables: { dispose: () => void }[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const redPaint = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.25 }),
  );
  const whiteStripe = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.1 }),
  );
  const darkChassis = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.4 }),
  );
  const shutterMetal = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.75 }),
  );
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.8 }),
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88, metalness: 0.05 }),
  );
  const headlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfef08a,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    }),
  );
  const beaconBlueMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2563eb,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    }),
  );
  const beaconRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xb91c1c,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    }),
  );

  // Lower frame (ground clearance 0.45m)
  const chassis = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(2.3 * s, 0.45 * s, 7.8 * s)),
    darkChassis,
  );
  chassis.position.set(0, 0.65 * s, 0);
  chassis.castShadow = true;
  group.add(chassis);

  // Front crew cab (+Z is forward)
  const cab = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(2.42 * s, 2.05 * s, 2.35 * s)),
    redPaint,
  );
  cab.position.set(0, 1.88 * s, 2.55 * s);
  cab.castShadow = true;
  group.add(cab);

  // White MCHS stripe on cab & body
  const stripe = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(2.46 * s, 0.28 * s, 7.65 * s)),
    whiteStripe,
  );
  stripe.position.set(0, 1.48 * s, -0.02 * s);
  group.add(stripe);

  // Windshield
  const windshield = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(2.18 * s, 0.85 * s, 0.1 * s)),
    glassMat,
  );
  windshield.position.set(0, 2.25 * s, 3.71 * s);
  group.add(windshield);

  // Rear tank & pump body
  const tankBody = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(2.44 * s, 2.1 * s, 5.15 * s)),
    redPaint,
  );
  tankBody.position.set(0, 1.92 * s, -1.35 * s);
  tankBody.castShadow = true;
  group.add(tankBody);

  // Side silver equipment shutters (left & right)
  const shutterGeo = trackGeom(new THREE.BoxGeometry(2.48 * s, 1.15 * s, 3.9 * s));
  const shutters = new THREE.Mesh(shutterGeo, shutterMetal);
  shutters.position.set(0, 1.85 * s, -1.3 * s);
  group.add(shutters);

  // Front bumper + headlights
  const bumper = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(2.48 * s, 0.35 * s, 0.35 * s)),
    darkChassis,
  );
  bumper.position.set(0, 0.78 * s, 3.88 * s);
  group.add(bumper);

  const hlGeo = trackGeom(new THREE.BoxGeometry(0.32 * s, 0.2 * s, 0.08 * s));
  for (const side of [-0.85, 0.85]) {
    const hl = new THREE.Mesh(hlGeo, headlightMat);
    hl.position.set(side * s, 1.12 * s, 3.76 * s);
    group.add(hl);
  }

  // Roof ladder rails
  const ladder = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.95 * s, 0.18 * s, 4.4 * s)),
    shutterMetal,
  );
  ladder.position.set(-0.45 * s, 3.06 * s, -1.4 * s);
  group.add(ladder);

  // Lightbar & twin emergency beacons on cab roof
  const barBase = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(1.75 * s, 0.12 * s, 0.36 * s)),
    darkChassis,
  );
  barBase.position.set(0, 2.97 * s, 2.85 * s);
  group.add(barBase);

  const beaconGeo = trackGeom(new THREE.CylinderGeometry(0.16 * s, 0.18 * s, 0.22 * s, 12));
  const blueCap = new THREE.Mesh(beaconGeo, beaconBlueMat);
  blueCap.position.set(-0.62 * s, 3.12 * s, 2.85 * s);
  group.add(blueCap);

  const redCap = new THREE.Mesh(beaconGeo, beaconRedMat);
  redCap.position.set(0.62 * s, 3.12 * s, 2.85 * s);
  group.add(redCap);

  const beaconBlueLight = new THREE.PointLight(0x3b82f6, 0, 28 * s, 1.5);
  beaconBlueLight.position.set(-0.62 * s, 3.45 * s, 2.85 * s);
  group.add(beaconBlueLight);

  const beaconRedLight = new THREE.PointLight(0xef4444, 0, 28 * s, 1.5);
  beaconRedLight.position.set(0.62 * s, 3.45 * s, 2.85 * s);
  group.add(beaconRedLight);

  // Roof water monitor turret (+Z forward default)
  const monitorPivot = new THREE.Group();
  monitorPivot.position.set(0.55 * s, 3.05 * s, 0.7 * s);
  const turretBase = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.18 * s, 0.22 * s, 0.35 * s, 10)),
    shutterMetal,
  );
  monitorPivot.add(turretBase);

  const barrel = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.08 * s, 0.11 * s, 0.95 * s, 10)),
    shutterMetal,
  );
  barrel.rotation.x = Math.PI / 2 - 0.15;
  barrel.position.set(0, 0.24 * s, 0.42 * s);
  monitorPivot.add(barrel);

  const nozzleTip = new THREE.Object3D();
  nozzleTip.position.set(0, 0.32 * s, 0.9 * s);
  monitorPivot.add(nozzleTip);
  group.add(monitorPivot);

  // 6 Wheels (front steer axle + twin rear axles)
  const wheelGeo = trackGeom(new THREE.CylinderGeometry(0.52 * s, 0.52 * s, 0.34 * s, 14));
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelZPositions = [2.45 * s, -1.2 * s, -2.55 * s];
  const wheels: THREE.Mesh[] = [];
  for (const wz of wheelZPositions) {
    for (const side of [-1.08 * s, 1.08 * s]) {
      const wheel = new THREE.Mesh(wheelGeo, tireMat);
      wheel.position.set(side, 0.52 * s, wz);
      wheel.castShadow = true;
      group.add(wheel);
      wheels.push(wheel);
    }
  }

  return {
    group,
    wheels,
    monitorPivot,
    nozzleTip,
    beaconBlueMat,
    beaconRedMat,
    beaconBlueLight,
    beaconRedLight,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export interface HumanFigureRig {
  group: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  extinguisherTip: THREE.Object3D | null;
  dispose: () => void;
}

/**
 * Articulated human figure (1.75 m tall scaled strictly to unitScale, bottom-center pivoted).
 */
export function createHumanFigureRig(
  unitScale: number,
  variant: "player" | "worker",
): HumanFigureRig {
  const s = unitScale;
  const group = new THREE.Group();
  group.name = variant === "player" ? "MCHS_Player" : "NPP_Worker_NPC";

  const disposables: { dispose: () => void }[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const suitMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: variant === "player" ? 0x1d4ed8 : 0xf97316,
      roughness: 0.65,
    }),
  );
  const pantsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: variant === "player" ? 0x1e293b : 0x334155,
      roughness: 0.78,
    }),
  );
  const vestMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeab308,
      emissive: 0xca8a04,
      emissiveIntensity: 0.25,
      roughness: 0.45,
    }),
  );
  const skinMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.75 }));
  const helmetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: variant === "player" ? 0xf8fafc : 0xfacc15,
      roughness: 0.3,
    }),
  );

  // Legs (0.0m -> 0.85m)
  const legGeo = trackGeom(new THREE.BoxGeometry(0.16 * s, 0.82 * s, 0.18 * s));
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.11 * s, 0.85 * s, 0);
  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.y = -0.41 * s;
  leftLeg.castShadow = true;
  leftLegPivot.add(leftLeg);
  group.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.11 * s, 0.85 * s, 0);
  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.y = -0.41 * s;
  rightLeg.castShadow = true;
  rightLegPivot.add(rightLeg);
  group.add(rightLegPivot);

  // Torso (0.85m -> 1.44m)
  const torso = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.42 * s, 0.58 * s, 0.24 * s)),
    suitMat,
  );
  torso.position.set(0, 1.15 * s, 0);
  torso.castShadow = true;
  group.add(torso);

  const vest = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.44 * s, 0.26 * s, 0.26 * s)),
    vestMat,
  );
  vest.position.set(0, 1.18 * s, 0);
  group.add(vest);

  // Head + Helmet (1.46m -> 1.75m)
  const head = new THREE.Mesh(trackGeom(new THREE.SphereGeometry(0.13 * s, 10, 10)), skinMat);
  head.position.set(0, 1.57 * s, 0);
  group.add(head);

  const helmet = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(0.15 * s, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58)),
    helmetMat,
  );
  helmet.position.set(0, 1.61 * s, 0);
  helmet.castShadow = true;
  group.add(helmet);

  // Arms
  const armGeo = trackGeom(new THREE.BoxGeometry(0.13 * s, 0.56 * s, 0.14 * s));
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.29 * s, 1.38 * s, 0);
  const leftArm = new THREE.Mesh(armGeo, suitMat);
  leftArm.position.y = -0.25 * s;
  leftArmPivot.add(leftArm);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.29 * s, 1.38 * s, 0);
  const rightArm = new THREE.Mesh(armGeo, suitMat);
  rightArm.position.y = -0.25 * s;
  rightArmPivot.add(rightArm);
  group.add(rightArmPivot);

  let extinguisherTip: THREE.Object3D | null = null;
  if (variant === "player") {
    const canMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 }));
    const extCan = new THREE.Mesh(
      trackGeom(new THREE.CylinderGeometry(0.08 * s, 0.08 * s, 0.42 * s, 10)),
      canMat,
    );
    extCan.rotation.x = Math.PI / 2 - 0.35;
    extCan.position.set(0.04 * s, -0.35 * s, 0.22 * s);
    rightArmPivot.add(extCan);

    extinguisherTip = new THREE.Object3D();
    extinguisherTip.position.set(0.04 * s, -0.28 * s, 0.45 * s);
    rightArmPivot.add(extinguisherTip);
  }

  return {
    group,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    extinguisherTip,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export interface ExitGateRig {
  group: THREE.Group;
  dispose: () => void;
}

/**
 * Illuminated evacuation exit arch (4.5 m wide x 3.8 m high scaled by unitScale).
 */
export function createEmergencyExitGate(unitScale: number): ExitGateRig {
  const s = unitScale;
  const group = new THREE.Group();
  group.name = "Emergency_Exit_Gate";

  const disposables: { dispose: () => void }[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.4 }));
  const signMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    }),
  );
  const ringMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    }),
  );

  const pillarGeo = trackGeom(new THREE.BoxGeometry(0.32 * s, 3.8 * s, 0.32 * s));
  const leftPillar = new THREE.Mesh(pillarGeo, frameMat);
  leftPillar.position.set(-2.25 * s, 1.9 * s, 0);
  group.add(leftPillar);

  const rightPillar = new THREE.Mesh(pillarGeo, frameMat);
  rightPillar.position.set(2.25 * s, 1.9 * s, 0);
  group.add(rightPillar);

  const header = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(4.85 * s, 0.72 * s, 0.36 * s)),
    signMat,
  );
  header.position.set(0, 3.65 * s, 0);
  group.add(header);

  const beaconRing = new THREE.Mesh(
    trackGeom(new THREE.RingGeometry(2.4 * s, 2.85 * s, 28)),
    ringMat,
  );
  beaconRing.rotation.x = -Math.PI / 2;
  beaconRing.position.y = 0.08 * s;
  group.add(beaconRing);

  return {
    group,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export interface FireSmokeRig {
  group: THREE.Group;
  update: (
    dt: number,
    intensity: number,
    windDirDeg: number,
    windSpeedMs: number,
    elapsed: number,
  ) => void;
  dispose: () => void;
}

/**
 * Volumetric flame + rising wind-drifted smoke particle plume scaled strictly to unitScale.
 */
export function createFireSmokeRig(unitScale: number, radiusMeters: number): FireSmokeRig {
  const s = unitScale;
  const r = Math.max(2, radiusMeters) * s;
  const group = new THREE.Group();
  const tex = getSoftParticleTexture();

  const FLAME_COUNT = 34;
  const SMOKE_COUNT = 56;

  const flamePos = new Float32Array(FLAME_COUNT * 3);
  const flameSeeds = new Float32Array(FLAME_COUNT * 3);
  for (let i = 0; i < FLAME_COUNT; i++) {
    const angle = (i / FLAME_COUNT) * Math.PI * 2 + (i % 3) * 0.4;
    const dist = (((i * 37) % 100) / 100) * r * 0.8;
    flamePos[i * 3] = Math.cos(angle) * dist;
    flamePos[i * 3 + 1] = (((i * 19) % 100) / 100) * 4.5 * s;
    flamePos[i * 3 + 2] = Math.sin(angle) * dist;

    flameSeeds[i * 3] = angle;
    flameSeeds[i * 3 + 1] = 0.4 + ((i * 23) % 60) / 100;
    flameSeeds[i * 3 + 2] = dist;
  }

  const flameGeo = new THREE.BufferGeometry();
  flameGeo.setAttribute("position", new THREE.BufferAttribute(flamePos, 3));
  const flameMat = new THREE.PointsMaterial({
    map: tex,
    color: 0xff6b1a,
    size: 4.8 * s,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const flamePoints = new THREE.Points(flameGeo, flameMat);
  flamePoints.frustumCulled = false;
  group.add(flamePoints);

  const smokePos = new Float32Array(SMOKE_COUNT * 3);
  const smokeLife = new Float32Array(SMOKE_COUNT);
  for (let i = 0; i < SMOKE_COUNT; i++) {
    smokeLife[i] = i / SMOKE_COUNT;
    smokePos[i * 3] = 0;
    smokePos[i * 3 + 1] = smokeLife[i]! * 24 * s;
    smokePos[i * 3 + 2] = 0;
  }

  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute("position", new THREE.BufferAttribute(smokePos, 3));
  const smokeMat = new THREE.PointsMaterial({
    map: tex,
    color: 0x334155,
    size: 9.5 * s,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  group.add(smokePoints);

  const glowLight = new THREE.PointLight(0xff5a1f, 2.2, 42 * s, 1.5);
  glowLight.position.set(0, 2.8 * s, 0);
  group.add(glowLight);

  const update = (
    dt: number,
    intensity: number,
    windDirDeg: number,
    windSpeedMs: number,
    elapsed: number,
  ) => {
    const clamped = Math.max(0, Math.min(1, intensity));
    flamePoints.visible = clamped > 0.02;
    glowLight.intensity = clamped * (2.2 + Math.sin(elapsed * 13) * 0.45);
    flameMat.opacity = clamped * 0.92;
    flameMat.size = (2.4 + clamped * 3.0) * s;

    // Extinguished fire turns briefly into light steam before vanishing
    smokeMat.color.setHex(clamped > 0.05 ? 0x334155 : 0xcbd5e1);
    smokeMat.opacity = clamped > 0.05 ? 0.25 + clamped * 0.45 : 0.14;
    smokePoints.visible = true;

    const fArr = (flameGeo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    if (flamePoints.visible) {
      for (let i = 0; i < FLAME_COUNT; i++) {
        const seedA = flameSeeds[i * 3]!;
        const speed = flameSeeds[i * 3 + 1]!;
        const radDist = flameSeeds[i * 3 + 2]! * (0.4 + 0.6 * clamped);
        const hPhase = (elapsed * speed * 1.4 + i * 0.17) % 1;
        fArr[i * 3] = Math.cos(seedA + elapsed * 1.2) * radDist * (1 - hPhase * 0.55);
        fArr[i * 3 + 1] = (0.5 + hPhase * (5.2 * clamped + 1.0)) * s;
        fArr[i * 3 + 2] = Math.sin(seedA + elapsed * 1.2) * radDist * (1 - hPhase * 0.55);
      }
      flameGeo.getAttribute("position").needsUpdate = true;
    }

    const windRad = (windDirDeg * Math.PI) / 180;
    const windDriftX = Math.sin(windRad) * Math.min(windSpeedMs, 14) * s;
    const windDriftZ = -Math.cos(windRad) * Math.min(windSpeedMs, 14) * s;
    const sArr = (smokeGeo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;

    for (let i = 0; i < SMOKE_COUNT; i++) {
      let life = smokeLife[i]! + dt * 0.22;
      if (life >= 1) {
        life -= 1;
      }
      smokeLife[i] = life;
      const spread = (0.6 + life * 4.5) * r;
      const swirlAngle = i * 1.7 + elapsed * 0.7;
      sArr[i * 3] = windDriftX * life * 4.2 + Math.cos(swirlAngle) * spread;
      sArr[i * 3 + 1] = (2.2 + life * (16 + clamped * 16)) * s;
      sArr[i * 3 + 2] = windDriftZ * life * 4.2 + Math.sin(swirlAngle) * spread;
    }
    smokeGeo.getAttribute("position").needsUpdate = true;
  };

  return {
    group,
    update,
    dispose: () => {
      flameGeo.dispose();
      flameMat.dispose();
      smokeGeo.dispose();
      smokeMat.dispose();
    },
  };
}

export interface WaterJetRig {
  points: THREE.Points;
  update: (
    active: boolean,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    rangeMeters: number,
    elapsed: number,
  ) => void;
  dispose: () => void;
}

/**
 * Parabolic water/foam stream for both the Fire Truck roof monitor and Player extinguisher.
 */
export function createWaterJetRig(unitScale: number, isFoam = false): WaterJetRig {
  const s = unitScale;
  const COUNT = 44;
  const positions = new Float32Array(COUNT * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    map: getSoftParticleTexture(),
    color: isFoam ? 0xe0f2fe : 0x38bdf8,
    size: (isFoam ? 1.2 : 1.7) * s,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });

  const points = new THREE.Points(geo, mat);
  points.visible = false;
  points.frustumCulled = false;

  const update = (
    active: boolean,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    rangeMeters: number,
    elapsed: number,
  ) => {
    points.visible = active;
    if (!active) return;

    const arr = (geo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    const rangeUnits = rangeMeters * s;
    const dropUnits = (isFoam ? 0.9 : 2.2) * s;

    for (let i = 0; i < COUNT; i++) {
      const t = (i / COUNT + ((elapsed * 3.8) % 1)) % 1;
      const dist = t * rangeUnits;
      const arcLift = Math.sin(t * Math.PI) * 1.4 * s - t * t * dropUnits;
      const jitter = (Math.sin(i * 12.7 + elapsed * 25) * 0.25 + 0.05) * t * s;

      arr[i * 3] = origin.x + direction.x * dist + jitter;
      arr[i * 3 + 1] = origin.y + direction.y * dist + arcLift;
      arr[i * 3 + 2] = origin.z + direction.z * dist - jitter;
    }
    geo.getAttribute("position").needsUpdate = true;
  };

  return {
    points,
    update,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
