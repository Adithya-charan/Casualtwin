// Single source of truth linking physical components <-> backend variables <-> camera presets.
// The causal graph, 3D scene, 2D schematic and inspection panel all read from this file.
import type { CameraPreset } from "../state/stores";

export type ComponentId = "motor" | "cooling" | "pipes" | "bearings" | "shaft" | "housing" | "junction";

export interface ComponentDef {
  id: ComponentId;
  label: string;
  /** backend variables physically measured at / driven by this component */
  variables: string[];
  camera: CameraPreset;
  /** world-space anchor used for labels, causal paths and camera focus */
  anchor: [number, number, number];
  /** position in the 2D schematic (viewBox 0 0 900 460) */
  schematic: [number, number];
  /** mesh names (userData.component) this component owns */
  meshes: string[];
}

export const COMPONENTS: Record<ComponentId, ComponentDef> = {
  motor: {
    id: "motor",
    label: "Electric Motor",
    variables: ["motor_current", "rpm", "power_draw"],
    camera: "motor",
    anchor: [-1.35, 0.85, 0],
    schematic: [190, 230],
    meshes: ["motor-body", "motor-fins", "motor-cap"],
  },
  cooling: {
    id: "cooling",
    label: "Cooling System",
    variables: ["coolant_pressure"],
    camera: "cooling",
    anchor: [-0.2, 0.95, -1.55],
    schematic: [330, 70],
    meshes: ["radiator", "radiator-fins", "pump"],
  },
  pipes: {
    id: "pipes",
    label: "Coolant Pipes",
    variables: ["coolant_flow"],
    camera: "cooling",
    anchor: [-0.7, 0.9, -0.85],
    schematic: [330, 150],
    meshes: ["pipe-a", "pipe-b"],
  },
  bearings: {
    id: "bearings",
    label: "Bearing Assembly",
    variables: ["bearing_wear", "vibration", "lubricant_level"],
    camera: "bearing",
    anchor: [0.05, 0.62, 0.55],
    schematic: [450, 300],
    meshes: ["bearing-front", "bearing-rear"],
  },
  shaft: {
    id: "shaft",
    label: "Shaft & Coupling",
    variables: ["load"],
    camera: "motor",
    anchor: [0.55, 0.62, 0],
    schematic: [450, 230],
    meshes: ["shaft", "coupling"],
  },
  housing: {
    id: "housing",
    label: "Housing & Base Frame",
    variables: ["temperature", "ambient_temp", "acoustic_noise"],
    camera: "full",
    anchor: [1.55, 0.85, 0],
    schematic: [700, 230],
    meshes: ["housing", "base"],
  },
  junction: {
    id: "junction",
    label: "Junction Box · Failure Beacon",
    variables: ["failure_prob", "failure_event"],
    camera: "motor",
    anchor: [-1.35, 1.75, 0.1],
    schematic: [190, 90],
    meshes: ["junction-box", "beacon"],
  },
};

export const COMPONENT_LIST = Object.values(COMPONENTS);

export const VARIABLE_TO_COMPONENT: Record<string, ComponentId> = Object.fromEntries(
  COMPONENT_LIST.flatMap((c) => c.variables.map((v) => [v, c.id] as const)),
);

export const componentOfVariable = (v: string): ComponentDef | undefined => {
  const id = VARIABLE_TO_COMPONENT[v];
  return id ? COMPONENTS[id] : undefined;
};

/** Physical sensors drawn on the machine: one per backend variable that has a real probe. */
export interface SensorDef {
  variable: string;
  label: string;
  kind: "temperature" | "vibration" | "pressure" | "current";
  position: [number, number, number];
  component: ComponentId;
}

export const SENSORS: SensorDef[] = [
  { variable: "temperature", label: "Temperature", kind: "temperature", position: [1.55, 1.38, 0.15], component: "housing" },
  { variable: "vibration", label: "Vibration", kind: "vibration", position: [0.05, 0.98, 0.35], component: "bearings" },
  { variable: "coolant_pressure", label: "Coolant pressure", kind: "pressure", position: [-0.55, 1.05, -0.95], component: "cooling" },
  { variable: "motor_current", label: "Motor current", kind: "current", position: [-1.0, 1.55, 0.1], component: "motor" },
];

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: Record<CameraPreset, CameraPose & { label: string }> = {
  full: { label: "Full Machine", position: [4.6, 2.9, 5.2], target: [0.1, 0.6, -0.1] },
  motor: { label: "Motor Assembly", position: [-3.3, 2.1, 3.2], target: [-1.2, 0.75, 0] },
  cooling: { label: "Cooling System", position: [-1.2, 2.5, -4.4], target: [-0.4, 0.8, -1.2] },
  bearing: { label: "Bearing Assembly", position: [1.6, 1.7, 3.0], target: [0.1, 0.65, 0.3] },
  fault: { label: "Fault Location", position: [-3.3, 2.1, 3.2], target: [-1.2, 0.75, 0] },
  line: { label: "Factory Overview", position: [21, 15, 24.5], target: [-0.3, 0.8, 0.2] },
  cnc: { label: "CNC", position: [5.2, 4.6, 6.2], target: [5.2, 1.5, -1.5] },
  robot: { label: "Robot cell", position: [6.3, 5.6, 5.3], target: [7.8, 1.0, -2.4] },
  top: { label: "Top view", position: [0.1, 30, 0.3], target: [0, 0, 0] },
  iso: { label: "Isometric", position: [26, 20, 26], target: [-0.3, 0.8, 0.0] },
  conveyor: { label: "Conveyor", position: [6, 5.5, 1.5], target: [-0.8, 1.2, -5.2] },
  inspection: { label: "Inspection & sorting", position: [10.4, 5.2, 4.2], target: [7.4, 0.7, -1.0] },
};

export type Role = "cause" | "symptom" | "target" | "path" | "none";

/**
 * Derive root cause / symptom roles from the *discovered* graph (never hard-coded):
 *  - cause  : the post-mortem's top-blamed variable;
 *  - path   : mediators on the discovered causal chain to failure;
 *  - symptom: other discovered descendants of the cause (correlated consequences);
 *  - target : the failure node.
 */
export function deriveRoles(
  causeVar: string | null,
  path: { source: string; target: string }[],
  edges: { source: string; target: string; autocorrelation?: boolean }[],
): Record<string, Role> {
  const roles: Record<string, Role> = {};
  if (!causeVar) return roles;
  const onPath = new Set(path.flatMap((e) => [e.source, e.target]));
  const children = new Map<string, string[]>();
  for (const e of edges) {
    if (e.autocorrelation) continue;
    children.set(e.source, [...(children.get(e.source) ?? []), e.target]);
  }
  const seen = new Set<string>([causeVar]);
  const queue = [causeVar];
  while (queue.length) {
    const v = queue.shift() as string;
    for (const c of children.get(v) ?? []) {
      if (!seen.has(c)) {
        seen.add(c);
        queue.push(c);
      }
    }
  }
  for (const v of seen) roles[v] = onPath.has(v) ? "path" : "symptom";
  roles[causeVar] = "cause";
  roles["failure_prob"] = "target";
  return roles;
}
