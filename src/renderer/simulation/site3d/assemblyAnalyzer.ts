import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  RaycastTargets,
  SiteAnchors,
  SiteBoundingBoxInfo,
  SiteMetricsAnalysis,
  Vec3Tuple,
} from "./types";

const ASSEMBLY_GLB_URL = "/assembly.glb";
const ASSEMBLY_LOCAL_API_URL = "/api/assembly-glb";
const ASSEMBLY_LFS_FALLBACK_URL =
  "https://media.githubusercontent.com/media/Irent999/AURA/main/public/assembly.glb";
const GLTF_BINARY_MAGIC = 0x46546c67; // "glTF" little-endian
const MIN_VALID_GLB_BYTES = 1024;
const HEADER_FETCH_TIMEOUT_MS = 12_000;

interface ElectronBridgeMeta {
  isElectron?: boolean;
  isPackaged?: boolean;
  resourcesPath?: string | null;
  assemblyStatus?: string;
  assemblySizeBytes?: number;
  assemblyFileUrl?: string | null;
}

function getElectronBridge(): ElectronBridgeMeta | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { __AURA_ELECTRON__?: ElectronBridgeMeta };
  return w.__AURA_ELECTRON__ ?? null;
}

export function isOfflineOrElectronRuntime(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.protocol === "file:") return true;
  if (getElectronBridge()?.isElectron) return true;
  if (typeof navigator !== "undefined" && navigator.userAgent.includes("Electron")) return true;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return false;
}

function getLocalAssemblyCandidates(): string[] {
  const bridge = getElectronBridge();
  const isFile = typeof window !== "undefined" && window.location.protocol === "file:";
  const candidates: string[] = [];

  if (isFile) {
    if (bridge?.assemblyFileUrl) candidates.push(bridge.assemblyFileUrl);
    candidates.push(
      "./assembly.glb",
      "../assembly.glb",
      "./public/assembly.glb",
      "../public/assembly.glb",
      "../Resources/assembly.glb",
      ASSEMBLY_GLB_URL,
    );
  } else {
    candidates.push(ASSEMBLY_GLB_URL, "./assembly.glb", ASSEMBLY_LOCAL_API_URL);
  }

  return Array.from(new Set(candidates));
}

let cachedGltfPromise: Promise<GLTF> | null = null;
let cachedGltf: GLTF | null = null;
let loggedLfsDiagnostic = false;

let activeSiteModalCount = 0;
const modalActiveListeners = new Set<(active: boolean) => void>();

export function setSiteModalActive(active: boolean): void {
  const prev = activeSiteModalCount > 0;
  activeSiteModalCount = Math.max(0, activeSiteModalCount + (active ? 1 : -1));
  const next = activeSiteModalCount > 0;
  if (prev !== next) {
    for (const cb of modalActiveListeners) cb(next);
  }
}

export function isSiteModalActive(): boolean {
  return activeSiteModalCount > 0;
}

export function subscribeSiteModalActive(cb: (active: boolean) => void): () => void {
  modalActiveListeners.add(cb);
  return () => {
    modalActiveListeners.delete(cb);
  };
}

export function getCachedAssemblyGltf(): GLTF | null {
  return cachedGltf;
}

class LFS_POINTER_ERROR extends Error {
  constructor(
    public readonly url: string,
    public readonly preview: string,
    public readonly byteLength: number,
  ) {
    super(`Git LFS pointer at ${url} (${byteLength} B)`);
  }
}

async function fetchValidGlbBuffer(
  url: string,
  headerTimeoutMs: number = HEADER_FETCH_TIMEOUT_MS,
): Promise<ArrayBuffer> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), headerTimeoutMs);
  let resp: Response;
  try {
    resp = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
  }

  const contentType = resp.headers.get("content-type") ?? "";

  if (resp.status === 409 && contentType.includes("application/json")) {
    const info = (await resp.json().catch(() => ({}))) as { size?: number; error?: string };
    if (info.error === "LFS_POINTER") {
      throw new LFS_POINTER_ERROR(
        url,
        "version https://git-lfs.github.com/spec/v1",
        info.size ?? 0,
      );
    }
  }

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} при загрузке ${url} (${contentType || "unknown"})`);
  }

  const buffer = await resp.arrayBuffer();
  if (buffer.byteLength < 12) {
    throw new LFS_POINTER_ERROR(url, `empty (${buffer.byteLength} B)`, buffer.byteLength);
  }

  const preview = new TextDecoder().decode(buffer.slice(0, 128)).trim();
  if (preview.startsWith("version https://git-lfs.github.com/spec/v1")) {
    throw new LFS_POINTER_ERROR(url, preview, buffer.byteLength);
  }

  if (buffer.byteLength < MIN_VALID_GLB_BYTES) {
    throw new LFS_POINTER_ERROR(url, preview, buffer.byteLength);
  }

  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic === GLTF_BINARY_MAGIC) {
    return buffer;
  }

  if (
    contentType.includes("text/html") ||
    preview.startsWith("<!DOCTYPE") ||
    preview.startsWith("<html") ||
    preview.startsWith("<")
  ) {
    throw new Error(
      `Сервер вернул HTML вместо 3D-модели (${url}). Проверьте наличие бинарного public/assembly.glb.`,
    );
  }

  throw new Error(`Некорректный формат файла модели по пути ${url}`);
}

export interface LoadAssemblyOptions {
  allowRemoteFallback?: boolean;
}

/**
 * Loads binary assembly.glb once and caches the parsed GLTF across both
 * the Leaflet mini-3D marker and the full interactive assembly modal.
 * Always prioritizes local files (localhost, file://, Electron resourcesPath)
 * and never blocks offline/Electron builds on external LFS downloads.
 */
export function loadAssemblyGltf(options?: LoadAssemblyOptions): Promise<GLTF> {
  if (cachedGltf) return Promise.resolve(cachedGltf);

  const allowRemote = options?.allowRemoteFallback ?? !isOfflineOrElectronRuntime();

  if (!cachedGltfPromise) {
    const loader = new GLTFLoader();
    cachedGltfPromise = (async () => {
      const localCandidates = getLocalAssemblyCandidates();
      let buffer: ArrayBuffer | null = null;
      let sawLfsPointer: LFS_POINTER_ERROR | null = null;
      let lastError: unknown = null;

      for (const candidate of localCandidates) {
        try {
          buffer = await fetchValidGlbBuffer(candidate, 10_000);
          break;
        } catch (err) {
          if (err instanceof LFS_POINTER_ERROR) {
            if (!sawLfsPointer) sawLfsPointer = err;
          } else {
            lastError = err;
          }
        }
      }

      if (!buffer && sawLfsPointer) {
        const diagnostic =
          `Локальный файл ${sawLfsPointer.url} является Git LFS pointer-заглушкой (${sawLfsPointer.byteLength} Б) ` +
          `вместо бинарной 3D-модели (~122 МБ). Выполните: "git lfs install && git lfs pull", ` +
          `проверьте размер public/assembly.glb и пересоберите проект (npm run build / npm run electron:build).`;

        if (!loggedLfsDiagnostic) {
          loggedLfsDiagnostic = true;
          console.warn(`[AURA-RAD] ${diagnostic}`);
        }

        if (allowRemote && !isOfflineOrElectronRuntime()) {
          try {
            buffer = await fetchValidGlbBuffer(ASSEMBLY_LFS_FALLBACK_URL, 10_000);
          } catch {
            throw new Error(diagnostic);
          }
        } else {
          throw new Error(diagnostic);
        }
      }

      if (!buffer) {
        throw lastError instanceof Error
          ? lastError
          : new Error(
              "Не найден локальный бинарный файл assembly.glb. Выполните git lfs pull и пересоберите приложение.",
            );
      }

      const gltf = await loader.parseAsync(buffer, "/");
      cachedGltf = gltf;
      return gltf;
    })().catch((err) => {
      cachedGltfPromise = null;
      throw err;
    });
  }
  return cachedGltfPromise;
}

const BACKDROP_EXACT_OR_SUBSTRINGS = [
  "Матовый фон фотостудии",
  "Студийный фон",
  "Дальний рельеф",
  "Рельеф · бесшовная",
  "Графитовый подмакетник",
  "Восточные сельхоз",
  "Западные сельхоз",
  "Южные сельхоз",
  "Северные сельхоз",
  "Подъездная дорога",
  "Железнодорожный подход",
  "Лесополоса",
  "Река",
  "Водохранилище",
  "VR_Start",
];

const BUILDING_PREFIXES = [
  "CAD 017",
  "CAD 019",
  "CAD 080",
  "CAD 124",
  "CAD 125",
  "CAD 169",
  "CAD 181",
  "CAD 183",
  "CAD 185",
  "CAD 503",
  "CAD 676",
  "CAD 1102",
];

const FIRE_TRUCK_PART_RE = /^CAD[\s_]+201[\s_·.]+03(7[3-9]|8\d|9[01])(?:[\s_·.]|$)/;

function normalizeCadName(name: string): string {
  return (name || "").replace(/_/g, " ");
}

export function isFireTruckPartName(name: string): boolean {
  return FIRE_TRUCK_PART_RE.test(name || "");
}

function isOuterBackdropName(name: string): boolean {
  if (!name) return false;
  const norm = normalizeCadName(name);
  return BACKDROP_EXACT_OR_SUBSTRINGS.some((pattern) => norm.includes(normalizeCadName(pattern)));
}

function isCadStructureName(name: string): boolean {
  return normalizeCadName(name).startsWith("CAD ");
}

function isGroundPadName(name: string): boolean {
  const norm = normalizeCadName(name);
  return (
    norm === "CAD 002" ||
    norm === "CAD 003" ||
    norm === "CAD 2282" ||
    norm.startsWith("CAD 002 ") ||
    norm.startsWith("CAD 003 ") ||
    norm.includes("Подъездная дорога") ||
    norm.includes("Графитовый подмакетник")
  );
}

function getPrimaryCadPrefix(obj: THREE.Object3D, stopAt: THREE.Object3D | null): string | null {
  let cur: THREE.Object3D | null = obj;
  let topmostPrefix: string | null = null;
  while (cur && cur !== stopAt) {
    if (cur.name) {
      const norm = normalizeCadName(cur.name);
      const match = norm.match(/^(CAD \d+)/);
      if (match) {
        topmostPrefix = match[1]!;
      }
    }
    cur = cur.parent;
  }
  return topmostPrefix;
}

function toBoundingBoxInfo(box: THREE.Box3): SiteBoundingBoxInfo {
  const c = box.getCenter(new THREE.Vector3());
  const sz = box.getSize(new THREE.Vector3());
  return {
    min: { x: box.min.x, y: box.min.y, z: box.min.z },
    max: { x: box.max.x, y: box.max.y, z: box.max.z },
    center: { x: c.x, y: c.y, z: c.z },
    size: { x: sz.x, y: sz.y, z: sz.z },
  };
}

function makeFallbackBox(
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
): SiteBoundingBoxInfo {
  return {
    min: { x: cx - sx / 2, y: cy, z: cz - sz / 2 },
    max: { x: cx + sx / 2, y: cy + sy, z: cz + sz / 2 },
    center: { x: cx, y: cy + sy / 2, z: cz },
    size: { x: sx, y: sy, z: sz },
  };
}

/**
 * Inspects the loaded assembly.glb scenes to derive exact unitScale (0.01 for 1:100 Genplan),
 * true NPP site bounds, ORU switchyard, reactor core, turbine halls, and vent stack bounds.
 */
export function analyzeAssemblySite(gltf: GLTF): SiteMetricsAnalysis {
  const genplanScene = gltf.scenes[1] ?? gltf.scene;
  const cutawayScene = gltf.scenes[0] ?? null;
  const metersScene = gltf.scenes[2] ?? null;

  genplanScene.updateMatrixWorld(true);

  let unitScale = 0.01;
  if (metersScene) {
    metersScene.updateMatrixWorld(true);
    let maxRootScale = 1;
    metersScene.traverse((obj) => {
      if (obj.scale.x > 10 && obj.scale.x < 1000) {
        maxRootScale = Math.max(maxRootScale, obj.scale.x);
      }
    });
    if (maxRootScale >= 50) {
      unitScale = 1 / maxRootScale;
    }
  }
  const metersPerUnit = 1 / unitScale;

  const cadBox = new THREE.Box3();
  const tempBox = new THREE.Box3();
  const tempSize = new THREE.Vector3();
  const tempCenter = new THREE.Vector3();

  let coreMeshCount = 0;
  let excludedBackdropCount = 0;
  let groundBaseY = 0.005;

  const findUnionBox = (prefix: string): SiteBoundingBoxInfo | null => {
    const unionBox = new THREE.Box3();
    genplanScene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (getPrimaryCadPrefix(obj, genplanScene) === prefix) {
        tempBox.setFromObject(obj);
        if (!tempBox.isEmpty()) {
          unionBox.union(tempBox);
        }
      }
    });
    return unionBox.isEmpty() ? null : toBoundingBoxInfo(unionBox);
  };

  const findFirstMeshCenter = (prefix: string): Vec3Tuple | null => {
    let found: Vec3Tuple | null = null;
    genplanScene.traverse((obj) => {
      if (found || !(obj instanceof THREE.Mesh)) return;
      if (getPrimaryCadPrefix(obj, genplanScene) === prefix) {
        tempBox.setFromObject(obj);
        if (!tempBox.isEmpty()) {
          tempBox.getCenter(tempCenter);
          found = { x: tempCenter.x, y: tempCenter.y, z: tempCenter.z };
        }
      }
    });
    return found;
  };

  genplanScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name || "";
    if (isOuterBackdropName(name) || isFireTruckPartName(name)) {
      if (isOuterBackdropName(name)) excludedBackdropCount++;
      return;
    }

    tempBox.setFromObject(obj);
    if (tempBox.isEmpty()) return;
    tempBox.getSize(tempSize);

    if (tempSize.x > 12 || tempSize.z > 12) {
      excludedBackdropCount++;
      return;
    }

    const norm = normalizeCadName(name);
    if (norm.startsWith("CAD 002") || norm.startsWith("CAD 003")) {
      groundBaseY = Math.max(groundBaseY, tempBox.max.y);
    }

    if (isCadStructureName(name)) {
      cadBox.union(tempBox);
      coreMeshCount++;
    }
  });

  if (cadBox.isEmpty()) {
    cadBox.set(new THREE.Vector3(-0.6, 0, -2.1), new THREE.Vector3(4.95, 1.12, 3.72));
  }

  const cadCenter = cadBox.getCenter(new THREE.Vector3());
  const cadSize = cadBox.getSize(new THREE.Vector3());

  const padCenter = findFirstMeshCenter("CAD 002") ?? {
    x: cadCenter.x,
    y: groundBaseY,
    z: cadCenter.z,
  };

  const reactor1Bounds =
    findUnionBox("CAD 017") ?? makeFallbackBox(0.028, 0, -1.406, 0.745, 1.11, 0.689);
  const reactor1CoreBounds =
    findUnionBox("CAD 019") ?? makeFallbackBox(0.0, 0.254, -1.406, 0.066, 0.191, 0.068);
  const turbine1Bounds =
    findUnionBox("CAD 080") ?? makeFallbackBox(0.005, 0, -0.357, 0.678, 0.544, 1.4);
  const reactor2Bounds =
    findUnionBox("CAD 124") ?? makeFallbackBox(1.926, 0, -1.401, 0.745, 1.11, 0.689);
  const turbine2Bounds =
    findUnionBox("CAD 125") ?? makeFallbackBox(1.91, 0, -0.357, 0.678, 0.544, 1.4);
  const ventStack1Bounds =
    findUnionBox("CAD 169") ?? makeFallbackBox(1.01, 0, -1.83, 0.2, 1.09, 0.2);
  const oruBounds = findUnionBox("CAD 1102") ?? makeFallbackBox(3.7, 0, 3.174, 2.5, 0.21, 1.0);

  const switchgear1 = findFirstMeshCenter("CAD 503") ?? { x: 0.623, y: groundBaseY, z: 0.01 };
  const switchgear2 = findFirstMeshCenter("CAD 676") ?? { x: 2.523, y: groundBaseY, z: 0.011 };
  const coolingTower1 = findFirstMeshCenter("CAD 177") ?? { x: 0.008, y: groundBaseY, z: 1.74 };
  const coolingTower2 = findFirstMeshCenter("CAD 173") ?? { x: 1.884, y: groundBaseY, z: 1.74 };
  const auxBuilding1 = findFirstMeshCenter("CAD 183") ?? { x: 0.027, y: groundBaseY, z: 0.977 };
  const auxBuilding2 = findFirstMeshCenter("CAD 181") ?? { x: 1.903, y: groundBaseY, z: 0.977 };

  const midUnitsX = (turbine1Bounds.center.x + turbine2Bounds.center.x) * 0.5;
  const siteCenter: Vec3Tuple = {
    x: padCenter.x,
    y: groundBaseY,
    z: padCenter.z,
  };

  let cutawayCenter: Vec3Tuple = { x: 0.005, y: 0.256, z: -0.358 };
  let cutawaySize: Vec3Tuple = { x: 0.678, y: 0.502, z: 1.4 };

  if (cutawayScene) {
    cutawayScene.updateMatrixWorld(true);
    const cutBox = new THREE.Box3();
    cutawayScene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (isOuterBackdropName(obj.name || "")) return;
      tempBox.setFromObject(obj);
      if (tempBox.isEmpty()) return;
      tempBox.getSize(tempSize);
      if (tempSize.x > 12 || tempSize.z > 12) return;
      cutBox.union(tempBox);
    });
    if (!cutBox.isEmpty()) {
      const cc = cutBox.getCenter(new THREE.Vector3());
      const cs = cutBox.getSize(new THREE.Vector3());
      cutawayCenter = { x: cc.x, y: cc.y, z: cc.z };
      cutawaySize = { x: cs.x, y: cs.y, z: cs.z };
    }
  }

  const anchors: SiteAnchors = {
    siteCenter,
    playerSpawn: { x: 0.88, y: groundBaseY, z: 0.42 },
    fireTruckSpawn: { x: 0.96, y: groundBaseY, z: 0.08 },
    turbineHall1: { x: turbine1Bounds.center.x, y: groundBaseY, z: turbine1Bounds.center.z },
    turbineHall2: { x: turbine2Bounds.center.x, y: groundBaseY, z: turbine2Bounds.center.z },
    reactor1: { x: reactor1Bounds.center.x, y: groundBaseY, z: reactor1Bounds.center.z },
    reactor2: { x: reactor2Bounds.center.x, y: groundBaseY, z: reactor2Bounds.center.z },
    switchgear1: { x: switchgear1.x, y: groundBaseY, z: switchgear1.z },
    switchgear2: { x: switchgear2.x, y: groundBaseY, z: switchgear2.z },
    oruSwitchyard: { x: oruBounds.center.x, y: groundBaseY, z: oruBounds.center.z },
    coolingTowers: {
      x: (coolingTower1.x + coolingTower2.x) * 0.5,
      y: groundBaseY,
      z: coolingTower1.z,
    },
    ventStack1: { x: ventStack1Bounds.center.x, y: groundBaseY, z: ventStack1Bounds.center.z },
    kppExitMain: { x: midUnitsX + 0.12, y: groundBaseY, z: 3.45 },
    kppExitWest: { x: -0.52, y: groundBaseY, z: 1.15 },
    cutawayCenter,
    cutawaySize,
    auxBuilding1: { x: auxBuilding1.x, y: groundBaseY, z: auxBuilding1.z },
    auxBuilding2: { x: auxBuilding2.x, y: groundBaseY, z: auxBuilding2.z },
    reactor1Bounds,
    reactor1CoreBounds,
    reactor2Bounds,
    turbine1Bounds,
    turbine2Bounds,
    ventStack1Bounds,
    oruBounds,
  };

  return {
    unitScale,
    metersPerUnit,
    siteWidthMeters: cadSize.x * metersPerUnit,
    siteDepthMeters: cadSize.z * metersPerUnit,
    maxBuildingHeightMeters: cadSize.y * metersPerUnit,
    siteBounds: toBoundingBoxInfo(cadBox),
    groundBaseY,
    anchors,
    excludedBackdropCount,
    coreMeshCount,
  };
}

/**
 * Prepares the full Genplan scene clone for the interactive modal:
 * - hides studio backdrops
 * - isolates clippableMaterials (DoubleSide + clipShadows) for whole-site & 2-part split sections
 * - collects groundTargets, wallTargets, walkableSurfaceTargets (including interior reactor & turbine decks),
 *   and buildingMeshes buckets for exact Raycaster hotspot Y-anchoring.
 */
export function buildFullGenplanInstance(
  gltf: GLTF,
  analysis: SiteMetricsAnalysis,
): {
  root: THREE.Group;
  raycastTargets: RaycastTargets;
  clippableMaterials: THREE.Material[];
} {
  const sourceScene = gltf.scenes[1] ?? gltf.scene;
  const root = sourceScene.clone(true) as THREE.Group;
  root.name = "AURA_NPP_Genplan_Root";

  const groundTargets: THREE.Object3D[] = [];
  const wallTargets: THREE.Object3D[] = [];
  const walkableSurfaceTargets: THREE.Object3D[] = [];
  const allSiteMeshes: THREE.Object3D[] = [];
  const buildingMeshes: Record<string, THREE.Object3D[]> = {};
  for (const prefix of BUILDING_PREFIXES) {
    buildingMeshes[prefix] = [];
  }

  const clippableMaterialsSet = new Set<THREE.Material>();
  const box = new THREE.Box3();
  const size = new THREE.Vector3();

  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    const norm = normalizeCadName(obj.name || "");
    if (obj.name.includes("VR_Start") || norm.includes("VR Start")) {
      obj.visible = false;
      return;
    }
    if (norm.includes("Матовый фон фотостудии") || norm.includes("Студийный фон")) {
      obj.visible = false;
      return;
    }
    if (isFireTruckPartName(obj.name || "")) {
      obj.visible = false;
      return;
    }
    if (!(obj instanceof THREE.Mesh)) return;

    const name = obj.name || "";
    obj.receiveShadow = true;

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => {
        const cloned = m.clone();
        cloned.side = THREE.DoubleSide;
        cloned.clipShadows = true;
        clippableMaterialsSet.add(cloned);
        return cloned;
      });
    } else if (obj.material) {
      const cloned = obj.material.clone();
      cloned.side = THREE.DoubleSide;
      cloned.clipShadows = true;
      obj.material = cloned;
      clippableMaterialsSet.add(cloned);
    }

    const primaryCad = getPrimaryCadPrefix(obj, root);
    if (primaryCad && buildingMeshes[primaryCad]) {
      buildingMeshes[primaryCad]!.push(obj);
    }

    box.setFromObject(obj);
    box.getSize(size);
    obj.castShadow = isCadStructureName(name) && (size.x > 0.2 || size.z > 0.2 || size.y > 0.16);

    if (!isOuterBackdropName(name)) {
      allSiteMeshes.push(obj);
    }

    const scaleFactor = analysis.unitScale / 0.01;
    const maxHoriz = Math.max(size.x, size.z);
    const minHoriz = Math.min(size.x, size.z);
    const isWalkableFloorOrPad =
      isGroundPadName(name) ||
      norm.includes("Рельеф") ||
      norm.includes("сельхоз") ||
      (size.y < 0.08 * scaleFactor && maxHoriz >= 0.015 * scaleFactor);

    if (isWalkableFloorOrPad) {
      groundTargets.push(obj);
      walkableSurfaceTargets.push(obj);
    } else if (
      isCadStructureName(name) &&
      size.y >= 0.08 * scaleFactor &&
      (maxHoriz >= 0.006 * scaleFactor || size.y >= 0.04 * scaleFactor)
    ) {
      wallTargets.push(obj);
      // Interior reactor & turbine hall structures have elevated walkways/decks (exclude slender poles/wires)
      if (
        minHoriz >= 0.015 * scaleFactor &&
        (primaryCad === "CAD 017" ||
          primaryCad === "CAD 080" ||
          primaryCad === "CAD 124" ||
          primaryCad === "CAD 125" ||
          primaryCad === "CAD 1102")
      ) {
        walkableSurfaceTargets.push(obj);
      }
    }
  });

  return {
    root,
    raycastTargets: {
      groundTargets,
      wallTargets,
      walkableSurfaceTargets,
      allSiteMeshes,
      buildingMeshes,
    },
    clippableMaterials: Array.from(clippableMaterialsSet),
  };
}

/**
 * Extracts the real parked fire truck meshes (CAD 201 · 0373..0391) from the GLTF Genplan scene,
 * aligns its forward cab heading (-X) strictly to +Z, places bottom-center pivot at (0, 0, 0),
 * and normalizes length to 8.0 m * unitScale while preserving exact factory proportions.
 */
export function extractFireTruckTemplate(gltf: GLTF, unitScale: number): THREE.Group | null {
  const sourceScene = gltf.scenes[1] ?? gltf.scene;
  sourceScene.updateMatrixWorld(true);

  const rawGroup = new THREE.Group();
  rawGroup.name = "AURA_GLB_FireTruck_Raw";
  let meshCount = 0;

  sourceScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (!isFireTruckPartName(obj.name || "")) return;

    const meshClone = obj.clone(false);
    obj.matrixWorld.decompose(meshClone.position, meshClone.quaternion, meshClone.scale);
    meshClone.castShadow = false;
    meshClone.receiveShadow = true;
    if (Array.isArray(obj.material)) {
      meshClone.material = obj.material.map((m) => {
        const cm = m.clone();
        cm.side = THREE.DoubleSide;
        return cm;
      });
    } else if (obj.material) {
      const cm = obj.material.clone();
      cm.side = THREE.DoubleSide;
      meshClone.material = cm;
    }
    rawGroup.add(meshClone);
    meshCount++;
  });

  if (meshCount === 0) return null;

  // Rotate +90° around Y so cab front (-X) aligns to +Z forward and rear (+X) aligns to -Z
  const rotGroup = new THREE.Group();
  rotGroup.rotation.y = Math.PI / 2;
  rotGroup.add(rawGroup);
  rotGroup.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(rotGroup);
  if (box.isEmpty()) return null;

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  rotGroup.position.set(-center.x, -box.min.y, -center.z);

  const targetLengthUnits = 8.0 * unitScale;
  const uniformScale = targetLengthUnits / Math.max(size.z, 1e-4);

  const normalizedRoot = new THREE.Group();
  normalizedRoot.name = "AURA_GLB_FireTruck_Normalized";
  normalizedRoot.scale.setScalar(uniformScale);
  normalizedRoot.add(rotGroup);
  normalizedRoot.updateMatrixWorld(true);

  return normalizedRoot;
}

/**
 * Prepares Scene 0 ("ВВЭР-1000 · разрез машзала") with the giant 200x200 studio backdrop hidden.
 */
export function buildTurbineCutawayInstance(gltf: GLTF): THREE.Group | null {
  const sourceScene = gltf.scenes[0];
  if (!sourceScene) return null;

  const root = sourceScene.clone(true) as THREE.Group;
  root.name = "AURA_NPP_Turbine_Cutaway";
  root.traverse((obj) => {
    const norm = normalizeCadName(obj.name || "");
    if (norm.includes("Студийный фон") || norm.includes("Матовый фон")) {
      obj.visible = false;
    }
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  return root;
}

/**
 * Builds a lightweight centered miniature of the NPP core structures (CAD meshes)
 * for the interactive map marker, strictly excluding distant terrain and studio backdrops.
 */
export function buildMiniSiteCoreGroup(gltf: GLTF, analysis: SiteMetricsAnalysis): THREE.Group {
  const sourceScene = gltf.scenes[1] ?? gltf.scene;
  const wrapper = new THREE.Group();
  wrapper.name = "AURA_NPP_Mini_Wrapper";

  const centeredGroup = new THREE.Group();
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const cx = analysis.anchors.siteCenter.x;
  const cy = analysis.groundBaseY;
  const cz = analysis.anchors.siteCenter.z;

  sourceScene.updateMatrixWorld(true);
  sourceScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name || "";
    if (isOuterBackdropName(name)) return;
    if (!isCadStructureName(name)) return;

    box.setFromObject(obj);
    box.getSize(size);
    if (size.x > 10 || size.z > 10) return;

    const center = box.getCenter(new THREE.Vector3());
    if (Math.abs(center.x - cx) > 3.2 || Math.abs(center.z - cz) > 3.2) {
      if (!name.startsWith("CAD 002") && !name.startsWith("CAD 003")) return;
    }

    const meshClone = obj.clone(false);
    obj.matrixWorld.decompose(meshClone.position, meshClone.quaternion, meshClone.scale);
    meshClone.position.x -= cx;
    meshClone.position.y -= cy;
    meshClone.position.z -= cz;
    centeredGroup.add(meshClone);
  });

  const miniBox = new THREE.Box3().setFromObject(centeredGroup);
  const miniSize = miniBox.getSize(new THREE.Vector3());
  const maxSpan = Math.max(miniSize.x, miniSize.z, 1);
  const normalizeScale = 3.8 / maxSpan;
  centeredGroup.scale.setScalar(normalizeScale);

  wrapper.add(centeredGroup);
  return wrapper;
}
