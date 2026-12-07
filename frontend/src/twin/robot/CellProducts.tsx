import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { cell, PRODUCT_COUNT, type Product } from "./cell";
import { PRODUCT_W, beltWorld, binSlotWorld, cncPartWorld, inspPartWorld, outPartWorld, traySlotWorld, type V3 } from "./layout";
import { line } from "./line";
import { sceneRefs } from "./registry";

// raw part, machined part, passed part (green tint), failed part (red tint)
const RAW = new THREE.Color("#e0b84a");
const MACHINED = new THREE.Color("#c4ced8");
const PASS = new THREE.Color("#7fd49a");
const FAIL = new THREE.Color("#e05a5a");

function colourOf(p: Product): THREE.Color {
  if (p.result === "pass") return PASS;
  if (p.result === "fail") return FAIL;
  return p.processed ? MACHINED : RAW;
}
function worldOf(p: Product): V3 | null {
  switch (p.where) {
    case "belt": return beltWorld(p.x);
    case "tray": return traySlotWorld(p.slot);
    case "cnc": return cncPartWorld(line.cnc.slide);
    case "inspect": return inspPartWorld();
    case "out": return outPartWorld(p.x);
    case "bin": return binSlotWorld(p.slot);
    default: return null; // gripper: placed by RobotArm from the real tool group
  }
}

/**
 * The workpieces: one mesh per part, living at the scene root in world metres. Parts at a station are placed here from the part-flow
 * state (cell.ts); the part in the gripper is placed by RobotArm from the real tool group, so it follows the end effector.
 * Colour shows the state: raw (yellow), machined (steel), inspected PASS (green) or FAIL (red).
 */
export function CellProducts() {
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const mats = useMemo(() => Array.from({ length: PRODUCT_COUNT }, () => new THREE.MeshStandardMaterial({ color: RAW, metalness: 0.35, roughness: 0.5, emissive: "#000000" })), []);
  useEffect(() => () => { geo.dispose(); mats.forEach((m) => m.dispose()); sceneRefs.products.length = 0; }, [geo, mats]);
  useFrame(() => {
    for (const p of cell.products) {
      const m = sceneRefs.products[p.id];
      if (!m) continue;
      const mat = mats[p.id]!;
      const c = colourOf(p);
      if (!mat.color.equals(c)) {
        mat.color.copy(c);
        mat.emissive.copy(p.result === "pass" ? PASS : p.result === "fail" ? FAIL : new THREE.Color("#000000")).multiplyScalar(0.25);
      }
      if (p.where === "gripper") continue;
      const w = worldOf(p);
      if (!w) continue;
      m.position.set(w.x, w.y, w.z);
      m.quaternion.identity();
      m.scale.setScalar(Math.max(0.001, PRODUCT_W * p.pop));
    }
  });
  return (
    <group>
      {Array.from({ length: PRODUCT_COUNT }, (_, i) => (
        <mesh key={i} ref={(m) => { sceneRefs.products[i] = m; }} geometry={geo} material={mats[i]!} castShadow userData={{ workpiece: i }} />
      ))}
    </group>
  );
}
