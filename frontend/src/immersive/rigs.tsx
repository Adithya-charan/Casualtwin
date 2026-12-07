import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { useTwinStore } from "../state/stores";
import { CAMERA_PRESETS } from "../twin/componentMap";
import { reducedMotion } from "../twin/parts";
import { BAY, OBSTACLES } from "./FactoryBay";
import { MACHINE_SCALE } from "./World";

const OFFSET = new THREE.Vector3(-0.18, 0.08, 0);
const toWorld = (p: [number, number, number]): THREE.Vector3 => new THREE.Vector3(...p).multiplyScalar(MACHINE_SCALE).add(OFFSET);

/** Poses in metres (not machine units) for views that frame the whole production line from a sensible distance. */
const WORLD_POSES: Partial<Record<string, { p: [number, number, number]; t: [number, number, number] }>> = {
  line: { p: [6.2, 5.4, 6.6], t: [1.9, 0.5, -1.1] },
  iso: { p: [-3.2, 4.2, 6.8], t: [1.4, 0.4, -1.0] },
};

/** Mode A: orbit camera with preset fly-to (800 ms ease-in-out). */
export function CinematicRig() {
  const preset = useTwinStore((s) => s.cameraPreset);
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const anim = useRef<{ t: number; fp: THREE.Vector3; tp: THREE.Vector3; ft: THREE.Vector3; tt: THREE.Vector3 } | null>(null);
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const p = CAMERA_PRESETS[preset];
    const w = WORLD_POSES[preset];
    const tt = w ? new THREE.Vector3(...w.t) : toWorld(p.target);
    const tp = w ? new THREE.Vector3(...w.p) : tt.clone().add(new THREE.Vector3(...p.position).sub(new THREE.Vector3(...p.target)).multiplyScalar(MACHINE_SCALE * 1.7));
    tp.y = Math.max(tp.y, 0.9);
    if (reducedMotion()) {
      camera.position.copy(tp);
      c.target.copy(tt);
      c.update();
    } else anim.current = { t: 0, fp: camera.position.clone(), tp, ft: c.target.clone(), tt };
  }, [preset, camera]);
  useFrame((_, dt) => {
    const a = anim.current;
    const c = controls.current;
    if (!a || !c) return;
    a.t = Math.min(1, a.t + dt / 0.8);
    const e = a.t < 0.5 ? 4 * a.t ** 3 : 1 - (-2 * a.t + 2) ** 3 / 2;
    camera.position.lerpVectors(a.fp, a.tp, e);
    c.target.lerpVectors(a.ft, a.tt, e);
    c.update();
    if (a.t >= 1) anim.current = null;
  });
  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} minDistance={0.8} maxDistance={14} maxPolarAngle={Math.PI * 0.49} target={[0, 0.6, 0]} />;
}

/** Shared input for walk mode (keyboard + touch joystick). */
export const walkInput = { x: 0, y: 0, lookX: 0, lookY: 0 };

const RADIUS = 0.3;
const blocked = (x: number, z: number): boolean => {
  if (Math.abs(x) > BAY.halfX - RADIUS || Math.abs(z) > BAY.halfZ - RADIUS) return true;
  return OBSTACLES.some(([x0, z0, x1, z1]) => x > x0 - RADIUS && x < x1 + RADIUS && z > z0 - RADIUS && z < z1 + RADIUS);
};

/** Mode B: first person, eye height 1.65 m, 1.4 m/s, pointer-lock look, collision, E to inspect. */
export function WalkRig({ machine, onTarget }: { machine: React.RefObject<THREE.Group>; onTarget: (id: string | null) => void }) {
  const { camera, gl, scene } = useThree();
  const yaw = useRef(0);
  const pitch = useRef(0);
  const keys = useRef(new Set<string>());
  const ray = useRef(new THREE.Raycaster());
  const target = useRef<string | null>(null);
  const setSelected = useTwinStore((s) => s.setSelected);

  useEffect(() => {
    camera.position.set(3.2, 1.65, 5.2);
    const v = new THREE.Vector3(0, 1.0, 0).sub(camera.position);
    yaw.current = Math.atan2(-v.x, -v.z);
    pitch.current = -0.12;
    camera.rotation.order = "YXZ";
    const dom = gl.domElement;
    const down = (e: KeyboardEvent): void => {
      keys.current.add(e.code);
      if (e.code === "KeyE" && target.current) setSelected(target.current);
    };
    const up = (e: KeyboardEvent): void => void keys.current.delete(e.code);
    const move = (e: MouseEvent): void => {
      if (document.pointerLockElement !== dom) return;
      yaw.current -= e.movementX * 0.0022;
      pitch.current = THREE.MathUtils.clamp(pitch.current - e.movementY * 0.0022, -1.35, 1.35);
    };
    const click = (): void => {
      if (document.pointerLockElement === dom) {
        if (target.current) setSelected(target.current);
      } else if (!("ontouchstart" in window)) void dom.requestPointerLock();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    document.addEventListener("mousemove", move);
    dom.addEventListener("click", click);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      document.removeEventListener("mousemove", move);
      dom.removeEventListener("click", click);
      if (document.pointerLockElement === dom) document.exitPointerLock();
    };
  }, [camera, gl, setSelected]);

  useFrame((_, dt) => {
    const k = keys.current;
    let f = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0) + walkInput.y;
    let s = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0) + walkInput.x;
    yaw.current -= walkInput.lookX;
    pitch.current = THREE.MathUtils.clamp(pitch.current - walkInput.lookY, -1.35, 1.35);
    walkInput.lookX = walkInput.lookY = 0;
    const len = Math.hypot(f, s);
    if (len > 1) {
      f /= len;
      s /= len;
    }
    const step = 1.4 * Math.min(dt, 0.05);
    const dx = (-Math.sin(yaw.current) * f + Math.cos(yaw.current) * s) * step;
    const dz = (-Math.cos(yaw.current) * f - Math.sin(yaw.current) * s) * step;
    const p = camera.position;
    if (!blocked(p.x + dx, p.z)) p.x += dx;
    if (!blocked(p.x, p.z + dz)) p.z += dz;
    p.y = 1.65;
    camera.rotation.set(pitch.current, yaw.current, 0);
    // crosshair target: ray from the screen centre against the machine only
    if (machine.current) {
      ray.current.setFromCamera(new THREE.Vector2(0, 0), camera);
      ray.current.far = 6;
      const hit = ray.current.intersectObjects(machine.current.children, true)[0];
      let id: string | null = null;
      for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) {
        if (typeof o.userData.component === "string") {
          id = o.userData.component;
          break;
        }
      }
      if (id !== target.current) {
        target.current = id;
        onTarget(id);
      }
    }
    void scene;
  });
  return null;
}
