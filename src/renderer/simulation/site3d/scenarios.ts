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
  turbine_hall_1: "Машзал 1",
  turbine_hall_2: "Машзал 2",
  turbine_cutaway: "Разрез ВВЭР-1000",
  reactor_1: "Реактор 1",
  cooling_towers: "Градирни",
  kpp_exit: "КПП",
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

export function getScenarioDefinitions(analysis: SiteMetricsAnalysis): SiteScenarioDefinition[] {
  const a = analysis.anchors;
  const g = analysis.groundBaseY;
  const exits = buildStandardExits(analysis);

  return [
    {
      id: "plume",
      title: "Непрерывный выброс",
      shortTitle: "Непрерывный",
      code: "СЦ-01",
      behavior: "continuous",
      severity: "high",
      summary: "Устойчивый непрерывный шлейф Блока 1 и ВТ-1 по ветру.",
      focusZone: "turbine_hall_1",
      playerSpawn: { x: 1.12, y: g, z: 0.72 },
      fireTruckSpawn: { x: 1.24, y: g, z: 0.38 },
      fireTruckYaw: Math.PI + 0.35,
      hotspots: [
        {
          id: "plume-th1",
          label: "Маслобак ТГ-1",
          position: { x: 0.45, y: g, z: -0.34 },
          elevationMeters: 0,
          radiusMeters: 7.5,
          intensity: 1.0,
          radSourceWeight: 0.45,
          behavior: "continuous",
        },
        {
          id: "plume-vt1",
          label: "Венттруба ВТ-1",
          position: { x: a.ventStack1.x, y: g, z: a.ventStack1.z },
          elevationMeters: 22,
          radiusMeters: 6.2,
          intensity: 0.92,
          radSourceWeight: 0.55,
          behavior: "continuous",
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-p1",
          role: "Оператор турбины",
          spawn: { x: 0.82, y: g, z: -0.02 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.5,
          waypoints: [{ x: 1.08, y: g, z: 0.55 }, { x: 1.14, y: g, z: 2.2 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-p2",
          role: "Машинист-обходчик",
          spawn: { x: 0.78, y: g, z: 0.28 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.2,
          waypoints: [{ x: 1.06, y: g, z: 1.25 }, { x: 1.14, y: g, z: 2.65 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-p3",
          role: "Инженер ЭЦ",
          spawn: { x: -0.35, y: g, z: 0.12 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.4,
          waypoints: [{ x: -0.46, y: g, z: 0.7 }, { ...a.kppExitWest }],
        },
        {
          id: "npc-p4",
          role: "Дозиметрист",
          spawn: { x: 1.04, y: g, z: 0.12 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.1,
          waypoints: [{ x: 1.12, y: g, z: 1.65 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-p5",
          role: "Техник ОВ",
          spawn: { x: 1.32, y: g, z: 0.95 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.8,
          waypoints: [{ x: 1.2, y: g, z: 2.4 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-p6",
          role: "Сменный мастер",
          spawn: { x: -0.38, y: g, z: 0.65 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.3,
          waypoints: [{ ...a.kppExitWest }],
        },
      ],
      radSources: [
        {
          id: "rad-plume-th1",
          label: "Машзал 1",
          position: { x: 0.45, y: g, z: -0.34 },
          baseRateAt10mMicroSvH: 115,
          linkedHotspotId: "plume-th1",
        },
        {
          id: "rad-plume-vt1",
          label: "Венттруба ВТ-1",
          position: { x: a.ventStack1.x, y: g, z: a.ventStack1.z },
          baseRateAt10mMicroSvH: 210,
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
      summary: "Импульсный взрывной выброс и дрейфующее пафф-облако Блока 2.",
      focusZone: "turbine_hall_2",
      playerSpawn: { x: 1.16, y: g, z: -0.35 },
      fireTruckSpawn: { x: 1.25, y: g, z: 0.15 },
      fireTruckYaw: Math.PI / 2,
      hotspots: [
        {
          id: "puff-b2-cloud",
          label: "Импульсный выброс Блока 2",
          position: { x: a.reactor2.x, y: g, z: a.reactor2.z },
          elevationMeters: 16,
          radiusMeters: 9.0,
          intensity: 1.0,
          radSourceWeight: 0.85,
          behavior: "puff",
        },
        {
          id: "puff-b2-local",
          label: "Клапан ТГ-2",
          position: { x: 2.86, y: g, z: -0.45 },
          elevationMeters: 0,
          radiusMeters: 6.2,
          intensity: 0.9,
          radSourceWeight: 0.25,
          behavior: "continuous",
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-pf1",
          role: "ВИУР Блока 2",
          spawn: { x: 1.28, y: g, z: -0.78 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.4,
          waypoints: [{ x: 1.18, y: g, z: 0.55 }, { x: 1.15, y: g, z: 2.35 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-pf2",
          role: "Оператор СПОТ",
          spawn: { x: 2.88, y: g, z: -0.12 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.0,
          waypoints: [{ x: 2.88, y: g, z: 1.15 }, { x: 1.35, y: g, z: 2.45 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-pf3",
          role: "Дозиметрист ОРБ",
          spawn: { x: 1.32, y: g, z: 0.18 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.8,
          waypoints: [{ x: 1.2, y: g, z: 1.8 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-pf4",
          role: "Слесарь РТО",
          spawn: { x: 2.85, y: g, z: 0.65 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.1,
          waypoints: [{ x: 2.75, y: g, z: 2.15 }, { x: 1.45, y: g, z: 3.1 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-pf5",
          role: "Инженер КИПиА",
          spawn: { x: 0.96, y: g, z: 0.42 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 5.0,
          waypoints: [{ x: -0.35, y: g, z: 0.9 }, { ...a.kppExitWest }],
        },
        {
          id: "npc-pf6",
          role: "Дежурный смены",
          spawn: { x: 1.22, y: g, z: 0.95 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.2,
          waypoints: [{ ...a.kppExitMain }],
        },
        {
          id: "npc-pf7",
          role: "Обходчик Блока 2",
          spawn: { x: 1.4, y: g, z: 0.4 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.3,
          waypoints: [{ x: 1.22, y: g, z: 2.2 }, { ...a.kppExitMain }],
        },
      ],
      radSources: [
        {
          id: "rad-puff-cloud",
          label: "Пафф-облако Блока 2",
          position: { x: a.reactor2.x, y: g, z: a.reactor2.z },
          baseRateAt10mMicroSvH: 1250,
          linkedHotspotId: "puff-b2-cloud",
          isPuffCloud: true,
        },
        {
          id: "rad-puff-vent",
          label: "Клапан Блока 2",
          position: { x: 2.86, y: g, z: -0.45 },
          baseRateAt10mMicroSvH: 260,
          linkedHotspotId: "puff-b2-local",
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
      summary: "Одновременное интенсивное возгорание двух энергоблоков и ОРУ.",
      focusZone: "center_plaza",
      playerSpawn: { x: 1.15, y: g, z: 0.85 },
      fireTruckSpawn: { x: 1.22, y: g, z: 0.52 },
      fireTruckYaw: Math.PI - 0.25,
      hotspots: [
        {
          id: "acute-block-1",
          label: "Энергоблок 1",
          position: { x: a.reactor1.x, y: g, z: a.reactor1.z },
          elevationMeters: 16,
          radiusMeters: 9.5,
          intensity: 1.0,
          radSourceWeight: 0.45,
          behavior: "acute",
        },
        {
          id: "acute-block-2",
          label: "Энергоблок 2",
          position: { x: a.reactor2.x, y: g, z: a.reactor2.z },
          elevationMeters: 16,
          radiusMeters: 9.5,
          intensity: 1.0,
          radSourceWeight: 0.45,
          behavior: "acute",
        },
        {
          id: "acute-oru-1",
          label: "Трансформатор Т-1",
          position: { x: 0.98, y: g, z: 0.08 },
          elevationMeters: 0,
          radiusMeters: 7.2,
          intensity: 1.0,
          radSourceWeight: 0.3,
          behavior: "acute",
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-ac1",
          role: "Электромонтер ОРУ",
          spawn: { x: 1.05, y: g, z: 0.45 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.8,
          waypoints: [{ x: 1.15, y: g, z: 2.15 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-ac2",
          role: "Мастер РЗА",
          spawn: { x: 2.86, y: g, z: 0.55 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.5,
          waypoints: [{ x: 2.86, y: g, z: 1.95 }, { x: 1.42, y: g, z: 3.1 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-ac3",
          role: "Инженер ОРУ",
          spawn: { x: 2.95, y: g, z: -0.45 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.4,
          waypoints: [{ x: 3.05, y: g, z: 1.3 }, { x: 1.55, y: g, z: 2.95 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-ac4",
          role: "Связист",
          spawn: { x: -0.35, y: g, z: 0.4 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 5.3,
          waypoints: [{ ...a.kppExitWest }],
        },
        {
          id: "npc-ac5",
          role: "Техник подстанции",
          spawn: { x: 1.25, y: g, z: 1.35 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.6,
          waypoints: [{ ...a.kppExitMain }],
        },
        {
          id: "npc-ac6",
          role: "Оператор ТГ-1",
          spawn: { x: 0.85, y: g, z: -0.15 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.7,
          waypoints: [{ x: 1.1, y: g, z: 1.6 }, { ...a.kppExitMain }],
        },
      ],
      radSources: [
        {
          id: "rad-acute-1",
          label: "Энергоблок 1",
          position: { x: a.reactor1.x, y: g, z: a.reactor1.z },
          baseRateAt10mMicroSvH: 720,
          linkedHotspotId: "acute-block-1",
        },
        {
          id: "rad-acute-2",
          label: "Энергоблок 2",
          position: { x: a.reactor2.x, y: g, z: a.reactor2.z },
          baseRateAt10mMicroSvH: 690,
          linkedHotspotId: "acute-block-2",
        },
        {
          id: "rad-acute-oru",
          label: "Трансформатор Т-1",
          position: { x: 0.98, y: g, z: 0.08 },
          baseRateAt10mMicroSvH: 290,
          linkedHotspotId: "acute-oru-1",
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
      summary: "Затяжное тление и распределённое поверхностное загрязнение площадки.",
      focusZone: "cooling_towers",
      playerSpawn: { x: 1.14, y: g, z: 1.45 },
      fireTruckSpawn: { x: 1.25, y: g, z: 1.05 },
      fireTruckYaw: Math.PI,
      contaminationOrigin: { x: 1.18, y: g, z: 1.85 },
      contaminationRadiusMeters: 145,
      hotspots: [
        {
          id: "chronic-1",
          label: "Южная эстакада",
          position: { x: 1.02, y: g, z: 2.05 },
          elevationMeters: 0,
          radiusMeters: 7.0,
          intensity: 0.78,
          radSourceWeight: 0.3,
          behavior: "chronic",
        },
        {
          id: "chronic-2",
          label: "Сектор градирен",
          position: { x: 1.38, y: g, z: 2.65 },
          elevationMeters: 0,
          radiusMeters: 7.0,
          intensity: 0.74,
          radSourceWeight: 0.25,
          behavior: "chronic",
        },
        {
          id: "chronic-3",
          label: "Сектор машзала 1",
          position: { x: 0.45, y: g, z: 0.65 },
          elevationMeters: 0,
          radiusMeters: 6.2,
          intensity: 0.68,
          radSourceWeight: 0.25,
          behavior: "chronic",
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-lt1",
          role: "Инженер градирен",
          spawn: { x: 0.96, y: g, z: 1.68 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 3.6,
          waypoints: [{ x: 1.12, y: g, z: 2.85 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-lt2",
          role: "Техник ЦОРО",
          spawn: { x: 2.85, y: g, z: 1.35 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 3.8,
          waypoints: [{ x: 2.35, y: g, z: 2.85 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-lt3",
          role: "Специалист ГОиЧС",
          spawn: { x: 1.28, y: g, z: 1.75 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 3.9,
          waypoints: [{ ...a.kppExitMain }],
        },
        {
          id: "npc-lt4",
          role: "Лаборант ХЦ",
          spawn: { x: -0.38, y: g, z: 1.45 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 3.7,
          waypoints: [{ ...a.kppExitWest }],
        },
        {
          id: "npc-lt5",
          role: "Сотрудник АБК",
          spawn: { x: 2.95, y: g, z: 2.15 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 3.8,
          waypoints: [{ x: 1.85, y: g, z: 3.15 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-lt6",
          role: "Дежурный КПП",
          spawn: { x: 0.85, y: g, z: 2.75 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 3.5,
          waypoints: [{ ...a.kppExitMain }],
        },
      ],
      radSources: [
        {
          id: "rad-chronic-plaza",
          label: "След у градирен",
          position: { x: 1.18, y: g, z: 2.1 },
          baseRateAt10mMicroSvH: 48,
          linkedHotspotId: "chronic-1",
        },
        {
          id: "rad-chronic-south",
          label: "Отложения на площадке",
          position: { x: 1.38, y: g, z: 2.65 },
          baseRateAt10mMicroSvH: 34,
          linkedHotspotId: "chronic-2",
        },
        {
          id: "rad-chronic-th1",
          label: "Фон промплощадки",
          position: { x: 0.45, y: g, z: 0.65 },
          baseRateAt10mMicroSvH: 28,
          linkedHotspotId: "chronic-3",
        },
      ],
    },
  ];
}

export function getZoneCameraTarget(
  zone: SiteZoneId,
  analysis: SiteMetricsAnalysis,
): { position: Vec3Tuple; target: Vec3Tuple; sceneMode: "genplan" | "cutaway" } {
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
      };
    }
    case "turbine_hall_1":
      return {
        sceneMode: "genplan",
        target: { x: a.turbineHall1.x + 18 * s, y: g + 12 * s, z: a.turbineHall1.z },
        position: {
          x: a.turbineHall1.x + 115 * s,
          y: g + 62 * s,
          z: a.turbineHall1.z + 100 * s,
        },
      };
    case "turbine_hall_2":
      return {
        sceneMode: "genplan",
        target: { x: a.turbineHall2.x, y: g + 12 * s, z: a.turbineHall2.z },
        position: {
          x: a.turbineHall2.x + 110 * s,
          y: g + 62 * s,
          z: a.turbineHall2.z + 100 * s,
        },
      };
    case "reactor_1":
      return {
        sceneMode: "genplan",
        target: { x: a.reactor1.x, y: g + 25 * s, z: a.reactor1.z },
        position: {
          x: a.reactor1.x + 125 * s,
          y: g + 78 * s,
          z: a.reactor1.z + 118 * s,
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
      };
    case "center_plaza":
    default:
      return {
        sceneMode: "genplan",
        target: { x: a.playerSpawn.x, y: g + 14 * s, z: a.playerSpawn.z - 35 * s },
        position: {
          x: a.playerSpawn.x + 185 * s,
          y: g + 118 * s,
          z: a.playerSpawn.z + 205 * s,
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
