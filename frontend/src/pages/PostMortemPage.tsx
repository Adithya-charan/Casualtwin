import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Chip, EmptyState, Mono, Panel } from "../components/ui";
import { api } from "../lib/api";
import { clockTime, labelOf, pct } from "../lib/format";
import { useInterventionStore, useSimStore } from "../state/stores";
import { ArrowRight, Box } from "lucide-react";
import { onLinkClick } from "../design/router";
import { componentOfVariable } from "../twin/componentMap";

const COLORS = ["#22D3EE", "#A78BFA", "#8A94A3", "#4C8DFF", "#5B6573", "#2A323C"];

export default function PostMortemPage() {
  const pm = useInterventionStore((s) => s.postmortem);
  const rec = useInterventionStore((s) => s.recommendation);
  const verified = useInterventionStore((s) => s.verified);
  const history = useSimStore((s) => s.history);
  const status = useSimStore((s) => s.status);
  const [cursor, setCursor] = useState<number | null>(null);
  const step = status?.step_seconds ?? 60;
  const fault = status?.faults[status.faults.length - 1];

  const data = useMemo(() => history.map((f) => ({ t: f.t, risk: f.values.failure_prob ?? 0, temp: f.values.temperature ?? 0, pressure: f.values.coolant_pressure ?? 0 })), [history]);
  const at = cursor === null ? null : data[Math.min(data.length - 1, Math.max(0, cursor))];
  const frame = cursor === null ? null : history[Math.min(history.length - 1, Math.max(0, cursor))];

  if (!pm || pm.blame.length === 0) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <EmptyState title="No incident to analyse" hint="Inject a fault with “Break the System”. After the alarm the twin attributes the failure to its causes and builds this report." />
      </div>
    );
  }

  const top = rec?.result.recommendations[0];
  const events = [
    fault && { t: fault.start_t, label: "Fault", color: "#EF4444" },
    status && status.incident && rec && { t: undefined as number | undefined, label: "Detected", color: "#8A94A3" },
  ].filter(Boolean) as { t?: number; label: string; color: string }[];

  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4 pt-2">
        <div>
          <p className="text-2xs uppercase tracking-[0.08em] text-muted">Incident {status?.incident ?? "—"} · Live</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight xl:text-3xl">{pm.blame[0] ? <>{pm.blame[0].label} accounts for <Mono className="text-cause">{pct(pm.blame[0].share)}</Mono> of the failure.</> : "Root-cause post-mortem"}</h1>
          <p className="mt-1 text-sm text-muted">Risk <Mono>{pct(pm.risk)}</Mono>; it would be <Mono className="text-success">{pct(pm.risk_if_all_fixed)}</Mono> if every cause were restored.</p>
        </div>
        <div className="flex gap-2">
          {pm.blame[0] && componentOfVariable(pm.blame[0].var) && (
            <a href={`/twin?focus=${componentOfVariable(pm.blame[0].var)?.id}`} onClick={onLinkClick} className="inline-flex h-8 items-center justify-center gap-2 rounded-panel border border-border bg-surface2 px-3 text-sm font-medium text-text transition-colors hover:border-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <Box className="h-4 w-4" aria-hidden /> Open root cause in Twin
            </a>
          )}
          <a href={api.reportUrl()} target="_blank" rel="noreferrer" title="Opens the incident report (PDF) in a new tab" className="inline-flex h-8 items-center justify-center gap-2 rounded-panel border border-border bg-surface2 px-3 text-sm font-medium text-text transition-colors hover:border-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <Download className="h-4 w-4" aria-hidden /> Export PDF
          </a>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Contributing factors (blame share)">
          <div className="space-y-3">
            <div className="flex h-7 overflow-hidden rounded-panel" role="img" aria-label={pm.blame.map((b) => `${b.label} ${pct(b.share)}`).join(", ")}>
              {pm.blame.map((b, i) => (
                <div key={b.var} style={{ width: `${b.share * 100}%`, background: COLORS[i % COLORS.length] }} title={`${b.label} ${pct(b.share)}`} />
              ))}
            </div>
            <ul className="space-y-1 text-sm">
              {pm.blame.map((b, i) => (
                <li key={b.var} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} aria-hidden />
                  <span className="flex-1" title={b.var}>{b.label}</span>
                  <Mono className="text-xs text-muted">{b.observed.toFixed(2)} vs healthy {b.healthy.toFixed(2)}</Mono>
                  <Mono className="w-12 text-right">{pct(b.share)}</Mono>
                </li>
              ))}
            </ul>
          </div>
        </Panel>

        <Panel title="Causal chain">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {[pm.chain[0]?.source, ...pm.chain.map((e) => e.target)].filter((x): x is string => !!x).map((v, i, arr) => (
              <span key={`${v}-${i}`} className="inline-flex items-center gap-2">
                <Chip tone={i === 0 ? "cause" : i === arr.length - 1 ? "target" : "muted"}>{labelOf(v)}</Chip>
                {i < arr.length - 1 && <span className="flex items-center gap-1 text-xs text-muted"><ArrowRight className="h-3.5 w-3.5" aria-hidden />t−{pm.chain[i]?.lag} · {pct(pm.chain[i]?.confidence ?? 0)}</span>}
              </span>
            ))}
          </div>
          {top && (
            <div className="mt-4 space-y-1 text-sm">
              <p className="text-xs uppercase tracking-[0.04em] text-muted">Action & result</p>
              <p>{top.actions.map((a) => `${a.delta_pct > 0 ? "Raise" : "Lower"} ${labelOf(a.var)} ${a.delta_pct > 0 ? "+" : ""}${a.delta_pct}%`).join(" + ")} · predicted <Mono className="text-predicted">{pct(top.risk_after.value)}</Mono></p>
              {verified ? <p>Verified in simulation: <Mono className={verified.causaltwin_prevented ? "text-success" : "text-danger"}>{pct(verified.causaltwin.failure_probability)}</Mono> (no action <Mono>{pct(verified.no_action.failure_probability)}</Mono>)</p> : <p className="text-xs text-muted">Not verified yet.</p>}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Failure timeline: drag to scrub, the machine state at that moment is shown below">
        <div className="h-56" role="img" aria-label="Failure probability over time with fault start marked">
          <ResponsiveContainer>
            <LineChart data={data} onMouseMove={(s) => { const i = (s as { activeTooltipIndex?: number }).activeTooltipIndex; if (typeof i === "number") setCursor(i); }} onMouseLeave={() => setCursor(null)}>
              <CartesianGrid stroke="#1E242C" vertical={false} />
              <XAxis dataKey="t" stroke="#8A94A3" fontSize={11} tickFormatter={(t: number) => clockTime(t, step)} minTickGap={40} />
              <YAxis yAxisId="r" domain={[0, 1]} stroke="#8A94A3" fontSize={11} tickFormatter={(v: number) => pct(v)} width={44} />
              <Tooltip contentStyle={{ background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 }} labelFormatter={(t) => `t = ${clockTime(Number(t), step)}`} formatter={(v: number) => pct(v)} />
              {events.filter((e) => e.t !== undefined).map((e) => <ReferenceLine key={e.label} yAxisId="r" x={e.t} stroke={e.color} strokeDasharray="4 3" label={{ value: e.label, fill: e.color, fontSize: 11, position: "insideTopLeft" }} />)}
              <Line yAxisId="r" dataKey="risk" name="Failure risk" stroke="#F43F5E" dot={false} strokeWidth={2} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4" aria-live="polite">
          {(["coolant_pressure", "motor_current", "temperature", "failure_prob"] as const).map((v) => (
            <div key={v} className="rounded-panel bg-surface2 px-3 py-2">
              <p className="text-muted">{labelOf(v)} {at ? `at ${clockTime(at.t, step)}` : "(hover chart)"}</p>
              <Mono className="text-base">{frame ? (v === "failure_prob" ? pct(frame.values[v] ?? 0) : (frame.values[v] ?? 0).toFixed(2)) : "—"}</Mono>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
