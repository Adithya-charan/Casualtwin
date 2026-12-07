import { motion } from "framer-motion";
import { Info, X } from "lucide-react";
import { useState } from "react";
import { Button, Chip, Mono } from "../../components/ui";
import { api } from "../../lib/api";
import { PRIMARY_MACHINE, rememberMachine } from "../../lib/machine";
import { useFleetStore } from "../../state/fleet";
import { MODEL_NAME, statusColour, statusText } from "../FleetPods";

/** Inspection card for another live-simulator machine: its backend status, honest about the telemetry that is not shown. */
export function PodInspectionPanel({ id }: { id: string }) {
  const row = useFleetStore((s) => s.rows.find((r) => r.id === id));
  const select = useFleetStore((s) => s.select);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const open = async (): Promise<void> => {
    setBusy(true);
    setErr(null);
    try {
      if (id !== PRIMARY_MACHINE) await api.startMachine(id);
      rememberMachine(id);
      window.location.reload();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}
      aria-label={`${id} inspection`}
      className="absolute bottom-14 right-3 top-3 z-20 w-[300px] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-panel border border-border bg-surface/80 p-4 backdrop-blur-md"
    >
      <header className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold">Machine {id}</h3>
          <p className="text-xs text-muted">{MODEL_NAME[id] ?? "Machine"} · drawn model</p>
          <Chip tone="muted" className="mt-1">Simulated · live_simulator runtime</Chip>
        </div>
        <button type="button" aria-label="Close inspection panel" onClick={() => select(null)} className="rounded p-1 text-muted hover:bg-surface2 hover:text-text"><X className="h-4 w-4" aria-hidden /></button>
      </header>
      <p className="mb-3 flex items-center gap-2 text-sm"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: statusColour(row) }} aria-hidden />{statusText(row)}</p>
      {row?.started ? (
        <dl className="space-y-1 text-xs">
          <div className="flex justify-between"><dt className="text-muted">State</dt><dd>{row.running ? "running" : "paused"} ({row.status})</dd></div>
          <div className="flex justify-between"><dt className="text-muted">Failure risk</dt><dd><Mono>{row.risk === null ? "–" : `${Math.round(row.risk * 100)}%`}</Mono></dd></div>
          <div className="flex justify-between"><dt className="text-muted">Simulation step</dt><dd><Mono>{row.t}</Mono></dd></div>
          <div className="flex justify-between"><dt className="text-muted">Open incident</dt><dd><Mono>{row.incident ?? "none"}</Mono></dd></div>
          <div className="flex justify-between"><dt className="text-muted">Active faults</dt><dd><Mono>{row.faults.length ? row.faults.join(", ") : "none"}</Mono></dd></div>
        </dl>
      ) : (
        <p className="text-xs text-muted">Not started. Opening it starts its own simulator and model (about 30 s the first time).</p>
      )}
      <p className="mt-3 flex gap-2 rounded-panel bg-surface2 p-2 text-xs text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        Component and sensor readings for this machine are <b>not shown in the 3D view</b>: the values above are the only data drawn here (from <Mono>GET /machines</Mono>). Open the machine to see its sensors, graph, diagnosis, recommendations and assistant, all scoped to {id}.
      </p>
      {err && <p role="alert" className="mt-2 text-xs text-danger">{err}</p>}
      <div className="mt-4 border-t border-border pt-3">
        <Button onClick={() => void open()} disabled={busy}>{busy ? "Opening…" : `Open ${id} (switch dashboard)`}</Button>
      </div>
    </motion.aside>
  );
}
