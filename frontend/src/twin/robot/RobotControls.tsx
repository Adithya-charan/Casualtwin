import { Pause, Play, RotateCcw, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { GuardianBadge } from "../../components/Guardian";
import { Chip, Mono } from "../../components/ui";
import { useInterventionStore, useSimStore } from "../../state/stores";
import { JOINT_NAMES, LIMITS, type Joints } from "./kinematics";
import { cell } from "./cell";
import { ProductionPanel } from "./ProductionPanel";
import { restartAutomatic, robotRuntime, useRobotStore, type RobotStatus } from "./robotStore";

const TONE: Record<RobotStatus, "success" | "warning" | "danger" | "muted" | "predicted"> = {
  Idle: "muted", Moving: "success", Picking: "success", Carrying: "success", Placing: "success", Returning: "success", Paused: "predicted", "Safety stop": "danger",
};
const deg = (r: number): string => `${Math.round((r * 180) / Math.PI)}°`;
const btn = "rounded-panel border border-border px-2 py-1 text-xs hover:bg-surface2 disabled:opacity-40";

/** Robot controls for the inspection panel. All of it drives the *visual* model; the backend has no robot machine, sensor or fault. */
export function RobotControls() {
  const ui = useRobotStore();
  const fault = useSimStore((s) => s.activeFaultKind);
  const rec = useInterventionStore((s) => s.recommendation);
  const safety = rec?.result?.recommendations?.[0]?.safety ?? null;
  const [angles, setAngles] = useState<Joints>(() => [...robotRuntime.joints] as Joints);
  const [grip, setGrip] = useState(robotRuntime.grip);
  const [flow, setFlow] = useState({ picked: cell.picked, placed: cell.placed, holding: robotRuntime.holding, waiting: robotRuntime.waiting });
  useEffect(() => {
    const id = window.setInterval(() => {
      setAngles([...robotRuntime.joints] as Joints);
      setGrip(robotRuntime.grip);
      setFlow((f) => (f.picked === cell.picked && f.placed === cell.placed && f.holding === robotRuntime.holding && f.waiting === robotRuntime.waiting ? f : { picked: cell.picked, placed: cell.placed, holding: robotRuntime.holding, waiting: robotRuntime.waiting }));
    }, 250);
    return () => window.clearInterval(id);
  }, []);
  const paused = ui.run === "paused";
  const manual = ui.mode === "manual";
  return (
    <section aria-label="Robot controls" className="mt-3 space-y-3 border-t border-border pt-3 text-xs">
      <div className="flex flex-wrap items-center gap-2" role="status" aria-label="Robot operating state">
        <Chip tone={TONE[ui.status]}>{ui.status}</Chip>
        <Chip tone="muted">{manual ? "Manual mode" : "Automatic mode"}</Chip>
        <Chip tone="muted">Gripper {grip > 0.9 ? "open" : grip < 0.1 ? "closed" : "moving"}{flow.holding ? ", holding part" : ""}</Chip>
        {flow.waiting && !manual && <Chip tone="muted">{ui.workflow === "line" ? "Waiting for the line" : "Waiting for part at pick station"}</Chip>}
        <Chip tone="predicted">Simulation, no real equipment</Chip>
        {ui.policy === "restricted" && <Chip tone="warning">Restricted speed</Chip>}
      </div>
      <p className="rounded-panel bg-surface2 p-2 text-muted">
        <b>Simulated robot, visual only.</b> There is no robot machine, sensor or telemetry in the backend and nothing is sent to equipment.
      </p>
      <div className="flex gap-1.5" role="group" aria-label="Workflow">
        <button type="button" className={`${btn} ${ui.workflow === "line" ? "bg-accent text-white" : ""}`} aria-pressed={ui.workflow === "line"} onClick={() => ui.setWorkflow("line")}>Production line</button>
        <button type="button" className={`${btn} ${ui.workflow === "tray" ? "bg-accent text-white" : ""}`} aria-pressed={ui.workflow === "tray"} onClick={() => ui.setWorkflow("tray")}>Tray demo (3 slots)</button>
      </div>
      <p className="text-muted" aria-label="Part counters">
        Parts picked from the conveyor: <Mono>{flow.picked}</Mono>{ui.workflow === "tray" ? <> · placed in the output tray: <Mono>{flow.placed}</Mono></> : null}
      </p>
      <ProductionPanel />
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={btn} disabled={!paused && ui.mode === "auto" && ui.status !== "Idle"} onClick={() => { if (paused && !manual) { ui.setRun("running"); return; } ui.setMode("auto"); ui.setRun("running"); restartAutomatic(); }}>
          <Play className="mr-1 inline h-3 w-3" aria-hidden />Start Robot
        </button>
        <button type="button" className={btn} disabled={paused} onClick={() => ui.setRun("paused")}><Pause className="mr-1 inline h-3 w-3" aria-hidden />Pause Robot</button>
        <button type="button" className={btn} disabled={!paused} onClick={() => ui.setRun("running")}>Resume Robot</button>
        <button type="button" className={btn} onClick={() => ui.reset()}><RotateCcw className="mr-1 inline h-3 w-3" aria-hidden />Reset Position</button>
      </div>
      <div className="flex gap-1.5" role="group" aria-label="Control mode">
        <button type="button" className={`${btn} ${!manual ? "bg-accent text-white" : ""}`} aria-pressed={!manual} onClick={() => { if (manual) { ui.setMode("auto"); restartAutomatic(); } }}>Automatic Mode</button>
        <button type="button" className={`${btn} ${manual ? "bg-accent text-white" : ""}`} aria-pressed={manual} onClick={() => ui.setMode("manual")}>Manual Mode</button>
      </div>

      <div>
        <h4 className="mb-1 text-2xs uppercase tracking-[0.08em] text-muted">Joints {manual ? "(manual targets)" : "(current)"}</h4>
        <ul className="space-y-1.5">
          {JOINT_NAMES.map((n, i) => (
            <li key={n}>
              <label className="flex items-center justify-between gap-2">
                <span>{n}</span>
                <Mono>{deg(manual ? ui.manualTarget[i]! : angles[i]!)}</Mono>
              </label>
              {manual && (
                <input type="range" className="w-full" aria-label={`${n} angle`} min={LIMITS[i]![0]} max={LIMITS[i]![1]} step={0.01} value={ui.manualTarget[i]} onChange={(e) => ui.setManualJoint(i, Number(e.target.value))} />
              )}
            </li>
          ))}
          <li>
            <label className="flex items-center justify-between gap-2">
              <span>Gripper</span>
              <Mono>{Math.round((manual ? ui.manualGrip : grip) * 100)}% open</Mono>
            </label>
            {manual && <input type="range" className="w-full" aria-label="Gripper opening" min={0} max={1} step={0.01} value={ui.manualGrip} onChange={(e) => ui.setManualGrip(Number(e.target.value))} />}
          </li>
        </ul>
      </div>

      <div className="space-y-1.5 border-t border-border pt-3">
        <h4 className="text-2xs uppercase tracking-[0.08em] text-muted">Safety</h4>
        <button type="button" className={`${btn} ${ui.safetyFault ? "border-danger text-danger" : ""}`} aria-pressed={ui.safetyFault} onClick={() => ui.setSafetyFault(!ui.safetyFault)}>
          <ShieldAlert className="mr-1 inline h-3 w-3" aria-hidden />{ui.safetyFault ? "Clear simulated safety fault" : "Simulate cell safety fault (light curtain)"}
        </button>
        <p className="text-muted">
          Visual interlock policy: a simulated cell safety fault stops the arm (smooth stop); while the simulator has an active machine fault{fault ? ` (${fault.replaceAll("_", " ")})` : ""}, the arm runs at 40% speed. This policy is part of the visualisation, not a backend rule.
        </p>
        <p className="text-muted">Safety Guardian for the instrumented machine's recommended fix (not for the robot):</p>
        {safety ? <GuardianBadge report={safety} compact /> : <p>No recommendation yet, so no Guardian verdict.</p>}
      </div>
    </section>
  );
}
