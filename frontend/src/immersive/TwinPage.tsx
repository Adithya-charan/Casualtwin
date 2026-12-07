import { Canvas } from "@react-three/fiber";
import { safeEvents } from "../lib/safeEvents";
import { XR, XROrigin, createXRStore } from "@react-three/xr";
import { AnimatePresence } from "framer-motion";
import { Footprints, Orbit, Volume2, VolumeX, Glasses, ArrowLeft, WifiOff } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useStore } from "zustand";
import { navigate, onLinkClick } from "../design/router";
import { useBackendBootstrap } from "../lib/bootstrap";
import { labelOf, pct } from "../lib/format";
import { useGraphStore, useInterventionStore, useSimStore, useTwinStore, type CameraPreset } from "../state/stores";
import { CAMERA_PRESETS, COMPONENTS, type ComponentId } from "../twin/componentMap";
import Schematic2D from "../twin/fallback/Schematic2D";
import { ComponentInspectionPanel } from "../twin/panels/ComponentInspectionPanel";
import { activeMachine } from "../lib/machine";
import { useLineView } from "../twin/robot/lineView";
import { useMachineAudio } from "./audio";
import { LineHud } from "./LineHud";
import { CinematicRig, WalkRig, walkInput } from "./rigs";
import { VRLayer } from "./VRLayer";
import { World } from "./World";

const xrStore = createXRStore({
  foveation: 0.6,
  frameRate: "high",
  offerSession: false,
  controller: { teleportPointer: true },
  hand: { teleportPointer: true },
});

const webglOk = (): boolean => {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
};

type Mode = "cinematic" | "walk";
const PRESETS: CameraPreset[] = ["line", "robot", "cnc", "inspection", "conveyor", "full", "motor", "cooling", "bearing", "fault"];
/** Labels for this page: the production line first, then the instrumented machine's components. */
const PRESET_LABELS: Partial<Record<CameraPreset, string>> = { line: "Production line", robot: "Robot", cnc: "CNC", inspection: "Inspection & sorting", conveyor: "Input conveyor", full: "Machine", fault: "Fault location" };

function Hud({ mode, setMode, audio, setAudio, vrSupported, smooth, setSmooth }: {
  mode: Mode;
  setMode: (m: Mode) => void;
  audio: boolean;
  setAudio: (v: boolean) => void;
  vrSupported: boolean;
  smooth: boolean;
  setSmooth: (v: boolean) => void;
}) {
  const risk = useSimStore((s) => s.risk);
  const incident = useSimStore((s) => s.status?.incident ?? null);
  const connection = useSimStore((s) => s.connection);
  const cause = useGraphStore((s) => s.rootCauseVar);
  const preset = useTwinStore((s) => s.cameraPreset);
  const setCamera = useTwinStore((s) => s.setCamera);
  const rec = useInterventionStore((s) => s.recommendation);
  const minutes = rec?.timing?.latest_delay_minutes ?? null;
  const live = connection === "connected";
  const line = useLineView(2);
  return (
    <>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between p-4">
        <div className="pointer-events-auto flex items-center gap-3">
          <a href="/" onClick={onLinkClick} className="flex h-8 items-center gap-1.5 rounded-panel border border-border bg-bg/70 px-2.5 text-xs text-muted backdrop-blur hover:text-text" aria-label="Back to the landing page">
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden /> Home
          </a>
          <a href="/app" onClick={onLinkClick} className="flex h-8 items-center gap-1.5 rounded-panel border border-border bg-bg/70 px-2.5 text-xs text-muted backdrop-blur hover:text-text">
            Command center
          </a>
          <div className="flex rounded-panel border border-border bg-bg/70 p-0.5 backdrop-blur" role="tablist" aria-label="View mode">
            {([["cinematic", Orbit, "Cinematic"], ["walk", Footprints, "Walk"]] as const).map(([m, Icon, label]) => (
              <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`flex h-7 items-center gap-1.5 rounded px-2.5 text-xs ${mode === m ? "bg-surface2 text-text" : "text-muted hover:text-text"}`}>
                <Icon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden /> {label}
              </button>
            ))}
          </div>
          {vrSupported && (
            <button onClick={() => void xrStore.enterVR()} className="flex h-8 items-center gap-1.5 rounded-panel bg-accent px-3 text-xs font-medium text-bg hover:opacity-90">
              <Glasses className="h-4 w-4" strokeWidth={1.5} aria-hidden /> Enter VR
            </button>
          )}
        </div>
        <div className="pointer-events-auto flex items-center gap-2">
          <label className="flex h-8 items-center gap-1.5 rounded-panel border border-border bg-bg/70 px-2.5 text-xs text-muted backdrop-blur">
            <input type="checkbox" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} /> Smooth VR locomotion
          </label>
          <button onClick={() => setAudio(!audio)} aria-pressed={audio} aria-label="Machine audio" className="flex h-8 w-8 items-center justify-center rounded-panel border border-border bg-bg/70 text-muted backdrop-blur hover:text-text">
            {audio ? <Volume2 className="h-4 w-4" strokeWidth={1.5} /> : <VolumeX className="h-4 w-4" strokeWidth={1.5} />}
          </button>
        </div>
      </header>

      {mode === "cinematic" && (
        <div className="pointer-events-auto absolute bottom-16 left-1/2 z-20 flex -translate-x-1/2 gap-1 rounded-panel border border-border bg-bg/70 p-1 backdrop-blur" role="group" aria-label="Camera presets">
          {PRESETS.map((p) => (
            <button key={p} onClick={() => setCamera(p)} aria-pressed={preset === p} className={`h-7 rounded px-2.5 text-xs ${preset === p ? "bg-surface2 text-text" : "text-muted hover:text-text"}`}>
              {PRESET_LABELS[p] ?? CAMERA_PRESETS[p].label}
            </button>
          ))}
        </div>
      )}

      <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-20 grid grid-cols-2 border-t border-border bg-bg/80 backdrop-blur md:grid-cols-6">
        {[
          ["Machine", `${activeMachine()} · simulated`, "text-text"],
          ["Production", `${line.counts.passed} pass · ${line.counts.rejected} fail`, line.counts.rejected > 0 ? "text-warning" : "text-text"],
          ["Failure risk (model)", pct(risk), risk >= 0.6 ? "text-danger" : risk >= 0.3 ? "text-warning" : "text-text"],
          ["Root cause", cause ? labelOf(cause) : "none", cause ? "text-cause" : "text-muted"],
          ["Time to act", incident ? (minutes === null ? "n/a" : minutes < 1 ? "now" : `${Math.round(minutes)} min`) : "n/a", incident ? "text-warning" : "text-muted"],
          ["Feed", live ? "Live simulator" : connection, live ? "text-text" : "text-danger"],
        ].map(([k, v, c]) => (
          <div key={k} className="border-r border-border px-4 py-2 last:border-r-0">
            <p className="text-2xs uppercase text-muted">{k}</p>
            <p className={`font-mono text-md tabular-nums ${c}`}>{v}</p>
          </div>
        ))}
      </footer>

      {!live && (
        <div role="alert" className="pointer-events-none absolute left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-2 rounded-panel border border-danger/60 bg-bg/90 px-3 py-2 text-sm text-danger backdrop-blur">
          <WifiOff className="h-4 w-4" strokeWidth={1.5} aria-hidden /> Disconnected from the backend. Values are not live.
        </div>
      )}
    </>
  );
}

function WalkOverlay({ target }: { target: string | null }) {
  const [hint, setHint] = useState(true);
  const joy = useRef<HTMLDivElement>(null);
  const touch = typeof window !== "undefined" && "ontouchstart" in window;
  const base = useRef<{ x: number; y: number } | null>(null);
  return (
    <>
      <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2" aria-hidden>
        <div className={`h-2 w-2 rounded-full border ${target ? "border-cause bg-cause/60" : "border-text/60"}`} />
        {target && <p className="mt-2 -translate-x-1/2 whitespace-nowrap rounded bg-bg/80 px-2 py-0.5 font-mono text-xs text-cause">{COMPONENTS[target as ComponentId]?.label ?? target} · E</p>}
      </div>
      {hint && (
        <div className="absolute bottom-24 left-1/2 z-20 -translate-x-1/2 rounded-panel border border-border bg-bg/85 px-4 py-3 text-xs text-muted backdrop-blur">
          Click the scene to look around · WASD / arrows to walk (1.4 m/s) · E or click to inspect · Esc to release the mouse
          <button className="ml-3 text-text underline" onClick={() => setHint(false)}>Dismiss</button>
        </div>
      )}
      {touch && (
        <div
          ref={joy}
          className="absolute bottom-24 left-6 z-20 h-24 w-24 rounded-full border border-border bg-bg/60"
          onPointerDown={(e) => {
            base.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!base.current) return;
            walkInput.x = THREE.MathUtils.clamp((e.clientX - base.current.x) / 40, -1, 1);
            walkInput.y = THREE.MathUtils.clamp(-(e.clientY - base.current.y) / 40, -1, 1);
          }}
          onPointerUp={() => {
            base.current = null;
            walkInput.x = walkInput.y = 0;
          }}
          aria-label="Move"
        />
      )}
    </>
  );
}

export default function TwinPage() {
  useBackendBootstrap();
  const [mode, setMode] = useState<Mode>("cinematic");
  const [audio, setAudio] = useState(false);
  const [smooth, setSmooth] = useState(false);
  const [vrSupported, setVrSupported] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [ok] = useState(webglOk);
  const machine = useRef<THREE.Group>(null);
  const origin = useRef<THREE.Group>(null);
  const selected = useTwinStore((s) => s.selectedComponent) as ComponentId | null;
  const setSelected = useTwinStore((s) => s.setSelected);
  const inVR = useStore(xrStore, (s) => s.mode === "immersive-vr");
  const ready = useSimStore((s) => s.status?.ready ?? false);
  useMachineAudio(audio);

  useEffect(() => {
    void navigator.xr?.isSessionSupported("immersive-vr").then(setVrSupported).catch(() => setVrSupported(false));
  }, []);

  // deep link: /twin?focus=motor
  useEffect(() => {
    const f = new URLSearchParams(window.location.search).get("focus") as ComponentId | null;
    if (f && f in COMPONENTS) {
      setSelected(f);
      useTwinStore.getState().setCamera(COMPONENTS[f].camera);
    } else useTwinStore.getState().setCamera("line");
  }, [setSelected]);

  if (!ok) {
    return (
      <div className="relative h-full bg-bg">
        <div className="p-6 text-sm text-muted">WebGL is not available in this browser. Showing the 2D schematic.</div>
        <Schematic2D />
      </div>
    );
  }
  return (
    <div className="relative h-full overflow-hidden bg-bg" aria-label="Immersive digital twin">
      <Canvas
        events={safeEvents}
        shadows={!inVR}
        dpr={[1, 1.75]}
        camera={{ position: [3.4, 1.9, 4.2], fov: 45, near: 0.05, far: 80 }}
        gl={{ antialias: true, powerPreference: "high-performance", toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1 }}
        onPointerMissed={() => setSelected(null)}
      >
        <XR store={xrStore}>
          <Suspense fallback={null}>
            <World shadows={!inVR} machineRef={machine} />
          </Suspense>
          {!inVR && mode === "cinematic" && <CinematicRig />}
          {!inVR && mode === "walk" && <WalkRig machine={machine} onTarget={setTarget} />}
          <XROrigin ref={origin} position={[1.8, 0, 3.4]} />
          {inVR && <VRLayer origin={origin} smooth={smooth} />}
        </XR>
      </Canvas>
      {!inVR && <LineHud />}
      {!inVR && <Hud mode={mode} setMode={setMode} audio={audio} setAudio={setAudio} vrSupported={vrSupported} smooth={smooth} setSmooth={setSmooth} />}
      {!inVR && mode === "walk" && <WalkOverlay target={target} />}
      <AnimatePresence>
        {!inVR && selected && (
          <ComponentInspectionPanel id={selected} onClose={() => setSelected(null)} onWhatIf={() => navigate("/app/whatif")} onShowGraph={() => navigate("/app/graph")} />
        )}
      </AnimatePresence>
      {!ready && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-bg/80 text-sm text-muted">The backend is starting; the twin trains its model on first launch.</div>
      )}
    </div>
  );
}
