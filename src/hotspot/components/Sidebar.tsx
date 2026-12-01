import { Atom, LayoutDashboard, Wind, BookOpen, History, Radiation } from "lucide-react";
import type { ViewName } from "../App";

interface SidebarProps {
  activeView: ViewName;
  onNavigate: (view: ViewName) => void;
}

const NAV_ITEMS: { id: ViewName; label: string; icon: typeof Atom; description: string }[] = [
  { id: "dashboard", label: "Обзор", icon: LayoutDashboard, description: "Сводка и статус" },
  { id: "modeler", label: "Моделирование", icon: Wind, description: "Расчёт выброса и доз" },
  { id: "isotopes", label: "Радионуклиды", icon: BookOpen, description: "База изотопов" },
  { id: "history", label: "Журнал", icon: History, description: "История расчётов" },
];

export function Sidebar({ activeView, onNavigate }: SidebarProps) {
  return (
    <aside
      className="flex flex-col w-60 flex-shrink-0 border-r"
      style={{ backgroundColor: "var(--bg-secondary)", borderColor: "var(--border-default)" }}
    >
      <div
        className="px-5 py-5 border-b flex items-center gap-3"
        style={{ borderColor: "var(--border-default)" }}
      >
        <div
          className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
          style={{ backgroundColor: "rgba(6, 182, 212, 0.12)" }}
        >
          <Radiation className="w-6 h-6" style={{ color: "var(--accent)" }} />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold tracking-wide" style={{ color: "var(--text-primary)" }}>
            AURA-RAD
          </div>
          <div className="text-xs truncate" style={{ color: "var(--text-tertiary)" }}>
            Моделирование выбросов
          </div>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-left transition-colors"
              style={{
                backgroundColor: isActive ? "rgba(6, 182, 212, 0.12)" : "transparent",
                borderLeft: isActive ? "3px solid var(--accent)" : "3px solid transparent",
              }}
            >
              <Icon
                className="w-5 h-5 flex-shrink-0"
                style={{ color: isActive ? "var(--accent)" : "var(--text-tertiary)" }}
              />
              <div className="min-w-0">
                <div
                  className="text-sm font-medium truncate"
                  style={{ color: isActive ? "var(--text-primary)" : "var(--text-secondary)" }}
                >
                  {item.label}
                </div>
                <div className="text-xs truncate" style={{ color: "var(--text-tertiary)" }}>
                  {item.description}
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-3 border-t" style={{ borderColor: "var(--border-default)" }}>
        <div className="flex items-center gap-2 text-xs" style={{ color: "var(--text-tertiary)" }}>
          <div className="w-2 h-2 rounded-full bg-green-500" />
          <span>Модуль расчёта готов</span>
        </div>
        <div className="text-[11px] mt-0.5" style={{ color: "var(--text-tertiary)" }}>
          Автономный режим · v1.0.0
        </div>
      </div>
    </aside>
  );
}
