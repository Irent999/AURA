import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  analyzeAssemblySite,
  buildFullGenplanInstance,
  buildTurbineCutawayInstance,
  loadAssemblyGltf,
} from "./assemblyAnalyzer";
import {
  createContaminationZoneOverlay,
  createEmergencyExitGate,
  createFireSmokeRig,
  createFireTruckRig,
  createHumanFigureRig,
  createWaterJetRig,
  type ContaminationZoneOverlayRig,
  type ExitGateRig,
  type FireSmokeRig,
  type FireTruckRig,
  type HumanFigureRig,
  type WaterJetRig,
} from "./proceduralEntities";
import { resolveHorizontalCollision, sampleSurfaceY } from "./raycastGround";
import { computeLiveDosimeter, getScenarioDefinitions, getZoneCameraTarget } from "./scenarios";
import { FireTruckSirenAudio } from "./sirenAudio";
import type {
  RaycastTargets,
  SimulationHudSnapshot,
  SiteMetricsAnalysis,
  SiteScenarioDefinition,
  SiteScenarioId,
  SiteZoneId,
  ViewControlMode,
} from "./types";

interface SiteAssemblyCanvasProps {
  scenarioId: SiteScenarioId;
  controlMode: ViewControlMode;
  activeZone: SiteZoneId;
  zoneJumpNonce: number;
  resetNonce: number;
  sirenActive: boolean;
  truckHoseManual: boolean;
  handExtinguisherManual: boolean;
  windDirectionDeg: number;
  windSpeedMs: number;
  onAnalysisReady: (analysis: SiteMetricsAnalysis, scenarios: SiteScenarioDefinition[]) => void;
  onHudUpdate: (snapshot: SimulationHudSnapshot) => void;
  onLoadError: (message: string) => void;
}

interface ActiveFireEntity {
  id: string;
  label: string;
  pos: THREE.Vector3;
  radiusMeters: number;
  intensity: number;
  rig: FireSmokeRig;
}

interface ActiveNpcEntity {
  id: string;
  speedUnits: number;
  waypoints: THREE.Vector3[];
  wpIndex: number;
  evacuated: boolean;
  rig: HumanFigureRig;
}

export function SiteAssemblyCanvas({
  scenarioId,
  controlMode,
  activeZone,
  zoneJumpNonce,
  resetNonce,
  sirenActive,
  truckHoseManual,
  handExtinguisherManual,
  windDirectionDeg,
  windSpeedMs,
  onAnalysisReady,
  onHudUpdate,
  onLoadError,
}: SiteAssemblyCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);

  const controlModeRef = useRef<ViewControlMode>(controlMode);
  controlModeRef.current = controlMode;
  const sirenActiveRef = useRef(sirenActive);
  sirenActiveRef.current = sirenActive;
  const truckHoseManualRef = useRef(truckHoseManual);
  truckHoseManualRef.current = truckHoseManual;
  const handExtManualRef = useRef(handExtinguisherManual);
  handExtManualRef.current = handExtinguisherManual;
  const windDirRef = useRef(windDirectionDeg);
  windDirRef.current = windDirectionDeg;
  const windSpeedRef = useRef(windSpeedMs);
  windSpeedRef.current = windSpeedMs;
  const onHudUpdateRef = useRef(onHudUpdate);
  onHudUpdateRef.current = onHudUpdate;
  const onAnalysisReadyRef = useRef(onAnalysisReady);
  onAnalysisReadyRef.current = onAnalysisReady;
  const onLoadErrorRef = useRef(onLoadError);
  onLoadErrorRef.current = onLoadError;

  const sirenAudioRef = useRef<FireTruckSirenAudio | null>(null);
  const rebuildScenarioRef = useRef<((id: SiteScenarioId) => void) | null>(null);
  const jumpZoneRef = useRef<((zone: SiteZoneId) => void) | null>(null);

  // Sync Web Audio Siren immediately on toggle
  useEffect(() => {
    if (!sirenAudioRef.current) {
      sirenAudioRef.current = new FireTruckSirenAudio();
    }
    if (sirenActive) {
      sirenAudioRef.current.start();
    } else {
      sirenAudioRef.current.stop();
    }
  }, [sirenActive]);

  // Trigger clean scenario regeneration when scenarioId or resetNonce changes
  useEffect(() => {
    rebuildScenarioRef.current?.(scenarioId);
  }, [scenarioId, resetNonce]);

  // Trigger camera/scene zone jump
  useEffect(() => {
    jumpZoneRef.current?.(activeZone);
  }, [activeZone, zoneJumpNonce]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });

    const glCtx = renderer.getContext();
    const debugExt = glCtx.getExtension("WEBGL_debug_renderer_info");
    const rendererStr = debugExt
      ? String(glCtx.getParameter(debugExt.UNMASKED_RENDERER_WEBGL))
      : "";
    const isSoftwareGl = /swiftshader|llvmpipe|softpipe/i.test(rendererStr);

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c1422);
    scene.fog = new THREE.FogExp2(0x0c1422, 0.045);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    // Critical near/far range for unitScale = 0.01 (1m = 0.01 units):
    // near = 0.002 (0.2m) prevents clipping player/truck; far = 250 (25km) avoids Z-fighting
    const camera = new THREE.PerspectiveCamera(52, width / height, 0.002, 250);
    camera.position.set(2.8, 1.15, 2.75);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.03; // 3 m
    controls.maxDistance = 16; // 1.6 km
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.target.set(1.15, 0.12, 0.65);

    // Three-point + hemisphere sunlight rig
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffbeb, 2.1);
    sun.position.set(8, 14, 7);
    sun.castShadow = !isSoftwareGl;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 35;
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 6;
    sun.shadow.camera.bottom = -6;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fill.position.set(-7, 6, -6);
    scene.add(fill);

    const scenarioGroup = new THREE.Group();
    scenarioGroup.name = "AURA_Scenario_Entities";
    scene.add(scenarioGroup);

    // Keyboard & pointer-turn input state
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    let dragTurning = false;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let playerYaw = Math.PI; // Facing North (-Z) toward Reactors/Turbine Halls
    let playerPitch = -0.08;

    const onPointerDown = (e: PointerEvent) => {
      if (controlModeRef.current === "first_person" && e.button === 0) {
        dragTurning = true;
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragTurning || controlModeRef.current !== "first_person") return;
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      playerYaw -= dx * 0.0045;
      playerPitch = Math.max(-0.85, Math.min(0.65, playerPitch - dy * 0.0035));
    };
    const onPointerUp = () => {
      dragTurning = false;
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    // Runtime simulation state
    let siteAnalysis: SiteMetricsAnalysis | null = null;
    let scenarios: SiteScenarioDefinition[] = [];
    let currentScenario: SiteScenarioDefinition | null = null;
    let genplanRoot: THREE.Group | null = null;
    let cutawayRoot: THREE.Group | null = null;
    let raycastTargets: RaycastTargets = { groundTargets: [], wallTargets: [] };
    let activeSceneMode: "genplan" | "cutaway" = "genplan";

    let activeFires: ActiveFireEntity[] = [];
    let activeNpcs: ActiveNpcEntity[] = [];
    let exitGates: ExitGateRig[] = [];
    let contaminationOverlay: ContaminationZoneOverlayRig | null = null;
    let truckRig: FireTruckRig | null = null;
    let playerRig: HumanFigureRig | null = null;
    let truckJet: WaterJetRig | null = null;
    let playerJet: WaterJetRig | null = null;

    const playerPos = new THREE.Vector3(1.15, 0.005, 0.85);
    const truckPos = new THREE.Vector3(1.24, 0.005, 0.42);
    let truckYaw = Math.PI;
    let truckSpeedUnits = 0;
    let accumulatedMicroSv = 0;
    let walkAnimPhase = 0;

    // Reusable scratch vectors (zero GC in loop)
    const _desired = new THREE.Vector3();
    const _jetOrigin = new THREE.Vector3();
    const _jetDir = new THREE.Vector3();
    const _camOffset = new THREE.Vector3();
    const _lookAtPt = new THREE.Vector3();
    const _fireTargetDir = new THREE.Vector3();

    const clearScenarioEntities = () => {
      for (const f of activeFires) {
        scenarioGroup.remove(f.rig.group);
        f.rig.dispose();
      }
      activeFires = [];

      for (const npc of activeNpcs) {
        scenarioGroup.remove(npc.rig.group);
        npc.rig.dispose();
      }
      activeNpcs = [];

      for (const ex of exitGates) {
        scenarioGroup.remove(ex.group);
        ex.dispose();
      }
      exitGates = [];

      if (contaminationOverlay) {
        scenarioGroup.remove(contaminationOverlay.group);
        contaminationOverlay.dispose();
        contaminationOverlay = null;
      }

      if (truckRig) {
        scenarioGroup.remove(truckRig.group);
        truckRig.dispose();
        truckRig = null;
      }
      if (playerRig) {
        scenarioGroup.remove(playerRig.group);
        playerRig.dispose();
        playerRig = null;
      }
      if (truckJet) {
        scenarioGroup.remove(truckJet.points);
        truckJet.dispose();
        truckJet = null;
      }
      if (playerJet) {
        scenarioGroup.remove(playerJet.points);
        playerJet.dispose();
        playerJet = null;
      }
    };

    const applyZoneCamera = (zone: SiteZoneId) => {
      if (!siteAnalysis) return;
      const preset = getZoneCameraTarget(zone, siteAnalysis);
      activeSceneMode = preset.sceneMode;

      if (genplanRoot) genplanRoot.visible = activeSceneMode === "genplan";
      if (scenarioGroup) scenarioGroup.visible = activeSceneMode === "genplan";
      if (cutawayRoot) cutawayRoot.visible = activeSceneMode === "cutaway";

      if (activeSceneMode === "cutaway") {
        scene.fog = new THREE.FogExp2(0x0c1422, 0.015);
      } else {
        scene.fog = new THREE.FogExp2(0x0c1422, 0.045);
      }

      camera.position.set(preset.position.x, preset.position.y, preset.position.z);
      controls.target.set(preset.target.x, preset.target.y, preset.target.z);
      controls.update();
    };

    const spawnScenario = (id: SiteScenarioId) => {
      if (!siteAnalysis || scenarios.length === 0) return;
      const def = scenarios.find((s) => s.id === id) ?? scenarios[0]!;
      currentScenario = def;
      clearScenarioEntities();

      const s = siteAnalysis.unitScale;
      const g = siteAnalysis.groundBaseY;
      accumulatedMicroSv = 0;

      // 1. Emergency Exit Gates
      for (const exSpec of def.exits) {
        const y = sampleSurfaceY(
          exSpec.position.x,
          exSpec.position.z,
          raycastTargets.groundTargets,
          g,
        );
        const gate = createEmergencyExitGate(s);
        gate.group.position.set(exSpec.position.x, y, exSpec.position.z);
        gate.group.rotation.y = exSpec.facingYaw;
        scenarioGroup.add(gate.group);
        exitGates.push(gate);
      }

      // 2. Fire, Smoke & Puff Plumes (behavior per scenario)
      for (const fSpec of def.hotspots) {
        const y = sampleSurfaceY(
          fSpec.position.x,
          fSpec.position.z,
          raycastTargets.groundTargets,
          g,
        );
        const rig = createFireSmokeRig(s, fSpec.radiusMeters, fSpec.behavior);
        rig.group.position.set(fSpec.position.x, y, fSpec.position.z);
        scenarioGroup.add(rig.group);
        activeFires.push({
          id: fSpec.id,
          label: fSpec.label,
          pos: new THREE.Vector3(fSpec.position.x, y, fSpec.position.z),
          radiusMeters: fSpec.radiusMeters,
          intensity: fSpec.intensity,
          rig,
        });
      }

      // 2b. Long-term ground contamination contour overlay
      if (def.contaminationOrigin && def.contaminationRadiusMeters) {
        const cy = sampleSurfaceY(
          def.contaminationOrigin.x,
          def.contaminationOrigin.z,
          raycastTargets.groundTargets,
          g,
        );
        contaminationOverlay = createContaminationZoneOverlay(
          s,
          def.contaminationRadiusMeters,
          windDirRef.current,
        );
        contaminationOverlay.group.position.set(
          def.contaminationOrigin.x,
          cy,
          def.contaminationOrigin.z,
        );
        scenarioGroup.add(contaminationOverlay.group);
      }

      // 3. Evacuating NPCs
      for (const npcSpec of def.npcs) {
        const y = sampleSurfaceY(npcSpec.spawn.x, npcSpec.spawn.z, raycastTargets.groundTargets, g);
        const rig = createHumanFigureRig(s, "worker");
        rig.group.position.set(npcSpec.spawn.x, y, npcSpec.spawn.z);
        scenarioGroup.add(rig.group);

        const waypoints = npcSpec.waypoints.map((wp) => {
          const wy = sampleSurfaceY(wp.x, wp.z, raycastTargets.groundTargets, g);
          return new THREE.Vector3(wp.x, wy, wp.z);
        });

        activeNpcs.push({
          id: npcSpec.id,
          speedUnits: npcSpec.speedMetersPerSec * s,
          waypoints,
          wpIndex: 0,
          evacuated: false,
          rig,
        });
      }

      // 4. Fire Truck (KAMAZ AC-40)
      const truckY = sampleSurfaceY(
        def.fireTruckSpawn.x,
        def.fireTruckSpawn.z,
        raycastTargets.groundTargets,
        g,
      );
      truckPos.set(def.fireTruckSpawn.x, truckY, def.fireTruckSpawn.z);
      truckYaw = def.fireTruckYaw;
      truckSpeedUnits = 0;

      truckRig = createFireTruckRig(s);
      truckRig.group.position.copy(truckPos);
      truckRig.group.rotation.y = truckYaw;
      scenarioGroup.add(truckRig.group);

      // 5. Player Responder (1.75m height, 1.65m eye height)
      const playerY = sampleSurfaceY(
        def.playerSpawn.x,
        def.playerSpawn.z,
        raycastTargets.groundTargets,
        g,
      );
      playerPos.set(def.playerSpawn.x, playerY, def.playerSpawn.z);
      playerYaw = Math.PI;
      playerPitch = -0.06;

      playerRig = createHumanFigureRig(s, "player");
      playerRig.group.position.copy(playerPos);
      playerRig.group.rotation.y = playerYaw;
      scenarioGroup.add(playerRig.group);

      // 6. Water & Extinguisher particle streams
      truckJet = createWaterJetRig(s, false);
      scenarioGroup.add(truckJet.points);
      playerJet = createWaterJetRig(s, true);
      scenarioGroup.add(playerJet.points);

      applyZoneCamera(def.focusZone);
    };

    rebuildScenarioRef.current = spawnScenario;
    jumpZoneRef.current = applyZoneCamera;

    // Load GLB once (shared cache)
    loadAssemblyGltf()
      .then((gltf) => {
        if (disposed) return;

        const analysis = analyzeAssemblySite(gltf);
        siteAnalysis = analysis;
        scenarios = getScenarioDefinitions(analysis);

        const builtGenplan = buildFullGenplanInstance(gltf, analysis);
        genplanRoot = builtGenplan.root;
        raycastTargets = builtGenplan.raycastTargets;
        scene.add(genplanRoot);

        cutawayRoot = buildTurbineCutawayInstance(gltf);
        if (cutawayRoot) {
          cutawayRoot.visible = false;
          scene.add(cutawayRoot);
        }

        // Center directional light shadow frustum directly on NPP plaza
        sun.target.position.set(
          analysis.anchors.siteCenter.x,
          analysis.groundBaseY,
          analysis.anchors.siteCenter.z,
        );
        scene.add(sun.target);
        sun.position.set(
          analysis.anchors.siteCenter.x + 6,
          analysis.groundBaseY + 11,
          analysis.anchors.siteCenter.z + 5,
        );

        onAnalysisReadyRef.current(analysis, scenarios);
        spawnScenario(scenarioId);
      })
      .catch((err) => {
        if (disposed) return;
        onLoadErrorRef.current(
          err instanceof Error ? err.message : "Не удалось загрузить /assembly.glb",
        );
      });

    // Resize observer
    const handleResize = () => {
      if (!container || disposed) return;
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 240);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObs = new ResizeObserver(handleResize);
    resizeObs.observe(container);

    // Simulation loop
    let rafId = 0;
    let softwareTimer: number | null = null;
    let lastTime = performance.now();
    let elapsed = 0;
    let hudEmitAccum = 0;

    const animate = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;
      hudEmitAccum += dt;

      const mode = controlModeRef.current;
      controls.enabled = mode === "orbit";

      if (siteAnalysis && activeSceneMode === "genplan") {
        const s = siteAnalysis.unitScale;
        const g = siteAnalysis.groundBaseY;
        const siteClamp = {
          minX: siteAnalysis.siteBounds.min.x - 1.2,
          maxX: siteAnalysis.siteBounds.max.x + 0.6,
          minZ: siteAnalysis.siteBounds.min.z - 0.6,
          maxZ: siteAnalysis.siteBounds.max.z + 1.2,
        };

        // --- A. Player First-Person Control ---
        if (playerRig) {
          playerRig.group.visible = mode !== "first_person";
        }

        if (mode === "first_person") {
          const turnSpeed = 1.9;
          if (keys.has("KeyQ") || keys.has("ArrowLeft")) playerYaw += turnSpeed * dt;
          if (keys.has("KeyE") || keys.has("ArrowRight")) playerYaw -= turnSpeed * dt;

          let forward = 0;
          let strafe = 0;
          if (keys.has("KeyW") || keys.has("ArrowUp")) forward += 1;
          if (keys.has("KeyS") || keys.has("ArrowDown")) forward -= 1;
          if (keys.has("KeyA")) strafe -= 1;
          if (keys.has("KeyD")) strafe += 1;

          const isSprinting = keys.has("ShiftLeft") || keys.has("ShiftRight");
          const walkSpeedUnits = (isSprinting ? 9.0 : 5.0) * s;

          if (forward !== 0 || strafe !== 0) {
            const norm = Math.hypot(forward, strafe);
            const fx = -Math.sin(playerYaw);
            const fz = -Math.cos(playerYaw);
            const rx = Math.cos(playerYaw);
            const rz = -Math.sin(playerYaw);

            const vx = ((fx * forward + rx * strafe) / norm) * walkSpeedUnits * dt;
            const vz = ((fz * forward + rz * strafe) / norm) * walkSpeedUnits * dt;

            _desired.set(playerPos.x + vx, playerPos.y, playerPos.z + vz);
            const resolved = resolveHorizontalCollision(
              playerPos,
              _desired,
              0.55 * s,
              s,
              raycastTargets.wallTargets,
              siteClamp,
            );
            resolved.y = sampleSurfaceY(resolved.x, resolved.z, raycastTargets.groundTargets, g);
            playerPos.copy(resolved);
          }

          if (playerRig) {
            playerRig.group.position.copy(playerPos);
            playerRig.group.rotation.y = playerYaw + Math.PI;
          }

          // Camera strictly at real 1.65 m eye height
          const eyeY = playerPos.y + 1.65 * s;
          camera.position.set(playerPos.x, eyeY, playerPos.z);
          _lookAtPt.set(
            playerPos.x - Math.sin(playerYaw) * Math.cos(playerPitch) * 10 * s,
            eyeY + Math.sin(playerPitch) * 10 * s,
            playerPos.z - Math.cos(playerYaw) * Math.cos(playerPitch) * 10 * s,
          );
          camera.lookAt(_lookAtPt);
        }

        // --- B. Fire Truck Driving & Roof Water Monitor ---
        const truckHoseActive =
          (mode === "fire_truck" && keys.has("Space")) || truckHoseManualRef.current;

        if (mode === "fire_truck") {
          const throttle =
            (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) -
            (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
          const steer =
            (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) -
            (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0);

          const maxSpeed = 14.0 * s; // 14 m/s (~50 km/h)
          if (throttle !== 0) {
            truckSpeedUnits += throttle * 12.0 * s * dt;
          } else {
            truckSpeedUnits *= Math.max(0, 1 - 4.5 * dt);
          }
          truckSpeedUnits = Math.max(-maxSpeed * 0.55, Math.min(maxSpeed, truckSpeedUnits));

          if (Math.abs(truckSpeedUnits) > 0.2 * s && steer !== 0) {
            const steerSign = truckSpeedUnits >= 0 ? 1 : -1;
            truckYaw += steer * steerSign * 1.15 * dt;
          }

          if (Math.abs(truckSpeedUnits) > 0.05 * s) {
            const vx = Math.sin(truckYaw) * truckSpeedUnits * dt;
            const vz = Math.cos(truckYaw) * truckSpeedUnits * dt;
            _desired.set(truckPos.x + vx, truckPos.y, truckPos.z + vz);
            const resolved = resolveHorizontalCollision(
              truckPos,
              _desired,
              1.6 * s,
              s,
              raycastTargets.wallTargets,
              siteClamp,
            );
            resolved.y = sampleSurfaceY(resolved.x, resolved.z, raycastTargets.groundTargets, g);
            truckPos.copy(resolved);
          }

          // Smooth chase camera behind fire truck (scaled strictly to unitScale)
          _camOffset.set(
            truckPos.x - Math.sin(truckYaw) * 16 * s,
            truckPos.y + 7.2 * s,
            truckPos.z - Math.cos(truckYaw) * 16 * s,
          );
          camera.position.lerp(_camOffset, Math.min(1, dt * 7.5));
          _lookAtPt.set(
            truckPos.x + Math.sin(truckYaw) * 6 * s,
            truckPos.y + 2.2 * s,
            truckPos.z + Math.cos(truckYaw) * 6 * s,
          );
          camera.lookAt(_lookAtPt);
        } else {
          truckSpeedUnits *= Math.max(0, 1 - 6.0 * dt);
        }

        if (truckRig) {
          truckRig.group.position.copy(truckPos);
          truckRig.group.rotation.y = truckYaw;

          // Spin wheels proportionally to linear speed
          const wheelSpin = (truckSpeedUnits / Math.max(0.001, 0.52 * s)) * dt;
          for (const w of truckRig.wheels) {
            w.rotation.x += wheelSpin;
          }

          // Siren lightbars flashing (alternating blue/red)
          if (sirenActiveRef.current) {
            const phase = Math.floor(elapsed * 7) % 2 === 0;
            truckRig.beaconBlueMat.emissiveIntensity = phase ? 3.5 : 0.25;
            truckRig.beaconRedMat.emissiveIntensity = phase ? 0.25 : 3.5;
            truckRig.beaconBlueLight.intensity = phase ? 4.5 : 0;
            truckRig.beaconRedLight.intensity = phase ? 0 : 4.5;
          } else {
            truckRig.beaconBlueMat.emissiveIntensity = 0.3;
            truckRig.beaconRedMat.emissiveIntensity = 0.3;
            truckRig.beaconBlueLight.intensity = 0;
            truckRig.beaconRedLight.intensity = 0;
          }

          // Aim roof water monitor at nearest active fire within 45m, or forward
          let targetFire: ActiveFireEntity | null = null;
          let minFireDistM = Infinity;
          for (const f of activeFires) {
            if (f.intensity <= 0.02) continue;
            const dM = truckPos.distanceTo(f.pos) / s;
            if (dM < minFireDistM) {
              minFireDistM = dM;
              targetFire = f;
            }
          }

          if (targetFire && minFireDistM <= 45) {
            const worldAngle = Math.atan2(
              targetFire.pos.x - truckPos.x,
              targetFire.pos.z - truckPos.z,
            );
            truckRig.monitorPivot.rotation.y = worldAngle - truckYaw;
          } else {
            truckRig.monitorPivot.rotation.y = 0;
          }

          truckRig.group.updateMatrixWorld(true);
          truckRig.nozzleTip.getWorldPosition(_jetOrigin);

          if (targetFire && minFireDistM <= 38) {
            _jetDir
              .set(
                targetFire.pos.x - _jetOrigin.x,
                targetFire.pos.y + 1.2 * s - _jetOrigin.y,
                targetFire.pos.z - _jetOrigin.z,
              )
              .normalize();
          } else {
            const aimYaw = truckYaw + truckRig.monitorPivot.rotation.y;
            _jetDir.set(Math.sin(aimYaw), -0.04, Math.cos(aimYaw)).normalize();
          }

          if (truckHoseActive && targetFire && minFireDistM <= 36) {
            targetFire.intensity = Math.max(0, targetFire.intensity - 0.32 * dt);
          }
          truckJet?.update(truckHoseActive, _jetOrigin, _jetDir, 35, elapsed);
        }

        // --- C. Player Handheld Extinguisher (F key or HUD toggle) ---
        const handExtActive =
          (mode === "first_person" && keys.has("KeyF")) || handExtManualRef.current;

        if (playerJet) {
          let pTarget: ActiveFireEntity | null = null;
          let pDistM = Infinity;
          for (const f of activeFires) {
            if (f.intensity <= 0.02) continue;
            const dM = playerPos.distanceTo(f.pos) / s;
            if (dM < pDistM) {
              pDistM = dM;
              pTarget = f;
            }
          }

          if (handExtActive) {
            _jetOrigin.set(playerPos.x, playerPos.y + 1.25 * s, playerPos.z);
            if (pTarget && pDistM <= 16) {
              _fireTargetDir
                .set(
                  pTarget.pos.x - _jetOrigin.x,
                  pTarget.pos.y + 0.8 * s - _jetOrigin.y,
                  pTarget.pos.z - _jetOrigin.z,
                )
                .normalize();
              _jetDir.copy(_fireTargetDir);
              pTarget.intensity = Math.max(0, pTarget.intensity - 0.42 * dt);
            } else {
              _jetDir.set(-Math.sin(playerYaw), -0.05, -Math.cos(playerYaw)).normalize();
            }
          }
          playerJet.update(handExtActive, _jetOrigin, _jetDir, 14, elapsed);
        }

        // --- D. Update Fire & Smoke Plumes ---
        for (const f of activeFires) {
          f.rig.update(dt, f.intensity, windDirRef.current, windSpeedRef.current, elapsed);
        }

        // --- E. Update Evacuating NPCs ---
        walkAnimPhase += dt * 7.5;
        for (let i = 0; i < activeNpcs.length; i++) {
          const npc = activeNpcs[i]!;
          if (npc.evacuated || npc.waypoints.length === 0) continue;

          const wp = npc.waypoints[npc.wpIndex]!;
          const dx = wp.x - npc.rig.group.position.x;
          const dz = wp.z - npc.rig.group.position.z;
          const dist = Math.hypot(dx, dz);
          const step = npc.speedUnits * dt;

          if (dist <= step + 0.8 * s) {
            if (npc.wpIndex < npc.waypoints.length - 1) {
              npc.wpIndex++;
            } else {
              npc.evacuated = true;
              npc.rig.group.visible = false;
              continue;
            }
          } else {
            const nx = npc.rig.group.position.x + (dx / dist) * step;
            const nz = npc.rig.group.position.z + (dz / dist) * step;
            const ny = sampleSurfaceY(nx, nz, raycastTargets.groundTargets, g);
            npc.rig.group.position.set(nx, ny, nz);
            npc.rig.group.rotation.y = Math.atan2(dx, dz);

            const swing = Math.sin(walkAnimPhase + i * 1.3) * 0.55;
            npc.rig.leftLegPivot.rotation.x = swing;
            npc.rig.rightLegPivot.rotation.x = -swing;
            npc.rig.leftArmPivot.rotation.x = -swing * 0.7;
            npc.rig.rightArmPivot.rotation.x = swing * 0.7;
          }
        }

        // --- F. Visual Dosimeter HUD (throttled ~10 Hz, ZERO audio) ---
        if (hudEmitAccum >= 0.1 && currentScenario) {
          hudEmitAccum = 0;
          const probe = mode === "fire_truck" ? truckPos : playerPos;
          const intensityMap: Record<string, number> = {};
          let activeCount = 0;
          let nearestFireDistM: number | null = null;

          for (const f of activeFires) {
            intensityMap[f.id] = f.intensity;
            if (f.intensity > 0.02) {
              activeCount++;
              const dM = probe.distanceTo(f.pos) / s;
              if (nearestFireDistM === null || dM < nearestFireDistM) {
                nearestFireDistM = dM;
              }
            }
          }

          const dosimeter = computeLiveDosimeter(
            { x: probe.x, y: probe.y, z: probe.z },
            windDirRef.current,
            windSpeedRef.current,
            currentScenario.radSources,
            intensityMap,
            s,
            elapsed,
          );
          accumulatedMicroSv += (dosimeter.doseRateMicroSvH / 3600) * 0.1;
          dosimeter.accumulatedMicroSv = accumulatedMicroSv;

          const evacuatedCount = activeNpcs.filter((n) => n.evacuated).length;

          onHudUpdateRef.current({
            dosimeter,
            activeFires: activeCount,
            totalFires: activeFires.length,
            extinguishedFires: activeFires.length - activeCount,
            evacuatedNpcs: evacuatedCount,
            totalNpcs: activeNpcs.length,
            sirenActive: sirenActiveRef.current,
            truckHoseActive,
            handExtinguisherActive: handExtActive,
            truckSpeedKmh: Math.round((Math.abs(truckSpeedUnits) / s) * 3.6),
            activeSceneMode,
            distanceToNearestFireMeters:
              nearestFireDistM !== null ? Math.round(nearestFireDistM) : null,
          });
        }
      }

      if (controls.enabled) {
        controls.update();
      }
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        softwareTimer = window.setTimeout(() => {
          rafId = requestAnimationFrame(animate);
        }, 40);
      } else {
        rafId = requestAnimationFrame(animate);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (softwareTimer !== null) window.clearTimeout(softwareTimer);
      resizeObs.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);

      sirenAudioRef.current?.dispose();
      sirenAudioRef.current = null;
      clearScenarioEntities();

      controls.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // Intentionally initialize WebGL scene once per modal mount; scenario/zone/mode updates happen via refs/imperative hooks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={mountRef} className="w-full h-full relative outline-none" />;
}
