import { isRecorded, liveValues } from "../source";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import { VARIABLE_LABELS, VARIABLE_UNITS, fmtValue } from "../../lib/format";
import { useGraphStore, useSimStore, useTwinStore } from "../../state/stores";
import type { SensorDef } from "../componentMap";

type Status = "ok" | "warn" | "danger" | "stale";
const DOT: Record<Status, string> = { ok: "#22C55E", warn: "#F59E0B", danger: "#EF4444", stale: "#6B7280" };

function statusOf(variable: string, value: number | undefined, stale: boolean): Status {
  if (stale || value === undefined) return "stale";
  const node = useGraphStore.getState().graph?.nodes.find((n) => n.id === variable);
  const r = node?.safe_range;
  if (!r) return "ok";
  if (value < r[0] || value > r[1]) return "danger";
  const margin = 0.12 * (r[1] - r[0]);
  return value < r[0] + margin || value > r[1] - margin ? "warn" : "ok";
}

function Probe({ kind }: { kind: SensorDef["kind"] }) {
  switch (kind) {
    case "temperature":
      return (
        <group>
          <mesh position={[0, -0.09, 0]}>
            <cylinderGeometry args={[0.012, 0.012, 0.18, 8]} />
            <meshStandardMaterial color="#c0c7d0" metalness={0.9} roughness={0.3} />
          </mesh>
          <mesh>
            <sphereGeometry args={[0.035, 12, 12]} />
            <meshStandardMaterial color="#f59e0b" metalness={0.4} roughness={0.5} />
          </mesh>
        </group>
      );
    case "vibration":
      return (
        <mesh position={[0, -0.04, 0]}>
          <boxGeometry args={[0.07, 0.07, 0.07]} />
          <meshStandardMaterial color="#6d28d9" metalness={0.6} roughness={0.4} />
        </mesh>
      );
    case "pressure":
      return (
        <mesh position={[0, -0.02, 0]}>
          <cylinderGeometry args={[0.03, 0.03, 0.05, 12]} />
          <meshStandardMaterial color="#38bdf8" metalness={0.6} roughness={0.4} />
        </mesh>
      );
    default:
      return (
        <mesh>
          <boxGeometry args={[0.06, 0.04, 0.04]} />
          <meshStandardMaterial color="#22c55e" metalness={0.3} roughness={0.5} />
        </mesh>
      );
  }
}

/**
 * Physical probe with a floating label. The value text is written straight to the DOM in
 * `useFrame` (tweened) so live data never triggers React renders.
 */
export function SensorMarker({ sensor }: { sensor: SensorDef }) {
  const wrap = useRef<HTMLDivElement>(null);
  const valueEl = useRef<HTMLSpanElement>(null);
  const dotEl = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  const ring = useRef<THREE.MeshBasicMaterial>(null);
  const world = useRef(new THREE.Vector3(...sensor.position));
  const unit = VARIABLE_UNITS[sensor.variable] ?? "";

  useFrame(({ camera }, dt) => {
    const sim = useSimStore.getState();
    const raw = liveValues()?.[sensor.variable];
    const stale = !isRecorded() && (performance.now() - sim.lastFrameAt > 3000 || sim.connection !== "connected");
    const st = statusOf(sensor.variable, raw, stale);
    if (raw !== undefined) shown.current = shown.current === null ? raw : THREE.MathUtils.lerp(shown.current, raw, Math.min(1, dt * 6));
    if (valueEl.current) valueEl.current.textContent = st === "stale" ? "stale" : fmtValue(shown.current, unit);
    if (dotEl.current) dotEl.current.style.background = DOT[st];
    if (ring.current) ring.current.color.set(DOT[st]);
    if (wrap.current) {
      // declutter by zoom: far away only selected / faulted labels remain
      const far = camera.position.distanceTo(world.current) > 5.2;
      const sel = useTwinStore.getState().selectedSensor === sensor.variable || useTwinStore.getState().selectedComponent === sensor.component;
      wrap.current.style.opacity = !far || sel || st === "danger" || st === "warn" ? "1" : "0";
    }
  });

  return (
    <group position={sensor.position}>
      <Probe kind={sensor.kind} />
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.065, 0.006, 8, 24]} />
        <meshBasicMaterial ref={ring} color="#22C55E" />
      </mesh>
      <Html position={[0, 0.16, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
        <div
          ref={wrap}
          className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-surface/80 px-2 py-1 text-[11px] text-text shadow backdrop-blur-sm transition-opacity duration-300"
        >
          <span ref={dotEl} className="inline-block h-2 w-2 rounded-full" />
          <span className="text-muted">{VARIABLE_LABELS[sensor.variable] ?? sensor.label}</span>
          <span ref={valueEl} className="font-mono tabular-nums">
            —
          </span>
        </div>
      </Html>
    </group>
  );
}
