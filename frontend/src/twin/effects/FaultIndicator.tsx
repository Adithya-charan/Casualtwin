import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import { useGraphStore, useSimStore } from "../../state/stores";
import { componentOfVariable } from "../componentMap";
import { reducedMotion } from "../parts";

/** Floor ring under the component that the post-mortem blames; pulses while the fault is active. */
export function FaultIndicator() {
  const cause = useGraphStore((s) => s.rootCauseVar);
  const active = useSimStore((s) => s.activeFaultKind !== null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (mat.current) mat.current.opacity = reducedMotion() ? 0.6 : 0.35 + 0.35 * Math.sin(clock.elapsedTime * 3);
  });
  const comp = cause ? componentOfVariable(cause) : undefined;
  if (!comp || !active) return null;
  return (
    <mesh position={[comp.anchor[0], 0.02, comp.anchor[2]]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.55, 0.62, 48]} />
      <meshBasicMaterial ref={mat} color="#22D3EE" transparent opacity={0.6} />
    </mesh>
  );
}
