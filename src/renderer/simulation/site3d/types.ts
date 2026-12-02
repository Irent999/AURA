import type * as THREE from "three";

export type SiteScenarioId = "plume" | "puff" | "shortTerm" | "longTerm";

export type ViewControlMode = "orbit" | "first_person" | "fire_truck";

export type HeldToolId = "dosimeter" | "extinguisher" | "hose";

export type SectionCutOrientation = "off" | "horizontal" | "vertical";

export type SiteZoneId =
  | "center_plaza"
  | "reactor_1"
  | "turbine_hall_1"
  | "turbine_hall_2"
  | "oru_switchyard"
  | "cooling_towers"
  | "kpp_exit"
  | "turbine_cutaway";

export type PlumeVisualBehavior = "continuous" | "puff" | "acute" | "chronic";

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface SiteBoundingBoxInfo {
  min: Vec3Tuple;
  max: Vec3Tuple;
  center: Vec3Tuple;
  size: Vec3Tuple;
}

export interface SiteAnchors {
  siteCenter: Vec3Tuple;
  playerSpawn: Vec3Tuple;
  fireTruckSpawn: Vec3Tuple;
  turbineHall1: Vec3Tuple;
  turbineHall2: Vec3Tuple;
  reactor1: Vec3Tuple;
  reactor2: Vec3Tuple;
  switchgear1: Vec3Tuple;
  switchgear2: Vec3Tuple;
  oruSwitchyard: Vec3Tuple;
  coolingTowers: Vec3Tuple;
  ventStack1: Vec3Tuple;
  kppExitMain: Vec3Tuple;
  kppExitWest: Vec3Tuple;
  cutawayCenter: Vec3Tuple;
  cutawaySize: Vec3Tuple;
  auxBuilding1: Vec3Tuple;
  auxBuilding2: Vec3Tuple;
  reactor1Bounds: SiteBoundingBoxInfo;
  reactor1CoreBounds: SiteBoundingBoxInfo;
  reactor2Bounds: SiteBoundingBoxInfo;
  turbine1Bounds: SiteBoundingBoxInfo;
  turbine2Bounds: SiteBoundingBoxInfo;
  ventStack1Bounds: SiteBoundingBoxInfo;
  oruBounds: SiteBoundingBoxInfo;
}

export interface SiteMetricsAnalysis {
  /** Scene units per 1 real-world meter (0.01 for 1:100 Blender export) */
  unitScale: number;
  /** Real meters per 1 scene unit (100 for 1:100 Blender export) */
  metersPerUnit: number;
  /** Real-world site dimensions in meters */
  siteWidthMeters: number;
  siteDepthMeters: number;
  maxBuildingHeightMeters: number;
  siteBounds: SiteBoundingBoxInfo;
  groundBaseY: number;
  anchors: SiteAnchors;
  excludedBackdropCount: number;
  coreMeshCount: number;
}

export interface FireHotspotSpec {
  id: string;
  label: string;
  position: Vec3Tuple;
  /** Optional vertical height offset in meters */
  elevationMeters?: number;
  /** Target CAD building prefix (e.g. "CAD 017", "CAD 080") for exact Raycaster Y-anchoring */
  targetCadPrefix?: string;
  /** Whether hotspot snaps via Raycaster onto roof/dome or sits inside compartment equipment */
  anchorMode?: "ground" | "roof" | "interior_exact";
  /** Radius in real meters */
  radiusMeters: number;
  /** Initial fire intensity 0..1 */
  intensity: number;
  /** Radiological source activity factor at this hotspot */
  radSourceWeight: number;
  /** Visual plume behavior for this hotspot */
  behavior: PlumeVisualBehavior;
  /** Marks reactor compartment explosion effect */
  isReactorExplosion?: boolean;
}

export interface EmergencyExitSpec {
  id: string;
  label: string;
  position: Vec3Tuple;
  facingYaw: number;
}

export interface NpcAgentSpec {
  id: string;
  role: string;
  spawn: Vec3Tuple;
  targetExitId: string;
  /** Speed in real meters per second */
  speedMetersPerSec: number;
  waypoints: Vec3Tuple[];
}

export interface RadiologicalSourceSpec {
  id: string;
  label: string;
  position: Vec3Tuple;
  /** Peak ambient dose equivalent rate H*(10) at 10 m in uSv/h */
  baseRateAt10mMicroSvH: number;
  /** If linked to a fire hotspot, extinguishing reduces smoke-borne dose fraction */
  linkedHotspotId?: string;
  /** Optional puff transport modulation for moving cloud scenarios */
  isPuffCloud?: boolean;
}

export interface SiteScenarioDefinition {
  id: SiteScenarioId;
  title: string;
  shortTitle: string;
  code: string;
  behavior: PlumeVisualBehavior;
  severity: "critical" | "high" | "elevated" | "chronic";
  summary: string;
  focusZone: SiteZoneId;
  playerSpawn: Vec3Tuple;
  fireTruckSpawn: Vec3Tuple;
  fireTruckYaw: number;
  hotspots: FireHotspotSpec[];
  exits: EmergencyExitSpec[];
  npcs: NpcAgentSpec[];
  radSources: RadiologicalSourceSpec[];
  contaminationOrigin?: Vec3Tuple;
  contaminationRadiusMeters?: number;
}

export interface DosimeterReading {
  /** Ambient dose equivalent rate H*(10) in microsieverts/hour */
  doseRateMicroSvH: number;
  /** Accumulated personal dose in microsieverts */
  accumulatedMicroSv: number;
  zoneClassification: "normal" | "elevated" | "high" | "danger";
  nearestSourceLabel: string;
  nearestSourceDistMeters: number;
}

export interface SimulationHudSnapshot {
  dosimeter: DosimeterReading;
  activeFires: number;
  totalFires: number;
  extinguishedFires: number;
  extinguishProgressPct: number;
  evacuatedNpcs: number;
  totalNpcs: number;
  sirenActive: boolean;
  truckHoseActive: boolean;
  handExtinguisherActive: boolean;
  hoseStreamActive: boolean;
  hoseAvailable: boolean;
  hoseConnected: boolean;
  hoseLengthMeters: number;
  nearTruck: boolean;
  nearTruckCab: boolean;
  nearTruckRear: boolean;
  contextActionLabel: string | null;
  heldTool: HeldToolId;
  controlMode: ViewControlMode;
  truckSpeedKmh: number;
  activeSceneMode: "genplan" | "cutaway";
  distanceToNearestFireMeters: number | null;
  vrSupported: boolean;
  vrActive: boolean;
  vrSecureContext: boolean;
  isGrounded: boolean;
  nearestFireLabel?: string | null;
  autoExtinguishing?: boolean;
}

export interface RaycastTargets {
  groundTargets: THREE.Object3D[];
  wallTargets: THREE.Object3D[];
  walkableSurfaceTargets: THREE.Object3D[];
  allSiteMeshes: THREE.Object3D[];
  buildingMeshes: Record<string, THREE.Object3D[]>;
}
