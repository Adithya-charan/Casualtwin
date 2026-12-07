import { Check, Play, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TwinViewport } from "../components/TwinViewport";
import { Button, Chip, EmptyState, Mono, Panel } from "../components/ui";
import { useTween } from "../components/widgets";
import { api } from "../lib/api";
import { VARIABLE_UNITS, fmtValue, labelOf, pct, riskColor, signedPct } from "../lib/format";
import type { Outcome } from "../lib/types";
import { draftActions, useGraphStore, useInterventionStore, useSimStore, useTwinStore } from "../state/stores";
import { componentOfVariable } from "../twin/componentMap";

const LIMIT = 20;

export default function WhatIfPage({ initialVar }: { initialVar: string | null }) {
  const graph = useGraphStore((s) => s.graph);
  const draft = useInterventionStore((s) => s.draft);
  const setDraft = useInterventionStore((s) => s.setDraft);
  const clearDraft = useInterventionStore((s) => s.clearDraft);
  const predicted = useInterventionStore((s) => s.predicted);
  const setPredicted = useInterventionStore((s) => s.setPredicted);
  const connected = useSimStore((s) => s.connection === "connected");
  const horizon = useSimStore((s) => s.status?.horizon ?? 50);
  const setOverlay = useTwinStore((s) => s.setOverlay);
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actual, setActual] = useState<{ none: Outcome; custom: Outcome } | null>(null);
  const [traj, setTraj] = useState("failure_prob");
  const threshold = useSimStore((s) => s.status?.threshold ?? 0.3);
  // guards against a slow response overwriting a newer draft (slider moved or Reset pressed meanwhile)
  const reqId = useRef(0);

  const actionable = useMemo(() => (graph?.nodes ?? []).filter((n) => n.actionable && n.id !== "failure_prob"), [graph]);
  const actions = draftActions(draft);

  useEffect(() => {
    if (initialVar && actionable.some((n) => n.id === initialVar) && draft[initialVar] === undefined) setDraft(initialVar, 0);
  }, [initialVar, actionable, draft, setDraft]);

  // the draft is only a preview: any slider move invalidates the previous prediction
  const change = (v: string, d: number): void => {
    reqId.current += 1;
    setDraft(v, d);
    setPredicted(null);
    setActual(null);
    setOverlay(null);
  };

  const run = async (): Promise<void> => {
    if (actions.length === 0) return;
    setBusy(true);
    setError(null);
    setActual(null);
    const id = ++reqId.current;
    try {
      const res = await api.whatif(actions, horizon);
      if (id !== reqId.current) return; // the draft changed while the backend was computing
      setPredicted(res);
      setOverlay({ mode: "predicted", components: actions.map((a) => componentOfVariable(a.var)?.id ?? "").filter(Boolean), at: Date.now() });
    } catch (e) {
      if (id === reqId.current) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (): Promise<void> => {
    setVerifying(true);
    setError(null);
    const id = ++reqId.current;
    try {
      const res = await api.verifyActions(actions);
      if (id !== reqId.current) return;
      setActual({ none: res.no_action, custom: res.custom });
      const ok = res.custom.failure_probability < threshold;
      setOverlay({ mode: ok ? "verified" : "failed", components: actions.map((a) => componentOfVariable(a.var)?.id ?? "").filter(Boolean), at: Date.now() });
    } catch (e) {
      if (id === reqId.current) setError((e as Error).message);
    } finally {
      setVerifying(false);
    }
  };

  const reset = (): void => {
    reqId.current += 1;
    clearDraft();
    setActual(null);
    setOverlay(null);
    setError(null);
  };

  const cost = actions.reduce((sum, a) => sum + Math.abs(a.delta_pct) * (graph?.nodes.find((n) => n.id === a.var)?.cost_per_pct ?? 0), 0);
  const tr = predicted?.trajectories[traj];
  const chart = tr ? tr.baseline.map((b, i) => ({ step: i + 1, base: b, fix: tr.intervened[i], lo: tr.low[i], hi: tr.high[i] })) : [];
  const cum = predicted ? predicted.cumulative_baseline.map((b, i) => ({ step: i + 1, base: b, fix: predicted.cumulative_intervened[i] })) : [];
  const risk = useTween(predicted?.risk.value ?? 0);

  return (
    <div className="grid h-full min-h-0 gap-3 p-3 lg:grid-cols-[300px_minmax(0,1fr)_340px]">
      <Panel title="Actionable variables" className="min-h-0 overflow-y-auto">
        {actionable.length === 0 ? (
          <EmptyState title="No actionable variables" hint="Waiting for the causal graph." />
        ) : (
          <ul className="space-y-4">
            {actionable.map((n) => {
              const d = draft[n.id] ?? 0;
              const [lo, hi] = n.safe_range ?? [0, 0];
              const cur = n.value ?? n.nominal;
              const proposed = cur * (1 + d / 100);
              const outside = n.safe_range ? proposed < lo || proposed > hi : false;
              const span = n.safe_range ? hi - lo : 1;
              const pos = (x: number): number => Math.min(100, Math.max(0, ((x - (lo - span * 0.25)) / (span * 1.5)) * 100));
              return (
                <li key={n.id}>
                  <div className="flex items-baseline justify-between">
                    <label htmlFor={`sl-${n.id}`} className="text-sm" title={n.id}>{n.label}</label>
                    <Mono className="text-xs text-muted">{fmtValue(cur, VARIABLE_UNITS[n.id])}</Mono>
                  </div>
                  <input id={`sl-${n.id}`} type="range" min={-LIMIT} max={LIMIT} step={1} value={d} onChange={(e) => change(n.id, Number(e.target.value))} className="mt-1 w-full accent-accent" aria-valuetext={`${signedPct(d)}`} />
                  {n.safe_range && (
                    <div className="relative mt-1 h-1.5 rounded bg-surface2" aria-hidden>
                      <div className="absolute inset-y-0 rounded bg-success/30" style={{ left: `${pos(lo)}%`, right: `${100 - pos(hi)}%` }} />
                      <div className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-muted" style={{ left: `${pos(cur)}%` }} />
                      {d !== 0 && <div className={`absolute top-1/2 h-3 w-1 -translate-y-1/2 rounded ${outside ? "bg-danger" : "bg-predicted"}`} style={{ left: `${pos(proposed)}%` }} />}
                    </div>
                  )}
                  <div className="mt-1 flex justify-between text-xs">
                    <Mono className={d === 0 ? "text-muted" : "text-predicted"}>{signedPct(d)}</Mono>
                    {d !== 0 && <Mono className={outside ? "text-danger" : "text-muted"}>→ {fmtValue(proposed, VARIABLE_UNITS[n.id])}{outside ? " ⚠ outside safe range" : ""}</Mono>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <div className="flex min-h-0 flex-col gap-3">
        <TwinViewport className="min-h-[320px] flex-1" hideInspection />
        {predicted && (
          <Panel
            title="Predicted trajectory (dashed = predicted, not verified)"
            action={
              <select value={traj} onChange={(e) => setTraj(e.target.value)} aria-label="Variable to plot" className="rounded-panel border border-border bg-surface2 px-2 py-1 text-xs">
                {Object.keys(predicted.trajectories).map((v) => <option key={v} value={v}>{labelOf(v)}</option>)}
              </select>
            }
          >
            <div className="grid gap-3 md:grid-cols-2">
              <div className="h-40" role="img" aria-label={`Predicted ${labelOf(traj)} with and without the change`}>
                <ResponsiveContainer>
                  <LineChart data={chart}>
                    <CartesianGrid stroke="#1E242C" vertical={false} />
                    <XAxis dataKey="step" stroke="#8A94A3" fontSize={11} />
                    <YAxis stroke="#8A94A3" fontSize={11} domain={["auto", "auto"]} width={42} />
                    <Tooltip contentStyle={{ background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line dataKey="base" name="No action" stroke="#8A94A3" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                    <Line dataKey="fix" name="With change (predicted)" stroke="#60A5FA" strokeDasharray="5 4" dot={false} strokeWidth={2} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="h-40" role="img" aria-label="Cumulative failure probability">
                <ResponsiveContainer>
                  <AreaChart data={cum}>
                    <CartesianGrid stroke="#1E242C" vertical={false} />
                    <XAxis dataKey="step" stroke="#8A94A3" fontSize={11} />
                    <YAxis stroke="#8A94A3" fontSize={11} domain={[0, 1]} tickFormatter={(v: number) => pct(v)} width={42} />
                    <Tooltip contentStyle={{ background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 }} formatter={(v: number) => pct(v)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area dataKey="base" name="Cumulative P(fail), no action" stroke="#EF4444" fill="#EF4444" fillOpacity={0.12} isAnimationActive={false} />
                    <Area dataKey="fix" name="With change (predicted)" stroke="#60A5FA" fill="#60A5FA" fillOpacity={0.12} strokeDasharray="5 4" isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </Panel>
        )}
      </div>

      <Panel title="Predicted outcome" className="min-h-0 overflow-y-auto">
        <div className="space-y-4">
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => void run()} loading={busy} disabled={actions.length === 0 || !connected} title={!connected ? "Backend not connected" : actions.length === 0 ? "Move a slider first" : "Run the what-if on the backend model"} className="flex-1">
              <Play className="h-4 w-4" aria-hidden /> Run Simulation
            </Button>
            <Button onClick={reset} aria-label="Reset sliders" title="Reset"><RotateCcw className="h-4 w-4" aria-hidden /></Button>
          </div>
          {actions.length === 0 && <p className="text-xs text-muted">Move a slider to preview a change, then run the simulation. Sliders only preview; the backend runs on click.</p>}
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}

          {predicted && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.04em] text-muted">Baseline risk</p>
                  <p className="font-mono text-4xl font-semibold tabular-nums" style={{ color: riskColor(predicted.baseline_risk.value) }}>{pct(predicted.baseline_risk.value)}</p>
                </div>
                <div>
                  <p className="flex items-center gap-1 text-xs uppercase tracking-[0.04em] text-muted">Predicted <Chip tone="predicted">Predicted</Chip></p>
                  <p className="font-mono text-4xl font-semibold tabular-nums" style={{ color: riskColor(risk) }}>{pct(risk)}</p>
                  <p className="text-xs text-muted">CI <Mono>{pct(predicted.risk.low)}–{pct(predicted.risk.high)}</Mono></p>
                </div>
              </div>
              <p className="text-sm">
                Change in risk: <Mono className={predicted.delta < -0.03 ? "text-success" : "text-warning"}>{signedPct(predicted.delta * 100, 1)} pts</Mono>
                {Math.abs(predicted.delta) < 0.03 && <span className="text-muted"> (negligible)</span>}
              </p>
              <div className="flex items-center gap-2 text-xs">
                {predicted.safe ? <Chip tone="success"><ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Within variable limits · not Guardian-reviewed</Chip> : <Chip tone="danger"><ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Pushes a variable outside its safe range</Chip>}
                <span className="text-muted">Intervention cost <Mono className="text-text">{cost.toFixed(1)}</Mono></span>
              </div>
              {predicted.side_effects.filter((s) => !actions.some((a) => a.var === s.var) && Math.abs(s.change_pct) >= 1).length > 0 && (
                <div>
                  <p className="mb-1 text-xs uppercase tracking-[0.04em] text-muted">Side effects</p>
                  <ul className="space-y-1 text-xs">
                    {predicted.side_effects.filter((s) => !actions.some((a) => a.var === s.var) && Math.abs(s.change_pct) >= 1).slice(0, 6).map((s) => (
                      <li key={s.var} className="flex justify-between">
                        <span>{labelOf(s.var)}</span>
                        <Mono className={s.outside_safe_range ? "text-danger" : "text-muted"}>{signedPct(s.change_pct, 1)}{s.outside_safe_range ? " ⚠" : ""}</Mono>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {predicted.effects && predicted.effects.filter((e) => e.kind !== "unconnected" && Math.abs(e.total_effect) > 0).length > 0 && (
                <div>
                  <h4 className="mb-1 text-2xs font-medium uppercase tracking-[0.08em] text-muted">Direct and indirect effects</h4>
                  <ul className="space-y-1 text-xs">
                    {predicted.effects.filter((e) => e.kind !== "unconnected" && Math.abs(e.total_effect) > 0).slice(0, 6).map((e) => (
                      <li key={e.var} className="border-t border-border pt-1">
                        <span>{labelOf(e.var)}</span> <Chip tone="muted">{e.kind}</Chip>{" "}
                        <Mono>{e.total_effect.toFixed(2)}</Mono> <span className="text-muted">({e.low.toFixed(2)} to {e.high.toFixed(2)})</span>
                        {e.routes[0] && <div className="text-2xs text-muted">via {e.routes[0].path.map(labelOf).join(" → ")}, ~{e.routes[0].delay} steps</div>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {predicted.assumptions && predicted.assumptions.length > 0 && (
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer">Assumptions behind this prediction</summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">{predicted.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
                </details>
              )}
              <Button onClick={() => void verify()} loading={verifying} disabled={!connected} className="w-full">
                <Check className="h-4 w-4" aria-hidden /> Verify in simulator
              </Button>
            </>
          )}

          {actual && predicted && (
            <div className="rounded-panel border border-success/40 bg-success/10 p-3 text-xs">
              <Chip tone={actual.custom.failure_probability < threshold ? "success" : "danger"}>
                {actual.custom.failure_probability < threshold ? "✓ Verified in simulation" : "Prediction not confirmed"}
              </Chip>
              <p className="mt-2 text-muted">
                Predicted <Mono className="text-predicted">{pct(predicted.risk.value)}</Mono> · Verified <Mono className="text-success">{pct(actual.custom.failure_probability)}</Mono> · no action <Mono>{pct(actual.none.failure_probability)}</Mono>
              </p>
              <p className="text-muted">Prediction error <Mono>{signedPct(100 * (actual.custom.failure_probability - predicted.risk.value))}</Mono> pts</p>
            </div>
          )}
          {!predicted && actions.length > 0 && <p className="text-xs text-muted">Draft: {actions.map((a) => `${labelOf(a.var)} ${signedPct(a.delta_pct)}`).join(", ")}</p>}
        </div>
      </Panel>
    </div>
  );
}
