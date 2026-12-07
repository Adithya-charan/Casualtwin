import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { useTwinStore } from "../../state/stores";
import { CAMERA_PRESETS, COMPONENTS, type ComponentId } from "../componentMap";
import { CONTEXT_OBJECTS, isContextId } from "../context/contextMap";
import { reducedMotion } from "../parts";

const DURATION = 0.8; // seconds, DESIGN.md §5.4
const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Damped orbit controls with 800 ms ease-in-out preset transitions and floor/polar limits. */
export function MachineCameraControls({ resetKey }: { resetKey: number }) {
  const preset = useTwinStore((s) => s.cameraPreset);
  const selected = useTwinStore((s) => s.selectedComponent);
  const zoom = useTwinStore((s) => s.zoomRequest);
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const anim = useRef<{ t: number; fromP: THREE.Vector3; toP: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3 } | null>(null);

  const go = (pos: [number, number, number], target: [number, number, number]): void => {
    const c = controls.current;
    if (!c) return;
    const toP = new THREE.Vector3(...pos);
    const toT = new THREE.Vector3(...target);
    if (reducedMotion()) {
      camera.position.copy(toP);
      c.target.copy(toT);
      c.update();
      return;
    }
    anim.current = { t: 0, fromP: camera.position.clone(), toP, fromT: c.target.clone(), toT };
  };

  useEffect(() => {
    const p = CAMERA_PRESETS[preset];
    go(p.position, p.target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, resetKey]);

  useEffect(() => {
    const c = controls.current;
    if (!c || zoom.n === 0) return;
    // move 25% of the distance toward (in) or away from (out) the orbit target
    const dir = camera.position.clone().sub(c.target);
    const d = Math.min(c.maxDistance, Math.max(c.minDistance, dir.length() * (zoom.dir === 1 ? 0.75 : 1.33)));
    go(camera.position.clone().sub(c.target).setLength(d).add(c.target).toArray() as [number, number, number], c.target.toArray() as [number, number, number]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  useEffect(() => {
    if (!selected) return;
    const anchor = isContextId(selected) ? CONTEXT_OBJECTS[selected].anchor : COMPONENTS[selected as ComponentId]?.anchor;
    if (!anchor) return;
    const [x, y, z] = anchor;
    // focus the selected component without leaving the current viewing side
    const dir = camera.position.clone().sub(new THREE.Vector3(x, y, z)).normalize().multiplyScalar(isContextId(selected) ? CONTEXT_OBJECTS[selected].focus : 3.6);
    go([x + dir.x, Math.max(0.9, y + dir.y), z + dir.z], [x, y - 0.1, z]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  useFrame((_, dt) => {
    const a = anim.current;
    const c = controls.current;
    if (!a || !c) return;
    a.t = Math.min(1, a.t + dt / DURATION);
    const k = ease(a.t);
    camera.position.lerpVectors(a.fromP, a.toP, k);
    c.target.lerpVectors(a.fromT, a.toT, k);
    c.update();
    if (a.t >= 1) anim.current = null;
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={1.6}
      maxDistance={45}
      maxPolarAngle={Math.PI / 2 - 0.06}
      minPolarAngle={0.2}
      target={[0.1, 0.6, -0.1]}
    />
  );
}
