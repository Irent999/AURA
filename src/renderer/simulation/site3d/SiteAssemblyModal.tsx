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
  Layers,
} from "lucide-react";
import { SiteAssemblyCanvas } from "./SiteAssemblyCanvas";
import { SCENARIO_LABELS, SITE_ZONE_LABELS } from "./scenarios";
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
  initialScenarioId?: SiteScenarioId;
  initialMchsActive?: boolean;
  onScenarioChange?: (id: SiteScenarioId) => void;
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

const SCENARIO_ORDER: SiteScenarioId[] = ["plume", "puff", "shortTerm", "longTerm"];

const SHORT_SCENARIO_LABELS: Record<SiteScenarioId, string> = {
  plume: "Непрерывный",
  puff: "Разовый (пафф)",
  shortTerm: "Острый",
  longTerm: "Долговременный",
};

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
  initialScenarioId = "plume",
  initialMchsActive = false,
  onScenarioChange,
}: SiteAssemblyModalProps) {
  const [scenarioId, setScenarioId] = useState<SiteScenarioId>(initialScenarioId);
  const [controlMode, setControlMode] = useState<ViewControlMode>(
    initialMchsActive ? "fire_truck" : "orbit",
  );
  const [activeZone, setActiveZone] = useState<SiteZoneId>("turbine_hall_1");
  const [zoneJumpNonce, setZoneJumpNonce] = useState(0);
  const [resetNonce, setResetNonce] = useState(0);

  const [mchsActive, setMchsActive] = useState(initialMchsActive);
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

    setScenarioId(initialScenarioId);
    setMchsActive(initialMchsActive);
    setControlMode(initialMchsActive ? "fire_truck" : "orbit");
    if (initialMchsActive) {
      setSirenActive(true);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, initialScenarioId, initialMchsActive, onClose]);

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
    onScenarioChange?.(nextId);
    setTruckHoseManual(false);
    setHandExtManual(false);
    const matched = scenarios.find((s) => s.id === nextId);
    if (matched) {
      setActiveZone(matched.focusZone);
      setZoneJumpNonce((n) => n + 1);
    }
    setResetNonce((n) => n + 1);
  };

  const handleToggleMchs = () => {
    const next = !mchsActive;
    setMchsActive(next);
    if (next) {
      setControlMode("fire_truck");
      setSirenActive(true);
      setHudHidden(false);
    } else {
      setSirenActive(false);
      setTruckHoseManual(false);
      setHandExtManual(false);
      setControlMode("orbit");
    }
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
      style={{ backgroundColor: "#060a12" }}
      role="dialog"
      aria-modal="true"
      aria-label="3D-сборка АЭС и управление МЧС"
    >
      {/* Sleek Single-Row Header */}
      <header
        className="h-12 px-4 border-b flex items-center justify-between gap-3 flex-shrink-0"
        style={{ backgroundColor: "#0b111e", borderColor: "rgba(56, 189, 248, 0.18)" }}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-shrink-0">
          <span className="text-sm font-semibold text-slate-100 whitespace-nowrap">
            3D-сборка АЭС
          </span>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums hidden lg:inline">
            {latitude.toFixed(3)}° N, {longitude.toFixed(3)}° E
          </span>
        </div>

        {/* Compact Segmented 4-Scenario Switcher */}
        <div
          className="flex items-center rounded-lg border border-slate-700/90 bg-slate-900/90 p-0.5 overflow-x-auto max-w-full"
          role="tablist"
          aria-label="Сценарии выброса"
        >
          {SCENARIO_ORDER.map((id) => {
            const selected = id === scenarioId;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => handleSelectScenario(id)}
                title={SCENARIO_LABELS[id]}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  selected
                    ? "bg-cyan-600 text-white"
                    : "text-slate-300 hover:text-white hover:bg-slate-800/80"
                }`}
              >
                {SHORT_SCENARIO_LABELS[id]}
              </button>
            );
          })}
        </div>

        {/* Right Controls: MCHS + Mode + HUD + Close */}
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={handleToggleMchs}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border transition-colors ${
              mchsActive
                ? "bg-red-600 text-white border-red-400"
                : "bg-red-950/70 text-red-200 border-red-500/50 hover:bg-red-900/80"
            }`}
            title="Активировать режим реагирования МЧС (АЦ-40, сирена, тушение, эвакуация)"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            МЧС
          </button>

          <div className="flex items-center rounded-lg border border-slate-700/90 bg-slate-900/90 p-0.5">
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
                  title={m.label}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors ${
                    active ? "bg-slate-700 text-white" : "text-slate-400 hover:text-white"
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
            title={hudHidden ? "Показать интерфейс" : "Скрыть интерфейс"}
            className="p-1.5 rounded-md border border-slate-700/90 bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800"
          >
            {hudHidden ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Закрыть (Esc)"
            className="p-1.5 rounded-md border border-slate-700/90 bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main 3D Viewport */}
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

        {!analysis && !loadError && (
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
            style={{ backgroundColor: "rgba(9, 14, 24, 0.85)" }}
          >
            <div className="px-5 py-3.5 rounded-lg border border-slate-700 bg-slate-950 text-center">
              <div className="text-sm font-medium text-cyan-300">Загрузка 3D-сборки АЭС…</div>
            </div>
          </div>
        )}

        {loadError && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-md px-5 py-4 rounded-lg border border-red-500/50 bg-slate-950 text-red-200 text-sm">
              Ошибка загрузки: {loadError}
            </div>
          </div>
        )}

        {/* Compact Top-Left Dosimeter Card (visual only — zero dosimeter audio) */}
        {!hudHidden && analysis && (
          <div
            className="absolute top-3 left-3 w-64 max-w-[calc(100vw-24px)] rounded-lg border p-3 space-y-2 pointer-events-auto"
            style={{
              backgroundColor: "rgba(11, 17, 30, 0.9)",
              borderColor: "rgba(56, 189, 248, 0.22)",
            }}
          >
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
              <div>
                <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                  <Radiation className="w-3 h-3 text-amber-400" />
                  <span>H*(10)</span>
                </div>
                <div
                  className="text-lg font-bold font-mono tabular-nums mt-0.5"
                  style={{ color: zoneColor }}
                >
                  {hud ? formatDoseRate(hud.dosimeter.doseRateMicroSvH) : "0.14 мкЗв/ч"}
                </div>
                <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                  Доза: {hud ? hud.dosimeter.accumulatedMicroSv.toFixed(3) : "0.000"} мкЗв
                </div>
              </div>
              <span
                className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase border"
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

            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <div className="rounded bg-slate-900/90 border border-slate-800 px-2 py-1 flex items-center justify-between">
                <span className="flex items-center gap-1 text-[11px] text-slate-400">
                  <Flame className="w-3 h-3 text-orange-400" />
                  Очаги
                </span>
                <span className="font-mono font-semibold text-orange-300 tabular-nums">
                  {hud ? `${hud.activeFires}/${hud.totalFires}` : "—"}
                </span>
              </div>
              <div className="rounded bg-slate-900/90 border border-slate-800 px-2 py-1 flex items-center justify-between">
                <span className="flex items-center gap-1 text-[11px] text-slate-400">
                  <Users className="w-3 h-3 text-emerald-400" />
                  КПП
                </span>
                <span className="font-mono font-semibold text-emerald-300 tabular-nums">
                  {hud ? `${hud.evacuatedNpcs}/${hud.totalNpcs}` : "—"}
                </span>
              </div>
            </div>

            {activeScenario && (
              <div className="text-[11px] leading-snug text-slate-300 pt-0.5">
                {activeScenario.summary}
              </div>
            )}

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 border-t border-slate-800 pt-1.5">
              <span className="flex items-center gap-1">
                <Compass className="w-3 h-3 text-cyan-400" />
                {windDirection}° · {windSpeed} м/с
              </span>
              <span>
                {controlMode === "orbit" && "Мышь: обзор"}
                {controlMode === "first_person" && "WASD · Shift · F"}
                {controlMode === "fire_truck" && `WASD · Space (${hud?.truckSpeedKmh ?? 0} км/ч)`}
              </span>
            </div>
          </div>
        )}

        {/* Compact Centered Bottom Toolbar */}
        {!hudHidden && analysis && (
          <div
            className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[calc(100vw-24px)] flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border pointer-events-auto"
            style={{
              backgroundColor: "rgba(11, 17, 30, 0.92)",
              borderColor: "rgba(56, 189, 248, 0.22)",
            }}
          >
            {/* Compact Zone Selector */}
            <label className="flex items-center gap-1.5 text-xs text-slate-300">
              <MapPin className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
              <select
                value={activeZone}
                onChange={(e) => handleJumpZone(e.target.value as SiteZoneId)}
                aria-label="Выбор зоны камеры"
                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                {ZONE_ORDER.map((z) => (
                  <option key={z} value={z}>
                    {SITE_ZONE_LABELS[z]}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={() =>
                handleJumpZone(
                  activeZone === "turbine_cutaway" ? "turbine_hall_1" : "turbine_cutaway",
                )
              }
              className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border transition-colors ${
                activeZone === "turbine_cutaway"
                  ? "bg-cyan-600/30 text-cyan-200 border-cyan-400"
                  : "bg-slate-900 text-slate-300 border-slate-700 hover:border-cyan-500/50"
              }`}
              title="Разрез машзала ВВЭР-1000"
            >
              <Layers className="w-3.5 h-3.5" />
              Разрез
            </button>

            <div className="h-4 w-px bg-slate-700 mx-0.5 hidden sm:block" />

            {/* MCHS Actions */}
            <button
              type="button"
              onClick={() => setSirenActive((s) => !s)}
              className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border transition-colors ${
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
              Сирена
            </button>

            <button
              type="button"
              onClick={() => setTruckHoseManual((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border transition-colors ${
                truckHoseManual || hud?.truckHoseActive
                  ? "bg-sky-600/30 text-sky-200 border-sky-400"
                  : "bg-slate-900 text-slate-300 border-slate-700 hover:border-sky-500/50"
              }`}
            >
              <Droplets className="w-3.5 h-3.5" />
              Ствол
            </button>

            <button
              type="button"
              onClick={() => setHandExtManual((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border transition-colors ${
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
              className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border border-slate-700 bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800"
              title="Сбросить сценарий"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Сброс
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
