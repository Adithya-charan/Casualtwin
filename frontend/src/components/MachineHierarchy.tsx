import { ChevronRight, Factory } from "lucide-react";
import { Mono, Panel } from "./ui";
import { VARIABLE_LABELS, VARIABLE_UNITS, fmtValue } from "../lib/format";
import { useGraphStore, useSimStore, useTwinStore } from "../state/stores";
import { COMPONENT_LIST } from "../twin/componentMap";
import { CONTEXT_LIST } from "../twin/context/contextMap";

type Health = "ok" | "out" | "unknown";

/**
 * Plant hierarchy + component health.
 * Health is derived only from real data: the latest simulator value of each mapped variable against
 * the backend-declared safe range. A component with no safe-range variable is shown as "no range".
 * Context models (CNC, robot, conveyor) are listed as such and carry no health at all.
 */
export function MachineHierarchy() {
  const latest = useSimStore((s) => s.latest);
  const nodes = useGraphStore((s) => s.graph?.nodes);
  const selected = useTwinStore((s) => s.selectedComponent);
  const setSelected = useTwinStore((s) => s.setSelected);
  const setHovered = useTwinStore((s) => s.setHovered);

  const healthOf = (v: string): Health => {
    const range = nodes?.find((n) => n.id === v)?.safe_range;
    const val = latest?.values[v];
    if (!range || val === undefined) return "unknown";
    return val < range[0] || val > range[1] ? "out" : "ok";
  };

  return (
    <Panel title="Plant hierarchy" className="h-full overflow-y-auto">
      <ol className="space-y-1 text-xs" aria-label="Plant hierarchy">
        <li className="flex items-center gap-1.5 text-muted"><Factory className="h-3.5 w-3.5" aria-hidden /> Line A (simulated)</li>
        <li className="ml-3 flex items-center gap-1 font-medium"><ChevronRight className="h-3 w-3" aria-hidden /> Machine M-01 <span className="font-normal text-muted">· instrumented</span></li>
        {COMPONENT_LIST.map((c) => {
          const states = c.variables.map(healthOf);
          const worst: Health = states.includes("out") ? "out" : states.every((s) => s === "unknown") ? "unknown" : "ok";
          return (
            <li key={c.id} className="ml-6">
              <button
                type="button"
                onClick={() => setSelected(selected === c.id ? null : c.id)}
                onMouseEnter={() => setHovered(c.id)}
                onMouseLeave={() => setHovered(null)}
                aria-pressed={selected === c.id}
                className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-surface2 ${selected === c.id ? "bg-surface2" : ""}`}
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${worst === "out" ? "bg-danger" : worst === "ok" ? "bg-success" : "bg-muted"}`}
                  aria-label={worst === "out" ? "outside safe range" : worst === "ok" ? "within safe range" : "no safe range declared"}
                />
                <span className="truncate">{c.label}</span>
              </button>
              {selected === c.id && (
                <ul className="ml-4 mt-0.5 space-y-0.5 text-muted">
                  {c.variables.map((v) => {
                    const val = latest?.values[v];
                    const range = nodes?.find((n) => n.id === v)?.safe_range;
                    return (
                      <li key={v} className="flex justify-between gap-2">
                        <span className="truncate">{VARIABLE_LABELS[v] ?? v}</span>
                        <span className="text-right">
                          <Mono>{val === undefined ? "—" : fmtValue(val, VARIABLE_UNITS[v] ?? "")}</Mono>
                          {range ? <span className="ml-1">({range[0]}–{range[1]})</span> : <span className="ml-1">no range</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
        <li className="mt-2 text-2xs uppercase tracking-[0.08em] text-muted">Visual-only equipment · no telemetry</li>
        {CONTEXT_LIST.map((c) => (
          <li key={c.id} className="ml-3">
            <button
              type="button"
              onClick={() => setSelected(selected === c.id ? null : c.id)}
              aria-pressed={selected === c.id}
              className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-muted hover:bg-surface2 hover:text-text ${selected === c.id ? "bg-surface2 text-text" : ""}`}
            >
              <span className="h-2 w-2 shrink-0 rounded-full border border-muted" aria-hidden />
              <span className="truncate">{c.label}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-2xs text-muted">Dot colour = latest value vs the safe range the backend declares. Not a maintenance or PLC status.</p>
    </Panel>
  );
}
