import { useState } from "react";
import { api } from "../lib/api";
import type { RobustPlanView, RobustRecommendation } from "../lib/types";
import { Button, Chip, ErrorState, Mono, Panel } from "./ui";

function Bar({ title, v }: { title: string; v: RobustPlanView }) {
  const pct = Math.round(v.robustness * 100);
  return (
    <div className="rounded-panel border border-border p-3 text-xs">
      <p className="mb-1 text-sm font-medium">{title}: {v.label} <span className="text-muted">· cost <Mono>{v.cost}</Mono></span></p>
      <div className="h-2 w-full rounded bg-surface2" role="img" aria-label={`works in ${pct} percent of plausible graphs`}>
        <div className="h-2 rounded" style={{ width: `${pct}%`, background: pct === 100 ? "#34D399" : pct >= 60 ? "#F59E0B" : "#F43F5E" }} />
      </div>
      <p className="mt-1 text-muted">Works in <Mono>{pct}%</Mono> of plausible graphs · worst-case risk <Mono>{Math.round(v.worst_risk * 100)}%</Mono></p>
    </div>
  );
}

/** Fix that holds under every plausible version of the learned graph, next to the standard pick. */
export function RobustPanel() {
  const [data, setData] = useState<RobustRecommendation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setData(await api.recommendRobust());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Robust across graphs · Predicted (model)">
      <p className="mb-2 text-xs text-muted">Refits the model under alternative graphs (each uncertain edge removed or added) and looks for a fix that works in all of them. Both are scored on the current readings, which may have moved since the alarm. Takes about 10–20 s.</p>
      <Button onClick={() => void run()} loading={busy}>Check robustness</Button>
      {error && <div className="mt-2"><ErrorState message={error} onRetry={() => void run()} /></div>}
      {data && (
        <div className="mt-3 space-y-2">
          <p className="text-sm" role="status">{data.message}</p>
          <div className="grid gap-2 md:grid-cols-2">
            {data.standard && <Bar title={data.standard_source === "incident card" ? "Card above, re-scored now" : "Standard"} v={data.standard} />}
            {data.robust && <Bar title={data.no_plan_robust_everywhere ? "Best available (not robust)" : "Robust"} v={data.robust} />}
          </div>
          <p className="text-xs text-warning">{data.guardian_note}</p>
          <p className="text-xs text-muted"><Chip>{data.n_variants} graph variants</Chip> {data.same_plan && "Both picks are the same plan."}</p>
        </div>
      )}
    </Panel>
  );
}
