import { liveValues } from "../source";
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import { Interactive, Outline, PartMaterial, reducedMotion } from "../parts";
import { useVisual } from "../useVisual";

/** Rotating shaft + coupling, and the two bearing housings that shake with the vibration signal. */
export function BearingAssembly() {
  const bearings = useVisual("bearings");
  const shaftVis = useVisual("shaft");
  const shaft = useRef<THREE.Group>(null);
  const front = useRef<THREE.Group>(null);
  const rear = useRef<THREE.Group>(null);

  useFrame((state, dt) => {
    const v = liveValues();
    if (shaft.current && !reducedMotion()) shaft.current.rotation.x += dt * ((v?.rpm ?? 0) / 1500) * 9;
    // bearing jitter amplitude is capped so the machine never looks cartoonish
    const amp = reducedMotion() ? 0 : Math.min(0.012, ((v?.vibration ?? 0) / 4.5) * 0.012);
    const t = state.clock.elapsedTime;
    for (const [g, ph] of [[front.current, 0], [rear.current, 1.7]] as const) {
      if (!g) continue;
      g.position.y = amp * Math.sin(t * 61 + ph);
      g.position.z = amp * 0.7 * Math.sin(t * 47 + ph * 2);
    }
  });

  return (
    <>
      <Interactive id="shaft">
        <group ref={shaft} position={[0.25, 0.75, 0]}>
          <mesh name="shaft" rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.09, 0.09, 2.0, 32]} />
            <PartMaterial kind="steel" vis={shaftVis} />
            <Outline vis={shaftVis} />
          </mesh>
          <mesh name="coupling" position={[0.15, 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.2, 0.2, 0.28, 32]} />
            <PartMaterial kind="steel" vis={shaftVis} />
          </mesh>
          {/* key slot marker so the rotation is visible */}
          <mesh position={[-0.55, 0.1, 0]}>
            <boxGeometry args={[0.2, 0.03, 0.03]} />
            <meshStandardMaterial color="#d7dde5" metalness={0.5} roughness={0.4} />
          </mesh>
        </group>
      </Interactive>

      <Interactive id="bearings">
        {(
          [
            ["bearing-front", -0.25, front],
            ["bearing-rear", 0.8, rear],
          ] as const
        ).map(([name, x, ref]) => (
          <group key={name} ref={ref}>
            <mesh name={name} position={[x, 0.46, 0]} castShadow>
              <boxGeometry args={[0.34, 0.52, 0.5]} />
              <PartMaterial kind="housing" vis={bearings} />
              <Outline vis={bearings} />
            </mesh>
            <mesh position={[x, 0.75, 0]} rotation={[0, 0, Math.PI / 2]}>
              <torusGeometry args={[0.15, 0.04, 12, 28]} />
              <PartMaterial kind="steel" vis={bearings} />
            </mesh>
            {[-0.17, 0.17].map((dz) => (
              <mesh key={dz} position={[x, 0.74, dz * 1.3]}>
                <cylinderGeometry args={[0.025, 0.025, 0.06, 8]} />
                <meshStandardMaterial color="#9aa3af" metalness={0.9} roughness={0.35} />
              </mesh>
            ))}
          </group>
        ))}
      </Interactive>
    </>
  );
}
