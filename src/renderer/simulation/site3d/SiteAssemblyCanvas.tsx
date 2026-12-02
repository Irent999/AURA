import { memo, useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  analyzeAssemblySite,
  buildFullGenplanInstance,
  buildTurbineCutawayInstance,
  extractFireTruckTemplate,
  loadAssemblyGltf,
} from "./assemblyAnalyzer";
import {
  createContaminationZoneOverlay,
  createDynamicFireHoseRig,
  createEmergencyExitGate,
  createFireSmokeRig,
  createFireTruckRig,
  createFirstPersonHandRig,
  createHumanFigureRig,
  createReactorExplosionRig,
  createVrHandToolRig,
  createWaterJetRig,
  type ContaminationZoneOverlayRig,
  type DynamicFireHoseRig,
  type ExitGateRig,
  type FireSmokeRig,
  type FireTruckRig,
  type FirstPersonHandRig,
  type HumanFigureRig,
  type ReactorExplosionRig,
  type VrHandToolRig,
  type WaterJetRig,
} from "./proceduralEntities";
import { resolveHorizontalCollision, sampleBuildingAnchorY, sampleSurfaceY } from "./raycastGround";
import {
  computeLiveDosimeter,
  getReactorSplitCameraTargets,
  getScenarioDefinitions,
  getZoneCameraTarget,
} from "./scenarios";
import { FireTruckSirenAudio } from "./sirenAudio";
import type {
  HeldToolId,
  RaycastTargets,
  SectionCutOrientation,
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
  heldTool: HeldToolId;
  activeZone: SiteZoneId;
  zoneJumpNonce: number;
  resetNonce: number;
  vrToggleNonce: number;
  sirenActive: boolean;
  mchsActive?: boolean;
  waterSprayManual: boolean;
  foamSprayManual: boolean;
  sectionMode: SectionCutOrientation;
  sectionLevel: number;
  splitReactorView: boolean;
  windDirectionDeg: number;
  windSpeedMs: number;
  onControlModeChange: (mode: ViewControlMode) => void;
  onHeldToolChange: (tool: HeldToolId) => void;
  onToggleSiren: () => void;
  onActivateMchs?: () => void;
  onVrStatusNotice: (message: string | null) => void;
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
  isReactorExplosion: boolean;
  rig: FireSmokeRig;
  explosionRig: ReactorExplosionRig | null;
}

interface ActiveNpcEntity {
  id: string;
  speedUnits: number;
  waypoints: THREE.Vector3[];
  wpIndex: number;
  evacuated: boolean;
  lastRayX: number;
  lastRayZ: number;
  rig: HumanFigureRig;
}

const TOOL_CYCLE: HeldToolId[] = ["dosimeter", "extinguisher", "hose"];
const MAX_HOSE_LENGTH_METERS = 95;

export const SiteAssemblyCanvas = memo(function SiteAssemblyCanvas({
  scenarioId,
  controlMode,
  heldTool,
  activeZone,
  zoneJumpNonce,
  resetNonce,
  vrToggleNonce,
  sirenActive,
  mchsActive = false,
  waterSprayManual,
  foamSprayManual,
  sectionMode,
  sectionLevel,
  splitReactorView,
  windDirectionDeg,
  windSpeedMs,
  onControlModeChange,
  onHeldToolChange,
  onToggleSiren,
  onActivateMchs,
  onVrStatusNotice,
  onAnalysisReady,
  onHudUpdate,
  onLoadError,
}: SiteAssemblyCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);

  const controlModeRef = useRef<ViewControlMode>(controlMode);
  controlModeRef.current = controlMode;
  const heldToolRef = useRef<HeldToolId>(heldTool);
  heldToolRef.current = heldTool;
  const sirenActiveRef = useRef(sirenActive);
  sirenActiveRef.current = sirenActive;
  const mchsActiveRef = useRef(Boolean(mchsActive));
  mchsActiveRef.current = Boolean(mchsActive);
  const waterSprayManualRef = useRef(waterSprayManual);
  waterSprayManualRef.current = waterSprayManual;
  const foamSprayManualRef = useRef(foamSprayManual);
  foamSprayManualRef.current = foamSprayManual;
  const sectionModeRef = useRef<SectionCutOrientation>(sectionMode);
  sectionModeRef.current = sectionMode;
  const sectionLevelRef = useRef<number>(sectionLevel);
  sectionLevelRef.current = sectionLevel;
  const splitReactorViewRef = useRef<boolean>(splitReactorView);
  splitReactorViewRef.current = splitReactorView;
  const windDirRef = useRef(windDirectionDeg);
  windDirRef.current = windDirectionDeg;
  const windSpeedRef = useRef(windSpeedMs);
  windSpeedRef.current = windSpeedMs;

  const onControlModeChangeRef = useRef(onControlModeChange);
  onControlModeChangeRef.current = onControlModeChange;
  const onHeldToolChangeRef = useRef(onHeldToolChange);
  onHeldToolChangeRef.current = onHeldToolChange;
  const onToggleSirenRef = useRef(onToggleSiren);
  onToggleSirenRef.current = onToggleSiren;
  const onActivateMchsRef = useRef(onActivateMchs);
  onActivateMchsRef.current = onActivateMchs;
  const onVrStatusNoticeRef = useRef(onVrStatusNotice);
  onVrStatusNoticeRef.current = onVrStatusNotice;
  const onHudUpdateRef = useRef(onHudUpdate);
  onHudUpdateRef.current = onHudUpdate;
  const onAnalysisReadyRef = useRef(onAnalysisReady);
  onAnalysisReadyRef.current = onAnalysisReady;
  const onLoadErrorRef = useRef(onLoadError);
  onLoadErrorRef.current = onLoadError;
  const activeZoneRef = useRef<SiteZoneId>(activeZone);
  activeZoneRef.current = activeZone;
  const prevZoneJumpNonceRef = useRef<number>(zoneJumpNonce);

  const sirenAudioRef = useRef<FireTruckSirenAudio | null>(null);
  const rebuildScenarioRef = useRef<((id: SiteScenarioId) => void) | null>(null);
  const jumpZoneRef = useRef<((zone: SiteZoneId, teleportWalkPlayer?: boolean) => void) | null>(
    null,
  );
  const toggleVrSessionRef = useRef<(() => void) | null>(null);

  // Sync Web Audio Siren immediately on toggle (ZERO dosimeter sound)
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

  useEffect(() => {
    rebuildScenarioRef.current?.(scenarioId);
  }, [scenarioId, resetNonce]);

  useEffect(() => {
    if (zoneJumpNonce !== prevZoneJumpNonceRef.current) {
      prevZoneJumpNonceRef.current = zoneJumpNonce;
      jumpZoneRef.current?.(activeZone, true);
    }
  }, [activeZone, zoneJumpNonce]);

  useEffect(() => {
    if (vrToggleNonce > 0) {
      toggleVrSessionRef.current?.();
    }
  }, [vrToggleNonce]);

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

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType("local-floor");
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c1422);
    scene.fog = new THREE.FogExp2(0x0c1422, 0.036);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    // Camera Rig allows clean WebXR HMD movement without fighting desktop Orbit/FPS controls
    const cameraRig = new THREE.Group();
    cameraRig.name = "AURA_CameraRig";
    scene.add(cameraRig);

    // Critical near/far range for unitScale = 0.01 (0.0008 = 8cm prevents near-clipping on held tools)
    const camera = new THREE.PerspectiveCamera(54, width / height, 0.0008, 250);
    camera.position.set(2.8, 1.15, 2.75);
    cameraRig.add(camera);

    // Dedicated cameras for Two-Part Split Reactor Explosion inspection
    const splitCamL = new THREE.PerspectiveCamera(48, width / (2 * height), 0.001, 250);
    const splitCamR = new THREE.PerspectiveCamera(48, width / (2 * height), 0.001, 250);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.03;
    controls.maxDistance = 16;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.target.set(0.88, 0.16, -0.35);

    // Lighting rig
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffbeb, 2.1);
    sun.position.set(8, 14, 7);
    sun.castShadow = !isSoftwareGl;
    sun.shadow.mapSize.set(512, 512);
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 35;
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 6;
    sun.shadow.camera.bottom = -6;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(0x93c5fd, 0.65);
    fill.position.set(-7, 6, -6);
    scene.add(fill);

    const scenarioGroup = new THREE.Group();
    scenarioGroup.name = "AURA_Scenario_Entities";
    scene.add(scenarioGroup);

    // --- WebXR VR Controllers & Support Detection ---
    const vrSecureContext = typeof window !== "undefined" ? window.isSecureContext : false;
    let vrSupported = false;
    let activeXrSession: XRSession | null = null;
    let vrTriggerPressed = false;
    let prevVrBtnA = false;
    let prevVrLeftTrigger = false;
    let prevVrBtnB = false;
    let prevVrGrip = false;
    let prevVrJump = false;
    let vrYawOffset = 0;

    const controller0 = renderer.xr.getController(0);
    const controller1 = renderer.xr.getController(1);
    cameraRig.add(controller0);
    cameraRig.add(controller1);

    let leftVrCtrl: THREE.Object3D = controller1;
    let rightVrCtrl: THREE.Object3D = controller0;
    let vrHandTools: VrHandToolRig | null = null;

    const assignVrHands = () => {
      if (!vrHandTools) return;
      leftVrCtrl.add(vrHandTools.leftGroup);
      rightVrCtrl.add(vrHandTools.rightGroup);
    };

    const onCtrl0Connected = (e: { data?: XRInputSource }) => {
      if (e.data?.handedness === "left") {
        leftVrCtrl = controller0;
        rightVrCtrl = controller1;
      } else {
        rightVrCtrl = controller0;
        leftVrCtrl = controller1;
      }
      assignVrHands();
    };
    const onCtrl1Connected = (e: { data?: XRInputSource }) => {
      if (e.data?.handedness === "right") {
        rightVrCtrl = controller1;
        leftVrCtrl = controller0;
      } else {
        leftVrCtrl = controller1;
        rightVrCtrl = controller0;
      }
      assignVrHands();
    };
    const onSelectStart = () => {
      vrTriggerPressed = true;
    };
    const onSelectEnd = () => {
      vrTriggerPressed = false;
    };

    controller0.addEventListener("connected", onCtrl0Connected);
    controller1.addEventListener("connected", onCtrl1Connected);
    controller0.addEventListener("selectstart", onSelectStart);
    controller0.addEventListener("selectend", onSelectEnd);
    controller1.addEventListener("selectstart", onSelectStart);
    controller1.addEventListener("selectend", onSelectEnd);

    if (typeof navigator !== "undefined" && "xr" in navigator && navigator.xr) {
      navigator.xr
        .isSessionSupported("immersive-vr")
        .then((ok) => {
          if (!disposed) vrSupported = ok;
        })
        .catch(() => {
          vrSupported = false;
        });
    }

    // Runtime simulation state
    let siteAnalysis: SiteMetricsAnalysis | null = null;
    let scenarios: SiteScenarioDefinition[] = [];
    let currentScenario: SiteScenarioDefinition | null = null;
    let genplanRoot: THREE.Group | null = null;
    let cutawayRoot: THREE.Group | null = null;
    let fireTruckTemplate: THREE.Group | null = null;
    let raycastTargets: RaycastTargets = {
      groundTargets: [],
      wallTargets: [],
      walkableSurfaceTargets: [],
      buildingMeshes: {},
    };
    let clippableMaterials: THREE.Material[] = [];
    let activeSceneMode: "genplan" | "cutaway" = "genplan";

    let activeFires: ActiveFireEntity[] = [];
    let activeNpcs: ActiveNpcEntity[] = [];
    let exitGates: ExitGateRig[] = [];
    let contaminationOverlay: ContaminationZoneOverlayRig | null = null;
    let standbyReactorExplosion: ReactorExplosionRig | null = null;
    let truckRig: FireTruckRig | null = null;
    let playerRig: HumanFigureRig | null = null;
    let firstPersonHands: FirstPersonHandRig | null = null;
    let fireHoseRig: DynamicFireHoseRig | null = null;
    let truckJet: WaterJetRig | null = null;
    let playerFoamJet: WaterJetRig | null = null;
    let playerHoseJet: WaterJetRig | null = null;

    const playerPos = new THREE.Vector3(0.88, 0.005, 0.42);
    const truckPos = new THREE.Vector3(0.96, 0.005, 0.08);
    let truckYaw = Math.PI;
    let truckSpeedUnits = 0;
    let playerYaw = Math.PI;
    let playerPitch = -0.06;
    let playerVelY = 0;
    let playerGrounded = true;
    let accumulatedMicroSv = 0;
    let walkAnimPhase = 0;
    let hoseUnlockedFromTruck = false;
    let latestDoseMicroSvH = 0.14;
    let latestZoneClass = "normal";

    // Reusable clipping planes & scratch vectors (zero GC in loop)
    const emptyClipPlanes: THREE.Plane[] = [];
    const horizontalClipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.0);
    const verticalClipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1.0);
    const splitWestPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0.028);
    const splitEastPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), -0.028);
    const activeClipArray: THREE.Plane[] = [horizontalClipPlane];

    const _viewSize = new THREE.Vector2();
    const _desired = new THREE.Vector3();
    const _jetOrigin = new THREE.Vector3();
    const _jetDir = new THREE.Vector3();
    const _camOffset = new THREE.Vector3();
    const _lookAtPt = new THREE.Vector3();
    const _fireTargetDir = new THREE.Vector3();
    const _hoseStartWorld = new THREE.Vector3();
    const _hoseEndWorld = new THREE.Vector3();
    const _vrForward = new THREE.Vector3();
    const _vrRight = new THREE.Vector3();
    const _vrUp = new THREE.Vector3(0, 1, 0);

    const setClippingPlanes = (planes: THREE.Plane[]) => {
      for (let i = 0; i < clippableMaterials.length; i++) {
        clippableMaterials[i]!.clippingPlanes = planes;
      }
    };

    const handleContextActionE = () => {
      if (!siteAnalysis) return;
      const s = siteAnalysis.unitScale;
      const g = siteAnalysis.groundBaseY;
      const mode = controlModeRef.current;

      if (mode === "fire_truck") {
        // Exit AC-40 right behind the rear pump panel so hose is immediately accessible
        const rearDist = 5.1 * s;
        const sideDist = 1.15 * s;
        const exitX = truckPos.x - Math.sin(truckYaw) * rearDist - Math.cos(truckYaw) * sideDist;
        const exitZ = truckPos.z - Math.cos(truckYaw) * rearDist + Math.sin(truckYaw) * sideDist;
        const exitY = sampleSurfaceY(exitX, exitZ, raycastTargets.groundTargets, g);

        playerPos.set(exitX, exitY, exitZ);
        playerVelY = 0;
        playerGrounded = true;
        playerYaw = truckYaw + Math.PI;
        playerPitch = -0.06;
        hoseUnlockedFromTruck = true;
        onActivateMchsRef.current?.();
        onControlModeChangeRef.current("first_person");
        return;
      }

      const distToTruckM = playerPos.distanceTo(truckPos) / s;
      let distToRearM = distToTruckM;
      if (truckRig) {
        truckRig.group.updateMatrixWorld(true);
        truckRig.rearHoseSocket.getWorldPosition(_hoseStartWorld);
        distToRearM = playerPos.distanceTo(_hoseStartWorld) / s;
      }
      const cabX = truckPos.x + Math.sin(truckYaw) * 2.5 * s;
      const cabZ = truckPos.z + Math.cos(truckYaw) * 2.5 * s;
      const distToCabM = Math.hypot(playerPos.x - cabX, playerPos.z - cabZ) / s;

      // Near rear pump reel in walking mode: connect or toggle fire hose directly via [E]
      if (mode === "first_person" && distToRearM <= 4.2 && distToRearM <= distToCabM + 0.6) {
        hoseUnlockedFromTruck = true;
        onActivateMchsRef.current?.();
        if (heldToolRef.current !== "hose") {
          onHeldToolChangeRef.current("hose");
        } else {
          onHeldToolChangeRef.current("dosimeter");
        }
        return;
      }

      if (distToTruckM <= 8.0 || mode === "orbit") {
        onActivateMchsRef.current?.();
        onControlModeChangeRef.current("fire_truck");
      }
    };

    // Keyboard & pointer-turn input state
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      keys.add(e.code);

      if (!e.repeat) {
        if (e.code === "KeyE") {
          handleContextActionE();
        } else if (e.code === "KeyH") {
          onToggleSirenRef.current();
        } else if (e.code === "Space" && controlModeRef.current === "first_person") {
          // Space jumps cleanly in walk mode (does NOT collide with spray)
          e.preventDefault();
          if (playerGrounded && siteAnalysis) {
            playerVelY = 5.4 * siteAnalysis.unitScale;
            playerGrounded = false;
          }
        } else if (e.code === "Digit1") {
          onHeldToolChangeRef.current("dosimeter");
          if (controlModeRef.current === "orbit") {
            onControlModeChangeRef.current("first_person");
          }
        } else if (e.code === "Digit2") {
          onHeldToolChangeRef.current("extinguisher");
          if (controlModeRef.current === "orbit") {
            onControlModeChangeRef.current("first_person");
          }
        } else if (e.code === "Digit3") {
          onHeldToolChangeRef.current("hose");
          if (controlModeRef.current === "orbit") {
            onControlModeChangeRef.current("first_person");
          }
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    let dragTurning = false;
    let lastPointerX = 0;
    let lastPointerY = 0;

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

    const clearScenarioEntities = () => {
      for (const f of activeFires) {
        scenarioGroup.remove(f.rig.group);
        f.rig.dispose();
        if (f.explosionRig) {
          scenarioGroup.remove(f.explosionRig.group);
          f.explosionRig.dispose();
        }
      }
      activeFires = [];

      if (standbyReactorExplosion) {
        scenarioGroup.remove(standbyReactorExplosion.group);
        standbyReactorExplosion.dispose();
        standbyReactorExplosion = null;
      }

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
      if (firstPersonHands) {
        camera.remove(firstPersonHands.group);
        firstPersonHands.dispose();
        firstPersonHands = null;
      }
      if (vrHandTools) {
        leftVrCtrl.remove(vrHandTools.leftGroup);
        rightVrCtrl.remove(vrHandTools.rightGroup);
        vrHandTools.dispose();
        vrHandTools = null;
      }
      if (fireHoseRig) {
        scenarioGroup.remove(fireHoseRig.mesh);
        fireHoseRig.dispose();
        fireHoseRig = null;
      }
      if (truckJet) {
        scenarioGroup.remove(truckJet.points);
        truckJet.dispose();
        truckJet = null;
      }
      if (playerFoamJet) {
        scenarioGroup.remove(playerFoamJet.points);
        playerFoamJet.dispose();
        playerFoamJet = null;
      }
      if (playerHoseJet) {
        scenarioGroup.remove(playerHoseJet.points);
        playerHoseJet.dispose();
        playerHoseJet = null;
      }
    };

    const applyZoneCamera = (zone: SiteZoneId, teleportWalkPlayer = false) => {
      if (!siteAnalysis) return;
      const s = siteAnalysis.unitScale;
      const preset = getZoneCameraTarget(zone, siteAnalysis);
      activeSceneMode = preset.sceneMode;

      if (genplanRoot) genplanRoot.visible = activeSceneMode === "genplan";
      if (scenarioGroup) scenarioGroup.visible = activeSceneMode === "genplan";
      if (cutawayRoot) cutawayRoot.visible = activeSceneMode === "cutaway";

      scene.fog = new THREE.FogExp2(0x0c1422, activeSceneMode === "cutaway" ? 0.015 : 0.036);

      if (teleportWalkPlayer && activeSceneMode === "genplan") {
        const wp = preset.walkPosition;
        const safeY = sampleSurfaceY(
          wp.x,
          wp.z,
          raycastTargets.walkableSurfaceTargets,
          wp.y,
          wp.y + 0.9 * s,
        );
        playerPos.set(wp.x, safeY, wp.z);
        playerYaw = wp.yaw;
        vrYawOffset = wp.yaw;
        playerPitch = -0.05;
        playerVelY = 0;
        playerGrounded = true;

        if (playerRig) {
          playerRig.group.position.copy(playerPos);
          playerRig.group.rotation.y = playerYaw + Math.PI;
        }
      }

      if (renderer.xr.isPresenting) {
        cameraRig.position.copy(playerPos);
        cameraRig.rotation.set(0, vrYawOffset, 0);
        cameraRig.scale.setScalar(s);
        return;
      }

      cameraRig.scale.setScalar(1);
      cameraRig.position.set(0, 0, 0);
      cameraRig.rotation.set(0, 0, 0);

      if (controlModeRef.current === "first_person" && activeSceneMode === "genplan") {
        const eyeY = playerPos.y + 1.65 * s;
        camera.position.set(playerPos.x, eyeY, playerPos.z);
        _lookAtPt.set(
          playerPos.x - Math.sin(playerYaw) * Math.cos(playerPitch) * 10 * s,
          eyeY + Math.sin(playerPitch) * 10 * s,
          playerPos.z - Math.cos(playerYaw) * Math.cos(playerPitch) * 10 * s,
        );
        camera.lookAt(_lookAtPt);
      } else {
        camera.position.set(preset.position.x, preset.position.y, preset.position.z);
        controls.target.set(preset.target.x, preset.target.y, preset.target.z);
        controls.update();
      }
    };

    const spawnScenario = (id: SiteScenarioId) => {
      if (!siteAnalysis || scenarios.length === 0) return;
      const def = scenarios.find((s) => s.id === id) ?? scenarios[0]!;
      currentScenario = def;
      clearScenarioEntities();

      const s = siteAnalysis.unitScale;
      const g = siteAnalysis.groundBaseY;
      accumulatedMicroSv = 0;
      hoseUnlockedFromTruck = false;
      playerVelY = 0;
      playerGrounded = true;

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

      // 2. Strictly Building- and Equipment-Anchored Fire, Smoke & Reactor Explosion Rigs (Raycaster verified)
      let hasReactor1Explosion = false;
      for (const fSpec of def.hotspots) {
        const baseY = sampleSurfaceY(
          fSpec.position.x,
          fSpec.position.z,
          raycastTargets.groundTargets,
          g,
        );
        const expectedY = baseY + (fSpec.elevationMeters ?? 0) * s;

        let y = expectedY;
        if (fSpec.targetCadPrefix === "CAD 169") {
          y = siteAnalysis.anchors.ventStack1Bounds.max.y - 1.5 * s;
        } else if (fSpec.targetCadPrefix) {
          y = sampleBuildingAnchorY(
            fSpec.position.x,
            fSpec.position.z,
            raycastTargets.buildingMeshes[fSpec.targetCadPrefix],
            baseY,
            s,
            fSpec.anchorMode ?? "roof",
            expectedY,
          );
        }

        const rig = createFireSmokeRig(s, fSpec.radiusMeters, fSpec.behavior);
        rig.group.position.set(fSpec.position.x, y, fSpec.position.z);
        scenarioGroup.add(rig.group);

        let explosionRig: ReactorExplosionRig | null = null;
        if (fSpec.isReactorExplosion) {
          explosionRig = createReactorExplosionRig(s, fSpec.radiusMeters);
          explosionRig.group.position.set(fSpec.position.x, y, fSpec.position.z);
          scenarioGroup.add(explosionRig.group);
          if (Math.abs(fSpec.position.x - siteAnalysis.anchors.reactor1.x) < 0.4) {
            hasReactor1Explosion = true;
          }
        }

        activeFires.push({
          id: fSpec.id,
          label: fSpec.label,
          pos: new THREE.Vector3(fSpec.position.x, y, fSpec.position.z),
          radiusMeters: fSpec.radiusMeters,
          intensity: fSpec.intensity,
          isReactorExplosion: Boolean(fSpec.isReactorExplosion),
          rig,
          explosionRig,
        });
      }

      // Standby Reactor 1 internal explosion rig inside CAD 019 core for "Реактор (2 части)"
      if (!hasReactor1Explosion) {
        const rc = siteAnalysis.anchors.reactor1CoreBounds;
        standbyReactorExplosion = createReactorExplosionRig(s, 9.0);
        standbyReactorExplosion.group.position.set(rc.center.x, rc.center.y, rc.center.z);
        standbyReactorExplosion.group.visible = false;
        scenarioGroup.add(standbyReactorExplosion.group);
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
          lastRayX: npcSpec.spawn.x,
          lastRayZ: npcSpec.spawn.z,
          rig,
        });
      }

      // 4. Fire Truck (Real GLB AC-40 extracted from assembly.glb with procedural rig fallback)
      const truckY = sampleSurfaceY(
        def.fireTruckSpawn.x,
        def.fireTruckSpawn.z,
        raycastTargets.groundTargets,
        g,
      );
      truckPos.set(def.fireTruckSpawn.x, truckY, def.fireTruckSpawn.z);
      truckYaw = def.fireTruckYaw;
      truckSpeedUnits = 0;

      truckRig = createFireTruckRig(s, fireTruckTemplate);
      truckRig.group.position.copy(truckPos);
      truckRig.group.rotation.y = truckYaw;
      scenarioGroup.add(truckRig.group);

      // 5. Player Responder (1.75m height, 1.65m eye height) + First-Person Hands + VR Hands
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

      firstPersonHands = createFirstPersonHandRig(s);
      camera.add(firstPersonHands.group);

      // VR hand tools built in real meters (1.0), scaled cleanly by cameraRig.scale = unitScale during XR
      vrHandTools = createVrHandToolRig(1.0);
      assignVrHands();

      // 6. Dynamic Hose + Water/Foam Particle Streams
      fireHoseRig = createDynamicFireHoseRig(s);
      scenarioGroup.add(fireHoseRig.mesh);

      truckJet = createWaterJetRig(s, "monitor");
      scenarioGroup.add(truckJet.points);
      playerFoamJet = createWaterJetRig(s, "foam");
      scenarioGroup.add(playerFoamJet.points);
      playerHoseJet = createWaterJetRig(s, "hose");
      scenarioGroup.add(playerHoseJet.points);

      applyZoneCamera(def.focusZone, false);
    };

    rebuildScenarioRef.current = spawnScenario;
    jumpZoneRef.current = applyZoneCamera;

    // --- VR Session Toggle Handler ---
    const onXrSessionEnd = () => {
      activeXrSession = null;
      vrTriggerPressed = false;
      prevVrBtnA = false;
      prevVrLeftTrigger = false;
      prevVrBtnB = false;
      prevVrGrip = false;
      prevVrJump = false;
      cameraRig.scale.setScalar(1);
      cameraRig.position.set(0, 0, 0);
      cameraRig.rotation.set(0, 0, 0);
      applyZoneCamera(activeZoneRef.current, false);
      onVrStatusNoticeRef.current(null);
      if (isSoftwareGl) {
        renderer.setAnimationLoop(null);
        scheduleSoftwareTick();
      }
    };

    toggleVrSessionRef.current = async () => {
      if (activeXrSession) {
        try {
          await activeXrSession.end();
        } catch {
          // Ignore close errors
        }
        return;
      }

      if (!window.isSecureContext) {
        onVrStatusNoticeRef.current("Для WebXR требуется HTTPS (https://localhost:3000)");
        return;
      }

      if (!("xr" in navigator) || !navigator.xr) {
        onVrStatusNoticeRef.current("WebXR не поддерживается этим браузером");
        return;
      }

      try {
        const supported = await navigator.xr.isSessionSupported("immersive-vr");
        vrSupported = supported;
        if (!supported) {
          onVrStatusNoticeRef.current(
            "VR-шлем не обнаружен (проверьте OpenXR / SteamVR / Quest Link)",
          );
          return;
        }
        const session = await navigator.xr.requestSession("immersive-vr", {
          optionalFeatures: ["local-floor", "bounded-floor", "hand-tracking"],
        });
        activeXrSession = session;
        session.addEventListener("end", onXrSessionEnd, { once: true });

        if (controlModeRef.current === "orbit") {
          onControlModeChangeRef.current("first_person");
        }
        if (activeSceneMode !== "genplan") {
          applyZoneCamera("center_plaza", true);
        }

        if (softwareTimer !== null) {
          window.clearTimeout(softwareTimer);
          softwareTimer = null;
        }
        cancelAnimationFrame(rafId);

        const s = siteAnalysis?.unitScale ?? 0.01;
        cameraRig.scale.setScalar(s);
        cameraRig.position.copy(playerPos);
        vrYawOffset = playerYaw - Math.PI;
        cameraRig.rotation.set(0, vrYawOffset, 0);

        try {
          renderer.xr.setReferenceSpaceType("local-floor");
          await renderer.xr.setSession(session);
        } catch {
          renderer.xr.setReferenceSpaceType("local");
          await renderer.xr.setSession(session);
        }
        renderer.setAnimationLoop(animateTick);
        onVrStatusNoticeRef.current("VR-режим активен");
      } catch (err) {
        cameraRig.scale.setScalar(1);
        activeXrSession = null;
        const msg = err instanceof Error ? err.message : "";
        if (/notallowed|security|permission/i.test(msg)) {
          onVrStatusNoticeRef.current("Доступ к VR запрещён политикой или разрешениями браузера");
        } else {
          onVrStatusNoticeRef.current(
            "Не удалось запустить VR-сессию (проверьте OpenXR-рантайм и HTTPS)",
          );
        }
      }
    };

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
        clippableMaterials = builtGenplan.clippableMaterials;
        scene.add(genplanRoot);

        fireTruckTemplate = extractFireTruckTemplate(gltf, analysis.unitScale);

        cutawayRoot = buildTurbineCutawayInstance(gltf);
        if (cutawayRoot) {
          cutawayRoot.visible = false;
          scene.add(cutawayRoot);
        }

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

    const handleResize = () => {
      if (!container || disposed || renderer.xr.isPresenting) return;
      const w = Math.max(container.clientWidth, 320);
      const h = Math.max(container.clientHeight, 240);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObs = new ResizeObserver(handleResize);
    resizeObs.observe(container);

    let rafId = 0;
    let softwareTimer: number | null = null;
    let lastTime = performance.now();
    let elapsed = 0;
    let hudEmitAccum = 0;

    const animateTick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;
      hudEmitAccum += dt;

      const isVrPresenting = renderer.xr.isPresenting;
      const mode = controlModeRef.current;
      const currentTool = heldToolRef.current;
      const isSplitView =
        splitReactorViewRef.current && !isVrPresenting && activeSceneMode === "genplan";
      controls.enabled = mode === "orbit" && !isVrPresenting && !isSplitView;

      // Poll VR Gamepads cleanly when inside headset
      let vrMoveForward = 0;
      let vrMoveStrafe = 0;
      let vrTurnAxis = 0;
      let vrGamepadTrigger = false;
      let vrLeftTrigger = false;
      let vrSqueeze = false;
      let vrBtnA = false;
      let vrBtnB = false;
      let vrJumpPressed = false;

      if (isVrPresenting && siteAnalysis) {
        cameraRig.scale.setScalar(siteAnalysis.unitScale);
        const xrSession = renderer.xr.getSession();
        if (xrSession) {
          for (let idx = 0; idx < xrSession.inputSources.length; idx++) {
            const src = xrSession.inputSources[idx]!;
            const gp = src.gamepad;
            if (!gp) continue;
            const isLeft = src.handedness === "left" || (src.handedness === "none" && idx === 1);
            const axisX =
              Math.abs(gp.axes[2] ?? 0) > 0.16
                ? (gp.axes[2] ?? 0)
                : Math.abs(gp.axes[0] ?? 0) > 0.16
                  ? (gp.axes[0] ?? 0)
                  : 0;
            const axisY =
              Math.abs(gp.axes[3] ?? 0) > 0.16
                ? -(gp.axes[3] ?? 0)
                : Math.abs(gp.axes[1] ?? 0) > 0.16
                  ? -(gp.axes[1] ?? 0)
                  : 0;

            if (isLeft) {
              vrMoveStrafe = axisX;
              vrMoveForward = axisY;
              if (gp.buttons[0]?.pressed) vrLeftTrigger = true;
              if (gp.buttons[1]?.pressed) vrSqueeze = true;
              if (gp.buttons[4]?.pressed) vrJumpPressed = true;
              if (gp.buttons[5]?.pressed) vrBtnB = true;
            } else {
              vrTurnAxis = Math.abs(axisX) > 0.18 ? -axisX : 0;
              if (gp.buttons[0]?.pressed) vrGamepadTrigger = true;
              if (gp.buttons[1]?.pressed) vrSqueeze = true;
              if (gp.buttons[3]?.pressed) vrJumpPressed = true;
              if (gp.buttons[4]?.pressed) vrBtnA = true;
              if (gp.buttons[5]?.pressed) vrBtnB = true;
            }
          }
        }
        if ((vrBtnA && !prevVrBtnA) || (vrLeftTrigger && !prevVrLeftTrigger)) {
          const idx = TOOL_CYCLE.indexOf(heldToolRef.current);
          const nextTool = TOOL_CYCLE[(idx + 1) % TOOL_CYCLE.length]!;
          onHeldToolChangeRef.current(nextTool);
          if (nextTool !== "dosimeter") {
            onActivateMchsRef.current?.();
          }
        }
        if (vrBtnB && !prevVrBtnB) {
          onToggleSirenRef.current();
        }
        if (vrSqueeze && !prevVrGrip) {
          handleContextActionE();
        }
        if (vrJumpPressed && !prevVrJump && playerGrounded && mode !== "fire_truck") {
          playerVelY = 5.4 * siteAnalysis.unitScale;
          playerGrounded = false;
        }
        prevVrBtnA = vrBtnA;
        prevVrLeftTrigger = vrLeftTrigger;
        prevVrBtnB = vrBtnB;
        prevVrGrip = vrSqueeze;
        prevVrJump = vrJumpPressed;
      }
      const vrSprayTrigger = vrTriggerPressed || vrGamepadTrigger;

      if (siteAnalysis && activeSceneMode === "genplan") {
        const s = siteAnalysis.unitScale;
        const g = siteAnalysis.groundBaseY;
        const siteClamp = {
          minX: siteAnalysis.siteBounds.min.x - 1.2,
          maxX: siteAnalysis.siteBounds.max.x + 0.6,
          minZ: siteAnalysis.siteBounds.min.z - 0.6,
          maxZ: siteAnalysis.siteBounds.max.z + 1.2,
        };

        // Check proximity to Fire Truck Cab & Rear Hose Socket
        const distToTruckM = playerPos.distanceTo(truckPos) / s;
        let distToRearM = distToTruckM;
        if (truckRig) {
          truckRig.group.updateMatrixWorld(true);
          truckRig.rearHoseSocket.getWorldPosition(_hoseStartWorld);
          distToRearM = playerPos.distanceTo(_hoseStartWorld) / s;
        }
        const cabX = truckPos.x + Math.sin(truckYaw) * 2.5 * s;
        const cabZ = truckPos.z + Math.cos(truckYaw) * 2.5 * s;
        const distToCabM = Math.hypot(playerPos.x - cabX, playerPos.z - cabZ) / s;

        const nearTruck = distToTruckM <= 8.0;
        const nearTruckRear = distToRearM <= 4.2;
        const nearTruckCab = nearTruck && (!nearTruckRear || distToCabM < distToRearM);
        if (nearTruckRear) {
          hoseUnlockedFromTruck = true;
        }
        const hoseAvailable =
          (hoseUnlockedFromTruck || nearTruckRear) && distToRearM <= MAX_HOSE_LENGTH_METERS;
        const hoseConnected = hoseAvailable && currentTool === "hose";

        let contextActionLabel: string | null = null;
        if (mode === "fire_truck") {
          contextActionLabel = "[E] Выйти к рукаву";
        } else if (mode === "first_person" && nearTruckRear && distToRearM <= distToCabM + 0.6) {
          contextActionLabel =
            currentTool === "hose" ? "[E] Отсоединить рукав" : "[E] Подключить рукав АЦ-40";
        } else if (nearTruck) {
          contextActionLabel = "[E] Сесть в АЦ-40";
        }

        // Highlight rear hose coupling when nearby or connected
        if (truckRig) {
          truckRig.rearCouplingMat.emissiveIntensity = hoseConnected
            ? 2.2
            : nearTruckRear
              ? 1.4
              : 0.35;
        }

        // --- A. Player First-Person Walk, Jump Gravity & VR Control ---
        if (playerRig) {
          playerRig.group.visible = mode !== "first_person" && !isVrPresenting;
        }

        let isPlayerMoving = false;
        if (mode === "first_person" || (isVrPresenting && mode !== "fire_truck")) {
          const turnSpeed = 1.9;
          if (keys.has("ArrowLeft")) playerYaw += turnSpeed * dt;
          if (keys.has("ArrowRight")) playerYaw -= turnSpeed * dt;
          if (vrTurnAxis !== 0) {
            playerYaw += vrTurnAxis * turnSpeed * dt;
            vrYawOffset += vrTurnAxis * turnSpeed * dt;
          }

          let forward = vrMoveForward;
          let strafe = vrMoveStrafe;
          if (keys.has("KeyW") || keys.has("ArrowUp")) forward += 1;
          if (keys.has("KeyS") || keys.has("ArrowDown")) forward -= 1;
          if (keys.has("KeyA")) strafe -= 1;
          if (keys.has("KeyD")) strafe += 1;

          const isSprinting = keys.has("ShiftLeft") || keys.has("ShiftRight");
          const walkSpeedUnits = (isSprinting ? 9.5 : 5.6) * s;

          if (Math.abs(forward) > 0.01 || Math.abs(strafe) > 0.01) {
            isPlayerMoving = true;
            const norm = Math.max(1, Math.hypot(forward, strafe));

            if (isVrPresenting) {
              camera.getWorldDirection(_vrForward);
              _vrForward.y = 0;
              if (_vrForward.lengthSq() < 1e-5) _vrForward.set(0, 0, -1);
              _vrForward.normalize();
              _vrRight.crossVectors(_vrForward, _vrUp).normalize();
            } else {
              _vrForward.set(-Math.sin(playerYaw), 0, -Math.cos(playerYaw));
              _vrRight.set(Math.cos(playerYaw), 0, -Math.sin(playerYaw));
            }

            const vx =
              ((_vrForward.x * forward + _vrRight.x * strafe) / norm) * walkSpeedUnits * dt;
            const vz =
              ((_vrForward.z * forward + _vrRight.z * strafe) / norm) * walkSpeedUnits * dt;

            _desired.set(playerPos.x + vx, playerPos.y, playerPos.z + vz);
            const collisionRadius = (playerPos.y > g + 5 * s ? 0.42 : 0.55) * s;
            const resolved = resolveHorizontalCollision(
              playerPos,
              _desired,
              collisionRadius,
              s,
              raycastTargets.wallTargets,
              siteClamp,
            );
            playerPos.x = resolved.x;
            playerPos.z = resolved.z;
          }

          // Vertical physics (Jump + gravity + walkable floor/deck surface raycast landing)
          if (isPlayerMoving || !playerGrounded) {
            const groundYUnderFeet = sampleSurfaceY(
              playerPos.x,
              playerPos.z,
              raycastTargets.walkableSurfaceTargets,
              g,
              playerPos.y + 0.9 * s,
            );
            if (!playerGrounded || playerPos.y > groundYUnderFeet + 0.01 * s || playerVelY > 0) {
              playerVelY -= 14.5 * s * dt;
              playerPos.y += playerVelY * dt;
              if (playerPos.y <= groundYUnderFeet) {
                playerPos.y = groundYUnderFeet;
                playerVelY = 0;
                playerGrounded = true;
              }
            } else {
              playerPos.y = groundYUnderFeet;
              playerVelY = 0;
              playerGrounded = true;
            }
          }

          if (playerRig) {
            playerRig.group.position.copy(playerPos);
            playerRig.group.rotation.y = playerYaw + Math.PI;
          }

          if (isVrPresenting) {
            cameraRig.position.copy(playerPos);
            cameraRig.rotation.set(0, vrYawOffset, 0);
            cameraRig.scale.setScalar(s);
          } else if (!isSplitView) {
            cameraRig.scale.setScalar(1);
            cameraRig.position.set(0, 0, 0);
            cameraRig.rotation.set(0, 0, 0);
            const eyeY = playerPos.y + 1.65 * s;
            camera.position.set(playerPos.x, eyeY, playerPos.z);
            _lookAtPt.set(
              playerPos.x - Math.sin(playerYaw) * Math.cos(playerPitch) * 10 * s,
              eyeY + Math.sin(playerPitch) * 10 * s,
              playerPos.z - Math.cos(playerYaw) * Math.cos(playerPitch) * 10 * s,
            );
            camera.lookAt(_lookAtPt);
          }
        }

        // --- B. Fire Truck Driving & Roof Water Monitor ---
        const truckHoseActive =
          (mode === "fire_truck" &&
            (keys.has("Space") || keys.has("KeyF") || (isVrPresenting && vrSprayTrigger))) ||
          (mode === "fire_truck" && waterSprayManualRef.current);

        if (mode === "fire_truck") {
          const throttle =
            (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) -
            (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) +
            vrMoveForward;
          const steer =
            (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) -
            (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) +
            vrTurnAxis;

          const maxSpeed = 14.0 * s;
          if (Math.abs(throttle) > 0.05) {
            truckSpeedUnits += throttle * 12.0 * s * dt;
          } else {
            truckSpeedUnits *= Math.max(0, 1 - 4.5 * dt);
          }
          truckSpeedUnits = Math.max(-maxSpeed * 0.55, Math.min(maxSpeed, truckSpeedUnits));

          if (Math.abs(truckSpeedUnits) > 0.2 * s && Math.abs(steer) > 0.05) {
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

          playerPos.copy(truckPos);

          if (isVrPresenting) {
            cameraRig.position.set(truckPos.x, truckPos.y + 1.15 * s, truckPos.z);
            cameraRig.rotation.set(0, truckYaw + Math.PI, 0);
            cameraRig.scale.setScalar(s);
          } else if (!isSplitView) {
            cameraRig.scale.setScalar(1);
            cameraRig.position.set(0, 0, 0);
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
          }
        } else {
          truckSpeedUnits *= Math.max(0, 1 - 6.0 * dt);
        }

        if (truckRig) {
          truckRig.group.position.copy(truckPos);
          truckRig.group.rotation.y = truckYaw;

          const wheelSpin = (truckSpeedUnits / Math.max(0.001, 0.52 * s)) * dt;
          for (const w of truckRig.wheels) {
            w.rotation.x += wheelSpin;
          }

          if (sirenActiveRef.current) {
            const phase = Math.floor(elapsed * 7) % 2 === 0;
            truckRig.beaconBlueMat.emissiveIntensity = phase ? 3.5 : 0.25;
            truckRig.beaconRedMat.emissiveIntensity = phase ? 0.25 : 3.5;
          } else {
            truckRig.beaconBlueMat.emissiveIntensity = 0.3;
            truckRig.beaconRedMat.emissiveIntensity = 0.3;
          }

          // Roof water monitor reaches up to 85m (including elevated building/roof fires)
          let targetFire: ActiveFireEntity | null = null;
          let minFireDistM = Infinity;
          for (const f of activeFires) {
            if (f.intensity <= 0.02) continue;
            const horizM = Math.hypot(truckPos.x - f.pos.x, truckPos.z - f.pos.z) / s;
            const vertM = Math.max(0, (f.pos.y - truckPos.y) / s);
            const dM = horizM + Math.max(0, vertM - 10) * 0.35;
            if (dM < minFireDistM) {
              minFireDistM = dM;
              targetFire = f;
            }
          }

          if (targetFire && minFireDistM <= 85) {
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

          if (targetFire && minFireDistM <= 85) {
            _jetDir
              .set(
                targetFire.pos.x - _jetOrigin.x,
                targetFire.pos.y + 1.5 * s - _jetOrigin.y,
                targetFire.pos.z - _jetOrigin.z,
              )
              .normalize();
          } else {
            const aimYaw = truckYaw + truckRig.monitorPivot.rotation.y;
            _jetDir.set(Math.sin(aimYaw), 0.12, Math.cos(aimYaw)).normalize();
          }

          if (truckHoseActive && targetFire && minFireDistM <= 85) {
            targetFire.intensity = Math.max(0, targetFire.intensity - 0.38 * dt);
          }
          truckJet?.update(
            truckHoseActive,
            _jetOrigin,
            _jetDir,
            Math.min(82, Math.max(42, minFireDistM + 6)),
            elapsed,
          );
        }

        // --- C. Player Handheld Tools (Synchronized with HUD Water/Foam Buttons + [F] + VR Trigger) ---
        const keyOrVrTrigger =
          (mode === "first_person" && keys.has("KeyF")) ||
          (isVrPresenting && mode !== "fire_truck" && vrSprayTrigger);

        const handExtActive =
          foamSprayManualRef.current || (keyOrVrTrigger && currentTool === "extinguisher");
        const hoseStreamActive =
          (waterSprayManualRef.current && mode !== "fire_truck" && hoseAvailable) ||
          (keyOrVrTrigger && hoseConnected);

        // Nearest fire to player (supports elevated turbine hall & reactor fires cleanly)
        let pTarget: ActiveFireEntity | null = null;
        let pDistM = Infinity;
        for (const f of activeFires) {
          if (f.intensity <= 0.02) continue;
          const horizM = Math.hypot(playerPos.x - f.pos.x, playerPos.z - f.pos.z) / s;
          const vertM = Math.max(0, (f.pos.y - playerPos.y) / s);
          const effDist = horizM + Math.max(0, vertM - 8) * 0.35;
          if (effDist < pDistM) {
            pDistM = effDist;
            pTarget = f;
          }
        }

        // Update 1st-person hands & VR hands
        if (firstPersonHands) {
          firstPersonHands.group.visible =
            mode === "first_person" && !isVrPresenting && !isSplitView;
          firstPersonHands.update(
            currentTool,
            latestDoseMicroSvH,
            latestZoneClass,
            walkAnimPhase,
            isPlayerMoving,
            handExtActive || hoseStreamActive,
          );
        }
        if (vrHandTools) {
          vrHandTools.leftGroup.visible = isVrPresenting && mode !== "fire_truck";
          vrHandTools.rightGroup.visible = isVrPresenting && mode !== "fire_truck";
          vrHandTools.update(currentTool, latestDoseMicroSvH, latestZoneClass);
        }

        // Extinguisher foam stream
        if (playerFoamJet) {
          if (handExtActive) {
            if (isVrPresenting && vrHandTools) {
              vrHandTools.extinguisherTip.getWorldPosition(_jetOrigin);
              rightVrCtrl.getWorldDirection(_jetDir).negate();
            } else if (firstPersonHands && mode === "first_person") {
              camera.updateMatrixWorld(true);
              firstPersonHands.extinguisherTip.getWorldPosition(_jetOrigin);
              camera.getWorldDirection(_jetDir);
            } else {
              _jetOrigin.set(playerPos.x, playerPos.y + 1.25 * s, playerPos.z);
              _jetDir.set(-Math.sin(playerYaw), 0.12, -Math.cos(playerYaw)).normalize();
            }

            if (pTarget && pDistM <= 28) {
              _fireTargetDir
                .set(
                  pTarget.pos.x - _jetOrigin.x,
                  pTarget.pos.y + 1.0 * s - _jetOrigin.y,
                  pTarget.pos.z - _jetOrigin.z,
                )
                .normalize();
              _jetDir.lerp(_fireTargetDir, 0.76).normalize();
              pTarget.intensity = Math.max(0, pTarget.intensity - 0.45 * dt);
            }
          }
          playerFoamJet.update(handExtActive, _jetOrigin, _jetDir, 26, elapsed);
        }

        // Rear-truck connected Fire Hose stream
        if (playerHoseJet) {
          if (hoseStreamActive) {
            if (isVrPresenting && vrHandTools) {
              vrHandTools.hoseTip.getWorldPosition(_jetOrigin);
              rightVrCtrl.getWorldDirection(_jetDir).negate();
            } else if (firstPersonHands && mode === "first_person") {
              camera.updateMatrixWorld(true);
              firstPersonHands.hoseTip.getWorldPosition(_jetOrigin);
              camera.getWorldDirection(_jetDir);
            } else {
              _jetOrigin.set(playerPos.x, playerPos.y + 1.25 * s, playerPos.z);
              _jetDir.set(-Math.sin(playerYaw), 0.16, -Math.cos(playerYaw)).normalize();
            }

            if (pTarget && pDistM <= 64) {
              _fireTargetDir
                .set(
                  pTarget.pos.x - _jetOrigin.x,
                  pTarget.pos.y + 1.4 * s - _jetOrigin.y,
                  pTarget.pos.z - _jetOrigin.z,
                )
                .normalize();
              _jetDir.lerp(_fireTargetDir, 0.82).normalize();
              pTarget.intensity = Math.max(0, pTarget.intensity - 0.78 * dt);
            }
          }
          playerHoseJet.update(hoseStreamActive, _jetOrigin, _jetDir, 58, elapsed);
        }

        // Dynamic 3D Catenary Fire Hose Mesh from AC-40 rear pump to player hand
        if (fireHoseRig && truckRig) {
          const showHoseTether = (hoseConnected || hoseStreamActive) && mode !== "fire_truck";
          if (showHoseTether) {
            truckRig.rearHoseSocket.getWorldPosition(_hoseStartWorld);
            if (isVrPresenting && vrHandTools) {
              vrHandTools.hoseTail.getWorldPosition(_hoseEndWorld);
            } else if (firstPersonHands && mode === "first_person") {
              camera.updateMatrixWorld(true);
              firstPersonHands.hoseTail.getWorldPosition(_hoseEndWorld);
            } else if (playerRig?.hoseTail) {
              playerRig.group.updateMatrixWorld(true);
              playerRig.hoseTail.getWorldPosition(_hoseEndWorld);
            } else {
              _hoseEndWorld.set(playerPos.x, playerPos.y + 1.1 * s, playerPos.z);
            }
          }
          fireHoseRig.update(showHoseTether, _hoseStartWorld, _hoseEndWorld, g);
        }

        // --- D. Update Fire, Smoke Plumes & Reactor Explosions ---
        for (const f of activeFires) {
          f.rig.update(dt, f.intensity, windDirRef.current, windSpeedRef.current, elapsed);
          if (f.explosionRig) {
            const expStrength = isSplitView ? Math.max(0.85, f.intensity) : f.intensity;
            f.explosionRig.update(expStrength, elapsed);
          }
        }
        if (standbyReactorExplosion) {
          standbyReactorExplosion.update(isSplitView ? 1.0 : 0, elapsed);
        }

        // --- E. Update Evacuating NPCs (6 workers across key site buildings with separation steering) ---
        walkAnimPhase += dt * (isPlayerMoving ? 9.0 : 5.5);
        const minSep = 1.25 * s;
        for (let i = 0; i < activeNpcs.length; i++) {
          const npc = activeNpcs[i]!;
          if (npc.evacuated || npc.waypoints.length === 0) continue;

          if (!mchsActiveRef.current) {
            const firstWp = npc.waypoints[0]!;
            npc.rig.group.rotation.y = Math.atan2(
              firstWp.x - npc.rig.group.position.x,
              firstWp.z - npc.rig.group.position.z,
            );
            npc.rig.leftLegPivot.rotation.x = 0;
            npc.rig.rightLegPivot.rotation.x = 0;
            npc.rig.leftArmPivot.rotation.x = 0;
            npc.rig.rightArmPivot.rotation.x = 0;
            continue;
          }

          const wp = npc.waypoints[npc.wpIndex]!;
          const dx = wp.x - npc.rig.group.position.x;
          const dz = wp.z - npc.rig.group.position.z;
          const dist = Math.hypot(dx, dz);
          const step = npc.speedUnits * dt;

          if (dist <= step + 0.9 * s) {
            if (npc.wpIndex < npc.waypoints.length - 1) {
              npc.wpIndex++;
            } else {
              npc.evacuated = true;
              npc.rig.group.visible = false;
              continue;
            }
          } else {
            let dirX = dx / dist;
            let dirZ = dz / dist;

            // Pairwise horizontal separation steering so crowds disperse cleanly without overlapping
            let sepX = 0;
            let sepZ = 0;
            for (let j = 0; j < activeNpcs.length; j++) {
              if (i === j) continue;
              const other = activeNpcs[j]!;
              if (other.evacuated) continue;
              const ox = npc.rig.group.position.x - other.rig.group.position.x;
              const oz = npc.rig.group.position.z - other.rig.group.position.z;
              const d = Math.hypot(ox, oz);
              if (d > 1e-5 && d < minSep) {
                const push = (minSep - d) / minSep;
                sepX += (ox / d) * push;
                sepZ += (oz / d) * push;
              }
            }
            dirX += sepX * 0.65;
            dirZ += sepZ * 0.65;
            const dirLen = Math.hypot(dirX, dirZ) || 1;
            dirX /= dirLen;
            dirZ /= dirLen;

            const nx = npc.rig.group.position.x + dirX * step;
            const nz = npc.rig.group.position.z + dirZ * step;
            let ny = npc.rig.group.position.y;
            if (Math.hypot(nx - npc.lastRayX, nz - npc.lastRayZ) > 0.04) {
              ny = sampleSurfaceY(nx, nz, raycastTargets.groundTargets, g);
              npc.lastRayX = nx;
              npc.lastRayZ = nz;
            }
            npc.rig.group.position.set(nx, ny, nz);
            npc.rig.group.rotation.y = Math.atan2(dirX, dirZ);

            const swing = Math.sin(elapsed * 7.5 + i * 1.1) * 0.55;
            npc.rig.leftLegPivot.rotation.x = swing;
            npc.rig.rightLegPivot.rotation.x = -swing;
            npc.rig.leftArmPivot.rotation.x = -swing * 0.7;
            npc.rig.rightArmPivot.rotation.x = swing * 0.7;
          }
        }

        // --- F. Visual Dosimeter HUD (throttled ~4 Hz to avoid React re-renders inside render loop) ---
        if (hudEmitAccum >= 0.25 && currentScenario) {
          const hudDt = hudEmitAccum;
          hudEmitAccum = 0;
          const probe = mode === "fire_truck" ? truckPos : playerPos;
          const intensityMap: Record<string, number> = {};
          let activeCount = 0;
          let sumIntensity = 0;
          let nearestFireDistM: number | null = null;

          for (const f of activeFires) {
            intensityMap[f.id] = f.intensity;
            sumIntensity += f.intensity;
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
          accumulatedMicroSv += (dosimeter.doseRateMicroSvH / 3600) * hudDt;
          dosimeter.accumulatedMicroSv = accumulatedMicroSv;
          latestDoseMicroSvH = dosimeter.doseRateMicroSvH;
          latestZoneClass = dosimeter.zoneClassification;

          const evacuatedCount = activeNpcs.filter((n) => n.evacuated).length;
          const extinguishProgressPct =
            activeFires.length > 0
              ? Math.round((1 - sumIntensity / activeFires.length) * 100)
              : 100;

          onHudUpdateRef.current({
            dosimeter,
            activeFires: activeCount,
            totalFires: activeFires.length,
            extinguishedFires: activeFires.length - activeCount,
            extinguishProgressPct,
            evacuatedNpcs: evacuatedCount,
            totalNpcs: activeNpcs.length,
            sirenActive: sirenActiveRef.current,
            truckHoseActive,
            handExtinguisherActive: handExtActive,
            hoseStreamActive,
            hoseAvailable,
            hoseConnected,
            hoseLengthMeters: Math.round(distToRearM),
            nearTruck,
            nearTruckCab,
            nearTruckRear,
            contextActionLabel,
            heldTool: currentTool,
            controlMode: mode,
            truckSpeedKmh: Math.round((Math.abs(truckSpeedUnits) / s) * 3.6),
            activeSceneMode,
            distanceToNearestFireMeters:
              nearestFireDistM !== null ? Math.round(nearestFireDistM) : null,
            vrSupported,
            vrActive: isVrPresenting,
            vrSecureContext,
            isGrounded: playerGrounded,
          });
        }
      }

      if (controls.enabled) {
        controls.update();
      }

      // --- Render Pass: Two-Part Split Reactor View OR Full-Site Sectioned View ---
      if (isSplitView && siteAnalysis) {
        renderer.getSize(_viewSize);
        const w = Math.max(2, Math.floor(_viewSize.x));
        const h = Math.max(2, Math.floor(_viewSize.y));
        const halfW = Math.floor(w / 2);

        const splitTargets = getReactorSplitCameraTargets(siteAnalysis);
        splitWestPlane.constant = splitTargets.splitCenterX;
        splitEastPlane.constant = -splitTargets.splitCenterX;

        renderer.setScissorTest(true);

        // Left half: West part of Reactor 1 viewed from East side of cut
        splitCamL.aspect = halfW / h;
        splitCamL.updateProjectionMatrix();
        splitCamL.position.set(
          splitTargets.leftCamPos.x,
          splitTargets.leftCamPos.y,
          splitTargets.leftCamPos.z,
        );
        splitCamL.lookAt(
          splitTargets.leftTarget.x,
          splitTargets.leftTarget.y,
          splitTargets.leftTarget.z,
        );
        activeClipArray[0] = splitWestPlane;
        setClippingPlanes(activeClipArray);
        renderer.setViewport(0, 0, halfW, h);
        renderer.setScissor(0, 0, halfW, h);
        renderer.render(scene, splitCamL);

        // Right half: East part of Reactor 1 viewed from West side of cut
        const rightW = w - halfW;
        splitCamR.aspect = rightW / h;
        splitCamR.updateProjectionMatrix();
        splitCamR.position.set(
          splitTargets.rightCamPos.x,
          splitTargets.rightCamPos.y,
          splitTargets.rightCamPos.z,
        );
        splitCamR.lookAt(
          splitTargets.rightTarget.x,
          splitTargets.rightTarget.y,
          splitTargets.rightTarget.z,
        );
        activeClipArray[0] = splitEastPlane;
        setClippingPlanes(activeClipArray);
        renderer.setViewport(halfW, 0, rightW, h);
        renderer.setScissor(halfW, 0, rightW, h);
        renderer.render(scene, splitCamR);

        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, w, h);
      } else {
        if (!isVrPresenting) {
          renderer.setScissorTest(false);
          renderer.getSize(_viewSize);
          renderer.setViewport(0, 0, Math.max(2, _viewSize.x), Math.max(2, _viewSize.y));
        }

        if (siteAnalysis && activeSceneMode === "genplan") {
          const secMode = sectionModeRef.current;
          const lvl = Math.max(0.04, Math.min(0.98, sectionLevelRef.current));
          if (secMode === "horizontal") {
            const minY = siteAnalysis.siteBounds.min.y;
            const maxY = siteAnalysis.siteBounds.max.y;
            horizontalClipPlane.constant = minY + (maxY - minY) * lvl;
            activeClipArray[0] = horizontalClipPlane;
            setClippingPlanes(activeClipArray);
          } else if (secMode === "vertical") {
            const minX = siteAnalysis.anchors.reactor1Bounds.min.x - 0.04;
            const maxX = siteAnalysis.anchors.reactor2Bounds.max.x + 0.04;
            verticalClipPlane.constant = minX + (maxX - minX) * lvl;
            activeClipArray[0] = verticalClipPlane;
            setClippingPlanes(activeClipArray);
          } else {
            setClippingPlanes(emptyClipPlanes);
          }
        } else {
          setClippingPlanes(emptyClipPlanes);
        }

        renderer.render(scene, camera);
      }
    };

    const scheduleSoftwareTick = () => {
      if (disposed || renderer.xr.isPresenting) return;
      animateTick();
      softwareTimer = window.setTimeout(() => {
        rafId = requestAnimationFrame(scheduleSoftwareTick);
      }, 40);
    };

    if (isSoftwareGl) {
      rafId = requestAnimationFrame(scheduleSoftwareTick);
    } else {
      renderer.setAnimationLoop(animateTick);
    }

    return () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      cancelAnimationFrame(rafId);
      if (softwareTimer !== null) window.clearTimeout(softwareTimer);
      if (activeXrSession) {
        activeXrSession.end().catch(() => {});
      }

      resizeObs.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);

      controller0.removeEventListener("connected", onCtrl0Connected);
      controller1.removeEventListener("connected", onCtrl1Connected);
      controller0.removeEventListener("selectstart", onSelectStart);
      controller0.removeEventListener("selectend", onSelectEnd);
      controller1.removeEventListener("selectstart", onSelectStart);
      controller1.removeEventListener("selectend", onSelectEnd);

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
    // Intentionally initialize WebGL scene once per modal mount; dynamic state flows via refs/imperative hooks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={mountRef} className="w-full h-full relative outline-none" />;
});
