import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Chip, EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import { pct } from "../lib/format";
import { useFetch } from "../lib/useFetch";

const tip = { contentStyle: { background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 } };

/** Replay the recorded incident, early warnings and the model-based "what if we had acted". */
export default function TimeMachinePage() {
  const tm = useFetch(() => api.timemachine());
  if (tm.loading) return <div className="p-3"><Skeleton className="h-72" /></div>;
  if (tm.error) return <ErrorState message={tm.error.includes("no recorded") ? "No incident recorded yet. Start the simulator and break the machine first." : tm.error} onRetry={tm.reload} />;
  const d = tm.data;
  if (!d) return null;
  const rows = (d.series.t ?? []).map((t, i) => ({ t, risk: d.series.failure_prob?.[i] }));
  const cf = d.counterfactual;
  const cfRows = cf ? cf.path_no_action.map((v, i) => ({ k: i, none: v, fix: cf.path_with_fix[i] })) : [];
  return (
    <div className="grid gap-3 p-3 xl:grid-cols-2">
      <Panel title="Recorded incident" className="xl:col-span-2">
        {rows.length === 0 ? <EmptyState title="No history" /> : (
          <div className="h-60" role="img" aria-label="Failure probability over time with fault start and alarm markers">
            <ResponsiveContainer>
              <LineChart data={rows}>
                <CartesianGrid stroke="#1E242C" />
                <XAxis dataKey="t" stroke="#8A94A3" fontSize={11} />
                <YAxis domain={[0, 1]} stroke="#8A94A3" fontSize={11} />
                <Tooltip {...tip} />
                <Line dataKey="risk" name="Failure probability" stroke="#E5484D" dot={false} strokeWidth={2} />
                {d.fault_start_t != null && <ReferenceLine x={d.fault_start_t} stroke="#F5A524" label={{ value: "fault", fill: "#F5A524", fontSize: 11 }} />}
                {d.alarm_t != null && <ReferenceLine x={d.alarm_t} stroke="#E5484D" strokeDasharray="4 3" label={{ value: "alarm", fill: "#E5484D", fontSize: 11 }} />}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-2 text-xs text-muted">{d.claim}</p>
      </Panel>

      <Panel title="Early warnings (before the alarm)">
        {d.early_warnings.length === 0 ? (
          <EmptyState title="No sensor left its healthy range before the alarm" hint="That is a valid result: this incident gave no earlier signal." />
        ) : (
          <ul className="space-y-1 text-xs">
            {d.early_warnings.map((w) => (
              <li key={w.var} className="flex items-center justify-between gap-2 border-t border-border pt-1">
                <span>{w.label} {w.direction === "up" ? "rose" : "fell"} at t=<Mono>{w.first_deviation_t}</Mono></span>
                <Chip tone="warning">{w.lead_steps ?? "—"} steps before alarm</Chip>
              </li>
            ))}
          </ul>
        )}
        <h4 className="mb-1 mt-3 text-2xs font-medium uppercase tracking-[0.08em] text-muted">Causal graph changes</h4>
        {d.graph_changes.length === 0 ? <p className="text-xs text-muted">The learned graph did not change.</p> : (
          <ul className="space-y-0.5 text-xs text-muted">
            {d.graph_changes.slice(-8).map((g) => <li key={g.t}>t=<Mono>{g.t}</Mono>: +{g.added} / −{g.removed} / ~{g.changed}</li>)}
          </ul>
        )}
      </Panel>

      <Panel title="What if we had acted?">
        {!cf ? <EmptyState title="No counterfactual available" hint="Needs a detected incident with a recommendation." /> : (
          <div className="space-y-2">
            <p className="text-xs"><Chip tone="predicted">Predicted · model-based</Chip> Acting at t=<Mono>{cf.at_t}</Mono> with “{cf.plan}”</p>
            <p className="text-sm">Failure risk <Mono className="text-danger">{pct(cf.risk_no_action)}</Mono> without action vs <Mono className="text-predicted">{pct(cf.risk_with_fix)}</Mono> with it.</p>
            <div className="h-40" role="img" aria-label="Cumulative failure probability with and without the fix">
              <ResponsiveContainer>
                <LineChart data={cfRows}>
                  <CartesianGrid stroke="#1E242C" />
                  <XAxis dataKey="k" stroke="#8A94A3" fontSize={11} />
                  <YAxis domain={[0, 1]} stroke="#8A94A3" fontSize={11} />
                  <Tooltip {...tip} />
                  <Line dataKey="none" name="No action" stroke="#E5484D" dot={false} />
                  <Line dataKey="fix" name="With fix" stroke="#3E9BFF" dot={false} strokeDasharray="5 3" />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-muted">This is a model prediction, not a verified outcome.</p>
          </div>
        )}
      </Panel>
    </div>
  );
}
