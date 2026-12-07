import { Html } from "@react-three/drei";
import { useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { useTwinStore } from "../../state/stores";
import { CONTEXT_OBJECTS, type ContextId } from "./contextMap";
import { useBatch } from "./kit";

type V3 = [number, number, number];

/** Selectable wrapper: hover/selection box, click-to-inspect, double-click focus, label on hover/selection. */
export function ContextPart({ id, position, size, scale = 1, rotY = 0, center = [0, 0], children }: {
  id: ContextId;
  position: V3;
  /** local bounding box (before `scale`) used for the highlight outline */
  size: V3;
  scale?: number;
  rotY?: number;
  /** centre of the highlight box in local x/z (defaults to the origin) */
  center?: [number, number];
  children: ReactNode;
}) {
  const hovered = useTwinStore((s) => s.hoveredComponent === id);
  const selected = useTwinStore((s) => s.selectedComponent === id);
  const setHovered = useTwinStore((s) => s.setHovered);
  const setSelected = useTwinStore((s) => s.setSelected);
  const setCamera = useTwinStore((s) => s.setCamera);
  const def = CONTEXT_OBJECTS[id];
  const [sx, sy, sz] = size;
  const edges = useMemo(() => {
    const box = new THREE.BoxGeometry(sx, sy, sz);
    const e = new THREE.EdgesGeometry(box);
    box.dispose();
    return e;
  }, [sx, sy, sz]);
  const on = hovered || selected;
  const body = useRef<THREE.Group>(null);
  useBatch(body, 26);
  return (
    <group
      position={position}
      scale={scale}
      rotation={[0, rotY, 0]}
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
        setCamera(def.camera);
      }}
    >
      <group ref={body}>{children}</group>
      {on && (
        <lineSegments geometry={edges} position={[center[0], sy / 2, center[1]]}>
          <lineBasicMaterial color={selected ? "#4C8DFF" : "#8A94A3"} />
        </lineSegments>
      )}
      {on && (
        <Html position={[0, sy + 0.3, 0]} center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
          <span className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] ${selected ? "border-accent bg-surface/90 text-text" : "border-border bg-surface/80 text-muted"}`}>{def.label}</span>
        </Html>
      )}
    </group>
  );
}

