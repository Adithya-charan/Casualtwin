import { liveValues } from "../source";
import { Instance, Instances } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { Interactive, Outline, PartMaterial, reducedMotion } from "../parts";
import { useVisual } from "../useVisual";

const FINS = Array.from({ length: 16 }, (_, i) => -0.72 + i * 0.096);

function stripeTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 8;
  const g = c.getContext("2d");
  if (g) {
    g.fillStyle = "#0e5f73";
    g.fillRect(0, 0, 128, 8);
    g.fillStyle = "#38d6f0";
    g.fillRect(0, 0, 42, 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 1);
  return t;
}

/** One transparent pipe with coolant inside; the flow texture scrolls at a speed set by coolant_flow. */
export function CoolantPipe({ points, name, texture }: { points: [number, number, number][]; name: string; texture: THREE.CanvasTexture }) {
  const curve = useMemo(() => new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.2), [points]);
  const vis = useVisual("pipes");
  return (
    <Interactive id="pipes">
      <mesh name={name} castShadow>
        <tubeGeometry args={[curve, 48, 0.085, 16, false]} />
        <meshPhysicalMaterial color="#cfe9f2" transparent opacity={0.28} roughness={0.05} metalness={0} />
        <Outline vis={vis} />
      </mesh>
      <mesh>
        <tubeGeometry args={[curve, 48, 0.062, 12, false]} />
        <meshStandardMaterial map={texture} color="#ffffff" emissive="#0b6e86" emissiveIntensity={0.35} />
      </mesh>
    </Interactive>
  );
}

/** Heat exchanger (radiator + pump), connecting pipes and the inline pressure gauge. */
export function CoolingSystem() {
  const vis = useVisual("cooling");
  const texture = useMemo(stripeTexture, []);
  const needle = useRef<THREE.Mesh>(null);

  useFrame((_, dt) => {
    const v = liveValues();
    if (!reducedMotion()) texture.offset.x -= dt * 0.9 * ((v?.coolant_flow ?? 0) / 12);
    if (needle.current) {
      const target = -2.2 + THREE.MathUtils.clamp(((v?.coolant_pressure ?? 4) - 2) / 4, 0, 1) * 2.8;
      needle.current.rotation.z = THREE.MathUtils.lerp(needle.current.rotation.z, target, Math.min(1, dt * 5));
    }
  });

  return (
    <>
      <Interactive id="cooling">
        <mesh name="radiator" position={[-0.2, 0.85, -1.6]} castShadow>
          <boxGeometry args={[1.7, 1.0, 0.28]} />
          <PartMaterial kind="housing" vis={vis} />
          <Outline vis={vis} />
        </mesh>
        <Instances limit={FINS.length}>
          <boxGeometry args={[0.025, 0.9, 0.34]} />
          <meshStandardMaterial color="#8f9aa8" metalness={0.8} roughness={0.45} />
          {FINS.map((x) => (
            <Instance key={x} position={[x - 0.2 + 0.1, 0.85, -1.6]} />
          ))}
        </Instances>
        <mesh name="pump" position={[-1.25, 0.45, -1.35]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.2, 0.2, 0.36, 28]} />
          <PartMaterial kind="steel" vis={vis} />
        </mesh>
        {/* inline pressure gauge */}
        <group position={[-0.55, 0.98, -0.97]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.11, 0.11, 0.05, 28]} />
            <meshStandardMaterial color="#e8edf2" metalness={0.2} roughness={0.5} />
          </mesh>
          <mesh ref={needle} position={[0, 0.03, 0.001]} rotation={[0, 0, -1]}>
            <boxGeometry args={[0.01, 0.08, 0.01]} />
            <meshStandardMaterial color="#e11d48" />
          </mesh>
          <mesh position={[0, -0.15, 0]}>
            <cylinderGeometry args={[0.025, 0.025, 0.2, 10]} />
            <meshStandardMaterial color="#9aa3af" metalness={0.9} roughness={0.3} />
          </mesh>
        </group>
      </Interactive>
      <CoolantPipe
        name="pipe-a"
        texture={texture}
        points={[[-0.95, 0.5, -1.55], [-1.2, 0.5, -1.0], [-1.35, 0.5, -0.55]]}
      />
      <CoolantPipe
        name="pipe-b"
        texture={texture}
        points={[[0.65, 0.5, -1.55], [1.2, 0.5, -1.0], [1.5, 0.55, -0.55]]}
      />
    </>
  );
}
