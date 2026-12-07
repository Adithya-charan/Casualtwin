import { Instance, Instances } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useTwinStore } from "../../state/stores";
import { reducedMotion } from "../parts";
import { CellProducts } from "../robot/CellProducts";
import { BELT_GAP, BELT_LEN, CNC_FIX, CNC_POS, CNC_S, CNC_SLIDE_DZ, CONV_POS, CONV_S, FENCE, OUT_GAP, PICK_BELT_X, ROBOT_POS, ROBOT_S } from "../robot/layout";
import { line } from "../robot/line";
import { useLineView } from "../robot/lineView";
import { InspectionStation, OutputConveyor, RejectBin, StatusTag } from "./LineStations";
import { RobotArm } from "../robot/RobotArm";
import { ContextPart } from "./ContextPart";
import { BLUE, Box, useProgressive, Cyl, DARK, GOLD, GREEN, GREY, Gauge, ORANGE, PAINT, PAINT_LIGHT, Pipe, RED, RUBBER, STAINLESS, STEEL, Valve } from "./kit";

// Procedural models of the production cell. They carry NO telemetry; the instrumented machine
// (IndustrialMachine) is the only backend-connected equipment. Selectable via `ctx:*` ids.

type V3 = [number, number, number];

// ------------------------------------------------------------------------------------ CNC
const LAMP_OFF = 0.12;
/**
 * Vertical machining centre with a top-lifting loading door, sliding table, spindle, tool changer, chip conveyor, cabinet, panel and
 * signal tower. It stands at the robot cell's west side with its loading door facing the robot (layout.ts). Its states are those of the
 * simulated production line (robot/line.ts): the door lifts, the table slides in under the spindle, the spindle lowers and spins with
 * sparks and coolant while "Processing". There is no CNC telemetry in the backend.
 */
function Cnc() {
  const v = useLineView(4);
  const tools = useMemo(() => Array.from({ length: 10 }, (_, i) => [Math.cos((i / 10) * Math.PI * 2) * 0.3, Math.sin((i / 10) * Math.PI * 2) * 0.3] as [number, number]), []);
  const door = useRef<THREE.Group>(null);
  const table = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const fin = useRef<THREE.Mesh>(null);
  const sparks = useRef<THREE.Group>(null);
  const glow = useRef<THREE.Mesh>(null);
  const lamps = useMemo(() => (["#ef4444", "#f59e0b", "#22c55e"] as const).map((c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: LAMP_OFF })), []);
  const glowMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffb347", transparent: true, opacity: 0, depthWrite: false }), []);
  const sparkMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffd27a" }), []);
  const sparkGeo = useMemo(() => new THREE.BoxGeometry(0.03, 0.03, 0.03), []);
  useEffect(() => () => { lamps.forEach((m) => m.dispose()); glowMat.dispose(); sparkMat.dispose(); sparkGeo.dispose(); }, [lamps, glowMat, sparkMat, sparkGeo]);
  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.05);
    const c = line.cnc;
    const machining = c.phase === "machining" && !line.fault;
    if (door.current) door.current.position.y = c.door * 1.9;
    if (table.current) table.current.position.z = CNC_SLIDE_DZ * c.slide;
    if (head.current) {
      const want = machining || (c.phase === "in" && c.slide > 0.6) ? 0.27 : 0.45;
      head.current.position.y += (want - head.current.position.y) * Math.min(1, dt * 5);
    }
    if (fin.current && machining) fin.current.rotation.y += dt * 40;
    if (sparks.current) {
      sparks.current.visible = machining;
      if (machining) {
        const t = clock.elapsedTime;
        sparks.current.children.forEach((ch, i) => {
          const k = (t * 3 + i * 0.37) % 1;
          ch.position.set(Math.sin(i * 12.9 + t * 9) * 0.16 * k, 1.66 - k * 0.15 + Math.abs(Math.sin(i * 3.1 + t * 7)) * 0.12, -0.1 - CNC_SLIDE_DZ * 0 + Math.cos(i * 7.7 + t * 8) * 0.16 * k);
        });
      }
    }
    glowMat.opacity = machining ? 0.22 + Math.sin(clock.elapsedTime * 14) * 0.06 : 0;
    // signal tower: red = simulated fault hold, amber = processing / waiting, green = complete (ready to unload)
    const red = !!line.fault;
    const green = !red && c.status === "Processing complete";
    const amber = !red && !green;
    lamps[0]!.emissiveIntensity = red ? 2.2 : LAMP_OFF;
    lamps[1]!.emissiveIntensity = amber ? 2.0 : LAMP_OFF;
    lamps[2]!.emissiveIntensity = green ? 2.2 : LAMP_OFF;
  });
  const glass = { color: "#9fc4e8", metalness: 0.1, roughness: 0.1 };
  return (
    <ContextPart id="ctx:cnc" position={[...CNC_POS]} scale={CNC_S} rotY={Math.PI / 2} size={[4.4, 3.8, 2.8]} center={[-0.1, 0]}>
      <Box p={[0, 0.12, 0]} s={[3.6, 0.24, 2.7]} m={DARK} />
      <Box p={[0, 0.75, 0]} s={[3.2, 1.0, 2.4]} m={PAINT} />
      {/* kick plates and leveling feet */}
      {([-1.5, 1.5] as const).flatMap((x) => ([-1.1, 1.1] as const).map((z) => <Box key={`${x}${z}`} p={[x, 0.27, z]} s={[0.18, 0.06, 0.18]} m={STEEL} />))}
      {/* upper enclosure: back, sides, roof; the front is the loading opening (door lifts out of the way) */}
      <Box p={[0, 2.225, -1.1]} s={[3.0, 1.95, 0.08]} m={PAINT} />
      <Box p={[-1.46, 2.225, 0]} s={[0.08, 1.95, 2.2]} m={PAINT} />
      <Box p={[1.46, 2.225, 0]} s={[0.08, 1.95, 2.2]} m={PAINT} />
      <Box p={[0, 3.2, 0]} s={[3.0, 0.08, 2.2]} m={PAINT} />
      {([-1.46, 1.46] as const).map((x) => <Box key={`pl${x}`} p={[x, 2.225, 1.1]} s={[0.08, 1.95, 0.08]} m={STEEL} />)}
      <Box p={[0, 1.25, 1.1]} s={[3.0, 0.1, 0.08]} m={STEEL} />
      {/* worktable base and column */}
      <Box p={[0, 1.3, -0.1]} s={[1.9, 0.1, 1.5]} m={PAINT_LIGHT} />
      <Box p={[0, 2.5, -0.9]} s={[0.9, 1.6, 0.3]} m={PAINT_LIGHT} />
      <Box p={[0, 2.35, -0.35]} s={[0.55, 0.7, 0.7]} m={PAINT} />
      <Cyl p={[0, 3.0, -0.2]} r={0.26} h={0.42} m={BLUE} />
      {/* coolant nozzles on flexible loc-line */}
      {([-0.14, 0.14] as const).map((x) => (
        <Pipe key={x} a={[x, 1.98, 0.0]} b={[x * 1.6, 1.7, 0.2]} r={0.018} m={STEEL} seg={8} />
      ))}
      {/* automatic tool changer: carousel disc + tools */}
      <group position={[-1.2, 2.1, -0.6]}>
        <Cyl p={[0, 0, 0]} r={0.4} h={0.07} m={PAINT_LIGHT} rot={[0, 0, Math.PI / 2]} seg={28} />
        {tools.map(([y, z], i) => (
          <Cyl key={i} p={[0.12, y, z]} r={0.04} h={0.28} m={i % 3 ? STEEL : STAINLESS} rot={[0, 0, Math.PI / 2]} seg={8} />
        ))}
        <Box p={[0.3, 0, 0]} s={[0.12, 0.2, 0.2]} m={DARK} />
      </group>
      {/* chip conveyor / coolant tank at the rear */}
      <Box p={[0, 0.45, -1.4]} s={[2.2, 0.6, 0.55]} m={GREY} />
      <Box p={[1.9, 0.55, -0.6]} s={[0.45, 0.5, 1.3]} m={GREY} />
      <Cyl p={[1.9, 0.9, -1.1]} r={0.07} h={0.3} m={STEEL} seg={10} />
      {/* electrical cabinet on the left with handle */}
      <Box p={[-2.0, 1.1, -0.3]} s={[0.55, 2.1, 1.0]} m={GREY} />
      <Box p={[-1.72, 1.1, -0.3]} s={[0.02, 1.9, 0.8]} m={DARK} />
      <Box p={[-1.7, 1.1, -0.05]} s={[0.03, 0.3, 0.04]} m={STAINLESS} />
      {/* control panel on a swing arm, set back from the robot side */}
      <Box p={[-1.9, 1.35, 1.0]} s={[0.1, 0.1, 0.55]} m={STEEL} />
      <Box p={[-1.9, 1.62, 1.25]} s={[0.7, 0.5, 0.1]} m={DARK} rot={[-0.35, 0, 0]} extra={{ emissive: "#16324f", emissiveIntensity: 0.5 }} />
      <Box p={[-1.9, 1.25, 1.3]} s={[0.7, 0.14, 0.2]} m={PAINT_LIGHT} />
      {/* signal tower on the roof */}
      <Cyl p={[1.3, 3.5, 0.8]} r={0.025} h={0.5} m={STEEL} seg={8} />
      <group userData={{ noBatch: true }}>
        {lamps.map((m, k) => <mesh key={k} position={[1.3, 3.36 + k * 0.1, 0.8]} material={m}><cylinderGeometry args={[0.06, 0.06, 0.08, 12]} /></mesh>)}
        {/* loading door: two glass panels that lift out of the opening */}
        <group ref={door}>
          {([-0.72, 0.72] as const).map((x) => (
            <group key={x}>
              <Box p={[x, 2.2, 1.14]} s={[1.38, 1.8, 0.04]} m={glass} extra={{ transparent: true, opacity: 0.22 }} shadow={false} />
              <Box p={[x, 3.12, 1.14]} s={[1.4, 0.08, 0.06]} m={STEEL} />
              <Box p={[x, 1.32, 1.14]} s={[1.4, 0.08, 0.06]} m={STEEL} />
            </group>
          ))}
          <Box p={[0, 2.2, 1.16]} s={[0.06, 1.8, 0.06]} m={STEEL} />
          <Box p={[-0.2, 2.2, 1.2]} s={[0.04, 0.5, 0.04]} m={STAINLESS} />
        </group>
        {/* worktable that slides in under the spindle: table, T-slots and the fixture plate the part is loaded on */}
        <group ref={table}>
          <Box p={[0, 1.38, 0]} s={[1.9, 0.12, 1.0]} m={STEEL} />
          {[-0.35, 0, 0.35].map((z) => <Box key={z} p={[0, 1.45, z]} s={[1.85, 0.015, 0.05]} m={DARK} shadow={false} />)}
          <Box p={[CNC_FIX.x, CNC_FIX.top - 0.025, CNC_FIX.z]} s={[0.4, 0.05, 0.4]} m={PAINT_LIGHT} />
          {([-1, 1] as const).flatMap((sx) => ([-1, 1] as const).map((sz) => <Box key={`${sx}${sz}`} p={[CNC_FIX.x + sx * 0.17, CNC_FIX.top + 0.02, CNC_FIX.z + sz * 0.17]} s={[0.04, 0.04, 0.04]} m={STEEL} shadow={false} />))}
        </group>
        {/* spindle head: spindle, collet and tool with a fin that shows the rotation; lowers into the part while machining */}
        <group ref={head} position={[0, 0.45, 0]}>
          <Cyl p={[0, 1.95, -0.1]} r={0.17} h={0.5} m={STEEL} />
          <Cyl p={[0, 1.66, -0.1]} r={0.1} h={0.16} m={DARK} />
          <Cyl p={[0, 1.5, -0.1]} r={0.035} h={0.3} m={STAINLESS} seg={10} />
          <mesh ref={fin} position={[0, 1.4, -0.1]} geometry={sparkGeo} material={sparkMat} scale={[2.2, 0.6, 0.5]} />
        </group>
        <group ref={sparks} visible={false}>
          {Array.from({ length: 8 }, (_, i) => <mesh key={i} geometry={sparkGeo} material={sparkMat} scale={0.5} />)}
        </group>
        <mesh ref={glow} position={[0, 1.8, -0.1]} material={glowMat}><boxGeometry args={[1.6, 0.8, 1.7]} /></mesh>
      </group>
      <StatusTag position={[0, 4.15, 0.3]} title="CNC" text={v.cnc} tone={v.cncTone} />
    </ContextPart>
  );
}

// ---------------------------------------------------------------------------------- Robot
// Position, scale, belt, tray and fence geometry come from robot/layout.ts, the same numbers the arm's pick and place targets are
// computed from: the cell stands beside the conveyor's pick station and the tray is inside the fence.
function Robot() {
  return (
    <ContextPart id="ctx:robot" position={[...ROBOT_POS]} scale={ROBOT_S} size={[1.6, 2.2, 1.6]}>
      <Box p={[0, 0.06, 0]} s={[1.3, 0.12, 1.3]} m={DARK} />
      <Cyl p={[0, 0.28, 0]} r={0.5} h={0.32} m={STEEL} seg={28} />
      <RobotArm />
    </ContextPart>
  );
}

/** Safety fence around the robot cell with a front gate and light curtain posts. The conveyor enters through an opening in the west side. */
/** the west fence side ends here (robot-local z): beyond it the CNC front closes the cell */
const WEST_END = 0.0;
function Barriers() {
  // local frame is the robot's (see FENCE in layout.ts)
  const { x0, x1, z0, z1 } = FENCE;
  const posts = useMemo(() => {
    const out: V3[] = [];
    for (let x = x0; x <= x1 + 0.01; x += 0.6) { out.push([x, 0.5, z0], [x, 0.5, z1]); }
    for (let z = z0 + 0.6; z < z1; z += 0.6) {
      if (z < OUT_GAP.z0 || z > OUT_GAP.z1) out.push([x1, 0.5, z]); // no post inside the output-belt opening
      if ((z < BELT_GAP.z0 || z > BELT_GAP.z1) && z < WEST_END) out.push([x0, 0.5, z]); // no post in the input-belt opening or in front of the CNC
    }
    out.push([x0, 0.5, BELT_GAP.z0], [x0, 0.5, BELT_GAP.z1], [x1, 0.5, OUT_GAP.z0], [x1, 0.5, OUT_GAP.z1]); // posts that frame the openings
    return out;
  }, [x0, x1, z0, z1]);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  // west side: from the input-belt opening to the CNC front (the CNC itself closes the rest); east side: split by the output-belt opening
  const westLen = WEST_END - BELT_GAP.z1, westCz = (WEST_END + BELT_GAP.z1) / 2;
  const eastA = { len: OUT_GAP.z0 - z0, cz: (OUT_GAP.z0 + z0) / 2 };
  const eastB = { len: z1 - OUT_GAP.z1, cz: (z1 + OUT_GAP.z1) / 2 };
  return (
    <ContextPart id="ctx:barriers" position={[...ROBOT_POS]} scale={ROBOT_S} size={[x1 - x0, 1.0, z1 - z0]} center={[cx, cz]}>
      <group>
        <Instances limit={posts.length}>
          <boxGeometry args={[0.07, 1.0, 0.07]} />
          <meshStandardMaterial color={GOLD.color} roughness={0.6} />
          {posts.map((p, i) => <Instance key={i} position={p} />)}
        </Instances>
        {([0.9, 0.62, 0.34] as const).map((y) => (
          <group key={y}>
            <Box p={[cx, y, z0]} s={[x1 - x0, 0.04, 0.03]} m={GOLD} shadow={false} />
            <Box p={[cx, y, z1]} s={[x1 - x0, 0.04, 0.03]} m={GOLD} shadow={false} />
            <Box p={[x0, y, westCz]} s={[0.03, 0.04, westLen]} m={GOLD} shadow={false} />
            <Box p={[x1, y, eastA.cz]} s={[0.03, 0.04, eastA.len]} m={GOLD} shadow={false} />
            <Box p={[x1, y, eastB.cz]} s={[0.03, 0.04, eastB.len]} m={GOLD} shadow={false} />
          </group>
        ))}
        {/* mesh infill panels (back and west side up to the belt opening) */}
        <Box p={[cx, 0.55, z0]} s={[x1 - x0, 0.6, 0.01]} m={DARK} extra={{ transparent: true, opacity: 0.35 }} shadow={false} />
        <Box p={[x0, 0.55, westCz]} s={[0.01, 0.6, westLen]} m={DARK} extra={{ transparent: true, opacity: 0.35 }} shadow={false} />
        {/* safety interlock box + warning sign on the gate */}
        <Box p={[x1, 0.7, z1 - 0.3]} s={[0.12, 0.2, 0.1]} m={RED} />
        <Box p={[cx, 0.82, z1 + 0.03]} s={[0.4, 0.3, 0.02]} m={GOLD} shadow={false} />
        <Box p={[cx, 0.82, z1 + 0.045]} s={[0.3, 0.04, 0.01]} m={DARK} shadow={false} />
        {/* floor hatching */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.006, cz]}>
          <planeGeometry args={[x1 - x0 + 0.3, z1 - z0 + 0.3]} />
          <meshBasicMaterial color="#c9a227" transparent opacity={0.07} depthWrite={false} />
        </mesh>
      </group>
    </ContextPart>
  );
}

// -------------------------------------------------------------------------------- Conveyor

function Conveyor() {
  const rollerX = useMemo(() => Array.from({ length: 29 }, (_, i) => -BELT_LEN / 2 + 0.25 + i * 0.5), []);
  const legX = useMemo(() => Array.from({ length: 8 }, (_, i) => -BELT_LEN / 2 + 0.4 + i * ((BELT_LEN - 0.8) / 7)), []);
  return (
    <ContextPart id="ctx:conveyor" position={[...CONV_POS]} scale={CONV_S} size={[BELT_LEN + 2, 1.2, 1.3]}>
      <Box p={[0, 0.74, 0.5]} s={[BELT_LEN, 0.12, 0.06]} m={PAINT_LIGHT} />
      <Box p={[0, 0.74, -0.5]} s={[BELT_LEN, 0.12, 0.06]} m={PAINT_LIGHT} />
      <Instances limit={legX.length * 2}>
        <boxGeometry args={[0.1, 0.7, 0.1]} />
        <meshStandardMaterial {...PAINT} />
        {legX.flatMap((x) => ([-0.5, 0.5] as const).map((z) => <Instance key={`${x}${z}`} position={[x, 0.35, z]} />))}
      </Instances>
      {/* cross braces + feet */}
      {legX.filter((_, i) => i % 2 === 0).map((x) => <Box key={x} p={[x, 0.25, 0]} s={[0.05, 0.05, 1.0]} m={PAINT} shadow={false} />)}
      {/* belt, side guards and rollers */}
      <Box p={[0, 0.8, 0]} s={[BELT_LEN - 0.2, 0.04, 0.9]} m={RUBBER} />
      <Box p={[0, 0.92, 0.5]} s={[BELT_LEN - 0.2, 0.14, 0.03]} m={STEEL} />
      <Box p={[0, 0.92, -0.5]} s={[BELT_LEN - 0.2, 0.14, 0.03]} m={STEEL} />
      <Instances limit={rollerX.length}>
        <cylinderGeometry args={[0.05, 0.05, 0.94, 10]} />
        <meshStandardMaterial {...STEEL} />
        {rollerX.map((x) => <Instance key={x} position={[x, 0.72, 0]} rotation={[Math.PI / 2, 0, 0]} />)}
      </Instances>
      {/* drive end: motor, gearbox, guard and pulley bearings */}
      <Cyl p={[BELT_LEN / 2 + 0.6, 0.55, 0.2]} r={0.2} h={0.7} m={BLUE} rot={[0, 0, Math.PI / 2]} />
      <Box p={[BELT_LEN / 2 + 0.1, 0.55, 0.2]} s={[0.3, 0.4, 0.4]} m={DARK} />
      <Box p={[BELT_LEN / 2 + 0.6, 0.25, 0.2]} s={[0.6, 0.05, 0.5]} m={PAINT} />
      {([-0.5, 0.5] as const).flatMap((z) => ([-BELT_LEN / 2, BELT_LEN / 2] as const).map((x) => (
        <Cyl key={`${x}${z}`} p={[x, 0.72, z * 1.08]} r={0.07} h={0.08} m={DARK} rot={[Math.PI / 2, 0, 0]} seg={14} />
      )))}
      {/* photo-eye sensors on posts and a diverter arm */}
      {[-2.5, 1.5].map((x) => (
        <group key={x}>
          <Box p={[x, 1.1, 0.62]} s={[0.05, 0.5, 0.05]} m={STEEL} />
          <Box p={[x, 1.28, 0.62]} s={[0.1, 0.08, 0.08]} m={ORANGE} />
          <Box p={[x, 1.28, -0.62]} s={[0.1, 0.08, 0.08]} m={ORANGE} />
          <Box p={[x, 1.1, -0.62]} s={[0.05, 0.5, 0.05]} m={STEEL} />
        </group>
      ))}
      <Box p={[3.6, 1.0, 0.1]} s={[0.9, 0.08, 0.05]} m={ORANGE} rot={[0, 0.5, 0]} />
      <Cyl p={[3.2, 0.95, 0.48]} r={0.05} h={0.22} m={STEEL} seg={8} />
      {/* feeder chute at the start */}
      <Box p={[-BELT_LEN / 2 - 0.5, 1.1, 0]} s={[0.9, 0.06, 0.8]} m={STEEL} rot={[0, 0, -0.35]} />
      {/* pick station near the belt's drive end: photo-eye posts and a stopper bar hold the lead part for the robot.
          The parts themselves are the workpieces of the robot cell (robot/CellProducts.tsx). */}
      {([-0.5, 0.5] as const).map((z) => <Box key={z} p={[PICK_BELT_X + 0.45, 1.1, z * 1.24]} s={[0.05, 0.5, 0.05]} m={STEEL} />)}
      <Box p={[PICK_BELT_X + 0.45, 1.3, 0.62]} s={[0.1, 0.08, 0.08]} m={ORANGE} />
      <Box p={[PICK_BELT_X + 0.45, 1.3, -0.62]} s={[0.1, 0.08, 0.08]} m={ORANGE} />
      <Box p={[PICK_BELT_X + 0.18, 0.9, 0]} s={[0.05, 0.18, 0.7]} m={RED} />
    </ContextPart>
  );
}

// ------------------------------------------------------------------ Press (zone D)
function Press() {
  const ram = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (ram.current && !reducedMotion()) ram.current.position.y = 1.9 - (0.5 + 0.5 * Math.sin(clock.elapsedTime * 0.8)) * 0.5;
  });
  return (
    <ContextPart id="ctx:press" position={[-8.2, 0, 5.2]} scale={1.5} size={[3.0, 3.6, 2.2]}>
      <Box p={[0, 0.15, 0]} s={[3.0, 0.3, 2.2]} m={DARK} />
      <Box p={[0, 0.5, 0]} s={[2.2, 0.4, 1.6]} m={STEEL} />
      <Box p={[0, 0.74, 0]} s={[1.8, 0.1, 1.2]} m={STAINLESS} />
      {([-0.98, 0.98] as const).flatMap((x) => ([-0.75, 0.75] as const).map((z) => <Cyl key={`${x}${z}`} p={[x, 1.8, z]} r={0.1} h={2.9} m={STEEL} seg={14} />))}
      <Box p={[0, 3.3, 0]} s={[2.6, 0.45, 1.9]} m={PAINT} />
      <Box p={[0, 3.58, 0]} s={[2.2, 0.12, 1.5]} m={PAINT_LIGHT} />
      {/* main cylinder, side cylinders, pipes */}
      <Cyl p={[0, 2.85, 0]} r={0.32} h={0.7} m={BLUE} />
      <Cyl p={[0, 3.2, 0]} r={0.2} h={0.12} m={STEEL} />
      {([-0.55, 0.55] as const).map((x) => <Cyl key={x} p={[x, 2.8, 0.0]} r={0.12} h={0.6} m={STEEL} seg={12} />)}
      <Pipe a={[0.25, 3.0, 0.3]} b={[1.2, 3.0, 0.9]} r={0.045} m={RED} />
      <Pipe a={[1.2, 3.0, 0.9]} b={[1.2, 0.5, 0.95]} r={0.045} m={RED} />
      <Pipe a={[-0.25, 3.0, 0.3]} b={[-1.2, 3.0, 0.9]} r={0.045} m={RED} />
      <Pipe a={[-1.2, 3.0, 0.9]} b={[-1.2, 0.5, 0.95]} r={0.045} m={RED} />
      <Gauge p={[1.3, 3.3, 0.96]} />
      <group ref={ram} position={[0, 1.9, 0]} userData={{ noBatch: true }}>
        <Cyl p={[0, 0.55, 0]} r={0.13} h={1.1} m={STAINLESS} />
        <Box p={[0, 0, 0]} s={[1.7, 0.25, 1.2]} m={PAINT} />
        <Box p={[0, -0.18, 0]} s={[1.2, 0.1, 0.8]} m={STEEL} />
      </group>
      {/* light curtain posts and control box */}
      {([-1.4, 1.4] as const).map((x) => <Box key={x} p={[x, 1.1, 1.15]} s={[0.07, 1.6, 0.07]} m={GOLD} />)}
      <Box p={[-1.7, 1.1, 0.6]} s={[0.4, 0.8, 0.3]} m={GREY} />
      <Box p={[-1.7, 1.25, 0.76]} s={[0.1, 0.1, 0.02]} m={DARK} extra={{ emissive: "#16324f", emissiveIntensity: 0.6 }} />
    </ContextPart>
  );
}

// ----------------------------------------------------------------- Hydraulic unit (zone F)
function HydraulicUnit() {
  return (
    <ContextPart id="ctx:hydraulic" position={[-4.2, 0, 6.0]} scale={1.5} size={[2.0, 1.7, 1.2]}>
      <Box p={[0, 0.5, 0]} s={[1.6, 0.8, 0.95]} m={GREY} />
      <Box p={[0, 0.92, 0]} s={[1.64, 0.05, 0.99]} m={DARK} />
      <Gauge p={[-0.6, 1.05, 0.4]} />
      <Cyl p={[0.5, 1.25, 0]} r={0.22} h={0.65} m={BLUE} />
      <Cyl p={[0.5, 1.62, 0]} r={0.14} h={0.1} m={DARK} />
      <Cyl p={[-0.1, 1.12, 0.2]} r={0.1} h={0.5} m={STEEL} />
      <Cyl p={[-0.1, 1.12, -0.2]} r={0.1} h={0.5} m={STEEL} />
      <Cyl p={[-0.6, 1.1, -0.2]} r={0.12} h={0.4} m={ORANGE} />
      <Pipe a={[-0.8, 0.9, 0]} b={[-1.4, 0.9, 0]} r={0.05} m={RED} />
      <Pipe a={[-1.4, 0.9, 0]} b={[-1.4, 0.2, 0]} r={0.05} m={RED} />
      <Valve p={[-1.0, 1.0, 0]} />
      <Box p={[0.78, 0.4, 0.5]} s={[0.04, 0.5, 0.02]} m={{ color: "#8fd1ff", metalness: 0, roughness: 0.2 }} extra={{ transparent: true, opacity: 0.5 }} shadow={false} />
    </ContextPart>
  );
}

// --------------------------------------------------------------- Compressor (zone F)
function Compressor() {
  return (
    <ContextPart id="ctx:compressor" position={[2.8, 0, 6.2]} scale={1.6} size={[2.6, 1.9, 1.1]}>
      <Cyl p={[0, 0.82, 0]} r={0.4} h={1.9} m={GREEN} rot={[0, 0, Math.PI / 2]} seg={28} />
      {([-0.65, 0.65] as const).map((x) => <Box key={x} p={[x, 0.22, 0]} s={[0.14, 0.44, 0.7]} m={DARK} />)}
      <Box p={[0, 0.05, 0]} s={[2.1, 0.1, 0.8]} m={DARK} />
      {/* compressor head, motor, belt guard */}
      <Box p={[0, 1.5, 0]} s={[0.8, 0.34, 0.55]} m={STEEL} />
      <Cyl p={[-0.3, 1.8, 0]} r={0.12} h={0.3} m={STAINLESS} />
      <Cyl p={[0.3, 1.8, 0]} r={0.12} h={0.3} m={STAINLESS} />
      <Cyl p={[0.65, 1.55, 0]} r={0.22} h={0.5} m={BLUE} rot={[0, 0, Math.PI / 2]} />
      <Box p={[0.35, 1.5, 0.3]} s={[0.4, 0.3, 0.04]} m={PAINT_LIGHT} />
      {/* dryer and filter */}
      <Box p={[-1.25, 0.55, 0]} s={[0.45, 1.0, 0.6]} m={PAINT_LIGHT} />
      <Cyl p={[-1.25, 1.2, 0]} r={0.1} h={0.3} m={STEEL} />
      <Cyl p={[1.25, 0.5, 0]} r={0.2} h={0.9} m={BLUE} />
      {/* gauges, safety valve, drain and manifold pipes */}
      <Gauge p={[0.2, 1.3, 0.42]} />
      <Gauge p={[-0.2, 1.3, 0.42]} />
      <Cyl p={[0.8, 1.3, -0.2]} r={0.04} h={0.14} m={RED} seg={8} />
      <Pipe a={[-0.8, 1.1, 0]} b={[-1.25, 1.1, 0]} r={0.05} m={STEEL} />
      <Pipe a={[1.0, 1.1, 0]} b={[1.25, 0.95, 0]} r={0.05} m={STEEL} />
      <Pipe a={[0, 1.7, 0]} b={[0, 2.6, 0]} r={0.06} m={GREEN} />
      <Valve p={[0, 2.2, 0]} />
    </ContextPart>
  );
}

// --------------------------------------------------------------- Electrical (zone H)
function Electrical() {
  const xs = [-1.7, -1.1, -0.5, 0.1, 0.7, 1.3, 1.9];
  return (
    <ContextPart id="ctx:electrical" position={[9.0, 0, 5.6]} scale={1.5} size={[4.6, 2.3, 0.8]}>
      {xs.map((x, i) => (
        <group key={x}>
          <Box p={[x, 1.05, 0]} s={[0.58, 2.1, 0.62]} m={i % 2 ? GREY : PAINT} />
          <Box p={[x, 1.05, 0.32]} s={[0.48, 1.9, 0.02]} m={DARK} />
          <Box p={[x + 0.18, 1.05, 0.34]} s={[0.03, 0.3, 0.03]} m={STAINLESS} />
          {/* indicator lamps (static, no state is simulated) and a small switch */}
          <Box p={[x - 0.12, 1.75, 0.34]} s={[0.07, 0.07, 0.02]} m={{ color: "#2e9e5b", metalness: 0, roughness: 0.4 }} extra={{ emissive: "#2e9e5b", emissiveIntensity: 0.25 }} shadow={false} />
          <Box p={[x + 0.05, 1.75, 0.34]} s={[0.07, 0.07, 0.02]} m={{ color: "#a07a1c", metalness: 0, roughness: 0.4 }} shadow={false} />
          <Box p={[x, 1.45, 0.34]} s={[0.16, 0.12, 0.03]} m={STEEL} shadow={false} />
        </group>
      ))}
      <Box p={[0.1, 2.28, 0]} s={[4.6, 0.12, 0.5]} m={STEEL} />
      {/* cable ladder with rungs on top and risers */}
      {Array.from({ length: 12 }, (_, i) => <Box key={i} p={[-1.8 + i * 0.35, 2.36, 0]} s={[0.04, 0.04, 0.4]} m={STEEL} shadow={false} />)}
      <Box p={[2.3, 2.9, 0]} s={[0.3, 1.4, 0.05]} m={STEEL} />
      {/* power transformer */}
      <Box p={[-2.6, 0.6, 0.1]} s={[0.7, 1.2, 0.7]} m={GREEN} />
      {[-0.2, 0, 0.2].map((x) => <Cyl key={x} p={[-2.6 + x, 1.3, 0.1]} r={0.04} h={0.16} m={DARK} seg={8} />)}
    </ContextPart>
  );
}

// --------------------------------------------------------------- Cooling skid (zone G)
function CoolingSkid() {
  const fan = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (fan.current && !reducedMotion()) fan.current.rotation.z += dt * 6; // illustrative
  });
  return (
    <ContextPart id="ctx:cooling" position={[-5.5, 0, -7.8]} scale={1.6} size={[3.4, 2.0, 1.4]}>
      <Box p={[0, 0.06, 0]} s={[3.3, 0.12, 1.3]} m={DARK} />
      {/* coolant tank with level sight glass, lube reservoir */}
      <Box p={[-1.0, 0.65, 0]} s={[1.0, 1.1, 0.95]} m={GREY} />
      <Box p={[-1.0, 1.23, 0]} s={[1.04, 0.05, 0.99]} m={DARK} />
      <Box p={[-0.5, 0.6, 0.48]} s={[0.04, 0.6, 0.02]} m={{ color: "#8fd1ff", metalness: 0, roughness: 0.2 }} extra={{ transparent: true, opacity: 0.5 }} shadow={false} />
      <Box p={[-1.0, 0.45, -0.75]} s={[0.7, 0.7, 0.45]} m={PAINT_LIGHT} />
      {/* pumps with motors */}
      {([-0.1, 0.35] as const).map((x) => (
        <group key={x}>
          <Cyl p={[x, 0.3, 0.35]} r={0.12} h={0.4} m={BLUE} rot={[0, 0, Math.PI / 2]} />
          <Cyl p={[x + 0.28, 0.3, 0.35]} r={0.1} h={0.2} m={STEEL} />
        </group>
      ))}
      {/* filters, valves, piping */}
      <Cyl p={[0.0, 0.55, -0.25]} r={0.1} h={0.7} m={STAINLESS} />
      <Cyl p={[0.3, 0.55, -0.25]} r={0.1} h={0.7} m={STAINLESS} />
      <Pipe a={[-0.5, 0.9, 0.2]} b={[0.9, 0.9, 0.2]} r={0.05} m={BLUE} />
      <Pipe a={[0.9, 0.9, 0.2]} b={[0.9, 1.5, 0.0]} r={0.05} m={BLUE} />
      <Pipe a={[-0.5, 0.5, -0.1]} b={[0.9, 0.5, -0.1]} r={0.05} m={BLUE} />
      <Valve p={[0.1, 0.95, 0.2]} m={BLUE} />
      <Valve p={[0.6, 0.55, -0.1]} m={BLUE} />
      <Gauge p={[0.3, 0.98, 0.22]} />
      {/* industrial radiator / cooling unit with fan */}
      <Box p={[1.3, 0.95, 0]} s={[0.9, 1.7, 0.4]} m={STEEL} />
      {Array.from({ length: 8 }, (_, i) => <Box key={i} p={[1.3, 0.25 + i * 0.2, 0.22]} s={[0.84, 0.02, 0.02]} m={DARK} shadow={false} />)}
      <group ref={fan} position={[1.3, 1.1, 0.25]} userData={{ noBatch: true }}>
        {[0, 1, 2, 3].map((i) => <Box key={i} p={[0, 0, 0]} s={[0.7, 0.08, 0.02]} m={DARK} rot={[0, 0, (i * Math.PI) / 4]} shadow={false} />)}
      </group>
      <Cyl p={[1.3, 1.1, 0.25]} r={0.04} h={0.06} m={STEEL} rot={[Math.PI / 2, 0, 0]} seg={8} />
    </ContextPart>
  );
}

/** Non-instrumented equipment of the production cell. Hidden when `showContext` is off. */
/** `lineOnly`: just the production line (conveyors, robot, CNC, inspection, bin, barriers), without the dashboard's ancillary plant (press, hydraulics, compressor, cabinets, cooling skid). */
export function ContextScene({ lineOnly = false }: { lineOnly?: boolean } = {}) {
  const show = useTwinStore((s) => s.showContext);
  const n = useProgressive(10, 170);
  if (!show) return null;
  // zones appear one after another: the first frames stay responsive and GPU uploads are spread out
  return (
    <group>
      {n >= 1 && <Conveyor />}
      {n >= 1 && <CellProducts />}
      {n >= 2 && <Cnc />}
      {n >= 3 && <Robot />}
      {n >= 3 && <Barriers />}
      {!lineOnly && n >= 4 && <Press />}
      {!lineOnly && n >= 5 && <HydraulicUnit />}
      {!lineOnly && n >= 6 && <Compressor />}
      {!lineOnly && n >= 7 && <Electrical />}
      {!lineOnly && n >= 8 && <CoolingSkid />}
      {n >= 9 && <InspectionStation />}
      {n >= 9 && <OutputConveyor />}
      {n >= 9 && <RejectBin />}
    </group>
  );
}
