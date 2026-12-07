import { ContactShadows, Environment, Lightformer } from "@react-three/drei";
import { safeEvents } from "../lib/safeEvents";
import { Canvas, useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import { useFleetStore } from "../state/fleet";
import { useTwinStore } from "../state/stores";
import { MachineCameraControls } from "./controls/MachineCameraControls";
import { ContextScene } from "./context/ContextScene";
import { FactoryShell } from "./context/FactoryShell";
import { FleetPods } from "./FleetPods";
import { IndustrialMachine } from "./IndustrialMachine";
import { PerfProbe } from "./PerfProbe";

/** Measures frame rate; if it stays under 25 FPS for 5 s the 2D schematic is offered. */
function FpsWatch() {
  const setLow = useTwinStore((s) => s.setLowFps);
  const setLowQuality = useTwinStore((s) => s.setLowQuality);
  const acc = useRef({ frames: 0, since: performance.now(), lowSince: 0 });
  useFrame(() => {
    const a = acc.current;
    a.frames += 1;
    const now = performance.now();
    if (now - a.since >= 1000) {
      const fps = (a.frames * 1000) / (now - a.since);
      a.frames = 0;
      a.since = now;
      if (fps < 25) {
        a.lowSince = a.lowSince || now;
        // first step: drop shadows and pixel density automatically; if still slow, offer the 2D schematic
        if (now - a.lowSince > 3000 && !useTwinStore.getState().lowQuality) setLowQuality(true);
        if (now - a.lowSince > 9000) setLow(true);
      } else {
        a.lowSince = 0;
        setLow(false);
      }
    }
  });
  return null;
}

/** Static scene: refresh the shadow map only every 8th frame instead of every frame. */
function ShadowThrottle() {
  const n = useRef(0);
  useFrame(({ gl }) => {
    gl.shadowMap.autoUpdate = false;
    n.current = (n.current + 1) % 8;
    if (n.current === 0) gl.shadowMap.needsUpdate = true;
  });
  return null;
}

function Lights() {
  return (
    <>
      <ambientLight intensity={0.95} />
      <hemisphereLight args={["#bcd0e8", "#1a2028", 0.5]} />
      <directionalLight
        position={[9, 18, 10]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[1536, 1536]}
        shadow-camera-left={-17}
        shadow-camera-right={17}
        shadow-camera-top={13}
        shadow-camera-bottom={-13}
        shadow-camera-near={1}
        shadow-camera-far={50}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-4, 3, -3]} intensity={0.5} color="#8fb4ff" />
      <directionalLight position={[0, 2, -6]} intensity={0.6} color="#a5f3fc" />
      {/* procedural studio environment: no HDR download, works offline */}
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={4} position={[0, 5, 0]} scale={[8, 4, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={2.4} position={[-5, 2, 2]} scale={[4, 3, 1]} rotation-y={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.8} position={[5, 1.5, -2]} scale={[4, 3, 1]} rotation-y={-Math.PI / 2} />
      </Environment>
    </>
  );
}

function Floor() {
  return (
    <>
      {/* ground outside the building */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, 0]} receiveShadow>
        <planeGeometry args={[90, 90]} />
        <meshStandardMaterial color="#0c1016" roughness={0.95} metalness={0.05} />
      </mesh>
      {/* contact shadows are baked once */}
      <ContactShadows position={[0, 0.012, 0]} opacity={0.5} scale={34} blur={2.4} far={4} frames={1} />
    </>
  );
}

export default function FactoryScene({ resetKey = 0 }: { resetKey?: number }) {
  const setSelected = useTwinStore((s) => s.setSelected);
  const lowQuality = useTwinStore((s) => s.lowQuality);
  const [ready, setReady] = useState(false);
  useEffect(() => () => void (document.body.style.cursor = ""), []);
  return (
    <Canvas
      events={safeEvents}
      key={lowQuality ? "lq" : "hq"}
      shadows={!lowQuality}
      dpr={lowQuality ? 1 : [1, 1.5]}
      camera={{ position: [21, 15, 24.5], fov: 38, near: 0.1, far: 120 }}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      onPointerMissed={() => { setSelected(null); useFleetStore.getState().select(null); }}
      onCreated={() => setReady(true)}
      data-ready={ready}
      aria-label="3D digital twin of the machine"
    >
      <color attach="background" args={["#10151C"]} />
      <fog attach="fog" args={["#10151C", 45, 110]} />
      <Lights />
      <Floor />
      <FactoryShell />
      <IndustrialMachine />
      <ContextScene />
      <FleetPods />
      <MachineCameraControls resetKey={resetKey} />
      <FpsWatch />
      <PerfProbe />
      {!lowQuality && <ShadowThrottle />}
    </Canvas>
  );
}
