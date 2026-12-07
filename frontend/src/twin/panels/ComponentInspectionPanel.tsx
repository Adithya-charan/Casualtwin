import { motion } from "framer-motion";
import { Box, Crosshair, GitBranch, SlidersHorizontal, X } from "lucide-react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { Chip, Mono, VarChip } from "../../components/ui";
import { VARIABLE_LABELS, VARIABLE_UNITS, fmtValue, labelOf } from "../../lib/format";
import { useGraphStore, useInterventionStore, useSimStore, useTwinStore } from "../../state/stores";
import { onLinkClick } from "../../design/router";
import { COMPONENTS, CAMERA_PRESETS, type ComponentId } from "../componentMap";
import { useVisual } from "../useVisual";

const ROLE_LABEL = { cause: "Root cause", symptom: "Symptom (correlated only)", target: "Failure target", path: "On causal path", none: "Normal" } as const;
const ROLE_TONE = { cause: "cause", symptom: "symptom", target: "target", path: "cause", none: "muted" } as const;

function Range({ value, range }: { value: number; range: [number, number] }) {
  const [lo, hi] = range;
  const p = Math.min(1, Math.max(0, (value - lo) / (hi - lo)));
  const out = value < lo || value > hi;
  return (
    <div className="relative h-2 rounded-full bg-surface2" role="img" aria-label={`value ${value.toFixed(2)}, safe range ${lo} to ${hi}${out ? ", outside" : ""}`}>
      <div className="absolute inset-y-0 left-[12%] right-[12%] rounded-full bg-success/25" />
      <div className={`absolute top-1/2 h-4 w-1 -translate-y-1/2 rounded ${out ? "bg-danger" : "bg-text"}`} style={{ left: `${p * 100}%` }} />
    </div>
  );
}

/** Inspect one component: live values, trend, causal neighbours, actionability and safe range. */
export function ComponentInspectionPanel({ id, onClose, onWhatIf, onShowGraph }: {
  id: ComponentId;
  onClose: () => void;
  onWhatIf: (variable: string) => void;
  onShowGraph: (variable: string) => void;
}) {
  const comp = COMPONENTS[id];
  const vis = useVisual(id);
  const latest = useSimStore((s) => s.latest);
  const history = useSimStore((s) => s.history);
  const graph = useGraphStore((s) => s.graph);
  const rec = useInterventionStore((s) => s.recommendation);
  const setCamera = useTwinStore((s) => s.setCamera);
  const select = useTwinStore((s) => s.setSelected);
  const edges = (graph?.edges ?? []).filter((e) => !e.autocorrelation);
  const spec = (v: string) => graph?.nodes.find((n) => n.id === v);

  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ duration: 0.25, ease: [0.2, 0, 0, 1] }}
      aria-label={`${comp.label} inspection`}
      className="absolute bottom-14 right-3 top-3 z-20 w-[300px] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-panel border border-border bg-surface/75 p-4 shadow-[0_8px_24px_rgba(0,0,0,.35)] backdrop-blur-md"
    >
      <header className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold">{comp.label}</h3>
          <Chip tone={ROLE_TONE[vis.role]} className="mt-1">{ROLE_LABEL[vis.role]}</Chip>
        </div>
        <button type="button" aria-label="Close inspection panel" onClick={onClose} className="rounded p-1 text-muted hover:bg-surface2 hover:text-text">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </header>

      <div className="space-y-4">
        {comp.variables.map((v) => {
          const n = spec(v);
          const value = latest?.values[v];
          const trend = history.slice(-60).map((f) => ({ t: f.t, v: f.values[v] ?? NaN }));
          const parents = edges.filter((e) => e.target === v).map((e) => e.source);
          const children = edges.filter((e) => e.source === v).map((e) => e.target);
          const eff = rec?.result.recommendations.find((r) => r.actions.some((a) => a.var === v));
          return (
            <section key={v} className="space-y-2 border-t border-border pt-3 first:border-0 first:pt-0">
              <div className="flex items-baseline justify-between">
                <span className="text-sm" title={v}>{VARIABLE_LABELS[v] ?? v}</span>
                <Mono className="text-sm">{fmtValue(value, VARIABLE_UNITS[v])}</Mono>
              </div>
              <div className="h-10" aria-hidden>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend}>
                    <Line dataKey="v" stroke="#3B82F6" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              {n?.safe_range && value !== undefined && <Range value={value} range={n.safe_range} />}
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                {n && (n.actionable ? <Chip tone="success">Actionable</Chip> : <Chip>Not actionable</Chip>)}
                {eff && <Chip tone="predicted">Fix: −{Math.round(eff.reduction.value * 100)} pts risk</Chip>}
              </div>
              {(parents.length > 0 || children.length > 0) && (
                <div className="space-y-1 text-xs">
                  {parents.length > 0 && (
                    <p className="flex flex-wrap items-center gap-1"><span className="text-muted">Caused by</span>{[...new Set(parents)].map((p) => <VarChip key={p} v={p} label={labelOf(p)} tone="cause" onClick={() => onShowGraph(p)} />)}</p>
                  )}
                  {children.length > 0 && (
                    <p className="flex flex-wrap items-center gap-1"><span className="text-muted">Affects</span>{[...new Set(children)].map((c) => <VarChip key={c} v={c} label={labelOf(c)} onClick={() => onShowGraph(c)} />)}</p>
                  )}
                </div>
              )}
              {n?.actionable && (
                <button type="button" onClick={() => onWhatIf(v)} className="flex items-center gap-1 text-xs text-accent hover:underline">
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> Run what-if on this
                </button>
              )}
            </section>
          );
        })}
      </div>

      <footer className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3 text-xs">
        <button type="button" className="flex items-center gap-1 rounded-panel border border-border px-2 py-1 hover:bg-surface2" onClick={() => onShowGraph(comp.variables[0] ?? "")}>
          <GitBranch className="h-3.5 w-3.5" aria-hidden /> Show in graph
        </button>
        <button type="button" className="flex items-center gap-1 rounded-panel border border-border px-2 py-1 hover:bg-surface2" onClick={() => { select(id); setCamera(comp.camera); }}>
          <Crosshair className="h-3.5 w-3.5" aria-hidden /> Focus camera ({CAMERA_PRESETS[comp.camera].label})
        </button>
        <a href={`/twin?focus=${id}`} onClick={onLinkClick} className="flex items-center gap-1 rounded-panel border border-border px-2 py-1 hover:bg-surface2">
          <Box className="h-3.5 w-3.5" aria-hidden /> Open in Twin
        </a>
      </footer>
    </motion.aside>
  );
}
