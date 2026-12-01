import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { RaycastTargets, SiteAnchors, SiteMetricsAnalysis, Vec3Tuple } from "./types";

const ASSEMBLY_GLB_URL = "/assembly.glb";
const ASSEMBLY_LFS_FALLBACK_URL =
  "https://media.githubusercontent.com/media/Irent999/AURA/main/public/assembly.glb";
const GLTF_BINARY_MAGIC = 0x46546c67; // "glTF" little-endian

let cachedGltfPromise: Promise<GLTF> | null = null;
let cachedGltf: GLTF | null = null;

export function getCachedAssemblyGltf(): GLTF | null {
  return cachedGltf;
}

async function fetchValidGlbBuffer(url: string): Promise<ArrayBuffer> {
  const resp = await fetch(url);
  const contentType = resp.headers.get("content-type") ?? "";

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} при загрузке ${url} (${contentType || "unknown"})`);
  }

  const buffer = await resp.arrayBuffer();
  if (buffer.byteLength < 12) {
    throw new Error(`Файл ${url} повреждён или пуст (${buffer.byteLength} байт)`);
  }

  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic === GLTF_BINARY_MAGIC) {
    return buffer;
  }

  const preview = new TextDecoder().decode(buffer.slice(0, 120)).trim();
  if (preview.startsWith("version https://git-lfs.github.com")) {
    throw new LFS_POINTER_ERROR(url, preview);
  }
  if (
    contentType.includes("text/html") ||
    preview.startsWith("<!DOCTYPE") ||
    preview.startsWith("<html") ||
    preview.startsWith("<")
  ) {
    console.error(
      `[AURA-RAD] Ожидался бинарный GLB по пути "${url}", но сервер вернул HTML (${contentType}, ${buffer.byteLength} Б).`,
    );
    throw new Error(
      `Сервер вернул HTML вместо 3D-модели (${url}). Проверьте наличие public/assembly.glb.`,
    );
  }

  console.error(
    `[AURA-RAD] Некорректный заголовок файла "${url}" (Content-Type: ${contentType}, первые байты: ${preview.slice(0, 40)})`,
  );
  throw new Error(`Некорректный формат файла модели по пути ${url}`);
}

class LFS_POINTER_ERROR extends Error {
  constructor(
    public readonly url: string,
    public readonly preview: string,
  ) {
    super(`Git LFS pointer at ${url}`);
  }
}

/**
 * Loads /assembly.glb once and caches the parsed GLTF across both
 * the Leaflet mini-3D marker and the full interactive assembly modal.
 */
export function loadAssemblyGltf(): Promise<GLTF> {
  if (cachedGltf) return Promise.resolve(cachedGltf);
  if (!cachedGltfPromise) {
    const loader = new GLTFLoader();
    cachedGltfPromise = (async () => {
      let buffer: ArrayBuffer;
      try {
        buffer = await fetchValidGlbBuffer(ASSEMBLY_GLB_URL);
      } catch (err) {
        if (err instanceof LFS_POINTER_ERROR) {
          console.warn(
            `[AURA-RAD] "${err.url}" является Git LFS pointer-файлом. Загрузка бинарного GLB из резервного LFS-источника...`,
          );
          buffer = await fetchValidGlbBuffer(ASSEMBLY_LFS_FALLBACK_URL);
        } else {
          throw err;
        }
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

function isOuterBackdropName(name: string): boolean {
  if (!name) return false;
  return BACKDROP_EXACT_OR_SUBSTRINGS.some((pattern) => name.includes(pattern));
}

function isCadStructureName(name: string): boolean {
  return name.startsWith("CAD ");
}

function isGroundPadName(name: string): boolean {
  return (
    name === "CAD 002" ||
    name === "CAD 003" ||
    name === "CAD 2282" ||
    name.includes("Подъездная дорога") ||
    name.includes("Графитовый подмакетник")
  );
}

/**
 * Inspects the loaded assembly.glb scenes to derive:
 * - exact unitScale (0.01 for 1:100 Blender Genplan, validated from Scene 2 scale [100,100,100])
 * - true NPP industrial site bounds & center (strictly excluding massive 360x360 studio backdrop and 156x150 horizon hills)
 * - key landmarks & obstacle-free staging points strictly inside the NPP site.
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

  const findCenter = (prefix: string): Vec3Tuple | null => {
    let found: Vec3Tuple | null = null;
    genplanScene.traverse((obj) => {
      if (found) return;
      if (obj.name === prefix || obj.name.startsWith(`${prefix}.`)) {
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
    if (isOuterBackdropName(name)) {
      excludedBackdropCount++;
      return;
    }

    tempBox.setFromObject(obj);
    if (tempBox.isEmpty()) return;
    tempBox.getSize(tempSize);

    // Exclude any unlabeled wide terrain/studio mesh > 12 scene units (> 1.2 km)
    if (tempSize.x > 12 || tempSize.z > 12) {
      excludedBackdropCount++;
      return;
    }

    if (name === "CAD 002" || name === "CAD 003") {
      groundBaseY = Math.max(groundBaseY, tempBox.max.y);
    }

    if (isCadStructureName(name)) {
      cadBox.union(tempBox);
      coreMeshCount++;
    }
  });

  if (cadBox.isEmpty()) {
    cadBox.set(new THREE.Vector3(-0.43, 0, -1.93), new THREE.Vector3(6.38, 1.12, 4.44));
  }

  const cadCenter = cadBox.getCenter(new THREE.Vector3());
  const cadSize = cadBox.getSize(new THREE.Vector3());

  // Core Unit 1 & 2 pad center (~[2.02, groundBaseY, 0.81]) sits right on the NPP plaza
  // while central avenue between Unit 1 and Unit 2 is at x≈1.15, z≈0.85 (verified obstacle-free).
  const padCenter = findCenter("CAD 002") ?? {
    x: cadCenter.x,
    y: groundBaseY,
    z: cadCenter.z,
  };

  const turbineHall1 = findCenter("CAD 080") ?? { x: 0.005, y: groundBaseY, z: -0.357 };
  const turbineHall2 = findCenter("CAD 125") ?? { x: 1.91, y: groundBaseY, z: -0.357 };
  const reactor1 = findCenter("CAD 017") ?? { x: 0.028, y: groundBaseY, z: -1.406 };
  const reactor2 = findCenter("CAD 124") ?? { x: 1.926, y: groundBaseY, z: -1.401 };
  const switchgear1 = findCenter("CAD 503") ?? { x: 0.623, y: groundBaseY, z: 0.01 };
  const switchgear2 = findCenter("CAD 676") ?? { x: 2.523, y: groundBaseY, z: 0.011 };
  const ventStack1 = findCenter("CAD 169") ?? { x: 1.01, y: groundBaseY, z: -1.83 };
  const coolingTower1 = findCenter("CAD 177") ?? { x: 0.008, y: groundBaseY, z: 1.74 };
  const coolingTower2 = findCenter("CAD 173") ?? { x: 1.884, y: groundBaseY, z: 1.74 };

  // Central Avenue midway between Unit 1 & Unit 2 (verified clear pavement at x≈1.15, z≈0.85)
  const midUnitsX = (turbineHall1.x + turbineHall2.x) * 0.5 + 0.19;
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
    playerSpawn: { x: midUnitsX, y: groundBaseY, z: 0.85 },
    fireTruckSpawn: { x: midUnitsX + 0.08, y: groundBaseY, z: 0.42 },
    turbineHall1: { x: turbineHall1.x, y: groundBaseY, z: turbineHall1.z },
    turbineHall2: { x: turbineHall2.x, y: groundBaseY, z: turbineHall2.z },
    reactor1: { x: reactor1.x, y: groundBaseY, z: reactor1.z },
    reactor2: { x: reactor2.x, y: groundBaseY, z: reactor2.z },
    switchgear1: { x: switchgear1.x, y: groundBaseY, z: switchgear1.z },
    switchgear2: { x: switchgear2.x, y: groundBaseY, z: switchgear2.z },
    coolingTowers: {
      x: (coolingTower1.x + coolingTower2.x) * 0.5,
      y: groundBaseY,
      z: coolingTower1.z,
    },
    ventStack1: { x: ventStack1.x, y: groundBaseY, z: ventStack1.z },
    kppExitMain: { x: midUnitsX, y: groundBaseY, z: 3.55 },
    kppExitWest: { x: -0.52, y: groundBaseY, z: 1.15 },
    cutawayCenter,
    cutawaySize,
  };

  return {
    unitScale,
    metersPerUnit,
    siteWidthMeters: cadSize.x * metersPerUnit,
    siteDepthMeters: cadSize.z * metersPerUnit,
    maxBuildingHeightMeters: cadSize.y * metersPerUnit,
    siteBounds: {
      min: { x: cadBox.min.x, y: cadBox.min.y, z: cadBox.min.z },
      max: { x: cadBox.max.x, y: cadBox.max.y, z: cadBox.max.z },
      center: { x: cadCenter.x, y: cadCenter.y, z: cadCenter.z },
      size: { x: cadSize.x, y: cadSize.y, z: cadSize.z },
    },
    groundBaseY,
    anchors,
    excludedBackdropCount,
    coreMeshCount,
  };
}

/**
 * Prepares the full Genplan scene clone for the interactive modal:
 * hides the 360x360 white studio backdrop so sky/horizon feel authentic,
 * enables shadows gently, and separates ground vs wall meshes for Raycaster physics.
 */
export function buildFullGenplanInstance(
  gltf: GLTF,
  analysis: SiteMetricsAnalysis,
): {
  root: THREE.Group;
  raycastTargets: RaycastTargets;
} {
  const sourceScene = gltf.scenes[1] ?? gltf.scene;
  const root = sourceScene.clone(true) as THREE.Group;
  root.name = "AURA_NPP_Genplan_Root";

  const groundTargets: THREE.Object3D[] = [];
  const wallTargets: THREE.Object3D[] = [];
  const box = new THREE.Box3();
  const size = new THREE.Vector3();

  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (obj.name.includes("VR_Start")) {
      obj.visible = false;
      return;
    }
    if (obj.name.includes("Матовый фон фотостудии") || obj.name.includes("Студийный фон")) {
      obj.visible = false;
      return;
    }
    if (!(obj instanceof THREE.Mesh)) return;

    const name = obj.name || "";
    obj.castShadow = isCadStructureName(name);
    obj.receiveShadow = true;

    box.setFromObject(obj);
    box.getSize(size);

    if (
      isGroundPadName(name) ||
      name.includes("Рельеф") ||
      name.includes("сельхоз") ||
      size.y < 0.08 * (analysis.unitScale / 0.01)
    ) {
      groundTargets.push(obj);
    } else if (isCadStructureName(name) && size.y >= 0.08) {
      wallTargets.push(obj);
    }
  });

  return {
    root,
    raycastTargets: { groundTargets, wallTargets },
  };
}

/**
 * Prepares Scene 0 ("ВВЭР-1000 · разрез машзала") with the giant 200x200 studio backdrop hidden
 * so the user can smoothly inspect the detailed Turbine Hall interior cutaway.
 */
export function buildTurbineCutawayInstance(gltf: GLTF): THREE.Group | null {
  const sourceScene = gltf.scenes[0];
  if (!sourceScene) return null;

  const root = sourceScene.clone(true) as THREE.Group;
  root.name = "AURA_NPP_Turbine_Cutaway";
  root.traverse((obj) => {
    if (obj.name.includes("Студийный фон") || obj.name.includes("Матовый фон")) {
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

    // Skip far-east perimeter pylons/fences (> 4.5 units) so mini preview stays tight on reactor/turbine/cooling blocks
    const center = box.getCenter(new THREE.Vector3());
    if (Math.abs(center.x - cx) > 3.2 || Math.abs(center.z - cz) > 3.2) {
      if (name !== "CAD 002" && name !== "CAD 003") return;
    }

    const meshClone = obj.clone(false);
    // Apply accumulated world transform directly since we flatten into centeredGroup
    obj.matrixWorld.decompose(meshClone.position, meshClone.quaternion, meshClone.scale);
    meshClone.position.x -= cx;
    meshClone.position.y -= cy;
    meshClone.position.z -= cz;
    centeredGroup.add(meshClone);
  });

  // Normalize mini-preview to fit comfortably inside a ~3.6 unit radius
  const miniBox = new THREE.Box3().setFromObject(centeredGroup);
  const miniSize = miniBox.getSize(new THREE.Vector3());
  const maxSpan = Math.max(miniSize.x, miniSize.z, 1);
  const normalizeScale = 3.8 / maxSpan;
  centeredGroup.scale.setScalar(normalizeScale);

  wrapper.add(centeredGroup);
  return wrapper;
}
