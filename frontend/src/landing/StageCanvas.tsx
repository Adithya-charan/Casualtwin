import { Grid, Html, Line, OrbitControls } from "@react-three/drei";
import { safeEvents } from "../lib/safeEvents";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { World } from "../immersive/World";
import { VARIABLE_UNITS, fmtValue, labelOf } from "../lib/format";
import type { CausalGraphData, GraphEdge, Scenario, ScenarioBranch } from "../lib/types";
import { useGraphStore, useSimStore, useTwinStore } from "../state/stores";
import { COMPONENTS, componentOfVariable } from "../twin/componentMap";
import { EXPLODE_OFFSETS, fx, setValueOverride } from "../twin/source";
import { KEYS, anchorOf, causalPath, smooth, stage, type LandingData } from "./stage";

const MS = 0.45;

/** Mount children only while ``cond`` holds (drei Html ignores parent visibility). */
function useGate(cond: () => boolean): boolean {
  const [on, setOn] = useState(false);
  const last = useRef(false);
  useFrame(() => {
    const v = cond();
    if (v !== last.current) {
      last.current = v;
      setOn(v);
    }
  });
  return on;
}
const PIPE_Y = 13.6;

/** Extra anchors for variables that have no physical component. */
const FREE_ANCHORS: Record<string, [number, number, number]> = {
  failure_prob: [1.15, 1.0, 0.45],
  ambient_temp: [-1.3, 1.45, -0.9],
  load: [-1.5, 0.85, 0.9],
  acoustic_noise: [0.55, 1.35, 0.9],
};

const ROLE = { cause: "#3CC4D6", symptom: "#9C8CE0", target: "#E5484D", plain: "#8A94A3" };

// ---------------------------------------------------------------------------------------------
// Camera rig: section keyframes + damping + cursor parallax; releases to orbit controls in explore mode
function CameraRig() {
  const { camera } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  const tgt = useRef(new THREE.Vector3(...KEYS[0]!.tgt));
  const want = useMemo(() => ({ p: new THREE.Vector3(), t: new THREE.Vector3() }), []);
  const was = useRef(false);
  useFrame((state, dt) => {
    const c = controls.current;
    if (stage.explore) {
      if (!was.current && c) c.target.copy(tgt.current);
      was.current = true;
      if (c) c.enabled = true;
      return;
    }
    was.current = false;
    if (c) c.enabled = false;
    const s = Math.min(stage.s, KEYS.length - 1.001);
    const a = Math.floor(s);
    const frac = s - a;
    // dwell on a section's own frame, then travel to the next one over the last 30% of the scroll
    const k = stage.reduced ? 0 : smooth((frac - 0.7) / 0.3);
    const A = KEYS[a] as (typeof KEYS)[number];
    const B = KEYS[Math.min(a + 1, KEYS.length - 1)] as (typeof KEYS)[number];
    want.p.set(...A.pos).lerp(new THREE.Vector3(...B.pos), k);
    want.t.set(...A.tgt).lerp(new THREE.Vector3(...B.tgt), k);
    const fov = THREE.MathUtils.lerp(A.fov, B.fov, k);
    const par = stage.reduced || stage.mobile ? 0 : 1;
    want.p.x += state.pointer.x * 0.22 * par;
    want.p.y += state.pointer.y * 0.1 * par;
    const f = stage.reduced ? 1 : 1 - Math.exp(-dt * 3.2);
    camera.position.lerp(want.p, f);
    tgt.current.lerp(want.t, f);
    camera.lookAt(tgt.current);
    const pc = camera as THREE.PerspectiveCamera;
    if (Math.abs(pc.fov - fov) > 0.01) {
      pc.fov = THREE.MathUtils.lerp(pc.fov, fov, f);
      pc.updateProjectionMatrix();
    }
    stage.cam = [camera.position.x, camera.position.y, camera.position.z];
  });
  return <OrbitControls ref={controls} enabled={false} enableDamping makeDefault={false} minDistance={0.6} maxDistance={30} />;
}

// ---------------------------------------------------------------------------------------------
const at = (b: ScenarioBranch, v: string, i: number): number => b.series[v]?.[Math.min(49, Math.max(0, i))] ?? 0;

function recordedValues(sc: Scenario, branch: "pre" | "no_action" | "baseline" | "causaltwin", i: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of sc.variables) {
    out[v] = branch === "pre" ? (sc.pre[v]?.[sc.pre[v].length - 1] ?? 0) : at(sc.branches[branch], v, i);
  }
  return out;
}

/** Plays the recorded scenario against the scroll position and drives the scene weights. */
function Driver({ data }: { data: LandingData }) {
  const sc = data.scenario;
  const lastOverlay = useRef("");
  const lastRoot = useRef("");
  useEffect(() => () => {
    setValueOverride(null);
    fx.explode = 0;
    fx.xray = 0;
    useTwinStore.getState().setOverlay(null);
    useGraphStore.getState().setRootCause([], null);
  }, []);

  // learned graph into the store so roles/outlines come from discovery, not from constants
  useEffect(() => {
    if (data.graph) useGraphStore.getState().setGraph(data.graph);
  }, [data.graph]);

  useFrame((_, dt) => {
    const s = stage.s;
    const sec = Math.floor(s);
    const p = Math.min(1, Math.max(0, s - sec));
    let vals: Record<string, number> | null = null;
    let xray = 0;
    let explode = 0;
    if (sc) {
      const i = Math.round(p * 49);
      if (sec === 1) {
        if (p < 0.3) vals = recordedValues(sc, "pre", 0);
        else vals = recordedValues(sc, "baseline", Math.round(((p - 0.3) / 0.35) * 49));
        xray = smooth((p - 0.65) / 0.15);
      } else if (sec === 2) {
        vals = recordedValues(sc, "baseline", 49);
      } else if (sec === 3) {
        vals = recordedValues(sc, "pre", 0);
        explode = smooth((p - 0.08) / 0.3) * (1 - smooth((p - 0.9) / 0.1));
      } else if (sec === 4) {
        vals = recordedValues(sc, "causaltwin", i);
      } else if (sec === 5) {
        vals = recordedValues(sc, "causaltwin", 49);
      } else if (sec === 6) {
        vals = recordedValues(sc, "causaltwin", 49);
      }
    }
    const k = stage.reduced ? 1 : 1 - Math.exp(-dt * 4);
    fx.xray += (xray - fx.xray) * k;
    fx.explode += (explode - fx.explode) * k;
    setValueOverride(vals ? { ...(useSimStore.getState().latest?.values ?? {}), ...vals } : null);

    // verification outline: predicted (dashed blue) becomes verified (solid green)
    const comp = sc ? componentOfVariable(sc.predicted.variable)?.id : undefined;
    const ov = sec === 5 && comp ? (p > 0.35 ? "verified" : "predicted") : "";
    if (ov !== lastOverlay.current) {
      lastOverlay.current = ov;
      useTwinStore.getState().setOverlay(ov && comp ? { mode: ov as "predicted" | "verified", components: [comp], at: Date.now() } : null);
    }
    // root-cause roles are shown from the trap onwards, never in the healthy hero
    const showRoot = !!sc && data.graph && sec >= 1 && sec <= 6;
    const key = showRoot ? "on" : "off";
    if (key !== lastRoot.current && sc && data.graph) {
      lastRoot.current = key;
      const path = causalPath(data.graph, sc.predicted.variable, "failure_prob");
      const edges = path.slice(1).map((v, j) => data.graph?.edges.find((e) => e.source === path[j] && e.target === v)).filter((e): e is GraphEdge => !!e);
      useGraphStore.getState().setRootCause(showRoot ? edges : [], showRoot ? sc.predicted.variable : null);
    }
  });
  return null;
}

// ---------------------------------------------------------------------------------------------
/** The trap's x-ray moment: a pulse travels the discovered path from the cause to the failure. */
function PulsePath({ data }: { data: LandingData }) {
  const sphere = useRef<THREE.Mesh>(null);
  const group = useRef<THREE.Group>(null);
  const pts = useMemo(() => {
    if (!data.scenario) return [];
    const path = causalPath(data.graph, data.scenario.predicted.variable, "failure_prob");
    return path.map((v) => anchorOf(v)).filter((p): p is [number, number, number] => !!p).map((p) => new THREE.Vector3(p[0], p[1] + 0.25, p[2] + 0.12));
  }, [data]);
  const curve = useMemo(() => (pts.length > 1 ? new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.3) : null), [pts]);
  useFrame(({ clock }) => {
    if (!group.current || !curve) return;
    const on = fx.xray > 0.25 || (stage.s >= 3 && stage.s < 4 && fx.explode < 0.05 && false);
    group.current.visible = on;
    if (on && sphere.current) sphere.current.position.copy(curve.getPoint((clock.elapsedTime * 0.35) % 1));
  });
  if (!curve) return null;
  return (
    <group ref={group} visible={false}>
      <Line points={curve.getPoints(48)} color={ROLE.cause} lineWidth={2} transparent opacity={0.8} />
      <mesh ref={sphere}>
        <sphereGeometry args={[0.035, 16, 16]} />
        <meshBasicMaterial color={ROLE.cause} toneMapped={false} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------------------------
/** The discovered graph, floating where each component sits in the exploded view. */
function ExplodedGraph({ data }: { data: LandingData }) {
  const g: CausalGraphData | null = data.graph;
  const edges = useMemo(
    () =>
      (g?.edges ?? [])
        .filter((e) => !e.autocorrelation && e.confidence >= 0.6 && Math.abs(e.strength) >= 0.08)
        .sort((a, b) => Math.abs(b.strength) - Math.abs(a.strength))
        .slice(0, 16),
    [g],
  );
  const vars = useMemo(() => [...new Set(edges.flatMap((e) => [e.source, e.target]))], [edges]);
  const cause = data.scenario?.predicted.variable;
  const path = useMemo(() => new Set(cause ? causalPath(g, cause, "failure_prob") : []), [g, cause]);
  const pos = useRef<Record<string, THREE.Vector3>>({});
  const group = useRef<THREE.Group>(null);
  const lines = useRef<Record<string, { geometry: { setPositions: (a: number[]) => void } } | null>>({});
  const nodes = useRef<Record<string, THREE.Group | null>>({});
  const gate = useGate(() => fx.explode > 0.04);

  const place = (v: string): THREE.Vector3 => {
    const comp = componentOfVariable(v);
    let base = anchorOf(v);
    let off: [number, number, number] = [0, 0, 0];
    if (comp) {
      const list = COMPONENTS[comp.id].variables;
      const idx = Math.max(0, list.indexOf(v));
      off = [...(EXPLODE_OFFSETS[comp.id] ?? [0, 0, 0])] as [number, number, number];
      base = base ?? [0, 0.8, 0];
      base = [base[0], base[1] + idx * 0.16, base[2] + idx * 0.12];
    } else base = FREE_ANCHORS[v] ?? [0, 1, 0];
    const k = fx.explode;
    const u = comp ? MS : 1;
    return new THREE.Vector3(base[0] + off[0] * u * k, base[1] + off[1] * u * k + 0.15 * k, base[2] + off[2] * u * k);
  };

  useFrame(() => {
    const grp = group.current;
    if (!grp) return;
    if (fx.explode <= 0.04) return;
    for (const v of vars) {
      const p = pos.current[v] ?? (pos.current[v] = new THREE.Vector3());
      p.copy(place(v));
      nodes.current[v]?.position.copy(p);
    }
    const reveal = smooth((fx.explode - 0.35) / 0.6) * edges.length;
    edges.forEach((e, i) => {
      const a = pos.current[e.source];
      const b = pos.current[e.target];
      const l = lines.current[`${e.source}>${e.target}@${e.lag}`];
      if (!a || !b || !l) return;
      const mid = a.clone().lerp(b, 0.5);
      mid.y += 0.12 + a.distanceTo(b) * 0.1;
      const c = new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(16);
      const grow = THREE.MathUtils.clamp(reveal - i, 0, 1);
      const n = Math.max(2, Math.round(c.length * grow));
      l.geometry.setPositions(c.slice(0, n).flatMap((q) => [q.x, q.y, q.z]));
    });
  });

  if (!g || !data.scenario || !gate) return null;
  const roleOf = (v: string): keyof typeof ROLE => (v === "failure_prob" ? "target" : v === cause ? "cause" : v === "temperature" ? "symptom" : path.has(v) ? "cause" : "plain");
  return (
    <group ref={group}>
      {vars.map((v) => (
        <group key={v} ref={(r) => void (nodes.current[v] = r)}>
          <mesh>
            <sphereGeometry args={[v === cause ? 0.05 : 0.035, 16, 16]} />
            <meshBasicMaterial color={ROLE[roleOf(v)]} toneMapped={false} />
          </mesh>
          {v === "temperature" && (
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.07, 0.004, 8, 40]} />
              <meshBasicMaterial color={ROLE.symptom} toneMapped={false} />
            </mesh>
          )}
          <Html center distanceFactor={3.2} position={[0, 0.1, 0]} style={{ pointerEvents: "none" }}>
            <span className="whitespace-nowrap rounded bg-bg/80 px-1.5 py-0.5 font-mono text-[10px] text-text">
              {labelOf(v)}
              {v === "temperature" ? " · symptom" : ""}
            </span>
          </Html>
        </group>
      ))}
      {edges.map((e) => {
        const key = `${e.source}>${e.target}@${e.lag}`;
        const onPath = path.has(e.source) && path.has(e.target);
        return (
          <Line
            key={key}
            ref={(r) => void (lines.current[key] = r as never)}
            points={[[0, 0, 0], [0, 0.01, 0]]}
            color={onPath ? ROLE.cause : e.source === "temperature" ? ROLE.symptom : ROLE.plain}
            lineWidth={1 + Math.min(4, Math.abs(e.strength) * 12)}
            transparent
            opacity={0.35 + 0.6 * e.confidence}
          />
        );
      })}
    </group>
  );
}

// ---------------------------------------------------------------------------------------------
/** Four recorded sensor series as thin line charts on glass planes beside the machine. */
function ChartWall({ data }: { data: LandingData }) {
  const sc = data.scenario;
  const group = useRef<THREE.Group>(null);
  const on = useGate(() => !stage.mobile && stage.s > 1.75 && stage.s < 3.35);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const t = THREE.MathUtils.lerp(g.scale.x, on ? 1 : 0.001, 1 - Math.exp(-dt * 5));
    g.scale.setScalar(t);
  });
  if (!sc || !on) return null;
  const vars = ["coolant_pressure", "motor_current", "temperature", "failure_prob"];
  return (
    <group ref={group} position={[2.2, 0.45, -1.0]} rotation={[0, -0.55, 0]} scale={0.001}>
      {vars.map((v, i) => {
        const ser = sc.pre[v] ?? [];
        const lo = Math.min(...ser);
        const hi = Math.max(...ser);
        const span = hi - lo || 1;
        const pts = ser.map((y, j) => new THREE.Vector3((j / Math.max(1, ser.length - 1)) * 0.95 - 0.475, ((y - lo) / span) * 0.3 - 0.15, 0.004));
        const y = 1.05 - i * 0.48;
        const last = ser[ser.length - 1] ?? 0;
        return (
          <group key={v} position={[0, y, 0]}>
            <mesh>
              <planeGeometry args={[1.0, 0.42]} />
              <meshStandardMaterial color="#0b0e12" transparent opacity={0.55} roughness={0.3} metalness={0.2} />
            </mesh>
            {pts.length > 1 && <Line points={pts} color={v === "temperature" ? ROLE.symptom : v === "failure_prob" ? ROLE.target : "#E8ECF1"} lineWidth={1.2} />}
            <Html position={[-0.48, 0.2, 0.01]} distanceFactor={3.4} style={{ pointerEvents: "none" }}>
              <div className="whitespace-nowrap font-mono text-[9px] uppercase text-muted">
                {labelOf(v)} <span className="text-text">{fmtValue(last, VARIABLE_UNITS[v] ?? "")}</span>
              </div>
            </Html>
          </group>
        );
      })}
    </group>
  );
}

// ---------------------------------------------------------------------------------------------
/** Two simplified machines for the side-by-side proof, each replaying its own recorded branch. */
function Proxy({ x, title, branch, color }: { x: number; title: string; branch: ScenarioBranch; color: string }) {
  const housing = useRef<THREE.MeshStandardMaterial>(null);
  const beacon = useRef<THREE.MeshStandardMaterial>(null);
  const label = useRef<HTMLDivElement>(null);
  useFrame(() => {
    const p = Math.min(1, Math.max(0, stage.s - 6));
    const i = Math.round(p * 49);
    const temp = at(branch, "temperature", i);
    const risk = at(branch, "failure_prob", i);
    if (housing.current) housing.current.color.set("#4a5058").lerp(new THREE.Color("#D99A2B"), THREE.MathUtils.clamp((temp - 62) / 25, 0, 0.7));
    if (beacon.current) {
      beacon.current.color.set(risk < 0.3 ? "#3DB36B" : risk < 0.6 ? "#D99A2B" : "#E5484D");
      beacon.current.emissive.copy(beacon.current.color);
    }
    if (label.current) label.current.textContent = `risk ${Math.round(risk * 100)}% · temp ${temp.toFixed(1)} °C`;
  });
  return (
    <group position={[x, 0.08, 1.7]}>
      <mesh position={[0, 0.05, 0]}>
        <boxGeometry args={[1.5, 0.1, 0.62]} />
        <meshStandardMaterial color="#383c42" roughness={0.8} />
      </mesh>
      <mesh position={[-0.35, 0.36, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.2, 0.2, 0.55, 28]} />
        <meshStandardMaterial color="#2a2d33" metalness={0.5} roughness={0.5} />
      </mesh>
      <mesh position={[0.4, 0.36, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.24, 0.24, 0.4, 28]} />
        <meshStandardMaterial ref={housing} color="#4a5058" metalness={0.35} roughness={0.55} />
      </mesh>
      <mesh position={[0.4, 0.72, 0]}>
        <sphereGeometry args={[0.05, 16, 16]} />
        <meshStandardMaterial ref={beacon} color="#3DB36B" emissiveIntensity={1.4} />
      </mesh>
      <Html center distanceFactor={3.6} position={[0, 1.05, 0]} style={{ pointerEvents: "none" }}>
        <div className="w-44 border-l-2 bg-bg/80 px-2 py-1" style={{ borderColor: color }}>
          <p className="font-mono text-[9px] uppercase text-muted">{title}</p>
          <div ref={label} className="font-mono text-[11px] text-text" />
        </div>
      </Html>
    </group>
  );
}

function Proof({ data }: { data: LandingData }) {
  const sc = data.scenario;
  const on = useGate(() => stage.s > 5.7 && stage.s < 7.3);
  if (!sc || !on) return null;
  const b = sc.baseline;
  const c = sc.branches.causaltwin.actions[0];
  return (
    <group>
      <Proxy x={-2.2} title={`Conventional ML + SHAP · ${labelOf(b.variable)} ${b.delta_pct > 0 ? "+" : ""}${Math.round(b.delta_pct)}%`} branch={sc.branches.baseline} color="#E5484D" />
      <Proxy x={2.2} title={`CausalTwin · ${c ? labelOf(c.var) : ""} ${c ? `+${Math.round(c.delta_pct)}%` : ""}`} branch={sc.branches.causaltwin} color="#3DB36B" />
    </group>
  );
}

// ---------------------------------------------------------------------------------------------
const MODULES: { name: string; tech: string }[] = [
  { name: "Simulator", tech: "14-variable factory line with a known ground-truth causal graph" },
  { name: "Discovery", tech: "own PC1 + MCI with bootstrap stability; PCMCI+ (tigramite) as optional reference" },
  { name: "SCM", tech: "ridge-quadratic mechanism per node, bootstrap intervals, placebo / random-cause / subset refutations" },
  { name: "What-if", tech: "do(X = x) propagated through the graph in topological order, 50-step horizon" },
  { name: "Recommender", tech: "smallest intervention under the risk target, pairs, ineffective-change list" },
  { name: "Explain", tech: "facts JSON, template writer, number validator; Qwen3-0.6B QLoRA pipeline prepared, not yet trained" },
  { name: "Dashboard", tech: "FastAPI + WebSocket, React, Three.js (React Three Fiber)" },
];

function Pipeline() {
  const [hover, setHover] = useState<number | null>(null);
  const packets = useRef<THREE.Mesh[]>([]);
  const xs = MODULES.map((_, i) => -6.6 + i * 2.2);
  useFrame(({ clock }) => {
    packets.current.forEach((m, i) => {
      if (!m) return;
      const seg = i % (MODULES.length - 1);
      const t = (clock.elapsedTime * 0.45 + i * 0.37) % 1;
      m.position.set(xs[seg]! + 0.75 + t * (xs[seg + 1]! - xs[seg]! - 1.5), PIPE_Y + 0.15, 0);
    });
  });
  return (
    <group>
      <pointLight position={[0, PIPE_Y + 3, 3]} intensity={26} distance={16} color="#dfe8ff" />
      <mesh position={[0, PIPE_Y - 0.26, 0]} receiveShadow>
        <boxGeometry args={[17, 0.12, 6]} />
        <meshStandardMaterial color="#14171c" roughness={0.9} />
      </mesh>
      <Grid position={[0, PIPE_Y - 0.19, 0]} args={[17, 6]} cellSize={0.5} cellThickness={0.4} cellColor="#1E242C" sectionSize={2} sectionColor="#2a323c" fadeDistance={20} />
      {MODULES.map((m, i) => (
        <group key={m.name} position={[xs[i]!, PIPE_Y + (hover === i ? 0.18 : 0), 0]}>
          <mesh onPointerOver={() => setHover(i)} onPointerOut={() => setHover(null)} castShadow>
            <boxGeometry args={[1.5, 0.5, 1.0]} />
            <meshStandardMaterial color={hover === i ? "#59606a" : "#3b4047"} metalness={0.5} roughness={0.5} />
          </mesh>
          <Html center position={[0, 0.5, 0]} distanceFactor={9} style={{ pointerEvents: "none" }}>
            <div className="whitespace-nowrap font-mono text-[11px] uppercase text-text">{`0${i + 1} ${m.name}`}</div>
          </Html>
          {hover === i && (
            <Html center position={[0, -0.7, 0.8]} distanceFactor={9} style={{ pointerEvents: "none" }}>
              <div className="w-56 border-l border-accent bg-bg/90 px-2 py-1 text-[11px] leading-4 text-muted">{m.tech}</div>
            </Html>
          )}
          {i < MODULES.length - 1 && (
            <mesh position={[1.1, 0.0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.03, 0.03, 0.7, 8]} />
              <meshStandardMaterial color="#6b7078" metalness={0.7} roughness={0.4} />
            </mesh>
          )}
        </group>
      ))}
      {Array.from({ length: 12 }, (_, i) => (
        <mesh key={i} ref={(r) => void (r && (packets.current[i] = r))}>
          <sphereGeometry args={[0.05, 12, 12]} />
          <meshBasicMaterial color="#4C8DFF" toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

// ---------------------------------------------------------------------------------------------
export default function StageCanvas({ data, onReady }: { data: LandingData; onReady: () => void }) {
  return (
    <Canvas
      events={safeEvents}
      shadows={!stage.mobile}
      dpr={stage.mobile ? 1 : [1, 1.75]}
      camera={{ position: KEYS[0]!.pos, fov: KEYS[0]!.fov, near: 0.05, far: 90 }}
      gl={{ antialias: true, powerPreference: "high-performance", toneMapping: THREE.ACESFilmicToneMapping }}
      onCreated={onReady}
      aria-label="3D CausalTwin stage"
    >
      <World shadows={!stage.mobile} labelScale={0.2} />
      <CameraRig />
      <Driver data={data} />
      <PulsePath data={data} />
      <ExplodedGraph data={data} />
      <ChartWall data={data} />
      <Proof data={data} />
      <Pipeline />
    </Canvas>
  );
}
