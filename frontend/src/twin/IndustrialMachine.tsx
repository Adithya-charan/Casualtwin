import { liveValues } from "./source";
import { Instance, Instances } from "@react-three/drei";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { BearingAssembly } from "./assemblies/BearingAssembly";
import { CoolingSystem } from "./assemblies/CoolingSystem";
import { MotorAssembly } from "./assemblies/MotorAssembly";
import { SENSORS } from "./componentMap";
import { CausalPath3D } from "./effects/CausalPath3D";
import { FaultIndicator } from "./effects/FaultIndicator";
import { InterventionAnimation } from "./effects/InterventionAnimation";
import { SensorMarker } from "./indicators/SensorMarker";
import { Interactive, Outline, PartMaterial } from "./parts";
import { useVisual } from "./useVisual";

const BOLTS: [number, number, number][] = [-2.5, -1.2, 0.1, 1.4, 2.4].flatMap((x) =>
  ([-0.72, 0.72] as const).map((z) => [x, 0.27, z] as [number, number, number]),
);

/** Driven unit (pump head) + base frame. Its shell warms with the temperature signal. */
function HousingAndBase() {
  const vis = useVisual("housing");
  const heat = useRef(0);
  useFrame((_, dt) => {
    const t = liveValues()?.temperature ?? 60;
    heat.current = THREE.MathUtils.lerp(heat.current, THREE.MathUtils.clamp((t - 65) / 30, 0, 0.6), Math.min(1, dt * 2));
  });
  return (
    <Interactive id="housing">
      <mesh name="base" position={[-0.4, 0.1, 0]} receiveShadow castShadow>
        <boxGeometry args={[6.0, 0.2, 1.7]} />
        <PartMaterial kind="housing" vis={vis} />
        <Outline vis={vis} />
      </mesh>
      <group>
        <mesh name="housing" position={[1.55, 0.75, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.55, 0.55, 0.9, 40]} />
          <PartMaterial kind="housing" vis={vis} heatRef={heat} />
          <Outline vis={vis} />
        </mesh>
      </group>
      <mesh position={[1.55, 1.35, 0]} castShadow>
        <cylinderGeometry args={[0.22, 0.3, 0.35, 28]} />
        <PartMaterial kind="steel" vis={vis} />
      </mesh>
      <mesh position={[2.2, 0.75, 0]} rotation={[0, 0, Math.PI / 2]}>
        <torusGeometry args={[0.3, 0.05, 12, 32]} />
        <PartMaterial kind="steel" vis={vis} />
      </mesh>
      <Instances limit={BOLTS.length}>
        <cylinderGeometry args={[0.04, 0.04, 0.05, 6]} />
        <meshStandardMaterial color="#9aa3af" metalness={0.9} roughness={0.35} />
        {BOLTS.map((p) => (
          <Instance key={p.join(",")} position={p} />
        ))}
      </Instances>
    </Interactive>
  );
}

/** The whole machine: motor, shaft+bearings, driven unit, cooling loop, probes and overlays. */
export function IndustrialMachine() {
  return (
    <group position={[0, 0, 0]}>
      <HousingAndBase />
      <MotorAssembly />
      <BearingAssembly />
      <CoolingSystem />
      {SENSORS.map((s) => (
        <SensorMarker key={s.variable} sensor={s} />
      ))}
      <CausalPath3D />
      <FaultIndicator />
      <InterventionAnimation />
    </group>
  );
}
