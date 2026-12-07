import { liveValues } from "../source";
import { useFrame } from "@react-three/fiber";
import { Instance, Instances } from "@react-three/drei";
import { useRef } from "react";
import * as THREE from "three";
import { useSimStore } from "../../state/stores";
import { Interactive, Outline, PartMaterial, reducedMotion } from "../parts";
import { useVisual } from "../useVisual";

const FIN_X = Array.from({ length: 9 }, (_, i) => -1.85 + i * 0.12);

/** Electric motor: lathe-style body with cooling fins, fan cover, terminal box and failure beacon. */
export function MotorAssembly() {
  const vis = useVisual("motor");
  const junction = useVisual("junction");
  const fan = useRef<THREE.Mesh>(null);
  const led = useRef<THREE.MeshStandardMaterial>(null);
  const beacon = useRef<THREE.MeshStandardMaterial>(null);

  useFrame((_, dt) => {
    const v = liveValues();
    const rpm = v?.rpm ?? 0;
    if (fan.current && !reducedMotion()) fan.current.rotation.x += dt * (rpm / 1500) * 9;
    if (led.current) {
      const current = v?.motor_current ?? 50;
      const hot = THREE.MathUtils.clamp((current - 50) / 20, 0, 1);
      led.current.emissive.lerp(new THREE.Color().setHSL(0.38 - 0.38 * hot, 0.9, 0.5), Math.min(1, dt * 4));
    }
    if (beacon.current) {
      const risk = liveValues()?.failure_prob ?? useSimStore.getState().risk;
      const c = new THREE.Color(risk < 0.3 ? "#22C55E" : risk < 0.6 ? "#F59E0B" : "#EF4444");
      beacon.current.emissive.lerp(c, Math.min(1, dt * 3));
      const blink = risk >= 0.6 && !reducedMotion() ? 0.5 + 0.5 * Math.sin(performance.now() / 260) : 1;
      beacon.current.emissiveIntensity = (0.4 + 0.9 * risk) * blink;
    }
  });

  return (
    <>
      <Interactive id="motor">
        <mesh name="motor-body" position={[-1.35, 0.75, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.5, 0.5, 1.4, 48]} />
          <PartMaterial kind="housing" vis={vis} />
          <Outline vis={vis} />
        </mesh>
        <Instances limit={FIN_X.length} castShadow>
          <torusGeometry args={[0.52, 0.035, 8, 40]} />
          <meshStandardMaterial color="#394559" metalness={0.5} roughness={0.5} />
          {FIN_X.map((x) => (
            <Instance key={x} position={[x + 0.45, 0.75, 0]} rotation={[0, Math.PI / 2, 0]} />
          ))}
        </Instances>
        <mesh name="motor-cap" position={[-2.1, 0.75, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.46, 0.5, 0.18, 40]} />
          <PartMaterial kind="steel" vis={vis} />
        </mesh>
        {/* fan cover with spinning impeller: rotation speed follows rpm */}
        <mesh position={[-2.28, 0.75, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.43, 0.43, 0.12, 32, 1, true]} />
          <meshStandardMaterial color="#1b2330" metalness={0.6} roughness={0.5} side={THREE.DoubleSide} wireframe />
        </mesh>
        <mesh ref={fan} position={[-2.2, 0.75, 0]}>
          <boxGeometry args={[0.02, 0.7, 0.07]} />
          <meshStandardMaterial color="#8d97a5" metalness={0.8} roughness={0.4} />
        </mesh>
        <mesh position={[-1.35, 0.1, 0.0]}>
          <boxGeometry args={[1.5, 0.12, 0.9]} />
          <meshStandardMaterial color="#202a38" metalness={0.3} roughness={0.7} />
        </mesh>
      </Interactive>

      <Interactive id="junction">
        <mesh name="junction-box" position={[-1.35, 1.38, 0.1]} castShadow>
          <boxGeometry args={[0.45, 0.22, 0.36]} />
          <PartMaterial kind="housing" vis={junction} />
          <Outline vis={junction} />
        </mesh>
        {/* motor-current indicator on the junction box */}
        <mesh position={[-1.2, 1.5, 0.28]}>
          <sphereGeometry args={[0.035, 16, 16]} />
          <meshStandardMaterial ref={led} color="#0a3" emissive="#22c55e" emissiveIntensity={1.4} />
        </mesh>
        {/* failure beacon: colour follows backend failure probability */}
        <mesh position={[-1.55, 1.7, 0.1]}>
          <cylinderGeometry args={[0.02, 0.02, 0.3, 12]} />
          <meshStandardMaterial color="#6b7280" metalness={0.9} roughness={0.3} />
        </mesh>
        <mesh name="beacon" position={[-1.55, 1.93, 0.1]}>
          <cylinderGeometry args={[0.07, 0.07, 0.16, 20]} />
          <meshStandardMaterial ref={beacon} color="#222" emissive="#22C55E" emissiveIntensity={0.6} transparent opacity={0.92} />
          <Outline vis={junction} />
        </mesh>
      </Interactive>
    </>
  );
}
