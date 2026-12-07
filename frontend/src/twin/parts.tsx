import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { useTwinStore } from "../state/stores";
import { EXPLODE_OFFSETS, fx } from "./source";
import type { ComponentId } from "./componentMap";
import type { Visual } from "./useVisual";

export const reducedMotion = (): boolean =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Pointer handling shared by every selectable assembly (hover, click-to-inspect, double-click focus). */
export function Interactive({ id, children, position, rotation }: {
  id: ComponentId;
  children: ReactNode;
  position?: [number, number, number];
  rotation?: [number, number, number];
}) {
  const setHovered = useTwinStore((s) => s.setHovered);
  const setSelected = useTwinStore((s) => s.setSelected);
  const setCamera = useTwinStore((s) => s.setCamera);
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const o = EXPLODE_OFFSETS[id] ?? [0, 0, 0];
    const p = position ?? [0, 0, 0];
    g.position.set(p[0] + o[0] * fx.explode, p[1] + o[1] * fx.explode, p[2] + o[2] * fx.explode);
  });
  return (
    <group
      ref={ref}
      position={position}
      rotation={rotation}
      userData={{ component: id }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(id);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHovered(null);
        document.body.style.cursor = "";
      }}
      onClick={(e) => {
        e.stopPropagation();
        setSelected(id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setSelected(id);
        setCamera(id === "motor" || id === "junction" || id === "shaft" ? "motor" : id === "cooling" || id === "pipes" ? "cooling" : id === "bearings" ? "bearing" : "full");
      }}
    >
      {children}
    </group>
  );
}

type Kind = "steel" | "housing" | "copper" | "rubber";

const BASE: Record<Kind, { color: string; metalness: number; roughness: number }> = {
  steel: { color: "#a4acb5", metalness: 0.9, roughness: 0.35 },
  housing: { color: "#4a5058", metalness: 0.35, roughness: 0.55 },
  copper: { color: "#8b6b52", metalness: 0.8, roughness: 0.38 },
  rubber: { color: "#15181d", metalness: 0.05, roughness: 0.9 },
};

/** PBR material with the health-state tint of DESIGN.md §5.2. */
export function PartMaterial({ kind, vis, heatRef }: { kind: Kind; vis: Visual; heatRef?: { current: number } }) {
  const ref = useRef<THREE.MeshStandardMaterial>(null);
  const b = BASE[kind];
  const base = useMemo(() => new THREE.Color(b.color), [b.color]);
  const target = useMemo(() => new THREE.Color(), []);
  const hot = useMemo(() => new THREE.Color("#F59E0B"), []);
  const fault = useMemo(() => new THREE.Color("#EF4444"), []);
  const none = useMemo(() => new THREE.Color("#000000"), []);
  const glow = useMemo(() => new THREE.Color(), []);
  useFrame((_, dt) => {
    const m = ref.current;
    if (!m) return;
    const warm = Math.max(vis.faultTint * 0.6, heatRef?.current ?? 0);
    target.copy(base);
    if (warm > 0) target.lerp(vis.faultTint > 0.5 ? fault : hot, Math.min(0.55, warm));
    m.color.lerp(target, Math.min(1, dt * 4)); // blend over ~300-600 ms, never snap
    m.emissive.lerp(vis.emissive ? glow.set(vis.emissive) : none, Math.min(1, dt * 4));
    const pulse = vis.pulse && !reducedMotion() ? 0.5 + 0.5 * Math.sin((performance.now() / 1500) * Math.PI * 2) : 1;
    m.emissiveIntensity = vis.emissiveIntensity * pulse;
    const ghost = kind !== "steel" && kind !== "rubber" ? fx.xray : fx.xray * 0.35;
    m.transparent = ghost > 0.01;
    m.opacity = 1 - 0.82 * ghost;
    m.depthWrite = ghost < 0.3;
  });
  return <meshStandardMaterial ref={ref} color={b.color} metalness={b.metalness} roughness={b.roughness} />;
}

/** Thin outline of the parent mesh (solid, dashed for predicted, pulsing for the failure target). */
export function Outline({ vis }: { vis: Visual }) {
  const ref = useRef<THREE.LineSegments>(null);
  const empty = useMemo(() => new THREE.BufferGeometry(), []);
  const color = vis.outline;
  const material = useMemo(
    () =>
      vis.dashed
        ? new THREE.LineDashedMaterial({ color: color ?? "#fff", dashSize: 0.07, gapSize: 0.05, transparent: true })
        : new THREE.LineBasicMaterial({ color: color ?? "#fff", transparent: true }),
    [color, vis.dashed],
  );
  useLayoutEffect(() => {
    const line = ref.current;
    const parent = line?.parent as THREE.Mesh | null | undefined;
    if (!line || !parent?.geometry) return;
    line.geometry.dispose();
    line.geometry = new THREE.EdgesGeometry(parent.geometry, 28);
    if (vis.dashed) line.computeLineDistances();
  }, [vis.dashed, color]);
  useFrame(() => {
    material.opacity = vis.pulse && !reducedMotion() ? 0.45 + 0.55 * (0.5 + 0.5 * Math.sin((performance.now() / 1500) * Math.PI * 2)) : 1;
  });
  if (!color) return null;
  return <lineSegments ref={ref} material={material} geometry={empty} />;
}
