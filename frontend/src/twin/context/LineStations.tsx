import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { cell } from "../robot/cell";
import { BIN, INSP, OUT, ROBOT_POS, ROBOT_S } from "../robot/layout";
import { line } from "../robot/line";
import { useLineView, type Tone } from "../robot/lineView";
import { robotRuntime as rt } from "../robot/robotStore";
import { ContextPart } from "./ContextPart";
import { Box, Cyl, DARK, GREY, PAINT, PAINT_LIGHT, RED, RUBBER, STEEL } from "./kit";

// Production line stations of the robot cell: inspection platform with scanner, output conveyor, rejection bin.
// Coordinates are the robot's local frame (see robot/layout.ts); state comes from robot/line.ts (a deterministic SIMULATION: no real
// inspection, no measurements, no equipment signals).

/** Colours: green normal, amber processing or waiting, red fault or rejected, blue robot movement or transfer. */
export const TONE_COLOUR: Record<Tone, string> = { ok: "#22c55e", wait: "#f59e0b", fault: "#ef4444", robot: "#4C8DFF", idle: "#94a3b8" };

export function StatusTag({ position, title, text, tone }: { position: [number, number, number]; title: string; text: string; tone: Tone }) {
  return (
    <Html position={position} center zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}>
      <span
        className="flex items-center gap-1.5 whitespace-nowrap rounded border bg-surface/85 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-text"
        style={{ borderColor: TONE_COLOUR[tone] }}
        data-testid={`tag-${title.toLowerCase().replace(/\s+/g, "-")}`}
      >
        <span className="inline-block h-2 w-2 rounded-full" style={{ background: TONE_COLOUR[tone] }} />
        <span className="text-muted">{title}</span>
        {text}
      </span>
    </Html>
  );
}

const lampMat = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: "#94a3b8", emissive: "#94a3b8", emissiveIntensity: 0.8 });

// ----------------------------------------------------------------------------------------------------- inspection
export function InspectionStation() {
  const v = useLineView(4);
  const beam = useRef<THREE.Mesh>(null);
  const lamp = useRef<THREE.Mesh>(null);
  const screen = useRef<THREE.Mesh>(null);
  const mats = useMemo(() => ({ beam: new THREE.MeshStandardMaterial({ color: "#ffb347", emissive: "#ffb347", emissiveIntensity: 2.2, transparent: true, opacity: 0.9 }), lamp: lampMat(), screen: lampMat() }), []);
  useEffect(() => () => { mats.beam.dispose(); mats.lamp.dispose(); mats.screen.dispose(); }, [mats]);
  const last = useRef("");
  useFrame(() => {
    const i = line.insp;
    if (beam.current) {
      beam.current.visible = i.status === "Scanning";
      // two sweeps across the part during the scan
      const u = (i.scan * 2) % 1;
      beam.current.position.x = INSP.x + (u < 0.5 ? u * 2 : 2 - u * 2) * 0.28 - 0.14;
    }
    const key = i.status;
    if (key !== last.current) {
      last.current = key;
      const c = key === "PASS" ? TONE_COLOUR.ok : key === "FAIL" ? TONE_COLOUR.fault : key === "Scanning" ? TONE_COLOUR.wait : TONE_COLOUR.idle;
      mats.lamp.color.set(c); mats.lamp.emissive.set(c);
      mats.screen.color.set(c); mats.screen.emissive.set(c);
    }
  });
  const top = INSP.topWorld / ROBOT_S;
  const pz = INSP.z + 0.22;
  return (
    <ContextPart id="ctx:inspection" position={[...ROBOT_POS]} scale={ROBOT_S} size={[0.5, 1.0, 0.8]} center={[INSP.x, INSP.z + 0.1]}>
      {/* platform: pedestal, plate, locating corners */}
      <Box p={[INSP.x, top / 2 - 0.005, INSP.z]} s={[0.26, top - 0.01, 0.26]} m={PAINT} />
      <Box p={[INSP.x, top - 0.005, INSP.z]} s={[0.34, 0.01, 0.34]} m={PAINT_LIGHT} />
      {([-1, 1] as const).flatMap((sx) => ([-1, 1] as const).map((sz) => <Box key={`${sx}${sz}`} p={[INSP.x + sx * 0.15, top + 0.012, INSP.z + sz * 0.15]} s={[0.02, 0.025, 0.02]} m={STEEL} shadow={false} />))}
      {/* scanner post, camera housing and lens (camera looks at the part from the south) */}
      <Box p={[INSP.x, 0.36, pz]} s={[0.05, 0.72, 0.05]} m={STEEL} />
      <Box p={[INSP.x, 0.7, pz - 0.03]} s={[0.16, 0.1, 0.12]} m={DARK} />
      <Cyl p={[INSP.x, 0.7, pz - 0.1]} r={0.03} h={0.04} m={{ color: "#0b1d33", metalness: 0.9, roughness: 0.1 }} rot={[Math.PI / 2, 0, 0]} seg={14} />
      <Box p={[INSP.x + 0.1, 0.52, pz]} s={[0.1, 0.1, 0.03]} m={GREY} />
      <group userData={{ noBatch: true }}>
        {/* result lamp and little result screen */}
        <mesh ref={lamp} position={[INSP.x, 0.76, pz]} material={mats.lamp}><sphereGeometry args={[0.035, 14, 14]} /></mesh>
        <mesh ref={screen} position={[INSP.x + 0.1, 0.52, pz - 0.017]} material={mats.screen}><boxGeometry args={[0.07, 0.06, 0.004]} /></mesh>
        {/* laser line: sweeps across the part while scanning */}
        <mesh ref={beam} position={[INSP.x, top + 0.14, INSP.z]} material={mats.beam} visible={false}><boxGeometry args={[0.012, 0.012, 0.34]} /></mesh>
      </group>
      <StatusTag position={[INSP.x, 1.05, INSP.z]} title="Inspection" text={v.inspection} tone={v.inspTone} />
    </ContextPart>
  );
}

// ------------------------------------------------------------------------------------------------- output conveyor
export function OutputConveyor() {
  const v = useLineView(4);
  const stripes = useRef<THREE.Group>(null);
  const len = OUT.x1 - OUT.x0;
  const cx = (OUT.x0 + OUT.x1) / 2;
  const stripeX = useMemo(() => Array.from({ length: 9 }, (_, k) => OUT.x0 + (k + 0.5) * (len / 9)), [len]);
  useFrame((_, dt) => {
    const g = stripes.current;
    if (!g) return;
    const adv = 0.35 * rt.speed * Math.min(dt, 0.05);
    g.position.x = (g.position.x + adv) % (len / 9);
  });
  return (
    <ContextPart id="ctx:output" position={[...ROBOT_POS]} scale={ROBOT_S} size={[len + 0.2, 0.5, 0.5]} center={[cx, OUT.z]}>
      {([-1, 1] as const).map((s) => <Box key={s} p={[cx, OUT.top - 0.03, OUT.z + s * (OUT.half + 0.01)]} s={[len, 0.05, 0.02]} m={PAINT_LIGHT} />)}
      {([OUT.x0 + 0.1, cx, OUT.x1 - 0.1] as const).flatMap((x) => ([-1, 1] as const).map((s) => <Box key={`${x}${s}`} p={[x, (OUT.top - 0.05) / 2, OUT.z + s * OUT.half]} s={[0.04, OUT.top - 0.05, 0.04]} m={PAINT} />))}
      <Box p={[cx, OUT.top - 0.015, OUT.z]} s={[len - 0.04, 0.03, OUT.half * 2 - 0.04]} m={RUBBER} />
      {/* side guards and the end stop */}
      {([-1, 1] as const).map((s) => <Box key={`g${s}`} p={[cx, OUT.top + 0.03, OUT.z + s * (OUT.half + 0.01)]} s={[len, 0.07, 0.01]} m={STEEL} shadow={false} />)}
      <Box p={[OUT.endX + 0.1, OUT.top + 0.05, OUT.z]} s={[0.02, 0.1, OUT.half * 2]} m={RED} />
      <group userData={{ noBatch: true }}>
        <group ref={stripes}>
          {stripeX.map((x) => <mesh key={x} position={[x - len / 18, OUT.top + 0.002, OUT.z]}><boxGeometry args={[0.015, 0.003, OUT.half * 2 - 0.06]} /><meshStandardMaterial color="#2b3038" /></mesh>)}
        </group>
      </group>
      <StatusTag position={[cx, OUT.top + 0.55, OUT.z]} title="Output" text={`${v.outQueue}/${OUT.cap} · ${v.conveyorTone === "ok" ? "running" : "paused"}`} tone={v.conveyorTone} />
    </ContextPart>
  );
}

// ------------------------------------------------------------------------------------------------- rejection bin
export function RejectBin() {
  const v = useLineView(4);
  const lamp = useRef<THREE.Mesh>(null);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#7f1d1d", emissive: "#ef4444", emissiveIntensity: 0.1 }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ clock }) => {
    // red indicator flashes for a few seconds after a part is rejected
    const on = line.sinceReject < 4;
    mat.emissiveIntensity = on ? 1.2 + Math.sin(clock.elapsedTime * 10) * 0.9 : 0.1;
  });
  const w = BIN.half * 2;
  return (
    <ContextPart id="ctx:reject" position={[...ROBOT_POS]} scale={ROBOT_S} size={[w + 0.1, BIN.wall + 0.1, w + 0.1]} center={[BIN.x, BIN.z]}>
      <Box p={[BIN.x, BIN.floor / 2, BIN.z]} s={[w + 0.04, BIN.floor, w + 0.04]} m={RED} />
      {([-1, 1] as const).map((s) => (
        <group key={s}>
          <Box p={[BIN.x + s * (BIN.half + 0.01), BIN.wall / 2, BIN.z]} s={[0.02, BIN.wall, w + 0.04]} m={RED} />
          <Box p={[BIN.x, BIN.wall / 2, BIN.z + s * (BIN.half + 0.01)]} s={[w, BIN.wall, 0.02]} m={RED} />
        </group>
      ))}
      <group userData={{ noBatch: true }}>
        <mesh ref={lamp} position={[BIN.x + BIN.half + 0.03, BIN.wall + 0.06, BIN.z + BIN.half]} material={mat}><sphereGeometry args={[0.035, 12, 12]} /></mesh>
      </group>
      <StatusTag position={[BIN.x, BIN.wall + 0.35, BIN.z]} title="Rejected" text={`${v.counts.rejected} · bin ${v.binCount}/${BIN.cap}`} tone={v.binCount > 0 || v.counts.rejected > 0 ? "fault" : "idle"} />
    </ContextPart>
  );
}

void cell;
