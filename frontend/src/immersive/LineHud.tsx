import { Pause, Play, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Chip } from "../components/ui";
import { VARIABLE_UNITS, fmtValue, labelOf } from "../lib/format";
import { activeMachine } from "../lib/machine";
import { useSimStore } from "../state/stores";
import { ProductionPanel } from "../twin/robot/ProductionPanel";
import { useRobotStore } from "../twin/robot/robotStore";

const SENSORS = ["coolant_pressure", "motor_current", "temperature", "vibration"] as const;
const btn = "flex h-7 items-center gap-1 rounded border border-border px-2 text-xs text-muted hover:text-text disabled:opacity-40";

/**
 * Production-line side card of the immersive twin: selected machine and state, backend sensor readings, active alarms and the
 * simulated production workflow (robot, CNC, inspection, sorting). Sensor values come from the simulator for the selected machine;
 * the line itself is a deterministic SIMULATION (the backend has no CNC, conveyor or inspection telemetry).
 */
export function LineHud() {
  const [open, setOpen] = useState(true);
  const status = useSimStore((s) => s.status);
  const latest = useSimStore((s) => s.latest);
  const alerts = useSimStore((s) => s.alerts);
  const fault = useSimStore((s) => s.activeFaultKind);
  const ui = useRobotStore();
  const paused = ui.run === "paused";
  const active = alerts.filter((a) => !a.acknowledged && (a.level === "danger" || a.level === "warning"));
  const state = !status?.ready ? "Starting" : !status.running ? "Paused" : fault ? "Running · fault" : "Running";
  return (
    <aside className="pointer-events-auto absolute right-4 top-16 z-20 w-72 max-w-[calc(100vw-2rem)]" aria-label="Production line status" data-testid="line-hud">
      <button type="button" className={`${btn} mb-1 ml-auto`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? "Hide line status" : "Show line status"}</button>
      {open && (
        <div className="max-h-[60vh] overflow-y-auto rounded-panel border border-border bg-bg/80 p-3 text-xs backdrop-blur">
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip tone="muted"><span data-testid="hud-machine">Machine {activeMachine()}</span></Chip>
            <Chip tone={fault ? "danger" : "success"}><span data-testid="hud-state">{state}</span></Chip>
            <Chip tone="predicted">Simulated telemetry</Chip>
          </div>
          <h4 className="mb-1 mt-3 text-2xs uppercase tracking-[0.08em] text-muted">Sensors (simulator, {activeMachine()})</h4>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5" data-testid="hud-sensors">
            {SENSORS.map((v) => (
              <div key={v} className="contents">
                <dt className="text-muted">{labelOf(v)}</dt>
                <dd className="font-mono tabular-nums">{latest ? fmtValue(latest.values[v], VARIABLE_UNITS[v] ?? "") : "n/a"}</dd>
              </div>
            ))}
          </dl>
          <h4 className="mb-1 mt-3 text-2xs uppercase tracking-[0.08em] text-muted">Active alarms</h4>
          {active.length === 0 ? <p className="text-muted" data-testid="hud-alarms">No active alarms.</p> : (
            <ul className="space-y-1" data-testid="hud-alarms">
              {active.slice(0, 3).map((a) => <li key={a.id} className={a.level === "danger" ? "text-danger" : "text-warning"}>{a.message}</li>)}
            </ul>
          )}
          <div className="mt-3 flex gap-1.5" role="group" aria-label="Line controls">
            <button type="button" className={btn} disabled={paused} onClick={() => ui.setRun("paused")}><Pause className="h-3 w-3" aria-hidden />Pause line</button>
            <button type="button" className={btn} disabled={!paused} onClick={() => ui.setRun("running")}><Play className="h-3 w-3" aria-hidden />Resume</button>
            <button type="button" className={btn} onClick={() => ui.reset()}><RotateCcw className="h-3 w-3" aria-hidden />Reset arm</button>
          </div>
          <ProductionPanel />
        </div>
      )}
    </aside>
  );
}
