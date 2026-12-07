import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { api, type MachineRow } from "../lib/api";
import { activeMachine } from "../lib/machine";
import { useFleetStore } from "../state/fleet";
import { Box, Cyl, DARK, GREY, MatDef, PAINT, Pipe, STAINLESS, STEEL } from "./context/kit";

const LIVE_IDS = ["M-01", "M-02", "M-03"] as const;
/** Floor slots (factory frame) for the machines that are not the one drawn in full detail at the origin. */
const SLOTS: [number, number, number][] = [[-2.4, 0, 3.3], [1.2, 0, 3.3]];
const ACCENT: Record<string, MatDef> = {
  "M-01": { color: "#2f6f5e", metalness: 0.5, roughness: 0.5 },
  "M-02": { color: "#2c5b8a", metalness: 0.5, roughness: 0.5 },
  "M-03": { color: "#c28a1f", metalness: 0.45, roughness: 0.5 },
};
export const MODEL_NAME: Record<string, string> = { "M-01": "Motor-pump set", "M-02": "Vertical-motor pump skid", "M-03": "Twin-motor compressor skid" };

export const statusColour = (m: MachineRow | undefined): string => {
  if (!m || !m.started) return "#5b6572";
  if (m.faults.length || m.incident) return "#ef4444";
  if (m.risk !== null && m.risk >= 0.3) return "#f59e0b";
  return m.running ? "#22c55e" : "#94a3b8";
};
export const statusText = (m: MachineRow | undefined): string => {
  if (!m || !m.started) return "not started";
  const risk = m.risk === null ? "risk –" : `risk ${Math.round(m.risk * 100)}%`;
  return `${m.running ? "running" : "paused"} · ${risk}${m.faults.length ? " · fault" : ""}`;
};

/** Simplified procedural equipment, one distinct design per machine id. No telemetry drives any part of it. */
function Equipment({ id }: { id: string }) {
  const a = ACCENT[id] ?? ACCENT["M-01"]!;
  const frame = (
    <>
      <Box p={[0, 0.1, 0]} s={[4.0, 0.2, 1.6]} m={DARK} />
      {([-1.8, 1.8] as const).flatMap((x) => ([-0.7, 0.7] as const).map((z) => <Box key={`${x}${z}`} p={[x, 0.24, z]} s={[0.14, 0.08, 0.14]} m={STEEL} />))}
    </>
  );
  if (id === "M-02") {
    // vertical motor on a pedestal driving a horizontal pump, with a coolant tank and piping
    return (
      <>
        {frame}
        <Cyl p={[-1.2, 0.5, 0]} r={0.55} h={0.6} m={PAINT} seg={24} />
        <Cyl p={[-1.2, 1.35, 0]} r={0.45} h={1.1} m={a} seg={28} />
        {[0.9, 1.15, 1.4, 1.65].map((y) => <Cyl key={y} p={[-1.2, y, 0]} r={0.48} h={0.05} m={STAINLESS} seg={28} />)}
        <Cyl p={[-1.2, 2.0, 0]} r={0.35} h={0.2} m={DARK} seg={20} />
        <Cyl p={[0.5, 0.75, 0]} r={0.5} h={0.9} m={STEEL} rot={[0, 0, Math.PI / 2]} seg={28} />
        <Cyl p={[0.5, 0.75, 0]} r={0.3} h={1.1} m={a} rot={[Math.PI / 2, 0, 0]} seg={20} />
        <Box p={[-0.4, 0.75, 0]} s={[0.8, 0.12, 0.12]} m={STEEL} />
        <Box p={[1.55, 0.55, 0.1]} s={[1.0, 0.7, 0.9]} m={PAINT} />
        <Box p={[1.55, 1.0, 0.1]} s={[0.9, 0.1, 0.8]} m={GREY} />
        <Pipe a={[0.5, 1.2, 0]} b={[0.5, 1.7, 0]} r={0.12} m={STEEL} />
        <Pipe a={[0.5, 1.7, 0]} b={[1.55, 1.7, 0.1]} r={0.12} m={STEEL} />
        <Pipe a={[1.55, 1.7, 0.1]} b={[1.55, 1.05, 0.1]} r={0.12} m={STEEL} />
        <Box p={[-1.2, 0.95, 0.62]} s={[0.35, 0.3, 0.12]} m={DARK} />
      </>
    );
  }
  if (id === "M-03") {
    // two motors side by side feeding a gearbox and a compressor head with a receiver tank
    return (
      <>
        {frame}
        {([-0.45, 0.45] as const).map((z) => (
          <group key={z}>
            <Cyl p={[-1.1, 0.75, z]} r={0.35} h={1.3} m={a} rot={[0, 0, Math.PI / 2]} seg={24} />
            {[-1.5, -1.2, -0.9, -0.6].map((x) => <Cyl key={x} p={[x, 0.75, z]} r={0.38} h={0.05} m={STAINLESS} rot={[0, 0, Math.PI / 2]} seg={24} />)}
          </group>
        ))}
        <Box p={[0.0, 0.75, 0]} s={[0.7, 0.8, 1.3]} m={PAINT} />
        <Cyl p={[1.0, 0.75, 0]} r={0.4} h={0.9} m={STEEL} rot={[0, 0, Math.PI / 2]} seg={24} />
        <Cyl p={[1.0, 1.4, 0]} r={0.3} h={0.5} m={a} seg={20} />
        <Cyl p={[0.8, 1.25, -0.95]} r={0.36} h={1.6} m={GREY} rot={[Math.PI / 2, 0, 0]} seg={24} />
        <Pipe a={[1.0, 1.6, 0]} b={[1.0, 1.9, -0.95]} r={0.07} m={STEEL} />
        <Pipe a={[1.0, 1.9, -0.95]} b={[1.0, 1.6, -0.95]} r={0.07} m={STEEL} />
        <Box p={[1.75, 1.0, 0.5]} s={[0.35, 1.6, 0.7]} m={GREY} />
      </>
    );
  }
  // M-01 design: horizontal motor with finned housing coupled to a pump casing
  return (
    <>
      {frame}
      <Cyl p={[-1.1, 0.75, 0]} r={0.55} h={1.6} m={a} rot={[0, 0, Math.PI / 2]} seg={28} />
      {[-1.7, -1.4, -1.1, -0.8, -0.5].map((x) => <Cyl key={x} p={[x, 0.75, 0]} r={0.58} h={0.05} m={STAINLESS} rot={[0, 0, Math.PI / 2]} seg={28} />)}
      <Box p={[-1.1, 1.4, 0]} s={[0.45, 0.25, 0.4]} m={DARK} />
      <Cyl p={[0.0, 0.75, 0]} r={0.12} h={0.7} m={STEEL} rot={[0, 0, Math.PI / 2]} seg={14} />
      <Cyl p={[0.9, 0.75, 0]} r={0.6} h={0.9} m={STEEL} rot={[0, 0, Math.PI / 2]} seg={28} />
      <Cyl p={[0.9, 1.4, 0]} r={0.2} h={0.5} m={DARK} seg={20} />
      <Pipe a={[0.9, 1.6, 0]} b={[1.8, 1.6, 0]} r={0.1} m={STEEL} />
      <Pipe a={[1.8, 1.6, 0]} b={[1.8, 0.3, 0]} r={0.1} m={STEEL} />
    </>
  );
}

function PodMachine({ id, position }: { id: string; position: [number, number, number] }) {
  const row = useFleetStore((s) => s.rows.find((r) => r.id === id));
  const selected = useFleetStore((s) => s.selected === id);
  const select = useFleetStore((s) => s.select);
  const lamp = useRef<THREE.Mesh>(null);
  const pad = useRef<THREE.Mesh>(null);
  const colour = statusColour(row);
  const faulted = !!row && (row.faults.length > 0 || !!row.incident);
  const lampMat = useMemo(() => new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: 1 }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const padMat = useMemo(() => new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.5, transparent: true, opacity: 0.5 }), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { lampMat.color.set(colour); lampMat.emissive.set(colour); padMat.color.set(colour); padMat.emissive.set(colour); }, [colour, lampMat, padMat]);
  useEffect(() => () => { lampMat.dispose(); padMat.dispose(); }, [lampMat, padMat]);
  const hover = useRef(false);
  useFrame(({ clock }) => {
    // fault beacon blinks; everything else is steady. Imperative: no React state per frame.
    lampMat.emissiveIntensity = faulted ? 0.4 + 1.6 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 6)) : 1;
    padMat.opacity = selected ? 0.85 : hover.current ? 0.7 : 0.5;
  });
  return (
    <group
      position={position}
      scale={0.75}
      userData={{ fleetPod: id }}
      onClick={(e) => { e.stopPropagation(); select(id); }}
      onPointerOver={(e) => { e.stopPropagation(); hover.current = true; document.body.style.cursor = "pointer"; }}
      onPointerOut={() => { hover.current = false; document.body.style.cursor = ""; }}
    >
      <mesh ref={pad} position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} material={padMat}>
        <planeGeometry args={[4.6, 2.3]} />
      </mesh>
      <Equipment id={id} />
      {/* signal beacon on a pole at the corner */}
      <Cyl p={[-1.9, 1.2, -0.7]} r={0.03} h={2.2} m={STEEL} seg={8} />
      <mesh ref={lamp} position={[-1.9, 2.4, -0.7]} material={lampMat}>
        <sphereGeometry args={[0.16, 14, 14]} />
      </mesh>
      <Html position={[0, 2.75, 0]} center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
        <div className={`whitespace-nowrap rounded border bg-surface/85 px-1.5 py-0.5 text-[10px] leading-tight text-text ${selected ? "border-accent" : "border-border"}`}>
          <b>{id}</b> · {statusText(row)}
          <div className="text-[9px] text-muted">simulated · select to inspect</div>
        </div>
      </Html>
    </group>
  );
}

/**
 * The other live-simulator machines of the line, drawn beside the detailed one. Each has its own equipment design (`MODEL_NAME`);
 * status colour, beacon and label come from `GET /machines` only. No sensor-level telemetry exists for them in this view.
 * Selecting one opens an inspection panel (`PodInspectionPanel`) that can switch the whole dashboard to that machine.
 */
export function FleetPods() {
  const setRows = useFleetStore((s) => s.setRows);
  const here = activeMachine();
  useEffect(() => {
    let alive = true;
    const load = (): void => {
      if (document.hidden) return;
      api.machines().then((r) => alive && setRows(r.machines)).catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 5000);
    return () => { alive = false; window.clearInterval(id); };
  }, [setRows]);
  const others = LIVE_IDS.filter((id) => id !== here);
  return (
    <>
      {others.map((id, i) => <PodMachine key={id} id={id} position={SLOTS[i] ?? SLOTS[0]!} />)}
    </>
  );
}
