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
  center_plaza: "Центральная площадка",
  turbine_hall_1: "Машзал Блок 1",
  turbine_hall_2: "Машзал Блок 2",
  turbine_cutaway: "Разрез машзала ВВЭР-1000",
  reactor_1: "Реактор Блок 1",
  cooling_towers: "Градирни",
  kpp_exit: "КПП / Выход",
};

function buildStandardExits(analysis: SiteMetricsAnalysis): EmergencyExitSpec[] {
  return [
    {
      id: "exit_kpp_main",
      label: "КПП-1 Южный выход",
      position: { ...analysis.anchors.kppExitMain },
      facingYaw: 0,
    },
    {
      id: "exit_kpp_west",
      label: "КПП-2 Западный выход",
      position: { ...analysis.anchors.kppExitWest },
      facingYaw: Math.PI / 2,
    },
  ];
}

export function getScenarioDefinitions(analysis: SiteMetricsAnalysis): SiteScenarioDefinition[] {
  const a = analysis.anchors;
  const g = analysis.groundBaseY;
  const exits = buildStandardExits(analysis);

  // Midpoint avenues verified obstacle-free on the NPP Genplan:
  // Central Avenue x ≈ 1.0..1.25 (between Unit 1 and Unit 2)
  // East Yard x ≈ 2.85..3.25
  // South Promenade z ≈ 1.05..3.75
  return [
    {
      id: "turbine_fire",
      title: "Пожар маслосистемы машзала Блока 1",
      shortTitle: "1. Пожар машзала",
      code: "ЧС-01",
      severity: "critical",
      summary:
        "Возгорание турбинного масла у Блока 1 (машзал) и задымление проезда; эвакуация смены к КПП, тушение лафетным стволом.",
      focusZone: "turbine_hall_1",
      playerSpawn: { x: 1.12, y: g, z: 0.72 },
      fireTruckSpawn: { x: 1.24, y: g, z: 0.38 },
      fireTruckYaw: Math.PI + 0.35,
      hotspots: [
        {
          id: "fire-th1-east",
          label: "Маслобак ТГ-1 (Восточный фасад машзала)",
          position: { x: 0.45, y: g, z: -0.34 },
          radiusMeters: 7.5,
          intensity: 1.0,
          radSourceWeight: 0.35,
        },
        {
          id: "fire-th1-south",
          label: "Маслопровод машзала Блока 1",
          position: { x: 0.88, y: g, z: -0.18 },
          radiusMeters: 6.0,
          intensity: 0.92,
          radSourceWeight: 0.2,
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-1",
          role: "Оператор турбины",
          spawn: { x: 0.82, y: g, z: -0.02 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.8,
          waypoints: [{ x: 1.08, y: g, z: 0.55 }, { x: 1.14, y: g, z: 2.2 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-2",
          role: "Машинист-обходчик",
          spawn: { x: 0.78, y: g, z: 0.25 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.3,
          waypoints: [{ x: 1.06, y: g, z: 1.15 }, { x: 1.14, y: g, z: 2.65 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-3",
          role: "Инженер ЭЦ",
          spawn: { x: -0.45, y: g, z: 0.1 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.6,
          waypoints: [{ x: -0.68, y: g, z: 0.65 }, { ...a.kppExitWest }],
        },
        {
          id: "npc-4",
          role: "Дежурный дозиметрист",
          spawn: { x: 1.04, y: g, z: 0.12 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.1,
          waypoints: [{ x: 1.12, y: g, z: 1.65 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-5",
          role: "Техник ОВ",
          spawn: { x: 1.32, y: g, z: 0.95 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.0,
          waypoints: [{ x: 1.2, y: g, z: 2.4 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-6",
          role: "Сменный мастер",
          spawn: { x: -0.48, y: g, z: 0.65 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.4,
          waypoints: [{ ...a.kppExitWest }],
        },
      ],
      radSources: [
        {
          id: "rad-th1",
          label: "Аэрозольный шлейф машзала 1",
          position: { x: 0.45, y: g, z: -0.34 },
          baseRateAt10mMicroSvH: 85,
          linkedHotspotId: "fire-th1-east",
        },
        {
          id: "rad-r1",
          label: "Реакторный корпус Блока 1",
          position: { x: 0.45, y: g, z: -1.35 },
          baseRateAt10mMicroSvH: 140,
        },
      ],
    },
    {
      id: "containment_leak",
      title: "Локальный выброс и задымление Блока 2",
      shortTitle: "2. Выброс Блока 2",
      code: "РБ-02",
      severity: "high",
      summary:
        "Разгерметизация венткороба между реакторным отделением и машзалом Блока 2; повышенный фон H*(10), ветровой перенос активности.",
      focusZone: "turbine_hall_2",
      playerSpawn: { x: 1.16, y: g, z: -0.55 },
      fireTruckSpawn: { x: 1.25, y: g, z: -0.15 },
      fireTruckYaw: Math.PI / 2,
      hotspots: [
        {
          id: "fire-b2-vent",
          label: "Вентшахта Блока 2 (задымление)",
          position: { x: 1.44, y: g, z: -1.05 },
          radiusMeters: 7.0,
          intensity: 0.95,
          radSourceWeight: 0.65,
        },
        {
          id: "fire-b2-cable",
          label: "Кабельная галерея Блока 2",
          position: { x: 2.86, y: g, z: -0.45 },
          radiusMeters: 6.5,
          intensity: 0.88,
          radSourceWeight: 0.4,
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-b2-1",
          role: "ВИУР Блока 2",
          spawn: { x: 1.28, y: g, z: -0.78 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.1,
          waypoints: [{ x: 1.18, y: g, z: 0.55 }, { x: 1.15, y: g, z: 2.35 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-b2-2",
          role: "Оператор СПОТ",
          spawn: { x: 2.88, y: g, z: -0.12 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.5,
          waypoints: [{ x: 2.88, y: g, z: 1.15 }, { x: 1.35, y: g, z: 2.45 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-b2-3",
          role: "Дозиметрист ОРБ",
          spawn: { x: 1.32, y: g, z: 0.18 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.2,
          waypoints: [{ x: 1.2, y: g, z: 1.8 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-b2-4",
          role: "Слесарь РТО",
          spawn: { x: 2.85, y: g, z: 0.65 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.7,
          waypoints: [{ x: 2.75, y: g, z: 2.15 }, { x: 1.45, y: g, z: 3.1 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-b2-5",
          role: "Инженер КИПиА",
          spawn: { x: 0.96, y: g, z: 0.42 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.6,
          waypoints: [{ x: -0.45, y: g, z: 0.9 }, { ...a.kppExitWest }],
        },
        {
          id: "npc-b2-6",
          role: "Дежурный смены",
          spawn: { x: 1.22, y: g, z: 0.95 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.9,
          waypoints: [{ ...a.kppExitMain }],
        },
      ],
      radSources: [
        {
          id: "rad-b2-core",
          label: "Протечка вентконтура Блок 2",
          position: { x: 1.44, y: g, z: -1.05 },
          baseRateAt10mMicroSvH: 920,
          linkedHotspotId: "fire-b2-vent",
        },
        {
          id: "rad-b2-stack",
          label: "Венттруба ВТ-2",
          position: { x: 2.91, y: g, z: -1.83 },
          baseRateAt10mMicroSvH: 380,
        },
      ],
    },
    {
      id: "switchyard_arc",
      title: "Авария и пожар на подстанции ОРУ-500 кВ",
      shortTitle: "3. Пожар ОРУ-500",
      code: "ЭП-03",
      severity: "elevated",
      summary:
        "Короткое замыкание силовых трансформаторов блочных подстанций; ликвидация очагов в центральной галерее и на восточном узле.",
      focusZone: "center_plaza",
      playerSpawn: { x: 1.15, y: g, z: 0.85 },
      fireTruckSpawn: { x: 1.22, y: g, z: 0.52 },
      fireTruckYaw: Math.PI - 0.25,
      hotspots: [
        {
          id: "fire-oru-1",
          label: "Блочный трансформатор Т-1",
          position: { x: 0.98, y: g, z: 0.08 },
          radiusMeters: 6.5,
          intensity: 1.0,
          radSourceWeight: 0.1,
        },
        {
          id: "fire-oru-2",
          label: "Трансформатор связи Т-2",
          position: { x: 2.88, y: g, z: 0.14 },
          radiusMeters: 7.0,
          intensity: 0.94,
          radSourceWeight: 0.1,
        },
        {
          id: "fire-oru-3",
          label: "Шинный портал ОРУ",
          position: { x: 1.22, y: g, z: -0.22 },
          radiusMeters: 5.5,
          intensity: 0.85,
          radSourceWeight: 0.05,
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-oru-1",
          role: "Дежурный электромонтер",
          spawn: { x: 1.05, y: g, z: 0.45 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 5.0,
          waypoints: [{ x: 1.15, y: g, z: 2.15 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-oru-2",
          role: "Мастер РЗА",
          spawn: { x: 2.86, y: g, z: 0.55 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.7,
          waypoints: [{ x: 2.86, y: g, z: 1.95 }, { x: 1.42, y: g, z: 3.1 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-oru-3",
          role: "Инженер ОРУ",
          spawn: { x: 2.95, y: g, z: -0.45 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.5,
          waypoints: [{ x: 3.05, y: g, z: 1.3 }, { x: 1.55, y: g, z: 2.95 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-oru-4",
          role: "Связист",
          spawn: { x: -0.45, y: g, z: 0.4 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.4,
          waypoints: [{ ...a.kppExitWest }],
        },
        {
          id: "npc-oru-5",
          role: "Техник подстанции",
          spawn: { x: 1.25, y: g, z: 1.35 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.9,
          waypoints: [{ ...a.kppExitMain }],
        },
      ],
      radSources: [
        {
          id: "rad-oru-bg",
          label: "Фон промплощадки АЭС",
          position: { x: 1.15, y: g, z: -0.4 },
          baseRateAt10mMicroSvH: 18,
          linkedHotspotId: "fire-oru-1",
        },
      ],
    },
    {
      id: "evacuation_drill",
      title: "Комплексная тренировка МЧС и эвакуация персонала",
      shortTitle: "4. Учения МЧС",
      code: "УТ-04",
      severity: "drill",
      summary:
        "Отработка маршрутов эвакуации от градирен и административного корпуса к КПП-1/КПП-2, тренировочное тушение учебных очагов.",
      focusZone: "cooling_towers",
      playerSpawn: { x: 1.14, y: g, z: 1.45 },
      fireTruckSpawn: { x: 1.25, y: g, z: 1.05 },
      fireTruckYaw: Math.PI,
      hotspots: [
        {
          id: "fire-drill-1",
          label: "Учебный очаг №1 (Южная эстакада)",
          position: { x: 1.02, y: g, z: 2.05 },
          radiusMeters: 6.0,
          intensity: 0.85,
          radSourceWeight: 0.05,
        },
        {
          id: "fire-drill-2",
          label: "Учебный очаг №2 (Градирни 1/2)",
          position: { x: 1.38, y: g, z: 2.65 },
          radiusMeters: 6.5,
          intensity: 0.85,
          radSourceWeight: 0.05,
        },
      ],
      exits,
      npcs: [
        {
          id: "npc-dr-1",
          role: "Инженер градирен",
          spawn: { x: 0.96, y: g, z: 1.68 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.4,
          waypoints: [{ x: 1.12, y: g, z: 2.85 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-dr-2",
          role: "Техник ЦОРО",
          spawn: { x: 2.85, y: g, z: 1.35 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.6,
          waypoints: [{ x: 2.35, y: g, z: 2.85 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-dr-3",
          role: "Специалист ГОиЧС",
          spawn: { x: 1.28, y: g, z: 1.75 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.8,
          waypoints: [{ ...a.kppExitMain }],
        },
        {
          id: "npc-dr-4",
          role: "Лаборант ХЦ",
          spawn: { x: -0.52, y: g, z: 1.45 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.2,
          waypoints: [{ ...a.kppExitWest }],
        },
        {
          id: "npc-dr-5",
          role: "Сотрудник АБК",
          spawn: { x: 2.95, y: g, z: 2.15 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.5,
          waypoints: [{ x: 1.85, y: g, z: 3.3 }, { ...a.kppExitMain }],
        },
        {
          id: "npc-dr-6",
          role: "Охранник КПП",
          spawn: { x: 0.85, y: g, z: 2.75 },
          targetExitId: "exit_kpp_main",
          speedMetersPerSec: 4.1,
          waypoints: [{ ...a.kppExitMain }],
        },
        {
          id: "npc-dr-7",
          role: "Стажер смены",
          spawn: { x: -0.45, y: g, z: 0.85 },
          targetExitId: "exit_kpp_west",
          speedMetersPerSec: 4.7,
          waypoints: [{ ...a.kppExitWest }],
        },
      ],
      radSources: [
        {
          id: "rad-drill-calib",
          label: "Контрольный источник (учебная метка)",
          position: { x: 1.02, y: g, z: 2.05 },
          baseRateAt10mMicroSvH: 12,
          linkedHotspotId: "fire-drill-1",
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
          x: a.turbineHall1.x + 110 * s,
          y: g + 58 * s,
          z: a.turbineHall1.z + 95 * s,
        },
      };
    case "turbine_hall_2":
      return {
        sceneMode: "genplan",
        target: { x: a.turbineHall2.x, y: g + 12 * s, z: a.turbineHall2.z },
        position: {
          x: a.turbineHall2.x + 105 * s,
          y: g + 58 * s,
          z: a.turbineHall2.z + 95 * s,
        },
      };
    case "reactor_1":
      return {
        sceneMode: "genplan",
        target: { x: a.reactor1.x, y: g + 25 * s, z: a.reactor1.z },
        position: {
          x: a.reactor1.x + 120 * s,
          y: g + 75 * s,
          z: a.reactor1.z + 115 * s,
        },
      };
    case "cooling_towers":
      return {
        sceneMode: "genplan",
        target: { x: a.coolingTowers.x, y: g + 22 * s, z: a.coolingTowers.z },
        position: {
          x: a.coolingTowers.x + 145 * s,
          y: g + 85 * s,
          z: a.coolingTowers.z + 135 * s,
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
        target: { x: a.playerSpawn.x, y: g + 12 * s, z: a.playerSpawn.z - 25 * s },
        position: {
          x: a.playerSpawn.x + 165 * s,
          y: g + 105 * s,
          z: a.playerSpawn.z + 190 * s,
        },
      };
  }
}

/**
 * Computes live ambient dose equivalent rate H*(10) in microSv/h from active scenario sources,
 * wind dispersion alignment, and natural NPP background (0.14 uSv/h). Visual HUD only — no audio.
 */
export function computeLiveDosimeter(
  probePos: Vec3Tuple,
  windDirDeg: number,
  windSpeedMs: number,
  sources: RadiologicalSourceSpec[],
  hotspotIntensities: Record<string, number>,
  unitScale: number,
): DosimeterReading {
  const naturalBackground = 0.14;
  let totalMicroSvH = naturalBackground;
  let nearestLabel = "Естественный фон площадки";
  let nearestDistMeters = Infinity;

  const windRad = (windDirDeg * Math.PI) / 180;
  const wx = Math.sin(windRad);
  const wz = -Math.cos(windRad);

  for (const src of sources) {
    const dxMeters = (probePos.x - src.position.x) / unitScale;
    const dzMeters = (probePos.z - src.position.z) / unitScale;
    const distMeters = Math.max(2.0, Math.hypot(dxMeters, dzMeters));

    if (distMeters < nearestDistMeters) {
      nearestDistMeters = distMeters;
      nearestLabel = src.label;
    }

    const fireFactor = src.linkedHotspotId
      ? 0.22 + 0.78 * Math.max(0, hotspotIntensities[src.linkedHotspotId] ?? 1)
      : 1.0;

    // Inverse-square attenuation normalized to 10 m reference + downwind aerosol boost
    const invSq = Math.pow(10 / distMeters, 1.85);
    const dirAlign = (dxMeters * wx + dzMeters * wz) / distMeters;
    const windBoost = dirAlign > 0 ? 1 + dirAlign * Math.min(1.6, windSpeedMs * 0.18) : 1.0;

    totalMicroSvH += src.baseRateAt10mMicroSvH * fireFactor * invSq * windBoost;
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
