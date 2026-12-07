import { useEffect, useState } from "react";
import { AskPanel } from "../components/AskPanel";
import { Button, Chip, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import { activeMachine } from "../lib/machine";
import type { Diagnosis } from "../lib/types";
import { useFetch } from "../lib/useFetch";

const SECTIONS: { key: keyof Diagnosis; title: string }[] = [
  { key: "why_failing", title: "Why the machine may be failing" },
  { key: "root_cause", title: "Likely root cause" },
  { key: "causal_links", title: "Causal links behind it" },
  { key: "evidence", title: "Sensor evidence" },
  { key: "recommendation", title: "Recommended intervention" },
  { key: "why_preferred", title: "Why this one" },
  { key: "alternatives", title: "Alternatives considered" },
  { key: "counterfactual", title: "Predicted outcome" },
  { key: "preventability", title: "Still preventable?" },
  { key: "uncertainty", title: "Uncertainty and limits" },
];

const percent = (x: number): string => `${Math.round(x * 100)}%`;

/** Operator questions and an evidence-grounded diagnosis. */
export default function AssistantPage() {
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const evals = useFetch(() => api.evaluations());

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    setElapsed(0);
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  const run = async (llm: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setDiagnosis(await api.diagnosis(llm));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-3 xl:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-3">
        <AskPanel />
        <Panel title="Measured offline · synthetic data">
          {evals.loading && <Skeleton className="h-24" />}
          {evals.error && <ErrorState message={evals.error} onRetry={evals.reload} />}
          {evals.data && (
            <ul className="space-y-1 text-xs">
              {evals.data.narrator?.results.map((r) => (
                <li key={r.model}>
                  LLM {r.model.replaceAll("_", " ")}: passed the automatic check <Mono>{percent(r.faithful_rate)}</Mono>, evidence coverage <Mono>{percent(r.evidence_coverage)}</Mono>, median <Mono>{r.latency_s_median.toFixed(1)}</Mono> s (n={r.n})
                </li>
              ))}
              {evals.data.discovery_v2?.rows.map((r) => (
                <li key={r.method}>Discovery {r.method}: F1 <Mono>{r.f1.toFixed(2)}</Mono>, stability <Mono>{r.stability_jaccard.toFixed(2)}</Mono></li>
              ))}
              {evals.data.counterfactual && (
                <li>Counterfactual risk error <Mono>{evals.data.counterfactual.summary.overall.risk_mae_model.toFixed(3)}</Mono> (assuming no effect: <Mono>{evals.data.counterfactual.summary.overall.risk_mae_no_effect.toFixed(3)}</Mono>)</li>
              )}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title={`Diagnosis · Machine ${activeMachine()} · Predicted (model)`}>
        <div className="mb-3 flex flex-wrap gap-2">
          <Button variant="primary" loading={busy} onClick={() => void run(true)}>Diagnose with local LLM</Button>
          <Button disabled={busy} onClick={() => void run(false)}>Diagnose without LLM</Button>
        </div>
        {busy && (
          <p role="status" className="text-xs text-muted">
            Analysing for {elapsed} s. The causal analysis takes several seconds; the local model then writes the summary (up to about a minute, longer the first time it loads).
          </p>
        )}
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        {diagnosis && (
          <div className="space-y-3 text-sm">
            <p className="text-xs text-muted">{diagnosis.label}</p>
            <div className="rounded-panel border border-border p-3">
              <p className="mb-1 flex flex-wrap gap-2">
                <Chip tone={diagnosis.summary.source === "llm" ? "success" : "warning"}>{diagnosis.summary.source === "llm" ? "Written by LLM" : "Template text"}</Chip>
                <Chip>model: {diagnosis.summary.model}</Chip>
                <Chip>status: {diagnosis.summary.status.replaceAll("_", " ")}</Chip>
                <Chip>{diagnosis.summary.latency_ms} ms</Chip>
              </p>
              <p>{diagnosis.summary.text}</p>
              {diagnosis.summary.reason && <p className="mt-1 text-xs text-muted">{diagnosis.summary.reason}</p>}
            </div>
            <dl className="grid gap-3 md:grid-cols-2">
              {SECTIONS.map(({ key, title }) => {
                const value = diagnosis[key] as string | string[];
                return (
                  <div key={key} className="rounded-panel border border-border p-3">
                    <dt className="text-xs text-muted">{title}</dt>
                    <dd className="mt-1">
                      {Array.isArray(value)
                        ? value.length ? <ul className="list-disc pl-4">{value.map((v) => <li key={v}>{v}</li>)}</ul> : "None."
                        : value}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        )}
      </Panel>
    </div>
  );
}
