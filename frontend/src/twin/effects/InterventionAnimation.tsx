import { useLabelFactor } from "../source";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import { labelOf, signedPct } from "../../lib/format";
import { draftActions, useInterventionStore } from "../../state/stores";
import { componentOfVariable } from "../componentMap";
import { reducedMotion } from "../parts";

/** Shows the proposed (predicted) parameter change at its component; only what the backend returned. */
export function InterventionAnimation() {
  const lf = useLabelFactor(4);
  const predicted = useInterventionStore((s) => s.predicted);
  const verified = useInterventionStore((s) => s.verified);
  const draft = useInterventionStore((s) => s.draft);
  const ring = useRef<THREE.Mesh>(null);
  const actions = predicted?.actions ?? draftActions(draft);
  useFrame(({ clock }) => {
    if (ring.current && !reducedMotion()) ring.current.scale.setScalar(1 + 0.08 * Math.sin(clock.elapsedTime * 3));
  });
  if (actions.length === 0) return null;
  const isVerified = !!verified && verified.causaltwin_prevented && !!predicted === false;
  return (
    <group>
      {actions.map((a) => {
        const c = componentOfVariable(a.var);
        if (!c) return null;
        const color = isVerified ? "#22C55E" : "#60A5FA";
        return (
          <group key={a.var} position={c.anchor}>
            <mesh ref={ring} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.28, 0.012, 8, 40]} />
              <meshBasicMaterial color={color} transparent opacity={0.85} />
            </mesh>
            <Html position={[0, 0.38, 0]} center distanceFactor={lf} zIndexRange={[12, 0]} style={{ pointerEvents: "none" }}>
              <div className="whitespace-nowrap rounded-lg border border-dashed border-predicted bg-surface/85 px-2 py-1 text-[11px] text-predicted shadow backdrop-blur-sm">
                {labelOf(a.var)} <span className="font-mono">{signedPct(a.delta_pct)}</span> · {predicted ? "Predicted" : "Draft"}
              </div>
            </Html>
          </group>
        );
      })}
    </group>
  );
}
