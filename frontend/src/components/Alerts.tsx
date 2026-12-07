import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { clockTime } from "../lib/format";
import { useSimStore, type AlertItem } from "../state/stores";
import { Mono } from "./ui";

const ICON = {
  info: <Info className="h-4 w-4 text-predicted" aria-hidden />,
  warning: <AlertTriangle className="h-4 w-4 text-warning" aria-hidden />,
  danger: <OctagonAlert className="h-4 w-4 text-danger" aria-hidden />,
  success: <CheckCircle2 className="h-4 w-4 text-success" aria-hidden />,
};

export function AlertFeed({ limit = 8 }: { limit?: number }) {
  const alerts = useSimStore((s) => s.alerts);
  const step = useSimStore((s) => s.status?.step_seconds ?? 60);
  if (alerts.length === 0) return <p className="text-xs text-muted">No alerts. The machine is running normally.</p>;
  return (
    <ul className="space-y-2" aria-live="polite">
      {alerts.slice(0, limit).map((a) => (
        <li key={a.id} className="flex items-start gap-2 text-xs">
          <span className="mt-0.5">{ICON[a.level]}</span>
          <Mono className="mt-0.5 text-muted">{clockTime(a.t, step)}</Mono>
          <span className="flex-1 leading-snug">{a.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** Bottom-right toasts: max 3, 5 s auto-dismiss; faults persist until acknowledged. */
export function Toasts() {
  const alerts = useSimStore((s) => s.alerts);
  const ack = useSimStore((s) => s.ackAlert);
  const seen = useRef(new Set<number>());
  const visible = useRef<AlertItem[]>([]);
  const fresh = alerts.filter((a) => (a.level === "info" || a.level === "success") && !a.acknowledged && (a.persistent || !seen.current.has(a.id))).slice(0, 3);
  visible.current = fresh;
  useEffect(() => {
    const timers = alerts
      .filter((a) => !a.persistent && !a.acknowledged)
      .map((a) => window.setTimeout(() => ack(a.id), 5000));
    return () => timers.forEach(window.clearTimeout);
  }, [alerts, ack]);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      <AnimatePresence>
        {fresh.map((a) => (
          <motion.div
            key={a.id}
            layout
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ duration: 0.25, ease: [0.2, 0, 0, 1] }}
            role={a.level === "danger" ? "alert" : "status"}
            className="pointer-events-auto flex items-start gap-2 rounded-panel border border-border bg-surface p-3 text-sm shadow-[0_8px_24px_rgba(0,0,0,.35)]"
          >
            {ICON[a.level]}
            <span className="flex-1 leading-snug">{a.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => ack(a.id)} className="rounded p-1 text-muted hover:bg-surface2 hover:text-text">
              <X className="h-4 w-4" aria-hidden />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
