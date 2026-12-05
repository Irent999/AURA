import * as THREE from "three";
import type { HeldToolId, PlumeVisualBehavior } from "./types";

/**
 * In VR the camera rig is scaled by unitScale, so point-sprite sizes (sizeAttenuation) look 1/unitScale times smaller.
 * The canvas sets this multiplier (1/unitScale inside the headset, 1 otherwise) for effects that animate their own size.
 */
let vrPointSizeScale = 1;
export function setVrPointSizeScale(k: number): void {
  vrPointSizeScale = k;
}

let sharedFlameTex: THREE.CanvasTexture | null = null;
let sharedSmokeTex: THREE.CanvasTexture | null = null;
let sharedWaterTex: THREE.CanvasTexture | null = null;

function getFlameParticleTexture(): THREE.CanvasTexture {
  if (sharedFlameTex) return sharedFlameTex;
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c * 1.05, 2, c, c, c);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.28, "rgba(255, 240, 175, 0.96)");
  grad.addColorStop(0.6, "rgba(255, 130, 30, 0.58)");
  grad.addColorStop(1, "rgba(220, 38, 38, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  sharedFlameTex = tex;
  return tex;
}

function getSmokeParticleTexture(): THREE.CanvasTexture {
  if (sharedSmokeTex) return sharedSmokeTex;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  // Multi-lobe turbulent cloud puff silhouette for dense volumetric smoke
  const lobes = [
    { x: c, y: c, r: 44, a: 0.92 },
    { x: c - 15, y: c - 10, r: 30, a: 0.78 },
    { x: c + 16, y: c - 12, r: 28, a: 0.78 },
    { x: c - 14, y: c + 14, r: 29, a: 0.72 },
    { x: c + 14, y: c + 13, r: 30, a: 0.72 },
  ];

  for (const lobe of lobes) {
    const grad = ctx.createRadialGradient(lobe.x, lobe.y, 3, lobe.x, lobe.y, lobe.r);
    grad.addColorStop(0, `rgba(255,255,255,${lobe.a})`);
    grad.addColorStop(0.55, `rgba(255,255,255,${lobe.a * 0.65})`);
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(lobe.x, lobe.y, lobe.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  sharedSmokeTex = tex;
  return tex;
}

function getWaterParticleTexture(): THREE.CanvasTexture {
  if (sharedWaterTex) return sharedWaterTex;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.5, "rgba(255,255,255,0.75)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  sharedWaterTex = tex;
  return tex;
}

export interface FireTruckRig {
  group: THREE.Group;
  wheels: THREE.Mesh[];
  monitorPivot: THREE.Group;
  nozzleTip: THREE.Object3D;
  rearHoseSocket: THREE.Object3D;
  rearCouplingMat: THREE.MeshStandardMaterial;
  beaconBlueMat: THREE.MeshStandardMaterial;
  beaconRedMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/**
 * Realistic AC-40 fire truck rig: uses the extracted 3D assembly vehicle (CAD 201 · 0373..0391)
 * normalized to +Z forward, bottom-center pivot (0, 0, 0), and 8.0 m * unitScale length,
 * augmented with interactive roof monitor turret, rear pump hose coupling, headlights, and strobe beacons.
 * Falls back to detailed procedural AC-40 geometry if no template is supplied.
 */
export function createFireTruckRig(
  unitScale: number,
  modelTemplate?: THREE.Group | null,
): FireTruckRig {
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

  const darkChassis = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.4 }),
  );
  const shutterMetal = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.75 }),
  );
  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.3, metalness: 0.8 }),
  );
  const rearCouplingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.65,
    }),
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

  let rearZ = -4.06 * s;
  let frontZ = 3.92 * s;
  let roofY = 3.12 * s;
  const wheels: THREE.Mesh[] = [];

  if (modelTemplate) {
    const glbModel = modelTemplate.clone(true);
    glbModel.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = true;
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map((m) => trackMat(m.clone()));
        } else if (obj.material) {
          obj.material = trackMat(obj.material.clone());
        }
      }
    });
    group.add(glbModel);
    glbModel.updateMatrixWorld(true);

    const glbBox = new THREE.Box3().setFromObject(glbModel);
    if (!glbBox.isEmpty()) {
      rearZ = glbBox.min.z;
      frontZ = glbBox.max.z;
      roofY = glbBox.max.y;
    }

    // Subtle headlight & rear discharge socket aligned to real GLB body bounds
    const hlGeo = trackGeom(new THREE.BoxGeometry(0.28 * s, 0.16 * s, 0.06 * s));
    for (const side of [-0.88, 0.88]) {
      const hl = new THREE.Mesh(hlGeo, headlightMat);
      hl.position.set(side * s, 0.98 * s, frontZ - 0.04 * s);
      group.add(hl);
    }
  } else {
    const redPaint = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.25 }),
    );
    const whiteStripe = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.1 }),
    );
    const hoseCoilMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.65, metalness: 0.08 }),
    );
    const glassMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.8 }),
    );
    const tireMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88, metalness: 0.05 }),
    );

    // Lower frame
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

    // Radiator grille + bumper
    const grille = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(1.45 * s, 0.62 * s, 0.08 * s)),
      darkChassis,
    );
    grille.position.set(0, 1.18 * s, 3.74 * s);
    group.add(grille);

    const stripe = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(2.46 * s, 0.28 * s, 7.65 * s)),
      whiteStripe,
    );
    stripe.position.set(0, 1.48 * s, -0.02 * s);
    group.add(stripe);

    const windshield = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(2.18 * s, 0.85 * s, 0.1 * s)),
      glassMat,
    );
    windshield.position.set(0, 2.25 * s, 3.71 * s);
    group.add(windshield);

    const tankBody = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(2.44 * s, 2.1 * s, 5.15 * s)),
      redPaint,
    );
    tankBody.position.set(0, 1.92 * s, -1.35 * s);
    tankBody.castShadow = true;
    group.add(tankBody);

    const shutters = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(2.48 * s, 1.15 * s, 3.9 * s)),
      shutterMetal,
    );
    shutters.position.set(0, 1.85 * s, -1.3 * s);
    group.add(shutters);

    const pumpPanel = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(1.95 * s, 1.35 * s, 0.12 * s)),
      shutterMetal,
    );
    pumpPanel.position.set(0, 1.42 * s, -3.95 * s);
    group.add(pumpPanel);

    const hoseDrum = new THREE.Mesh(
      trackGeom(new THREE.CylinderGeometry(0.36 * s, 0.36 * s, 0.42 * s, 14)),
      hoseCoilMat,
    );
    hoseDrum.rotation.z = Math.PI / 2;
    hoseDrum.position.set(-0.42 * s, 1.32 * s, -4.08 * s);
    group.add(hoseDrum);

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

    const ladder = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.95 * s, 0.18 * s, 4.4 * s)),
      shutterMetal,
    );
    ladder.position.set(-0.45 * s, 3.06 * s, -1.4 * s);
    group.add(ladder);

    const barBase = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(1.75 * s, 0.12 * s, 0.36 * s)),
      darkChassis,
    );
    barBase.position.set(0, 2.97 * s, 2.85 * s);
    group.add(barBase);

    const wheelGeo = trackGeom(new THREE.CylinderGeometry(0.52 * s, 0.52 * s, 0.34 * s, 14));
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelZPositions = [2.45 * s, -1.2 * s, -2.55 * s];
    for (const wz of wheelZPositions) {
      for (const side of [-1.08 * s, 1.08 * s]) {
        const wheel = new THREE.Mesh(wheelGeo, tireMat);
        wheel.position.set(side, 0.52 * s, wz);
        wheel.castShadow = true;
        group.add(wheel);
        wheels.push(wheel);
      }
    }
  }

  // Rear discharge valve + glowing brass coupling + hose tether socket
  const dischargeValve = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.11 * s, 0.12 * s, 0.22 * s, 12)),
    brassMat,
  );
  dischargeValve.rotation.x = Math.PI / 2;
  dischargeValve.position.set(0.35 * s, 1.08 * s, rearZ - 0.03 * s);
  group.add(dischargeValve);

  const couplingCollar = new THREE.Mesh(
    trackGeom(new THREE.TorusGeometry(0.13 * s, 0.04 * s, 8, 16)),
    rearCouplingMat,
  );
  couplingCollar.position.set(0.35 * s, 1.08 * s, rearZ - 0.14 * s);
  group.add(couplingCollar);

  const rearHoseSocket = new THREE.Object3D();
  rearHoseSocket.position.set(0.35 * s, 1.08 * s, rearZ - 0.16 * s);
  group.add(rearHoseSocket);

  // Twin pulsing blue/red cab beacons mounted on the cab lightbar
  const beaconZ = frontZ - 0.92 * s;
  const beaconY = roofY + 0.04 * s;
  const beaconGeo = trackGeom(new THREE.CylinderGeometry(0.15 * s, 0.17 * s, 0.2 * s, 10));
  const blueCap = new THREE.Mesh(beaconGeo, beaconBlueMat);
  blueCap.position.set(-0.6 * s, beaconY, beaconZ);
  group.add(blueCap);

  const redCap = new THREE.Mesh(beaconGeo, beaconRedMat);
  redCap.position.set(0.6 * s, beaconY, beaconZ);
  group.add(redCap);

  // Roof water monitor turret
  const monitorPivot = new THREE.Group();
  monitorPivot.position.set(0.45 * s, roofY - 0.06 * s, 0.45 * s);
  const turretBase = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.16 * s, 0.2 * s, 0.32 * s, 10)),
    shutterMetal,
  );
  monitorPivot.add(turretBase);

  const barrel = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.075 * s, 0.1 * s, 0.88 * s, 10)),
    shutterMetal,
  );
  barrel.rotation.x = Math.PI / 2 - 0.15;
  barrel.position.set(0, 0.22 * s, 0.38 * s);
  monitorPivot.add(barrel);

  const nozzleTip = new THREE.Object3D();
  nozzleTip.position.set(0, 0.3 * s, 0.82 * s);
  monitorPivot.add(nozzleTip);
  group.add(monitorPivot);

  return {
    group,
    wheels,
    monitorPivot,
    nozzleTip,
    rearHoseSocket,
    rearCouplingMat,
    beaconBlueMat,
    beaconRedMat,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Shared composite tool builder used for both desktop first-person hands and VR controllers.
 */
function buildDosimeterMesh(
  scale: number,
  disposables: { dispose: () => void }[],
): { group: THREE.Group; updateDisplay: (doseMicroSvH: number, danger: string) => void } {
  const s = scale;
  const group = new THREE.Group();
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const yellowCase = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.42, metalness: 0.12 }),
  );
  const rubberGrip = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.82, metalness: 0.1 }),
  );
  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.85 }),
  );

  // Canvas LCD screen showing live H*(10)
  const lcdCanvas = document.createElement("canvas");
  lcdCanvas.width = 160;
  lcdCanvas.height = 96;
  const lcdCtx = lcdCanvas.getContext("2d")!;
  const lcdTex = new THREE.CanvasTexture(lcdCanvas);
  lcdTex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(lcdTex);

  const lcdMat = trackMat(new THREE.MeshBasicMaterial({ map: lcdTex }));

  let lastRenderedText = "";
  const updateDisplay = (doseMicroSvH: number, zone: string) => {
    const txt =
      doseMicroSvH >= 1000
        ? `${(doseMicroSvH / 1000).toFixed(2)} mSv/h`
        : `${doseMicroSvH.toFixed(2)} uSv/h`;
    const key = `${txt}|${zone}`;
    if (key === lastRenderedText) return;
    lastRenderedText = key;

    lcdCtx.fillStyle = "#0b1520";
    lcdCtx.fillRect(0, 0, 160, 96);
    lcdCtx.strokeStyle =
      zone === "danger"
        ? "#ef4444"
        : zone === "high"
          ? "#f97316"
          : zone === "elevated"
            ? "#eab308"
            : "#22c55e";
    lcdCtx.lineWidth = 4;
    lcdCtx.strokeRect(4, 4, 152, 88);

    lcdCtx.fillStyle = "#94a3b8";
    lcdCtx.font = "bold 14px monospace";
    lcdCtx.fillText("H*(10)", 14, 24);

    lcdCtx.fillStyle = lcdCtx.strokeStyle;
    lcdCtx.font = "bold 24px monospace";
    lcdCtx.fillText(txt, 14, 58);

    lcdCtx.fillStyle = "#cbd5e1";
    lcdCtx.font = "12px monospace";
    lcdCtx.fillText(
      zone === "danger"
        ? "DANGER"
        : zone === "high"
          ? "HIGH"
          : zone === "elevated"
            ? "ELEV"
            : "NORM",
      14,
      80,
    );
    lcdTex.needsUpdate = true;
  };
  updateDisplay(0.14, "normal");

  // Main body
  const body = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.085 * s, 0.042 * s, 0.165 * s)),
    yellowCase,
  );
  group.add(body);

  // Rubber side bumpers / handle
  const handle = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.068 * s, 0.085 * s, 0.055 * s)),
    rubberGrip,
  );
  handle.position.set(0, -0.05 * s, 0.04 * s);
  group.add(handle);

  // Front gamma probe cylinder
  const probe = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.014 * s, 0.018 * s, 0.095 * s, 10)),
    chromeMat,
  );
  probe.rotation.x = Math.PI / 2;
  probe.position.set(0, 0, -0.125 * s);
  group.add(probe);

  // Top angled LCD screen
  const screen = new THREE.Mesh(trackGeom(new THREE.PlaneGeometry(0.065 * s, 0.045 * s)), lcdMat);
  screen.rotation.x = -Math.PI / 2 + 0.15;
  screen.position.set(0, 0.023 * s, -0.015 * s);
  group.add(screen);

  return { group, updateDisplay };
}

function buildExtinguisherMesh(
  scale: number,
  disposables: { dispose: () => void }[],
): { group: THREE.Group; nozzleTip: THREE.Object3D } {
  const s = scale;
  const group = new THREE.Group();
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const redCan = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.3, metalness: 0.25 }),
  );
  const darkMetal = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.5 }),
  );
  const brass = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.8 }),
  );
  const labelMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 }));

  // Pressurized cylinder
  const tank = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.072 * s, 0.072 * s, 0.36 * s, 14)),
    redCan,
  );
  tank.position.set(0, -0.08 * s, 0);
  group.add(tank);

  // White instruction collar band
  const collar = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.074 * s, 0.074 * s, 0.08 * s, 14)),
    labelMat,
  );
  collar.position.set(0, -0.04 * s, 0);
  group.add(collar);

  // Dome cap & valve assembly
  const cap = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(0.072 * s, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    redCan,
  );
  cap.position.set(0, 0.1 * s, 0);
  group.add(cap);

  const valve = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.02 * s, 0.025 * s, 0.06 * s, 10)),
    brass,
  );
  valve.position.set(0, 0.18 * s, 0);
  group.add(valve);

  // Trigger lever
  const lever = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.024 * s, 0.016 * s, 0.11 * s)),
    darkMetal,
  );
  lever.position.set(0, 0.21 * s, 0.03 * s);
  lever.rotation.x = 0.2;
  group.add(lever);

  // Conical discharge horn pointing forward (-Z)
  const horn = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.034 * s, 0.015 * s, 0.22 * s, 12)),
    darkMetal,
  );
  horn.rotation.x = Math.PI / 2;
  horn.position.set(-0.02 * s, 0.15 * s, -0.15 * s);
  group.add(horn);

  const nozzleTip = new THREE.Object3D();
  nozzleTip.position.set(-0.02 * s, 0.15 * s, -0.27 * s);
  group.add(nozzleTip);

  return { group, nozzleTip };
}

function buildHoseBranchpipeMesh(
  scale: number,
  disposables: { dispose: () => void }[],
): { group: THREE.Group; nozzleTip: THREE.Object3D; hoseTail: THREE.Object3D } {
  const s = scale;
  const group = new THREE.Group();
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const redBody = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.4, metalness: 0.3 }),
  );
  const brassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.28, metalness: 0.85 }),
  );
  const gripMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 }));

  // Main barrel (-Z forward)
  const barrel = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.026 * s, 0.036 * s, 0.34 * s, 12)),
    redBody,
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0, -0.05 * s);
  group.add(barrel);

  // Brass tip & coupling ring
  const tip = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.032 * s, 0.022 * s, 0.1 * s, 12)),
    brassMat,
  );
  tip.rotation.x = Math.PI / 2;
  tip.position.set(0, 0, -0.25 * s);
  group.add(tip);

  const coupling = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.044 * s, 0.044 * s, 0.06 * s, 12)),
    brassMat,
  );
  coupling.rotation.x = Math.PI / 2;
  coupling.position.set(0, 0, 0.13 * s);
  group.add(coupling);

  // Pistol grip + shutoff handle
  const pistolGrip = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.034 * s, 0.11 * s, 0.045 * s)),
    gripMat,
  );
  pistolGrip.position.set(0, -0.065 * s, 0.02 * s);
  pistolGrip.rotation.x = 0.18;
  group.add(pistolGrip);

  const shutoff = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.05 * s, 0.04 * s, 0.02 * s)),
    gripMat,
  );
  shutoff.position.set(0, 0.045 * s, -0.04 * s);
  group.add(shutoff);

  const nozzleTip = new THREE.Object3D();
  nozzleTip.position.set(0, 0, -0.31 * s);
  group.add(nozzleTip);

  const hoseTail = new THREE.Object3D();
  hoseTail.position.set(0, 0, 0.17 * s);
  group.add(hoseTail);

  return { group, nozzleTip, hoseTail };
}

export interface FirstPersonHandRig {
  group: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  extinguisherTip: THREE.Object3D;
  hoseTip: THREE.Object3D;
  hoseTail: THREE.Object3D;
  update: (
    tool: HeldToolId,
    doseMicroSvH: number,
    zone: string,
    walkBobPhase: number,
    isMoving: boolean,
    isSpraying: boolean,
  ) => void;
  dispose: () => void;
}

/**
 * First-person camera-attached viewmodel hands:
 * Left hand holds live yellow Dosimeter (never empty-handed);
 * Right hand holds switchable Extinguisher, Hose Branchpipe, or Survey Probe.
 */
export function createFirstPersonHandRig(unitScale: number): FirstPersonHandRig {
  const s = unitScale;
  const group = new THREE.Group();
  group.name = "FirstPerson_Viewmodel";

  const disposables: { dispose: () => void }[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const sleeveMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.65 }));
  const gloveMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78 }));

  // Left Hand + Dosimeter
  const leftHand = new THREE.Group();
  const leftSleeve = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.075 * s, 0.075 * s, 0.24 * s)),
    sleeveMat,
  );
  leftSleeve.position.set(-0.02 * s, -0.05 * s, 0.14 * s);
  leftHand.add(leftSleeve);

  const dosimeter = buildDosimeterMesh(s, disposables);
  leftHand.add(dosimeter.group);
  group.add(leftHand);

  // Right Hand + Switchable Tools
  const rightHand = new THREE.Group();
  const rightSleeve = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.08 * s, 0.08 * s, 0.24 * s)),
    sleeveMat,
  );
  rightSleeve.position.set(0.03 * s, -0.09 * s, 0.15 * s);
  rightHand.add(rightSleeve);

  const rightGlove = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.065 * s, 0.06 * s, 0.08 * s)),
    gloveMat,
  );
  rightGlove.position.set(0.02 * s, -0.04 * s, 0.02 * s);
  rightHand.add(rightGlove);

  const extinguisher = buildExtinguisherMesh(s, disposables);
  rightHand.add(extinguisher.group);

  const hoseBranch = buildHoseBranchpipeMesh(s, disposables);
  rightHand.add(hoseBranch.group);

  // Telescopic survey probe (shown in right hand when [1] Dosimeter is focused)
  const probeGroup = new THREE.Group();
  const probeRod = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.01 * s, 0.012 * s, 0.34 * s, 8)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.25 })),
  );
  probeRod.rotation.x = Math.PI / 2 - 0.15;
  probeRod.position.set(0, -0.01 * s, -0.14 * s);
  probeGroup.add(probeRod);
  const probeSensor = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.022 * s, 0.022 * s, 0.08 * s, 10)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })),
  );
  probeSensor.rotation.x = Math.PI / 2 - 0.15;
  probeSensor.position.set(0, 0.015 * s, -0.32 * s);
  probeGroup.add(probeSensor);
  rightHand.add(probeGroup);

  group.add(rightHand);

  const update = (
    tool: HeldToolId,
    doseMicroSvH: number,
    zone: string,
    walkBobPhase: number,
    isMoving: boolean,
    isSpraying: boolean,
  ) => {
    dosimeter.updateDisplay(doseMicroSvH, zone);

    const bobX = isMoving
      ? Math.sin(walkBobPhase) * 0.012 * s
      : Math.sin(walkBobPhase * 0.2) * 0.002 * s;
    const bobY = isMoving ? Math.abs(Math.cos(walkBobPhase)) * 0.014 * s : 0;

    // Position left hand (dosimeter rises forward/center-left when [1] Dosimeter is selected)
    if (tool === "dosimeter") {
      leftHand.position.set(-0.16 * s + bobX, -0.15 * s + bobY, -0.34 * s);
      leftHand.rotation.set(0.14, 0.26, -0.06);
    } else {
      leftHand.position.set(-0.24 * s + bobX, -0.2 * s + bobY, -0.38 * s);
      leftHand.rotation.set(0.08, 0.18, -0.04);
    }

    // Position right hand & switch visible right-hand tool
    extinguisher.group.visible = tool === "extinguisher";
    hoseBranch.group.visible = tool === "hose";
    probeGroup.visible = tool === "dosimeter";

    const recoil = isSpraying ? 0.016 * s : 0;
    if (tool === "extinguisher") {
      rightHand.position.set(0.24 * s - bobX, -0.2 * s + bobY, -0.4 * s + recoil);
      rightHand.rotation.set(isSpraying ? 0.05 : 0, -0.14, 0.04);
    } else if (tool === "hose") {
      rightHand.position.set(0.21 * s - bobX, -0.18 * s + bobY, -0.38 * s + recoil);
      rightHand.rotation.set(isSpraying ? 0.04 : 0, -0.12, 0.02);
    } else {
      rightHand.position.set(0.24 * s - bobX, -0.23 * s + bobY, -0.38 * s);
      rightHand.rotation.set(0.05, -0.18, 0);
    }
  };

  return {
    group,
    leftHand,
    rightHand,
    extinguisherTip: extinguisher.nozzleTip,
    hoseTip: hoseBranch.nozzleTip,
    hoseTail: hoseBranch.hoseTail,
    update,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export interface VrHandToolRig {
  leftGroup: THREE.Group;
  rightGroup: THREE.Group;
  extinguisherTip: THREE.Object3D;
  hoseTip: THREE.Object3D;
  hoseTail: THREE.Object3D;
  update: (tool: HeldToolId, doseMicroSvH: number, zone: string) => void;
  dispose: () => void;
}

/**
 * Procedural VR controller grips + attached Dosimeter (left hand) and Extinguisher/Hose (right hand).
 */
export function createVrHandToolRig(unitScale: number): VrHandToolRig {
  const s = unitScale;
  const disposables: { dispose: () => void }[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const rayMat = trackMat(
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 }),
  );
  const rayGeo = trackGeom(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -10 * s),
    ]),
  );

  const leftGroup = new THREE.Group();
  const dosimeter = buildDosimeterMesh(s, disposables);
  dosimeter.group.position.set(0, 0.02 * s, -0.04 * s);
  leftGroup.add(dosimeter.group);
  leftGroup.add(new THREE.Line(rayGeo, rayMat));

  const rightGroup = new THREE.Group();
  const extinguisher = buildExtinguisherMesh(s, disposables);
  extinguisher.group.position.set(0, -0.04 * s, -0.05 * s);
  rightGroup.add(extinguisher.group);

  const hoseBranch = buildHoseBranchpipeMesh(s, disposables);
  hoseBranch.group.position.set(0, 0, -0.06 * s);
  rightGroup.add(hoseBranch.group);

  const probe = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.012 * s, 0.012 * s, 0.28 * s, 8)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })),
  );
  probe.rotation.x = Math.PI / 2;
  probe.position.set(0, 0, -0.15 * s);
  rightGroup.add(probe);
  rightGroup.add(new THREE.Line(rayGeo, rayMat));

  const update = (tool: HeldToolId, doseMicroSvH: number, zone: string) => {
    dosimeter.updateDisplay(doseMicroSvH, zone);
    extinguisher.group.visible = tool === "extinguisher";
    hoseBranch.group.visible = tool === "hose";
    probe.visible = tool === "dosimeter";
  };

  return {
    leftGroup,
    rightGroup,
    extinguisherTip: extinguisher.nozzleTip,
    hoseTip: hoseBranch.nozzleTip,
    hoseTail: hoseBranch.hoseTail,
    update,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export interface DynamicFireHoseRig {
  mesh: THREE.Mesh;
  update: (
    active: boolean,
    startWorld: THREE.Vector3,
    endWorld: THREE.Vector3,
    groundY: number,
  ) => void;
  dispose: () => void;
}

/**
 * Zero-GC dynamic cylindrical fire hose mesh spanning from the AC-40 rear pump socket
 * along a catenary curve on the pavement straight into the responder's right hand branchpipe.
 */
export function createDynamicFireHoseRig(unitScale: number): DynamicFireHoseRig {
  const s = unitScale;
  const SEGMENTS = 14;
  const RADIAL = 6;
  const HOSE_RADIUS = 0.048 * s;

  const vertCount = (SEGMENTS + 1) * RADIAL;
  const positions = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  for (let i = 0; i < SEGMENTS; i++) {
    for (let j = 0; j < RADIAL; j++) {
      const nextJ = (j + 1) % RADIAL;
      const a = i * RADIAL + j;
      const b = (i + 1) * RADIAL + j;
      const c = (i + 1) * RADIAL + nextJ;
      const d = i * RADIAL + nextJ;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xe11d48,
    roughness: 0.55,
    metalness: 0.15,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.castShadow = false;

  // Scratch vectors (zero GC)
  const centerPts: THREE.Vector3[] = Array.from(
    { length: SEGMENTS + 1 },
    () => new THREE.Vector3(),
  );
  const _tangent = new THREE.Vector3();
  const _side = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _worldUp = new THREE.Vector3(0, 1, 0);
  const _lastStart = new THREE.Vector3(NaN, NaN, NaN);
  const _lastEnd = new THREE.Vector3(NaN, NaN, NaN);

  const update = (
    active: boolean,
    startWorld: THREE.Vector3,
    endWorld: THREE.Vector3,
    groundY: number,
  ) => {
    mesh.visible = active;
    if (!active) return;

    if (
      _lastStart.distanceToSquared(startWorld) < 1e-8 &&
      _lastEnd.distanceToSquared(endWorld) < 1e-8
    ) {
      return;
    }
    _lastStart.copy(startWorld);
    _lastEnd.copy(endWorld);

    const totalDist = startWorld.distanceTo(endWorld);
    const sagAmount = Math.min(1.4 * s, totalDist * 0.25);

    for (let i = 0; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS;
      const pt = centerPts[i]!;
      pt.lerpVectors(startWorld, endWorld, t);
      const sag = Math.sin(t * Math.PI) * sagAmount;
      pt.y = Math.max(groundY + HOSE_RADIUS * 1.15, pt.y - sag);
    }

    const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;

    for (let i = 0; i <= SEGMENTS; i++) {
      const pt = centerPts[i]!;
      const prev = centerPts[Math.max(0, i - 1)]!;
      const next = centerPts[Math.min(SEGMENTS, i + 1)]!;
      _tangent.subVectors(next, prev).normalize();
      if (_tangent.lengthSq() < 1e-6) _tangent.set(0, 0, 1);

      _side.crossVectors(_tangent, _worldUp);
      if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
      _side.normalize();
      _up.crossVectors(_side, _tangent).normalize();

      for (let j = 0; j < RADIAL; j++) {
        const angle = (j / RADIAL) * Math.PI * 2;
        const cosA = Math.cos(angle) * HOSE_RADIUS;
        const sinA = Math.sin(angle) * HOSE_RADIUS;
        const idx = (i * RADIAL + j) * 3;
        arr[idx] = pt.x + _side.x * cosA + _up.x * sinA;
        arr[idx + 1] = pt.y + _side.y * cosA + _up.y * sinA;
        arr[idx + 2] = pt.z + _side.z * cosA + _up.z * sinA;
      }
    }

    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
  };

  return {
    mesh,
    update,
    dispose: () => {
      geo.dispose();
      mat.dispose();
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
  hoseTail: THREE.Object3D | null;
  dispose: () => void;
}

interface SharedHumanAssets {
  legGeo: THREE.BoxGeometry;
  torsoGeo: THREE.BoxGeometry;
  vestGeo: THREE.BoxGeometry;
  headGeo: THREE.SphereGeometry;
  helmetGeo: THREE.SphereGeometry;
  armGeo: THREE.BoxGeometry;
  dosGeo: THREE.BoxGeometry;
  extCanGeo: THREE.CylinderGeometry;
  materials: Record<
    "player" | "worker",
    {
      suitMat: THREE.MeshStandardMaterial;
      pantsMat: THREE.MeshStandardMaterial;
      helmetMat: THREE.MeshStandardMaterial;
    }
  >;
  vestMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
  dosMat: THREE.MeshStandardMaterial;
  canMat: THREE.MeshStandardMaterial;
}

let sharedHumanAssets: SharedHumanAssets | null = null;

function getSharedHumanAssets(): SharedHumanAssets {
  if (sharedHumanAssets) return sharedHumanAssets;
  sharedHumanAssets = {
    legGeo: new THREE.BoxGeometry(0.16, 0.82, 0.18),
    torsoGeo: new THREE.BoxGeometry(0.42, 0.58, 0.24),
    vestGeo: new THREE.BoxGeometry(0.44, 0.26, 0.26),
    headGeo: new THREE.SphereGeometry(0.13, 8, 6),
    helmetGeo: new THREE.SphereGeometry(0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
    armGeo: new THREE.BoxGeometry(0.13, 0.56, 0.14),
    dosGeo: new THREE.BoxGeometry(0.1, 0.06, 0.18),
    extCanGeo: new THREE.CylinderGeometry(0.08, 0.08, 0.42, 8),
    materials: {
      player: {
        suitMat: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.65 }),
        pantsMat: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78 }),
        helmetMat: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 }),
      },
      worker: {
        suitMat: new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.65 }),
        pantsMat: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78 }),
        helmetMat: new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.3 }),
      },
    },
    vestMat: new THREE.MeshStandardMaterial({
      color: 0xeab308,
      emissive: 0xca8a04,
      emissiveIntensity: 0.25,
      roughness: 0.45,
    }),
    skinMat: new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.75 }),
    dosMat: new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 }),
    canMat: new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 }),
  };
  return sharedHumanAssets;
}

/**
 * Articulated human figure (1.75 m tall scaled strictly via group.scale = unitScale, bottom-center pivoted).
 * Reuses shared module geometries and materials across all NPCs to minimize GPU draw/memory overhead.
 */
export function createHumanFigureRig(
  unitScale: number,
  variant: "player" | "worker",
): HumanFigureRig {
  const assets = getSharedHumanAssets();
  const mats = assets.materials[variant];
  const group = new THREE.Group();
  group.name = variant === "player" ? "MCHS_Player" : "NPP_Worker_NPC";
  group.scale.setScalar(unitScale);

  // Legs
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.11, 0.85, 0);
  const leftLeg = new THREE.Mesh(assets.legGeo, mats.pantsMat);
  leftLeg.position.y = -0.41;
  leftLegPivot.add(leftLeg);
  group.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.11, 0.85, 0);
  const rightLeg = new THREE.Mesh(assets.legGeo, mats.pantsMat);
  rightLeg.position.y = -0.41;
  rightLegPivot.add(rightLeg);
  group.add(rightLegPivot);

  // Torso
  const torso = new THREE.Mesh(assets.torsoGeo, mats.suitMat);
  torso.position.set(0, 1.15, 0);
  group.add(torso);

  const vest = new THREE.Mesh(assets.vestGeo, assets.vestMat);
  vest.position.set(0, 1.18, 0);
  group.add(vest);

  // Head + Helmet
  const head = new THREE.Mesh(assets.headGeo, assets.skinMat);
  head.position.set(0, 1.57, 0);
  group.add(head);

  const helmet = new THREE.Mesh(assets.helmetGeo, mats.helmetMat);
  helmet.position.set(0, 1.61, 0);
  group.add(helmet);

  // Arms
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.29, 1.38, 0);
  const leftArm = new THREE.Mesh(assets.armGeo, mats.suitMat);
  leftArm.position.y = -0.25;
  leftArmPivot.add(leftArm);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.29, 1.38, 0);
  const rightArm = new THREE.Mesh(assets.armGeo, mats.suitMat);
  rightArm.position.y = -0.25;
  rightArmPivot.add(rightArm);
  group.add(rightArmPivot);

  let extinguisherTip: THREE.Object3D | null = null;
  let hoseTail: THREE.Object3D | null = null;
  if (variant === "player") {
    const dos = new THREE.Mesh(assets.dosGeo, assets.dosMat);
    dos.position.set(0, -0.45, 0.14);
    leftArmPivot.add(dos);

    const extCan = new THREE.Mesh(assets.extCanGeo, assets.canMat);
    extCan.rotation.x = Math.PI / 2 - 0.35;
    extCan.position.set(0.04, -0.35, 0.22);
    rightArmPivot.add(extCan);

    extinguisherTip = new THREE.Object3D();
    extinguisherTip.position.set(0.04, -0.28, 0.45);
    rightArmPivot.add(extinguisherTip);

    hoseTail = new THREE.Object3D();
    hoseTail.position.set(0.04, -0.42, 0.02);
    rightArmPivot.add(hoseTail);
  }

  return {
    group,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    extinguisherTip,
    hoseTail,
    // Shared assets are cached across scenario resets
    dispose: () => {},
  };
}

export interface ExitGateRig {
  group: THREE.Group;
  dispose: () => void;
}

let sharedExitGateAssets: {
  frameMat: THREE.MeshStandardMaterial;
  signMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  pillarGeo: THREE.BoxGeometry;
  headerGeo: THREE.BoxGeometry;
  ringGeo: THREE.RingGeometry;
} | null = null;

function getSharedExitGateAssets() {
  if (sharedExitGateAssets) return sharedExitGateAssets;
  sharedExitGateAssets = {
    frameMat: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.4 }),
    signMat: new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    }),
    ringMat: new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    }),
    pillarGeo: new THREE.BoxGeometry(0.32, 3.8, 0.32),
    headerGeo: new THREE.BoxGeometry(4.85, 0.72, 0.36),
    ringGeo: new THREE.RingGeometry(2.4, 2.85, 18),
  };
  return sharedExitGateAssets;
}

/**
 * Illuminated evacuation exit arch (4.5 m wide x 3.8 m high scaled by unitScale), sharing geometry/materials.
 */
export function createEmergencyExitGate(unitScale: number): ExitGateRig {
  const assets = getSharedExitGateAssets();
  const group = new THREE.Group();
  group.name = "Emergency_Exit_Gate";
  group.scale.setScalar(unitScale);

  const leftPillar = new THREE.Mesh(assets.pillarGeo, assets.frameMat);
  leftPillar.position.set(-2.25, 1.9, 0);
  group.add(leftPillar);

  const rightPillar = new THREE.Mesh(assets.pillarGeo, assets.frameMat);
  rightPillar.position.set(2.25, 1.9, 0);
  group.add(rightPillar);

  const header = new THREE.Mesh(assets.headerGeo, assets.signMat);
  header.position.set(0, 3.65, 0);
  group.add(header);

  const beaconRing = new THREE.Mesh(assets.ringGeo, assets.ringMat);
  beaconRing.rotation.x = -Math.PI / 2;
  beaconRing.position.y = 0.08;
  group.add(beaconRing);

  return {
    group,
    dispose: () => {},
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
 * High-contrast volumetric flame + dense black smoke plume scaled strictly to unitScale (Screenshot 2 style).
 * Distinct visual physics for all 4 scenarios:
 * - continuous: steady bright fire core + tall dense black wind-drifted smoke plume
 * - puff: explosive initial burst flash + expanding shockwave ring + rising detaching puff cloud
 * - acute: intense towering flames + thick billowing charcoal-black smoke plumes
 * - chronic: persistent smoldering glow + wide lingering low haze
 */
export function createFireSmokeRig(
  unitScale: number,
  radiusMeters: number,
  behavior: PlumeVisualBehavior = "continuous",
): FireSmokeRig {
  const s = unitScale;
  const r = Math.max(2.5, radiusMeters) * s;
  const group = new THREE.Group();
  group.name = "AURA_FIRE_RIG";
  const flameTex = getFlameParticleTexture();
  const smokeTex = getSmokeParticleTexture();

  const FLAME_COUNT =
    behavior === "acute" ? 24 : behavior === "continuous" ? 18 : behavior === "puff" ? 18 : 10;
  const SMOKE_COUNT =
    behavior === "acute" ? 32 : behavior === "puff" ? 28 : behavior === "continuous" ? 26 : 22;

  // --- 1. Luminous Base Ember Pool ---
  const baseGlowGeo = new THREE.CircleGeometry(r * 0.78, 16);
  const baseGlowMat = new THREE.MeshBasicMaterial({
    map: flameTex,
    color: behavior === "acute" ? 0xff7700 : 0xff9a1f,
    transparent: true,
    opacity: behavior === "chronic" ? 0.35 : 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const baseGlow = new THREE.Mesh(baseGlowGeo, baseGlowMat);
  baseGlow.rotation.x = -Math.PI / 2;
  baseGlow.position.y = 0.18 * s;
  group.add(baseGlow);

  // --- 2. Optional Puff Blast Flash Sphere & Shockwave Ring (for "puff" scenario) ---
  let flashMesh: THREE.Mesh | null = null;
  let flashMat: THREE.MeshBasicMaterial | null = null;
  let shockRing: THREE.Mesh | null = null;
  let shockMat: THREE.MeshBasicMaterial | null = null;
  const puffDisposables: { dispose: () => void }[] = [];

  if (behavior === "puff") {
    const flashGeo = new THREE.SphereGeometry(r * 0.9, 10, 8);
    flashMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    flashMesh = new THREE.Mesh(flashGeo, flashMat);
    flashMesh.position.y = 2.8 * s;
    group.add(flashMesh);

    const ringGeo = new THREE.RingGeometry(r * 0.65, r * 1.15, 18);
    shockMat = new THREE.MeshBasicMaterial({
      color: 0xfb923c,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    shockRing = new THREE.Mesh(ringGeo, shockMat);
    shockRing.rotation.x = -Math.PI / 2;
    shockRing.position.y = 0.35 * s;
    group.add(shockRing);

    puffDisposables.push(flashGeo, flashMat, ringGeo, shockMat);
  }

  // --- 3. Dense Black/Charcoal Smoke Plume (Rendered behind additive flame, or lower renderOrder) ---
  const smokePos = new Float32Array(SMOKE_COUNT * 3);
  const smokeCol = new Float32Array(SMOKE_COUNT * 3);
  const smokeLife = new Float32Array(SMOKE_COUNT);
  for (let i = 0; i < SMOKE_COUNT; i++) {
    smokeLife[i] = i / SMOKE_COUNT;
  }

  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute("position", new THREE.BufferAttribute(smokePos, 3));
  smokeGeo.setAttribute("color", new THREE.BufferAttribute(smokeCol, 3));

  const smokeSize =
    behavior === "acute"
      ? 18.5 * s
      : behavior === "puff"
        ? 19.5 * s
        : behavior === "continuous"
          ? 16.5 * s
          : 15.0 * s;

  const smokeMat = new THREE.PointsMaterial({
    map: smokeTex,
    vertexColors: true,
    size: smokeSize,
    sizeAttenuation: true,
    transparent: true,
    opacity: behavior === "chronic" ? 0.68 : 0.86,
    depthWrite: false,
  });
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  smokePoints.renderOrder = 2;
  group.add(smokePoints);

  // --- 4. Bright Volumetric Flame Core (White-Yellow -> Orange -> Deep Red) ---
  const flamePos = new Float32Array(FLAME_COUNT * 3);
  const flameCol = new Float32Array(FLAME_COUNT * 3);
  const flameSeeds = new Float32Array(FLAME_COUNT * 3);
  for (let i = 0; i < FLAME_COUNT; i++) {
    const angle = (i / FLAME_COUNT) * Math.PI * 2 + (i % 5) * 0.37;
    const dist = Math.pow(((i * 37) % 100) / 100, 0.7) * r * 0.82;
    flameSeeds[i * 3] = angle;
    flameSeeds[i * 3 + 1] = (behavior === "acute" ? 0.85 : 0.55) + ((i * 23) % 60) / 100;
    flameSeeds[i * 3 + 2] = dist;
  }

  const flameGeo = new THREE.BufferGeometry();
  flameGeo.setAttribute("position", new THREE.BufferAttribute(flamePos, 3));
  flameGeo.setAttribute("color", new THREE.BufferAttribute(flameCol, 3));

  const flameMat = new THREE.PointsMaterial({
    map: flameTex,
    vertexColors: true,
    size: (behavior === "acute" ? 11.5 : behavior === "chronic" ? 5.2 : 9.2) * s,
    sizeAttenuation: true,
    transparent: true,
    opacity: behavior === "chronic" ? 0.58 : 0.96,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  flameMat.userData.vrManaged = true;
  const flamePoints = new THREE.Points(flameGeo, flameMat);
  flamePoints.frustumCulled = false;
  flamePoints.renderOrder = 3;
  group.add(flamePoints);

  const update = (
    dt: number,
    intensity: number,
    windDirDeg: number,
    windSpeedMs: number,
    elapsed: number,
  ) => {
    const clamped = Math.max(0, Math.min(1, intensity));
    flamePoints.visible = clamped > 0.02;
    baseGlow.visible = clamped > 0.03;

    baseGlowMat.opacity = clamped * (behavior === "chronic" ? 0.32 : 0.78);

    const flameHeightMeters =
      behavior === "acute"
        ? 18.0
        : behavior === "puff"
          ? 14.0
          : behavior === "continuous"
            ? 12.5
            : 4.8;

    flameMat.opacity = clamped * (behavior === "chronic" ? 0.55 : 0.96);
    flameMat.size =
      ((behavior === "acute" ? 6.5 : behavior === "chronic" ? 3.0 : 5.2) + clamped * 5.8) *
      s *
      vrPointSizeScale;

    // Update flame particle positions & yellow-white -> orange -> crimson gradient
    const fArr = (flameGeo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    const fCol = (flameGeo.getAttribute("color") as THREE.BufferAttribute).array as Float32Array;
    if (flamePoints.visible) {
      for (let i = 0; i < FLAME_COUNT; i++) {
        const seedA = flameSeeds[i * 3]!;
        const speed = flameSeeds[i * 3 + 1]!;
        const radDist = flameSeeds[i * 3 + 2]! * (0.38 + 0.62 * clamped);
        const hPhase = (elapsed * speed * 1.55 + i * 0.13) % 1;

        const swirl = seedA + elapsed * 1.4 + hPhase * 1.8;
        const taper = 1 - hPhase * 0.62;
        fArr[i * 3] = Math.cos(swirl) * radDist * taper;
        fArr[i * 3 + 1] = (0.5 + hPhase * (flameHeightMeters * clamped + 1.2)) * s;
        fArr[i * 3 + 2] = Math.sin(swirl) * radDist * taper;

        // Color ramp: hot white-yellow core at bottom -> vivid orange -> dark red tip
        if (hPhase < 0.32) {
          fCol[i * 3] = 1.0;
          fCol[i * 3 + 1] = 0.96 - hPhase * 0.4;
          fCol[i * 3 + 2] = 0.72 - hPhase * 1.5;
        } else if (hPhase < 0.7) {
          const t = (hPhase - 0.32) / 0.38;
          fCol[i * 3] = 1.0;
          fCol[i * 3 + 1] = 0.82 - t * 0.46;
          fCol[i * 3 + 2] = 0.24 - t * 0.2;
        } else {
          const t = (hPhase - 0.7) / 0.3;
          fCol[i * 3] = 0.95 - t * 0.35;
          fCol[i * 3 + 1] = 0.36 - t * 0.26;
          fCol[i * 3 + 2] = 0.04;
        }
      }
      flameGeo.getAttribute("position").needsUpdate = true;
      flameGeo.getAttribute("color").needsUpdate = true;
    }

    // Smoke plume physics (dense black smoke rising & drifting with wind)
    const windRad = (windDirDeg * Math.PI) / 180;
    const effectiveWind = Math.max(1.8, Math.min(windSpeedMs, 15));
    const windDriftX = Math.sin(windRad) * effectiveWind * s;
    const windDriftZ = -Math.cos(windRad) * effectiveWind * s;

    const sArr = (smokeGeo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    const sCol = (smokeGeo.getAttribute("color") as THREE.BufferAttribute).array as Float32Array;

    if (behavior === "puff") {
      // Initial explosive pulse + 6.5s repeating puff cloud detaching downwind
      const cycle = (elapsed % 6.5) / 6.5;
      const burstFlash = Math.max(0, 1 - cycle / 0.22);

      if (flashMesh && flashMat) {
        flashMesh.visible = clamped > 0.05 && burstFlash > 0.02;
        const flashScale = 1 + (1 - burstFlash) * 2.8;
        flashMesh.scale.setScalar(flashScale);
        flashMat.opacity = burstFlash * 0.95 * clamped;
      }
      if (shockRing && shockMat) {
        const ringPhase = Math.min(1, cycle / 0.4);
        shockRing.visible = clamped > 0.05 && ringPhase < 0.98;
        shockRing.scale.setScalar(1 + ringPhase * 6.5);
        shockMat.opacity = (1 - ringPhase) * 0.72 * clamped;
      }

      const puffDistFactor = Math.pow(cycle, 0.85) * 9.5;
      const puffRadius = (4.5 + cycle * 15.0) * s;
      const puffCenterX = windDriftX * puffDistFactor;
      const puffCenterY = (6.0 + Math.pow(cycle, 0.72) * 38.0) * s;
      const puffCenterZ = windDriftZ * puffDistFactor;

      smokeMat.opacity =
        clamped > 0.05 ? Math.sin(Math.min(1, cycle * 1.15) * Math.PI) * 0.88 : 0.16;

      for (let i = 0; i < SMOKE_COUNT; i++) {
        const phi = i * 2.39996 + elapsed * 0.35;
        const cosTheta = 1 - ((i + 0.5) / SMOKE_COUNT) * 2;
        const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
        const shell = 0.4 + 0.6 * (((i * 17) % 100) / 100);

        sArr[i * 3] = puffCenterX + Math.cos(phi) * sinTheta * puffRadius * shell;
        sArr[i * 3 + 1] = Math.max(2.0 * s, puffCenterY + cosTheta * puffRadius * 0.72 * shell);
        sArr[i * 3 + 2] = puffCenterZ + Math.sin(phi) * sinTheta * puffRadius * shell;

        // Fiery-orange inner core early in puff -> dense charcoal soot as it expands
        const soot = Math.min(1, cycle * 2.4);
        const shade = (1 - soot) * 0.55 + 0.08;
        sCol[i * 3] = clamped > 0.05 ? shade + (1 - soot) * 0.35 : 0.78;
        sCol[i * 3 + 1] = clamped > 0.05 ? shade * 0.65 + (1 - soot) * 0.1 : 0.82;
        sCol[i * 3 + 2] = clamped > 0.05 ? shade * 0.45 : 0.88;
      }
    } else {
      const rate = behavior === "acute" ? 0.32 : behavior === "chronic" ? 0.15 : 0.24;
      const driftSpan = behavior === "continuous" ? 8.8 : behavior === "chronic" ? 4.8 : 6.2;
      const riseMeters = behavior === "acute" ? 56.0 : behavior === "continuous" ? 44.0 : 18.0;

      smokeMat.opacity =
        clamped > 0.05
          ? behavior === "chronic"
            ? 0.52 + clamped * 0.25
            : 0.45 + clamped * 0.45
          : 0.14;

      for (let i = 0; i < SMOKE_COUNT; i++) {
        let life = smokeLife[i]! + dt * rate;
        if (life >= 1) {
          life -= 1;
        }
        smokeLife[i] = life;

        const spread = (0.55 + Math.pow(life, 0.8) * (behavior === "chronic" ? 4.2 : 2.8)) * r;
        const swirlAngle = i * 1.9 + elapsed * 0.85 + life * 2.5;
        const windPull = Math.pow(life, 1.15) * driftSpan;

        sArr[i * 3] = windDriftX * windPull + Math.cos(swirlAngle) * spread;
        sArr[i * 3 + 1] = (2.5 + Math.pow(life, 0.85) * (riseMeters * (0.45 + 0.55 * clamped))) * s;
        sArr[i * 3 + 2] = windDriftZ * windPull + Math.sin(swirlAngle) * spread;

        if (clamped <= 0.05) {
          // Extinguishing steam
          sCol[i * 3] = 0.82;
          sCol[i * 3 + 1] = 0.86;
          sCol[i * 3 + 2] = 0.92;
        } else if (behavior === "chronic") {
          // Lingering brownish-gray smoke haze
          const v = 0.22 + life * 0.2;
          sCol[i * 3] = v + 0.05;
          sCol[i * 3 + 1] = v + 0.02;
          sCol[i * 3 + 2] = v;
        } else {
          // Screenshot 2 contrast: hot orange soot glow at base -> thick jet-black smoke -> dark gray tail
          if (life < 0.14) {
            const k = life / 0.14;
            sCol[i * 3] = 0.45 * (1 - k) + 0.07 * k;
            sCol[i * 3 + 1] = 0.18 * (1 - k) + 0.06 * k;
            sCol[i * 3 + 2] = 0.05;
          } else {
            const v = 0.06 + (life - 0.14) * 0.14;
            sCol[i * 3] = v;
            sCol[i * 3 + 1] = v;
            sCol[i * 3 + 2] = v + 0.015;
          }
        }
      }
    }

    smokeGeo.getAttribute("position").needsUpdate = true;
    smokeGeo.getAttribute("color").needsUpdate = true;
  };

  return {
    group,
    update,
    dispose: () => {
      baseGlowGeo.dispose();
      baseGlowMat.dispose();
      flameGeo.dispose();
      flameMat.dispose();
      smokeGeo.dispose();
      smokeMat.dispose();
      for (const d of puffDisposables) d.dispose();
    },
  };
}

export interface ContaminationZoneOverlayRig {
  group: THREE.Group;
  dispose: () => void;
}

/**
 * Translucent ground deposition contour rings strictly scaled by unitScale
 * for the Long-Term Chronic scenario.
 */
export function createContaminationZoneOverlay(
  unitScale: number,
  radiusMeters: number,
  windDirDeg: number,
): ContaminationZoneOverlayRig {
  const s = unitScale;
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  const ringSpecs = [
    { factor: 0.35, color: 0xef4444, opacity: 0.24 },
    { factor: 0.68, color: 0xf97316, opacity: 0.18 },
    { factor: 1.0, color: 0xeab308, opacity: 0.14 },
  ];

  const windRad = (windDirDeg * Math.PI) / 180;
  const shiftX = Math.sin(windRad) * radiusMeters * 0.28 * s;
  const shiftZ = -Math.cos(windRad) * radiusMeters * 0.28 * s;

  for (const spec of ringSpecs) {
    const rOuter = radiusMeters * spec.factor * s;
    const rInner = Math.max(0.2 * s, rOuter - 2.2 * s);
    const ringGeo = new THREE.RingGeometry(rInner, rOuter, 24);
    const fillGeo = new THREE.CircleGeometry(rOuter, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: spec.color,
      transparent: true,
      opacity: spec.opacity * 2.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillMat = new THREE.MeshBasicMaterial({
      color: spec.color,
      transparent: true,
      opacity: spec.opacity * 0.5,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    disposables.push(ringGeo, fillGeo, ringMat, fillMat);

    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(shiftX * spec.factor, 0.12 * s, shiftZ * spec.factor);
    ring.scale.set(1.0, 1.35, 1.0);
    ring.rotation.z = -windRad;
    group.add(ring);

    const fill = new THREE.Mesh(fillGeo, fillMat);
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(shiftX * spec.factor, 0.08 * s, shiftZ * spec.factor);
    fill.scale.set(1.0, 1.35, 1.0);
    fill.rotation.z = -windRad;
    group.add(fill);
  }

  return {
    group,
    dispose: () => {
      for (const d of disposables) d.dispose();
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
 * Parabolic water/foam stream for Fire Truck roof monitor, Fire Hose branchpipe, and Extinguisher.
 */
export function createWaterJetRig(
  unitScale: number,
  variant: "monitor" | "foam" | "hose" = "monitor",
): WaterJetRig {
  const s = unitScale;
  const COUNT = variant === "foam" ? 70 : variant === "hose" ? 100 : 130;
  const positions = new Float32Array(COUNT * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    map: getWaterParticleTexture(),
    color: variant === "foam" ? 0xe0f2fe : variant === "hose" ? 0x7dd3fc : 0x38bdf8,
    size: (variant === "foam" ? 1.1 : variant === "hose" ? 1.45 : 1.85) * s,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.88,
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
    const elevScale = Math.max(0.15, 1 - Math.abs(direction.y) * 0.85);
    const dropUnits =
      (variant === "foam" ? 0.7 : variant === "hose" ? 1.45 : 1.85) *
      Math.min(2.2, Math.max(0.8, rangeMeters / 45)) *
      elevScale *
      s;
    const arcHeight = (variant === "foam" ? 0.55 : 1.25) * elevScale * s;

    for (let i = 0; i < COUNT; i++) {
      const t = (i / COUNT + ((elapsed * 4.2) % 1)) % 1;
      const dist = t * rangeUnits;
      const arcLift = Math.sin(t * Math.PI) * arcHeight - t * t * dropUnits;
      const spread = (0.04 + t * 0.24) * s;
      const jitterX = Math.sin(i * 12.7 + elapsed * 25) * spread;
      const jitterZ = Math.cos(i * 9.3 + elapsed * 21) * spread;

      arr[i * 3] = origin.x + direction.x * dist + jitterX;
      arr[i * 3 + 1] = origin.y + direction.y * dist + arcLift;
      arr[i * 3 + 2] = origin.z + direction.z * dist + jitterZ;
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

export interface ReactorExplosionRig {
  group: THREE.Group;
  update: (intensity: number, elapsed: number) => void;
  dispose: () => void;
}

/**
 * Multi-part internal Reactor Core Explosion effect positioned inside the Reactor Building (CAD 017/124).
 * Designed to be clearly visible from both sides simultaneously during Two-Part Split Section or Whole-Site Section.
 */
export function createReactorExplosionRig(
  unitScale: number,
  radiusMeters: number,
): ReactorExplosionRig {
  const s = unitScale;
  const r = Math.max(4, radiusMeters) * s;
  const group = new THREE.Group();
  group.name = "Reactor_Core_Explosion";

  const disposables: { dispose: () => void }[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const coreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfff7ed,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const coreMesh = new THREE.Mesh(trackGeom(new THREE.SphereGeometry(r * 0.48, 12, 10)), coreMat);
  coreMesh.renderOrder = 4;
  group.add(coreMesh);

  const plasmaMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff6b00,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const plasmaMesh = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(r * 0.92, 12, 10)),
    plasmaMat,
  );
  plasmaMesh.renderOrder = 4;
  group.add(plasmaMesh);

  const ringMatH = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const shockRingH = new THREE.Mesh(
    trackGeom(new THREE.RingGeometry(r * 0.65, r * 1.15, 20)),
    ringMatH,
  );
  shockRingH.rotation.x = -Math.PI / 2;
  shockRingH.renderOrder = 4;
  group.add(shockRingH);

  const ringMatV = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const shockRingV = new THREE.Mesh(
    trackGeom(new THREE.RingGeometry(r * 0.6, r * 1.05, 20)),
    ringMatV,
  );
  shockRingV.renderOrder = 4;
  group.add(shockRingV);

  // Flying ruptured core sparks / debris particles
  const SPARK_COUNT = 18;
  const sparkPos = new Float32Array(SPARK_COUNT * 3);
  const sparkGeo = trackGeom(new THREE.BufferGeometry());
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = trackMat(
    new THREE.PointsMaterial({
      map: getFlameParticleTexture(),
      color: 0xfacc15,
      size: 4.4 * s,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  sparks.renderOrder = 5;
  group.add(sparks);

  const update = (intensity: number, elapsed: number) => {
    const k = Math.max(0, Math.min(1, intensity));
    group.visible = k > 0.02;
    if (!group.visible) return;

    const cycle = (elapsed * 0.55) % 1;

    coreMesh.scale.setScalar((0.75 + 0.45 * Math.sin(elapsed * 10)) * (0.4 + 0.6 * k));
    coreMat.opacity = 0.75 * k;

    plasmaMesh.scale.setScalar((0.8 + cycle * 1.35) * (0.45 + 0.55 * k));
    plasmaMat.opacity = (1 - cycle * 0.65) * 0.72 * k;

    shockRingH.scale.setScalar(0.6 + cycle * 3.1);
    ringMatH.opacity = (1 - cycle) * 0.85 * k;

    shockRingV.scale.setScalar(0.6 + ((cycle + 0.5) % 1) * 2.6);
    shockRingV.rotation.y = elapsed * 0.9;
    ringMatV.opacity = (1 - ((cycle + 0.5) % 1)) * 0.65 * k;

    const arr = (sparkGeo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const t = (cycle + i / SPARK_COUNT) % 1;
      const theta = i * 2.39996;
      const phi = (((i * 31) % 100) / 100) * Math.PI * 0.65;
      const dist = t * r * 3.2 * (0.5 + 0.5 * k);
      arr[i * 3] = Math.sin(phi) * Math.cos(theta) * dist;
      arr[i * 3 + 1] = Math.cos(phi) * dist * 1.35 - t * t * r * 0.6;
      arr[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * dist;
    }
    sparkGeo.getAttribute("position").needsUpdate = true;
  };

  return {
    group,
    update,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
