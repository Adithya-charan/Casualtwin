import { useState } from "react";
import { Button, Chip, EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { api } from "../lib/api";
import { labelOf } from "../lib/format";
import type { EvidenceClass, RefitReport } from "../lib/types";
import { useFetch } from "../lib/useFetch";

const TONE: Record<EvidenceClass, "success" | "warning" | "danger"> = { high: "success", medium: "warning", low: "danger" };

/** Causal Uncertainty Radar + self-correcting model status. */
export default function EvidencePage() {
  const [graph, setGraph] = useState<"live" | "trained">("live");
  const radar = useFetch(() => api.uncertainty(graph), [graph]);
  const model = useFetch(() => api.modelState());
  const [refit, setRefit] = useState<RefitReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRefit, setConfirmRefit] = useState(false);
  const [refitError, setRefitError] = useState<string | null>(null);

  const doRefit = async (force: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setConfirmRefit(false);
    setRefitError(null);
    try {
      setRefit(await api.refit(force));
      model.reload();
    } catch (e) {
      setRefitError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-3 p-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Panel
        title="Causal Uncertainty Radar"
        action={
          <div role="group" aria-label="Graph source" className="flex gap-1">
            {(["live", "trained"] as const).map((g) => (
              <Button key={g} variant={graph === g ? "primary" : "ghost"} aria-pressed={graph === g} onClick={() => setGraph(g)}>{g}</Button>
            ))}
          </div>
        }
      >
        {radar.loading && <Skeleton className="h-64" />}
        {radar.error && <ErrorState message={radar.error} onRetry={radar.reload} />}
        {radar.data && (
          <div className="space-y-3">
            <p className="text-sm" role="status">{radar.data.message}</p>
            <div className="flex gap-2">
              {(["high", "medium", "low"] as const).map((c) => (
                <Chip key={c} tone={TONE[c]}>{c}: <Mono>{radar.data!.counts[c]}</Mono></Chip>
              ))}
              <Chip tone="muted">samples: <Mono>{radar.data.sample_size}</Mono></Chip>
            </div>
            {radar.data.edges.length === 0 ? (
              <EmptyState title="No supported edges" hint="With this much data nothing causal can be claimed." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">Edges grouped by strength of evidence</caption>
                  <thead className="text-2xs uppercase tracking-[0.06em] text-muted">
                    <tr><th className="py-1 pr-3">Edge</th><th className="pr-3">Lag</th><th className="pr-3">Stability</th><th className="pr-3">p</th><th className="pr-3">Evidence</th><th>Why</th></tr>
                  </thead>
                  <tbody>
                    {radar.data.edges.map((e) => (
                      <tr key={`${e.source}>${e.target}@${e.lag}`} className="border-t border-border align-top">
                        <td className="py-1 pr-3">{labelOf(e.source)} → {labelOf(e.target)}</td>
                        <td className="pr-3"><Mono>{e.lag}</Mono></td>
                        <td className="pr-3"><Mono>{(e.confidence * 100).toFixed(0)}%</Mono></td>
                        <td className="pr-3"><Mono>{e.p_value < 0.001 ? "<0.001" : e.p_value.toFixed(3)}</Mono></td>
                        <td className="pr-3"><Chip tone={TONE[e.evidence]}>{e.evidence}</Chip></td>
                        <td className="text-muted">{e.reasons.join("; ") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div>
              <h4 className="mb-1 text-2xs font-medium uppercase tracking-[0.08em] text-muted">Assumptions no statistic can verify</h4>
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted">
                {radar.data.assumptions.map((a) => <li key={a}>{a}</li>)}
              </ul>
              <p className="mt-2 text-xs text-muted">{radar.data.note}</p>
            </div>
          </div>
        )}
      </Panel>

      <Panel title="Model versions & drift">
        {model.loading && <Skeleton className="h-40" />}
        {model.error && <ErrorState message={model.error} onRetry={model.reload} />}
        {model.data && (
          <div className="space-y-3 text-xs">
            <p role="status">
              <Chip tone={model.data.drift.status === "drift_suspected" ? "danger" : model.data.drift.status === "no_drift" ? "success" : "muted"}>
                {model.data.drift.status.replace("_", " ")}
              </Chip>{" "}
              <span className="text-muted">{model.data.drift.message}</span>
            </p>
            <ol className="space-y-1">
              {model.data.versions.map((v) => (
                <li key={v.version} className="flex items-center justify-between gap-2 border-t border-border pt-1">
                  <span>v{v.version} — {v.reason}</span>
                  {v.active && <Chip tone="success">active</Chip>}
                </li>
              ))}
            </ol>
            {model.data.outcomes.length > 0 && (
              <div>
                <h4 className="mb-1 text-2xs font-medium uppercase tracking-[0.08em] text-muted">Predicted vs verified outcome</h4>
                <ul className="space-y-0.5">
                  {model.data.outcomes.slice(-6).map((o) => (
                    <li key={`${o.rec_id}-${o.t}`} className="flex justify-between">
                      <span className="truncate">{o.plan}</span>
                      <Mono className={o.outside_interval ? "text-warning" : ""}>{(o.predicted * 100).toFixed(0)}% → {(o.actual * 100).toFixed(0)}%</Mono>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex gap-2">
              {confirmRefit ? (
                <div role="alertdialog" aria-label="Confirm model refit" className="w-full space-y-2 rounded-panel border border-warning/50 bg-warning/10 p-2">
                  <p>Refit the causal model on recent data? It only replaces the active model if it beats it on held-out data; recommendations may change.</p>
                  <div className="flex gap-2">
                    <Button variant="primary" onClick={() => void doRefit(false)} loading={busy}>Confirm refit</Button>
                    <Button onClick={() => setConfirmRefit(false)} disabled={busy}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <Button onClick={() => setConfirmRefit(true)} loading={busy}>Try refit</Button>
              )}
            </div>
            {refit && <p role="status" className="text-muted">{refit.refit ? "Refit accepted: " : "Not refit: "}{refit.reason}</p>}
            {refitError && <p role="alert" className="text-danger">{refitError}</p>}
            <p className="text-muted">A refit only replaces the model when it beats the old one on held-out recent data.</p>
          </div>
        )}
      </Panel>
    </div>
  );
}
