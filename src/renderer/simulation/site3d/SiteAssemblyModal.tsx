import { useEffect, useState, useCallback } from "react";
import {
  ArrowLeft,
  RotateCcw,
  Volume2,
  VolumeX,
  Droplets,
  Flame,
  Radiation,
  Compass,
  Car,
  Footprints,
  Orbit,
  ShieldAlert,
  Layers,
  Glasses,
  SplitSquareHorizontal,
} from "lucide-react";
import { SiteAssemblyCanvas } from "./SiteAssemblyCanvas";
import { setSiteModalActive } from "./assemblyAnalyzer";
import { SCENARIO_LABELS, SITE_ZONE_LABELS } from "./scenarios";
import type {
  HeldToolId,
  SectionCutOrientation,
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
  "reactor_1",
  "turbine_hall_1",
  "turbine_hall_2",
  "oru_switchyard",
  "cooling_towers",
  "kpp_exit",
];

const SCENARIO_ORDER: SiteScenarioId[] = ["plume", "puff", "shortTerm", "longTerm"];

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
  const [heldTool, setHeldTool] = useState<HeldToolId>(
    initialMchsActive ? "extinguisher" : "dosimeter",
  );
  const [activeZone, setActiveZone] = useState<SiteZoneId>("turbine_hall_1");
  const [zoneJumpNonce, setZoneJumpNonce] = useState(0);
  const [resetNonce, setResetNonce] = useState(0);
  const [vrToggleNonce, setVrToggleNonce] = useState(0);

  const [mchsActive, setMchsActive] = useState(initialMchsActive);
  const [sirenActive, setSirenActive] = useState(false);
  const [waterSprayManual, setWaterSprayManual] = useState(false);
  const [foamSprayManual, setFoamSprayManual] = useState(false);

  const [sectionMode, setSectionMode] = useState<SectionCutOrientation>("off");
  const [sectionLevel, setSectionLevel] = useState<number>(0.36);
  const [splitReactorView, setSplitReactorView] = useState(false);
  const [vrNotice, setVrNotice] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<SiteMetricsAnalysis | null>(null);
  const [scenarios, setScenarios] = useState<SiteScenarioDefinition[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hud, setHud] = useState<SimulationHudSnapshot | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSirenActive(false);
      setWaterSprayManual(false);
      setFoamSprayManual(false);
      setSplitReactorView(false);
      setSectionMode("off");
      setVrNotice(null);
      return;
    }

    setScenarioId(initialScenarioId);
    setMchsActive(initialMchsActive);
    setControlMode(initialMchsActive ? "fire_truck" : "orbit");
    setHeldTool(initialMchsActive ? "extinguisher" : "dosimeter");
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

  useEffect(() => {
    if (!isOpen) return;
    setSiteModalActive(true);
    return () => {
      setSiteModalActive(false);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!vrNotice) return;
    const t = window.setTimeout(() => setVrNotice(null), 10_000);
    return () => window.clearTimeout(t);
  }, [vrNotice]);

  const handleAnalysisReady = useCallback(
    (nextAnalysis: SiteMetricsAnalysis, nextScenarios: SiteScenarioDefinition[]) => {
      setAnalysis(nextAnalysis);
      setScenarios(nextScenarios);
      setLoadError(null);
    },
    [],
  );

  const handleToggleSiren = useCallback(() => {
    setSirenActive((s) => !s);
  }, []);

  const handleActivateMchs = useCallback(() => {
    setMchsActive(true);
  }, []);

  const handleSelectScenario = (nextId: SiteScenarioId) => {
    setScenarioId(nextId);
    onScenarioChange?.(nextId);
    setWaterSprayManual(false);
    setFoamSprayManual(false);
    const matched = scenarios.find((s) => s.id === nextId);
    if (matched) {
      setActiveZone(matched.focusZone);
    }
    setResetNonce((n) => n + 1);
  };

  const handleToggleMchs = () => {
    const next = !mchsActive;
    setMchsActive(next);
    if (next) {
      setSplitReactorView(false);
      if (heldTool === "dosimeter") {
        setHeldTool("extinguisher");
      }
    } else {
      setSirenActive(false);
      setWaterSprayManual(false);
      setFoamSprayManual(false);
      if (controlMode === "fire_truck") {
        setControlMode("orbit");
      }
    }
  };

  const handleSelectTool = useCallback(
    (tool: HeldToolId) => {
      setHeldTool(tool);
      setSplitReactorView(false);
      if (tool !== "dosimeter") {
        setMchsActive(true);
      }
      if (tool !== "extinguisher") {
        setFoamSprayManual(false);
      }
      if (tool !== "hose") {
        setWaterSprayManual(false);
      }
      if (controlMode === "orbit") {
        setControlMode("first_person");
      }
    },
    [controlMode],
  );

  const handleJumpZone = (zone: SiteZoneId) => {
    setSplitReactorView(false);
    setActiveZone(zone);
    setZoneJumpNonce((n) => n + 1);
    // Keep "Прогулка" active so selecting Reactor / Turbine Hall / ORU teleports the walking player directly there
    if (controlMode === "fire_truck") {
      setControlMode("orbit");
    }
  };

  const handleResetScenario = () => {
    setWaterSprayManual(false);
    setFoamSprayManual(false);
    setResetNonce((n) => n + 1);
  };

  const handleToggleSectionMode = () => {
    setSplitReactorView(false);
    if (sectionMode === "off") {
      setSectionMode("horizontal");
      setSectionLevel(0.36);
    } else {
      setSectionMode("off");
    }
  };

  const handleSelectSectionOrientation = (orientation: SectionCutOrientation) => {
    setSplitReactorView(false);
    setSectionMode(orientation);
    if (orientation === "horizontal") {
      setSectionLevel(0.36);
    } else if (orientation === "vertical") {
      setSectionLevel(0.16);
    }
  };

  const handleToggleSplitReactor = () => {
    const next = !splitReactorView;
    setSplitReactorView(next);
    if (next) {
      if (activeZone === "turbine_cutaway") {
        setActiveZone("reactor_1");
        setZoneJumpNonce((n) => n + 1);
      }
      if (controlMode !== "orbit") {
        setControlMode("orbit");
      }
    }
  };

  const handleToggleWaterSpray = () => {
    if (controlMode === "fire_truck") {
      setWaterSprayManual((v) => !v);
      return;
    }
    if (controlMode === "orbit") {
      setControlMode("first_person");
    }
    setFoamSprayManual(false);
    setHeldTool("hose");
    setWaterSprayManual((v) => !v);
  };

  const handleToggleFoamSpray = () => {
    if (controlMode === "fire_truck") {
      setControlMode("first_person");
    } else if (controlMode === "orbit") {
      setControlMode("first_person");
    }
    setWaterSprayManual(false);
    setHeldTool("extinguisher");
    setFoamSprayManual((v) => !v);
  };

  if (!isOpen) return null;

  const zoneColor =
    hud?.dosimeter.zoneClassification === "danger"
      ? "#ef4444"
      : hud?.dosimeter.zoneClassification === "high"
        ? "#f97316"
        : hud?.dosimeter.zoneClassification === "elevated"
          ? "#eab308"
          : "#10b981";

  const statusText =
    hud?.dosimeter.zoneClassification === "danger"
      ? "ОПАСНО"
      : hud?.dosimeter.zoneClassification === "high"
        ? "ВЫСОКИЙ"
        : hud?.dosimeter.zoneClassification === "elevated"
          ? "ПОВЫШЕН"
          : "НОРМА";

  const contextHint =
    vrNotice ??
    (controlMode === "fire_truck"
      ? (hud?.contextActionLabel ??
        "WASD — езда · E — выйти к рукаву · H — сирена · Space/F — лафетный ствол")
      : controlMode === "first_person"
        ? (hud?.contextActionLabel ??
          (mchsActive && hud?.hoseConnected
            ? `Рукав ${hud.hoseLengthMeters}/350 м · E — использовать/автотушение · F — подача · WASD — шаг`
            : mchsActive
              ? "E — использовать/автотушение · F — подача · WASD — шаг · Space — прыжок"
              : "E — использовать/тушение у очага · WASD — шаг · ЛКМ — обзор 360° · Space — прыжок"))
        : (hud?.contextActionLabel ??
          "ЛКМ — обзор 360° · ПКМ — панорама · E — автотушение у очага / АЦ-40"));

  const waterActive = Boolean(waterSprayManual || hud?.truckHoseActive || hud?.hoseStreamActive);
  const foamActive = Boolean(foamSprayManual || hud?.handExtinguisherActive);
  const electronBridge =
    typeof window !== "undefined"
      ? (
          window as unknown as {
            __AURA_ELECTRON__?: {
              isElectron?: boolean;
              openExternalVr?: () => Promise<boolean>;
            };
          }
        ).__AURA_ELECTRON__
      : undefined;
  const showElectronBrowserVrAction = Boolean(
    electronBridge?.isElectron &&
    typeof electronBridge.openExternalVr === "function" &&
    vrNotice &&
    /electron|openxr|webxr/i.test(vrNotice) &&
    !hud?.vrActive,
  );

  return (
    <div
      className="fixed inset-0 z-[2000] overflow-hidden"
      style={{ backgroundColor: "#060a12" }}
      role="dialog"
      aria-modal="true"
      aria-label="3D-сборка АЭС"
    >
      <SiteAssemblyCanvas
        scenarioId={scenarioId}
        controlMode={controlMode}
        heldTool={heldTool}
        activeZone={activeZone}
        zoneJumpNonce={zoneJumpNonce}
        resetNonce={resetNonce}
        vrToggleNonce={vrToggleNonce}
        sirenActive={sirenActive}
        mchsActive={mchsActive}
        waterSprayManual={waterSprayManual}
        foamSprayManual={foamSprayManual}
        sectionMode={sectionMode}
        sectionLevel={sectionLevel}
        splitReactorView={splitReactorView}
        windDirectionDeg={windDirection}
        windSpeedMs={windSpeed}
        onControlModeChange={setControlMode}
        onHeldToolChange={setHeldTool}
        onToggleSiren={handleToggleSiren}
        onActivateMchs={handleActivateMchs}
        onWaterSprayChange={setWaterSprayManual}
        onFoamSprayChange={setFoamSprayManual}
        onVrStatusNotice={setVrNotice}
        onAnalysisReady={handleAnalysisReady}
        onHudUpdate={setHud}
        onLoadError={setLoadError}
      />

      {/* Two-Part Split Reactor Overlay Divider */}
      {analysis && splitReactorView && !hud?.vrActive && (
        <div className="absolute inset-0 pointer-events-none flex">
          <div className="w-1/2 h-full border-r border-cyan-400/50 relative">
            <div
              className="absolute top-14 left-3 px-2.5 py-1 rounded border text-[11px] font-mono text-cyan-200"
              style={{
                backgroundColor: "rgba(15, 20, 32, 0.88)",
                borderColor: "rgba(56, 189, 248, 0.35)",
              }}
            >
              Часть 1 · Западная половина реактора
            </div>
          </div>
          <div className="w-1/2 h-full relative">
            <div
              className="absolute top-14 right-3 px-2.5 py-1 rounded border text-[11px] font-mono text-amber-200"
              style={{
                backgroundColor: "rgba(15, 20, 32, 0.88)",
                borderColor: "rgba(245, 158, 11, 0.35)",
              }}
            >
              Часть 2 · Восточная половина реактора
            </div>
          </div>
        </div>
      )}

      {!analysis && !loadError && (
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
          style={{ backgroundColor: "rgba(9, 14, 24, 0.85)" }}
        >
          <div className="px-5 py-3 rounded-lg border border-slate-700 bg-slate-950 text-sm text-cyan-300">
            Загрузка 3D-сборки АЭС…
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

      {/* Minimal Top-Left Dosimeter Status Strip */}
      {analysis && (
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2 pointer-events-none">
          <div
            className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg border pointer-events-auto"
            style={{
              backgroundColor: "rgba(15, 20, 32, 0.9)",
              borderColor: "rgba(148, 163, 184, 0.22)",
            }}
          >
            <Radiation className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <span className="text-sm font-bold font-mono tabular-nums" style={{ color: zoneColor }}>
              {hud ? formatDoseRate(hud.dosimeter.doseRateMicroSvH) : "0.14 мкЗв/ч"}
            </span>
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold"
              style={{ color: zoneColor, backgroundColor: `${zoneColor}22` }}
            >
              {statusText}
            </span>
            <span className="hidden sm:flex items-center gap-1 text-[11px] font-mono text-slate-400 border-l border-slate-700 pl-2">
              <Compass className="w-3 h-3 text-cyan-400" />
              {windDirection}° · {windSpeed} м/с
            </span>
          </div>

          <div
            className="hidden md:flex items-center px-2.5 py-1.5 rounded-lg border text-[11px] font-mono text-slate-400"
            style={{
              backgroundColor: "rgba(15, 20, 32, 0.85)",
              borderColor: "rgba(148, 163, 184, 0.16)",
            }}
          >
            {latitude.toFixed(3)}° N, {longitude.toFixed(3)}° E
          </div>
        </div>
      )}

      {/* Compact Contextual Hint & VR Diagnostics Strip */}
      {analysis && contextHint && (
        <div
          className={`${vrNotice ? "flex flex-wrap justify-center" : "hidden lg:flex"} items-center gap-2.5 absolute top-3 left-1/2 -translate-x-1/2 max-w-[min(90vw,860px)] px-3.5 py-1.5 rounded-xl border text-xs font-medium text-slate-200 pointer-events-auto text-center`}
          style={{
            backgroundColor: "rgba(15, 20, 32, 0.94)",
            borderColor: vrNotice ? "rgba(251, 191, 36, 0.55)" : "rgba(56, 189, 248, 0.3)",
          }}
        >
          <span>{contextHint}</span>
          {showElectronBrowserVrAction && (
            <button
              type="button"
              onClick={() => {
                electronBridge?.openExternalVr?.().catch(() => {});
              }}
              className="flex-shrink-0 px-2.5 py-0.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold transition-colors"
            >
              Открыть в Chrome / Edge для VR
            </button>
          )}
        </div>
      )}

      {/* Active VR Spectator Overlay (prevents bare black viewport on desktop tab while HMD presents) */}
      {analysis && hud?.vrActive && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div
            className="flex flex-col items-center gap-2.5 px-6 py-4 rounded-xl border pointer-events-auto text-center max-w-md"
            style={{
              backgroundColor: "rgba(12, 18, 30, 0.92)",
              borderColor: "rgba(34, 211, 238, 0.45)",
            }}
          >
            <div className="flex items-center gap-2 text-cyan-300 text-sm font-semibold">
              <Glasses className="w-4 h-4" />
              VR-режим активен · Изображение выводится в шлем
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Управление: левый стик/трекпад — движение, правый — поворот, курок — подача воды/пены,
              боковая кнопка — действие [E] / АЦ-40.
            </p>
            <button
              type="button"
              onClick={() => setVrToggleNonce((n) => n + 1)}
              className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition-colors"
            >
              Выйти из VR
            </button>
          </div>
        </div>
      )}

      {/* Sleek Bottom Floating Controls */}
      {analysis && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[calc(100vw-20px)] flex flex-col items-center gap-1.5 pointer-events-auto">
          {/* Whole-Site Section Controls Strip (visible when Разрез is active) */}
          {sectionMode !== "off" && !splitReactorView && (
            <div
              className="flex flex-wrap items-center gap-2 px-3 py-1 rounded-lg border"
              style={{
                backgroundColor: "rgba(18, 24, 36, 0.94)",
                borderColor: "rgba(34, 211, 238, 0.38)",
              }}
            >
              <span className="text-[11px] font-medium text-cyan-300">Разрез площадки:</span>
              <div className="flex items-center rounded border border-slate-700 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => handleSelectSectionOrientation("horizontal")}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    sectionMode === "horizontal"
                      ? "bg-cyan-500 text-slate-950 font-semibold"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  Горизонтальный
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSectionOrientation("vertical")}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    sectionMode === "vertical"
                      ? "bg-cyan-500 text-slate-950 font-semibold"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  Вертикальный
                </button>
              </div>
              <input
                type="range"
                min={0.05}
                max={0.95}
                step={0.01}
                value={sectionLevel}
                onChange={(e) => setSectionLevel(parseFloat(e.target.value))}
                aria-label="Уровень разреза"
                className="w-28 accent-cyan-400 cursor-pointer"
              />
              <span className="text-[11px] font-mono text-slate-300 tabular-nums w-9 text-right">
                {Math.round(sectionLevel * 100)}%
              </span>
            </div>
          )}

          {/* Upper MCHS Held-Tool & Synchronized Spray Strip (revealed via МЧС) */}
          {mchsActive && controlMode !== "fire_truck" && (
            <div
              className="flex flex-wrap items-center justify-center gap-1 p-1 rounded-lg border"
              style={{
                backgroundColor: "rgba(22, 27, 38, 0.92)",
                borderColor: "rgba(148, 163, 184, 0.22)",
              }}
            >
              <button
                type="button"
                onClick={() => handleSelectTool("dosimeter")}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  heldTool === "dosimeter"
                    ? "bg-amber-500 text-slate-950 font-semibold"
                    : "text-slate-300 hover:text-white hover:bg-slate-800"
                }`}
              >
                <Radiation className="w-3.5 h-3.5" />
                [1] Дозиметр
              </button>

              <button
                type="button"
                onClick={() => handleSelectTool("extinguisher")}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  heldTool === "extinguisher"
                    ? "bg-rose-600 text-white font-semibold"
                    : "text-slate-300 hover:text-white hover:bg-slate-800"
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                [2] Огнетушитель
              </button>

              <button
                type="button"
                onClick={() => handleSelectTool("hose")}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  heldTool === "hose"
                    ? "bg-sky-600 text-white font-semibold"
                    : "text-slate-300 hover:text-white hover:bg-slate-800"
                }`}
                title="Подключить пожарный рукав сзади АЦ-40 (E)"
              >
                <Droplets className="w-3.5 h-3.5" />
                [3] Рукав{" "}
                <span className="opacity-75 text-[10px]">
                  {hud?.hoseConnected
                    ? `${hud.hoseLengthMeters}м`
                    : hud?.hoseAvailable
                      ? "готов"
                      : "у АЦ-40"}
                </span>
              </button>

              <div className="h-4 w-px bg-slate-700 mx-0.5" />

              <button
                type="button"
                onClick={handleToggleFoamSpray}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap ${
                  foamActive
                    ? "bg-rose-500 text-white border-rose-300"
                    : "bg-slate-900 text-slate-200 border-slate-700 hover:border-rose-400/60"
                }`}
                title="Подача пены из огнетушителя (E / F)"
              >
                <Flame className="w-3.5 h-3.5" />
                {foamActive ? "Пена: ВКЛ" : "Подача пены"}
              </button>

              <button
                type="button"
                onClick={handleToggleWaterSpray}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap ${
                  waterActive
                    ? "bg-sky-500 text-white border-sky-300"
                    : "bg-slate-900 text-slate-200 border-slate-700 hover:border-sky-400/60"
                }`}
                title="Подача воды из пожарного рукава (E / F)"
              >
                <Droplets className="w-3.5 h-3.5" />
                {waterActive ? "Вода: ВКЛ" : "Подача воды"}
              </button>
            </div>
          )}

          {/* Main Compact Bottom Dock Bar */}
          <div
            className="flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border"
            style={{
              backgroundColor: "rgba(18, 23, 34, 0.95)",
              borderColor: "rgba(148, 163, 184, 0.24)",
            }}
          >
            {/* Close / Back */}
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
              title="Назад к карте (Esc)"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Назад
            </button>

            <div className="h-4 w-px bg-slate-700" />

            {/* 4 Russian Scenarios Select */}
            <select
              value={scenarioId}
              onChange={(e) => handleSelectScenario(e.target.value as SiteScenarioId)}
              aria-label="Сценарий"
              className="bg-amber-950/50 border border-amber-500/40 rounded-md px-2 py-1 text-xs font-medium text-amber-200 focus:outline-none focus:border-amber-400"
            >
              {SCENARIO_ORDER.map((id) => (
                <option key={id} value={id} className="bg-slate-900 text-slate-100">
                  {SCENARIO_LABELS[id]}
                </option>
              ))}
            </select>

            {/* View & Control Modes */}
            <div className="flex items-center rounded-md border border-slate-700 bg-slate-900 p-0.5">
              {(
                [
                  { id: "orbit", label: "Обзор", icon: Orbit },
                  { id: "first_person", label: "Прогулка", icon: Footprints },
                  ...(mchsActive
                    ? ([{ id: "fire_truck", label: "АЦ-40", icon: Car }] as const)
                    : []),
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                const active = controlMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSplitReactorView(false);
                      setControlMode(m.id);
                    }}
                    className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      active ? "bg-slate-100 text-slate-950" : "text-slate-300 hover:text-white"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Zone Select */}
            <select
              value={activeZone === "turbine_cutaway" ? "center_plaza" : activeZone}
              onChange={(e) => handleJumpZone(e.target.value as SiteZoneId)}
              aria-label="Зона"
              className="bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              {ZONE_ORDER.map((z) => (
                <option key={z} value={z}>
                  {SITE_ZONE_LABELS[z]}
                </option>
              ))}
            </select>

            {/* Whole-Site Section Cut */}
            <button
              type="button"
              onClick={handleToggleSectionMode}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                sectionMode !== "off" && !splitReactorView
                  ? "bg-cyan-600/35 text-cyan-200 border-cyan-400"
                  : "bg-slate-900 text-slate-300 border-slate-700 hover:border-cyan-500/50"
              }`}
              title="Разрез всей 3D-площадки (горизонтальный и вертикальный)"
            >
              <Layers className="w-3.5 h-3.5" />
              Разрез
            </button>

            {/* Two-Part Reactor Explosion Split View */}
            <button
              type="button"
              onClick={handleToggleSplitReactor}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                splitReactorView
                  ? "bg-amber-600/40 text-amber-200 border-amber-400"
                  : "bg-slate-900 text-slate-300 border-slate-700 hover:border-amber-500/50"
              }`}
              title="Разделить реактор на 2 части для осмотра взрыва с обеих сторон"
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" />
              Реактор (2 части)
            </button>

            {/* MCHS Button — expands firefighting tools, AC-40, siren & counters */}
            <button
              type="button"
              onClick={handleToggleMchs}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold border transition-colors ${
                mchsActive
                  ? "bg-rose-600 text-white border-rose-400"
                  : "bg-rose-950/80 text-rose-200 border-rose-500/50 hover:bg-rose-900"
              }`}
              title="Раскрыть инструменты МЧС (огнетушитель, рукав, АЦ-40, сирена)"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              МЧС
            </button>

            {/* MCHS-Only Status Counters, Siren & AC-40 Roof Monitor */}
            {mchsActive && (
              <>
                <span className="px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-300 tabular-nums whitespace-nowrap">
                  Тушение {hud?.extinguishProgressPct ?? 0}%
                </span>
                <span className="px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-300 tabular-nums whitespace-nowrap">
                  Эвакуация {hud ? `${hud.evacuatedNpcs}/${hud.totalNpcs}` : "0/0"}
                </span>

                <button
                  type="button"
                  onClick={() => setSirenActive((s) => !s)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                    sirenActive
                      ? "bg-blue-600/35 text-blue-200 border-blue-400"
                      : "bg-slate-900 text-slate-300 border-slate-700 hover:border-blue-500/50"
                  }`}
                  title="Сирена АЦ-40 (клавиша H)"
                >
                  {sirenActive ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">Сирена</span>
                </button>

                {controlMode === "fire_truck" && (
                  <button
                    type="button"
                    onClick={handleToggleWaterSpray}
                    className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                      waterActive
                        ? "bg-sky-600/40 text-sky-200 border-sky-400"
                        : "bg-slate-900 text-slate-300 border-slate-700 hover:border-sky-500/50"
                    }`}
                    title="Лафетный ствол АЦ-40 (Space или F)"
                  >
                    <Droplets className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Подача воды</span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={handleResetScenario}
              className="p-1.5 rounded-md border border-slate-700 bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800"
              title="Сброс"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setVrToggleNonce((n) => n + 1)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                hud?.vrActive
                  ? "bg-cyan-600 text-white border-cyan-400"
                  : "bg-slate-900 text-slate-200 border-slate-600 hover:border-cyan-400"
              }`}
              title={
                hud?.vrSecureContext === false
                  ? "Для WebXR требуется HTTPS (https://localhost:3000)"
                  : hud?.vrSupported
                    ? "Вход / выход в WebXR VR-режим"
                    : "WebXR VR (подключите шлем OpenXR / Quest Link)"
              }
            >
              <Glasses className="w-3.5 h-3.5" />
              {hud?.vrActive ? "Выйти из VR" : "Войти в VR"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
