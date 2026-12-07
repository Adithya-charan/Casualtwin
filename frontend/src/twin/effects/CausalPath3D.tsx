import { useLabelFactor } from "../source";
import { Html, Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { labelOf } from "../../lib/format";
import { edgeId, useGraphStore } from "../../state/stores";
import type { GraphEdge } from "../../lib/types";
import { componentOfVariable } from "../componentMap";
import { reducedMotion } from "../parts";

function Hop({ edge, from, to, color }: { edge: GraphEdge; from: THREE.Vector3; to: THREE.Vector3; color: string }) {
  const lf = useLabelFactor(4);
  const line = useRef<{ material: { dashOffset: number } } | null>(null);
  const points = useMemo(() => {
    const mid = from.clone().lerp(to, 0.5);
    mid.y += 0.45 + from.distanceTo(to) * 0.12;
    return new THREE.QuadraticBezierCurve3(from, mid, to).getPoints(36);
  }, [from, to]);
  useFrame((_, dt) => {
    const m = line.current?.material;
    if (m && !reducedMotion()) m.dashOffset -= dt * 0.6; // flows in the causal direction
  });
  const mid = points[Math.floor(points.length / 2)] ?? from;
  return (
    <>
      <Line
        ref={line as never}
        points={points}
        color={color}
        lineWidth={1.5 + Math.min(4, Math.abs(edge.strength) * 14)}
        dashed
        dashSize={0.12}
        gapSize={0.08}
        transparent
        opacity={0.35 + 0.6 * edge.confidence}
      />
      <Html position={mid} center distanceFactor={lf} zIndexRange={[15, 0]}>
        <button
          type="button"
          onClick={() => useGraphStore.getState().selectEdge(edgeId(edge))}
          className="whitespace-nowrap rounded-full border border-cause/50 bg-surface/85 px-2 py-0.5 font-mono text-[10px] text-cause shadow backdrop-blur-sm hover:bg-surface2"
          title={`${labelOf(edge.source)} → ${labelOf(edge.target)} · lag ${edge.lag}`}
        >
          {edge.strength >= 0 ? "+" : "−"}
          {Math.abs(edge.strength).toFixed(2)} · {Math.round(edge.confidence * 100)}% · t−{edge.lag}
        </button>
      </Html>
    </>
  );
}

/** Animated tube/line through the components of the discovered root-cause chain (never toward symptoms). */
export function CausalPath3D() {
  const path = useGraphStore((s) => s.rootCausePath);
  return (
    <group>
      {path.map((e) => {
        const a = componentOfVariable(e.source);
        const b = componentOfVariable(e.target);
        if (!a || !b || a.id === b.id) return null;
        return (
          <Hop
            key={edgeId(e)}
            edge={e}
            from={new THREE.Vector3(...a.anchor)}
            to={new THREE.Vector3(...b.anchor)}
            color={e.strength >= 0 ? "#38BDF8" : "#FB923C"}
          />
        );
      })}
    </group>
  );
}
