import type {
  DosimeterReading,
  EmergencyExitSpec,
  RadiologicalSourceSpec,
  SiteMetricsAnalysis,
  SiteScenarioDefinition,
  SiteScenarioId,
  SiteZoneId,
  Vec3Tuple,
} from "./types";

export const SITE_ZONE_LABELS: Record<SiteZoneId, string> = {
  center_plaza: "Площадка АЭС",
  reactor_1: "Реактор и парогенераторы",
  turbine_hall_1: "Турбоагрегат (Машзал 1)",
  turbine_hall_2: "Машзал 2 (ТГ-2)",
  oru_switchyard: "ОРУ (распредустройство)",
  cooling_towers: "Градирни",
  kpp_exit: "КПП",
  turbine_cutaway: "Разрез ВВЭР-1000",
};

export const SCENARIO_LABELS: Record<SiteScenarioId, string> = {
  plume: "Непрерывный выброс",
  puff: "Разовый выброс (пафф)",
  shortTerm: "Кратковременный острый",
  longTerm: "Долговременный",
};

function buildStandardExits(analysis: SiteMetricsAnalysis): EmergencyExitSpec[] {
  return [
    {
      id: "exit_kpp_main",
      label: "КПП-1 Южный",
      position: { ...analysis.anchors.kppExitMain },
      facingYaw: 0,
    },
    {
      id: "exit_kpp_west",
      label: "КПП-2 Западный",
      position: { ...analysis.anchors.kppExitWest },
      facingYaw: Math.PI / 2,
    },
  ];
}

function buildMassEvacuationNpcs(
  analysis: SiteMetricsAnalysis,
  speedMult: number,
  idPrefix: string,
): SiteScenarioDefinition["npcs"] {
  const a = analysis.anchors;
  const g = analysis.groundBaseY;
  const kppMain = { ...a.kppExitMain };
  const kppWest = { ...a.kppExitWest };
  const sp = (base: number) => Number((base * speedMult).toFixed(2));

  const specs: Array<{
    role: string;
    spawn: Vec3Tuple;
    targetExitId: "exit_kpp_main" | "exit_kpp_west";
    baseSpeed: number;
    waypoints: Vec3Tuple[];
  }> = [
    // Блок 1: Реакторное отделение (CAD 017)
    {
      role: "ВИУР Блока 1",
      spawn: { x: 0.48, y: g, z: -1.42 },
      targetExitId: "exit_kpp_main",
      baseSpeed: 4.5,
      waypoints: [
        { x: 0.96, y: g, z: -1.35 },
        { x: 0.98, y: g, z: 0.55 },
        { x: 1.05, y: g, z: 2.35 },
        kppMain,
      ],
    },
    // Машзал 1 (CAD 080)
    {
      role: "Машинист ТГ-1",
      spawn: { x: -0.44, y: g, z: -0.65 },
      targetExitId: "exit_kpp_west",
      baseSpeed: 4.6,
      waypoints: [{ x: -0.48, y: g, z: 0.45 }, kppWest],
    },
    // Блок 2: Реакторное отделение (CAD 124)
    {
      role: "ВИУР Блока 2",
      spawn: { x: 1.44, y: g, z: -1.42 },
      targetExitId: "exit_kpp_main",
      baseSpeed: 4.6,
      waypoints: [
        { x: 1.22, y: g, z: -1.3 },
        { x: 1.16, y: g, z: 0.65 },
        { x: 1.1, y: g, z: 2.4 },
        kppMain,
      ],
    },
    // Машзал 2 (CAD 125)
    {
      role: "Оператор Машзала 2",
      spawn: { x: 1.44, y: g, z: -0.62 },
      targetExitId: "exit_kpp_main",
      baseSpeed: 4.5,
      waypoints: [
        { x: 1.22, y: g, z: -0.3 },
        { x: 1.18, y: g, z: 1.15 },
        { x: 1.12, y: g, z: 2.55 },
        kppMain,
      ],
    },
    // Административный корпус (CAD 185)
    {
      role: "Специалист ГОиЧС",
      spawn: { x: 3.85, y: g, z: -0.08 },
      targetExitId: "exit_kpp_main",
      baseSpeed: 4.5,
      waypoints: [
        { x: 2.98, y: g, z: 0.58 },
        { x: 2.94, y: g, z: 2.44 },
        { x: 1.24, y: g, z: 2.52 },
        kppMain,
      ],
    },
    // Пожарное депо (CAD 201)
    {
      role: "Дежурный ПЧ-1",
      spawn: { x: 4.54, y: g, z: 1.18 },
      targetExitId: "exit_kpp_main",
      baseSpeed: 4.8,
      waypoints: [
        { x: 3.02, y: g, z: 1.25 },
        { x: 2.96, y: g, z: 2.44 },
        { x: 1.26, y: g, z: 2.52 },
        kppMain,
      ],
    },
  ];

  return specs.map((item, idx) => ({
    id: `${idPrefix}-${idx + 1}`,
    role: item.role,
    spawn: item.spawn,
    targetExitId: item.targetExitId,
    speedMetersPerSec: sp(item.baseSpeed),
    waypoints: item.waypoints,
  }));
}

export function getScenarioDefinitions(analysis: SiteMetricsAnalysis): SiteScenarioDefinition[] {
  const a = analysis.anchors;
  const g = analysis.groundBaseY;
  const exits = buildStandardExits(analysis);

  const r1 = a.reactor1Bounds.center;
  const r1Core = a.reactor1CoreBounds.center;
  const r2 = a.reactor2Bounds.center;
  const th1 = a.turbine1Bounds.center;
  const th2 = a.turbine2Bounds.center;
  const vt1 = a.ventStack1Bounds.center;
  const oru = a.oruBounds.center;

  return [
    {
      id: "plume",
      title: "Непрерывный выброс",
      shortTitle: "Непрерывный",
      code: "СЦ-01",
      behavior: "continuous",
      severity: "high",
      summary: "Горение турбоагрегата ТГ-1 внутри Машзала 1 и непрерывный выброс из ВТ-1 по ветру.",
      focusZone: "turbine_hall_1",
      playerSpawn: { x: 0.88, y: g, z: -0.25 },
      fireTruckSpawn: { x: 0.96, y: g, z: 0.08 },
      fireTruckYaw: Math.PI,
      hotspots: [
        {
          id: "plume-th1-tg",
          label: "Турбоагрегат ТГ-1 (Машзал 1)",
          position: { x: th1.x - 0.06, y: g, z: th1.z - 0.07 },
          elevationMeters: 15,
          targetCadPrefix: "CAD 080",
          anchorMode: "interior_exact",
          radiusMeters: 6.5,
          intensity: 1.0,
          radSourceWeight: 0.45,
          behavior: "continuous",
        },
        {
          id: "plume-th1-roof",
          label: "Кровля Машзала 1",
          position: { x: th1.x, y: g, z: th1.z + 0.15 },
          elevationMeters: 54,
          targetCadPrefix: "CAD 080",
          anchorMode: "roof",
          radiusMeters: 7.2,
          intensity: 0.96,
          radSourceWeight: 0.35,
          behavior: "continuous",
        },
        {
          id: "plume-vt1",
          label: "Венттруба ВТ-1",
          position: { x: vt1.x, y: g, z: vt1.z },
          elevationMeters: 109,
          targetCadPrefix: "CAD 169",
          anchorMode: "roof",
          radiusMeters: 3.4,
          intensity: 0.92,
          radSourceWeight: 0.55,
          behavior: "continuous",
        },
      ],
      exits,
      npcs: buildMassEvacuationNpcs(analysis, 1.0, "npc-plume"),
      radSources: [
        {
          id: "rad-plume-th1",
          label: "Машзал 1 (ТГ-1)",
          position: { x: th1.x, y: g, z: th1.z },
          baseRateAt10mMicroSvH: 135,
          linkedHotspotId: "plume-th1-tg",
        },
        {
          id: "rad-plume-vt1",
          label: "Венттруба ВТ-1",
          position: { x: vt1.x, y: g, z: vt1.z },
          baseRateAt10mMicroSvH: 220,
          linkedHotspotId: "plume-vt1",
        },
      ],
    },
    {
      id: "puff",
      title: "Разовый выброс (пафф)",
      shortTitle: "Пафф",
      code: "СЦ-02",
      behavior: "puff",
      severity: "critical",
      summary: "Взрыв активной зоны Реактора 1 и парогазовый выброс на Машзале 2.",
      focusZone: "reactor_1",
      playerSpawn: { x: 0.88, y: g, z: -0.92 },
      fireTruckSpawn: { x: 0.96, y: g, z: -0.58 },
      fireTruckYaw: Math.PI + 0.15,
      hotspots: [
        {
          id: "puff-r1-core",
          label: "Реактор 1 (активная зона)",
          position: { x: r1Core.x, y: g, z: r1Core.z },
          elevationMeters: 36,
          targetCadPrefix: "CAD 019",
          anchorMode: "interior_exact",
          radiusMeters: 8.5,
          intensity: 1.0,
          radSourceWeight: 0.85,
          behavior: "puff",
          isReactorExplosion: true,
        },
        {
          id: "puff-r1-dome",
          label: "Купол Реактора 1",
          position: { x: r1.x + 0.03, y: g, z: r1.z },
          elevationMeters: 75,
          targetCadPrefix: "CAD 017",
          anchorMode: "roof",
          radiusMeters: 7.8,
          intensity: 0.95,
          radSourceWeight: 0.65,
          behavior: "puff",
        },
        {
          id: "puff-th2-valve",
          label: "Турбоагрегат ТГ-2 (Машзал 2)",
          position: { x: th2.x - 0.06, y: g, z: th2.z - 0.07 },
          elevationMeters: 15,
          targetCadPrefix: "CAD 125",
          anchorMode: "interior_exact",
          radiusMeters: 6.5,
          intensity: 0.9,
          radSourceWeight: 0.25,
          behavior: "continuous",
        },
      ],
      exits,
      npcs: buildMassEvacuationNpcs(analysis, 1.14, "npc-puff"),
      radSources: [
        {
          id: "rad-puff-cloud",
          label: "Пафф-облако Реактора 1",
          position: { x: r1.x, y: g, z: r1.z },
          baseRateAt10mMicroSvH: 1320,
          linkedHotspotId: "puff-r1-core",
          isPuffCloud: true,
        },
        {
          id: "rad-puff-vent",
          label: "Машзал 2 (ТГ-2)",
          position: { x: th2.x, y: g, z: th2.z },
          baseRateAt10mMicroSvH: 260,
          linkedHotspotId: "puff-th2-valve",
        },
      ],
    },
    {
      id: "shortTerm",
      title: "Кратковременный острый сценарий",
      shortTitle: "Острый",
      code: "СЦ-03",
      behavior: "acute",
      severity: "critical",
      summary: "Взрыв Реактора 1, возгорание кровли Машзала 1, Реактора 2 и галереи КРУ.",
      focusZone: "center_plaza",
      playerSpawn: { x: 0.88, y: g, z: -0.18 },
      fireTruckSpawn: { x: 0.96, y: g, z: 0.16 },
      fireTruckYaw: Math.PI - 0.15,
      hotspots: [
        {
          id: "acute-r1-core",
          label: "Взрыв Реактора 1",
          position: { x: r1Core.x, y: g, z: r1Core.z },
          elevationMeters: 36,
          targetCadPrefix: "CAD 019",
          anchorMode: "interior_exact",
          radiusMeters: 9.0,
          intensity: 1.0,
          radSourceWeight: 0.55,
          behavior: "acute",
          isReactorExplosion: true,
        },
        {
          id: "acute-th1",
          label: "Кровля Машзала 1",
          position: { x: th1.x, y: g, z: th1.z },
          elevationMeters: 54,
          targetCadPrefix: "CAD 080",
          anchorMode: "roof",
          radiusMeters: 8.5,
          intensity: 1.0,
          radSourceWeight: 0.35,
          behavior: "acute",
        },
        {
          id: "acute-r2",
          label: "Купол Реактора 2",
          position: { x: r2.x, y: g, z: r2.z },
          elevationMeters: 75,
          targetCadPrefix: "CAD 124",
          anchorMode: "roof",
          radiusMeters: 8.5,
          intensity: 1.0,
          radSourceWeight: 0.48,
          behavior: "acute",
          isReactorExplosion: true,
        },
        {
          id: "acute-sw1",
          label: "Трансформатор КРУ Блока 1",
          position: { x: a.switchgear1.x - 0.007, y: g, z: a.switchgear1.z - 0.05 },
          elevationMeters: 6.0,
          targetCadPrefix: "CAD 503",
          anchorMode: "roof",
          radiusMeters: 4.5,
          intensity: 0.95,
          radSourceWeight: 0.25,
          behavior: "acute",
        },
      ],
      exits,
      npcs: buildMassEvacuationNpcs(analysis, 1.24, "npc-acute"),
      radSources: [
        {
          id: "rad-acute-1",
          label: "Реактор 1",
          position: { x: r1.x, y: g, z: r1.z },
          baseRateAt10mMicroSvH: 820,
          linkedHotspotId: "acute-r1-core",
        },
        {
          id: "rad-acute-2",
          label: "Реактор 2",
          position: { x: r2.x, y: g, z: r2.z },
          baseRateAt10mMicroSvH: 690,
          linkedHotspotId: "acute-r2",
        },
        {
          id: "rad-acute-th1",
          label: "Машзал 1 (ТГ-1)",
          position: { x: th1.x, y: g, z: th1.z },
          baseRateAt10mMicroSvH: 310,
          linkedHotspotId: "acute-th1",
        },
      ],
    },
    {
      id: "longTerm",
      title: "Долговременный сценарий",
      shortTitle: "Долговременный",
      code: "СЦ-04",
      behavior: "chronic",
      severity: "chronic",
      summary: "Тление в Машзале 2, спецкорпусе 1 и на ОРУ при поверхностном загрязнении.",
      focusZone: "turbine_hall_2",
      playerSpawn: { x: 0.88, y: g, z: 0.42 },
      fireTruckSpawn: { x: 0.96, y: g, z: 0.08 },
      fireTruckYaw: Math.PI,
      contaminationOrigin: { x: (th1.x + th2.x) * 0.5, y: g, z: 0.15 },
      contaminationRadiusMeters: 135,
      hotspots: [
        {
          id: "chronic-th2",
          label: "Машзал 2 (ТГ-2)",
          position: { x: th2.x - 0.06, y: g, z: th2.z - 0.07 },
          elevationMeters: 15,
          targetCadPrefix: "CAD 125",
          anchorMode: "interior_exact",
          radiusMeters: 6.5,
          intensity: 0.82,
          radSourceWeight: 0.35,
          behavior: "chronic",
        },
        {
          id: "chronic-aux1",
          label: "Спецкорпус Блока 1",
          position: { x: a.auxBuilding1.x, y: g, z: a.auxBuilding1.z },
          elevationMeters: 12,
          targetCadPrefix: "CAD 183",
          anchorMode: "roof",
          radiusMeters: 6.0,
          intensity: 0.74,
          radSourceWeight: 0.25,
          behavior: "chronic",
        },
        {
          id: "chronic-oru",
          label: "ОРУ (автотрансформатор)",
          position: { x: oru.x + 0.07, y: g, z: oru.z + 0.1 },
          elevationMeters: 7.5,
          targetCadPrefix: "CAD 1102",
          anchorMode: "roof",
          radiusMeters: 5.0,
          intensity: 0.7,
          radSourceWeight: 0.25,
          behavior: "chronic",
        },
      ],
      exits,
      npcs: buildMassEvacuationNpcs(analysis, 0.88, "npc-long"),
      radSources: [
        {
          id: "rad-chronic-th2",
          label: "Машзал 2",
          position: { x: th2.x, y: g, z: th2.z },
          baseRateAt10mMicroSvH: 58,
          linkedHotspotId: "chronic-th2",
        },
        {
          id: "rad-chronic-aux1",
          label: "Спецкорпус 1",
          position: { x: a.auxBuilding1.x, y: g, z: a.auxBuilding1.z },
          baseRateAt10mMicroSvH: 38,
          linkedHotspotId: "chronic-aux1",
        },
        {
          id: "rad-chronic-oru",
          label: "ОРУ",
          position: { x: oru.x, y: g, z: oru.z },
          baseRateAt10mMicroSvH: 32,
          linkedHotspotId: "chronic-oru",
        },
      ],
    },
  ];
}

export function getReactorSplitCameraTargets(analysis: SiteMetricsAnalysis): {
  splitCenterX: number;
  leftCamPos: Vec3Tuple;
  leftTarget: Vec3Tuple;
  rightCamPos: Vec3Tuple;
  rightTarget: Vec3Tuple;
} {
  const rb = analysis.anchors.reactor1Bounds;
  const rc = analysis.anchors.reactor1CoreBounds;
  const s = analysis.unitScale;
  const rx = rc.center.x || rb.center.x;
  const ry = Math.max(analysis.groundBaseY + 34 * s, rc.center.y);
  const rz = rc.center.z || rb.center.z;

  return {
    splitCenterX: rx,
    leftCamPos: { x: rx + 98 * s, y: ry + 22 * s, z: rz + 42 * s },
    leftTarget: { x: rx - 8 * s, y: ry, z: rz },
    rightCamPos: { x: rx - 98 * s, y: ry + 22 * s, z: rz + 42 * s },
    rightTarget: { x: rx + 8 * s, y: ry, z: rz },
  };
}

export function getZoneCameraTarget(
  zone: SiteZoneId,
  analysis: SiteMetricsAnalysis,
): {
  position: Vec3Tuple;
  target: Vec3Tuple;
  sceneMode: "genplan" | "cutaway";
  walkPosition: Vec3Tuple & { yaw: number };
} {
  const a = analysis.anchors;
  const g = analysis.groundBaseY;
  const s = analysis.unitScale;

  switch (zone) {
    case "turbine_cutaway": {
      const c = a.cutawayCenter;
      const maxDim = Math.max(a.cutawaySize.x, a.cutawaySize.y, a.cutawaySize.z, 0.8);
      return {
        sceneMode: "cutaway",
        target: { x: c.x, y: c.y, z: c.z },
        position: {
          x: c.x + maxDim * 0.95,
          y: c.y + maxDim * 0.65,
          z: c.z + maxDim * 0.95,
        },
        walkPosition: { x: a.playerSpawn.x, y: g, z: a.playerSpawn.z, yaw: Math.PI },
      };
    }
    case "reactor_1":
      return {
        sceneMode: "genplan",
        target: { x: a.reactor1.x, y: g + 36 * s, z: a.reactor1.z },
        position: {
          x: a.reactor1.x + 115 * s,
          y: g + 74 * s,
          z: a.reactor1.z + 108 * s,
        },
        // Service deck inside open-front Reactor 1 containment facing Core & Steam Generators (-X)
        walkPosition: {
          x: a.reactor1Bounds.center.x + 17.2 * s,
          y: g + 33 * s,
          z: a.reactor1Bounds.center.z,
          yaw: Math.PI / 2,
        },
      };
    case "turbine_hall_1":
      return {
        sceneMode: "genplan",
        target: { x: a.turbineHall1.x + 6 * s, y: g + 22 * s, z: a.turbineHall1.z },
        position: {
          x: a.turbineHall1.x + 110 * s,
          y: g + 68 * s,
          z: a.turbineHall1.z + 100 * s,
        },
        // Mezzanine walkway inside Turbine Hall 1 beside TG-1 facing West (-X)
        walkPosition: {
          x: a.turbine1Bounds.center.x + 21.5 * s,
          y: g + 19.5 * s,
          z: a.turbine1Bounds.center.z,
          yaw: Math.PI / 2,
        },
      };
    case "turbine_hall_2":
      return {
        sceneMode: "genplan",
        target: { x: a.turbineHall2.x, y: g + 22 * s, z: a.turbineHall2.z },
        position: {
          x: a.turbineHall2.x + 110 * s,
          y: g + 68 * s,
          z: a.turbineHall2.z + 100 * s,
        },
        // Mezzanine walkway inside Turbine Hall 2 beside TG-2 facing West (-X)
        walkPosition: {
          x: a.turbine2Bounds.center.x + 21.5 * s,
          y: g + 19.5 * s,
          z: a.turbine2Bounds.center.z,
          yaw: Math.PI / 2,
        },
      };
    case "oru_switchyard":
      return {
        sceneMode: "genplan",
        target: { x: a.oruSwitchyard.x, y: g + 8 * s, z: a.oruSwitchyard.z },
        position: {
          x: a.oruSwitchyard.x + 115 * s,
          y: g + 56 * s,
          z: a.oruSwitchyard.z + 110 * s,
        },
        // Open yard inside ORU (CAD 1102)
        walkPosition: {
          x: a.oruBounds.center.x - 5 * s,
          y: g + 0.2 * s,
          z: a.oruBounds.center.z - 22 * s,
          yaw: Math.PI,
        },
      };
    case "cooling_towers":
      return {
        sceneMode: "genplan",
        target: { x: a.coolingTowers.x, y: g + 22 * s, z: a.coolingTowers.z },
        position: {
          x: a.coolingTowers.x + 150 * s,
          y: g + 88 * s,
          z: a.coolingTowers.z + 140 * s,
        },
        walkPosition: {
          x: 0.95,
          y: g,
          z: a.coolingTowers.z,
          yaw: Math.PI / 2,
        },
      };
    case "kpp_exit":
      return {
        sceneMode: "genplan",
        target: { x: a.kppExitMain.x, y: g + 6 * s, z: a.kppExitMain.z },
        position: {
          x: a.kppExitMain.x + 65 * s,
          y: g + 38 * s,
          z: a.kppExitMain.z + 70 * s,
        },
        walkPosition: {
          x: a.kppExitMain.x - 10 * s,
          y: g,
          z: a.kppExitMain.z - 16 * s,
          yaw: 0,
        },
      };
    case "center_plaza":
    default:
      return {
        sceneMode: "genplan",
        target: { x: a.playerSpawn.x, y: g + 22 * s, z: a.playerSpawn.z - 45 * s },
        position: {
          x: a.playerSpawn.x + 185 * s,
          y: g + 124 * s,
          z: a.playerSpawn.z + 205 * s,
        },
        walkPosition: {
          x: a.playerSpawn.x,
          y: g,
          z: a.playerSpawn.z,
          yaw: Math.PI,
        },
      };
  }
}

/**
 * Computes live ambient dose equivalent rate H*(10) in microSv/h from active scenario sources,
 * puff cloud drift (in "puff" mode), wind dispersion alignment, and natural NPP background (0.14 uSv/h).
 * Visual HUD only — zero dosimeter audio.
 */
export function computeLiveDosimeter(
  probePos: Vec3Tuple,
  windDirDeg: number,
  windSpeedMs: number,
  sources: RadiologicalSourceSpec[],
  hotspotIntensities: Record<string, number>,
  unitScale: number,
  elapsedSec: number = 0,
): DosimeterReading {
  const naturalBackground = 0.14;
  let totalMicroSvH = naturalBackground;
  let nearestLabel = "Фон площадки";
  let nearestDistMeters = Infinity;

  const windRad = (windDirDeg * Math.PI) / 180;
  const wx = Math.sin(windRad);
  const wz = -Math.cos(windRad);

  for (const src of sources) {
    let effX = src.position.x;
    let effZ = src.position.z;
    let puffPulseFactor = 1.0;

    if (src.isPuffCloud) {
      const cycle = (elapsedSec % 6.5) / 6.5;
      const effectiveWind = Math.max(1.8, Math.min(windSpeedMs, 15));
      const driftUnits = effectiveWind * unitScale * Math.pow(cycle, 0.85) * 9.5;
      effX += wx * driftUnits;
      effZ += wz * driftUnits;
      puffPulseFactor = 0.25 + 1.05 * Math.sin(Math.min(1, cycle * 1.15) * Math.PI);
    }

    const dxMeters = (probePos.x - effX) / unitScale;
    const dzMeters = (probePos.z - effZ) / unitScale;
    const distMeters = Math.max(2.0, Math.hypot(dxMeters, dzMeters));

    if (distMeters < nearestDistMeters) {
      nearestDistMeters = distMeters;
      nearestLabel = src.label;
    }

    const fireFactor = src.linkedHotspotId
      ? 0.22 + 0.78 * Math.max(0, hotspotIntensities[src.linkedHotspotId] ?? 1)
      : 1.0;

    const invSq = Math.pow(10 / distMeters, 1.85);
    const dirAlign = (dxMeters * wx + dzMeters * wz) / distMeters;
    const windBoost = dirAlign > 0 ? 1 + dirAlign * Math.min(1.6, windSpeedMs * 0.18) : 1.0;

    totalMicroSvH += src.baseRateAt10mMicroSvH * fireFactor * puffPulseFactor * invSq * windBoost;
  }

  let zoneClassification: DosimeterReading["zoneClassification"] = "normal";
  if (totalMicroSvH >= 100) {
    zoneClassification = "danger";
  } else if (totalMicroSvH >= 15) {
    zoneClassification = "high";
  } else if (totalMicroSvH >= 1.5) {
    zoneClassification = "elevated";
  }

  return {
    doseRateMicroSvH: totalMicroSvH,
    accumulatedMicroSv: 0,
    zoneClassification,
    nearestSourceLabel: nearestLabel,
    nearestSourceDistMeters: Number.isFinite(nearestDistMeters) ? nearestDistMeters : 0,
  };
}
