import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Bot, Box, Check, FileText, HelpCircle, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";
import { labelOf, pct, signedPct } from "../lib/format";
import type { Explanation, Ineffective, Recommendation, Timing } from "../lib/types";
import { useGraphStore, useInterventionStore, useSimStore, useTwinStore } from "../state/stores";
import { COMPONENTS, componentOfVariable } from "../twin/componentMap";
import { Button, Chip, Mono } from "./ui";
import { ConfidenceBadge, TimeToAct } from "./widgets";
import { GuardianBadge } from "./Guardian";

const REFUTATION_LABELS: Record<string, string> = {
  placebo_treatment: "Placebo",
  random_common_cause: "Random cause",
  data_subset: "Subset",
};

export function actionText(rec: Recommendation): string {
  return rec.actions
    .map((a) => `${a.delta_pct > 0 ? "Raise" : "Lower"} ${labelOf(a.var)} ${signedPct(a.delta_pct)}`)
    .join("  +  ");
}

/** The recommended intervention: the most prominent element of every view it appears in. */
export function DecisionCard({ rec, ineffective, explanation, timing, risk_now, compact = false, baseline }: {
  rec: Recommendation;
  ineffective: Ineffective[];
  explanation?: Explanation;
  timing?: Timing | null;
  risk_now: number;
  compact?: boolean;
  baseline?: { label: string; delta_pct: number } | null;
}) {
  const [why, setWhy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const verified = useInterventionStore((s) => s.verified);
  const verifying = useInterventionStore((s) => s.verifyingRec === rec.rec_id);
  const setVerifying = useInterventionStore((s) => s.setVerifying);
  const setVerified = useInterventionStore((s) => s.setVerified);
  const connected = useSimStore((s) => s.connection === "connected");
  const isVerified = verified !== null && verified.rec_id === rec.rec_id;
  const actualAfter = isVerified ? verified.causaltwin.failure_probability : null;
  const delayMin = timing?.latest_delay_minutes ?? null;
  const blocked = rec.executable === false;

  const verify = async (): Promise<void> => {
    setError(null);
    setVerifying(rec.rec_id);
    try {
      const res = await api.verify(rec.rec_id);
      setVerified(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setVerifying(null);
    }
  };

  const show3d = (): void => {
    const comps = rec.actions.map((a) => componentOfVariable(a.var)?.id).filter((x): x is NonNullable<typeof x> => !!x);
    useTwinStore.getState().setOverlay({ mode: "predicted", components: comps, at: Date.now() });
    useGraphStore.getState().setRootCause(rec.causal_path, rec.causal_path[0]?.source ?? null);
    const first = comps[0];
    if (first) {
      useTwinStore.getState().setSelected(first);
      useTwinStore.getState().setCamera(COMPONENTS[first].camera);
    }
  };

  return (
    <article className="rounded-panel border border-accent/40 bg-surface shadow-[0_1px_2px_rgba(0,0,0,.4)]" aria-label="Recommended action">
      <header className="flex items-start justify-between gap-2 px-4 pt-3">
        <h3 className="text-xs font-medium uppercase tracking-[0.04em] text-accent">Recommended action</h3>
        <TimeToAct minutes={delayMin} />
      </header>
      <div className="space-y-3 p-4 pt-2">
        <p className="text-lg font-semibold leading-snug">{actionText(rec)}</p>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Mono className="text-sm">
            Risk <span className="text-danger">{pct(risk_now)}</span> <ArrowRight className="inline h-3.5 w-3.5 text-muted" aria-hidden />{" "}
            <span className={isVerified ? "text-success" : "text-predicted"}>{pct(isVerified && actualAfter !== null ? actualAfter : rec.risk_after.value)}</span>
          </Mono>
          <span className="text-xs text-muted">
            CI <Mono>{pct(rec.risk_after.low)}–{pct(rec.risk_after.high)}</Mono>
          </span>
          {isVerified ? (
            <Chip tone="success"><Check className="h-3.5 w-3.5" aria-hidden /> Verified in simulation</Chip>
          ) : (
            <Chip tone="predicted">Predicted</Chip>
          )}
        </div>

        {isVerified && (
          <p className="rounded-panel bg-surface2 px-3 py-2 text-xs text-muted">
            Predicted <Mono className="text-predicted">{pct(rec.risk_after.value)}</Mono> · Verified{" "}
            <Mono className="text-success">{pct(verified.causaltwin.failure_probability)}</Mono> · Δ{" "}
            <Mono>{signedPct(100 * (verified.causaltwin.failure_probability - rec.risk_after.value))}</Mono> pts
            {verified.causaltwin_prevented ? "" : " — prediction not confirmed"}
          </p>
        )}

        {!compact && rec.causal_path.length > 0 && (
          <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
            Path:
            {[rec.causal_path[0]?.source, ...rec.causal_path.map((e) => e.target)].map((v, i, arr) => (
              <span key={`${v}-${i}`} className="inline-flex items-center gap-1">
                <span className={i === 0 ? "text-cause" : i === arr.length - 1 ? "text-target" : "text-text"}>{labelOf(v ?? "")}</span>
                {i < arr.length - 1 && <ArrowRight className="h-3 w-3" aria-hidden />}
              </span>
            ))}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {rec.refutations.map((r) => (
            <Chip key={r.name} tone={r.passed ? "success" : "danger"} title={r.detail}>
              {r.passed ? <Check className="h-3 w-3" aria-hidden /> : <X className="h-3 w-3" aria-hidden />} {REFUTATION_LABELS[r.name] ?? r.name}
            </Chip>
          ))}
          <ConfidenceBadge value={rec.confidence} reasons={rec.low_confidence} />
        </div>

        {rec.safety && <GuardianBadge report={rec.safety} compact={compact} />}

        {rec.low_confidence.length > 0 && (
          <p className="flex items-start gap-2 rounded-panel border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning" role="status">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {rec.low_confidence.join("; ")}
          </p>
        )}

        {!compact && rec.side_effects.filter((s) => s.var !== rec.actions[0]?.var && Math.abs(s.change_pct) >= 1).length > 0 && (
          <p className="text-xs text-muted">
            Side effects:{" "}
            {rec.side_effects
              .filter((s) => s.var !== rec.actions[0]?.var && Math.abs(s.change_pct) >= 1)
              .slice(0, 3)
              .map((s) => (
                <span key={s.var} className={s.outside_safe_range ? "text-danger" : ""}>
                  {labelOf(s.var)} <Mono>{signedPct(s.change_pct, 1)}</Mono>
                  {s.outside_safe_range ? " (outside safe range)" : " (within limits)"}{"; "}
                </span>
              ))}
          </p>
        )}

        {!compact && ineffective.length > 0 && (
          <p className="text-xs text-muted">
            Not effective:{" "}
            {ineffective.slice(0, 4).map((i, k) => (
              <span key={i.var}>
                {k > 0 && ", "}
                {i.label} (<Mono>−{Math.round(i.best_reduction * 100)}%</Mono>)
              </span>
            ))}
            {baseline && <span> · SHAP baseline would change {baseline.label} {signedPct(baseline.delta_pct)}</span>}
          </p>
        )}

        {explanation && (
          <div className="rounded-panel bg-surface2 p-3 text-xs leading-relaxed text-text/90">
            <div className="mb-1 flex items-center gap-2">
              <Chip tone={explanation.source === "llm" ? "cause" : "muted"} title={explanation.note}>
                {explanation.source === "llm" ? <Bot className="h-3 w-3" aria-hidden /> : <FileText className="h-3 w-3" aria-hidden />}
                {explanation.source === "llm" ? "AI" : "Template"}
              </Chip>
              {!explanation.validator.ok && <Chip tone="warning">validator flagged text</Chip>}
            </div>
            <AnimatePresence initial={false}>
              <motion.p key={why ? "full" : "short"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
                {why || compact ? explanation.text : explanation.text.split(/(?<=\.)\s/).slice(0, 3).join(" ")}
              </motion.p>
            </AnimatePresence>
          </div>
        )}

        {error && <p role="alert" className="text-xs text-danger">{error}</p>}

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            onClick={verify}
            loading={verifying}
            disabled={!connected || blocked}
            title={blocked ? "Blocked by the Safety Guardian" : connected ? undefined : "Needs a backend connection"}
          >
            <Check className="h-4 w-4" aria-hidden /> Verify in simulator
          </Button>
          <Button onClick={() => setWhy((w) => !w)} aria-pressed={why}>
            <HelpCircle className="h-4 w-4" aria-hidden /> Why?
          </Button>
          <Button onClick={show3d}>
            <Box className="h-4 w-4" aria-hidden /> Show in 3D
          </Button>
        </div>
      </div>
    </article>
  );
}
