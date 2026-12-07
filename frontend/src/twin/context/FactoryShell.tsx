import { Html, Instance, Instances } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useTwinStore } from "../../state/stores";
import { reducedMotion } from "../parts";
import { BLUE, Box, useBatch, useProgressive, CONCRETE, CRATE, Cyl, DARK, GOLD, GREEN, GREY, PAINT, PAINT_LIGHT, Pipe, RED, STEEL, boxGeo, getMat } from "./kit";

// Building shell and infrastructure of the plant. Purely visual: nothing here is telemetry.

type V3 = [number, number, number];
const X0 = -13.6, X1 = 13.6, Z0 = -9.6, Z1 = 9.8, H = 8;
const CX = (X0 + X1) / 2, CZ = (Z0 + Z1) / 2, W = X1 - X0, D = Z1 - Z0;

/** Rectangle outline of yellow floor paint. */
const rect = (x0: number, z0: number, x1: number, z1: number): [number, number, number, number][] => [
  [(x0 + x1) / 2, z0, x1 - x0, 0.12],
  [(x0 + x1) / 2, z1, x1 - x0, 0.12],
  [x0, (z0 + z1) / 2, 0.12, z1 - z0],
  [x1, (z0 + z1) / 2, 0.12, z1 - z0],
];

const ZONES: { name: string; box: [number, number, number, number]; label: V3 }[] = [
  { name: "A · CNC", box: [3.4, -3.7, 6.3, 0.9], label: [4.9, 4.4, -1.4] },
  { name: "M-01 · SIMULATOR", box: [-3.6, -3.3, 3.6, 3.1], label: [0, 3.4, 0] },
  { name: "B · ROBOTIC CELL", box: [6.4, -6.2, 11.6, -0.4], label: [9.0, 4.6, -3.4] },
  { name: "C · CONVEYOR", box: [-11.0, -6.5, 3.6, -3.8], label: [-7.5, 3.0, -5.2] },
  { name: "D · PRESS", box: [-11.0, 3.5, -5.8, 8.3], label: [-8.2, 6.2, 5.2] },
  { name: "F · HYDRAULICS / AIR", box: [-6.0, 4.4, 5.4, 8.0], label: [-0.8, 3.2, 6.6] },
  { name: "H · ELECTRICAL", box: [4.9, 4.4, 13.2, 7.1], label: [9.0, 5.4, 5.6] },
  { name: "G · COOLING", box: [-9.0, -9.2, -2.0, -6.6], label: [-5.5, 5.3, -7.8] },
];

const PADS: [number, number, number, number][] = [
  [4.8, -1.4, 3.0, 4.4], [-8.2, 5.2, 4.7, 3.5], [-4.2, 6.0, 3.3, 2.0], [2.8, 6.2, 4.4, 1.9], [9.0, 5.6, 7.3, 1.4], [-5.5, -7.8, 5.5, 2.2], [7.6, -2.8, 3.1, 3.1],
];

function Floor() {
  const stripes = useMemo(() => ZONES.flatMap((z) => rect(...z.box)), []);
  const joints = useMemo(() => {
    const out: [number, number, number, number][] = [];
    for (let x = -13.5; x <= 13.6; x += 4.5) out.push([x, CZ, 0.04, D]);
    for (let z = -9.5; z <= 9.8; z += 4.75) out.push([CX, z, W, 0.04]);
    return out;
  }, []);
  const root = useRef<THREE.Group>(null);
  useBatch(root);
  return (
    <group ref={root}>
      <mesh position={[CX, -0.01, CZ]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color={CONCRETE.color} roughness={0.78} metalness={0.15} envMapIntensity={0.5} />
      </mesh>
      <Instances limit={joints.length}>
        <boxGeometry args={[1, 0.004, 1]} />
        <meshBasicMaterial color="#171c22" />
        {joints.map((j, i) => <Instance key={i} position={[j[0], 0.003, j[1]]} scale={[j[2], 1, j[3]]} />)}
      </Instances>
      <Instances limit={stripes.length}>
        <boxGeometry args={[1, 0.006, 1]} />
        <meshBasicMaterial color="#c9a227" />
        {stripes.map((s, i) => <Instance key={i} position={[s[0], 0.006, s[1]]} scale={[s[2], 1, s[3]]} />)}
      </Instances>
      {PADS.map(([x, z, w, d], i) => <Box key={i} p={[x, 0.03, z]} s={[w, 0.06, d]} m={{ color: "#3a424c", metalness: 0.05, roughness: 0.85 }} shadow={false} />)}
      {/* pedestrian walkway centre dashes in green */}
      {Array.from({ length: 22 }, (_, i) => <Box key={i} p={[-11.4 + i * 1.05, 0.005, 3.4]} s={[0.5, 0.004, 0.1]} m={GREEN} shadow={false} />)}
    </group>
  );
}

function Structure() {
  const cols = useMemo(() => {
    const out: V3[] = [];
    for (const x of [-13.4, -4.5, 4.5, 13.4]) for (const z of [-9.4, 9.6]) out.push([x, H / 2, z]);
    return out;
  }, []);
  const lamps = useMemo(() => {
    const out: V3[] = [];
    for (const x of [-9, -3, 3, 9]) for (const z of [-6, 0, 6]) out.push([x, H - 1.0, z]);
    return out;
  }, []);
  const ribsBack = useMemo(() => Array.from({ length: 45 }, (_, i) => X0 + 0.3 + i * 0.6), []);
  const ribsLeft = useMemo(() => Array.from({ length: 32 }, (_, i) => Z0 + 0.3 + i * 0.6), []);
  const root = useRef<THREE.Group>(null);
  useBatch(root);
  return (
    <group ref={root}>
      {/* columns with base plates and haunch brackets */}
      <Instances limit={cols.length}>
        <boxGeometry args={[0.4, H, 0.4]} />
        <meshStandardMaterial {...PAINT_LIGHT} />
        {cols.map((p, i) => <Instance key={i} position={p} />)}
      </Instances>
      {cols.map((p, i) => (
        <group key={i}>
          <Box p={[p[0], 0.05, p[2]]} s={[0.8, 0.1, 0.8]} m={STEEL} shadow={false} />
          <Box p={[p[0], 2.0, p[2] + (p[2] > 0 ? -0.22 : 0.22)]} s={[0.5, 0.6, 0.04]} m={GOLD} shadow={false} />
          <Box p={[p[0], 0.9, p[2]]} s={[0.46, 1.8, 0.46]} m={{ color: "#a58a1f", metalness: 0.2, roughness: 0.7 }} shadow={false} />
        </group>
      ))}
      {/* roof rafters (along z), purlins (along x), bracing */}
      {[-13.4, -4.5, 4.5, 13.4].map((x) => <Box key={x} p={[x, H - 0.2, CZ]} s={[0.25, 0.5, D]} m={PAINT} shadow={false} />)}
      {[-9.4, -4.8, 0, 4.8, 9.6].map((z) => <Box key={z} p={[CX, H, z]} s={[W, 0.18, 0.18]} m={PAINT} shadow={false} />)}
      {[-13.4, -4.5, 4.5, 13.4].flatMap((x) => [-9.4, 9.6].map((z) => <Pipe key={`${x}${z}`} a={[x, H - 2.2, z]} b={[x + (x < 0 ? 1.6 : -1.6), H - 0.4, z]} r={0.05} m={PAINT} />))}
      {/* ceiling seen only from below */}
      <mesh position={[CX, H + 0.1, CZ]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color="#141920" roughness={0.9} side={THREE.FrontSide} />
      </mesh>
      {/* hanging luminaires */}
      <Instances limit={lamps.length}>
        <boxGeometry args={[1.6, 0.12, 0.45]} />
        <meshStandardMaterial color="#dfe8f3" emissive="#dfe8f3" emissiveIntensity={1.1} />
        {lamps.map((p, i) => <Instance key={i} position={p} />)}
      </Instances>
      {lamps.map((p, i) => <Pipe key={i} a={[p[0] - 0.6, p[1] + 0.06, p[2]]} b={[p[0] - 0.6, H - 0.1, p[2]]} r={0.012} m={DARK} seg={4} />)}
      {/* walls: back and left, with ribs, window band and dado */}
      <Box p={[CX, H / 2, Z0 - 0.1]} s={[W, H, 0.2]} m={{ color: "#222931", metalness: 0.3, roughness: 0.75 }} shadow={false} />
      <Box p={[X0 - 0.1, H / 2, CZ]} s={[0.2, H, D]} m={{ color: "#222931", metalness: 0.3, roughness: 0.75 }} shadow={false} />
      <Instances limit={ribsBack.length + ribsLeft.length}>
        <boxGeometry args={[0.1, H - 0.6, 0.1]} />
        <meshStandardMaterial color="#2c343e" metalness={0.4} roughness={0.7} />
        {ribsBack.map((x) => <Instance key={`b${x}`} position={[x, H / 2, Z0 + 0.04]} />)}
        {ribsLeft.map((z) => <Instance key={`l${z}`} position={[X0 + 0.04, H / 2, z]} scale={1} rotation={[0, Math.PI / 2, 0]} />)}
      </Instances>
      <Box p={[CX, 6.2, Z0 + 0.06]} s={[W - 0.6, 0.9, 0.03]} m={{ color: "#27384a", metalness: 0.2, roughness: 0.3 }} extra={{ emissive: "#2a4d73", emissiveIntensity: 0.35 }} shadow={false} />
      <Box p={[X0 + 0.06, 6.2, CZ]} s={[0.03, 0.9, D - 0.6]} m={{ color: "#27384a", metalness: 0.2, roughness: 0.3 }} extra={{ emissive: "#2a4d73", emissiveIntensity: 0.35 }} shadow={false} />
      <Box p={[CX, 0.6, Z0 + 0.06]} s={[W, 1.2, 0.06]} m={{ color: "#394149", metalness: 0.3, roughness: 0.8 }} shadow={false} />
      <Box p={[X0 + 0.06, 0.6, CZ]} s={[0.06, 1.2, D]} m={{ color: "#394149", metalness: 0.3, roughness: 0.8 }} shadow={false} />
    </group>
  );
}

function Overhead() {
  const rungs = useMemo(() => Array.from({ length: 41 }, (_, i) => -12 + i * 0.6), []);
  const fan = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (fan.current && !reducedMotion()) fan.current.children.forEach((c) => void (c.rotation.y += dt * 4)); // illustrative
  });
  const root = useRef<THREE.Group>(null);
  useBatch(root);
  return (
    <group ref={root}>
      {/* process pipes along the back */}
      <Pipe a={[-12.6, 6.2, -8.4]} b={[12.6, 6.2, -8.4]} r={0.16} m={BLUE} />
      <Pipe a={[-12.6, 6.2, -7.9]} b={[12.6, 6.2, -7.9]} r={0.1} m={STEEL} />
      <Pipe a={[-12.6, 5.9, -8.1]} b={[12.6, 5.9, -8.1]} r={0.08} m={RED} />
      {[-9, -3, 3, 9].map((x) => <Box key={x} p={[x, 6.05, -8.15]} s={[0.1, 0.3, 0.7]} m={PAINT} shadow={false} />)}
      <Pipe a={[-4.4, 6.2, -8.4]} b={[-4.4, 2.4, -8.4]} r={0.1} m={BLUE} />
      <Pipe a={[-4.4, 2.4, -8.4]} b={[-4.4, 2.4, -7.6]} r={0.1} m={BLUE} />
      {/* compressed-air line along the front with a drop to the compressor */}
      <Pipe a={[-11, 6.0, 8.8]} b={[11, 6.0, 8.8]} r={0.09} m={GREEN} />
      <Pipe a={[2.8, 6.0, 8.8]} b={[2.8, 6.0, 6.2]} r={0.08} m={GREEN} />
      <Pipe a={[2.8, 6.0, 6.2]} b={[2.8, 4.1, 6.2]} r={0.08} m={GREEN} />
      {/* main cable tray with rungs, plus a riser tray down to the electrical bay */}
      <Box p={[0, 5.6, -6.9]} s={[24, 0.06, 0.04]} m={STEEL} shadow={false} />
      <Box p={[0, 5.6, -6.4]} s={[24, 0.06, 0.04]} m={STEEL} shadow={false} />
      <Instances limit={rungs.length}>
        <boxGeometry args={[0.04, 0.04, 0.5]} />
        <meshStandardMaterial {...STEEL} />
        {rungs.map((x) => <Instance key={x} position={[x, 5.6, -6.65]} />)}
      </Instances>
      <Box p={[12, 5.6, -0.5]} s={[0.5, 0.06, 12.8]} m={STEEL} shadow={false} />
      <Box p={[12, 3.5, 5.6]} s={[0.5, 4.2, 0.06]} m={STEEL} shadow={false} />
      {/* ventilation duct and roof exhaust fans */}
      <Pipe a={[-11, 6.9, 2.8]} b={[11, 6.9, 2.8]} r={0.42} m={{ color: "#6b7480", metalness: 0.7, roughness: 0.45 }} seg={16} />
      {[-9, -3, 3, 9].map((x) => <Pipe key={x} a={[x, 6.9, 2.8]} b={[x, 7.9, 2.8]} r={0.25} m={{ color: "#6b7480", metalness: 0.7, roughness: 0.45 }} seg={12} />)}
      <group ref={fan} position={[0, 0, 0]} userData={{ noBatch: true }}>
        {[-7, 7].map((x) => (
          <group key={x} position={[x, 7.55, -1.5]}>
            <Cyl p={[0, 0, 0]} r={0.75} h={0.35} m={GREY} seg={20} />
            <Box p={[0, 0.1, 0]} s={[1.3, 0.04, 0.12]} m={DARK} shadow={false} />
          </group>
        ))}
      </group>
    </group>
  );
}

function Walkway() {
  const steps = useMemo(() => Array.from({ length: 9 }, (_, i) => [3.1 - i * 0.3, 2.55 - i * 0.3 - 0.03] as [number, number]), []);
  const rails = useMemo(() => Array.from({ length: 14 }, (_, i) => 3.4 + i * 0.6), []);
  const root = useRef<THREE.Group>(null);
  useBatch(root);
  return (
    <group ref={root}>
      <Box p={[7.4, 2.7, -8.65]} s={[8.4, 0.1, 1.4]} m={{ color: "#4a525c", metalness: 0.6, roughness: 0.5 }} />
      {Array.from({ length: 16 }, (_, i) => <Box key={i} p={[3.4 + i * 0.52, 2.76, -8.65]} s={[0.04, 0.02, 1.36]} m={DARK} shadow={false} />)}
      {[3.4, 7.4, 11.4].map((x) => <Box key={x} p={[x, 1.35, -7.98]} s={[0.12, 2.7, 0.12]} m={PAINT} />)}
      {[3.4, 7.4, 11.4].map((x) => <Box key={x} p={[x, 1.35, -9.3]} s={[0.12, 2.7, 0.12]} m={PAINT} />)}
      <Instances limit={rails.length}>
        <boxGeometry args={[0.04, 1.0, 0.04]} />
        <meshStandardMaterial {...GOLD} />
        {rails.map((x) => <Instance key={x} position={[x, 3.25, -7.97]} />)}
      </Instances>
      <Box p={[7.4, 3.7, -7.97]} s={[8.4, 0.05, 0.05]} m={GOLD} shadow={false} />
      <Box p={[7.4, 3.45, -7.97]} s={[8.4, 0.04, 0.04]} m={GOLD} shadow={false} />
      {/* stairs */}
      {steps.map(([x, y], i) => <Box key={i} p={[x, y, -8.5]} s={[0.3, 0.05, 1.0]} m={STEEL} shadow={false} />)}
      <Box p={[2.4, 1.3, -8.0]} s={[1.7, 0.05, 0.04]} m={GOLD} rot={[0, 0, 0.8]} shadow={false} />
      {/* maintenance platform / access ladder at the cooling skid */}
      <Box p={[-1.2, 1.2, -8.8]} s={[1.2, 0.08, 0.9]} m={{ color: "#4a525c", metalness: 0.6, roughness: 0.5 }} />
      {[-1.7, -0.7].map((x) => <Box key={x} p={[x, 0.6, -8.8]} s={[0.08, 1.2, 0.08]} m={PAINT} />)}
    </group>
  );
}

function Storage() {
  const crates = useMemo(() => {
    const out: { p: V3; s: V3 }[] = [];
    for (let lvl = 0; lvl < 3; lvl++) for (let k = 0; k < 4; k++) out.push({ p: [-12.9, 0.35 + lvl * 1.15 + 0.35, -8.5 + k * 1.0], s: [0.8, 0.5, 0.7] });
    return out;
  }, []);
  const root = useRef<THREE.Group>(null);
  useBatch(root);
  return (
    <group ref={root}>
      {/* pallet rack along the left wall */}
      {Array.from({ length: 5 }, (_, i) => <Box key={i} p={[-12.5, 1.7, -9.0 + i * 1.0]} s={[0.1, 3.4, 0.1]} m={{ color: "#2c5b8a", metalness: 0.4, roughness: 0.6 }} />)}
      {[0.35, 1.5, 2.65].map((y) => (
        <group key={y}>
          <Box p={[-12.5, y, -7.0]} s={[0.08, 0.1, 4.1]} m={{ color: "#d9772b", metalness: 0.4, roughness: 0.6 }} shadow={false} />
          <Box p={[-13.3, y, -7.0]} s={[0.08, 0.1, 4.1]} m={{ color: "#d9772b", metalness: 0.4, roughness: 0.6 }} shadow={false} />
        </group>
      ))}
      {crates.map((c, i) => <mesh key={i} position={c.p} geometry={boxGeo(...c.s)} material={getMat(CRATE)} castShadow />)}
      {/* floor pallets with wrapped goods under the mezzanine */}
      {[8.4, 10.2, 11.6].map((x, i) => (
        <group key={x}>
          <Box p={[x, 0.08, -8.7]} s={[1.1, 0.14, 1.1]} m={{ color: "#6b5a3a", metalness: 0, roughness: 0.9 }} />
          <Box p={[x, 0.55 + i * 0.1, -8.7]} s={[1.0, 0.8 + i * 0.2, 1.0]} m={i % 2 ? CRATE : { color: "#aeb7c0", metalness: 0.1, roughness: 0.5 }} />
        </group>
      ))}
      {/* workstation: bench, monitor and tool cabinet */}
      <group position={[-1.0, 0, 8.0]}>
        <Box p={[0, 0.9, 0]} s={[2.2, 0.06, 0.9]} m={STEEL} />
        {([-1.0, 1.0] as const).flatMap((x) => ([-0.4, 0.4] as const).map((z) => <Box key={`${x}${z}`} p={[x, 0.45, z]} s={[0.06, 0.9, 0.06]} m={PAINT} />))}
        <Box p={[0, 1.25, -0.2]} s={[0.7, 0.45, 0.04]} m={DARK} extra={{ emissive: "#16324f", emissiveIntensity: 0.55 }} shadow={false} />
        <Box p={[0, 1.0, -0.2]} s={[0.08, 0.15, 0.08]} m={DARK} />
        <Box p={[1.5, 0.7, -0.1]} s={[0.8, 1.4, 0.6]} m={RED} />
        <Box p={[1.5, 0.7, 0.21]} s={[0.76, 1.3, 0.02]} m={DARK} shadow={false} />
      </group>
    </group>
  );
}

function Safety() {
  const hazard = useMemo(() => [[-11.7, 0, 3.0], [4.4, 0, 3.9], [-5.3, 0, -3.4]] as V3[], []);
  const root = useRef<THREE.Group>(null);
  useBatch(root);
  return (
    <group ref={root}>
      {/* emergency-stop stations */}
      {[[-4.7, 3.1], [4.6, 3.0], [-11.3, -3.6]].map(([x, z], i) => (
        <group key={i} position={[x as number, 0, z as number]}>
          <Box p={[0, 0.7, 0]} s={[0.1, 1.4, 0.1]} m={GOLD} />
          <Box p={[0, 1.35, 0]} s={[0.26, 0.3, 0.14]} m={GOLD} />
          <Cyl p={[0, 1.38, 0.1]} r={0.07} h={0.07} m={RED} rot={[Math.PI / 2, 0, 0]} seg={14} />
        </group>
      ))}
      {/* warning signs on posts */}
      {hazard.map((p, i) => (
        <group key={i} position={p}>
          <Box p={[0, 0.8, 0]} s={[0.06, 1.6, 0.06]} m={STEEL} />
          <Box p={[0, 1.55, 0.05]} s={[0.45, 0.45, 0.02]} m={GOLD} shadow={false} rot={[0, 0, Math.PI / 4]} />
          <Box p={[0, 1.55, 0.065]} s={[0.05, 0.22, 0.01]} m={DARK} shadow={false} />
        </group>
      ))}
      {/* fire extinguishers on column faces */}
      {[[-4.5, 9.3], [4.5, 9.3]].map(([x, z], i) => (
        <group key={i} position={[x as number, 0, z as number]}>
          <Cyl p={[0, 1.2, 0]} r={0.09} h={0.5} m={RED} seg={12} />
          <Cyl p={[0, 1.5, 0]} r={0.04} h={0.08} m={DARK} seg={8} />
        </group>
      ))}
    </group>
  );
}

function ZoneSigns() {
  const show = useTwinStore((s) => s.showContext);
  if (!show) return null;
  return (
    <group>
      {ZONES.map((z) => (
        <Html key={z.name} position={z.label} center zIndexRange={[2, 0]} style={{ pointerEvents: "none" }}>
          <span className="whitespace-nowrap rounded-sm border border-border/70 bg-surface/75 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-muted">{z.name}</span>
        </Html>
      ))}
    </group>
  );
}

/** Floor, structure, overhead services, walkway, storage and safety equipment. */
export function FactoryShell() {
  const show = useTwinStore((s) => s.showContext);
  const n = useProgressive(5, 230);
  return (
    <group>
      <Floor />
      {show && (
        <>
          {n >= 1 && <Structure />}
          {n >= 2 && <Overhead />}
          {n >= 3 && <Walkway />}
          {n >= 4 && <Storage />}
          {n >= 5 && <Safety />}
        </>
      )}
      <ZoneSigns />
    </group>
  );
}
