import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { lodStats, zoneStats } from "../../state/perf";

// Shared procedural-model kit. Geometries and materials are cached and reused, so a scene with
// hundreds of parts holds only a few dozen GPU buffers/materials (important on a 6 GB laptop GPU).

export interface MatDef {
  color: string;
  metalness: number;
  roughness: number;
}

export const STEEL: MatDef = { color: "#8e98a4", metalness: 0.85, roughness: 0.4 };
export const STAINLESS: MatDef = { color: "#b9c1ca", metalness: 0.9, roughness: 0.3 };
export const PAINT: MatDef = { color: "#3a4047", metalness: 0.35, roughness: 0.6 };
export const PAINT_LIGHT: MatDef = { color: "#5d6671", metalness: 0.35, roughness: 0.55 };
export const DARK: MatDef = { color: "#1b1f25", metalness: 0.3, roughness: 0.7 };
export const RUBBER: MatDef = { color: "#121417", metalness: 0.05, roughness: 0.95 };
export const ORANGE: MatDef = { color: "#d9772b", metalness: 0.4, roughness: 0.5 };
export const GOLD: MatDef = { color: "#e0b22a", metalness: 0.2, roughness: 0.6 };
export const BLUE: MatDef = { color: "#2c5b8a", metalness: 0.5, roughness: 0.5 };
export const GREEN: MatDef = { color: "#2f6f5e", metalness: 0.5, roughness: 0.5 };
export const RED: MatDef = { color: "#b3302f", metalness: 0.4, roughness: 0.5 };
export const GREY: MatDef = { color: "#4b5560", metalness: 0.4, roughness: 0.55 };
export const CONCRETE: MatDef = { color: "#2b323b", metalness: 0.05, roughness: 0.9 };
export const CRATE: MatDef = { color: "#9a7b4f", metalness: 0.0, roughness: 0.85 };

type Vec3 = [number, number, number];

const geos = new Map<string, THREE.BufferGeometry>();
const mats = new Map<string, THREE.Material>();

const geo = (key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry => {
  let g = geos.get(key);
  if (!g) {
    g = make();
    geos.set(key, g);
  }
  return g;
};

const r2 = (n: number): number => Math.round(n * 1000) / 1000;

export const boxGeo = (w: number, h: number, d: number): THREE.BufferGeometry => geo(`b${r2(w)},${r2(h)},${r2(d)}`, () => new THREE.BoxGeometry(w, h, d));
export const cylGeo = (r: number, h: number, seg = 20): THREE.BufferGeometry => geo(`c${r2(r)},${r2(h)},${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg));
export const torusGeo = (r: number, t: number): THREE.BufferGeometry => geo(`t${r2(r)},${r2(t)}`, () => new THREE.TorusGeometry(r, t, 8, 20));

export function getMat(m: MatDef, extra?: { emissive?: string; emissiveIntensity?: number; transparent?: boolean; opacity?: number }): THREE.Material {
  const key = `${m.color}|${m.metalness}|${m.roughness}|${extra ? JSON.stringify(extra) : ""}`;
  let mat = mats.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color: m.color, metalness: m.metalness, roughness: m.roughness, ...extra, depthWrite: extra?.transparent ? false : true });
    mats.set(key, mat);
  }
  return mat;
}

type Extra = Parameters<typeof getMat>[1];

export function Box({ p, s, m, rot, extra, shadow }: { p: Vec3; s: Vec3; m: MatDef; rot?: Vec3; extra?: Extra; shadow?: boolean }) {
  return <mesh position={p} rotation={rot} geometry={boxGeo(...s)} material={getMat(m, extra)} castShadow={shadow ?? Math.max(...s) >= 0.7} receiveShadow={Math.max(...s) >= 0.7} userData={{ detail: Math.max(...s) < 0.3 }} />;
}

export function Cyl({ p, r, h, m, rot, seg = 20, extra, shadow }: { p: Vec3; r: number; h: number; m: MatDef; rot?: Vec3; seg?: number; extra?: Extra; shadow?: boolean }) {
  return <mesh position={p} rotation={rot} geometry={cylGeo(r, h, seg)} material={getMat(m, extra)} castShadow={shadow ?? Math.max(r * 2, h) >= 0.7} userData={{ detail: Math.max(r * 2, h) < 0.3 }} />;
}

/** Pipe / tube / duct between two points. */
export function Pipe({ a, b, r = 0.06, m = STEEL, seg = 10 }: { a: Vec3; b: Vec3; r?: number; m?: MatDef; seg?: number }) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return <mesh position={mid} quaternion={q} geometry={cylGeo(r, len, seg)} material={getMat(m)} castShadow={len > 1.5 && r >= 0.08} userData={{ detail: r < 0.05 && len < 1.2 }} />;
}

/** Hand-wheel / valve wheel. */
export function Valve({ p, m = RED }: { p: Vec3; m?: MatDef }) {
  return (
    <group position={p}>
      <Cyl p={[0, 0, 0]} r={0.05} h={0.14} m={STEEL} seg={10} />
      <mesh position={[0, 0.1, 0]} rotation={[Math.PI / 2, 0, 0]} geometry={torusGeo(0.07, 0.012)} material={getMat(m)} />
    </group>
  );
}

/** Pressure gauge: dial on a short stem. */
export function Gauge({ p, rotY = 0 }: { p: Vec3; rotY?: number }) {
  return (
    <group position={p} rotation={[0, rotY, 0]}>
      <Cyl p={[0, -0.05, 0]} r={0.015} h={0.1} m={STEEL} seg={6} />
      <Cyl p={[0, 0.02, 0.01]} r={0.06} h={0.03} m={STEEL} rot={[Math.PI / 2, 0, 0]} seg={16} />
      <Cyl p={[0, 0.02, 0.03]} r={0.05} h={0.01} m={{ color: "#e8eef5", metalness: 0, roughness: 0.4 }} rot={[Math.PI / 2, 0, 0]} seg={16} />
    </group>
  );
}

// ------------------------------------------------------------------------- batching / LOD
interface Batched {
  originals: { mesh: THREE.Object3D; parent: THREE.Object3D }[];
  merged: THREE.Mesh[];
  detail: THREE.Mesh[];
}

const isBatchable = (o: THREE.Object3D): o is THREE.Mesh => {
  const m = o as THREE.Mesh;
  if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || m.children.length) return false;
  const mat = m.material;
  if (Array.isArray(mat) || (mat as THREE.Material).transparent) return false;
  return !!m.geometry?.index && !!m.geometry.attributes.position && !!m.geometry.attributes.normal;
};

/** Merge all static meshes under `root` into one mesh per (material, shadow, detail) bucket. */
function batch(root: THREE.Object3D): Batched {
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map<string, { mat: THREE.Material; shadow: boolean; detail: boolean; geos: THREE.BufferGeometry[] }>();
  const originals: Batched["originals"] = [];
  const visit = (o: THREE.Object3D): void => {
    if (o.userData.noBatch) return;
    for (const c of o.children) visit(c);
    if (o !== root && isBatchable(o) && o.parent) {
      const mat = o.material as THREE.Material;
      const detail = !!o.userData.detail;
      const key = `${mat.uuid}|${o.castShadow}|${detail}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { mat, shadow: o.castShadow, detail, geos: [] }));
      const g = o.geometry.clone();
      g.applyMatrix4(inv.clone().multiply(o.matrixWorld));
      for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal" && name !== "uv") g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position!.count * 2), 2));
      g.clearGroups();
      b.geos.push(g);
      originals.push({ mesh: o, parent: o.parent });
    }
  };
  visit(root);
  const merged: THREE.Mesh[] = [];
  const detail: THREE.Mesh[] = [];
  for (const b of buckets.values()) {
    const g = mergeGeometries(b.geos, false);
    b.geos.forEach((x) => x.dispose());
    if (!g) continue;
    const mesh = new THREE.Mesh(g, b.mat);
    mesh.castShadow = b.shadow;
    mesh.receiveShadow = true;
    mesh.userData.merged = true;
    root.add(mesh);
    merged.push(mesh);
    if (b.detail) detail.push(mesh);
  }
  for (const { mesh } of originals) mesh.removeFromParent();
  return { originals, merged, detail };
}

/**
 * Draw-call reduction for static models: after mount, merges the static meshes under `ref` (skipping
 * subtrees flagged `userData.noBatch`, transparent and instanced meshes). With `lodNear`, tiny parts
 * (gauges, lamps, valves, bolts) live in separate merged meshes that are shown only when the camera is
 * within that distance, so zooming in restores full detail without any React re-render.
 */
export function useBatch(ref: RefObject<THREE.Group | null>, lodNear?: number): void {
  const state = useRef<Batched | null>(null);
  const full = useRef(true);
  const frame = useRef(0);
  const wp = useRef(new THREE.Vector3());

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const b = batch(root);
    state.current = b;
    full.current = true;
    if (lodNear) {
      lodStats.total += 1;
      lodStats.on += 1;
    }
    return () => {
      // restore the originals (React owns them) and free the merged GPU buffers
      for (const { mesh, parent } of b.originals) parent.add(mesh);
      for (const m of b.merged) {
        m.removeFromParent();
        m.geometry.dispose();
      }
      if (lodNear) {
        lodStats.total -= 1;
        if (full.current) lodStats.on -= 1;
      }
      state.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame(({ camera }) => {
    const b = state.current;
    const root = ref.current;
    if (!lodNear || !b || !root || ++frame.current % 10) return;
    root.getWorldPosition(wp.current);
    const d = camera.position.distanceTo(wp.current);
    const want = full.current ? d < lodNear * 1.1 : d < lodNear * 0.9; // hysteresis avoids flicker
    if (want === full.current) return;
    full.current = want;
    for (const m of b.detail) m.visible = want;
    lodStats.on += want ? 1 : -1;
  });
}

/** Mounts `total` stages one after another so the scene appears without a long frame stall. */
export function useProgressive(total: number, delayMs = 150): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    zoneStats.total += total;
    let i = 0;
    const id = window.setInterval(() => {
      i += 1;
      zoneStats.loaded += 1;
      setN(i);
      if (i >= total) window.clearInterval(id);
    }, delayMs);
    return () => {
      window.clearInterval(id);
      zoneStats.total -= total;
      zoneStats.loaded -= Math.min(i, total);
    };
  }, [total, delayMs]);
  return n;
}
