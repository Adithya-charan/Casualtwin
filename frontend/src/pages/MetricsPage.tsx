import { useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import { inr, labelOf, pct } from "../lib/format";
import type { Impact, Metrics, RecSummary } from "../lib/types";

interface DiscoveryRow { method: string; precision: number; recall: number; f1: number; shd: number; seconds?: number }
interface LlmRow { generator: string; model?: string; n: number; numeric_faithfulness: number; hallucination_rate: number; uncertainty_compliance: number | null }
interface TeRow { fault: string; true_cause: string; top_cause: string; hit: boolean }

const tip = { contentStyle: { background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 } };

function Caption({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-xs text-muted">{children}</p>;
}

export default function MetricsPage() {
  const [m, setM] = useState<Metrics | null>(null);
  const [impact, setImpact] = useState<(Impact & { basis: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setM(await api.metrics());
      setImpact(await api.impact().catch(() => null));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!m) return <div className="space-y-3 p-3"><Skeleton className="h-48" /><Skeleton className="h-48" /></div>;

  // recommendations.json is the superseded single-seed run; v3 is the current benchmark
  const rec = (m.recommendations_v3 as { summary?: RecSummary } | undefined)?.summary;
  const discovery = (m.discovery as { rows?: DiscoveryRow[]; note?: string } | undefined) ?? undefined;
  const llm = (m.llm as { results?: LlmRow[] } | undefined)?.results;
  const te = m.tennessee_eastman as { rows?: TeRow[]; accuracy?: number; note?: string } | undefined;

  return (
    <div className="space-y-3 p-3">
      <header className="border-b border-border pb-4 pt-2">
        <p className="text-2xs uppercase tracking-[0.08em] text-muted">Evaluation · Recorded</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight xl:text-3xl">
          {rec
            ? <>The causal fix prevented failure in <Mono className="text-success">{pct(rec.failure_prevented_rate.causaltwin)}</Mono> of {rec.needing_a_fix} incidents; the SHAP fix in <Mono className="text-symptom">{pct(rec.failure_prevented_rate.shap_baseline)}</Mono>.</>
            : "Metrics"}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">Every figure is read from files written by the evaluation scripts in <Mono>docs/results</Mono>. Unfavourable results are shown as they are.</p>
      </header>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Graph discovery vs ground truth">
          {discovery?.rows?.length ? (
            <>
              <div className="h-56" role="img" aria-label="Precision, recall and F1 per discovery method">
                <ResponsiveContainer>
                  <BarChart data={discovery.rows}>
                    <CartesianGrid stroke="#1E242C" vertical={false} />
                    <XAxis dataKey="method" stroke="#8A94A3" fontSize={11} />
                    <YAxis domain={[0, 1]} stroke="#8A94A3" fontSize={11} width={32} />
                    <Tooltip {...tip} formatter={(v: number) => v.toFixed(2)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="precision" fill="#22D3EE" isAnimationActive={false} />
                    <Bar dataKey="recall" fill="#A78BFA" isAnimationActive={false} />
                    <Bar dataKey="f1" name="F1" fill="#3B82F6" isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <table className="mt-2 w-full text-xs">
                <thead className="text-left text-muted"><tr><th>Method</th><th>SHD</th><th>Time</th></tr></thead>
                <tbody>{discovery.rows.map((r) => <tr key={r.method} className="border-t border-border"><td className="py-1">{r.method}</td><td><Mono>{r.shd.toFixed(1)}</Mono></td><td><Mono>{r.seconds === undefined ? "—" : `${r.seconds.toFixed(1)} s`}</Mono></td></tr>)}</tbody>
              </table>
              {discovery.note && <Caption>{discovery.note}</Caption>}
            </>
          ) : (
            <EmptyState title="No discovery benchmark saved" hint="Run python -m causaltwin.evaluation.discovery_benchmark --json docs/results/discovery.json" />
          )}
          {m.live_graph_accuracy && <Caption>Live graph right now: precision <Mono>{pct(m.live_graph_accuracy.precision)}</Mono>, recall <Mono>{pct(m.live_graph_accuracy.recall)}</Mono>, F1 <Mono>{m.live_graph_accuracy.f1.toFixed(2)}</Mono>.</Caption>}
        </Panel>

        <Panel title="Failure prevented: CausalTwin vs SHAP baseline">
          {rec ? (
            <>
              <div className="h-56" role="img" aria-label="Share of incidents where the fix prevented failure, by fault kind">
                <ResponsiveContainer>
                  <BarChart data={[{ kind: "all", causaltwin: rec.failure_prevented_rate.causaltwin, baseline: rec.failure_prevented_rate.shap_baseline }, ...Object.entries(rec.by_kind).map(([k, v]) => ({ kind: `${labelOf(k.replace("_acceleration", "").replace("_degradation", ""))} (n=${v.n})`, causaltwin: v.causaltwin_prevented, baseline: v.baseline_prevented }))]}>
                    <CartesianGrid stroke="#1E242C" vertical={false} />
                    <XAxis dataKey="kind" stroke="#8A94A3" fontSize={10} interval={0} />
                    <YAxis domain={[0, 1]} stroke="#8A94A3" fontSize={11} tickFormatter={(v: number) => pct(v)} width={40} />
                    <Tooltip {...tip} formatter={(v: number) => pct(v)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="causaltwin" name="CausalTwin" fill="#22C55E" isAnimationActive={false} />
                    <Bar dataKey="baseline" name="SHAP baseline" fill="#A78BFA" isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <Caption>{rec.needing_a_fix} incidents needed a fix. CausalTwin prevented <Mono>{pct(rec.failure_prevented_rate.causaltwin)}</Mono>, the SHAP baseline <Mono>{pct(rec.failure_prevented_rate.shap_baseline)}</Mono>. The baseline's 0% applies only to the three baseline training seeds tested, not to SHAP in general. Small per-kind counts are noisy.</Caption>
            </>
          ) : <EmptyState title="No head-to-head results saved" hint="Run python -m causaltwin.evaluation.recommend_eval --per-kind 12 --pair-seeds 6 7 8 --json docs/results/recommendations_v3.json" />}
        </Panel>
      </div>

      {rec && (
        <div className="grid gap-3 md:grid-cols-4">
          <Panel title="Mean intervention cost"><p className="font-mono text-4xl tabular-nums">{rec.mean_cost.causaltwin.toFixed(1)}</p><Caption>vs <Mono>{rec.mean_cost.shap_baseline.toFixed(1)}</Mono> for SHAP; <Mono>{rec.minimality_cost_ratio_vs_oracle?.toFixed(1) ?? "—"}×</Mono> the brute-force oracle's cost.</Caption></Panel>
          <Panel title="Effect error (MAE)"><p className="font-mono text-4xl tabular-nums">{rec.effect_mae_risk.twin_recommendation.toFixed(2)}</p><Caption>Mean absolute error of predicted vs simulated failure probability after the fix.</Caption></Panel>
          <Panel title="Brier score"><p className="font-mono text-4xl tabular-nums">{rec.brier.causaltwin.toFixed(2)}</p><Caption>CausalTwin vs <Mono>{rec.brier.shap_baseline.toFixed(2)}</Mono> for the baseline (lower is better).</Caption></Panel>
          <Panel title="Root-cause accuracy"><p className="font-mono text-4xl tabular-nums">{pct(rec.root_cause_accuracy)}</p><Caption>Post-mortem top blame equals the injected fault's variable.</Caption></Panel>
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Explanation quality (CausalExplain-0.6B)">
          {llm?.length ? (
            <>
              <table className="w-full text-xs">
                <thead className="text-left text-muted"><tr><th className="py-1">Generator</th><th>Numeric faithfulness</th><th>Hallucination</th><th>Uncertainty flagged</th><th>n</th></tr></thead>
                <tbody>{llm.map((r) => <tr key={`${r.generator}${r.model}`} className="border-t border-border"><td className="py-1">{r.generator}{r.model ? ` (${r.model.split(/[\\/]/).pop()})` : ""}</td><td><Mono>{pct(r.numeric_faithfulness)}</Mono></td><td><Mono>{pct(r.hallucination_rate)}</Mono></td><td><Mono>{r.uncertainty_compliance === null ? "n/a" : pct(r.uncertainty_compliance)}</Mono></td><td><Mono>{r.n}</Mono></td></tr>)}</tbody>
              </table>
              <Caption>Measured on a held-out fault kind. The number validator always runs, so an unfaithful LLM answer is replaced by the template.</Caption>
            </>
          ) : <EmptyState title="No explanation evaluation saved" hint="Run llm/eval/evaluate.py (see llm/README.md)." />}
          <Caption>LLM runtime: {m.llm_runtime.available ? "CausalExplain loaded" : `not loaded (${m.llm_runtime.note ?? "no model"}); template explanations are used`}.</Caption>
        </Panel>

        <Panel title="Tennessee Eastman benchmark">
          {te?.rows?.length ? (
            <>
              <table className="w-full text-xs">
                <thead className="text-left text-muted"><tr><th className="py-1">Fault</th><th>Known cause</th><th>Top cause found</th><th /></tr></thead>
                <tbody>{te.rows.map((r) => <tr key={r.fault} className="border-t border-border"><td className="py-1">{r.fault}</td><td>{r.true_cause}</td><td>{r.top_cause}</td><td>{r.hit ? "✓" : "✗"}</td></tr>)}</tbody>
              </table>
              {te.accuracy !== undefined && <Caption>Root-cause identification accuracy <Mono>{pct(te.accuracy)}</Mono>. {te.note}</Caption>}
            </>
          ) : <EmptyState title="Not run" hint={te?.note ?? "The dataset must be downloaded first; see README (Tennessee Eastman)."} />}
        </Panel>
      </div>

      {impact && (
        <Panel title="Business impact of the latest verified incident">
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <div><p className="text-xs text-muted">CausalTwin net</p><p className="font-mono text-xl tabular-nums text-success">{inr(impact.causaltwin.net_inr)}</p></div>
            <div><p className="text-xs text-muted">SHAP baseline net</p><p className="font-mono text-xl tabular-nums">{inr(impact.shap_baseline.net_inr)}</p></div>
            <div><p className="text-xs text-muted">Extra saved</p><p className="font-mono text-xl tabular-nums text-success">{inr(impact.extra_saved_vs_baseline_inr)}</p></div>
          </div>
          <Caption>Illustrative assumptions (downtime hours, cost per hour, repair cost) are configurable in config.yaml.</Caption>
        </Panel>
      )}
    </div>
  );
}
