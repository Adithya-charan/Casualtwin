import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { useMemo, useState } from "react";
import { Play, RefreshCw, RotateCcw } from "lucide-react";
import { Button, Chip, EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import { clockTime, labelOf, signedPct } from "../lib/format";
import { useFetch } from "../lib/useFetch";
import { useGraphStore, useSimStore } from "../state/stores";

const tip = { contentStyle: { background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 } };
const COLORS = ["#3E9BFF", "#F5A524", "#8B7CF6", "#2DD4A7", "#E5484D"];

/** Preventability Window + Multiverse Rewind. Everything here is model-based and labelled so. */
export default function CounterfactualPage() {
  const step = useSimStore((s) => s.status?.step_seconds ?? 60);
  const prev = useFetch(() => api.preventability("latest"));
  const graph = useGraphStore((s) => s.graph);
  const actionable = useMemo(() => (graph?.nodes ?? []).filter((n) => n.actionable && n.id !== "failure_prob"), [graph]);
  // a custom branch is only sent to the backend when "Run counterfactual" is pressed
  const [pick, setPick] = useState<{ var: string; delta: number }>({ var: "", delta: 0 });
  const [applied, setApplied] = useState<{ var: string; delta: number } | null>(null);
  const mv = useFetch(() => api.multiverse(applied ? { interventions: [{ var: applied.var, delta_pct: applied.delta }] } : {}), [applied?.var, applied?.delta]);
  const chosen = pick.var || actionable[0]?.id || "";
  const canRun = !!chosen && Math.abs(pick.delta) >= 1 && !mv.loading && !(applied?.var === chosen && applied.delta === pick.delta);

  const curve = (prev.data?.curve ?? []).map((c) => ({ before: c.steps_before_failure, cost: c.min_cost, feasible: c.feasible, label: c.label }));
  const ponr = prev.data?.point_of_no_return;

  const rows = (() => {
    const m = mv.data;
    if (!m) return [];
    return m.t.map((t, i) => {
      const r: Record<string, number | undefined> = { t, Observed: m.actual.series.failure_prob?.[i] };
      m.branches.forEach((b) => {
        r[b.name] = b.series.failure_prob?.[i];
      });
      return r;
    });
  })();

  return (
    <div className="grid gap-3 p-3 xl:grid-cols-2">
      <Panel
        title="Custom counterfactual branch"
        className="xl:col-span-2"
        action={
          <Button className="h-7 px-2 text-xs" onClick={() => { prev.reload(); mv.reload(); }} loading={prev.loading || mv.loading} aria-label="Refresh counterfactual analysis">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
          </Button>
        }
      >
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1 text-xs text-muted">
            Variable to change
            <select value={chosen} onChange={(e) => setPick({ var: e.target.value, delta: pick.delta })} disabled={actionable.length === 0} className="rounded-panel border border-border bg-surface2 px-2 py-1.5 text-sm text-text">
              {actionable.length === 0 && <option value="">Waiting for the causal graph</option>}
              {actionable.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
            </select>
          </label>
          <label className="flex min-w-[200px] flex-col gap-1 text-xs text-muted">
            Change: <Mono className="text-text">{signedPct(pick.delta)}</Mono>
            <input type="range" min={-20} max={20} step={1} value={pick.delta} onChange={(e) => setPick({ var: chosen, delta: Number(e.target.value) })} aria-label="Change in percent" aria-valuetext={signedPct(pick.delta)} className="accent-accent" />
          </label>
          <Button variant="primary" onClick={() => setApplied({ var: chosen, delta: pick.delta })} disabled={!canRun} loading={mv.loading && applied !== null} title={Math.abs(pick.delta) < 1 ? "Choose a change of at least 1%" : "Replay the observed run with this one change (backend model)"}>
            <Play className="h-4 w-4" aria-hidden /> Run counterfactual
          </Button>
          <Button onClick={() => { setApplied(null); setPick({ var: chosen, delta: 0 }); }} disabled={applied === null && pick.delta === 0} aria-label="Reset to the recommended branches">
            <RotateCcw className="h-4 w-4" aria-hidden /> Reset
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">
          {applied ? <>Showing your change: <b>{labelOf(applied.var)} {signedPct(applied.delta)}</b> applied at the branch moment. </> : "Showing the default branches (CausalTwin fix, SHAP baseline fix, earlier fix). "}
          Results are model predictions on the inferred noise of the observed run, not simulator runs.
        </p>
      </Panel>

      <Panel title="Preventability window" action={<Chip tone="predicted">Counterfactual (model)</Chip>}>
        {prev.loading && <Skeleton className="h-64" />}
        {prev.error && (
          <ErrorState message={prev.error.includes("not enough") ? "Not enough recorded history yet. Start the simulator and break the machine first." : prev.error} onRetry={prev.reload} />
        )}
        {prev.data && (
          <div className="space-y-2">
            <p className="text-sm" role="status">{prev.data.message}</p>
            {ponr && (
              <p className="text-xs text-muted">
                Point of no return: <Mono className="text-danger">{ponr.clock !== undefined ? clockTime(ponr.clock, step) : `t=${ponr.t}`}</Mono>, <Mono>{ponr.steps_before_failure}</Mono> min before the failure
                {ponr.ci_low_t !== undefined && ponr.ci_high_t !== undefined && ponr.n_models > 1 && <> (spread over {ponr.n_models} models: <Mono>{ponr.ci_high_t - ponr.ci_low_t}</Mono> min)</>}.
                Last working fix: <b>{ponr.last_fix.label}</b>.
              </p>
            )}
            {curve.length === 0 ? (
              <EmptyState title="No curve" hint={prev.data.message} />
            ) : (
              <div className="h-56" role="img" aria-label="Minimum intervention cost against minutes before the failure; the cost is lowest early and no fix exists after the point of no return">
                <ResponsiveContainer>
                  <ScatterChart>
                    <CartesianGrid stroke="#1E242C" />
                    <XAxis type="number" dataKey="before" reversed name="minutes before failure" stroke="#8A94A3" fontSize={11} />
                    <YAxis type="number" dataKey="cost" name="min cost" stroke="#8A94A3" fontSize={11} />
                    <ZAxis range={[40, 40]} />
                    <Tooltip {...tip} cursor={{ strokeDasharray: "3 3" }} />
                    {ponr && <ReferenceArea x1={ponr.steps_before_failure} x2={0} fill="#E5484D" fillOpacity={0.12} />}
                    {ponr && <ReferenceLine x={ponr.steps_before_failure} stroke="#E5484D" label={{ value: "point of no return", fill: "#E5484D", fontSize: 11 }} />}
                    <Scatter data={curve.filter((c) => c.feasible)} fill="#2DD4A7" name="cheapest safe fix" />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            )}
            <p className="text-xs text-muted">
              Each point is the cheapest safe single change that keeps the counterfactual failure risk under {prev.data.threshold}, if applied that many minutes before the failure.
              Red = no safe single change worked. Cost can look flat early: any change that freezes a drifting variable also stops the drift.
            </p>
          </div>
        )}
      </Panel>

      <Panel title="Multiverse: the futures that did not happen" action={<Chip tone="predicted">Counterfactual (model)</Chip>}>
        {mv.loading && <Skeleton className="h-64" />}
        {mv.error && <ErrorState message={mv.error.includes("no incident") ? "No incident to branch from yet." : mv.error} onRetry={mv.reload} />}
        {mv.data && (
          <div className="space-y-2">
            <div className="h-56" role="img" aria-label="Failure probability of the observed run and of each counterfactual branch">
              <ResponsiveContainer>
                <LineChart data={rows}>
                  <CartesianGrid stroke="#1E242C" />
                  <XAxis dataKey="t" stroke="#8A94A3" fontSize={11} />
                  <YAxis domain={[0, 1]} stroke="#8A94A3" fontSize={11} />
                  <Tooltip {...tip} />
                  <Line dataKey="Observed" stroke="#E5484D" strokeWidth={3} dot={false} />
                  {mv.data.branches.map((b, i) => (
                    <Line key={b.name} dataKey={b.name} stroke={COLORS[i % COLORS.length]} strokeDasharray="5 3" dot={false} />
                  ))}
                  <ReferenceLine x={mv.data.failure_t} stroke="#8A94A3" strokeDasharray="2 2" label={{ value: "failure", fill: "#8A94A3", fontSize: 11 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <ul className="space-y-1 text-xs">
              <li className="flex items-center justify-between gap-2 border-t border-border pt-1">
                <span>Observed (what happened)</span>
                <Chip tone={mv.data.actual.outcome.outcome === "failure" ? "danger" : "success"}>{mv.data.actual.outcome.outcome}</Chip>
              </li>
              {[...mv.data.branches, ...(mv.data.earlier ? [mv.data.earlier] : [])].map((b) => (
                <li key={b.name} className="flex items-center justify-between gap-2 border-t border-border pt-1">
                  <span>{b.name}: {b.label} <span className="text-muted">(cost <Mono>{b.cost}</Mono>, peak risk <Mono>{(b.peak_risk * 100).toFixed(0)}%</Mono>)</span></span>
                  <Chip tone={b.outcome === "failure" ? "danger" : b.outcome === "at_risk" ? "warning" : "success"}>{b.outcome.replace("_", " ")}</Chip>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">
              Branch point: <Mono>{clockTime(mv.data.t_branch, step)}</Mono>. Each branch re-uses the noise inferred from the observed run, so it is this exact day with one change.
              These are model predictions, not simulator results.
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}
