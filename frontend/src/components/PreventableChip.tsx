import { Hourglass } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Preventability } from "../lib/types";
import { useSimStore } from "../state/stores";
import { Chip, Mono } from "./ui";

const mmss = (sec: number): string => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

/** Live "Preventable for MM:SS" while a failure is developing (Predicted, model-based). */
export function PreventableChip() {
  const running = useSimStore((s) => s.status?.running ?? false);
  const [w, setW] = useState<Preventability | null>(null);
  useEffect(() => {
    if (!running) return undefined;
    let alive = true;
    let inflight = false;
    // one request at a time, and none while the tab is hidden (the forecast is a heavy model call)
    const poll = (): void => {
      if (inflight || document.hidden) return;
      inflight = true;
      api.preventability("live")
        .then((r) => alive && setW(r))
        .catch(() => alive && setW(null))
        .finally(() => { inflight = false; });
    };
    poll();
    const id = window.setInterval(poll, 6000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [running]);
  if (!w || w.status === "no_failure_projected") return null;
  if (w.status === "preventable_until" || w.status === "preventable_throughout") {
    const s = w.preventable_for_seconds ?? 0;
    const lo = w.ci_low_steps !== undefined ? mmss(w.ci_low_steps * 60) : null;
    const hi = w.ci_high_steps !== undefined ? mmss(w.ci_high_steps * 60) : null;
    return (
      <Chip tone="warning" title={`Predicted (model). Spread across bootstrapped models: ${lo ?? "?"} to ${hi ?? "?"}. ${w.message}`}>
        <Hourglass className="h-3.5 w-3.5" aria-hidden /> Preventable for <Mono>{mmss(s)}</Mono>
      </Chip>
    );
  }
  // Distinguish the backend statuses instead of one blanket "Window closed". This chip is the
  // single-fix counterfactual window; the "Act within N min" chip comes from the separate timing
  // model for the recommended (possibly combined) change, so the two can legitimately differ.
  const note = " This chip covers the single-fix counterfactual window; the recommendation's own deadline is shown separately and is computed by a different model.";
  if (w.status === "already_late") {
    return <Chip tone="danger" title={w.message + note}><Hourglass className="h-3.5 w-3.5" aria-hidden /> Failure level reached</Chip>;
  }
  if (w.status === "too_late") {
    return <Chip tone="danger" title={w.message + note}><Hourglass className="h-3.5 w-3.5" aria-hidden /> No single safe fix left</Chip>;
  }
  return <Chip tone="muted" title={w.message}><Hourglass className="h-3.5 w-3.5" aria-hidden /> Window unavailable</Chip>;
}
