import { motion } from "framer-motion";
import { Crosshair, Info, X } from "lucide-react";
import { Chip } from "../../components/ui";
import { useTwinStore } from "../../state/stores";
import { CAMERA_PRESETS } from "../componentMap";
import { CONTEXT_OBJECTS, type ContextId } from "../context/contextMap";
import { ProductionPanel } from "../robot/ProductionPanel";
import { RobotControls } from "../robot/RobotControls";

/** Honest inspection card for visual-context models: no readings, no health, no causal links exist for them. */
export function ContextInspectionPanel({ id, onClose }: { id: ContextId; onClose: () => void }) {
  const def = CONTEXT_OBJECTS[id];
  const setCamera = useTwinStore((s) => s.setCamera);
  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ duration: 0.25, ease: [0.2, 0, 0, 1] }}
      aria-label={`${def.label} inspection`}
      className="absolute bottom-14 right-3 top-3 z-20 w-[300px] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-panel border border-border bg-surface/80 p-4 shadow-[0_8px_24px_rgba(0,0,0,.35)] backdrop-blur-md"
    >
      <header className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold">{def.label}</h3>
          <Chip tone="muted" className="mt-1">Visual-only · no simulated telemetry</Chip>
        </div>
        <button type="button" aria-label="Close inspection panel" onClick={onClose} className="rounded p-1 text-muted hover:bg-surface2 hover:text-text">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </header>
      <p className="flex gap-2 rounded-panel bg-surface2 p-2 text-xs text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        The simulator models one instrumented machine. This object is drawn so the twin reads as a production cell; it has no sensors, health state, fault or causal links in the backend, and CausalTwin makes no claim about it.
      </p>
      <p className="mt-3 text-xs">{def.description}</p>
      <h4 className="mt-3 text-2xs uppercase tracking-[0.08em] text-muted">Modelled parts</h4>
      <ul className="mt-1 space-y-0.5 text-xs">
        {def.parts.map((p) => (
          <li key={p} className="flex justify-between gap-2">
            <span>{p}</span>
            <span className="text-muted">no sensor mapped</span>
          </li>
        ))}
      </ul>
      {id === "ctx:robot" && <RobotControls />}
      {(id === "ctx:cnc" || id === "ctx:inspection" || id === "ctx:output" || id === "ctx:reject" || id === "ctx:conveyor") && <ProductionPanel />}
      <footer className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3 text-xs">
        <button type="button" className="flex items-center gap-1 rounded-panel border border-border px-2 py-1 hover:bg-surface2" onClick={() => setCamera(def.camera)}>
          <Crosshair className="h-3.5 w-3.5" aria-hidden /> Focus camera ({CAMERA_PRESETS[def.camera].label})
        </button>
      </footer>
    </motion.aside>
  );
}
