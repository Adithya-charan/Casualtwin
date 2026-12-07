import { useState } from "react";
import { Button, Chip, EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import { labelOf } from "../lib/format";
import type { LabAnalysis, LabExperiment, LabRun } from "../lib/types";
import { useFetch } from "../lib/useFetch";

const REC_TONE: Record<LabExperiment["recommendation"], "success" | "predicted" | "danger" | "muted"> = {
  recommended: "success",
  acceptable: "predicted",
  rejected: "danger",
  not_needed: "muted",
};

const kindLabel = (k: string): string => k.replace(/_/g, " ");

/** Causal Experiment Laboratory: which safe experiment best separates competing explanations? */
export default function LabPage() {
  const cfg = useFetch(() => api.labConfig());
  const [analysis, setAnalysis] = useState<LabAnalysis | null>(null);
  const [runs, setRuns] = useState<Record<string, LabRun>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const analyse = async (): Promise<void> => {
    setBusy("analyse");
    setError(null);
    setRuns({});
    try {
      setAnalysis(await api.labAnalyse({}));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const run = async (name: string): Promise<void> => {
    if (!analysis) return;
    setBusy(name);
    setError(null);
    try {
      const r = await api.labRun(analysis.analysis_id, name);
      setRuns((prev) => ({ ...prev, [name]: r }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (cfg.loading) return <div className="p-3"><Skeleton className="h-48" /></div>;
  if (cfg.error) return <ErrorState message={cfg.error} onRetry={cfg.reload} />;

  const last = analysis ? Object.values(runs).at(-1) : undefined;
  const posterior = (kind: string, h: LabAnalysis["hypotheses"][number]): number => (last ? last.posterior_after[kind] ?? h.posterior : h.posterior);

  return (
    <div className="grid gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <Panel title="Competing explanations">
        <div className="space-y-3 text-xs">
          <p className="text-muted">
            Uses the live sensors to weigh each possible fault, then ranks experiments by how much they would tell the explanations apart. Experiments run on a copy of the simulated machine; the result is simulated evidence, not real-world evidence.
          </p>
          <Button variant="primary" onClick={() => void analyse()} loading={busy === "analyse"}>Analyse live machine</Button>
          {error && <p role="alert" className="text-danger">{error}</p>}
          {!analysis ? (
            <EmptyState title="No analysis yet" hint={`Candidate experiments: ${cfg.data?.experiments.length ?? 0}. Hypotheses: ${cfg.data?.hypotheses.map((h) => kindLabel(h.kind)).join(", ")}.`} />
          ) : (
            <>
              <p role="status" className="text-sm">{analysis.message}</p>
              <ul className="space-y-1.5">
                {analysis.hypotheses.map((h) => (
                  <li key={h.kind}>
                    <div className="flex justify-between"><span>{kindLabel(h.kind)} <span className="text-muted">({labelOf(h.variable)})</span></span><Mono>{(posterior(h.kind, h) * 100).toFixed(0)}%</Mono></div>
                    <div className="h-1.5 rounded bg-surface2" role="presentation"><div className="h-1.5 rounded bg-accent" style={{ width: `${posterior(h.kind, h) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
              {last && <p className="text-muted">After the last experiment: most plausible is <b>{kindLabel(last.most_plausible)}</b> ({(last.confidence * 100).toFixed(0)}%).</p>}
            </>
          )}
        </div>
      </Panel>

      <Panel title="Candidate experiments">
        {!analysis ? <EmptyState title="Run an analysis to rank experiments" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Experiments ranked by expected information gain</caption>
              <thead className="text-2xs uppercase tracking-[0.06em] text-muted">
                <tr><th className="py-1 pr-3">Experiment</th><th className="pr-3">Info gain (nats)</th><th className="pr-3">Accuracy after</th><th className="pr-3">Safety</th><th className="pr-3">Verdict</th><th /></tr>
              </thead>
              <tbody>
                {[...analysis.experiments].sort((a, b) => b.score - a.score).map((e) => (
                  <tr key={e.name} className="border-t border-border align-top">
                    <td className="py-1 pr-3">{e.name}<div className="text-2xs text-muted">{e.reason || e.safety_detail}</div></td>
                    <td className="pr-3"><Mono>{e.expected_information_gain.toFixed(3)}</Mono></td>
                    <td className="pr-3"><Mono>{(e.bayes_accuracy * 100).toFixed(0)}%</Mono></td>
                    <td className="pr-3"><Chip tone={e.safety === "safe" ? "success" : "danger"}>{e.safety}</Chip></td>
                    <td className="pr-3"><Chip tone={REC_TONE[e.recommendation]}>{e.recommendation.replace("_", " ")}</Chip></td>
                    <td>
                      <Button onClick={() => void run(e.name)} loading={busy === e.name} disabled={e.safety === "unsafe" || e.recommendation === "rejected"} title={e.safety === "unsafe" ? e.safety_detail : undefined}>Run</Button>
                      {runs[e.name] && <div className="mt-1 text-2xs text-muted">→ {kindLabel(runs[e.name]!.most_plausible)} {(runs[e.name]!.confidence * 100).toFixed(0)}%</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
