import { useFrame, useThree } from "@react-three/fiber";
import { Container, Root, Text } from "@react-three/uikit";
import { TeleportTarget, XRSpace, useXRControllerLocomotion, useXRInputSourceState } from "@react-three/xr";
import { useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { api } from "../lib/api";
import { fmtValue, labelOf, pct, VARIABLE_UNITS } from "../lib/format";
import type { WhatIfResult } from "../lib/types";
import { useGraphStore, useInterventionStore, useSimStore, useTwinStore } from "../state/stores";
import { COMPONENTS, type ComponentId } from "../twin/componentMap";
import { liveValues } from "../twin/source";
import { BAY } from "./FactoryBay";
import { MACHINE_SCALE } from "./World";

const C = { bg: "#111418", line: "#1E242C", text: "#E8ECF1", muted: "#8A94A3", cause: "#3CC4D6", danger: "#E5484D", ok: "#3DB36B", warn: "#D99A2B", accent: "#4C8DFF" };

function Card({ children, width = 420 }: { children: ReactNode; width?: number }) {
  return (
    <Root pixelSize={0.0022} sizeX={width} flexDirection="column" gap={10} padding={16} backgroundColor={C.bg} borderRadius={8} borderWidth={1} borderColor={C.line}>
      {children}
    </Root>
  );
}

function Row({ label, value, color = C.text }: { label: string; value: string; color?: string }) {
  return (
    <Container flexDirection="row" justifyContent="space-between" alignItems="center">
      <Text fontSize={15} color={C.muted}>{label}</Text>
      <Text fontSize={17} color={color} fontWeight="semi-bold">{value}</Text>
    </Container>
  );
}

function Button({ label, onClick, color = C.accent }: { label: string; onClick: () => void; color?: string }) {
  return (
    <Container onClick={onClick} cursor="pointer" backgroundColor={color} hover={{ backgroundColor: C.text }} borderRadius={6} paddingX={14} paddingY={10} justifyContent="center" alignItems="center" flexGrow={1}>
      <Text fontSize={16} color="#0A0C10" fontWeight="semi-bold">{label}</Text>
    </Container>
  );
}

function riskColor(r: number): string {
  return r >= 0.6 ? C.danger : r >= 0.3 ? C.warn : C.text;
}

/** Wrist panel on the left controller: risk, time to act, root cause. */
function WristPanel() {
  const left = useXRInputSourceState("controller", "left");
  const risk = useSimStore((s) => s.risk);
  const incident = useSimStore((s) => s.status?.incident ?? null);
  const cause = useGraphStore((s) => s.rootCauseVar);
  const rec = useInterventionStore((s) => s.recommendation);
  const verified = useInterventionStore((s) => s.verified);
  const minutes = rec?.timing?.latest_delay_minutes ?? null;
  const space = left?.inputSource.gripSpace;
  if (!space) return null;
  return (
    <XRSpace space={space}>
      <group position={[0.02, 0.06, 0.06]} rotation={[-1.2, 0, 0]}>
        <Card width={260}>
          <Row label="Failure risk" value={pct(risk)} color={riskColor(risk)} />
          <Row label="Root cause" value={cause ? labelOf(cause) : "none"} color={cause ? C.cause : C.muted} />
          <Row label="Time to act" value={incident ? (minutes === null ? "n/a" : minutes < 1 ? "now" : `${Math.round(minutes)} min`) : "n/a"} color={incident ? C.warn : C.muted} />
          {verified && <Row label="Verified" value={verified.causaltwin_prevented ? "prevented" : "not prevented"} color={verified.causaltwin_prevented ? C.ok : C.danger} />}
        </Card>
      </group>
    </XRSpace>
  );
}

/** Panel that appears beside the selected component and faces the user. */
function ComponentPanel() {
  const id = useTwinStore((s) => s.selectedComponent) as ComponentId | null;
  const group = useRef<THREE.Group>(null);
  const { camera } = useThree();
  const [, force] = useState(0);
  const graph = useGraphStore((s) => s.graph);
  useFrame((_, dt) => {
    group.current?.lookAt(camera.position.x, group.current.position.y, camera.position.z);
    if (Math.random() < dt * 2) force((n) => n + 1); // ~2 Hz refresh of live numbers
  });
  const comp = id && COMPONENTS[id] ? COMPONENTS[id] : null;
  if (!comp) return null;
  const a = comp.anchor;
  const pos: [number, number, number] = [a[0] * MACHINE_SCALE - 0.18, a[1] * MACHINE_SCALE + 0.85, a[2] * MACHINE_SCALE + 0.5];
  const vals = liveValues();
  const parents = (graph?.edges ?? []).filter((e) => !e.autocorrelation && comp.variables.includes(e.target)).slice(0, 2);
  const children = (graph?.edges ?? []).filter((e) => !e.autocorrelation && comp.variables.includes(e.source)).slice(0, 2);
  return (
    <group ref={group} position={pos}>
      <Card width={340}>
        <Text fontSize={20} color={C.text} fontWeight="semi-bold">{comp.label}</Text>
        {comp.variables.map((v) => (
          <Row key={v} label={labelOf(v)} value={vals?.[v] === undefined ? "n/a" : fmtValue(vals[v], VARIABLE_UNITS[v] ?? "")} />
        ))}
        {parents.length > 0 && <Text fontSize={13} color={C.muted}>{`from ${parents.map((e) => `${labelOf(e.source)} (t-${e.lag})`).join(", ")}`}</Text>}
        {children.length > 0 && <Text fontSize={13} color={C.muted}>{`drives ${children.map((e) => labelOf(e.target)).join(", ")}`}</Text>}
      </Card>
    </group>
  );
}

/** Control-desk console: Break the System, What-If steps, Run Simulation, Verify. */
function ControlConsole() {
  const rec = useInterventionStore((s) => s.recommendation);
  const top = rec?.result.recommendations[0];
  const variable = "coolant_pressure";
  const [delta, setDelta] = useState(5);
  const [out, setOut] = useState<string>("");
  const v = top?.actions[0]?.var ?? variable;
  const run = async (): Promise<void> => {
    setOut("running…");
    try {
      const r: WhatIfResult = await api.whatif([{ var: v, delta_pct: delta }]);
      setOut(`Predicted ${pct(r.baseline_risk.value)} → ${pct(r.risk.value)}`);
    } catch (e) {
      setOut((e as Error).message);
    }
  };
  const verify = async (): Promise<void> => {
    setOut("verifying…");
    try {
      const r = await api.verify(top?.rec_id ?? null);
      useInterventionStore.getState().setVerified(r);
      setOut(`Verified ${pct(r.causaltwin.failure_probability)} (${r.causaltwin_prevented ? "prevented" : "above target"})`);
    } catch (e) {
      setOut((e as Error).message);
    }
  };
  return (
    <group position={[-4.05, 1.32, 3.12]} rotation={[-0.35, 0.35, 0]}>
      <Card width={460}>
        <Text fontSize={20} color={C.text} fontWeight="semi-bold">Control desk</Text>
        <Row label="Variable" value={labelOf(v)} color={C.cause} />
        <Container flexDirection="row" alignItems="center" gap={8}>
          <Button label="−1%" onClick={() => setDelta((d) => Math.max(-20, d - 1))} color={C.muted} />
          <Text fontSize={22} color={C.text} fontWeight="semi-bold" flexGrow={1} textAlign="center">{`${delta > 0 ? "+" : ""}${delta}%`}</Text>
          <Button label="+1%" onClick={() => setDelta((d) => Math.min(20, d + 1))} color={C.muted} />
        </Container>
        <Container flexDirection="row" gap={8}>
          <Button label="Run simulation" onClick={() => void run()} />
          <Button label="Verify" onClick={() => void verify()} color={C.ok} />
        </Container>
        <Button label="Break the System" onClick={() => void api.fault("coolant_degradation", 0.8).catch(() => undefined)} color={C.danger} />
        {out !== "" && <Text fontSize={15} color={C.muted}>{out}</Text>}
        <Text fontSize={12} color={C.muted}>Values come from the live backend.</Text>
      </Card>
    </group>
  );
}

/** Head-locked dark ring that fades in while the user moves smoothly (comfort vignette). */
function ComfortVignette({ strength }: { strength: { current: number } }) {
  const mesh = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  const { camera } = useThree();
  useFrame(() => {
    if (!mesh.current || !mat.current) return;
    camera.getWorldPosition(mesh.current.position);
    camera.getWorldQuaternion(mesh.current.quaternion);
    mesh.current.translateZ(-0.12);
    mat.current.opacity = strength.current * 0.85;
    mesh.current.visible = strength.current > 0.02;
  });
  return (
    <mesh ref={mesh} renderOrder={999}>
      <ringGeometry args={[0.055, 0.2, 48]} />
      <meshBasicMaterial ref={mat} color="#000" transparent depthTest={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

/** Teleport floor, snap turn (30 degrees), optional smooth locomotion and the spatial UI. */
export function VRLayer({ origin, smooth }: { origin: React.RefObject<THREE.Group>; smooth: boolean }) {
  const strength = useRef(0);
  const leftCtl = useXRInputSourceState("controller", "left");
  useXRControllerLocomotion(origin, smooth ? { speed: 1.4 } : false, { type: "snap", degrees: 30 });
  useFrame((_, dt) => {
    const stick = leftCtl?.gamepad?.["xr-standard-thumbstick"];
    const mag = stick ? Math.hypot(stick.xAxis ?? 0, stick.yAxis ?? 0) : 0;
    const target = smooth && mag > 0.15 ? 1 : 0;
    strength.current = THREE.MathUtils.lerp(strength.current, target, Math.min(1, dt * 6));
  });
  return (
    <>
      <TeleportTarget
        onTeleport={(p) => {
          if (!origin.current) return;
          origin.current.position.set(THREE.MathUtils.clamp(p.x, -BAY.halfX + 0.6, BAY.halfX - 0.6), 0, THREE.MathUtils.clamp(p.z, -BAY.halfZ + 0.6, BAY.halfZ - 0.6));
        }}
      >
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
          <planeGeometry args={[BAY.halfX * 2, BAY.halfZ * 2]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      </TeleportTarget>
      <WristPanel />
      <ComponentPanel />
      <ControlConsole />
      <ComfortVignette strength={strength} />
    </>
  );
}
