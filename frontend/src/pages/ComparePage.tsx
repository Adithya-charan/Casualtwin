import { ArrowRight, Check, X } from "lucide-react";
import { useState } from "react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Chip, EmptyState, Mono, Panel } from "../components/ui";
import { GuardianBadge } from "../components/Guardian";
import { RobustPanel } from "../components/RobustPanel";
import { api } from "../lib/api";
import { inr, labelOf, pct, riskColor, signedPct, VARIABLE_UNITS, fmtValue } from "../lib/format";
import { useInterventionStore, useSimStore } from "../state/stores";

const KEY_VARS = ["coolant_pressure", "motor_current", "temperature", "vibration", "failure_prob"];

function Outcome({ title, risk, cost, prevented, actionLabel }: { title: string; risk: number; cost: number; prevented: boolean; actionLabel: string }) {
  return (
    <div className="rounded-panel bg-surface2 p-3">
      <p className="text-2xs uppercase tracking-[0.08em] text-muted">{title} · <span className={prevented ? "text-success" : "text-muted"}>Verified</span></p>
      <p className="mt-1 text-sm">{actionLabel}</p>
      <p className="mt-2 font-mono text-4xl font-semibold tabular-nums" style={{ color: riskColor(risk) }}>{pct(risk)}</p>
      <div className="flex items-center gap-2 text-xs text-muted">
        {prevented ? (
          <Chip tone="success"><Check className="h-3 w-3" aria-hidden /> Failure prevented · verified</Chip>
        ) : risk < 0.6 ? (
          <Chip tone="warning"><X className="h-3 w-3" aria-hidden /> Improved, still above target</Chip>
        ) : (
          <Chip tone="danger"><X className="h-3 w-3" aria-hidden /> Machine still fails</Chip>
        )}
        <span>cost <Mono>{cost.toFixed(0)}</Mono></span>
      </div>
    </div>
  );
}

export default function ComparePage() {
  const rec = useInterventionStore((s) => s.recommendation);
  const verified = useInterventionStore((s) => s.verified);
  const setVerified = useInterventionStore((s) => s.setVerified);
  const risk = useSimStore((s) => s.risk);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const top = rec?.result.recommendations[0];

  if (!rec || !top) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <EmptyState title="Nothing to compare yet" hint={risk >= 0.4 ? "The twin is analysing the fault…" : "Inject a fault with “Break the System”. When risk crosses the alarm level, the SHAP baseline and CausalTwin each propose a fix and both can be applied to the true simulator."} />
      </div>
    );
  }

  const b = rec.baseline;
  const imp = b.importance.slice(0, 8).map(([v, s]) => ({ v, name: labelOf(v), s }));
  const path = [top.causal_path[0]?.source, ...top.causal_path.map((e) => e.target)].filter((x): x is string => !!x);

  const verify = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setVerified(await api.verify(top.rec_id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">The correlation trap</h1>
          <p className="text-xs text-muted">Both fixes are applied to the same machine in the simulator. Only a verified result counts.</p>
        </div>
        <Button variant="primary" loading={busy} onClick={() => void verify()}><Check className="h-4 w-4" aria-hidden /> {verified ? "Re-run verification" : "Verify both in simulator"}</Button>
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Conventional ML + SHAP">
          <div className="space-y-3">
            <div className="h-48" role="img" aria-label={`SHAP importance: top feature ${labelOf(b.top_feature)}`}>
              <ResponsiveContainer>
                <BarChart data={imp} layout="vertical" margin={{ left: 8, right: 8 }}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" width={120} stroke="#8A94A3" fontSize={11} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={{ background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 }} formatter={(v: number) => v.toFixed(3)} cursor={{ fill: "#1E242C" }} />
                  <Bar dataKey="s" name="mean |SHAP|" radius={4} isAnimationActive={false}>
                    {imp.map((d) => <Cell key={d.v} fill={d.v === b.top_feature ? "#A78BFA" : "#2A323C"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="text-sm"><Chip tone="symptom">Correlated, not causal</Chip> <span className="ml-1 text-xs text-muted">{b.rationale}</span></p>
            <p className="text-lg font-semibold">{b.delta_pct > 0 ? "Raise" : "Lower"} {b.label} {signedPct(b.delta_pct)}</p>
            <p className="text-xs text-muted">Model predicts <Mono>{pct(b.predicted_risk)}</Mono> risk after this change (it cannot tell a symptom from a cause).</p>
            {verified && <Outcome title="Simulated outcome" risk={verified.baseline.failure_probability} cost={verified.baseline.cost} prevented={verified.baseline_prevented} actionLabel={`risk ${pct(verified.no_action.failure_probability)} → ${pct(verified.baseline.failure_probability)}`} />}
          </div>
        </Panel>

        <Panel title="CausalTwin">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1 rounded-panel bg-surface2 p-3 text-sm">
              {path.map((v, i) => (
                <span key={`${v}-${i}`} className="inline-flex items-center gap-1">
                  <span className={i === 0 ? "text-cause" : i === path.length - 1 ? "text-target" : ""}>{labelOf(v)}</span>
                  {i < path.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-muted" aria-hidden />}
                </span>
              ))}
              <span className="ml-auto text-xs text-muted">discovered causal path</span>
            </div>
            <p className="text-sm text-muted">Temperature is a downstream symptom: changing it directly {rec.result.ineffective.some((i) => i.var === "temperature") ? "does not change the failure risk (reported ineffective)" : "has little effect"}.</p>
            <p className="text-lg font-semibold">{top.actions.map((a) => `${a.delta_pct > 0 ? "Raise" : "Lower"} ${labelOf(a.var)} ${signedPct(a.delta_pct)}`).join(" + ")}</p>
            <p className="text-xs text-muted">Predicted risk <Mono className="text-predicted">{pct(top.risk_after.value)}</Mono> (CI <Mono>{pct(top.risk_after.low)}–{pct(top.risk_after.high)}</Mono>) · confidence <Mono>{top.confidence.toFixed(2)}</Mono></p>
            {top.safety && <GuardianBadge report={top.safety} compact />}
            {top.safety && !top.safety.executable && <p className="text-xs text-muted">Verification only tests this fix on a copy of the simulator; it is not applied to the running machine.</p>}
            {verified && <Outcome title="Simulated outcome" risk={verified.causaltwin.failure_probability} cost={verified.causaltwin.cost} prevented={verified.causaltwin_prevented} actionLabel={`risk ${pct(verified.no_action.failure_probability)} → ${pct(verified.causaltwin.failure_probability)}`} />}
          </div>
        </Panel>
      </div>

      {verified ? (
        <>
          <Panel title="Machine state after each action (from the simulator)">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">Final sensor values for no action, SHAP baseline and CausalTwin</caption>
                <thead className="text-left text-muted"><tr><th className="p-1">Variable</th><th>No action</th><th>SHAP baseline</th><th>CausalTwin</th></tr></thead>
                <tbody>
                  {KEY_VARS.map((v) => (
                    <tr key={v} className="border-t border-border">
                      <td className="p-1.5">{v === "failure_prob" ? "Instant risk at end of test" : labelOf(v)}</td>
                      {[verified.no_action, verified.baseline, verified.causaltwin].map((o, i) => (
                        <td key={i}><Mono>{v === "failure_prob" ? pct(o.final_state[v] ?? 0) : fmtValue(o.final_state[v], VARIABLE_UNITS[v])}</Mono></td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">“Instant risk at end of test” is the simulator's average risk reading in the final minute. The headline percentages above are the chance of failing at any point in the whole test window, so the two differ.</p>
          </Panel>
          <Panel title="Business impact (assumptions in config.yaml)">
            <div className="grid gap-3 text-sm sm:grid-cols-3">
              <div><p className="text-xs text-muted">CausalTwin net saving</p><p className="font-mono text-xl tabular-nums text-success">{inr(verified.impact.causaltwin.net_inr)}</p></div>
              <div><p className="text-xs text-muted">SHAP baseline net</p><p className="font-mono text-xl tabular-nums">{inr(verified.impact.shap_baseline.net_inr)}</p></div>
              <div><p className="text-xs text-muted">Extra saved vs baseline</p><p className="font-mono text-xl tabular-nums text-success">{inr(verified.impact.extra_saved_vs_baseline_inr)}</p></div>
            </div>
          </Panel>
        </>
      ) : (
        <p className="text-center text-xs text-muted">Not verified yet. Predictions are shown in blue; only simulator outcomes count as proof.</p>
      )}
      <RobustPanel />
    </div>
  );
}
