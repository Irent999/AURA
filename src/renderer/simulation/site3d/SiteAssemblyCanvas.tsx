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
  setVrPointSizeScale,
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
  SCENARIO_LABELS,
  SITE_ZONE_LABELS,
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
  onToggleMchs?: () => void;
  onSelectScenario?: (id: SiteScenarioId) => void;
  onJumpZone?: (zone: SiteZoneId) => void;
  onResetScenario?: () => void;
  onToggleSection?: () => void;
  onWaterSprayChange?: (active: boolean) => void;
  onFoamSprayChange?: (active: boolean) => void;
  onVrStatusNotice: (message: string | null) => void;
  onAnalysisReady: (analysis: SiteMetricsAnalysis, scenarios: SiteScenarioDefinition[]) => void;
  onHudUpdate: (snapshot: SimulationHudSnapshot) => void;
  onLoadError: (message: string) => void;
}

type Vec3Like = { x: number; y: number; z: number };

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
// Fire depot (CAD 201): the AC-40 originally stands at the garage door, cab facing west (-X) towards the plant.
const FIRE_DEPOT_TRUCK_SPAWN = { x: 4.8325, z: 0.892, yaw: -Math.PI / 2 };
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
  onToggleMchs,
  onSelectScenario,
  onJumpZone,
  onResetScenario,
  onToggleSection,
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
  const onToggleMchsRef = useRef(onToggleMchs);
  onToggleMchsRef.current = onToggleMchs;
  const onSelectScenarioRef = useRef(onSelectScenario);
  onSelectScenarioRef.current = onSelectScenario;
  const onJumpZoneRef = useRef(onJumpZone);
  onJumpZoneRef.current = onJumpZone;
  const onResetScenarioRef = useRef(onResetScenario);
  onResetScenarioRef.current = onResetScenario;
  const onToggleSectionRef = useRef(onToggleSection);
  onToggleSectionRef.current = onToggleSection;
  const scenarioIdRef = useRef(scenarioId);
  scenarioIdRef.current = scenarioId;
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
      // IMPORTANT for HTC Vive / SteamVR: create the GL context as xrCompatible from the very start.
      // Calling makeXRCompatible() later may re-create the context or bind it to the wrong GPU,
      // which makes the headset show "page not responding" because no frames are ever delivered.
      const xrGlAttributes = {
        antialias: !isSoftwareGl,
        alpha: false,
        stencil: false,
        depth: true,
        powerPreference: "high-performance",
        xrCompatible: true,
      } as WebGLContextAttributes;
      const glCanvas = document.createElement("canvas");
      const xrContext = glCanvas.getContext("webgl2", xrGlAttributes) as WebGL2RenderingContext | null;
      if (xrContext) {
        renderer = new THREE.WebGLRenderer({
          canvas: glCanvas,
          context: xrContext,
          antialias: !isSoftwareGl,
          alpha: false,
          stencil: false,
          powerPreference: "high-performance",
        });
      } else {
        renderer = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl,
          powerPreference: "high-performance",
          alpha: false,
          stencil: false,
        });
      }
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
    let prevVrLeftTrigger = false;
    let prevVrRightTrigger = false;
    let prevVrMenuBtn = false;
    let prevVrJump = false;
    let prevMenuSel0 = false;
    let prevMenuSel1 = false;
    let vrBothGripsFired = false;
    let vrPointScaleAcc = 0;
    const loggedVrButtons = new Set<string>();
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

    // --- Anti-trap system: remembered safe spots, fall/pit detection, stuck & clipping rescue ---
    interface SafeSpot {
      x: number;
      y: number;
      z: number;
    }
    const safeSpots: SafeSpot[] = [];
    let wasAirborne = false;
    let fallStartY = 0;
    let pitLock = false;
    let pitLandX = 0;
    let pitLandZ = 0;
    let headCheckAcc = 0;
    let headBlocked = false;
    let headBlockedTimer = 0;
    let stuckAcc = 0;
    let stuckTime = 0;
    let stuckRefX = Number.NaN;
    let stuckRefZ = Number.NaN;
    let vrBothGripsTimer = 0;
    let rescueCooldownUntil = 0;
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

    // Notices are shown on the desktop HUD and (for VR) mirrored into the in-headset HUD
    let latestVrNotice: string | null = null;
    let latestVrNoticeAt = 0;
    let latestHudSnapshot: SimulationHudSnapshot | null = null;
    const notify = (message: string | null) => {
      latestVrNotice = message;
      latestVrNoticeAt = performance.now();
      onVrStatusNoticeRef.current(message);
    };
    const emitHud = (snapshot: SimulationHudSnapshot) => {
      latestHudSnapshot = snapshot;
      onHudUpdateRef.current(snapshot);
    };

    // --- VR daylight look: bright sky/fog/lights while inside the headset (desktop keeps the night look) ---
    let vrBrightLook = false;
    const applyVrLook = (on: boolean) => {
      vrBrightLook = on;
      scene.background = new THREE.Color(on ? 0x9fc8ee : 0x0c1422);
      // In VR the view space is measured in real metres (the rig is scaled by unitScale), so desktop-tuned fog
      // density and the 250-unit far plane would hide everything beyond a couple of buildings -> no fog + long range.
      scene.fog = on ? null : new THREE.FogExp2(0x0c1422, activeSceneMode === "cutaway" ? 0.015 : 0.036);
      camera.near = on ? 0.1 : 0.0008;
      camera.far = on ? 8000 : 250;
      camera.updateProjectionMatrix();
      renderer.toneMappingExposure = on ? 1.5 : 1.08;
      hemi.intensity = on ? 1.5 : 0.85;
      hemi.groundColor.set(on ? 0x8a9a7a : 0x1e293b);
      sun.intensity = on ? 2.6 : 2.1;
      fill.intensity = on ? 1.0 : 0.65;
      const envScene = scene as THREE.Scene & { environmentIntensity?: number };
      if ("environmentIntensity" in envScene) {
        envScene.environmentIntensity = on ? 1.6 : 1;
      }
    };

    // --- Fire truck "open cab" in VR: make the truck body see-through so the driver can see the road ---
    let truckXrayOn = false;
    const truckOrigMats = new Map<
      THREE.Material,
      { transparent: boolean; opacity: number; depthWrite: boolean }
    >();
    const setTruckXray = (root: THREE.Object3D, on: boolean) => {
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          if (on) {
            if (!truckOrigMats.has(m)) {
              truckOrigMats.set(m, {
                transparent: m.transparent,
                opacity: m.opacity,
                depthWrite: m.depthWrite,
              });
            }
            m.transparent = true;
            m.opacity = Math.min(m.opacity, 0.2);
            m.depthWrite = false;
          } else {
            const o = truckOrigMats.get(m);
            if (o) {
              m.transparent = o.transparent;
              m.opacity = o.opacity;
              m.depthWrite = o.depthWrite;
            }
          }
          m.needsUpdate = true;
        }
      });
      if (!on) truckOrigMats.clear();
    };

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
        } else if (e.code === "KeyT" && controlModeRef.current === "first_person") {
          rescuePlayer("manual");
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
      notify("Контекст WebGL потерян — восстановление GPU…");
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
      notify("Контекст WebGL восстановлен");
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
        truckXrayOn = false;
        truckOrigMats.clear();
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


    // --- Geometry-aware zone spawn: finds a real, collision-free standing spot next to the zone's equipment ---
    interface ZoneSpawn {
      x: number;
      y: number;
      z: number;
      yaw: number;
    }
    interface ZoneSpawnSpec {
      box: THREE.Box3;
      /** Preferred floor/platform elevation (scene units) */
      prefY: number;
      /** Allowed +/- floor elevation window around prefY (scene units); ignored for ground zones */
      yRange: number;
      ground: boolean;
      /** Standoff distances (real meters) from the equipment footprint edge; negative = inside footprint */
      standoffsM: number[];
      idealStandoffM: number;
      faceCenter: boolean;
      /** Sample candidates along the footprint perimeter (long machines) instead of an angular ring */
      perimeter?: boolean;
      /** Penalty weight for being far (along Z) from the footprint's middle */
      zCentrality?: number;
      /** Look at the nearest point of the footprint (perpendicular to long machines) instead of its centre */
      faceNearest?: boolean;
    }
    const spawnCache = new Map<SiteZoneId, ZoneSpawn | null>();
    const _spawnRay = new THREE.Raycaster();
    const _spawnOrigin = new THREE.Vector3();
    const _spawnDir = new THREE.Vector3();
    const _spawnNormal = new THREE.Vector3();
    const _DOWN = new THREE.Vector3(0, -1, 0);
    const _UP = new THREE.Vector3(0, 1, 0);

    const boxFromInfo = (b: { min: Vec3Like; max: Vec3Like }) =>
      new THREE.Box3(
        new THREE.Vector3(b.min.x, b.min.y, b.min.z),
        new THREE.Vector3(b.max.x, b.max.y, b.max.z),
      );
    const boxAround = (c: Vec3Like, halfM: number, s: number) =>
      new THREE.Box3(
        new THREE.Vector3(c.x - halfM * s, c.y, c.z - halfM * s),
        new THREE.Vector3(c.x + halfM * s, c.y, c.z + halfM * s),
      );

    /**
     * Locates the turbine-generator line of a turbine hall: its rotor shaft is the only long (>= 60 m),
     * slender (<= 4 m x 4 m) body raised above the floor. Returns the TG footprint (foundation width)
     * and the operating-deck elevation (just below the shaft).
     */
    const detectTurbineGenerator = (
      prefix: "CAD 080" | "CAD 125",
      s: number,
    ): { box: THREE.Box3; deckY: number } | null => {
      const meshes = raycastTargets.buildingMeshes[prefix];
      if (!meshes || meshes.length === 0) return null;
      const shaft = new THREE.Box3();
      const tmp = new THREE.Box3();
      const size = new THREE.Vector3();
      for (const root of meshes) {
        root.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          tmp.setFromObject(o);
          if (tmp.isEmpty()) return;
          tmp.getSize(size);
          if (size.z >= 60 * s && size.x <= 4 * s && size.y <= 4 * s && tmp.min.y >= 5 * s) {
            shaft.union(tmp);
          }
        });
      }
      if (shaft.isEmpty()) return null;
      const cx = (shaft.min.x + shaft.max.x) / 2;
      const box = new THREE.Box3(
        new THREE.Vector3(cx - 6 * s, 0, shaft.min.z),
        new THREE.Vector3(cx + 6 * s, shaft.max.y, shaft.max.z),
      );
      return { box, deckY: shaft.min.y - 1.0 * s };
    };

    const buildZoneSpawnSpec = (zone: SiteZoneId): ZoneSpawnSpec | null => {
      if (!siteAnalysis) return null;
      const a = siteAnalysis.anchors;
      const g = siteAnalysis.groundBaseY;
      const s = siteAnalysis.unitScale;
      switch (zone) {
        case "reactor_1": {
          const core = boxFromInfo(a.reactor1CoreBounds);
          const box = core.isEmpty() ? boxFromInfo(a.reactor1Bounds) : core;
          return {
            box,
            prefY: g + 33 * s,
            yRange: 9 * s,
            ground: false,
            standoffsM: [2.5, 4, 6, 8, 11, 15],
            idealStandoffM: 4,
            faceCenter: true,
          };
        }
        case "turbine_hall_1":
        case "turbine_hall_2": {
          const isHall1 = zone === "turbine_hall_1";
          const tg = detectTurbineGenerator(isHall1 ? "CAD 080" : "CAD 125", s);
          if (tg) {
            // Stand on the operating-deck walkway right beside the turbine-generator, mid-length, facing it
            return {
              box: tg.box,
              prefY: tg.deckY,
              yRange: 3 * s,
              ground: false,
              standoffsM: [1.5, 2, 2.5, 3, 4, 5, 7],
              idealStandoffM: 2.5,
              faceCenter: true,
              perimeter: true,
              zCentrality: 2.0,
              faceNearest: true,
            };
          }
          return {
            box: boxFromInfo(isHall1 ? a.turbine1Bounds : a.turbine2Bounds),
            prefY: g + 19.5 * s,
            yRange: 8 * s,
            ground: false,
            standoffsM: [2.5, 4, 6, 8, 11, 15],
            idealStandoffM: 4,
            faceCenter: true,
          };
        }
        case "oru_switchyard":
          return {
            box: boxFromInfo(a.oruBounds),
            prefY: g,
            yRange: 3 * s,
            ground: true,
            standoffsM: [-10, -6, -3, 2, 4, 7, 11],
            idealStandoffM: -3,
            faceCenter: true,
          };
        case "cooling_towers":
          return {
            box: boxAround(a.coolingTowers, 30, s),
            prefY: g,
            yRange: 3 * s,
            ground: true,
            standoffsM: [5, 9, 14, 20, 28],
            idealStandoffM: 9,
            faceCenter: true,
          };
        case "kpp_exit":
          return {
            box: boxAround(a.kppExitMain, 3, s),
            prefY: g,
            yRange: 3 * s,
            ground: true,
            standoffsM: [3, 6, 9, 13, 18],
            idealStandoffM: 6,
            faceCenter: true,
          };
        case "center_plaza":
          return {
            box: boxAround(a.playerSpawn, 2, s),
            prefY: g,
            yRange: 3 * s,
            ground: true,
            standoffsM: [-1, 2, 5, 8, 12],
            idealStandoffM: 0,
            faceCenter: false,
          };
        default:
          return null;
      }
    };

    /** All upward/downward-facing horizontal surfaces under (x, z), top to bottom (candidate floors). */
    const castFloorsAt = (x: number, z: number, topY: number, bottomY: number, s: number) => {
      const ys: number[] = [];
      if (raycastTargets.walkableSurfaceTargets.length === 0) return ys;
      _spawnOrigin.set(x, topY, z);
      _spawnRay.set(_spawnOrigin, _DOWN);
      _spawnRay.near = 0;
      _spawnRay.far = Math.max(0.01, topY - bottomY);
      const hits = _spawnRay.intersectObjects(raycastTargets.walkableSurfaceTargets, false);
      for (const h of hits) {
        if (!h.face) continue;
        _spawnNormal.copy(h.face.normal).transformDirection(h.object.matrixWorld);
        if (Math.abs(_spawnNormal.y) < 0.7) continue;
        if (ys.some((yy) => Math.abs(yy - h.point.y) < 0.15 * s)) continue;
        ys.push(h.point.y);
        if (ys.length >= 8) break;
      }
      return ys;
    };

    /** Returns openness 0..1 if a player can stand at (x, y, z) without being inside/under geometry, else null. */
    const probeStandingSpot = (x: number, y: number, z: number, s: number): number | null => {
      const walls = raycastTargets.wallTargets;
      // Headroom: nothing solid within ~2 m above the floor (ceiling / equipment overhead)
      _spawnOrigin.set(x, y + 0.12 * s, z);
      _spawnRay.set(_spawnOrigin, _UP);
      _spawnRay.near = 0;
      _spawnRay.far = 2.0 * s;
      if (walls.length > 0 && _spawnRay.intersectObjects(walls, false).length > 0) return null;
      if (
        raycastTargets.groundTargets.length > 0 &&
        _spawnRay.intersectObjects(raycastTargets.groundTargets, false).length > 0
      ) {
        return null;
      }

      // Free space around the body (same probe height the walking collision uses: +1.0 m) + knee/head heights
      const maxProbe = 4.0 * s;
      let freeSum = 0;
      let samples = 0;
      const heights = [0.45, 1.0, 1.6];
      for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        _spawnDir.set(Math.cos(ang), 0, Math.sin(ang));
        for (const hM of heights) {
          _spawnOrigin.set(x, y + hM * s, z);
          _spawnRay.set(_spawnOrigin, _spawnDir);
          _spawnRay.near = 0;
          _spawnRay.far = maxProbe;
          const hits = walls.length > 0 ? _spawnRay.intersectObjects(walls, false) : [];
          const d = hits.length > 0 ? hits[0]!.distance : maxProbe;
          if (d < 0.9 * s) return null; // too tight: inside or hugging a wall, would also trap the collision probe
          freeSum += d;
          samples++;
        }
      }
      return freeSum / samples / maxProbe;
    };

    const findZoneSpawn = (zone: SiteZoneId, fallback: ZoneSpawn): ZoneSpawn | null => {
      if (!siteAnalysis) return null;
      if (spawnCache.has(zone)) return spawnCache.get(zone) ?? null;

      const spec = buildZoneSpawnSpec(zone);
      if (!spec) {
        spawnCache.set(zone, null);
        return null;
      }
      const s = siteAnalysis.unitScale;
      const g = siteAnalysis.groundBaseY;
      const t0 = performance.now();
      const center = spec.box.getCenter(new THREE.Vector3());
      const half = spec.box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      const hx = Math.max(half.x, 0.5 * s);
      const hz = Math.max(half.z, 0.5 * s);

      interface Cand {
        x: number;
        z: number;
        dM: number;
        boundaryR: number;
        r: number;
      }
      const cands: Cand[] = [];
      if (spec.perimeter) {
        for (const dM of spec.standoffsM) {
          const ex = hx + dM * s;
          const ez = hz + dM * s;
          const step = 3 * s;
          for (let zz = -ez; zz <= ez + 1e-9; zz += step) {
            cands.push({ x: center.x + ex, z: center.z + zz, dM, boundaryR: 0, r: Math.hypot(ex, zz) });
            cands.push({ x: center.x - ex, z: center.z + zz, dM, boundaryR: 0, r: Math.hypot(ex, zz) });
          }
          for (let xx = -ex + step; xx <= ex - step + 1e-9; xx += step) {
            cands.push({ x: center.x + xx, z: center.z + ez, dM, boundaryR: 0, r: Math.hypot(xx, ez) });
            cands.push({ x: center.x + xx, z: center.z - ez, dM, boundaryR: 0, r: Math.hypot(xx, ez) });
          }
        }
      }
      for (const dM of spec.perimeter ? [] : spec.standoffsM) {
        for (let k = 0; k < 24; k++) {
          const ang = (k / 24) * Math.PI * 2;
          const ux = Math.cos(ang);
          const uz = Math.sin(ang);
          const boundaryR = 1 / Math.max(Math.abs(ux) / hx, Math.abs(uz) / hz);
          const r = boundaryR + dM * s;
          if (r < 0.8 * s) continue;
          cands.push({ x: center.x + ux * r, z: center.z + uz * r, dM, boundaryR, r });
        }
      }
      cands.sort((a, b) => Math.abs(a.dM - spec.idealStandoffM) - Math.abs(b.dM - spec.idealStandoffM));

      let best: (ZoneSpawn & { score: number }) | null = null;
      const topY = spec.ground ? g + 6 * s : spec.prefY + spec.yRange + 1 * s;
      const bottomY = spec.ground ? g - 3 * s : spec.prefY - spec.yRange;

      for (let i = 0; i < cands.length; i++) {
        if (performance.now() - t0 > 1800) break;
        const c = cands[i]!;
        const floors = castFloorsAt(c.x, c.z, topY, bottomY, s);
        if (floors.length === 0) continue;

        let candidateFloors = floors;
        if (spec.ground) {
          // Ground zones: only the floor closest to terrain level (never rooftops / decks)
          let nearest = floors[0]!;
          for (const fy of floors) {
            if (Math.abs(fy - g) < Math.abs(nearest - g)) nearest = fy;
          }
          candidateFloors = Math.abs(nearest - g) <= 2.5 * s ? [nearest] : [];
        }

        for (const fy of candidateFloors) {
          const openness = probeStandingSpot(c.x, fy, c.z, s);
          if (openness === null) continue;

          let score = openness * 2;
          score -= Math.abs(c.dM - spec.idealStandoffM) * 0.06;
          if (!spec.ground) score -= (Math.abs(fy - spec.prefY) / s) * 0.15;
          if (spec.zCentrality) score -= (Math.abs(c.z - center.z) / (2 * hz)) * spec.zCentrality;

          if (spec.faceCenter && c.dM > 0 && raycastTargets.wallTargets.length > 0) {
            // Penalise spots whose view of the equipment is blocked by another structure
            _spawnOrigin.set(c.x, fy + 1.6 * s, c.z);
            const losTx = spec.faceNearest ? Math.min(Math.max(c.x, spec.box.min.x), spec.box.max.x) : center.x;
            const losTz = spec.faceNearest ? Math.min(Math.max(c.z, spec.box.min.z), spec.box.max.z) : center.z;
            _spawnDir.set(losTx - c.x, 0, losTz - c.z).normalize();
            _spawnRay.set(_spawnOrigin, _spawnDir);
            _spawnRay.near = 0;
            _spawnRay.far = c.r;
            const los = _spawnRay.intersectObjects(raycastTargets.wallTargets, false);
            if (los.length > 0 && los[0]!.distance < c.dM * s - 0.8 * s) score -= 1.0;
          }

          if (!best || score > best.score) {
            const faceTx = spec.faceNearest ? Math.min(Math.max(c.x, spec.box.min.x), spec.box.max.x) : center.x;
            const faceTz = spec.faceNearest ? Math.min(Math.max(c.z, spec.box.min.z), spec.box.max.z) : center.z;
            const yaw = spec.faceCenter
              ? Math.atan2(-(faceTx - c.x), -(faceTz - c.z))
              : fallback.yaw;
            best = { x: c.x, y: fy, z: c.z, yaw, score };
          }
        }
        if (best && best.score >= 1.75) break;
      }

      const result: ZoneSpawn | null = best
        ? { x: best.x, y: best.y, z: best.z, yaw: best.yaw }
        : null;
      console.info(
        `[AURA-SPAWN] ${zone}:`,
        result
          ? {
              x: +result.x.toFixed(4),
              y: +result.y.toFixed(4),
              z: +result.z.toFixed(4),
              heightM: +((result.y - g) / s).toFixed(1),
              score: best ? +best.score.toFixed(2) : 0,
              ms: Math.round(performance.now() - t0),
            }
          : "no safe spot found, using preset",
      );
      spawnCache.set(zone, result);
      return result;
    };

    // ======================= VR spectator mirror: show the headset view on the PC screen =======================
    // The WebGL canvas is owned by the XR session while presenting, so the page itself shows nothing.
    // We render the scene once more from the exact head pose (same field of view as one eye) into an
    // off-screen target sized to the window, read it back asynchronously (no GPU stall) and paint it
    // 1:1 into a normal 2D canvas that overlays the page.
    let mirrorEnabled = true;
    let mirrorPending = false;
    let mirrorLastMs = 0;
    let mirrorIntervalMs = 70;
    let mirrorFrameDtAvg = 0.011;
    let mirrorW = 1280;
    let mirrorH = 720;
    let mirrorRT: THREE.WebGLRenderTarget | null = null;
    let mirrorBuf = new Uint8Array(mirrorW * mirrorH * 4);
    let mirrorImage: ImageData | null = null;
    const mirrorRig = new THREE.Group();
    mirrorRig.name = "AURA_VR_MirrorRig";
    scene.add(mirrorRig);
    const mirrorCam = new THREE.PerspectiveCamera(70, mirrorW / mirrorH, 0.1, 8000);
    mirrorRig.add(mirrorCam);
    const mirrorHeadQuat = new THREE.Quaternion();
    const mirrorHeadPos = new THREE.Vector3();

    if (getComputedStyle(container).position === "static") container.style.position = "relative";
    const mirrorCanvas = document.createElement("canvas");
    mirrorCanvas.width = mirrorW;
    mirrorCanvas.height = mirrorH;
    mirrorCanvas.setAttribute("aria-label", "Трансляция из VR-шлема");
    Object.assign(mirrorCanvas.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      objectFit: "contain",
      background: "#05080f",
      display: "none",
      pointerEvents: "none",
    });
    container.appendChild(mirrorCanvas);
    const mirrorCtx = mirrorCanvas.getContext("2d");
    const mirrorTmp = document.createElement("canvas");
    mirrorTmp.width = mirrorW;
    mirrorTmp.height = mirrorH;
    const mirrorTmpCtx = mirrorTmp.getContext("2d");

    // Off-screen targets skip tone mapping, so approximate the headset's ACES + exposure look with a LUT
    const mirrorLut = new Uint8Array(256);
    {
      const exposure = 1.5;
      for (let i = 0; i < 256; i++) {
        const c = i / 255;
        const lin = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        const x = lin * exposure;
        const aces = Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
        const out = aces <= 0.0031308 ? aces * 12.92 : 1.055 * Math.pow(aces, 1 / 2.4) - 0.055;
        mirrorLut[i] = Math.round(Math.min(1, Math.max(0, out)) * 255);
      }
    }

    /** Match the mirror resolution to the window so it is shown 1:1 (no up-scaling blur, no stretching). */
    const ensureMirrorSize = (targetH: number) => {
      const cw = container.clientWidth || 1280;
      const ch = container.clientHeight || 720;
      const w = Math.max(320, Math.min(2560, Math.round((targetH * (cw / ch)) / 2) * 2));
      if (w === mirrorW && targetH === mirrorH && mirrorRT) return;
      mirrorW = w;
      mirrorH = targetH;
      mirrorCanvas.width = mirrorW;
      mirrorCanvas.height = mirrorH;
      mirrorTmp.width = mirrorW;
      mirrorTmp.height = mirrorH;
      mirrorImage = mirrorTmpCtx ? mirrorTmpCtx.createImageData(mirrorW, mirrorH) : null;
      mirrorBuf = new Uint8Array(mirrorW * mirrorH * 4);
      mirrorRT?.dispose();
      mirrorRT = new THREE.WebGLRenderTarget(mirrorW, mirrorH, {
        depthBuffer: true,
        samples: 0,
        colorSpace: THREE.SRGBColorSpace,
      });
      mirrorCam.aspect = mirrorW / mirrorH;
      mirrorCam.updateProjectionMatrix();
    };

    const paintMirrorMessage = (text: string) => {
      if (!mirrorCtx) return;
      mirrorCtx.setTransform(1, 0, 0, 1, 0, 0);
      mirrorCtx.fillStyle = "#05080f";
      mirrorCtx.fillRect(0, 0, mirrorW, mirrorH);
      mirrorCtx.fillStyle = "#94a3b8";
      mirrorCtx.font = `bold ${Math.round(mirrorH / 28)}px sans-serif`;
      mirrorCtx.textAlign = "center";
      mirrorCtx.textBaseline = "middle";
      mirrorCtx.fillText(text, mirrorW / 2, mirrorH / 2);
    };

    const setMirrorVisible = (on: boolean) => {
      mirrorCanvas.style.display = on ? "block" : "none";
      if (on) paintMirrorMessage("Трансляция из VR-шлема…");
      mirrorPending = false;
    };

    const drawMirrorFrame = (rgba: Uint8Array) => {
      if (!mirrorCtx || !mirrorTmpCtx || !mirrorImage || mirrorCanvas.style.display === "none") return;
      if (rgba.length !== mirrorW * mirrorH * 4) return; // size changed while the readback was in flight
      const data = mirrorImage.data;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = mirrorLut[rgba[i]!]!;
        data[i + 1] = mirrorLut[rgba[i + 1]!]!;
        data[i + 2] = mirrorLut[rgba[i + 2]!]!;
        data[i + 3] = 255;
      }
      mirrorTmpCtx.putImageData(mirrorImage, 0, 0);
      mirrorCtx.setTransform(1, 0, 0, -1, 0, mirrorH); // readback is bottom-up
      mirrorCtx.drawImage(mirrorTmp, 0, 0);
      mirrorCtx.setTransform(1, 0, 0, 1, 0, 0);
      const fs = Math.max(12, Math.round(mirrorH / 48));
      mirrorCtx.font = `bold ${fs}px sans-serif`;
      const text = "● VR · трансляция из шлема";
      const tw = mirrorCtx.measureText(text).width;
      mirrorCtx.fillStyle = "rgba(5,8,15,0.6)";
      mirrorCtx.fillRect(fs * 0.6, mirrorH - fs * 2.4, tw + fs * 1.4, fs * 1.8);
      mirrorCtx.fillStyle = "#67e8f9";
      mirrorCtx.textAlign = "left";
      mirrorCtx.textBaseline = "middle";
      mirrorCtx.fillText(text, fs * 1.3, mirrorH - fs * 1.5);
    };

    /** Called at the end of an XR frame, after the headset render, to produce a spectator frame. */
    const renderMirrorFrame = (nowMs: number, frameDt: number, us: number) => {
      mirrorFrameDtAvg = mirrorFrameDtAvg * 0.9 + frameDt * 0.1;
      const slow = mirrorFrameDtAvg > 0.0125; // headset frames are getting late -> mirror lighter and rarer
      mirrorIntervalMs = slow ? 220 : 70;
      if (!mirrorEnabled || mirrorPending || !renderer.xr.isPresenting) return;
      if (nowMs - mirrorLastMs < mirrorIntervalMs) return;

      const xrCam = renderer.xr.getCamera();
      xrCam.getWorldPosition(mirrorHeadPos);
      if (mirrorHeadPos.lengthSq() === 0) return; // no head pose yet
      mirrorLastMs = nowMs;
      ensureMirrorSize(slow ? 540 : 720);
      if (!mirrorRT) return;

      // Exact head pose, and the same horizontal field of view as one eye of the headset
      xrCam.getWorldQuaternion(mirrorHeadQuat);
      let hFov = (100 * Math.PI) / 180;
      const eye = xrCam.cameras?.[0];
      if (eye) {
        const pe = eye.projectionMatrix.elements;
        if (pe[0] && Math.abs(pe[0]) > 1e-6) {
          hFov = Math.atan((1 - pe[8]!) / pe[0]) + Math.atan((1 + pe[8]!) / pe[0]);
        }
      }
      const vFov = 2 * Math.atan(Math.tan(hFov / 2) / mirrorCam.aspect);
      const vDeg = Math.min(100, Math.max(40, (vFov * 180) / Math.PI));
      if (Math.abs(mirrorCam.fov - vDeg) > 0.05) {
        mirrorCam.fov = vDeg;
        mirrorCam.updateProjectionMatrix();
      }
      mirrorRig.scale.setScalar(us);
      mirrorCam.position.copy(mirrorHeadPos).divideScalar(us);
      mirrorCam.quaternion.copy(mirrorHeadQuat);
      mirrorRig.updateMatrixWorld(true);

      const rt = mirrorRT;
      const prevTarget = renderer.getRenderTarget();
      const prevXrEnabled = renderer.xr.enabled;
      try {
        renderer.xr.enabled = false;
        renderer.setRenderTarget(rt);
        renderer.render(scene, mirrorCam);
        mirrorPending = true;
        renderer
          .readRenderTargetPixelsAsync(rt, 0, 0, mirrorW, mirrorH, mirrorBuf)
          .then((buf) => drawMirrorFrame(buf as Uint8Array))
          .catch((err) => {
            console.warn("[AURA-VR] Mirror readback failed:", err);
            mirrorEnabled = false;
            paintMirrorMessage("Трансляция недоступна");
          })
          .finally(() => {
            mirrorPending = false;
          });
      } finally {
        renderer.setRenderTarget(prevTarget);
        renderer.xr.enabled = prevXrEnabled;
      }
    };

    // ======================= VR: in-headset menu, teleport, point-size scaling =======================
    // In VR the camera rig is scaled by unitScale, so view-space distances are 1/unitScale times larger.
    // PointsMaterial (smoke / flames / water / foam / sparks) shrinks accordingly -> scale sizes back up.
    const applyVrPointScale = (vr: boolean) => {
      if (!siteAnalysis) return;
      const unit = siteAnalysis.unitScale;
      setVrPointSizeScale(vr ? 1 / unit : 1);
      scenarioGroup?.traverse((o) => {
        if (!(o instanceof THREE.Points)) return;
        const m = o.material;
        if (!(m instanceof THREE.PointsMaterial) || !m.sizeAttenuation) return;
        if (m.userData.vrManaged) return; // animated every frame by its rig (flames)
        if (m.userData.baseSize === undefined) m.userData.baseSize = m.size;
        const target = vr ? (m.userData.baseSize as number) / unit : (m.userData.baseSize as number);
        if (m.size !== target) m.size = target;
      });
    };

    const VR_MENU_ZONES: SiteZoneId[] = [
      "center_plaza",
      "reactor_1",
      "turbine_hall_1",
      "turbine_hall_2",
      "oru_switchyard",
      "cooling_towers",
      "kpp_exit",
    ];
    const VR_MENU_SCENARIOS: SiteScenarioId[] = ["plume", "puff", "shortTerm", "longTerm"];
    const VR_MENU_TOOLS: { id: HeldToolId; label: string }[] = [
      { id: "dosimeter", label: "Дозиметр" },
      { id: "extinguisher", label: "Огнетушитель" },
      { id: "hose", label: "Рукав" },
    ];
    const TOOL_LABELS: Record<HeldToolId, string> = {
      dosimeter: "Дозиметр",
      extinguisher: "Огнетушитель",
      hose: "Рукав",
    };
    const ZONE_COLORS: Record<string, string> = {
      normal: "#10b981",
      elevated: "#eab308",
      high: "#f97316",
      danger: "#ef4444",
    };
    const ZONE_STATUS: Record<string, string> = {
      normal: "НОРМА",
      elevated: "ПОВЫШЕН",
      high: "ВЫСОКИЙ",
      danger: "ОПАСНО",
    };

    // The VR HUD is ONE texture panel with three states: compact (always-on status strip + quick buttons),
    // full (status + scenarios + locations + controls) and hidden (tiny "HUD" pill).
    const HUD_PX_W = 1024;
    const HUD_PX_H = 780;
    type HudMode = "compact" | "full" | "hidden";
    const HUD_REGIONS: Record<HudMode, { w: number; h: number; ppm: number }> = {
      compact: { w: 1024, h: 204, ppm: 1.2 / 1024 },
      full: { w: 1024, h: 780, ppm: 1.8 / 1024 },
      hidden: { w: 232, h: 64, ppm: 1.2 / 1024 },
    };

    interface VrMenuButton {
      id: string;
      label: string;
      x: number;
      y: number;
      w: number;
      h: number;
      active: () => boolean;
      onClick: () => void;
    }
    let hudMode: HudMode = "compact";
    let vrMenuOpen = false; // true while the HUD is expanded to the full menu
    let hudShown = false;
    let hudPointing = false;
    let hudHoverId: string | null = null;
    let hudLastSig = "";
    let hudLastDrawMs = 0;
    let hudInit = false;
    let hudFollowing = false;
    let hudButtons: VrMenuButton[] = [];
    let hudRegionW: number = HUD_REGIONS.compact.w;
    let hudRegionH: number = HUD_REGIONS.compact.h;

    const menuCanvas = document.createElement("canvas");
    menuCanvas.width = HUD_PX_W;
    menuCanvas.height = HUD_PX_H;
    const menuCtx = menuCanvas.getContext("2d");
    const menuTexture = new THREE.CanvasTexture(menuCanvas);
    menuTexture.colorSpace = THREE.SRGBColorSpace;
    const hudGeo = new THREE.PlaneGeometry(1, 1);
    hudGeo.translate(0.5, -0.5, 0); // origin = top-left corner, so scaling keeps the top edge fixed
    const menuMesh = new THREE.Mesh(
      hudGeo,
      new THREE.MeshBasicMaterial({
        map: menuTexture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        side: THREE.DoubleSide,
      }),
    );
    menuMesh.renderOrder = 1000;
    const hudPivot = new THREE.Group();
    hudPivot.name = "AURA_VR_HUD";
    hudPivot.visible = false;
    hudPivot.add(menuMesh);
    cameraRig.add(hudPivot);

    const laserGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -3),
    ]);
    const makeLaser = () => {
      const l = new THREE.Line(
        laserGeo,
        new THREE.LineBasicMaterial({
          color: 0x22d3ee,
          transparent: true,
          opacity: 0.95,
          depthTest: false,
          fog: false,
        }),
      );
      l.renderOrder = 1001;
      l.visible = false;
      l.frustumCulled = false;
      return l;
    };
    const laser0 = makeLaser();
    const laser1 = makeLaser();
    controller0.add(laser0);
    controller1.add(laser1);

    const menuRaycaster = new THREE.Raycaster();
    const _mO = new THREE.Vector3();
    const _mD = new THREE.Vector3();
    const _mHead = new THREE.Vector3();
    const _mTarget = new THREE.Vector3();
    const _mTmp = new THREE.Vector3();
    const _hudWorld = new THREE.Vector3();

    const applyHudRegion = () => {
      const r = HUD_REGIONS[hudMode];
      hudRegionW = r.w;
      hudRegionH = r.h;
      menuTexture.repeat.set(r.w / HUD_PX_W, r.h / HUD_PX_H);
      menuTexture.offset.set(0, 1 - r.h / HUD_PX_H);
      const wM = r.w * r.ppm;
      const hM = r.h * r.ppm;
      menuMesh.scale.set(wM, hM, 1);
      menuMesh.position.set(-wM / 2, hM / 2, 0); // centre the panel on the pivot
    };

    const goToTruck = () => {
      if (!siteAnalysis || !truckRig) return;
      const us = siteAnalysis.unitScale;
      const cabX = truckPos.x + Math.sin(truckYaw) * 2.5 * us;
      const cabZ = truckPos.z + Math.cos(truckYaw) * 2.5 * us;
      const px = cabX + Math.cos(truckYaw) * 3.2 * us;
      const pz = cabZ - Math.sin(truckYaw) * 3.2 * us;
      const py = sampleSurfaceY(px, pz, raycastTargets.walkableSurfaceTargets, truckPos.y, truckPos.y + 1.0 * us);
      playerPos.set(px, py, pz);
      playerYaw = Math.atan2(-(cabX - px), -(cabZ - pz));
      vrYawOffset = playerYaw;
      playerPitch = -0.05;
      playerVelY = 0;
      playerGrounded = true;
      lastGroundRayX = Number.NaN;
      lastGroundRayZ = Number.NaN;
      if (controlModeRef.current !== "first_person") onControlModeChangeRef.current("first_person");
      notify("Вы у пожарной машины · левый курок (E) — сесть в кабину");
    };

    const buildHudButtons = (): VrMenuButton[] => {
      const out: VrMenuButton[] = [];
      const pad = 24;
      const gap = 12;
      type Item = Omit<VrMenuButton, "x" | "y" | "w" | "h">;
      const row = (y: number, h: number, items: Item[], cols = items.length) => {
        const w = (HUD_PX_W - pad * 2 - gap * (cols - 1)) / cols;
        items.forEach((it, i) => out.push({ ...it, x: pad + i * (w + gap), y, w, h }));
      };
      const sirenItem: Item = {
        id: "siren",
        label: "Сирена",
        active: () => sirenActiveRef.current,
        onClick: () => onToggleSirenRef.current(),
      };
      const mchsItem: Item = {
        id: "mchs",
        label: "МЧС",
        active: () => mchsActiveRef.current,
        onClick: () => {
          if (onToggleMchsRef.current) onToggleMchsRef.current();
          else onActivateMchsRef.current?.();
        },
      };

      if (hudMode === "hidden") {
        out.push({
          id: "hud:show",
          label: "HUD ▸",
          x: 0,
          y: 0,
          w: 232,
          h: 64,
          active: () => false,
          onClick: () => closeVrMenu(),
        });
        return out;
      }

      if (hudMode === "compact") {
        row(
          150,
          42,
          [
            { id: "hud:menu", label: "Меню ▲", active: () => false, onClick: () => openVrMenu() },
            sirenItem,
            mchsItem,
            { id: "hud:hide", label: "Скрыть HUD", active: () => false, onClick: () => hideHud() },
          ],
          4,
        );
        return out;
      }

      // ---- full menu ----
      out.push({
        id: "hud:collapse",
        label: "Свернуть ▼",
        x: 690,
        y: 16,
        w: 170,
        h: 46,
        active: () => false,
        onClick: () => closeVrMenu(),
      });
      out.push({
        id: "hud:hide",
        label: "Скрыть",
        x: 872,
        y: 16,
        w: 128,
        h: 46,
        active: () => false,
        onClick: () => hideHud(),
      });

      const jumpZone = (z: SiteZoneId) => {
        if (onJumpZoneRef.current) onJumpZoneRef.current(z);
        else applyZoneCamera(z, true);
        // Modal.handleJumpZone may switch to orbit; keep walking mode inside the headset
        onControlModeChangeRef.current("first_person");
        closeVrMenu();
      };
      const sprayToggle = (kind: "water" | "foam") => {
        hoseUnlockedFromTruck = true;
        onActivateMchsRef.current?.();
        if (controlModeRef.current === "fire_truck") {
          onWaterSprayChangeRef.current?.(!waterSprayManualRef.current);
          return;
        }
        if (kind === "water") {
          onFoamSprayChangeRef.current?.(false);
          onHeldToolChangeRef.current("hose");
          onWaterSprayChangeRef.current?.(!waterSprayManualRef.current);
        } else {
          onWaterSprayChangeRef.current?.(false);
          onHeldToolChangeRef.current("extinguisher");
          onFoamSprayChangeRef.current?.(!foamSprayManualRef.current);
        }
        if (controlModeRef.current === "orbit") onControlModeChangeRef.current("first_person");
      };

      row(
        118,
        62,
        VR_MENU_SCENARIOS.map((id) => ({
          id: `sc:${id}`,
          label: SCENARIO_LABELS[id],
          active: () => scenarioIdRef.current === id,
          onClick: () => {
            onSelectScenarioRef.current?.(id);
            closeVrMenu();
          },
        })),
      );
      const zoneItem = (z: SiteZoneId): Item => ({
        id: `zone:${z}`,
        label: SITE_ZONE_LABELS[z],
        active: () => activeZoneRef.current === z,
        onClick: () => jumpZone(z),
      });
      row(236, 62, VR_MENU_ZONES.slice(0, 4).map(zoneItem), 4);
      row(310, 62, VR_MENU_ZONES.slice(4).map(zoneItem), 4);

      row(
        428,
        62,
        [
          sirenItem,
          mchsItem,
          ...VR_MENU_TOOLS.map(
            (t): Item => ({
              id: `tool:${t.id}`,
              label: t.label,
              active: () => heldToolRef.current === t.id,
              onClick: () => {
                onHeldToolChangeRef.current(t.id);
                if (t.id !== "dosimeter") onActivateMchsRef.current?.();
              },
            }),
          ),
        ],
        5,
      );
      row(
        502,
        62,
        [
          {
            id: "water",
            label: "Вода",
            active: () => waterSprayManualRef.current,
            onClick: () => sprayToggle("water"),
          },
          {
            id: "foam",
            label: "Пена",
            active: () => foamSprayManualRef.current,
            onClick: () => sprayToggle("foam"),
          },
          {
            id: "section",
            label: "Разрез",
            active: () => sectionModeRef.current !== "off",
            onClick: () => onToggleSectionRef.current?.(),
          },
          {
            id: "truck",
            label: "К машине",
            active: () => false,
            onClick: () => {
              goToTruck();
              closeVrMenu();
            },
          },
          {
            id: "reset",
            label: "Сброс",
            active: () => false,
            onClick: () => {
              onResetScenarioRef.current?.();
              closeVrMenu();
            },
          },
        ],
        5,
      );
      row(
        582,
        56,
        [
          {
            id: "rescue",
            label: "Выбраться (застряли)",
            active: () => false,
            onClick: () => {
              rescuePlayer("manual");
              closeVrMenu();
            },
          },
          {
            id: "mirror",
            label: "Трансляция на ПК",
            active: () => mirrorEnabled,
            onClick: () => {
              mirrorEnabled = !mirrorEnabled;
              setMirrorVisible(mirrorEnabled);
            },
          },
          { id: "close", label: "Свернуть HUD", active: () => false, onClick: () => closeVrMenu() },
        ],
        3,
      );
      return out;
    };

    const hudNoticeText = (): string => {
      if (latestVrNotice && performance.now() - latestVrNoticeAt < 9000) return latestVrNotice;
      return latestHudSnapshot?.contextActionLabel ?? "";
    };

    const hudStats = () => {
      const snap = latestHudSnapshot;
      const cls = snap?.dosimeter.zoneClassification ?? "normal";
      const dose = snap?.dosimeter.doseRateMicroSvH ?? 0.14;
      const doseText = dose >= 1000 ? `${(dose / 1000).toFixed(2)} мЗв/ч` : `${dose.toFixed(2)} мкЗв/ч`;
      const tool = snap?.heldTool ?? heldToolRef.current;
      const hose =
        snap && tool === "hose" && snap.hoseConnected ? ` ${snap.hoseLengthMeters} м` : "";
      return {
        cls,
        color: ZONE_COLORS[cls] ?? "#10b981",
        status: ZONE_STATUS[cls] ?? "НОРМА",
        doseText,
        wind: `Ветер ${Math.round(windDirRef.current)}° · ${windSpeedRef.current} м/с`,
        fire: snap
          ? `Тушение ${snap.extinguishProgressPct}% · очагов ${snap.activeFires}`
          : "Тушение —",
        evac: snap ? `Эвакуация ${snap.evacuatedNpcs}/${snap.totalNpcs}` : "Эвакуация —",
        tool: `${TOOL_LABELS[tool]}${hose}`,
        siren: sirenActiveRef.current ? "Сирена ВКЛ" : "Сирена выкл",
        hint: hudNoticeText(),
      };
    };

    const drawHud = () => {
      const ctx = menuCtx;
      if (!ctx) return;
      const W = HUD_PX_W;
      const H = HUD_PX_H;
      const st = hudStats();
      const rr = (x: number, y: number, w: number, h: number, r: number) => {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      };
      const label = (text: string, cx: number, cy: number, maxW: number, color: string) => {
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "bold 23px sans-serif";
        if (ctx.measureText(text).width <= maxW) {
          ctx.fillText(text, cx, cy);
          return;
        }
        ctx.font = "bold 19px sans-serif";
        if (ctx.measureText(text).width <= maxW || !text.includes(" ")) {
          ctx.fillText(text, cx, cy, maxW);
          return;
        }
        const words = text.split(" ");
        let best = 1;
        let bestDiff = Number.POSITIVE_INFINITY;
        for (let i = 1; i < words.length; i++) {
          const a = words.slice(0, i).join(" ").length;
          const b = words.slice(i).join(" ").length;
          if (Math.abs(a - b) < bestDiff) {
            bestDiff = Math.abs(a - b);
            best = i;
          }
        }
        ctx.fillText(words.slice(0, best).join(" "), cx, cy - 12, maxW);
        ctx.fillText(words.slice(best).join(" "), cx, cy + 12, maxW);
      };
      const drawButtons = () => {
        for (const b of hudButtons) {
          const hov = b.id === hudHoverId;
          const act = b.active();
          rr(b.x, b.y, b.w, b.h, 14);
          ctx.fillStyle = hov ? "#0e7490" : act ? "#155e75" : "#1e293b";
          ctx.fill();
          ctx.lineWidth = act ? 3.5 : 1.5;
          ctx.strokeStyle = hov ? "#67e8f9" : act ? "#22d3ee" : "#475569";
          ctx.stroke();
          label(b.label, b.x + b.w / 2, b.y + b.h / 2, b.w - 16, act || hov ? "#ecfeff" : "#cbd5e1");
        }
      };

      ctx.clearRect(0, 0, W, H);

      if (hudMode === "hidden") {
        rr(2, 2, 228, 60, 16);
        ctx.fillStyle = "rgba(8,14,26,0.9)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = st.color;
        ctx.stroke();
        drawButtons();
        menuTexture.needsUpdate = true;
        return;
      }

      const regionH = hudMode === "compact" ? 204 : H;
      rr(4, 4, W - 8, regionH - 8, hudMode === "compact" ? 24 : 28);
      ctx.fillStyle = hudMode === "compact" ? "rgba(8,14,26,0.9)" : "rgba(8,14,26,0.95)";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = hudMode === "compact" ? st.color : "rgba(34,211,238,0.75)";
      ctx.stroke();
      ctx.textBaseline = "middle";

      if (hudMode === "compact") {
        ctx.textAlign = "left";
        ctx.fillStyle = "#64748b";
        ctx.font = "bold 14px sans-serif";
        ctx.fillText("ДОЗА", 28, 24);
        ctx.fillStyle = st.color;
        ctx.font = "bold 40px sans-serif";
        ctx.fillText(st.doseText, 28, 62);
        const doseW = ctx.measureText(st.doseText).width;
        ctx.font = "bold 18px sans-serif";
        const chipW = ctx.measureText(st.status).width + 28;
        rr(28 + doseW + 18, 44, chipW, 34, 10);
        ctx.fillStyle = `${st.color}33`;
        ctx.fill();
        ctx.fillStyle = st.color;
        ctx.fillText(st.status, 28 + doseW + 32, 62);

        ctx.textAlign = "right";
        ctx.font = "20px sans-serif";
        ctx.fillStyle = "#94a3b8";
        ctx.fillText(st.wind, W - 28, 38);
        ctx.fillStyle = "#cbd5e1";
        ctx.fillText(st.fire, W - 28, 68);

        ctx.textAlign = "left";
        ctx.font = "19px sans-serif";
        ctx.fillStyle = "#cbd5e1";
        ctx.fillText(`${st.tool}  ·  ${st.evac}  ·  ${st.siren}`, 28, 104, W - 56);
        ctx.font = "18px sans-serif";
        ctx.fillStyle = "#fbbf24";
        ctx.fillText(st.hint, 28, 130, W - 56);
        drawButtons();
        menuTexture.needsUpdate = true;
        return;
      }

      // ---- full menu ----
      ctx.textAlign = "left";
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "bold 34px sans-serif";
      ctx.fillText("AURA · VR-меню", 30, 40);
      ctx.fillStyle = st.color;
      ctx.font = "bold 18px sans-serif";
      ctx.fillText(`${st.doseText} · ${st.status}`, 30, 78, 320);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "16px sans-serif";
      ctx.fillText(`${st.wind} · ${st.fire} · ${st.evac}`, 330, 78, 360);
      ctx.fillStyle = "#38bdf8";
      ctx.font = "bold 18px sans-serif";
      ctx.fillText("СЦЕНАРИИ", 30, 104);
      ctx.fillText("ЛОКАЦИИ", 30, 218);
      ctx.fillText("УПРАВЛЕНИЕ", 30, 410);
      drawButtons();
      ctx.textAlign = "center";
      ctx.fillStyle = "#94a3b8";
      ctx.font = "17px sans-serif";
      ctx.fillText(
        "Левый курок — действие (E) · Правый курок — струя · Грип (зажать) — телепорт",
        W / 2,
        674,
      );
      ctx.fillText("Кнопка меню — свернуть/развернуть · Указывайте лучом, нажмите курок", W / 2, 704);
      menuTexture.needsUpdate = true;
    };

    const setHudMode = (mode: HudMode) => {
      hudMode = mode;
      vrMenuOpen = mode === "full";
      hudInit = false; // re-place in front of the player
      hudFollowing = false;
      applyHudRegion();
      hudButtons = buildHudButtons();
      hudLastSig = "";
      hudHoverId = null;
      if (mode !== "full") {
        laser0.visible = false;
        laser1.visible = false;
      }
    };
    const openVrMenu = () => {
      if (!renderer.xr.isPresenting) return;
      setHudMode("full");
    };
    const closeVrMenu = () => setHudMode("compact");
    const hideHud = () => setHudMode("hidden");
    const showVrHud = () => {
      hudShown = true;
      hudPivot.visible = true;
      setHudMode("compact");
    };
    const hideVrHud = () => {
      hudShown = false;
      hudPivot.visible = false;
      hudPointing = false;
      hudHoverId = null;
      vrMenuOpen = false;
      laser0.visible = false;
      laser1.visible = false;
    };

    const placeHud = (dtSec: number) => {
      const xrCam = renderer.xr.getCamera();
      xrCam.getWorldPosition(_mHead);
      if (_mHead.lengthSq() === 0) return;
      xrCam.getWorldDirection(_mD);
      _mD.y = 0;
      if (_mD.lengthSq() < 1e-6) _mD.set(0, 0, -1);
      _mD.normalize();
      const k = cameraRig.scale.x || 1;
      const dist = (hudMode === "full" ? 1.5 : 1.25) * k;
      const vOff = (hudMode === "full" ? -0.05 : hudMode === "compact" ? -0.5 : -0.42) * k;
      _mTarget.copy(_mHead).addScaledVector(_mD, dist);
      _mTarget.y = _mHead.y + vOff;
      if (!hudInit) {
        _hudWorld.copy(_mTarget);
        hudInit = true;
        hudFollowing = false;
      } else {
        // Lazy follow: stay put while the player looks around / points at the HUD, glide back when it drifts away
        _mTmp.copy(_hudWorld).sub(_mHead);
        _mTmp.y = 0;
        const horiz = _mTmp.length();
        if (horiz > 1e-6) _mTmp.divideScalar(horiz);
        else _mTmp.copy(_mD);
        const ang = Math.acos(Math.min(1, Math.max(-1, _mTmp.dot(_mD))));
        if (!hudPointing) {
          if (ang > 0.6 || Math.abs(horiz - dist) > 0.5 * k) hudFollowing = true;
          else if (ang < 0.08 && Math.abs(horiz - dist) < 0.05 * k) hudFollowing = false;
        }
        if (hudFollowing && !hudPointing) {
          _hudWorld.lerp(_mTarget, 1 - Math.exp(-dtSec * 3));
        }
        _hudWorld.y += (_mTarget.y - _hudWorld.y) * (1 - Math.exp(-dtSec * 2));
      }
      hudPivot.position.copy(cameraRig.worldToLocal(_mTmp.copy(_hudWorld)));
      hudPivot.lookAt(_mHead.x, _hudWorld.y, _mHead.z);
    };

    const updateVrMenu = (dtSec: number, sel0Edge: boolean, sel1Edge: boolean) => {
      if (!hudShown) return;
      placeHud(dtSec);
      let hover: string | null = null;
      let pointing = false;
      let clickedNow = false;
      const k = cameraRig.scale.x || 1;
      const ctrls: [THREE.Object3D, THREE.Line, boolean][] = [
        [controller0, laser0, sel0Edge],
        [controller1, laser1, sel1Edge],
      ];
      for (const [ctrl, laser, clicked] of ctrls) {
        ctrl.getWorldPosition(_mO);
        ctrl.getWorldDirection(_mD).negate();
        menuRaycaster.set(_mO, _mD);
        const hit = menuRaycaster.intersectObject(menuMesh, false)[0];
        if (hit && hit.uv && hit.distance / k < 4) {
          pointing = true;
          laser.visible = true;
          laser.scale.z = Math.max(0.05, hit.distance / k / 3);
          const px = hit.uv.x * hudRegionW;
          const py = (1 - hit.uv.y) * hudRegionH;
          const btn = hudButtons.find(
            (b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h,
          );
          if (btn) {
            hover = btn.id;
            if (clicked) {
              clickedNow = true;
              btn.onClick();
              hudPointing = pointing;
              return;
            }
          }
        } else {
          laser.visible = hudMode === "full";
          laser.scale.z = 1;
        }
      }
      hudPointing = pointing;
      const hoverChanged = hover !== hudHoverId;
      hudHoverId = hover;
      const st = latestHudSnapshot;
      const sig = [
        hudMode,
        hover,
        scenarioIdRef.current,
        activeZoneRef.current,
        sirenActiveRef.current,
        mchsActiveRef.current,
        heldToolRef.current,
        waterSprayManualRef.current,
        foamSprayManualRef.current,
        sectionModeRef.current,
        mirrorEnabled,
        st ? st.dosimeter.doseRateMicroSvH.toFixed(2) : "",
        st?.dosimeter.zoneClassification,
        st?.extinguishProgressPct,
        st?.activeFires,
        st?.evacuatedNpcs,
        st?.hoseLengthMeters,
        st?.hoseConnected,
        Math.round(windDirRef.current),
        windSpeedRef.current,
        hudNoticeText(),
      ].join("|");
      const now = performance.now();
      if (sig !== hudLastSig && (hoverChanged || clickedNow || now - hudLastDrawMs > 200)) {
        hudLastSig = sig;
        hudLastDrawMs = now;
        drawHud();
      }
    };

    // --- Teleport: hold a grip, aim the arc, release to jump ---
    let teleportHand: "left" | "right" | null = null;
    let teleportValid = false;
    let teleportSuppress = false;
    let teleportFrame = 0;
    const teleportTarget = new THREE.Vector3();
    const TELE_STEPS = 40;
    const teleArcPositions = new Float32Array((TELE_STEPS + 1) * 3);
    const teleArcGeo = new THREE.BufferGeometry();
    teleArcGeo.setAttribute("position", new THREE.BufferAttribute(teleArcPositions, 3));
    const teleArcMat = new THREE.LineBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      fog: false,
    });
    const teleArc = new THREE.Line(teleArcGeo, teleArcMat);
    teleArc.frustumCulled = false;
    teleArc.renderOrder = 1002;
    teleArc.visible = false;
    scene.add(teleArc);
    const teleMarkerMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const teleMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.46, 40).rotateX(-Math.PI / 2),
      teleMarkerMat,
    );
    teleMarker.renderOrder = 1002;
    teleMarker.visible = false;
    scene.add(teleMarker);
    const _tpO = new THREE.Vector3();
    const _tpD = new THREE.Vector3();

    const hideTeleportAim = () => {
      teleArc.visible = false;
      teleMarker.visible = false;
      teleportValid = false;
    };

    const updateTeleportAim = (ctrl: THREE.Object3D, us: number) => {
      ctrl.getWorldPosition(_tpO);
      ctrl.getWorldDirection(_tpD).negate();
      const v0 = 16 * us;
      const grav = 9.8 * us;
      const stepT = 0.075;
      const feetY = playerPos.y;
      let endIdx = TELE_STEPS;
      let landed = false;
      let lx = _tpO.x;
      let lz = _tpO.z;
      for (let i = 0; i <= TELE_STEPS; i++) {
        const t = i * stepT;
        const px = _tpO.x + _tpD.x * v0 * t;
        const py = _tpO.y + _tpD.y * v0 * t - 0.5 * grav * t * t;
        const pz = _tpO.z + _tpD.z * v0 * t;
        teleArcPositions[i * 3] = px;
        teleArcPositions[i * 3 + 1] = py;
        teleArcPositions[i * 3 + 2] = pz;
        lx = px;
        lz = pz;
        endIdx = i;
        if (i > 0 && py <= feetY) {
          landed = true;
          break;
        }
      }
      for (let j = endIdx + 1; j <= TELE_STEPS; j++) {
        teleArcPositions[j * 3] = teleArcPositions[endIdx * 3]!;
        teleArcPositions[j * 3 + 1] = teleArcPositions[endIdx * 3 + 1]!;
        teleArcPositions[j * 3 + 2] = teleArcPositions[endIdx * 3 + 2]!;
      }
      (teleArcGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      teleArcGeo.setDrawRange(0, endIdx + 1);

      let valid = false;
      let ty = feetY;
      const tooFar = Math.hypot(lx - playerPos.x, lz - playerPos.z) > 45 * us;
      if (landed && !tooFar) {
        const floors = castFloorsAt(lx, lz, feetY + 8 * us, feetY - 8 * us, us).sort(
          (a, b) => Math.abs(a - feetY) - Math.abs(b - feetY),
        );
        for (const fy of floors) {
          if (probeStandingSpot(lx, fy, lz, us) !== null) {
            valid = true;
            ty = fy;
            break;
          }
        }
      }
      teleportValid = valid;
      if (valid) teleportTarget.set(lx, ty, lz);
      const col = valid ? 0x34d399 : 0xf87171;
      teleArcMat.color.setHex(col);
      teleMarkerMat.color.setHex(col);
      teleMarker.position.set(lx, valid ? ty + 0.02 * us : feetY + 0.02 * us, lz);
      teleMarker.scale.setScalar(us);
      teleArc.visible = true;
      teleMarker.visible = landed;
    };

    const doTeleport = () => {
      playerPos.copy(teleportTarget);
      playerVelY = 0;
      playerGrounded = true;
      wasAirborne = false;
      lastGroundRayX = Number.NaN;
      lastGroundRayZ = Number.NaN;
      hideTeleportAim();
    };

    /** Teleports the player out of a pit / geometry to the most recent remembered safe standing spot. */
    const rescuePlayer = (reason: "manual" | "stuck" | "clipped" | "void" | "vr") => {
      if (!siteAnalysis) return;
      const s = siteAnalysis.unitScale;
      let target: SafeSpot | null = null;
      let targetIdx = -1;
      // 1) newest remembered spot clearly above us (we are in a pit)
      for (let i = safeSpots.length - 1; i >= 0; i--) {
        if (safeSpots[i]!.y >= playerPos.y + 1.5 * s) {
          target = safeSpots[i]!;
          targetIdx = i;
          break;
        }
      }
      // 2) otherwise newest spot at least 3 m away from here
      if (!target) {
        for (let i = safeSpots.length - 1; i >= 0; i--) {
          const sp = safeSpots[i]!;
          if ((sp.x - playerPos.x) ** 2 + (sp.z - playerPos.z) ** 2 > (3 * s) ** 2) {
            target = sp;
            targetIdx = i;
            break;
          }
        }
      }
      // 3) otherwise the oldest one we have
      if (!target && safeSpots.length > 0) {
        target = safeSpots[0]!;
        targetIdx = 0;
      }

      if (target) {
        playerPos.set(target.x, target.y, target.z);
        safeSpots.length = targetIdx + 1; // forget spots recorded after it (they lead back into the pit)
      } else {
        applyZoneCamera("center_plaza", true);
      }
      playerVelY = 0;
      playerGrounded = true;
      wasAirborne = false;
      pitLock = false;
      headBlocked = false;
      headBlockedTimer = 0;
      stuckTime = 0;
      stuckRefX = Number.NaN;
      lastGroundRayX = Number.NaN;
      lastGroundRayZ = Number.NaN;
      rescueCooldownUntil = performance.now() + 2000;
      notify(
        reason === "manual" || reason === "vr"
          ? "Вы перенесены на безопасное место"
          : "Вы застряли — возвращены на безопасное место",
      );
    };

    const applyZoneCamera = (zone: SiteZoneId, teleportWalkPlayer = false) => {
      if (!siteAnalysis) return;
      const s = siteAnalysis.unitScale;
      const preset = getZoneCameraTarget(zone, siteAnalysis);
      activeSceneMode = preset.sceneMode;

      if (genplanRoot) genplanRoot.visible = activeSceneMode === "genplan";
      if (scenarioGroup) scenarioGroup.visible = activeSceneMode === "genplan";
      if (cutawayRoot) cutawayRoot.visible = activeSceneMode === "cutaway";

      scene.fog = vrBrightLook
        ? null
        : new THREE.FogExp2(0x0c1422, activeSceneMode === "cutaway" ? 0.015 : 0.036);

      if (teleportWalkPlayer && activeSceneMode === "genplan") {
        const presetWp = preset.walkPosition;
        const found = findZoneSpawn(zone, {
          x: presetWp.x,
          y: presetWp.y,
          z: presetWp.z,
          yaw: presetWp.yaw,
        });
        if (found) {
          playerPos.set(found.x, found.y, found.z);
        } else {
          const safeY = sampleSurfaceY(
            presetWp.x,
            presetWp.z,
            raycastTargets.walkableSurfaceTargets,
            presetWp.y,
            presetWp.y + 0.9 * s,
          );
          playerPos.set(presetWp.x, safeY, presetWp.z);
        }
        const wp = { yaw: found ? found.yaw : presetWp.yaw };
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
      // The AC-40 always starts at the fire depot (CAD 201), regardless of the scenario
      const truckY = sampleSurfaceY(
        FIRE_DEPOT_TRUCK_SPAWN.x,
        FIRE_DEPOT_TRUCK_SPAWN.z,
        raycastTargets.groundTargets,
        g,
      );
      truckPos.set(FIRE_DEPOT_TRUCK_SPAWN.x, truckY, FIRE_DEPOT_TRUCK_SPAWN.z);
      truckYaw = FIRE_DEPOT_TRUCK_SPAWN.yaw;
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
      applyVrLook(false);
      hideVrHud();
      hideTeleportAim();
      applyVrPointScale(false);
      setMirrorVisible(false);
      if (truckRig && truckXrayOn) setTruckXray(truckRig.group, false);
      truckXrayOn = false;
      vrTransitionInProgress = false;
      xrSessionVisible = true;
      vrFirstFrameLogged = false;
      vrMissingPoseLogged = false;
      ctrl0Select = false;
      ctrl1Select = false;
      ctrl0Squeeze = false;
      ctrl1Squeeze = false;
      prevVrLeftTrigger = false;
      prevVrRightTrigger = false;
      prevVrMenuBtn = false;
      prevVrJump = false;
      prevMenuSel0 = false;
      prevMenuSel1 = false;
      vrBothGripsFired = false;
      vrBothGripsTimer = 0;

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
      notify(null);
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
      const attrs = ctx.getContextAttributes?.() as
        | (WebGLContextAttributes & { xrCompatible?: boolean })
        | null
        | undefined;
      if (attrs?.xrCompatible) {
        console.info("[AURA-VR] GL context already xrCompatible — skipping makeXRCompatible()");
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
        notify("Ожидание восстановления WebGL-контекста перед запуском VR");
        return;
      }

      if (!window.isSecureContext) {
        notify(
          "Для WebXR требуется HTTPS (откройте https://<IP-хоста>:3000 в браузере)",
        );
        return;
      }

      // Electron's own Chromium has no WebXR: hand the session over to Chrome/Edge app window right away
      const handOffToBrowser = (): boolean => {
        if (!isElectronEnv) return false;
        const bridge = (
          window as unknown as {
            __AURA_ELECTRON__?: { openExternalVr?: () => Promise<boolean> };
          }
        ).__AURA_ELECTRON__;
        if (typeof bridge?.openExternalVr !== "function") return false;
        bridge.openExternalVr().catch(() => {});
        notify(
          "Открыто окно Chrome/Edge с приложением (встроенный Electron не поддерживает VR). Откройте там сцену и нажмите «Войти в VR».",
        );
        return true;
      };

      if (!("xr" in navigator) || !navigator.xr) {
        if (handOffToBrowser()) return;
        notify(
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
          if (handOffToBrowser()) return;
          notify(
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
          optionalFeatures: ["local-floor"],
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
        renderer.xr.setFramebufferScaleFactor(0.75);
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
        // Force the classic XRWebGLLayer (baseLayer) path instead of XRProjectionLayer / XRWebGLBinding.
        // Chrome + SteamVR (OpenXR, HTC Vive) delivers no XR frames with projection layers on some setups,
        // which shows up as black screen / "page not responding" inside the headset.
        const xrWin = window as unknown as { XRWebGLBinding?: unknown };
        const savedXrBinding = xrWin.XRWebGLBinding;
        try {
          // Stub (not undefined): Three.js reads XRWebGLBinding.prototype directly. A stub without
          // createProjectionLayer makes it fall back to the classic XRWebGLLayer path.
          xrWin.XRWebGLBinding = function XRWebGLBindingStub() {
            /* intentionally empty */
          };
          let rsDesc: PropertyDescriptor | undefined;
          try {
            let proto: object | null = Object.getPrototypeOf(pendingSession);
            while (proto && !rsDesc) {
              rsDesc = Object.getOwnPropertyDescriptor(proto, "renderState");
              proto = Object.getPrototypeOf(proto);
            }
          } catch (protoErr) {
            console.warn("[AURA-VR] Could not inspect XRSession prototype:", protoErr);
          }
          const sessForState = pendingSession;
          if (rsDesc?.get) {
            Object.defineProperty(sessForState, "renderState", {
              configurable: true,
              get() {
                const real = rsDesc.get!.call(sessForState) as XRRenderState;
                return {
                  baseLayer: real.baseLayer,
                  depthNear: real.depthNear,
                  depthFar: real.depthFar,
                  inlineVerticalFieldOfView: real.inlineVerticalFieldOfView,
                  layers: undefined,
                };
              },
            });
          }
          await renderer.xr.setSession(pendingSession);
        } finally {
          xrWin.XRWebGLBinding = savedXrBinding;
        }
        applyVrLook(true);
        applyVrPointScale(true);
        setMirrorVisible(mirrorEnabled);
        showVrHud();

        // Raw probe: proves whether the runtime delivers XR frames at all (independent of Three.js).
        pendingSession.requestAnimationFrame((_t, frame) => {
          console.info("[AURA-VR] Raw XR frame probe fired", {
            hasFrame: Boolean(frame),
            threeLoopBound: vrFirstFrameLogged,
          });
        });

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
        notify(
          "VR активен · левый курок — действие (E) · правый курок — струя · грип (зажать) — телепорт · кнопка меню — меню",
        );

        // Watchdog: if the headset never receives a first frame, end the session cleanly
        // instead of leaving SteamVR on "page not responding".
        const watchedSession = activeXrSession;
        window.setTimeout(() => {
          if (disposed || activeXrSession !== watchedSession || vrFirstFrameLogged) return;
          console.error("[AURA-VR] No XR frame within 10s — ending session", {
            visibilityState: watchedSession?.visibilityState,
            hasBaseLayer: Boolean(watchedSession?.renderState?.baseLayer),
            layers: watchedSession?.renderState?.layers?.length ?? 0,
            glRenderer: (() => {
              const g = renderer.getContext();
              const ext = g.getExtension("WEBGL_debug_renderer_info");
              return ext ? String(g.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "n/a";
            })(),
          });
          notify(
            "Шлем не получил ни одного кадра. Проверьте, что SteamVR выбран как OpenXR Runtime и браузер использует ту же видеокарту, что и шлем.",
          );
          watchedSession?.end().catch(() => {});
        }, 10000);
      } catch (err) {
        console.error("[AURA-VR] Failed to enter VR:", err);
        applyVrLook(false);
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
          notify("Доступ к VR запрещён политикой или разрешениями браузера");
        } else if (/notsupported/i.test(`${errName} ${msg}`)) {
          notify(
            isElectronEnv
              ? "Движок Electron не поддерживает OpenXR-сессию. Используйте Chrome или Edge с запущенным SteamVR."
              : "OpenXR/SteamVR-сессия не поддерживается или шлем отключён (проверьте SteamVR и кабель/Link)",
          );
        } else if (/context|makexrcompatible/i.test(msg)) {
          notify(
            `GPU/WebGL не смог переключиться в XR-режим (${msg || errName}). Проверьте видеодрайвер и перезагрузите вкладку.`,
          );
        } else {
          notify(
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
      // While presenting, only render inside a real XRFrame. Stray window-rAF calls have no frame/pose
      // and would render into the XR framebuffer out of turn.
      if (renderer.xr.isPresenting && !renderer.xr.getFrame()) return;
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
        let vrMenuBtn = false;
        let vrJumpPressed = false;
        let vrLeftGrip = ctrl0Hand === "left" ? ctrl0Squeeze : ctrl1Squeeze;
        let vrRightGrip = ctrl0Hand === "left" ? ctrl1Squeeze : ctrl0Squeeze;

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
              const hasThumbstick = gp.axes.length >= 4;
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

              // One-time diagnostics so the real button layout of the controller is visible in the console
              for (let bi = 2; bi < gp.buttons.length; bi++) {
                if (!gp.buttons[bi]?.pressed) continue;
                const key = `${isLeft ? "L" : "R"}${bi}`;
                if (loggedVrButtons.has(key)) continue;
                loggedVrButtons.add(key);
                console.info("[AURA-VR] controller button pressed", {
                  hand: isLeft ? "left" : "right",
                  index: bi,
                  axes: gp.axes.length,
                  buttons: gp.buttons.length,
                });
              }

              if (isLeft) {
                vrMoveStrafe = primaryX;
                vrMoveForward = primaryY;
                if (gp.buttons[0]?.pressed) vrLeftTrigger = true;
                if (gp.buttons[1]?.pressed) vrLeftGrip = true;
              } else {
                vrTurnAxis = Math.abs(primaryX) > 0.2 ? -primaryX : 0;
                if (gp.buttons[0]?.pressed) vrGamepadTrigger = true;
                if (gp.buttons[1]?.pressed) vrRightGrip = true;
              }
              if (viveTrackpadCenterClick || (hasThumbstick && gp.buttons[3]?.pressed)) {
                vrJumpPressed = true;
              }
              // Menu: Vive "menu" button (top) / A, B, X, Y on thumbstick controllers
              const menuIndices = hasThumbstick ? [4, 5] : [3, 4, 5];
              for (const bi of menuIndices) {
                if (gp.buttons[bi]?.pressed) vrMenuBtn = true;
              }
            }
          }

          // Periodically re-scale point-sprite effects (smoke/flames/water) for the metre-based VR view space
          vrPointScaleAcc += dt;
          if (vrPointScaleAcc >= 1.0) {
            vrPointScaleAcc = 0;
            applyVrPointScale(true);
          }

          // --- Menu toggle: dedicated button, or hold both grips ~0.7 s as a fallback ---
          const bothGrips = vrLeftGrip && vrRightGrip;
          vrBothGripsTimer = bothGrips ? vrBothGripsTimer + dt : 0;
          let menuToggle = vrMenuBtn && !prevVrMenuBtn;
          if (bothGrips && vrBothGripsTimer >= 0.7 && !vrBothGripsFired) {
            vrBothGripsFired = true;
            menuToggle = true;
          }
          if (!bothGrips) vrBothGripsFired = false;
          prevVrMenuBtn = vrMenuBtn;
          if (menuToggle) {
            if (vrMenuOpen) closeVrMenu();
            else openVrMenu();
          }

          const sel0Edge = ctrl0Select && !prevMenuSel0;
          const sel1Edge = ctrl1Select && !prevMenuSel1;
          prevMenuSel0 = ctrl0Select;
          prevMenuSel1 = ctrl1Select;
          updateVrMenu(dt, sel0Edge, sel1Edge);
          const inputBlocked = vrMenuOpen || hudPointing;

          // --- Use / "E": left trigger (or right trigger while no spray tool is held) ---
          const rightTrigger = vrRightSelectEvent || vrGamepadTrigger;
          const useLeftEdge = vrLeftTrigger && !prevVrLeftTrigger;
          const useRightEdge = rightTrigger && !prevVrRightTrigger;
          if (
            !inputBlocked &&
            (useLeftEdge || (useRightEdge && currentTool === "dosimeter" && mode !== "fire_truck"))
          ) {
            handleContextActionE();
          }

          // --- Teleport: hold a grip to aim, release to jump (not inside the truck / while the menu is open) ---
          const gripHand: "left" | "right" | null = vrRightGrip ? "right" : vrLeftGrip ? "left" : null;
          if (bothGrips) {
            teleportSuppress = true;
            if (teleportHand || teleArc.visible) hideTeleportAim();
            teleportHand = null;
          } else if (!gripHand) {
            teleportSuppress = false;
          }
          const canTeleport = !inputBlocked && !teleportSuppress && mode !== "fire_truck";
          if (canTeleport && gripHand) {
            teleportHand = gripHand;
            teleportFrame++;
            if (teleportFrame % 4 === 1 || !teleArc.visible) {
              updateTeleportAim(
                gripHand === "left" ? leftVrCtrl : rightVrCtrl,
                siteAnalysis.unitScale,
              );
            }
          } else {
            if (teleportHand && !gripHand && teleportValid && canTeleport) {
              doTeleport();
            }
            if (teleportHand || teleArc.visible) hideTeleportAim();
            teleportHand = null;
            teleportFrame = 0;
          }

          if (
            vrJumpPressed &&
            !prevVrJump &&
            playerGrounded &&
            mode !== "fire_truck" &&
            !inputBlocked
          ) {
            playerVelY = 5.4 * siteAnalysis.unitScale;
            playerGrounded = false;
          }
          prevVrLeftTrigger = vrLeftTrigger;
          prevVrRightTrigger = rightTrigger;
          prevVrJump = vrJumpPressed;
        }
        const vrSprayTrigger =
          xrSessionVisible && !vrMenuOpen && !hudPointing && (vrRightSelectEvent || vrGamepadTrigger);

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
                notify("Очаг возгорания потушен");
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

            // --- Anti-trap: remember safe spots, detect deep falls, clipping and being stuck ---
            {
              // Fall tracking
              if (!playerGrounded) {
                if (!wasAirborne) {
                  wasAirborne = true;
                  fallStartY = playerPos.y;
                }
              } else if (wasAirborne) {
                wasAirborne = false;
                if (fallStartY - playerPos.y > 3 * s) {
                  pitLock = true;
                  pitLandX = playerPos.x;
                  pitLandZ = playerPos.z;
                  notify(
                    isVrPresenting
                      ? "Вы упали. Зажмите оба грипа на 1 с, чтобы выбраться"
                      : "Вы упали. Нажмите T, чтобы выбраться на безопасное место",
                  );
                }
              }
              if (
                pitLock &&
                Math.hypot(playerPos.x - pitLandX, playerPos.z - pitLandZ) > 15 * s
              ) {
                pitLock = false;
              }

              // Remember safe standing spots (open floor, not inside / under geometry)
              if (playerGrounded && !pitLock) {
                const lastSpot = safeSpots[safeSpots.length - 1];
                const farEnough =
                  !lastSpot ||
                  (playerPos.x - lastSpot.x) ** 2 + (playerPos.z - lastSpot.z) ** 2 >=
                    (2.5 * s) ** 2;
                if (farEnough && probeStandingSpot(playerPos.x, playerPos.y, playerPos.z, s) !== null) {
                  safeSpots.push({ x: playerPos.x, y: playerPos.y, z: playerPos.z });
                  if (safeSpots.length > 80) safeSpots.shift();
                }
              }

              // Head inside geometry (clipped into a texture)?
              headCheckAcc += dt;
              if (headCheckAcc >= 0.2) {
                headCheckAcc = 0;
                _spawnOrigin.set(playerPos.x, playerPos.y + 1.0 * s, playerPos.z);
                _spawnRay.set(_spawnOrigin, _UP);
                _spawnRay.near = 0;
                _spawnRay.far = 0.7 * s;
                headBlocked =
                  (raycastTargets.wallTargets.length > 0 &&
                    _spawnRay.intersectObjects(raycastTargets.wallTargets, false).length > 0) ||
                  (raycastTargets.groundTargets.length > 0 &&
                    _spawnRay.intersectObjects(raycastTargets.groundTargets, false).length > 0);
              }
              headBlockedTimer = headBlocked ? headBlockedTimer + dt : 0;

              // Pushing the stick but not getting anywhere?
              stuckAcc += dt;
              if (stuckAcc >= 0.5) {
                stuckAcc = 0;
                if (Number.isNaN(stuckRefX)) {
                  stuckRefX = playerPos.x;
                  stuckRefZ = playerPos.z;
                }
                const movedSq = (playerPos.x - stuckRefX) ** 2 + (playerPos.z - stuckRefZ) ** 2;
                stuckTime = isPlayerMoving && movedSq < (0.35 * s) ** 2 ? stuckTime + 0.5 : 0;
                stuckRefX = playerPos.x;
                stuckRefZ = playerPos.z;
              }

              const lastSafeY = safeSpots.length > 0 ? safeSpots[safeSpots.length - 1]!.y : g;
              const inPit = pitLock || playerPos.y < lastSafeY - 2.5 * s;
              if (performance.now() > rescueCooldownUntil) {
                if (playerPos.y < g - 6 * s) rescuePlayer("void");
                else if (headBlockedTimer > 1.2) rescuePlayer("clipped");
                else if (inPit && stuckTime >= 3) rescuePlayer("stuck");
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
              // Open-top driver seat: sit above the cab roof, slightly ahead of centre, so the road is visible
              const seatForward = 1.6 * s;
              cameraRig.position.set(
                truckPos.x + Math.sin(truckYaw) * seatForward,
                truckPos.y + 2.2 * s,
                truckPos.z + Math.cos(truckYaw) * seatForward,
              );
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
            const wantTruckXray = mode === "fire_truck" && isVrPresenting;
            if (wantTruckXray !== truckXrayOn) {
              setTruckXray(truckRig.group, wantTruckXray);
              truckXrayOn = wantTruckXray;
            }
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

            emitHud({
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
          if (isVrPresenting) {
            renderMirrorFrame(performance.now(), dt, siteAnalysis.unitScale);
          }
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
      mirrorRT?.dispose();
      if (mirrorCanvas.parentNode === container) container.removeChild(mirrorCanvas);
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
