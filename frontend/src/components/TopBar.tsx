import { AnimatePresence, motion } from "framer-motion";
import { Box, Gauge, Layers, Loader2, Pause, Play, RotateCcw, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type MachineRow } from "../lib/api";
import { PRIMARY_MACHINE, activeMachine, rememberMachine } from "../lib/machine";
import { useSimStore, useTwinStore } from "../state/stores";
import { Button, Chip } from "./ui";

const NO_KINDS: Record<string, string> = {};

const CONN = {
  connected: { tone: "success", text: "Connected" },
  connecting: { tone: "warning", text: "Connecting…" },
  reconnecting: { tone: "warning", text: "Reconnecting…" },
  disconnected: { tone: "danger", text: "Disconnected" },
} as const;

/** Choose which simulated machine this tab shows. A switch starts that machine's simulator and reloads the tab. */
function MachinePicker() {
  const active = activeMachine();
  const [rows, setRows] = useState<MachineRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    api.machines().then((r) => { if (!stop) setRows(r.machines); }).catch((e: Error) => { if (!stop) setError(e.message); });
    // a remembered non-primary machine must exist on this backend (e.g. after a restart)
    if (active !== PRIMARY_MACHINE) api.startMachine(active).catch((e: Error) => { if (!stop) setError(e.message); });
    return () => { stop = true; };
  }, [active]);
  const choose = async (id: string): Promise<void> => {
    if (id === active) return;
    setBusy(true);
    setError(null);
    try {
      if (id !== PRIMARY_MACHINE) await api.startMachine(id);
      rememberMachine(id);
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <label className="flex items-center gap-1 text-xs text-muted">
        <span className="sr-only xl:not-sr-only">Machine</span>
        <select
          aria-label="Machine"
          value={active}
          disabled={busy || rows.length === 0}
          onChange={(e) => void choose(e.target.value)}
          className="h-8 rounded-md border border-border bg-surface2 px-2 text-xs text-text"
        >
          {(rows.length ? rows : [{ id: active, started: true } as MachineRow]).map((m) => (
            <option key={m.id} value={m.id}>{m.id}{m.started ? "" : " (starts on selection)"}</option>
          ))}
        </select>
      </label>
      {busy && <p role="status" className="absolute left-0 top-9 z-50 w-64 rounded-panel border border-border bg-surface p-2 text-xs text-muted">Starting the machine. A first start trains its own model (about 30 s).</p>}
      {error && <p role="alert" className="absolute left-0 top-9 z-50 w-64 rounded-panel border border-danger/50 bg-surface p-2 text-xs text-danger">{error}</p>}
    </div>
  );
}

function BreakButton() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [severity, setSeverity] = useState(0.8);
  const [error, setError] = useState<string | null>(null);
  const kinds = useSimStore((s) => s.status?.fault_kinds ?? NO_KINDS);
  const connected = useSimStore((s) => s.connection === "connected");
  const inject = async (kind: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api.fault(kind, severity);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <Button variant="danger" onClick={() => setOpen((o) => !o)} disabled={!connected} aria-expanded={open} aria-haspopup="menu" title={connected ? "Inject a fault into the simulated machine" : "Needs a backend connection"}>
        <Zap className="h-4 w-4 shrink-0" aria-hidden /> <span className="whitespace-nowrap">Break the System</span>
      </Button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15, ease: [0.2, 0, 0, 1] }}
            className="absolute right-0 top-11 z-40 w-80 rounded-panel border border-border bg-surface p-3 shadow-[0_8px_24px_rgba(0,0,0,.45)]"
          >
            <label className="mb-3 block text-xs text-muted">
              Severity <span className="font-mono text-text">{Math.round(severity * 100)}%</span>
              <input type="range" min={0.3} max={1} step={0.05} value={severity} onChange={(e) => setSeverity(Number(e.target.value))} className="mt-1 w-full accent-danger" />
            </label>
            <ul className="space-y-1">
              {Object.entries(kinds).map(([k, desc]) => (
                <li key={k}>
                  <button type="button" role="menuitem" disabled={busy} onClick={() => void inject(k)} className="w-full rounded-panel px-2 py-1.5 text-left hover:bg-surface2 disabled:opacity-50">
                    <span className="block text-sm capitalize">{k.replaceAll("_", " ")}</span>
                    <span className="block text-xs text-muted">{desc}</span>
                  </button>
                </li>
              ))}
            </ul>
            {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const SENSOR_CHOICES = ["coolant_pressure", "coolant_flow", "motor_current", "temperature", "vibration", "rpm", "bearing_wear", "power_draw"];
const SENSOR_KINDS: Record<string, string> = {
  offset: "Constant offset",
  drift: "Slow drift",
  stuck: "Stuck at last value",
  spike: "Random spikes",
};

function BreakSensorButton() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [v, setV] = useState("coolant_pressure");
  const connected = useSimStore((s) => s.connection === "connected");
  const inject = async (kind: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api.sensorFault(v, kind, 0.25);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <Button onClick={() => setOpen((o) => !o)} disabled={!connected} aria-expanded={open} aria-haspopup="menu" aria-label="Break a Sensor" title="Make one sensor report wrongly; the machine itself stays healthy">
        <Gauge className="h-4 w-4" aria-hidden /> <span className="hidden whitespace-nowrap lg:inline">Break a Sensor</span>
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 top-11 z-40 w-72 rounded-panel border border-border bg-surface p-3 shadow-[0_8px_24px_rgba(0,0,0,.45)]">
          <label className="mb-2 block text-xs text-muted">
            Sensor
            <select value={v} onChange={(e) => setV(e.target.value)} className="mt-1 h-8 w-full rounded border border-border bg-surface2 px-2 text-sm text-text">
              {SENSOR_CHOICES.map((n) => <option key={n} value={n}>{n.replaceAll("_", " ")}</option>)}
            </select>
          </label>
          <ul className="space-y-1">
            {Object.entries(SENSOR_KINDS).map(([k, label]) => (
              <li key={k}>
                <button type="button" role="menuitem" disabled={busy} onClick={() => void inject(k)} className="w-full rounded-panel px-2 py-1.5 text-left text-sm hover:bg-surface2 disabled:opacity-50">{label}</button>
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const connection = useSimStore((s) => s.connection);
  const status = useSimStore((s) => s.status);
  const mode = useTwinStore((s) => s.renderMode);
  const setMode = useTwinStore((s) => s.setRenderMode);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);
  const running = status?.running ?? false;
  const toggle = async (): Promise<void> => {
    setBusy(true);
    setOpError(null);
    try {
      // use the response, not only the WebSocket event, so the button never shows stale state
      useSimStore.getState().setStatus(running ? await api.stop() : await api.start());
    } catch (e) {
      setOpError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reset = async (): Promise<void> => {
    setBusy(true);
    setOpError(null);
    try {
      await api.reset();
      await api.start();
      setConfirmReset(false);
    } catch (e) {
      setOpError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const c = connection === "connected" && !status?.ready ? { tone: "warning" as const, text: "Initializing simulator…" } : CONN[connection];
  return (
    <header className="relative flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
      <div className="flex items-center gap-2 pr-2">
        <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden>
          <rect width="32" height="32" rx="8" fill="#1E242C" />
          <circle cx="10" cy="16" r="4" fill="#22D3EE" />
          <circle cx="22" cy="9" r="3" fill="#A78BFA" />
          <circle cx="22" cy="23" r="3" fill="#F43F5E" />
          <path d="M13 15l6-5M13 17l6 5" stroke="#8A94A3" strokeWidth="1.5" />
        </svg>
        <span className="text-[15px] font-semibold">CausalTwin</span>
      </div>
      <MachinePicker />
      <Chip title="Machine source" className="hidden xl:inline-flex">Line A · Machine {activeMachine()} · simulator</Chip>
      <Chip tone={running ? "success" : "muted"}>
        <span className={`h-2 w-2 rounded-full ${running ? "bg-success" : "bg-muted"}`} aria-hidden /> {running ? "Live sim" : "Paused"}
      </Chip>
      <Chip tone={c.tone}>
        {connection === "connecting" || connection === "reconnecting" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <span className={`h-2 w-2 rounded-full ${connection === "connected" ? "bg-success" : "bg-danger"}`} aria-hidden />}
        {c.text}
      </Chip>
      <div className="ml-auto flex items-center gap-2">
        <Button onClick={() => void toggle()} disabled={!status?.ready || busy} aria-label={running ? "Pause simulation" : "Start simulation"}>
          {running ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          <span className="hidden md:inline">{running ? "Pause" : "Start"}</span>
        </Button>
        <div className="relative">
          <Button onClick={() => setConfirmReset((o) => !o)} disabled={!status?.ready || busy} aria-label="Reset machine" aria-expanded={confirmReset} aria-haspopup="dialog" title="Replace the machine with a fresh healthy one">
            <RotateCcw className="h-4 w-4" aria-hidden />
          </Button>
          {confirmReset && (
            <div role="alertdialog" aria-label="Confirm machine reset" className="absolute right-0 top-10 z-50 w-72 space-y-2 rounded-panel border border-warning/50 bg-surface p-3 text-xs shadow-xl">
              <p>Replace the simulated machine with a fresh healthy one? The current incident, recommendations and history are discarded. This affects the simulator only.</p>
              <div className="flex gap-2">
                <Button variant="danger" loading={busy} onClick={() => void reset()}>Reset machine</Button>
                <Button onClick={() => setConfirmReset(false)} disabled={busy}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
        <Button variant="ghost" onClick={() => setMode(mode === "3d" ? "2d" : "3d")} aria-label={mode === "3d" ? "Use 2D schematic" : "Use 3D view"} title={mode === "3d" ? "2D schematic" : "3D view"}>
          {mode === "3d" ? <Layers className="h-4 w-4" aria-hidden /> : <Box className="h-4 w-4" aria-hidden />}
        </Button>
        <BreakSensorButton />
        <BreakButton />
      </div>
      {opError && <p role="alert" className="absolute right-4 top-14 z-50 rounded border border-danger/50 bg-surface px-2 py-1 text-xs text-danger">{opError}</p>}
    </header>
  );
}
