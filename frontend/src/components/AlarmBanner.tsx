import { Bell, ChevronDown } from "lucide-react";
import { useState } from "react";
import { clockTime } from "../lib/format";
import { useSimStore, type AlertItem } from "../state/stores";
import { PreventableChip } from "./PreventableChip";
import { Mono } from "./ui";

/** ISA-101 style priorities: P1 red (act now), P2 amber (attention), P3 neutral (information). */
const PRIORITY = {
  danger: { p: "P1", tone: "text-danger", bar: "bg-danger", border: "border-danger/50" },
  warning: { p: "P2", tone: "text-warning", bar: "bg-warning", border: "border-warning/50" },
  info: { p: "P3", tone: "text-muted", bar: "bg-muted", border: "border-border" },
  success: { p: "P3", tone: "text-muted", bar: "bg-muted", border: "border-border" },
} as const;

const RANK: Record<AlertItem["level"], number> = { danger: 0, warning: 1, info: 2, success: 3 };

/** Highest-priority unacknowledged alarm with acknowledge, plus the alarm history. Silent when calm. */
export function AlarmBanner() {
  const alerts = useSimStore((s) => s.alerts);
  const ack = useSimStore((s) => s.ackAlert);
  const step = useSimStore((s) => s.status?.step_seconds ?? 60);
  const [open, setOpen] = useState(false);
  const active = alerts.filter((a) => !a.acknowledged && (a.level === "danger" || a.level === "warning")).sort((a, b) => RANK[a.level] - RANK[b.level] || b.id - a.id);
  const top = active[0];
  const pr = PRIORITY[top?.level ?? "info"];
  return (
    <div className="relative shrink-0 border-b border-border bg-surface">
      <div className="flex min-h-9 items-center gap-3 px-4 text-sm">
        {top ? (
          <div role="alert" className="flex min-w-0 flex-1 items-center gap-3">
            <span className={`h-5 w-1 shrink-0 ${pr.bar}`} aria-hidden />
            <Mono className={`shrink-0 text-xs font-semibold ${pr.tone}`}>{pr.p}</Mono>
            <span className="truncate">{top.message}</span>
            {active.length > 1 && <Mono className="shrink-0 text-xs text-muted">+{active.length - 1} more</Mono>}
            <button type="button" onClick={() => ack(top.id)} className={`ml-auto h-6 shrink-0 rounded border px-2 text-xs ${pr.border} hover:bg-surface2`}>Acknowledge</button>
          </div>
        ) : (
          <p className="flex-1 text-xs text-muted">No active alarms.</p>
        )}
        <PreventableChip />
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex h-6 shrink-0 items-center gap-1 text-xs text-muted hover:text-text">
          <Bell className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden /> History ({alerts.length}) <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
      </div>
      {open && (
        <ul className="max-h-56 overflow-y-auto border-t border-border px-4 py-2 text-xs" aria-label="Alarm history">
          {alerts.length === 0 && <li className="text-muted">No alarms recorded this session.</li>}
          {alerts.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-1">
              <Mono className={`w-6 font-semibold ${PRIORITY[a.level].tone}`}>{PRIORITY[a.level].p}</Mono>
              <Mono className="text-muted">{clockTime(a.t, step)}</Mono>
              <span className="flex-1">{a.message}</span>
              <span className="text-muted">{a.acknowledged ? "acknowledged" : "active"}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
