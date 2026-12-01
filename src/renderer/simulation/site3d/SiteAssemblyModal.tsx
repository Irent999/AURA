import { useEffect, useState, useCallback } from "react";
import {
  X,
  RotateCcw,
  Volume2,
  VolumeX,
  Droplets,
  Flame,
  Users,
  Radiation,
  Eye,
  EyeOff,
  Compass,
  Car,
  Footprints,
  Orbit,
  MapPin,
  ShieldAlert,
} from "lucide-react";
import { SiteAssemblyCanvas } from "./SiteAssemblyCanvas";
import { SITE_ZONE_LABELS } from "./scenarios";
import type {
  SimulationHudSnapshot,
  SiteMetricsAnalysis,
  SiteScenarioDefinition,
  SiteScenarioId,
  SiteZoneId,
  ViewControlMode,
} from "./types";

interface SiteAssemblyModalProps {
  isOpen: boolean;
  onClose: () => void;
  latitude: number;
  longitude: number;
  windDirection: number;
  windSpeed: number;
}

const ZONE_ORDER: SiteZoneId[] = [
  "center_plaza",
  "turbine_hall_1",
  "turbine_hall_2",
  "turbine_cutaway",
  "reactor_1",
  "cooling_towers",
  "kpp_exit",
];

function formatDoseRate(microSvH: number): string {
  if (microSvH >= 1000) {
    return `${(microSvH / 1000).toFixed(2)} мЗв/ч`;
  }
  return `${microSvH.toFixed(2)} мкЗв/ч`;
}

export function SiteAssemblyModal({
  isOpen,
  onClose,
  latitude,
  longitude,
  windDirection,
  windSpeed,
}: SiteAssemblyModalProps) {
  const [scenarioId, setScenarioId] = useState<SiteScenarioId>("turbine_fire");
  const [controlMode, setControlMode] = useState<ViewControlMode>("orbit");
  const [activeZone, setActiveZone] = useState<SiteZoneId>("turbine_hall_1");
  const [zoneJumpNonce, setZoneJumpNonce] = useState(0);
  const [resetNonce, setResetNonce] = useState(0);

  const [sirenActive, setSirenActive] = useState(false);
  const [truckHoseManual, setTruckHoseManual] = useState(false);
  const [handExtManual, setHandExtManual] = useState(false);
  const [hudHidden, setHudHidden] = useState(false);

  const [analysis, setAnalysis] = useState<SiteMetricsAnalysis | null>(null);
  const [scenarios, setScenarios] = useState<SiteScenarioDefinition[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hud, setHud] = useState<SimulationHudSnapshot | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSirenActive(false);
      setTruckHoseManual(false);
      setHandExtManual(false);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const handleAnalysisReady = useCallback(
    (nextAnalysis: SiteMetricsAnalysis, nextScenarios: SiteScenarioDefinition[]) => {
      setAnalysis(nextAnalysis);
      setScenarios(nextScenarios);
      setLoadError(null);
    },
    [],
  );

  const handleSelectScenario = (nextId: SiteScenarioId) => {
    setScenarioId(nextId);
    setTruckHoseManual(false);
    setHandExtManual(false);
    const matched = scenarios.find((s) => s.id === nextId);
    if (matched) {
      setActiveZone(matched.focusZone);
      setZoneJumpNonce((n) => n + 1);
    }
    setResetNonce((n) => n + 1);
  };

  const handleJumpZone = (zone: SiteZoneId) => {
    setActiveZone(zone);
    setZoneJumpNonce((n) => n + 1);
    if (zone === "turbine_cutaway" && controlMode !== "orbit") {
      setControlMode("orbit");
    }
  };

  const handleResetScenario = () => {
    setTruckHoseManual(false);
    setHandExtManual(false);
    setResetNonce((n) => n + 1);
  };

  if (!isOpen) return null;

  const activeScenario = scenarios.find((s) => s.id === scenarioId);
  const zoneColor =
    hud?.dosimeter.zoneClassification === "danger"
      ? "#ef4444"
      : hud?.dosimeter.zoneClassification === "high"
        ? "#f97316"
        : hud?.dosimeter.zoneClassification === "elevated"
          ? "#eab308"
          : "#10b981";

  return (
    <div
      className="fixed inset-0 z-[2000] flex flex-col"
      style={{ backgroundColor: "rgba(6, 10, 18, 0.94)" }}
      role="dialog"
      aria-modal="true"
      aria-label="3D-сборка АЭС и сценарии МЧС"
    >
      {/* Top Bar: Scenario Switcher + Mode Switcher + Close */}
      <header
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b flex-shrink-0"
        style={{ backgroundColor: "#0b111e", borderColor: "rgba(56, 189, 248, 0.22)" }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-cyan-400 flex-shrink-0" />
            <span className="text-sm font-bold text-slate-100 whitespace-nowrap">
              3D-сборка АЭС
            </span>
          </div>
          <span className="text-xs font-mono text-cyan-300/90 tabular-nums hidden sm:inline">
            {latitude.toFixed(3)}° N, {longitude.toFixed(3)}° E · 1:100
          </span>
        </div>

        {/* 4 Emergency Scenarios */}
        <div className="flex flex-wrap items-center gap-1">
          {(scenarios.length > 0
            ? scenarios
            : ([
                { id: "turbine_fire", shortTitle: "1. Пожар машзала" },
                { id: "containment_leak", shortTitle: "2. Выброс Блока 2" },
                { id: "switchyard_arc", shortTitle: "3. Пожар ОРУ-500" },
                { id: "evacuation_drill", shortTitle: "4. Учения МЧС" },
              ] as { id: SiteScenarioId; shortTitle: string }[])
          ).map((sc) => {
            const selected = sc.id === scenarioId;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => handleSelectScenario(sc.id)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap border ${
                  selected
                    ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/60"
                    : "bg-slate-900/90 text-slate-300 border-slate-700 hover:border-cyan-500/40"
                }`}
              >
                {sc.shortTitle}
              </button>
            );
          })}
        </div>

        {/* View / Control Mode + Close */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded border border-slate-700 bg-slate-900 p-0.5">
            {(
              [
                { id: "orbit", label: "Орбита", icon: Orbit },
                { id: "first_person", label: "Спасатель", icon: Footprints },
                { id: "fire_truck", label: "АЦ-40", icon: Car },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = controlMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setControlMode(m.id)}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors ${
                    active ? "bg-cyan-600 text-white" : "text-slate-300 hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">{m.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setHudHidden((h) => !h)}
            title={hudHidden ? "Показать панель HUD" : "Скрыть панель HUD"}
            className="p-1.5 rounded border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
          >
            {hudHidden ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Закрыть (Esc)"
            className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-500/40 bg-red-950/50 text-red-200 hover:bg-red-900/60 text-xs font-medium"
          >
            <X className="w-4 h-4" />
            <span className="hidden sm:inline">Закрыть</span>
          </button>
        </div>
      </header>

      {/* Main 3D WebGL Viewport */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <SiteAssemblyCanvas
          scenarioId={scenarioId}
          controlMode={controlMode}
          activeZone={activeZone}
          zoneJumpNonce={zoneJumpNonce}
          resetNonce={resetNonce}
          sirenActive={sirenActive}
          truckHoseManual={truckHoseManual}
          handExtinguisherManual={handExtManual}
          windDirectionDeg={windDirection}
          windSpeedMs={windSpeed}
          onAnalysisReady={handleAnalysisReady}
          onHudUpdate={setHud}
          onLoadError={setLoadError}
        />

        {/* Loading / Error State */}
        {!analysis && !loadError && (
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
            style={{ backgroundColor: "rgba(9, 14, 24, 0.85)" }}
          >
            <div className="px-5 py-4 rounded-xl border border-cyan-500/40 bg-slate-950 text-center space-y-1.5">
              <div className="text-sm font-semibold text-cyan-300">
                Загрузка 3D-сборки АЭС (/assembly.glb)…
              </div>
              <div className="text-xs text-slate-400">
                Расчёт центра промплощадки, масштаба 1:100 и геометрии Raycaster
              </div>
            </div>
          </div>
        )}

        {loadError && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-md px-5 py-4 rounded-xl border border-red-500/50 bg-slate-950 text-red-200 text-sm">
              Ошибка загрузки 3D-сборки: {loadError}
            </div>
          </div>
        )}

        {/* Top-Left Compact Dosimeter & MCHS Telemetry HUD (No backdrop-filter, No dosimeter sound) */}
        {!hudHidden && analysis && (
          <div
            className="absolute top-3 left-3 w-72 max-w-[calc(100vw-24px)] rounded-xl border p-3 space-y-2.5 pointer-events-auto"
            style={{
              backgroundColor: "rgba(11, 17, 30, 0.9)",
              borderColor: "rgba(56, 189, 248, 0.28)",
            }}
          >
            {/* Visual Dosimeter H*(10) */}
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                  <Radiation className="w-3.5 h-3.5 text-amber-400" />
                  <span>ДОЗИМЕТР H*(10) · без звука</span>
                </div>
                <div
                  className="text-xl font-bold font-mono tabular-nums mt-0.5"
                  style={{ color: zoneColor }}
                >
                  {hud ? formatDoseRate(hud.dosimeter.doseRateMicroSvH) : "0.14 мкЗв/ч"}
                </div>
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  Накоплено: {hud ? hud.dosimeter.accumulatedMicroSv.toFixed(3) : "0.000"} мкЗв
                </div>
              </div>
              <span
                className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase border"
                style={{
                  color: zoneColor,
                  borderColor: `${zoneColor}66`,
                  backgroundColor: `${zoneColor}18`,
                }}
              >
                {hud?.dosimeter.zoneClassification === "danger"
                  ? "ОПАСНО"
                  : hud?.dosimeter.zoneClassification === "high"
                    ? "ВЫСОКИЙ"
                    : hud?.dosimeter.zoneClassification === "elevated"
                      ? "ПОВЫШЕН"
                      : "НОРМА"}
              </span>
            </div>

            {/* Scenario Fires & Evacuation Counters */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Flame className="w-3 h-3 text-orange-400" />
                  Очаги пожара
                </div>
                <div className="text-sm font-bold font-mono text-orange-300 tabular-nums mt-0.5">
                  {hud ? `${hud.activeFires} / ${hud.totalFires}` : "—"}
                </div>
              </div>
              <div className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Users className="w-3 h-3 text-emerald-400" />
                  Эвакуация
                </div>
                <div className="text-sm font-bold font-mono text-emerald-300 tabular-nums mt-0.5">
                  {hud ? `${hud.evacuatedNpcs} / ${hud.totalNpcs}` : "—"}
                </div>
              </div>
            </div>

            {/* Scenario Description & Site Scale Specs */}
            {activeScenario && (
              <div className="text-[11px] leading-snug text-slate-300 border-t border-slate-800 pt-2">
                <span className="font-semibold text-cyan-300">{activeScenario.code}:</span>{" "}
                {activeScenario.summary}
              </div>
            )}

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 border-t border-slate-800 pt-1.5">
              <span className="flex items-center gap-1">
                <Compass className="w-3 h-3 text-cyan-400" />
                Ветер {windDirection}° ({windSpeed} м/с)
              </span>
              <span>
                {Math.round(analysis.siteWidthMeters)}×{Math.round(analysis.siteDepthMeters)} м
              </span>
            </div>

            <div className="text-[10px] text-slate-400 bg-slate-900/80 rounded px-2 py-1">
              {controlMode === "orbit" && "Мышь: вращение / зум · Колесо: масштаб"}
              {controlMode === "first_person" &&
                "WASD: шаг (Shift: бег) · Мышь/Q-E: обзор · F: огнетушитель"}
              {controlMode === "fire_truck" &&
                `W/S: газ/тормоз · A/D: руль · Space: лафетный ствол (${hud?.truckSpeedKmh ?? 0} км/ч)`}
            </div>
          </div>
        )}

        {/* Bottom Dock: Zone Navigation & MCHS Controls */}
        {!hudHidden && analysis && (
          <div
            className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border pointer-events-auto"
            style={{
              backgroundColor: "rgba(11, 17, 30, 0.92)",
              borderColor: "rgba(56, 189, 248, 0.25)",
            }}
          >
            {/* Zone Quick-Jump Pills (includes Turbine Hall & Cutaway) */}
            <div className="flex flex-wrap items-center gap-1">
              <span className="flex items-center gap-1 text-[10px] font-mono text-slate-400 mr-1">
                <MapPin className="w-3 h-3 text-cyan-400" />
                Зона:
              </span>
              {ZONE_ORDER.map((z) => {
                const isSelected = activeZone === z;
                return (
                  <button
                    key={z}
                    type="button"
                    onClick={() => handleJumpZone(z)}
                    className={`px-2 py-1 rounded text-[11px] font-medium transition-colors border ${
                      isSelected
                        ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/60"
                        : "bg-slate-900 text-slate-300 border-slate-700 hover:border-cyan-500/40"
                    }`}
                  >
                    {SITE_ZONE_LABELS[z]}
                  </button>
                );
              })}
            </div>

            {/* MCHS Tools: Siren + Water Hose + Extinguisher + Reset */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSirenActive((s) => !s)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                  sirenActive
                    ? "bg-blue-600/30 text-blue-200 border-blue-400"
                    : "bg-slate-900 text-slate-300 border-slate-700 hover:border-blue-500/50"
                }`}
              >
                {sirenActive ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                Сирена АЦ-40
              </button>

              <button
                type="button"
                onClick={() => setTruckHoseManual((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                  truckHoseManual || hud?.truckHoseActive
                    ? "bg-sky-600/30 text-sky-200 border-sky-400"
                    : "bg-slate-900 text-slate-300 border-slate-700 hover:border-sky-500/50"
                }`}
              >
                <Droplets className="w-3.5 h-3.5" />
                Лафетный ствол
              </button>

              <button
                type="button"
                onClick={() => setHandExtManual((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                  handExtManual || hud?.handExtinguisherActive
                    ? "bg-emerald-600/30 text-emerald-200 border-emerald-400"
                    : "bg-slate-900 text-slate-300 border-slate-700 hover:border-emerald-500/50"
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                Огнетушитель
              </button>

              <button
                type="button"
                onClick={handleResetScenario}
                className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
                title="Перезапустить сценарий"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Сброс
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
