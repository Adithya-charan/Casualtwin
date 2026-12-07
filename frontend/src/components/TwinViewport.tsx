import { AnimatePresence } from "framer-motion";
import { Activity, Box, Factory, Layers, Maximize2, RotateCcw, WifiOff, ZoomIn, ZoomOut } from "lucide-react";
import { Component, Suspense, lazy, useEffect, useMemo, useState, type ErrorInfo, type ReactNode } from "react";
import { useGraphStore, useSimStore, useTwinStore, type CameraPreset } from "../state/stores";
import { CAMERA_PRESETS, COMPONENT_LIST, componentOfVariable, type ComponentId } from "../twin/componentMap";
import Schematic2D from "../twin/fallback/Schematic2D";
import { useFleetStore } from "../state/fleet";
import { PodInspectionPanel } from "../twin/panels/PodInspectionPanel";
import { ContextInspectionPanel } from "../twin/panels/ContextInspectionPanel";
import { ComponentInspectionPanel } from "../twin/panels/ComponentInspectionPanel";
import { CONTEXT_LIST, isContextId } from "../twin/context/contextMap";
import { PerfPanel } from "./PerfPanel";
import { activeMachine } from "../lib/machine";
import { Button, Skeleton } from "./ui";

const FactoryScene = lazy(() => import("../twin/FactoryScene"));

const webglAvailable = (): boolean => {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
};

class SceneBoundary extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("3D scene failed", error, info.componentStack);
    this.props.onFail();
  }
  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

function SceneSkeleton() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-graphite" role="status" aria-label="Loading 3D scene">
      <div className="flex flex-col items-center gap-3">
        <Skeleton className="h-24 w-64" />
        <Skeleton className="h-3 w-40" />
      </div>
    </div>
  );
}

/**
 * The 3D factory viewport with camera presets, inspection panel, 2D fallback, and disconnected banner.
 * `onWhatIf`/`onShowGraph` let the host page route actions from the inspection panel.
 */
export function TwinViewport({ onWhatIf, onShowGraph, className = "", hideInspection = false }: {
  onWhatIf?: (variable: string) => void;
  onShowGraph?: (variable: string) => void;
  className?: string;
  hideInspection?: boolean;
}) {
  const mode = useTwinStore((s) => s.renderMode);
  const setMode = useTwinStore((s) => s.setRenderMode);
  const lowFps = useTwinStore((s) => s.lowFps);
  const preset = useTwinStore((s) => s.cameraPreset);
  const setPreset = useTwinStore((s) => s.setCamera);
  const selected = useTwinStore((s) => s.selectedComponent);
  const setSelected = useTwinStore((s) => s.setSelected);
  const causeVar = useGraphStore((s) => s.rootCauseVar);
  const requestZoom = useTwinStore((s) => s.requestZoom);
  const showContext = useTwinStore((s) => s.showContext);
  const setShowContext = useTwinStore((s) => s.setShowContext);
  const connection = useSimStore((s) => s.connection);
  const fault = useSimStore((s) => s.activeFaultKind);
  const [resetKey, setResetKey] = useState(0);
  const pod = useFleetStore((s) => s.selected);
  const fleetRows = useFleetStore((s) => s.rows);
  const selectPod = useFleetStore((s) => s.select);
  const here = activeMachine();
  const hasGl = useMemo(webglAvailable, []);
  const lowMem = typeof navigator !== "undefined" && "deviceMemory" in navigator && ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 2;
  const [dismissedFps, setDismissedFps] = useState(false);
  const [showPerf, setShowPerf] = useState(false);
  const [wrap, setWrap] = useState<HTMLDivElement | null>(null);

  useEffect(() => { if (pod) setSelected(null); }, [pod, setSelected]);
  useEffect(() => { if (selected) selectPod(null); }, [selected, selectPod]);
  useEffect(() => {
    if (!hasGl || lowMem) setMode("2d");
  }, [hasGl, lowMem, setMode]);

  const presets = (Object.keys(CAMERA_PRESETS) as CameraPreset[]).filter((p) => (p !== "fault" || fault !== null) && (showContext || !["cnc", "robot", "conveyor", "line"].includes(p)));
  const use3d = mode === "3d" && hasGl;

  return (
    <div ref={setWrap} className={`relative overflow-hidden rounded-panel border border-border bg-graphite ${className}`}>
      <div className="absolute inset-0">
        {use3d ? (
          <SceneBoundary onFail={() => setMode("2d")}>
            <Suspense fallback={<SceneSkeleton />}>
              <FactoryScene resetKey={resetKey} />
            </Suspense>
          </SceneBoundary>
        ) : (
          <Schematic2D />
        )}
      </div>

      {/* accessible alternative to the canvas */}
      <ul className="sr-only" aria-label="Machine components">
        {COMPONENT_LIST.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => setSelected(c.id)}>{c.label}</button>
          </li>
        ))}
        {showContext && CONTEXT_LIST.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => setSelected(c.id)}>{c.label} (visual-only, no telemetry)</button>
          </li>
        ))}
      </ul>
      <ul className="sr-only" aria-label="Other machines">
        {fleetRows.filter((r) => r.id !== here).map((r) => (
          <li key={r.id}><button type="button" onClick={() => selectPod(r.id)}>Inspect {r.id}</button></li>
        ))}
      </ul>
      <p className="sr-only" aria-live="assertive">{fault ? `Active fault: ${fault.replaceAll("_", " ")}` : ""}</p>

      {connection !== "connected" && (
        <div role="alert" className={`absolute inset-x-0 top-0 z-30 flex items-center justify-center gap-2 px-3 py-1.5 text-xs ${connection === "disconnected" ? "bg-danger/90 text-white" : "bg-warning/90 text-black"}`}>
          <WifiOff className="h-4 w-4" aria-hidden />
          {connection === "disconnected" ? "Disconnected from the backend. Data is stale." : connection === "connecting" ? "Connecting…" : "Reconnecting…"}
        </div>
      )}

      {lowFps && use3d && !dismissedFps && (
        <div className="absolute left-1/2 top-10 z-30 flex -translate-x-1/2 items-center gap-3 rounded-panel border border-warning/50 bg-surface/90 px-3 py-2 text-xs backdrop-blur">
          Low frame rate detected.
          <Button className="h-7 px-2 text-xs" onClick={() => setMode("2d")}>Switch to 2D schematic</Button>
          <button type="button" className="text-muted hover:text-text" onClick={() => setDismissedFps(true)}>Dismiss</button>
        </div>
      )}

      <div className="absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-1 rounded-panel border border-border bg-surface/75 p-1 backdrop-blur-md" role="toolbar" aria-label="Camera presets">
        {use3d &&
          presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                // "Fault Location" follows the discovered root cause, not a fixed camera
                const target = p === "fault" && causeVar ? componentOfVariable(causeVar) : undefined;
                if (target) {
                  setPreset(target.camera);
                  setSelected(target.id);
                } else setPreset(p);
              }}
              aria-pressed={preset === p}
              className={`rounded-md px-2 py-1 text-xs transition-colors ${preset === p ? "bg-accent text-white" : "text-muted hover:bg-surface2 hover:text-text"} ${p === "fault" ? "ring-1 ring-danger/60" : ""}`}
            >
              {CAMERA_PRESETS[p].label}
            </button>
          ))}
        {use3d && (
          <>
            <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => requestZoom(1)} className="rounded-md p-1.5 text-muted hover:bg-surface2 hover:text-text"><ZoomIn className="h-4 w-4" aria-hidden /></button>
            <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => requestZoom(-1)} className="rounded-md p-1.5 text-muted hover:bg-surface2 hover:text-text"><ZoomOut className="h-4 w-4" aria-hidden /></button>
          </>
        )}
        {use3d && (
          <button type="button" aria-label="Reset camera" title="Reset camera" onClick={() => { setPreset("line"); setSelected(null); setResetKey((k) => k + 1); }} className="rounded-md p-1.5 text-muted hover:bg-surface2 hover:text-text">
            <RotateCcw className="h-4 w-4" aria-hidden />
          </button>
        )}
        {use3d && (
          <button
            type="button"
            aria-label={showContext ? "Hide factory equipment models" : "Show factory equipment models"}
            aria-pressed={showContext}
            title="Factory equipment and building: visual-only, no telemetry. Hide for a lighter scene."
            onClick={() => { setShowContext(!showContext); if (showContext && isContextId(selected)) setSelected(null); }}
            className={`rounded-md p-1.5 hover:bg-surface2 ${showContext ? "text-accent" : "text-muted hover:text-text"}`}
          >
            <Factory className="h-4 w-4" aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-label={mode === "3d" ? "Switch to 2D schematic" : "Switch to 3D view"}
          title={hasGl ? (mode === "3d" ? "2D schematic" : "3D view") : "WebGL unavailable"}
          disabled={!hasGl}
          onClick={() => setMode(mode === "3d" ? "2d" : "3d")}
          className="rounded-md p-1.5 text-muted hover:bg-surface2 hover:text-text disabled:opacity-40"
        >
          {mode === "3d" ? <Layers className="h-4 w-4" aria-hidden /> : <Box className="h-4 w-4" aria-hidden />}
        </button>
        {use3d && (
          <button type="button" aria-label="Performance monitor" aria-pressed={showPerf} title="Performance monitor (FPS, draw calls, GPU)" onClick={() => setShowPerf((v) => !v)} className={`rounded-md p-1.5 hover:bg-surface2 ${showPerf ? "text-accent" : "text-muted hover:text-text"}`}>
            <Activity className="h-4 w-4" aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-label="Fullscreen"
          title="Fullscreen"
          onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : wrap?.requestFullscreen())}
          className="rounded-md p-1.5 text-muted hover:bg-surface2 hover:text-text"
        >
          <Maximize2 className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {showPerf && use3d && <PerfPanel onClose={() => setShowPerf(false)} />}

      <AnimatePresence>
        {pod && !hideInspection && use3d && pod !== here && <PodInspectionPanel key={pod} id={pod} />}
        {selected && !hideInspection && isContextId(selected) && (
          <ContextInspectionPanel key={selected} id={selected} onClose={() => setSelected(null)} />
        )}
        {selected && !hideInspection && !isContextId(selected) && (
          <ComponentInspectionPanel
            key={selected}
            id={selected as ComponentId}
            onClose={() => setSelected(null)}
            onWhatIf={(v) => onWhatIf?.(v)}
            onShowGraph={(v) => onShowGraph?.(v)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
