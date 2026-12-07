import { GuardianBadge } from "../../components/Guardian";
import { Chip, Mono } from "../../components/ui";
import { useInterventionStore } from "../../state/stores";
import { useLineView, type Tone } from "./lineView";

const CHIP: Record<Tone, "success" | "warning" | "danger" | "muted" | "predicted"> = { ok: "success", wait: "warning", fault: "danger", robot: "predicted", idle: "muted" };

/**
 * Production workflow monitor. Everything shown is SIMULATED production data from the deterministic line simulation (robot/line.ts):
 * the backend has no CNC, inspection, conveyor or robot telemetry and nothing here is sent to or read from equipment.
 */
export function ProductionPanel() {
  const v = useLineView(4);
  const rec = useInterventionStore((s) => s.recommendation);
  const safety = rec?.result?.recommendations?.[0]?.safety ?? null;
  if (!v.lineMode) return null;
  const pct = Math.round(v.progress * 100);
  return (
    <section aria-label="Production workflow" className="mt-3 space-y-2 border-t border-border pt-3 text-xs" data-testid="production-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-2xs uppercase tracking-[0.08em] text-muted">Production workflow</h4>
        <Chip tone="predicted">Simulated production data</Chip>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted">Stage</dt><dd data-testid="pw-stage">{v.stage}</dd>
        <dt className="text-muted">Robot</dt>
        <dd data-testid="pw-robot">{v.robot}{v.waitFor ? <span className="text-muted"> · waiting for {v.waitFor}</span> : null}</dd>
        <dt className="text-muted">Workpiece</dt><dd><Mono><span data-testid="pw-workpiece">{v.workpiece}</span></Mono></dd>
        <dt className="text-muted">CNC</dt><dd data-testid="pw-cnc"><Chip tone={CHIP[v.cncTone]}>{v.cnc}</Chip></dd>
        <dt className="text-muted">Inspection</dt>
        <dd data-testid="pw-inspection"><Chip tone={CHIP[v.inspTone]}>{v.inspection}</Chip>{v.lastResult ? <span className="ml-1 text-muted">last: {v.lastResult === "pass" ? "PASS" : "FAIL"}</span> : null}</dd>
        <dt className="text-muted">Input conveyor</dt><dd data-testid="pw-conveyor"><Chip tone={CHIP[v.conveyorTone]}>{v.conveyor}</Chip></dd>
      </dl>
      <div className="grid grid-cols-3 gap-2 text-center" aria-label="Production counts" data-testid="pw-counts">
        <div className="rounded-panel bg-surface2 p-1.5"><div className="text-muted">Processed</div><Mono className="text-sm"><span data-testid="pw-processed">{v.counts.processed}</span></Mono></div>
        <div className="rounded-panel bg-surface2 p-1.5"><div className="text-muted">Passed</div><Mono className="text-sm"><span data-testid="pw-passed">{v.counts.passed}</span></Mono></div>
        <div className="rounded-panel bg-surface2 p-1.5"><div className="text-muted">Rejected</div><Mono className="text-sm"><span data-testid="pw-rejected">{v.counts.rejected}</span></Mono></div>
      </div>
      <div>
        <div className="mb-0.5 flex justify-between text-muted"><span>Current cycle progress</span><Mono>{pct}%</Mono></div>
        <div className="h-1.5 w-full overflow-hidden rounded bg-surface2" role="progressbar" aria-label="Current cycle progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {v.fault && (
        <p className="rounded-panel border border-danger p-2 text-danger" role="alert" data-testid="pw-fault">
          Line held: the simulator has an active fault ({v.fault.replaceAll("_", " ")}). The simulated CNC is in a fault hold and the robot will not enter it until the fault clears. This interlock is a visualisation rule, not a backend or PLC function.
        </p>
      )}
      {v.policy === "stopped" && <p className="rounded-panel border border-danger p-2 text-danger" role="alert">Simulated cell safety stop: the arm and the line are stopped.</p>}
      {v.paused && v.policy !== "stopped" && <p className="text-muted">Paused: the arm, conveyors and machines are stopped.</p>}
      <p className="text-muted">Safety Guardian (verdict for the instrumented machine's recommended fix):</p>
      {safety ? <GuardianBadge report={safety} compact /> : <p>No recommendation yet, so no Guardian verdict.</p>}
    </section>
  );
}
