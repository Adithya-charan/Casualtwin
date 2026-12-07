import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { GuardianBadge } from "../components/Guardian";
import { Button, EmptyState, ErrorState, Mono, Panel, Skeleton } from "../components/ui";
import { actionText } from "../components/DecisionCard";
import { api } from "../lib/api";
import type { SafetyLimitsMap } from "../lib/types";
import { useFetch } from "../lib/useFetch";

const LABELS: Record<string, string> = {
  min_throughput: "Minimum throughput (pu)",
  max_power_kw: "Maximum power (kW)",
  max_vibration: "Maximum vibration (mm/s)",
  max_temperature: "Maximum temperature (°C)",
  max_motor_current: "Maximum motor current (A)",
  max_action_pct: "Largest single change (%)",
  max_cost: "Cost budget",
  max_side_effect_pct: "Largest side effect (%)",
  soft_margin: "Warning margin (fraction)",
  min_confidence: "Minimum confidence",
};

/** Operating limits the Safety Guardian enforces, and its verdict on each current recommendation. */
export default function SafetyPage() {
  const limits = useFetch(() => api.safetyLimits());
  const recs = useFetch(() => api.recommend());
  const [draft, setDraft] = useState<SafetyLimitsMap>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  // changing Guardian limits is consequential: it is a two-step action (review, then confirm)
  const [confirm, setConfirm] = useState<"apply" | "defaults" | null>(null);

  const changes = Object.entries(draft).filter(([k, v]) => limits.data && Number.isFinite(v) && v !== limits.data.limits[k]);
  const invalid = Object.values(draft).some((v) => !Number.isFinite(v));

  const submit = async (body: SafetyLimitsMap, done: string): Promise<void> => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setOk(null);
    try {
      await api.setSafetyLimits(body);
      setDraft({});
      setConfirm(null);
      setOk(done);
      limits.reload();
      recs.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <Panel title="Operating limits">
        {limits.loading && <Skeleton className="h-48" />}
        {limits.error && <ErrorState message={limits.error} onRetry={limits.reload} />}
        {limits.data && (
          <form className="space-y-2 text-xs" onSubmit={(e) => { e.preventDefault(); if (changes.length > 0 && !invalid) setConfirm("apply"); }}>
            <p className="text-muted">These limits govern the simulator analysis only. A Guardian verdict is not authorization to change real equipment.</p>
            {Object.entries(limits.data.limits).map(([k, v]) => {
              const def = limits.data?.defaults[k];
              const val = draft[k] ?? v;
              return (
                <label key={k} className="flex items-center justify-between gap-2">
                  <span>{LABELS[k] ?? k}{def !== undefined && val !== def && <span className="ml-1 text-warning" title={`Default ${def}`}>(default {def})</span>}</span>
                  <input
                    type="number"
                    step="any"
                    aria-invalid={draft[k] !== undefined && !Number.isFinite(draft[k])}
                    className="h-7 w-24 rounded border border-border bg-surface2 px-2 text-right font-mono focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    value={Number.isFinite(draft[k] ?? v) ? (draft[k] ?? v) : ""}
                    onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value === "" ? Number.NaN : Number(e.target.value) }))}
                  />
                </label>
              );
            })}
            {invalid && <p role="alert" className="text-danger">Every limit needs a number.</p>}
            {error && <p role="alert" className="text-danger">{error}</p>}
            {ok && <p role="status" className="text-success">{ok}</p>}
            {confirm === null && (
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" disabled={changes.length === 0 || invalid}>Review changes ({changes.length})</Button>
                <Button type="button" onClick={() => { setDraft({}); setError(null); }} disabled={Object.keys(draft).length === 0}>Discard edits</Button>
                <Button type="button" onClick={() => setConfirm("defaults")} disabled={Object.entries(limits.data.limits).every(([k, v]) => limits.data?.defaults[k] === v)}>Restore defaults</Button>
              </div>
            )}
            {confirm !== null && (
              <div role="alertdialog" aria-label="Confirm safety limit change" className="space-y-2 rounded-panel border border-warning/50 bg-warning/10 p-3">
                <p className="font-medium">{confirm === "apply" ? "Change the limits the Safety Guardian enforces?" : "Restore every limit to its default?"}</p>
                {confirm === "apply" && <ul className="font-mono">{changes.map(([k, v]) => <li key={k}>{LABELS[k] ?? k}: {limits.data?.limits[k]} → {v}</li>)}</ul>}
                <p className="text-muted">Loosening a limit can turn a rejected plan into an approved one in the simulator. All recommendations are re-checked immediately.</p>
                <div className="flex gap-2">
                  <Button type="button" variant="primary" loading={saving} onClick={() => void (confirm === "apply" ? submit(Object.fromEntries(changes), "Limits applied; recommendations re-checked.") : submit(limits.data?.defaults ?? {}, "Defaults restored; recommendations re-checked."))}>Confirm</Button>
                  <Button type="button" onClick={() => setConfirm(null)} disabled={saving}>Cancel</Button>
                </div>
              </div>
            )}
          </form>
        )}
      </Panel>

      <Panel title="Guardian review of current recommendations" action={<Button className="h-7 px-2 text-xs" onClick={recs.reload} loading={recs.loading} aria-label="Refresh Guardian review"><RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh</Button>}>
        {recs.loading && <Skeleton className="h-48" />}
        {recs.error && <ErrorState message={recs.error} onRetry={recs.reload} />}
        {recs.data && (
          recs.data.result.recommendations.length === 0 ? (
            <EmptyState title={recs.data.result.verdict === "no_safe_intervention" ? "No safe intervention found" : "Nothing to review"} hint={recs.data.result.message} />
          ) : (
            <div className="space-y-3">
              {recs.data.result.message && <p className="text-sm" role="status">{recs.data.result.message}</p>}
              {recs.data.result.recommendations.map((r) => (
                <article key={r.rec_id} className="rounded-panel border border-border p-3">
                  <p className="mb-1 text-sm font-medium">{actionText(r)} <span className="text-muted">· cost <Mono>{r.cost.toFixed(1)}</Mono></span></p>
                  {r.safety ? <GuardianBadge report={r.safety} /> : <p className="text-xs text-muted">No guardian report.</p>}
                </article>
              ))}
            </div>
          )
        )}
      </Panel>
    </div>
  );
}
