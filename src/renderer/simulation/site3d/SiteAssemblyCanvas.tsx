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
import {
  resolveHorizontalCollision,
  resolveHotspotSurfacePosition,
  sampleSurfaceY,
} from "./raycastGround";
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
  onWaterSprayChange?: (active: boolean) => void;
  onFoamSprayChange?: (active: boolean) => void;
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
const MAX_HOSE_LENGTH_METERS = 350;
const MAX_PITCH = Math.PI / 2 - 0.001;

function probeWebGlSupport(): { supported: boolean; isSoftwareGl: boolean } {
  if (typeof document === "undefined") {
    return { supported: false, isSoftwareGl: true };
  }
  try {
    const testCanvas = document.createElement("canvas");
    const gl =
      testCanvas.getContext("webgl2", { powerPreference: "high-performance" }) ??
      testCanvas.getContext("webgl", { powerPreference: "high-performance" });
    if (!gl) {
      return { supported: false, isSoftwareGl: true };
    }
    const debugExt = gl.getExtension("WEBGL_debug_renderer_info");
    const param = debugExt ? debugExt.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpuName = String(gl.getParameter(param) ?? "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return {
      supported: true,
      isSoftwareGl: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpuName),
    };
  } catch {
    return { supported: false, isSoftwareGl: true };
  }
}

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
  onWaterSprayChange,
  onFoamSprayChange,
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
  const onWaterSprayChangeRef = useRef(onWaterSprayChange);
  onWaterSprayChangeRef.current = onWaterSprayChange;
  const onFoamSprayChangeRef = useRef(onFoamSprayChange);
  onFoamSprayChangeRef.current = onFoamSprayChange;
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
    let contextLost = false;
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const glProbe = probeWebGlSupport();
    if (!glProbe.supported) {
      onLoadErrorRef.current(
        "WebGL2/WebGL не поддерживается или отключён в браузере. Включите аппаратное ускорение GPU.",
      );
      return;
    }
    const isSoftwareGl = glProbe.isSoftwareGl;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: "high-performance",
        alpha: false,
        stencil: false,
      });
    } catch (err) {
      onLoadErrorRef.current(
        err instanceof Error
          ? `Ошибка инициализации WebGLRenderer: ${err.message}`
          : "Не удалось создать WebGLRenderer",
      );
      return;
    }

    const glCtx = renderer.getContext();
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType("local-floor");
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c1422);
    scene.fog = new THREE.FogExp2(0x0c1422, 0.036);

    let envTarget: THREE.WebGLRenderTarget | null = null;
    const rebuildEnvironmentMap = () => {
      try {
        envTarget?.dispose();
        const pmrem = new THREE.PMREMGenerator(renderer);
        const roomEnv = new RoomEnvironment();
        envTarget = pmrem.fromScene(roomEnv, 0.04);
        scene.environment = envTarget.texture;
        roomEnv.dispose();
        pmrem.dispose();
      } catch {
        // Ignore environment rebuild errors during transient context loss
      }
    };
    rebuildEnvironmentMap();

    // Camera Rig allows clean WebXR HMD movement without fighting desktop Orbit/FPS controls
    const cameraRig = new THREE.Group();
    cameraRig.name = "AURA_CameraRig";
    cameraRig.rotation.order = "YXZ";
    scene.add(cameraRig);

    // Critical near/far range for unitScale = 0.01 (0.0008 = 8cm prevents near-clipping on held tools)
    const camera = new THREE.PerspectiveCamera(54, width / height, 0.0008, 250);
    camera.rotation.order = "YXZ";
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
    controls.minPolarAngle = 0.001;
    controls.maxPolarAngle = Math.PI - 0.001;
    controls.minAzimuthAngle = -Infinity;
    controls.maxAzimuthAngle = Infinity;
    controls.screenSpacePanning = true;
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

    // --- WebXR VR Controllers & Support Detection (HTC Vive / SteamVR / OpenXR) ---
    const vrSecureContext = typeof window !== "undefined" ? window.isSecureContext : false;
    let vrSupported = false;
    let activeXrSession: XRSession | null = null;
    let xrSessionVisible = true;
    let ctrl0Hand: XRHandedness = "right";
    let ctrl1Hand: XRHandedness = "left";
    let ctrl0Select = false;
    let ctrl1Select = false;
    let ctrl0Squeeze = false;
    let ctrl1Squeeze = false;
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

    const syncControllerRoles = (idx: 0 | 1, handedness?: XRHandedness) => {
      if (!handedness || handedness === "none") return;
      if (idx === 0) {
        ctrl0Hand = handedness;
        if (handedness === "left") {
          ctrl1Hand = "right";
          leftVrCtrl = controller0;
          rightVrCtrl = controller1;
        } else {
          ctrl1Hand = "left";
          rightVrCtrl = controller0;
          leftVrCtrl = controller1;
        }
      } else {
        ctrl1Hand = handedness;
        if (handedness === "right") {
          ctrl0Hand = "left";
          rightVrCtrl = controller1;
          leftVrCtrl = controller0;
        } else {
          ctrl0Hand = "right";
          leftVrCtrl = controller1;
          rightVrCtrl = controller0;
        }
      }
      assignVrHands();
    };

    const onCtrl0Connected = (e: { data?: XRInputSource }) => {
      syncControllerRoles(0, e.data?.handedness);
    };
    const onCtrl1Connected = (e: { data?: XRInputSource }) => {
      syncControllerRoles(1, e.data?.handedness);
    };
    const onCtrl0Disconnected = () => {
      ctrl0Select = false;
      ctrl0Squeeze = false;
    };
    const onCtrl1Disconnected = () => {
      ctrl1Select = false;
      ctrl1Squeeze = false;
    };
    const onCtrl0SelectStart = () => {
      ctrl0Select = true;
    };
    const onCtrl0SelectEnd = () => {
      ctrl0Select = false;
    };
    const onCtrl1SelectStart = () => {
      ctrl1Select = true;
    };
    const onCtrl1SelectEnd = () => {
      ctrl1Select = false;
    };
    const onCtrl0SqueezeStart = () => {
      ctrl0Squeeze = true;
    };
    const onCtrl0SqueezeEnd = () => {
      ctrl0Squeeze = false;
    };
    const onCtrl1SqueezeStart = () => {
      ctrl1Squeeze = true;
    };
    const onCtrl1SqueezeEnd = () => {
      ctrl1Squeeze = false;
    };

    controller0.addEventListener("connected", onCtrl0Connected);
    controller1.addEventListener("connected", onCtrl1Connected);
    controller0.addEventListener("disconnected", onCtrl0Disconnected);
    controller1.addEventListener("disconnected", onCtrl1Disconnected);
    controller0.addEventListener("selectstart", onCtrl0SelectStart);
    controller0.addEventListener("selectend", onCtrl0SelectEnd);
    controller1.addEventListener("selectstart", onCtrl1SelectStart);
    controller1.addEventListener("selectend", onCtrl1SelectEnd);
    controller0.addEventListener("squeezestart", onCtrl0SqueezeStart);
    controller0.addEventListener("squeezeend", onCtrl0SqueezeEnd);
    controller1.addEventListener("squeezestart", onCtrl1SqueezeStart);
    controller1.addEventListener("squeezeend", onCtrl1SqueezeEnd);

    const isElectronEnv =
      typeof window !== "undefined" &&
      (Boolean(
        (window as unknown as { __AURA_ELECTRON__?: { isElectron?: boolean } }).__AURA_ELECTRON__
          ?.isElectron,
      ) ||
        navigator.userAgent.includes("Electron"));

    if (typeof navigator !== "undefined" && "xr" in navigator && navigator.xr) {
      navigator.xr
        .isSessionSupported("immersive-vr")
        .then((ok) => {
          if (!disposed) {
            vrSupported = ok;
            console.info(
              `[AURA-VR] WebXR probe: immersive-vr=${ok}, secureContext=${vrSecureContext}, electron=${isElectronEnv}, softwareGL=${isSoftwareGl}`,
            );
          }
        })
        .catch((err) => {
          vrSupported = false;
          console.warn("[AURA-VR] WebXR probe failed:", err);
        });
    } else {
      console.info(
        `[AURA-VR] navigator.xr unavailable (secureContext=${vrSecureContext}, electron=${isElectronEnv})`,
      );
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
      allSiteMeshes: [],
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
    let eAutoTargetFireId: string | null = null;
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
    const _resolvedPos = new THREE.Vector3();
    const _jetOrigin = new THREE.Vector3();
    const _jetDir = new THREE.Vector3();
    const _aimOrigin = new THREE.Vector3();
    const _aimDir = new THREE.Vector3();
    const _camOffset = new THREE.Vector3();
    const _lookAtPt = new THREE.Vector3();
    const _fireTargetCenter = new THREE.Vector3();
    const _fireTargetDir = new THREE.Vector3();
    const _segEnd = new THREE.Vector3();
    const _segVec = new THREE.Vector3();
    const _toFire = new THREE.Vector3();
    const _closestPt = new THREE.Vector3();
    const _arcSample = new THREE.Vector3();
    const _hoseStartWorld = new THREE.Vector3();
    const _hoseEndWorld = new THREE.Vector3();
    const _vrForward = new THREE.Vector3();
    const _vrRight = new THREE.Vector3();
    const _vrUp = new THREE.Vector3(0, 1, 0);
    let lastGroundRayX = Number.NaN;
    let lastGroundRayZ = Number.NaN;
    let cachedGroundY = 0.005;
    let lastAppliedClipKey = "";
    let vrTransitionInProgress = false;
    let vrFirstFrameLogged = false;
    let vrMissingPoseLogged = false;
    let vrTickErrorCount = 0;

    const getFireCenter = (
      fire: ActiveFireEntity,
      s: number,
      out: THREE.Vector3,
    ): THREE.Vector3 => {
      return out.set(
        fire.pos.x,
        fire.pos.y + Math.min(3.5, fire.radiusMeters * 0.35) * s,
        fire.pos.z,
      );
    };

    const distSqPointToSegment = (p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number => {
      _segVec.subVectors(b, a);
      const lenSq = _segVec.lengthSq();
      if (lenSq < 1e-10) return p.distanceToSquared(a);
      _toFire.subVectors(p, a);
      const t = Math.max(0, Math.min(1, _toFire.dot(_segVec) / lenSq));
      _closestPt.copy(a).addScaledVector(_segVec, t);
      return p.distanceToSquared(_closestPt);
    };

    const findNearestActiveFireHoriz = (
      refPos: THREE.Vector3,
      maxHorizMeters: number = 95,
    ): ActiveFireEntity | null => {
      if (!siteAnalysis) return null;
      const s = siteAnalysis.unitScale;
      let best: ActiveFireEntity | null = null;
      let bestHorizM = Infinity;
      for (const f of activeFires) {
        if (f.intensity <= 0.02) continue;
        const horizM = Math.hypot(refPos.x - f.pos.x, refPos.z - f.pos.z) / s;
        if (horizM <= maxHorizMeters && horizM < bestHorizM) {
          bestHorizM = horizM;
          best = f;
        }
      }
      return best;
    };

    const findBestAimedFire = (
      origin: THREE.Vector3,
      aimDir: THREE.Vector3,
      preferredFireId: string | null,
      s: number,
    ): ActiveFireEntity | null => {
      if (preferredFireId) {
        const locked = activeFires.find((f) => f.id === preferredFireId && f.intensity > 0.02);
        if (locked) return locked;
      }
      let best: ActiveFireEntity | null = null;
      let bestScore = Infinity;
      for (const f of activeFires) {
        if (f.intensity <= 0.02) continue;
        getFireCenter(f, s, _fireTargetCenter);
        _toFire.subVectors(_fireTargetCenter, origin);
        const distUnits = _toFire.length();
        if (distUnits < 1e-5) return f;
        _toFire.divideScalar(distUnits);
        const cosAngle = _toFire.dot(aimDir);
        if (cosAngle < 0.86) continue;
        // Perpendicular distance in meters from the aim ray to the fire center
        const perpM = (Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle)) * distUnits) / s;
        const captureRadiusM = Math.max(f.radiusMeters * 2.2, 16);
        if (perpM <= captureRadiusM || cosAngle >= 0.96) {
          const score = perpM - cosAngle * 4;
          if (score < bestScore) {
            bestScore = score;
            best = f;
          }
        }
      }
      return best;
    };

    const aimFirstPersonAtFire = (fire: ActiveFireEntity, s: number) => {
      getFireCenter(fire, s, _fireTargetCenter);
      const eyeY = playerPos.y + 1.65 * s;
      const dx = _fireTargetCenter.x - playerPos.x;
      const dy = _fireTargetCenter.y - eyeY;
      const dz = _fireTargetCenter.z - playerPos.z;
      const horiz = Math.hypot(dx, dz);
      playerYaw = Math.atan2(-dx, -dz);
      playerPitch = Math.max(
        -MAX_PITCH,
        Math.min(MAX_PITCH, Math.atan2(dy, Math.max(1e-5, horiz))),
      );
    };

    const setClippingPlanes = (planes: THREE.Plane[], clipKey: string) => {
      if (clipKey === lastAppliedClipKey) return;
      lastAppliedClipKey = clipKey;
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
        eAutoTargetFireId = null;
        onWaterSprayChangeRef.current?.(false);
        onFoamSprayChangeRef.current?.(false);
        onActivateMchsRef.current?.();
        onControlModeChangeRef.current("first_person");
        return;
      }

      const distToTruckM = playerPos.distanceTo(truckPos) / s;
      let distToRearM = distToTruckM;
      if (truckRig) {
        truckRig.rearHoseSocket.updateWorldMatrix(true, false);
        truckRig.rearHoseSocket.getWorldPosition(_hoseStartWorld);
        distToRearM = playerPos.distanceTo(_hoseStartWorld) / s;
      }
      const cabX = truckPos.x + Math.sin(truckYaw) * 2.5 * s;
      const cabZ = truckPos.z + Math.cos(truckYaw) * 2.5 * s;
      const distToCabM = Math.hypot(playerPos.x - cabX, playerPos.z - cabZ) / s;
      const nearFire = findNearestActiveFireHoriz(playerPos, 95);

      // 1. Near rear pump reel: connect hose (and start auto-extinguishing if fire nearby)
      if (mode === "first_person" && distToRearM <= 4.5 && distToRearM <= distToCabM + 0.8) {
        hoseUnlockedFromTruck = true;
        onActivateMchsRef.current?.();
        if (heldToolRef.current !== "hose") {
          onHeldToolChangeRef.current("hose");
          if (nearFire) {
            eAutoTargetFireId = nearFire.id;
            aimFirstPersonAtFire(nearFire, s);
            onFoamSprayChangeRef.current?.(false);
            onWaterSprayChangeRef.current?.(true);
          }
        } else if (nearFire && !waterSprayManualRef.current) {
          eAutoTargetFireId = nearFire.id;
          aimFirstPersonAtFire(nearFire, s);
          onFoamSprayChangeRef.current?.(false);
          onWaterSprayChangeRef.current?.(true);
        } else {
          eAutoTargetFireId = null;
          onWaterSprayChangeRef.current?.(false);
          onHeldToolChangeRef.current("dosimeter");
        }
        return;
      }

      // 2. Near AC-40 cab: board fire truck
      if (distToCabM <= 6.5 && distToTruckM <= 8.5) {
        eAutoTargetFireId = null;
        onWaterSprayChangeRef.current?.(false);
        onFoamSprayChangeRef.current?.(false);
        onActivateMchsRef.current?.();
        onControlModeChangeRef.current("fire_truck");
        return;
      }

      // 3. Near any burning building/object: auto-aim nozzle at active fire & extinguish
      if (nearFire) {
        if (eAutoTargetFireId || waterSprayManualRef.current || foamSprayManualRef.current) {
          eAutoTargetFireId = null;
          onWaterSprayChangeRef.current?.(false);
          onFoamSprayChangeRef.current?.(false);
          return;
        }
        onActivateMchsRef.current?.();
        hoseUnlockedFromTruck = true;
        eAutoTargetFireId = nearFire.id;
        aimFirstPersonAtFire(nearFire, s);
        if (mode === "orbit") {
          onControlModeChangeRef.current("first_person");
        }
        if (heldToolRef.current === "extinguisher") {
          onWaterSprayChangeRef.current?.(false);
          onFoamSprayChangeRef.current?.(true);
        } else {
          onHeldToolChangeRef.current("hose");
          onFoamSprayChangeRef.current?.(false);
          onWaterSprayChangeRef.current?.(true);
        }
        return;
      }

      // 4. General tool interact/spray toggle anywhere else on site
      if (heldToolRef.current === "extinguisher") {
        onFoamSprayChangeRef.current?.(!foamSprayManualRef.current);
      } else if (heldToolRef.current === "hose") {
        hoseUnlockedFromTruck = true;
        onWaterSprayChangeRef.current?.(!waterSprayManualRef.current);
      } else {
        onActivateMchsRef.current?.();
        hoseUnlockedFromTruck = true;
        onHeldToolChangeRef.current("hose");
        onFoamSprayChangeRef.current?.(false);
        onWaterSprayChangeRef.current?.(true);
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
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      keys.add(e.code);

      if (!e.repeat) {
        if (e.code === "KeyE" || e.key.toLowerCase() === "e") {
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
          eAutoTargetFireId = null;
          onHeldToolChangeRef.current("dosimeter");
          if (controlModeRef.current === "orbit") {
            onControlModeChangeRef.current("first_person");
          }
        } else if (e.code === "Digit2") {
          eAutoTargetFireId = null;
          onHeldToolChangeRef.current("extinguisher");
          if (controlModeRef.current === "orbit") {
            onControlModeChangeRef.current("first_person");
          }
        } else if (e.code === "Digit3") {
          eAutoTargetFireId = null;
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
      // Manual drag breaks auto-aim lock cleanly
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        eAutoTargetFireId = null;
      }
      playerYaw -= dx * 0.0045;
      playerPitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, playerPitch - dy * 0.0045));
    };
    const onPointerUp = () => {
      dragTurning = false;
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);

    const onWebglContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      dragTurning = false;
      ctrl0Select = false;
      ctrl1Select = false;
      ctrl0Squeeze = false;
      ctrl1Squeeze = false;
      console.warn("[AURA-VR] webglcontextlost event triggered", {
        hadXrSession: Boolean(activeXrSession),
      });
      if (activeXrSession) {
        const lostSess = activeXrSession;
        activeXrSession = null;
        lostSess.end().catch(() => {});
      }
      camera.near = 0.0008;
      camera.far = 250;
      camera.updateProjectionMatrix();
      cameraRig.scale.setScalar(1);
      renderer.shadowMap.autoUpdate = true;
      renderer.setAnimationLoop(null);
      cancelAnimationFrame(rafId);
      if (softwareTimer !== null) {
        window.clearTimeout(softwareTimer);
        softwareTimer = null;
      }
      onVrStatusNoticeRef.current("Контекст WebGL потерян — восстановление GPU…");
    };

    const onWebglContextRestored = () => {
      contextLost = false;
      console.info("[AURA-VR] webglcontextrestored — reinitializing renderer & loop");
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.localClippingEnabled = true;
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.autoUpdate = true;
      renderer.shadowMap.needsUpdate = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.xr.enabled = true;
      renderer.xr.setReferenceSpaceType("local-floor");
      lastAppliedClipKey = "";
      rebuildEnvironmentMap();
      handleResize();
      lastTime = performance.now();
      if (isSoftwareGl) {
        rafId = requestAnimationFrame(scheduleSoftwareTick);
      } else {
        renderer.setAnimationLoop(animateTick);
      }
      onVrStatusNoticeRef.current("Контекст WebGL восстановлен");
    };

    domEl.addEventListener("webglcontextlost", onWebglContextLost);
    domEl.addEventListener("webglcontextrestored", onWebglContextRestored);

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
        camera.rotation.order = "YXZ";
        camera.position.set(playerPos.x, eyeY, playerPos.z);
        camera.rotation.set(playerPitch, playerYaw, 0);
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
      eAutoTargetFireId = null;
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

      // 2. Strictly Building- and Equipment-Anchored Fire, Smoke & Reactor Explosion Rigs (Raycaster + Box3 verified)
      genplanRoot?.updateMatrixWorld(true);
      const getFallbackBounds = (prefix?: string) => {
        const a = siteAnalysis!.anchors;
        switch (prefix) {
          case "CAD 017":
            return a.reactor1Bounds;
          case "CAD 019":
            return a.reactor1CoreBounds;
          case "CAD 080":
            return a.turbine1Bounds;
          case "CAD 124":
            return a.reactor2Bounds;
          case "CAD 125":
            return a.turbine2Bounds;
          case "CAD 169":
            return a.ventStack1Bounds;
          case "CAD 1102":
            return a.oruBounds;
          default:
            return undefined;
        }
      };

      let hasReactor1Explosion = false;
      for (const fSpec of def.hotspots) {
        const anchored = resolveHotspotSurfacePosition({
          desiredX: fSpec.position.x,
          desiredZ: fSpec.position.z,
          elevationMeters: fSpec.elevationMeters,
          anchorMode: fSpec.anchorMode ?? "roof",
          targetCadPrefix: fSpec.targetCadPrefix,
          targetMeshes: fSpec.targetCadPrefix
            ? raycastTargets.buildingMeshes[fSpec.targetCadPrefix]
            : undefined,
          allSiteMeshes: raycastTargets.allSiteMeshes,
          groundTargets: raycastTargets.groundTargets,
          groundBaseY: g,
          unitScale: s,
          fallbackBounds: getFallbackBounds(fSpec.targetCadPrefix),
        });

        const rig = createFireSmokeRig(s, fSpec.radiusMeters, fSpec.behavior);
        rig.group.position.set(anchored.x, anchored.y, anchored.z);
        scenarioGroup.add(rig.group);

        let explosionRig: ReactorExplosionRig | null = null;
        if (fSpec.isReactorExplosion) {
          explosionRig = createReactorExplosionRig(s, fSpec.radiusMeters);
          explosionRig.group.position.set(anchored.x, anchored.y, anchored.z);
          scenarioGroup.add(explosionRig.group);
          if (Math.abs(anchored.x - siteAnalysis.anchors.reactor1.x) < 0.4) {
            hasReactor1Explosion = true;
          }
        }

        activeFires.push({
          id: fSpec.id,
          label: fSpec.label,
          pos: new THREE.Vector3(anchored.x, anchored.y, anchored.z),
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
        const standbyPos = resolveHotspotSurfacePosition({
          desiredX: rc.center.x,
          desiredZ: rc.center.z,
          elevationMeters: 35,
          anchorMode: "interior_exact",
          targetCadPrefix: "CAD 019",
          targetMeshes: raycastTargets.buildingMeshes["CAD 019"],
          allSiteMeshes: raycastTargets.allSiteMeshes,
          groundTargets: raycastTargets.groundTargets,
          groundBaseY: g,
          unitScale: s,
          fallbackBounds: rc,
        });
        standbyReactorExplosion = createReactorExplosionRig(s, 9.0);
        standbyReactorExplosion.group.position.set(standbyPos.x, standbyPos.y, standbyPos.z);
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

    // --- VR Session Toggle Handler (HTC Vive / SteamVR / OpenXR) ---
    const onXrVisibilityChange = (event: Event) => {
      const sess = event.target as XRSession;
      xrSessionVisible = sess.visibilityState === "visible";
      if (!xrSessionVisible) {
        ctrl0Select = false;
        ctrl1Select = false;
        ctrl0Squeeze = false;
        ctrl1Squeeze = false;
      }
    };

    const onXrInputSourcesChange = () => {
      if (!activeXrSession) return;
      ctrl0Select = false;
      ctrl1Select = false;
      ctrl0Squeeze = false;
      ctrl1Squeeze = false;
      const sources = activeXrSession.inputSources;
      for (let i = 0; i < sources.length && i < 2; i++) {
        syncControllerRoles(i as 0 | 1, sources[i]?.handedness);
      }
    };

    const onXrSessionEnd = () => {
      console.info("[AURA-VR] XRSession ended");
      if (activeXrSession) {
        activeXrSession.removeEventListener("visibilitychange", onXrVisibilityChange);
        activeXrSession.removeEventListener("inputsourceschange", onXrInputSourcesChange);
      }
      activeXrSession = null;
      vrTransitionInProgress = false;
      xrSessionVisible = true;
      vrFirstFrameLogged = false;
      vrMissingPoseLogged = false;
      ctrl0Select = false;
      ctrl1Select = false;
      ctrl0Squeeze = false;
      ctrl1Squeeze = false;
      prevVrBtnA = false;
      prevVrLeftTrigger = false;
      prevVrBtnB = false;
      prevVrGrip = false;
      prevVrJump = false;

      camera.near = 0.0008;
      camera.far = 250;
      camera.updateProjectionMatrix();
      renderer.shadowMap.autoUpdate = true;
      renderer.shadowMap.needsUpdate = true;

      cameraRig.scale.setScalar(1);
      cameraRig.position.set(0, 0, 0);
      cameraRig.rotation.set(0, 0, 0);
      applyZoneCamera(activeZoneRef.current, false);
      handleResize();
      hudEmitAccum = 1.0;
      onVrStatusNoticeRef.current(null);
      if (!contextLost) {
        if (isSoftwareGl) {
          renderer.setAnimationLoop(null);
          scheduleSoftwareTick();
        } else {
          renderer.setAnimationLoop(animateTick);
        }
      }
    };

    const makeXrCompatibleWithTimeout = async (timeoutMs = 5000) => {
      const ctx = renderer.getContext() as WebGL2RenderingContext & {
        makeXRCompatible?: () => Promise<void>;
        isContextLost?: () => boolean;
      };
      if (typeof ctx.isContextLost === "function" && ctx.isContextLost()) {
        throw new Error("WebGL context is lost before makeXRCompatible");
      }
      if (typeof ctx.makeXRCompatible !== "function") {
        return;
      }
      let timer: number | null = null;
      try {
        await Promise.race([
          ctx.makeXRCompatible(),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(
              () => reject(new Error("makeXRCompatible() timed out after 5s")),
              timeoutMs,
            );
          }),
        ]);
      } finally {
        if (timer !== null) window.clearTimeout(timer);
      }
    };

    toggleVrSessionRef.current = async () => {
      if (vrTransitionInProgress) {
        console.warn("[AURA-VR] Ignoring VR toggle while transition is already in progress");
        return;
      }

      if (activeXrSession) {
        vrTransitionInProgress = true;
        console.info("[AURA-VR] Ending active XRSession...");
        try {
          await activeXrSession.end();
        } catch (err) {
          console.warn("[AURA-VR] Error ending XRSession:", err);
          onXrSessionEnd();
        } finally {
          vrTransitionInProgress = false;
        }
        return;
      }

      console.info("[AURA-VR] VR entry requested", {
        secureContext: vrSecureContext,
        hasNavigatorXr:
          typeof navigator !== "undefined" && "xr" in navigator && Boolean(navigator.xr),
        electron: isElectronEnv,
        softwareGL: isSoftwareGl,
        contextLost,
      });

      if (contextLost || (glCtx.isContextLost && glCtx.isContextLost())) {
        onVrStatusNoticeRef.current("Ожидание восстановления WebGL-контекста перед запуском VR");
        return;
      }

      if (!window.isSecureContext) {
        onVrStatusNoticeRef.current(
          "Для WebXR требуется HTTPS (откройте https://<IP-хоста>:3000 в браузере)",
        );
        return;
      }

      if (!("xr" in navigator) || !navigator.xr) {
        onVrStatusNoticeRef.current(
          isElectronEnv
            ? "WebXR недоступен во встроенном движке Electron. Откройте сцену в Chrome или Edge с запущенным SteamVR."
            : "WebXR не поддерживается этим браузером (используйте Chrome или Edge)",
        );
        return;
      }

      vrTransitionInProgress = true;
      let pendingSession: XRSession | null = null;
      try {
        const supported = await navigator.xr.isSessionSupported("immersive-vr");
        vrSupported = supported;
        console.info(`[AURA-VR] isSessionSupported("immersive-vr") => ${supported}`);
        if (!supported) {
          onVrStatusNoticeRef.current(
            isElectronEnv
              ? "В Electron (.exe) не обнаружен OpenXR/SteamVR-рантайм (стандартный движок Electron собран без OpenXR). Нажмите «Открыть в браузере для VR» или проверьте SteamVR."
              : "VR-шлем или OpenXR-рантайм не активен (запустите SteamVR, выберите SteamVR как активный OpenXR Runtime и проверьте HTC Vive)",
          );
          return;
        }

        console.info("[AURA-VR] Calling glCtx.makeXRCompatible()...");
        await makeXrCompatibleWithTimeout(5000);
        if (contextLost || (glCtx.isContextLost && glCtx.isContextLost())) {
          throw new Error("WebGL context lost during makeXRCompatible()");
        }
        console.info("[AURA-VR] makeXRCompatible() succeeded");

        console.info("[AURA-VR] Requesting immersive-vr session...");
        pendingSession = await navigator.xr.requestSession("immersive-vr", {
          optionalFeatures: ["local-floor", "bounded-floor", "hand-tracking"],
        });
        console.info("[AURA-VR] XRSession created:", {
          visibilityState: pendingSession.visibilityState,
          enabledFeatures: (pendingSession as XRSession & { enabledFeatures?: string[] })
            .enabledFeatures,
        });

        let refType: XRReferenceSpaceType = "local-floor";
        try {
          await pendingSession.requestReferenceSpace("local-floor");
        } catch (refErr) {
          console.warn(
            "[AURA-VR] local-floor reference space unavailable, falling back to local:",
            refErr,
          );
          await pendingSession.requestReferenceSpace("local");
          refType = "local";
        }
        console.info(`[AURA-VR] Reference space validated: ${refType}`);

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
        camera.near = 0.04;
        camera.far = 650;
        camera.updateProjectionMatrix();

        cameraRig.rotation.order = "YXZ";
        cameraRig.scale.setScalar(s);
        cameraRig.position.copy(playerPos);
        vrYawOffset = playerYaw;
        cameraRig.rotation.set(0, vrYawOffset, 0);

        // Keep XR fill-rate responsive across LAN / wireless headsets and pause shadow map rebuilds during stereo XR
        renderer.shadowMap.autoUpdate = false;
        renderer.xr.setFramebufferScaleFactor(0.85);
        try {
          renderer.xr.setFoveation(0.5);
        } catch {
          // Optional on layers
        }
        renderer.xr.setReferenceSpaceType(refType);

        // Set animation loop callback BEFORE setSession triggers animation.start()
        vrFirstFrameLogged = false;
        vrMissingPoseLogged = false;
        vrTickErrorCount = 0;
        renderer.setAnimationLoop(animateTick);

        console.info("[AURA-VR] Binding XRSession to Three.js WebXRManager...");
        await renderer.xr.setSession(pendingSession);

        activeXrSession = pendingSession;
        xrSessionVisible = pendingSession.visibilityState !== "hidden";
        pendingSession.addEventListener("visibilitychange", onXrVisibilityChange);
        pendingSession.addEventListener("inputsourceschange", onXrInputSourcesChange);
        pendingSession.addEventListener("end", onXrSessionEnd, { once: true });
        pendingSession = null;

        onXrInputSourcesChange();
        hudEmitAccum = 1.0;
        console.info("[AURA-VR] XRSession active and presenting", {
          isPresenting: renderer.xr.isPresenting,
          refType,
        });
        onVrStatusNoticeRef.current(`VR-режим активен (OpenXR · ${refType})`);
      } catch (err) {
        console.error("[AURA-VR] Failed to enter VR:", err);
        if (pendingSession) {
          pendingSession.end().catch(() => {});
          pendingSession = null;
        }
        activeXrSession = null;
        camera.near = 0.0008;
        camera.far = 250;
        camera.updateProjectionMatrix();
        cameraRig.scale.setScalar(1);
        cameraRig.position.set(0, 0, 0);
        cameraRig.rotation.set(0, 0, 0);
        renderer.shadowMap.autoUpdate = true;
        renderer.shadowMap.needsUpdate = true;

        const errName = err instanceof Error ? err.name : "";
        const msg = err instanceof Error ? err.message : String(err ?? "");
        if (/notallowed|security|permission/i.test(`${errName} ${msg}`)) {
          onVrStatusNoticeRef.current("Доступ к VR запрещён политикой или разрешениями браузера");
        } else if (/notsupported/i.test(`${errName} ${msg}`)) {
          onVrStatusNoticeRef.current(
            isElectronEnv
              ? "Движок Electron не поддерживает OpenXR-сессию. Используйте Chrome или Edge с запущенным SteamVR."
              : "OpenXR/SteamVR-сессия не поддерживается или шлем отключён (проверьте SteamVR и кабель/Link)",
          );
        } else if (/context|makexrcompatible/i.test(msg)) {
          onVrStatusNoticeRef.current(
            `GPU/WebGL не смог переключиться в XR-режим (${msg || errName}). Проверьте видеодрайвер и перезагрузите вкладку.`,
          );
        } else {
          onVrStatusNoticeRef.current(
            `Не удалось запустить VR-сессию (${errName || "XR Error"}${msg ? `: ${msg}` : ""})`,
          );
        }
      } finally {
        vrTransitionInProgress = false;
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
      if (disposed || contextLost) return;
      try {
        const now = performance.now();
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        elapsed += dt;
        hudEmitAccum += dt;

        const isVrPresenting = renderer.xr.isPresenting;
        if (isVrPresenting && !vrFirstFrameLogged) {
          vrFirstFrameLogged = true;
          const xrFrame = renderer.xr.getFrame();
          const refSpace = renderer.xr.getReferenceSpace();
          const hasPose = Boolean(xrFrame && refSpace && xrFrame.getViewerPose(refSpace));
          console.info("[AURA-VR] First XR animation frame received", {
            hasFrame: Boolean(xrFrame),
            hasPose,
            inputSources: renderer.xr.getSession()?.inputSources.length ?? 0,
            xrCameraCount: renderer.xr.getCamera().cameras.length,
          });
        } else if (isVrPresenting && !vrMissingPoseLogged) {
          const xrFrame = renderer.xr.getFrame();
          const refSpace = renderer.xr.getReferenceSpace();
          if (xrFrame && refSpace && !xrFrame.getViewerPose(refSpace)) {
            vrMissingPoseLogged = true;
            console.warn(
              "[AURA-VR] XRFrame present but getViewerPose() returned null (tracking/headset not active yet)",
            );
          }
        }

        const mode = controlModeRef.current;
        const currentTool = heldToolRef.current;
        const isSplitView =
          splitReactorViewRef.current && !isVrPresenting && activeSceneMode === "genplan";
        controls.enabled = mode === "orbit" && !isVrPresenting && !isSplitView;

        // Poll VR Gamepads & HTC Vive Wand controllers cleanly when inside headset
        let vrMoveForward = 0;
        let vrMoveStrafe = 0;
        let vrTurnAxis = 0;
        let vrGamepadTrigger = false;
        let vrLeftTrigger =
          (ctrl0Hand === "left" && ctrl0Select) || (ctrl1Hand === "left" && ctrl1Select);
        const vrRightSelectEvent =
          (ctrl0Hand !== "left" && ctrl0Select) || (ctrl1Hand !== "left" && ctrl1Select);
        let vrSqueeze = ctrl0Squeeze || ctrl1Squeeze;
        let vrBtnA = false;
        let vrBtnB = false;
        let vrJumpPressed = false;

        if (isVrPresenting && siteAnalysis && xrSessionVisible) {
          cameraRig.scale.setScalar(siteAnalysis.unitScale);
          const xrSession = renderer.xr.getSession();
          if (xrSession) {
            for (let idx = 0; idx < xrSession.inputSources.length; idx++) {
              const src = xrSession.inputSources[idx]!;
              const gp = src.gamepad;
              if (!gp) continue;
              const isLeft = src.handedness === "left" || (src.handedness === "none" && idx === 1);
              // Support both Oculus/Index thumbsticks (axes[2..3]) and HTC Vive Wand trackpads (axes[0..1])
              const rawStickX = gp.axes[2];
              const rawStickY = gp.axes[3];
              const rawPadX = gp.axes[0] ?? 0;
              const rawPadY = gp.axes[1] ?? 0;
              const useThumbstick = rawStickX !== undefined && rawStickY !== undefined;
              const primaryX =
                useThumbstick && Math.abs(rawStickX) > 0.18
                  ? rawStickX
                  : Math.abs(rawPadX) > 0.2
                    ? rawPadX
                    : 0;
              const primaryY =
                useThumbstick && Math.abs(rawStickY) > 0.18
                  ? -rawStickY
                  : Math.abs(rawPadY) > 0.2
                    ? -rawPadY
                    : 0;
              const viveTrackpadCenterClick =
                Boolean(gp.buttons[2]?.pressed) && Math.hypot(rawPadX, rawPadY) < 0.4;

              if (isLeft) {
                vrMoveStrafe = primaryX;
                vrMoveForward = primaryY;
                if (gp.buttons[0]?.pressed) vrLeftTrigger = true;
                if (gp.buttons[1]?.pressed) vrSqueeze = true;
                if (viveTrackpadCenterClick || gp.buttons[4]?.pressed) vrJumpPressed = true;
                if (gp.buttons[3]?.pressed || gp.buttons[5]?.pressed) vrBtnB = true;
              } else {
                vrTurnAxis = Math.abs(primaryX) > 0.2 ? -primaryX : 0;
                if (gp.buttons[0]?.pressed) vrGamepadTrigger = true;
                if (gp.buttons[1]?.pressed) vrSqueeze = true;
                if (viveTrackpadCenterClick || gp.buttons[3]?.pressed) vrJumpPressed = true;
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
        const vrSprayTrigger = xrSessionVisible && (vrRightSelectEvent || vrGamepadTrigger);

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
            truckRig.rearHoseSocket.updateWorldMatrix(true, false);
            truckRig.rearHoseSocket.getWorldPosition(_hoseStartWorld);
            distToRearM = playerPos.distanceTo(_hoseStartWorld) / s;
          }
          const cabX = truckPos.x + Math.sin(truckYaw) * 2.5 * s;
          const cabZ = truckPos.z + Math.cos(truckYaw) * 2.5 * s;
          const distToCabM = Math.hypot(playerPos.x - cabX, playerPos.z - cabZ) / s;

          const nearTruck = distToTruckM <= 8.5;
          const nearTruckRear = distToRearM <= 4.5;
          const nearTruckCab = nearTruck && (!nearTruckRear || distToCabM < distToRearM);
          if (nearTruckRear) {
            hoseUnlockedFromTruck = true;
          }
          const hoseAvailable =
            (hoseUnlockedFromTruck || nearTruckRear || waterSprayManualRef.current) &&
            distToRearM <= MAX_HOSE_LENGTH_METERS;
          const hoseConnected = hoseAvailable && currentTool === "hose";
          const nearActiveFire = findNearestActiveFireHoriz(playerPos, 95);

          let contextActionLabel: string | null = null;
          if (mode === "fire_truck") {
            contextActionLabel = "[E] Выйти к рукаву · Space/F — лафетный ствол";
          } else if (mode === "first_person" && nearTruckRear && distToRearM <= distToCabM + 0.8) {
            contextActionLabel =
              currentTool === "hose"
                ? nearActiveFire
                  ? `[E] Автотушение: ${nearActiveFire.label}`
                  : "[E] Отсоединить рукав"
                : "[E] Подключить рукав АЦ-40";
          } else if (nearTruckCab && distToCabM <= 6.5) {
            contextActionLabel = "[E] Сесть в АЦ-40";
          } else if (nearActiveFire) {
            contextActionLabel =
              eAutoTargetFireId || waterSprayManualRef.current || foamSprayManualRef.current
                ? `[E] Стоп тушения · ${nearActiveFire.label}`
                : `[E] Автонаведение и тушение: ${nearActiveFire.label}`;
          }

          // Highlight rear hose coupling when nearby or connected
          if (truckRig) {
            truckRig.rearCouplingMat.emissiveIntensity = hoseConnected
              ? 2.2
              : nearTruckRear
                ? 1.4
                : 0.35;
          }

          // Maintain E auto-aim lock onto target fire while auto-extinguishing
          if (eAutoTargetFireId && (waterSprayManualRef.current || foamSprayManualRef.current)) {
            const locked = activeFires.find(
              (f) => f.id === eAutoTargetFireId && f.intensity > 0.02,
            );
            if (locked) {
              if (mode === "first_person" && !isVrPresenting && !dragTurning) {
                aimFirstPersonAtFire(locked, s);
              }
            } else {
              const nextNearFire = findNearestActiveFireHoriz(playerPos, 45);
              if (nextNearFire) {
                eAutoTargetFireId = nextNearFire.id;
                if (mode === "first_person" && !isVrPresenting) {
                  aimFirstPersonAtFire(nextNearFire, s);
                }
              } else {
                eAutoTargetFireId = null;
                onWaterSprayChangeRef.current?.(false);
                onFoamSprayChangeRef.current?.(false);
                onVrStatusNoticeRef.current("Очаг возгорания потушен");
              }
            }
          } else if (!waterSprayManualRef.current && !foamSprayManualRef.current) {
            eAutoTargetFireId = null;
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
                _resolvedPos,
              );
              playerPos.x = resolved.x;
              playerPos.z = resolved.z;
            }

            // Vertical physics (Jump + gravity + walkable floor/deck surface raycast landing)
            if (isPlayerMoving || !playerGrounded) {
              const movedSinceGroundRaySq =
                Number.isNaN(lastGroundRayX) || Number.isNaN(lastGroundRayZ)
                  ? Infinity
                  : (playerPos.x - lastGroundRayX) ** 2 + (playerPos.z - lastGroundRayZ) ** 2;
              const groundCheckThresholdSq = (isVrPresenting ? 0.08 * s : 0.02 * s) ** 2;
              const groundYUnderFeet =
                !playerGrounded || movedSinceGroundRaySq >= groundCheckThresholdSq
                  ? (() => {
                      lastGroundRayX = playerPos.x;
                      lastGroundRayZ = playerPos.z;
                      cachedGroundY = sampleSurfaceY(
                        playerPos.x,
                        playerPos.z,
                        raycastTargets.walkableSurfaceTargets,
                        g,
                        playerPos.y + 0.9 * s,
                      );
                      return cachedGroundY;
                    })()
                  : cachedGroundY;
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
              cameraRig.rotation.order = "YXZ";
              cameraRig.position.copy(playerPos);
              cameraRig.rotation.set(0, vrYawOffset, 0);
              cameraRig.scale.setScalar(s);
            } else if (!isSplitView) {
              cameraRig.scale.setScalar(1);
              cameraRig.position.set(0, 0, 0);
              cameraRig.rotation.set(0, 0, 0);
              const eyeY = playerPos.y + 1.65 * s;
              camera.rotation.order = "YXZ";
              camera.position.set(playerPos.x, eyeY, playerPos.z);
              camera.rotation.set(playerPitch, playerYaw, 0);
            }
          }

          // --- Helper: Real 3D Trajectory/Segment/Arc-to-Sphere Fire Hit Check ---
          const applyJetExtinguishing = (
            origin: THREE.Vector3,
            jetDir: THREE.Vector3,
            rangeMeters: number,
            ratePerSec: number,
            variant: "monitor" | "hose" | "foam",
          ) => {
            const rangeUnits = rangeMeters * s;
            _segEnd.copy(origin).addScaledVector(jetDir, rangeUnits);
            const elevScale = Math.max(0.15, 1 - Math.abs(jetDir.y) * 0.85);
            const dropUnits =
              (variant === "foam" ? 0.7 : variant === "hose" ? 1.45 : 1.85) *
              Math.min(2.2, Math.max(0.8, rangeMeters / 45)) *
              elevScale *
              s;
            const arcHeight = (variant === "foam" ? 0.55 : 1.25) * elevScale * s;

            for (const f of activeFires) {
              if (f.intensity <= 0.02) continue;
              getFireCenter(f, s, _fireTargetCenter);
              const hitRadiusUnits = Math.max(f.radiusMeters * 1.55, 10.5) * s;
              const hitRadiusSq = hitRadiusUnits * hitRadiusUnits;

              let hit = distSqPointToSegment(_fireTargetCenter, origin, _segEnd) <= hitRadiusSq;
              if (!hit) {
                hit = distSqPointToSegment(f.pos, origin, _segEnd) <= hitRadiusSq;
              }
              if (!hit) {
                for (let k = 1; k <= 4; k++) {
                  const t = k * 0.25;
                  const d = t * rangeUnits;
                  const arcLift = Math.sin(t * Math.PI) * arcHeight - t * t * dropUnits;
                  _arcSample.set(
                    origin.x + jetDir.x * d,
                    origin.y + jetDir.y * d + arcLift,
                    origin.z + jetDir.z * d,
                  );
                  if (
                    _arcSample.distanceToSquared(_fireTargetCenter) <= hitRadiusSq ||
                    _arcSample.distanceToSquared(f.pos) <= hitRadiusSq
                  ) {
                    hit = true;
                    break;
                  }
                }
              }

              if (hit) {
                f.intensity = Math.max(0, f.intensity - ratePerSec * dt);
                if (f.intensity <= 0.02) {
                  f.intensity = 0;
                  hudEmitAccum = 1.0;
                }
              }
            }
          };

          // --- B. Fire Truck Driving & Roof Water Monitor (Full 3D Range, No Height Limit) ---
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
              cameraRig.rotation.order = "YXZ";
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

            let targetFire: ActiveFireEntity | null = null;
            let minFireHorizM = Infinity;
            for (const f of activeFires) {
              if (f.intensity <= 0.02) continue;
              const horizM = Math.hypot(truckPos.x - f.pos.x, truckPos.z - f.pos.z) / s;
              if (horizM < minFireHorizM) {
                minFireHorizM = horizM;
                targetFire = f;
              }
            }

            if (targetFire) {
              const worldAngle = Math.atan2(
                targetFire.pos.x - truckPos.x,
                targetFire.pos.z - truckPos.z,
              );
              truckRig.monitorPivot.rotation.y = worldAngle - truckYaw;
            } else {
              truckRig.monitorPivot.rotation.y = 0;
            }

            truckRig.nozzleTip.updateWorldMatrix(true, false);
            truckRig.nozzleTip.getWorldPosition(_jetOrigin);

            let monitorRangeM = 58;
            if (targetFire) {
              getFireCenter(targetFire, s, _fireTargetCenter);
              const dist3dM = _jetOrigin.distanceTo(_fireTargetCenter) / s;
              monitorRangeM = Math.max(52, dist3dM + 6);
              _jetDir.subVectors(_fireTargetCenter, _jetOrigin).normalize();
            } else {
              const aimYaw = truckYaw + truckRig.monitorPivot.rotation.y;
              _jetDir.set(Math.sin(aimYaw), 0.12, Math.cos(aimYaw)).normalize();
            }

            if (truckHoseActive) {
              applyJetExtinguishing(_jetOrigin, _jetDir, monitorRangeM, 0.56, "monitor");
            }
            truckJet?.update(truckHoseActive, _jetOrigin, _jetDir, monitorRangeM, elapsed);
          }

          // --- C. Player Handheld Tools (Synchronized with [E] Auto-Extinguish + HUD Water/Foam + [F] + VR Trigger) ---
          const keyOrVrTrigger =
            (mode === "first_person" && keys.has("KeyF")) ||
            (isVrPresenting && mode !== "fire_truck" && vrSprayTrigger);

          const handExtActive =
            (foamSprayManualRef.current && mode !== "fire_truck") ||
            (keyOrVrTrigger && currentTool === "extinguisher");
          const hoseStreamActive =
            (waterSprayManualRef.current && mode !== "fire_truck" && hoseAvailable) ||
            (keyOrVrTrigger && hoseConnected);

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

          // Extinguisher foam stream (3D ray/arc hit check, zero height/range cutoff)
          if (playerFoamJet) {
            let foamRangeM = 36;
            if (handExtActive) {
              if (isVrPresenting && vrHandTools) {
                vrHandTools.extinguisherTip.updateWorldMatrix(true, false);
                vrHandTools.extinguisherTip.getWorldPosition(_jetOrigin);
                rightVrCtrl.getWorldDirection(_aimDir).negate();
                _jetDir.copy(_aimDir);
              } else if (firstPersonHands && mode === "first_person") {
                firstPersonHands.extinguisherTip.updateWorldMatrix(true, false);
                firstPersonHands.extinguisherTip.getWorldPosition(_jetOrigin);
                camera.getWorldDirection(_aimDir);
                _aimOrigin.copy(camera.position);
                _jetDir.copy(_aimDir);
              } else {
                _jetOrigin.set(playerPos.x, playerPos.y + 1.35 * s, playerPos.z);
                if (nearActiveFire) {
                  getFireCenter(nearActiveFire, s, _fireTargetCenter);
                  _aimDir.subVectors(_fireTargetCenter, _jetOrigin).normalize();
                } else {
                  _aimDir.set(-Math.sin(playerYaw), 0.12, -Math.cos(playerYaw)).normalize();
                }
                _aimOrigin.copy(_jetOrigin);
                _jetDir.copy(_aimDir);
              }

              const aimedFire = findBestAimedFire(
                mode === "first_person" && !isVrPresenting ? _aimOrigin : _jetOrigin,
                _aimDir,
                eAutoTargetFireId,
                s,
              );
              if (aimedFire) {
                getFireCenter(aimedFire, s, _fireTargetCenter);
                const dist3dM = _jetOrigin.distanceTo(_fireTargetCenter) / s;
                foamRangeM = Math.max(36, dist3dM + 6);
                _fireTargetDir.subVectors(_fireTargetCenter, _jetOrigin).normalize();
                _jetDir.lerp(_fireTargetDir, 0.88).normalize();
              } else {
                foamRangeM = 42;
              }
              applyJetExtinguishing(_jetOrigin, _jetDir, foamRangeM, 0.54, "foam");
            }
            playerFoamJet.update(handExtActive, _jetOrigin, _jetDir, foamRangeM, elapsed);
          }

          // Rear-truck connected Fire Hose stream (3D ray/arc hit check, shoots cleanly up to roofs/stacks)
          if (playerHoseJet) {
            let hoseRangeM = 85;
            if (hoseStreamActive) {
              if (isVrPresenting && vrHandTools) {
                vrHandTools.hoseTip.updateWorldMatrix(true, false);
                vrHandTools.hoseTip.getWorldPosition(_jetOrigin);
                rightVrCtrl.getWorldDirection(_aimDir).negate();
                _jetDir.copy(_aimDir);
              } else if (firstPersonHands && mode === "first_person") {
                firstPersonHands.hoseTip.updateWorldMatrix(true, false);
                firstPersonHands.hoseTip.getWorldPosition(_jetOrigin);
                camera.getWorldDirection(_aimDir);
                _aimOrigin.copy(camera.position);
                _jetDir.copy(_aimDir);
              } else {
                _jetOrigin.set(playerPos.x, playerPos.y + 1.35 * s, playerPos.z);
                if (nearActiveFire) {
                  getFireCenter(nearActiveFire, s, _fireTargetCenter);
                  _aimDir.subVectors(_fireTargetCenter, _jetOrigin).normalize();
                } else {
                  _aimDir.set(-Math.sin(playerYaw), 0.16, -Math.cos(playerYaw)).normalize();
                }
                _aimOrigin.copy(_jetOrigin);
                _jetDir.copy(_aimDir);
              }

              const aimedFire = findBestAimedFire(
                mode === "first_person" && !isVrPresenting ? _aimOrigin : _jetOrigin,
                _aimDir,
                eAutoTargetFireId,
                s,
              );
              if (aimedFire) {
                getFireCenter(aimedFire, s, _fireTargetCenter);
                const dist3dM = _jetOrigin.distanceTo(_fireTargetCenter) / s;
                hoseRangeM = Math.max(72, dist3dM + 8);
                _fireTargetDir.subVectors(_fireTargetCenter, _jetOrigin).normalize();
                _jetDir.lerp(_fireTargetDir, 0.92).normalize();
              } else {
                hoseRangeM = 125;
              }
              applyJetExtinguishing(_jetOrigin, _jetDir, hoseRangeM, 0.78, "hose");
            }
            playerHoseJet.update(hoseStreamActive, _jetOrigin, _jetDir, hoseRangeM, elapsed);
          }

          // Dynamic 3D Catenary Fire Hose Mesh from AC-40 rear pump to player hand
          if (fireHoseRig && truckRig) {
            const showHoseTether = (hoseConnected || hoseStreamActive) && mode !== "fire_truck";
            if (showHoseTether) {
              truckRig.rearHoseSocket.updateWorldMatrix(true, false);
              truckRig.rearHoseSocket.getWorldPosition(_hoseStartWorld);
              if (isVrPresenting && vrHandTools) {
                vrHandTools.hoseTail.updateWorldMatrix(true, false);
                vrHandTools.hoseTail.getWorldPosition(_hoseEndWorld);
              } else if (firstPersonHands && mode === "first_person") {
                firstPersonHands.hoseTail.updateWorldMatrix(true, false);
                firstPersonHands.hoseTail.getWorldPosition(_hoseEndWorld);
              } else if (playerRig?.hoseTail) {
                playerRig.hoseTail.updateWorldMatrix(true, false);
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

          // --- F. Visual Dosimeter HUD (throttled ~4 Hz desktop / ~2 Hz in XR to avoid React re-render stalls) ---
          const hudInterval = isVrPresenting ? 0.5 : 0.25;
          if (hudEmitAccum >= hudInterval && currentScenario) {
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
              nearestFireLabel: nearActiveFire?.label ?? null,
              autoExtinguishing: Boolean(eAutoTargetFireId),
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
          setClippingPlanes(activeClipArray, `splitWest:${splitWestPlane.constant.toFixed(4)}`);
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
          setClippingPlanes(activeClipArray, `splitEast:${splitEastPlane.constant.toFixed(4)}`);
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
              setClippingPlanes(
                activeClipArray,
                `horiz:${horizontalClipPlane.constant.toFixed(4)}`,
              );
            } else if (secMode === "vertical") {
              const minX = siteAnalysis.anchors.reactor1Bounds.min.x - 0.04;
              const maxX = siteAnalysis.anchors.reactor2Bounds.max.x + 0.04;
              verticalClipPlane.constant = minX + (maxX - minX) * lvl;
              activeClipArray[0] = verticalClipPlane;
              setClippingPlanes(activeClipArray, `vert:${verticalClipPlane.constant.toFixed(4)}`);
            } else {
              setClippingPlanes(emptyClipPlanes, "off");
            }
          } else {
            setClippingPlanes(emptyClipPlanes, "off");
          }

          renderer.render(scene, camera);
        }
      } catch (err) {
        if (vrTickErrorCount < 5) {
          vrTickErrorCount++;
          console.error("[AURA-VR] Error inside animateTick:", err);
        }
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
      window.removeEventListener("pointercancel", onPointerUp);
      domEl.removeEventListener("webglcontextlost", onWebglContextLost);
      domEl.removeEventListener("webglcontextrestored", onWebglContextRestored);

      controller0.removeEventListener("connected", onCtrl0Connected);
      controller1.removeEventListener("connected", onCtrl1Connected);
      controller0.removeEventListener("disconnected", onCtrl0Disconnected);
      controller1.removeEventListener("disconnected", onCtrl1Disconnected);
      controller0.removeEventListener("selectstart", onCtrl0SelectStart);
      controller0.removeEventListener("selectend", onCtrl0SelectEnd);
      controller1.removeEventListener("selectstart", onCtrl1SelectStart);
      controller1.removeEventListener("selectend", onCtrl1SelectEnd);
      controller0.removeEventListener("squeezestart", onCtrl0SqueezeStart);
      controller0.removeEventListener("squeezeend", onCtrl0SqueezeEnd);
      controller1.removeEventListener("squeezestart", onCtrl1SqueezeStart);
      controller1.removeEventListener("squeezeend", onCtrl1SqueezeEnd);

      sirenAudioRef.current?.dispose();
      sirenAudioRef.current = null;
      clearScenarioEntities();

      controls.dispose();
      envTarget?.dispose();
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
