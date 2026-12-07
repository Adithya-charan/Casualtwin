import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useSimStore } from "../../state/stores";
import { BLUE, Box, Cyl, DARK, ORANGE, STEEL } from "../context/kit";
import { cell, dropHeldOnBelt, resetCell, stationPart, stepBelt } from "./cell";
import { handleEvents } from "./flow";
import { line, lineGates, resetLine, stageOf, stepLine } from "./line";
import { PRODUCT_W, TRAY_PITCH, TRAY_SLOTS, TRAY_TOP, TRAY_X, TRAY_Z0 } from "./layout";
import { beginCycle, lastSegmentOf, planOf, stepAuto, stepManual, type Joints } from "./kinematics";
import { sceneRefs } from "./registry";
import { robotRuntime as rt, useRobotStore, type RobotPolicy, type RobotStatus } from "./robotStore";

const FINGER_CLOSED = 0.075;
const FINGER_TRAVEL = 0.06;
const LAMP: Record<string, string> = { running: "#22c55e", restricted: "#f59e0b", stopped: "#ef4444", paused: "#4C8DFF", idle: "#94a3b8" };

/**
 * Articulated six-axis arm for the robot cell. Every joint is its own group at its own pivot, so J1..J6 turn independently.
 * The arm picks a workpiece from the conveyor's pick station, carries it across the cell and sets it in the output tray, forever.
 * The workpiece is one object (see cell.ts): while it is carried its transform is copied each frame from a marker on the real tool
 * group, so it follows the rendered end effector. Animation state lives in a plain runtime object (never React state) and is
 * advanced with the frame delta, so speed does not depend on frame rate.
 * Purely illustrative: no robot telemetry exists in the backend and nothing here is read from or written to a real machine.
 */
/** The object that holds the workpieces: its local frame is the cell's frame (robot-layout coordinates, see layout.ts). */
function productFrame(): THREE.Object3D | null {
  for (const id in sceneRefs.products) {
    const m = sceneRefs.products[id];
    if (m?.parent) return m.parent;
  }
  return null;
}

export function RobotArm() {
  const j = useRef<(THREE.Group | null)[]>([null, null, null, null, null, null]);
  const fingerL = useRef<THREE.Mesh>(null);
  const fingerR = useRef<THREE.Mesh>(null);
  const grip = useRef<THREE.Group>(null);
  const lamp = useRef<THREE.Mesh>(null);
  const lampGeo = useMemo(() => new THREE.SphereGeometry(0.06, 12, 12), []);
  const lampMat = useMemo(() => new THREE.MeshStandardMaterial({ color: LAMP.idle, emissive: LAMP.idle, emissiveIntensity: 0.9 }), []);
  useEffect(() => () => { lampMat.dispose(); lampGeo.dispose(); }, [lampMat, lampGeo]);

  useEffect(() => {
    sceneRefs.grip = grip.current;
    return () => { if (sceneRefs.grip === grip.current) sceneRefs.grip = null; };
  }, []);

  // read-only inspection hook for browser tests (same idea as window.__ctPerf): the gripper and every workpiece in world metres
  useEffect(() => {
    const w = window as unknown as { __ctRobot?: () => unknown };
    const v = new THREE.Vector3();
    w.__ctRobot = () => {
      sceneRefs.grip?.getWorldPosition(v);
      const gripWorld = v.toArray();
      return {
        joints: [...rt.joints], grip: rt.grip, holding: rt.holding, speed: rt.speed, label: rt.label, waiting: rt.waiting, seg: rt.seg, slot: rt.slot, cycles: rt.cycles,
        picked: cell.picked, placed: cell.placed, recycled: cell.recycled, lastGrabError: cell.lastGrabError, lastPlaceError: cell.lastPlaceError,
        gripWorld,
        lineMode: rt.line, waitFor: rt.waitFor, variant: rt.variant, binSlot: rt.binSlot, stage: stageOf(rt.seg), planLength: planOf(rt).length,
        line: { cnc: { ...line.cnc }, insp: { ...line.insp }, counts: { ...line.counts }, fault: line.fault, log: line.log.slice(-60) },
        stationError: { ...cell.stationError },
        products: cell.products.map((p) => { const m = sceneRefs.products[p.id]; const o = new THREE.Vector3(); m?.getWorldPosition(o); return { id: p.id, where: p.where, slot: p.slot, serial: p.serial, processed: p.processed, result: p.result, world: o.toArray(), visible: !!m?.visible }; }),
      };
    };
    return () => { delete w.__ctRobot; };
  }, []);

  const local = useRef({ resetTick: -1, lastLamp: "", started: false });
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), fq: new THREE.Quaternion() }), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05); // a background-tab gap must not make the arm jump
    const ui = useRobotStore.getState();
    const L = local.current;
    if (!L.started) {
      L.started = true;
      L.resetTick = ui.resetTick;
      beginCycle(rt, rt.seg);
    }
    if (L.resetTick !== ui.resetTick) {
      // Reset Position: smooth move home; a carried part goes back onto the belt
      L.resetTick = ui.resetTick;
      if (rt.line) { resetCell(); resetLine(); rt.variant = "pass"; rt.binSlot = 0; } else dropHeldOnBelt();
      rt.holding = false;
      rt.released = false;
      beginCycle(rt, lastSegmentOf(rt));
    }

    // visual interlock policy: simulated cell safety fault stops the arm; an active simulated machine fault restricts its speed
    const fault = useSimStore.getState().activeFaultKind;
    const policy: RobotPolicy = ui.safetyFault ? "stopped" : fault ? "restricted" : "normal";
    ui.setPolicy(policy);
    const target = ui.run === "paused" || policy === "stopped" ? 0 : policy === "restricted" ? 0.4 : 1;

    if (ui.mode === "auto") stepAuto(rt, dt, target, stationPart() !== null, rt.line ? lineGates() : undefined);
    else stepManual(rt, dt, ui.manualTarget as Joints, ui.manualGrip, target);
    stepBelt(dt, rt.speed);
    if (rt.line) stepLine(dt, rt.speed, fault ?? null);

    const joints = rt.joints;
    for (let i = 0; i < 6; i++) {
      const g = j.current[i];
      if (!g) continue;
      if (i === 0 || i === 3 || i === 5) g.rotation.y = joints[i]!;
      else g.rotation.z = joints[i]!;
    }
    const f = FINGER_CLOSED + FINGER_TRAVEL * rt.grip;
    if (fingerL.current) fingerL.current.position.x = -f;
    if (fingerR.current) fingerR.current.position.x = f;

    // part bookkeeping: events fire once, at the instant the gripper closes on / opens over a part (see flow.ts)
    const marker = grip.current;
    // the cell may sit inside a scaled / offset group (the immersive /twin scene): all station coordinates are in the frame that holds the
    // workpieces, so the tool position is converted into that frame (identity in the dashboard scene)
    const frame = productFrame();
    if (marker) {
      marker.getWorldPosition(tmp.p);
      if (frame) frame.worldToLocal(tmp.p);
    }
    handleEvents(rt, marker ? tmp.p : null);
    // a part left in the gripper by a mode change goes back to the belt
    if (!rt.holding && cell.products.some((p) => p.where === "gripper")) dropHeldOnBelt();
    // the carried part follows the real tool group
    const heldP = cell.products.find((p) => p.where === "gripper");
    const hm = heldP ? sceneRefs.products[heldP.id] : null;
    if (heldP && hm && marker) {
      marker.getWorldPosition(tmp.p);
      marker.getWorldQuaternion(tmp.q);
      if (frame) {
        frame.worldToLocal(tmp.p);
        frame.getWorldQuaternion(tmp.fq).invert();
        tmp.q.premultiply(tmp.fq);
      }
      hm.position.copy(tmp.p);
      hm.quaternion.copy(tmp.q);
      hm.scale.setScalar(PRODUCT_W);
    }

    // status shown in the panel: React state is touched only when it changes
    let status: RobotStatus = rt.label;
    if (policy === "stopped") status = "Safety stop";
    else if (ui.run === "paused") status = "Paused";
    else if (ui.mode === "manual") {
      let moving = false;
      for (let i = 0; i < 6; i++) if (Math.abs(ui.manualTarget[i]! - joints[i]!) > 0.01) moving = true;
      status = moving ? "Moving" : "Idle";
    }
    ui.setStatus(status);
    const key = policy === "stopped" ? "stopped" : ui.run === "paused" ? "paused" : policy === "restricted" ? "restricted" : status === "Idle" ? "idle" : "running";
    if (key !== L.lastLamp && lamp.current) {
      L.lastLamp = key;
      lampMat.color.set(LAMP[key]!);
      lampMat.emissive.set(LAMP[key]!);
    }
  });

  const setJ = (i: number) => (g: THREE.Group | null) => { j.current[i] = g; };
  const trayLen = TRAY_PITCH * (TRAY_SLOTS - 1) + 0.34;
  const trayCz = TRAY_Z0 + (TRAY_PITCH * (TRAY_SLOTS - 1)) / 2;
  return (
    <>
      <group ref={setJ(0)} userData={{ noBatch: true }}>
        <Cyl p={[0, 0.58, 0]} r={0.3} h={0.36} m={ORANGE} seg={24} />
        <Box p={[0.26, 0.6, 0]} s={[0.22, 0.3, 0.3]} m={DARK} />
        <group ref={setJ(1)} position={[0, 0.86, 0]}>
          <Cyl p={[0, 0, 0]} r={0.2} h={0.44} m={DARK} rot={[Math.PI / 2, 0, 0]} />
          <Cyl p={[0, 0, 0.26]} r={0.12} h={0.14} m={BLUE} rot={[Math.PI / 2, 0, 0]} seg={14} />
          <Box p={[0, 0.5, 0]} s={[0.26, 0.9, 0.26]} m={ORANGE} />
          <group ref={setJ(2)} position={[0, 1.0, 0]}>
            <Cyl p={[0, 0, 0]} r={0.17} h={0.36} m={DARK} rot={[Math.PI / 2, 0, 0]} />
            <Cyl p={[0, 0, -0.24]} r={0.1} h={0.12} m={BLUE} rot={[Math.PI / 2, 0, 0]} seg={14} />
            <Box p={[0, 0.4, 0]} s={[0.22, 0.7, 0.22]} m={ORANGE} />
            <group ref={setJ(3)} position={[0, 0.78, 0]}>
              <Cyl p={[0, 0, 0]} r={0.1} h={0.14} m={DARK} />
              <group ref={setJ(4)} position={[0, 0.12, 0]}>
                <Cyl p={[0, 0, 0]} r={0.09} h={0.2} m={ORANGE} rot={[Math.PI / 2, 0, 0]} />
                <group ref={setJ(5)}>
                  <Cyl p={[0, 0.14, 0]} r={0.07} h={0.12} m={DARK} />
                  <Box p={[0, 0.24, 0]} s={[0.26, 0.05, 0.12]} m={STEEL} />
                  {/* fingertips stop 0.01 above the underside of the part, so the gripper never touches the belt or tray */}
                  <mesh ref={fingerL} position={[-0.135, 0.32, 0]} castShadow>
                    <boxGeometry args={[0.03, 0.12, 0.09]} />
                    <meshStandardMaterial color={STEEL.color} metalness={STEEL.metalness} roughness={STEEL.roughness} />
                  </mesh>
                  <mesh ref={fingerR} position={[0.135, 0.32, 0]} castShadow>
                    <boxGeometry args={[0.03, 0.12, 0.09]} />
                    <meshStandardMaterial color={STEEL.color} metalness={STEEL.metalness} roughness={STEEL.roughness} />
                  </mesh>
                  {/* grip centre (TOOL = 0.33 along the tool axis): the carried part follows this */}
                  <group ref={grip} position={[0, 0.33, 0]} />
                </group>
              </group>
            </group>
          </group>
        </group>
      </group>
      {/* output tray inside the fence, east of the base: three slots in a row */}
      <Box p={[TRAY_X, TRAY_TOP / 2, trayCz]} s={[0.34, TRAY_TOP, trayLen]} m={STEEL} />
      {Array.from({ length: TRAY_SLOTS }, (_, k) => (
        <Box key={k} p={[TRAY_X, TRAY_TOP + 0.004, TRAY_Z0 + k * TRAY_PITCH]} s={[0.2, 0.008, 0.16]} m={DARK} shadow={false} />
      ))}
      {/* state lamp on the base */}
      <group userData={{ noBatch: true }}>
        <mesh ref={lamp} position={[-0.5, 0.2, 0.45]} geometry={lampGeo} material={lampMat} />
      </group>
    </>
  );
}
