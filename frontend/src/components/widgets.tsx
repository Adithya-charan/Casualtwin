import { animate } from "framer-motion";
import { AlertTriangle, CheckCircle2, Clock, ShieldCheck, TrendingDown, TrendingUp, Minus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { confidenceLevel, pct, riskColor, riskLevel } from "../lib/format";
import { Chip, Mono } from "./ui";

/** Tween a number for live KPIs; honours reduced motion. */
export function useTween(value: number, duration = 0.5): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      from.current = value;
      return;
    }
    const controls = animate(from.current, value, {
      duration,
      ease: [0.2, 0, 0, 1],
      onUpdate: (v) => {
        from.current = v;
        setShown(v);
      },
    });
    return () => controls.stop();
  }, [value, duration]);
  return shown;
}

/** Semicircle risk gauge: mono numeral, risk-scale colour, trend arrow, icon + label (never colour alone). */
export function RiskGauge({ risk, previous, size = 180, label = "Failure risk" }: { risk: number; previous?: number; size?: number; label?: string }) {
  const v = useTween(risk);
  const level = riskLevel(risk);
  const color = riskColor(v);
  const r = size / 2 - 14;
  const cx = size / 2;
  const cy = size / 2;
  const arc = (a: number): string => `${cx + r * Math.cos(Math.PI - a)} ${cy - r * Math.sin(Math.PI - a)}`;
  const end = Math.PI * Math.min(1, Math.max(0, v));
  const trend = previous === undefined ? 0 : risk - previous;
  const Trend = Math.abs(trend) < 0.005 ? Minus : trend > 0 ? TrendingUp : TrendingDown;
  return (
    <div className="flex flex-col items-center" role="img" aria-label={`${label} ${pct(risk)}, ${level === "ok" ? "low" : level === "warn" ? "elevated" : "high"}`}>
      <svg width={size} height={size / 2 + 22} viewBox={`0 0 ${size} ${size / 2 + 22}`}>
        <path d={`M ${arc(0)} A ${r} ${r} 0 0 1 ${arc(Math.PI)}`} fill="none" stroke="#1E242C" strokeWidth={10} strokeLinecap="round" />
        {v > 0.004 && <path d={`M ${arc(0)} A ${r} ${r} 0 ${end > Math.PI ? 1 : 0} 1 ${arc(end)}`} fill="none" stroke={color} strokeWidth={10} strokeLinecap="round" />}
        {[0.3, 0.6].map((t) => (
          <line key={t} x1={cx + (r - 9) * Math.cos(Math.PI - Math.PI * t)} y1={cy - (r - 9) * Math.sin(Math.PI - Math.PI * t)} x2={cx + (r + 9) * Math.cos(Math.PI - Math.PI * t)} y2={cy - (r + 9) * Math.sin(Math.PI - Math.PI * t)} stroke="#0A0C10" strokeWidth={2} />
        ))}
        <text x={cx} y={cy - 4} textAnchor="middle" fill={color} fontSize={size * 0.2} fontWeight={600} fontFamily="JetBrains Mono, monospace">
          {Math.round(v * 100)}%
        </text>
      </svg>
      <div className="-mt-2 flex items-center gap-2 text-xs text-muted">
        {level === "ok" ? <CheckCircle2 className="h-4 w-4 text-success" aria-hidden /> : <AlertTriangle className={level === "warn" ? "h-4 w-4 text-warning" : "h-4 w-4 text-danger"} aria-hidden />}
        <span>{label}</span>
        <Trend className="h-4 w-4" aria-hidden />
      </div>
    </div>
  );
}

/** ⏱ Act within N min — warning < 10 min, danger < 3 min. */
export function TimeToAct({ minutes }: { minutes: number | null }) {
  if (minutes === null) return <Chip tone="muted"><Clock className="h-3.5 w-3.5" aria-hidden /> No deadline</Chip>;
  const tone = minutes < 3 ? "danger" : minutes < 10 ? "warning" : "muted";
  if (minutes < 1) {
    return (
      <Chip tone="danger" title="The fix is already at the edge of what still works: act immediately">
        <Clock className="h-3.5 w-3.5" aria-hidden /> Act now
      </Chip>
    );
  }
  return (
    <Chip tone={tone} title="Latest moment the recommended change still brings risk under target">
      <Clock className="h-3.5 w-3.5" aria-hidden /> Act within <Mono>{Math.max(0, Math.round(minutes))} min</Mono>
    </Chip>
  );
}

export function ConfidenceBadge({ value, reasons = [] }: { value: number; reasons?: string[] }) {
  const lvl = confidenceLevel(value);
  const tone = lvl === "High" ? "success" : lvl === "Medium" ? "warning" : "danger";
  return (
    <Chip tone={tone} title={reasons.length ? reasons.join("; ") : `${lvl} confidence`}>
      {lvl === "Low" ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5" aria-hidden />}
      {lvl} · <Mono>{value.toFixed(2)}</Mono>
    </Chip>
  );
}

export function KPI({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-[0.04em] text-muted">{label}</p>
      <p className="whitespace-nowrap font-mono text-xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}
