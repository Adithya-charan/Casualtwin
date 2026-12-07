import { CheckCircle2, ShieldAlert, ShieldCheck, ShieldX, UserCheck } from "lucide-react";
import type { GuardianDecision, SafetyReport } from "../lib/types";
import { Chip, Mono } from "./ui";

const META: Record<GuardianDecision, { label: string; tone: "success" | "warning" | "danger" | "predicted"; icon: typeof ShieldCheck; text: string }> = {
  APPROVED: { label: "Guardian: approved", tone: "success", icon: ShieldCheck, text: "Every checked limit holds." },
  WARNING: { label: "Guardian: warning", tone: "warning", icon: ShieldAlert, text: "Allowed, with a stated trade-off." },
  REJECTED: { label: "Guardian: rejected", tone: "danger", icon: ShieldX, text: "Would break a hard limit; it cannot be applied." },
  HUMAN_REVIEW: { label: "Guardian: human review", tone: "predicted", icon: UserCheck, text: "Evidence is too thin to decide automatically." },
};

/** Safety Guardian verdict with reasons and (when expanded) every constraint it checked. */
export function GuardianBadge({ report, compact = false }: { report: SafetyReport; compact?: boolean }) {
  const m = META[report.decision];
  const Icon = m.icon;
  const interesting = report.checks.filter((c) => c.status !== "pass");
  return (
    <div className="space-y-1.5" role="status" aria-label={`Safety guardian ${report.decision}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={m.tone}><Icon className="h-3.5 w-3.5" aria-hidden /> {m.label}</Chip>
        {!report.executable && <span className="text-2xs text-muted">Not executable</span>}
      </div>
      <p className="text-xs text-muted">{report.reasons.join("; ") || m.text}</p>
      {!compact && interesting.length > 0 && (
        <ul className="space-y-0.5 text-2xs text-muted">
          {interesting.map((c) => (
            <li key={c.name} className="flex items-center gap-1.5">
              <CheckCircle2 className={`h-3 w-3 ${c.status === "fail" ? "text-danger" : "text-warning"}`} aria-hidden />
              <span>{c.name}</span>
              <Mono>{c.predicted.toFixed(2)}{c.unit}</Mono>
              <span>({c.direction === "max" ? "≤" : "≥"} <Mono>{c.limit}</Mono>)</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
