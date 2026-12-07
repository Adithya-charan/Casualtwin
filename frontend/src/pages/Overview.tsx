import { Activity, Network, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AlertFeed } from "../components/Alerts";
import { DecisionCard } from "../components/DecisionCard";
import { MachineHierarchy } from "../components/MachineHierarchy";
import { MemoryNote } from "../components/MemoryNote";
import { IntegrityNote } from "../components/IntegrityNote";
import { AskPanel } from "../components/AskPanel";
import { SensorCharts } from "../components/SensorCharts";
import { TwinViewport } from "../components/TwinViewport";
import { Button, Chip, EmptyState, Mono, Panel, Skeleton } from "../components/ui";
import { KPI, RiskGauge, TimeToAct } from "../components/widgets";
import { api } from "../lib/api";
import { pct } from "../lib/format";
import { useGraphStore, useInterventionStore, useSimStore } from "../state/stores";
import type { Route } from "../App";

/**
 * Recommendation placeholder with honest states: waiting for the analysis, taking too long (with a
 * retry), or finished with no recommendation. Previously it said "Analysing" whenever risk was high,
 * even when the analysis had finished or failed.
 */
function RecommendationPending({ risk, incident, loaded }: { risk: number; incident: string | null; loaded: boolean }) {
  const [slow, setSlow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const waiting = !!incident && !loaded;
  useEffect(() => {
    setSlow(false);
    if (!waiting) return undefined;
    const id = window.setTimeout(() => setSlow(true), 20000);
    return () => window.clearTimeout(id);
  }, [waiting, incident]);

  const retry = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      useInterventionStore.getState().setRecommendation(await api.recommend());
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loaded) {
    return <EmptyState icon={<Activity className="h-6 w-6" aria-hidden />} title="No recommendation produced" hint="The analysis finished but no intervention passed the safety and effectiveness checks. See the Safety Guardian page for the reasons." />;
  }
  if (waiting && !slow) {
    return <EmptyState icon={<Activity className="h-6 w-6" aria-hidden />} title="Analysing root cause…" hint="The twin is searching for the smallest effective fix." />;
  }
  if (waiting || risk >= 0.5) {
    return (
      <EmptyState
        icon={<Activity className="h-6 w-6" aria-hidden />}
        title={waiting ? "Analysis is taking longer than expected" : "Risk is high but no incident analysis is available"}
        hint={failed ?? "You can request the recommendation again."}
        action={<Button className="h-8 px-3 text-xs" onClick={() => void retry()} disabled={busy}>{busy ? "Requesting…" : "Retry analysis"}</Button>}
      />
    );
  }
  return <EmptyState icon={<Activity className="h-6 w-6" aria-hidden />} title="No action needed" hint="Use “Break the System” to inject a fault and watch the twin respond." />;
}

export function Overview({ go }: { go: (r: Route, variable?: string) => void }) {
  const risk = useSimStore((s) => s.risk);
  const status = useSimStore((s) => s.status);
  const graph = useGraphStore((s) => s.graph);
  const rec = useInterventionStore((s) => s.recommendation);
  const verified = useInterventionStore((s) => s.verified);
  const timing = useInterventionStore((s) => s.timing);
  const prev = useRef(risk);
  const before = prev.current;
  prev.current = risk;

  const cross = (graph?.edges ?? []).filter((e) => !e.autocorrelation);
  const meanConf = cross.length ? cross.reduce((a, e) => a + e.confidence, 0) / cross.length : null;
  const top = rec?.result.recommendations[0];
  const ready = status?.ready ?? false;
  const ttf = timing?.time_to_failure_p50_min ?? null;

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-2 p-2 lg:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[250px_minmax(0,1fr)_340px]">
      <aside className="hidden min-h-0 2xl:block" aria-label="Machine hierarchy"><MachineHierarchy /></aside>
      <div className="flex min-h-0 flex-col gap-3">
        <TwinViewport
          className="min-h-[320px] flex-1"
          onWhatIf={(v) => go("whatif", v)}
          onShowGraph={(v) => go("graph", v)}
        />
        <SensorCharts />
      </div>

      <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto" aria-label="Status panel">
        <Panel title="Failure risk · Live">
          {ready ? (
            <div className="flex items-center justify-between gap-2">
              <RiskGauge risk={risk} previous={before} />
              <div className="space-y-3 text-right">
                <KPI
                  label="Time to failure"
                  value={ttf === null ? "—" : `${Math.round(ttf)} min`}
                  sub={ttf === null ? "No failure expected in horizon" : "median forecast"}
                />
                {top && <TimeToAct minutes={timing?.latest_delay_minutes ?? null} />}
              </div>
            </div>
          ) : (
            <Skeleton className="h-28" />
          )}
        </Panel>

        <Panel title="Graph confidence">
          {graph ? (
            <div className="flex items-center gap-4 text-sm">
              <Network className="h-5 w-5 text-cause" aria-hidden />
              <div>
                <p>
                  <Mono>{cross.length}</Mono> causal links · mean stability <Mono>{meanConf === null ? "—" : pct(meanConf)}</Mono>
                </p>
                {graph.accuracy && (
                  <p className="text-xs text-muted">
                    vs ground truth: precision <Mono>{pct(graph.accuracy.precision)}</Mono> · recall <Mono>{pct(graph.accuracy.recall)}</Mono>
                  </p>
                )}
              </div>
            </div>
          ) : (
            <Skeleton className="h-10" />
          )}
        </Panel>

        <MemoryNote onOpen={() => go("memory")} />

        <IntegrityNote onOpen={() => go("integrity")} />

        <AskPanel />

        {top && rec ? (
          <DecisionCard
            rec={top}
            ineffective={rec.result.ineffective}
            explanation={rec.explanations[top.rec_id]}
            timing={timing}
            risk_now={rec.result.risk_now.value}
            compact
            baseline={rec.baseline ? { label: rec.baseline.label, delta_pct: rec.baseline.delta_pct } : null}
          />
        ) : (
          <Panel title="Recommended intervention · Predicted">
            <RecommendationPending risk={risk} incident={status?.incident ?? null} loaded={!!rec} />
          </Panel>
        )}

        <Panel title="Verification · Verified">
          {verified ? (
            <div className="space-y-2 text-sm">
              <Chip tone={verified.causaltwin_prevented ? "success" : "danger"}>
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> {verified.causaltwin_prevented ? "Verified in simulation" : "Prediction not confirmed"}
              </Chip>
              <p className="text-xs text-muted">
                No action <Mono>{pct(verified.no_action.failure_probability)}</Mono> · CausalTwin <Mono className="text-success">{pct(verified.causaltwin.failure_probability)}</Mono> · SHAP baseline{" "}
                <Mono className={verified.baseline_prevented ? "text-success" : "text-danger"}>{pct(verified.baseline.failure_probability)}</Mono>
              </p>
              <button type="button" className="text-xs text-accent hover:underline" onClick={() => go("compare")}>Open side-by-side comparison →</button>
            </div>
          ) : (
            <p className="text-xs text-muted">{!top ? "Nothing to verify." : top.executable === false ? "Not verified yet. The Safety Guardian blocks this action here; see its verdict on the card." : "Not verified yet. Press “Verify in simulator” to test the fix on a copy of the simulator."}</p>
          )}
        </Panel>

        <Panel title="Alerts">
          <AlertFeed />
        </Panel>
      </aside>
    </div>
  );
}
