import { memo, useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { VARIABLE_LABELS, VARIABLE_UNITS, clockTime, fmtValue } from "../lib/format";
import { useGraphStore, useSimStore, useTwinStore } from "../state/stores";
import { VARIABLE_TO_COMPONENT } from "../twin/componentMap";

export const CHART_VARS = ["temperature", "coolant_pressure", "vibration", "motor_current"] as const;

const Chart = memo(function Chart({ variable, data, faultStart }: {
  variable: string;
  data: { t: number; v: number }[];
  faultStart: number | null;
}) {
  const node = useGraphStore((s) => s.graph?.nodes.find((n) => n.id === variable));
  const setHovered = useTwinStore((s) => s.setHovered);
  const setSensor = useTwinStore((s) => s.setSensor);
  const unit = VARIABLE_UNITS[variable] ?? "";
  const last = data[data.length - 1]?.v;
  const summary = `${VARIABLE_LABELS[variable]}: ${fmtValue(last, unit)}${node?.safe_range ? `, safe ${node.safe_range[0]}–${node.safe_range[1]}` : ""}`;
  return (
    <div
      className="min-w-[220px] flex-1 rounded-panel border border-border bg-surface px-3 pb-1 pt-2"
      onMouseEnter={() => {
        const c = VARIABLE_TO_COMPONENT[variable];
        if (c) setHovered(c);
        setSensor(variable);
      }}
      onMouseLeave={() => {
        setHovered(null);
        setSensor(null);
      }}
    >
      <div className="flex items-baseline justify-between">
        <span className="text-xs text-muted">{VARIABLE_LABELS[variable]}</span>
        <span className="font-mono text-sm tabular-nums" aria-label={summary}>{fmtValue(last, unit)}</span>
      </div>
      <div className="h-[104px]" role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} syncId="sensors" margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#1E242C" vertical={false} />
            <XAxis dataKey="t" hide />
            <YAxis hide domain={node?.safe_range ? [Math.min(node.safe_range[0], ...data.map((d) => d.v)), Math.max(node.safe_range[1], ...data.map((d) => d.v))] : ["auto", "auto"]} />
            {node?.safe_range && <ReferenceArea y1={node.safe_range[0]} y2={node.safe_range[1]} fill="#22C55E" fillOpacity={0.05} />}
            {faultStart !== null && <ReferenceLine x={faultStart} stroke="#EF4444" strokeDasharray="3 3" />}
            <Tooltip
              contentStyle={{ background: "#111418", border: "1px solid #1E242C", borderRadius: 6, fontSize: 12 }}
              labelFormatter={(t) => `t = ${clockTime(Number(t))}`}
              formatter={(v: number) => [fmtValue(v, unit), VARIABLE_LABELS[variable]]}
              isAnimationActive={false}
            />
            <Line type="monotone" dataKey="v" stroke="#3B82F6" strokeWidth={1.75} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});

/** Four synced sensor charts (shared cursor); hovering one highlights the matching component in 3D. */
export function SensorCharts() {
  const history = useSimStore((s) => s.history);
  const faults = useSimStore((s) => s.status?.faults);
  const faultStart = faults && faults.length > 0 ? (faults[faults.length - 1]?.start_t ?? null) : null;
  const series = useMemo(() => {
    const step = Math.max(1, Math.floor(history.length / 160));
    return Object.fromEntries(
      CHART_VARS.map((v) => [v, history.filter((_, i) => i % step === 0).map((f) => ({ t: f.t, v: f.values[v] ?? NaN }))]),
    );
  }, [history]);
  return (
    <div className="flex gap-3 overflow-x-auto pb-1" aria-label="Sensor charts">
      {CHART_VARS.map((v) => (
        <Chart key={v} variable={v} data={series[v] ?? []} faultStart={faultStart && history.some((f) => f.t >= faultStart) ? faultStart : null} />
      ))}
    </div>
  );
}
