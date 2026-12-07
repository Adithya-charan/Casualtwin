import { useCallback, useEffect, useState } from "react";
import { Button, Chip, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import { PRIMARY_MACHINE, activeMachine, rememberMachine } from "../lib/machine";
import { useFetch } from "../lib/useFetch";

/** Mechanisms offered for the demo change; "healthy" runs the fleet unaltered. */
const SCENARIOS = [
  { label: "Machine 3: vibration → acoustic noise doubled", machine: "M-3", source: "vibration", target: "acoustic_noise", gain: 2 },
  { label: "Machine 2: coolant pressure → motor current weakened", machine: "M-2", source: "coolant_pressure", target: "motor_current", gain: 0.3 },
  { label: "Machine 4: motor current → power draw doubled", machine: "M-4", source: "motor_current", target: "power_draw", gain: 2 },
  { label: "All machines healthy", machine: "M-1", source: "vibration", target: "acoustic_noise", gain: 1 },
];

const name = (v: string): string => v.replaceAll("_", " ");

/** Side-by-side status of the live-simulator machines, straight from GET /machines (polled; paused while hidden). */
function LiveMachinesPanel() {
  const { data, error, loading, reload } = useFetch(() => api.machines());
  const [busy, setBusy] = useState<string | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => { if (!document.hidden) reload(); }, 5000);
    return () => window.clearInterval(id);
  }, [reload]);
  const open = async (id: string): Promise<void> => {
    setBusy(id);
    setOpError(null);
    try {
      if (id !== PRIMARY_MACHINE) await api.startMachine(id);
      rememberMachine(id);
      window.location.reload();
    } catch (e) {
      setOpError((e as Error).message);
      setBusy(null);
    }
  };
  const here = activeMachine();
  return (
    <Panel title="Live machines · simulated">
      {loading && !data && <Skeleton className="h-16" />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {opError && <p role="alert" className="mb-2 text-xs text-danger">{opError}</p>}
      {data && (
        <ul className="grid gap-3 md:grid-cols-3">
          {data.machines.map((m) => (
            <li key={m.id} className="rounded-panel border border-border p-3 text-xs" aria-label={`Machine ${m.id}`}>
              <p className="flex items-center justify-between gap-2 text-sm font-medium">
                {m.id} <Chip tone={!m.started ? "muted" : m.running ? "success" : "warning"}>{!m.started ? "not started" : m.running ? "running" : "paused"}</Chip>
              </p>
              {m.started ? (
                <dl className="mt-2 space-y-0.5 text-muted">
                  <div>Failure risk <Mono>{m.risk === null ? "–" : `${Math.round(m.risk * 100)}%`}</Mono></div>
                  <div>Step <Mono>{m.t}</Mono></div>
                  <div>Incident <Mono>{m.incident ?? "none"}</Mono></div>
                  <div>Active faults <Mono>{m.faults.length ? m.faults.join(", ") : "none"}</Mono></div>
                </dl>
              ) : (
                <p className="mt-2 text-muted">Starts a separate simulator and trains its own model on first start (about 30 s).</p>
              )}
              <Button className="mt-2" disabled={m.id === here || busy !== null} loading={busy === m.id} onClick={() => void open(m.id)}>
                {m.id === here ? "Viewing" : m.started ? "Open" : "Start and open"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Read-only Factory → Zone → Machine → Component → Sensor tree from the backend registry. */
function HierarchyPanel() {
  const { data, error, loading, reload } = useFetch(() => api.hierarchy());
  return (
    <Panel title="Asset hierarchy · from the backend registry">
      {loading && <Skeleton className="h-16" />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {data && (
        <div className="space-y-2 text-xs">
          <p className="text-muted">{data.label}{data.simulated ? " (simulated; not connected to real equipment)" : ""}</p>
          {data.zones.map((z) => (
            <details key={z.id} open={z.machines.some((m) => m.live_telemetry)} className="rounded-panel border border-border p-2">
              <summary className="cursor-pointer font-medium">{z.label}</summary>
              <ul className="mt-2 space-y-1">
                {z.machines.map((m) => (
                  <li key={m.id}>
                    <details>
                      <summary className="cursor-pointer">
                        {m.label} <Chip tone={m.live_telemetry ? "success" : "muted"}>{m.live_telemetry ? "live simulator" : "simulated comparison · no live telemetry"}</Chip>
                      </summary>
                      <ul className="ml-4 mt-1 list-disc space-y-0.5 text-muted">
                        {m.components.map((c) => <li key={c.id}>{c.label}: {c.sensors.map((s) => s.label).join(", ")}</li>)}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
    </Panel>
  );
}

/** Fleet Causal Diff: which machine's cause-and-effect behaviour differs from the others? */
export default function FleetPage() {
  const [pick, setPick] = useState(0);
  const [cell, setCell] = useState<{ row: number; machine: string } | null>(null);
  const load = useCallback(() => {
    const s = SCENARIOS[pick]!;
    return api.fleet(s.machine, s.source, s.target, s.gain);
  }, [pick]);
  const { data, error, loading, reload } = useFetch(load, [pick]);
  const selected = data && cell ? data.edges[cell.row] : undefined;
  const detail = selected && cell ? selected.cells[cell.machine] : undefined;
  const m = data?.measured;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-3">
      <LiveMachinesPanel />
      <HierarchyPanel />
      <Panel title="Fleet Causal Diff · Inferred (model)">
        <p className="mb-3 text-xs text-muted">
          Five simulated machines are compared link by link: how strongly does each cause drive its effect on each machine? A machine whose behaviour differs is
          flagged even when its average readings look like the others.
        </p>
        <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Simulated change">
          {SCENARIOS.map((s, i) => (
            <Button key={s.label} variant={i === pick ? "primary" : "ghost"} aria-pressed={i === pick} onClick={() => { setPick(i); setCell(null); }}>
              {s.label}
            </Button>
          ))}
        </div>
        {loading && <Skeleton className="h-64" />}
        {error && !loading && <ErrorState message={error} onRetry={reload} />}
        {data && !loading && (
          <>
            <ul className="mb-3 grid gap-2 sm:grid-cols-5">
              {data.machines.map((id) => {
                const n = data.flags.filter((f) => f.machine === id).length;
                return (
                  <li key={id} className="rounded-panel border border-border p-3 text-xs">
                    <p className="flex items-center justify-between gap-2 text-sm font-medium">{id} <Chip tone={n ? "warning" : "success"}>{n ? `${n} differs` : "in line"}</Chip></p>
                    <p className="mt-1 text-muted">Largest average-reading gap <Mono>{data.sensor_gap_sd[id]?.toFixed(2)}</Mono> sd</p>
                  </li>
                );
              })}
            </ul>
            <div role="status" className="mb-3 space-y-1 text-sm">
              {data.flags.length === 0 && <p>No machine differs from the fleet on the {data.compared_edges} compared links.</p>}
              {data.flags.map((f) => <p key={`${f.machine}-${f.source}-${f.target}-${f.lag}`} className="text-warning">{f.message}</p>)}
              <p className="text-xs text-muted">
                {data.injected
                  ? `Simulator ground truth (not seen by the comparison): ${data.injected.machine}, ${name(data.injected.source)} → ${name(data.injected.target)} × ${data.injected.gain}.`
                  : "Simulator ground truth: nothing was changed."}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-xs">
                <caption className="sr-only">Deviation of each link's effect from the fleet, per machine</caption>
                <thead>
                  <tr className="text-muted">
                    <th scope="col" className="p-1 text-left">Link (lag)</th>
                    {data.machines.map((id) => <th scope="col" key={id} className="p-1">{id}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.edges.map((e, row) => (
                    <tr key={`${e.source}-${e.target}-${e.lag}`}>
                      <th scope="row" className="p-1 text-left font-normal">{name(e.source)} → {name(e.target)} ({e.lag})</th>
                      {data.machines.map((id) => {
                        const c = e.cells[id]!;
                        return (
                          <td key={id} className="p-0.5">
                            <button
                              type="button"
                              onClick={() => setCell({ row, machine: id })}
                              aria-label={`${id} ${name(e.source)} to ${name(e.target)}: effect ${c.effect}, fleet ${c.fleet}${c.flagged ? ", differs" : ""}`}
                              className={`w-full rounded border p-1 font-mono ${c.flagged ? "border-warning font-semibold" : "border-border"}`}
                              style={{ background: `rgba(245,158,11,${Math.min(Math.abs(c.z) / 20, 0.5)})` }}
                            >
                              {c.effect.toFixed(2)}{c.flagged ? " !" : ""}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {selected && detail && cell && (
              <p className="mt-2 text-xs">
                {cell.machine}, {name(selected.source)} → {name(selected.target)}: effect <Mono>{detail.effect}</Mono> against <Mono>{detail.fleet}</Mono> on the other
                machines (standardised units; deviation score <Mono>{detail.z}</Mono>).
              </p>
            )}
            <p className="mt-2 text-xs text-muted">{data.note}</p>
          </>
        )}
      </Panel>
      {m && (
        <Panel title="How reliable is this? · Measured offline in the simulator">
          <ul className="space-y-1 text-xs">
            <li>Healthy fleets with a false flag: <Mono>{m.healthy_fleets_with_a_false_flag}</Mono></li>
            <li>Changed link found when the learned graph contains it: <Mono>{Math.round(m.covered_edge_identified * 100)}%</Mono></li>
            <li>Changed machine found over all mechanisms, including links the graph misses: <Mono>{Math.round(m.all_machine_detected * 100)}%</Mono></li>
          </ul>
          <p className="mt-2 text-xs text-muted">New machine, graph accuracy (skeleton F1) with and without the fleet graph as a prior:</p>
          <ul className="text-xs">
            {m.transfer.map((t) => (
              <li key={t.samples}><Mono>{t.samples}</Mono> samples: alone <Mono>{t.f1_scratch.toFixed(2)}</Mono> · with prior <Mono>{t.f1_transfer.toFixed(2)}</Mono></li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
