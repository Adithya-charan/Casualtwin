// Visual-context objects of the manufacturing cell.
//
// The simulator models ONE machine (see twin/componentMap.ts). These objects are drawn so the
// twin reads as a production cell, but they have NO telemetry, NO health state and NO causal
// links in the backend. They are selectable and labelled as such. Never add a `variables` list
// here unless the backend actually exposes those variables.
import type { CameraPreset } from "../../state/stores";

export type ContextId = "ctx:cnc" | "ctx:robot" | "ctx:conveyor" | "ctx:barriers" | "ctx:press" | "ctx:hydraulic" | "ctx:compressor" | "ctx:electrical" | "ctx:cooling" | "ctx:inspection" | "ctx:output" | "ctx:reject";

export interface ContextDef {
  id: ContextId;
  label: string;
  kind: string;
  /** what the model shows; wording stays within what is visible, not what is measured */
  description: string;
  parts: string[];
  anchor: [number, number, number];
  camera: CameraPreset;
  /** camera distance when the object is selected */
  focus: number;
}

export const CONTEXT_OBJECTS: Record<ContextId, ContextDef> = {
  "ctx:cnc": {
    id: "ctx:cnc",
    label: "CNC machining centre",
    kind: "Visual-only model",
    description: "Stage 2 of the simulated production line. It stands at the west side of the robot cell with its loading door facing the robot: the door lifts, the robot places a workpiece on the fixture, the door closes, the table slides in under the spindle and the spindle lowers, spins and throws sparks while \"Processing\"; then the table slides out and the door opens for the robot to unload. States: Waiting for workpiece, Loading, Processing, Processing complete, Unloading, and a Fault hold while the simulator has an active fault. All of it is a deterministic simulation: it is not the instrumented machine and there is no CNC telemetry.",
    parts: ["Machine enclosure", "Lifting loading door", "Sliding worktable and fixture", "Spindle and tool", "Control panel", "Tool changer", "Electrical cabinet", "Signal tower (simulated state)"],
    anchor: [4.9, 2.0, -1.5],
    camera: "cnc",
    focus: 8,
  },
  "ctx:robot": {
    id: "ctx:robot",
    label: "Six-axis robotic arm",
    kind: "Visual-only model",
    description: "Articulated six-axis arm in the middle of a simulated production line. Production line mode: take a workpiece from the input conveyor, carry it to the CNC and load it, wait at home while it is machined, unload it, set it on the inspection platform, wait for the simulated scan, then carry it to the output conveyor (PASS) or the rejection bin (FAIL) and return home. Tray demo mode keeps the original three-slot pick-and-place. Independent joints J1-J6, two-finger gripper. Motion, parts and machine states are a visual simulation, not robot telemetry; nothing controls real equipment.",
    parts: ["J1 base turret", "J2 shoulder", "J3 elbow", "J4 forearm roll", "J5 wrist", "J6 flange", "Gripper", "Workpieces and three-slot output tray"],
    anchor: [7.8, 1.3, -2.4],
    camera: "robot",
    focus: 9.5,
  },
  "ctx:conveyor": {
    id: "ctx:conveyor",
    label: "Product conveyor",
    kind: "Visual-only model",
    description: "Frame, belt, rollers, drive motor, bearings and workpieces. Parts ride the belt to a pick station (photo-eye and stopper) where the robot takes them. The belt motion is illustrative only and is not driven by any sensor.",
    parts: ["Frame", "Belt", "Rollers", "Drive motor", "Bearings", "Pick station", "Workpieces"],
    anchor: [-0.8, 1.3, -5.2],
    camera: "conveyor",
    focus: 8,
  },
  "ctx:barriers": {
    id: "ctx:barriers",
    label: "Safety barriers",
    kind: "Visual-only model",
    description: "Guard rails and floor markings around the robot cell, drawn for scale and layout. The conveyor enters through an opening in the west side.",
    parts: ["Guard rails", "Floor markings"],
    anchor: [7.8, 1.3, -2.4],
    camera: "robot",
    focus: 9.5,
  },
  "ctx:press": {
    id: "ctx:press",
    label: "Hydraulic press",
    kind: "Visual-only model",
    description: "Base, four columns, crown, cylinder and moving platen. The ram stroke is an illustrative loop, not driven by any pressure signal.",
    parts: ["Base bed", "Columns", "Crown", "Hydraulic cylinder", "Moving platen"],
    anchor: [-8.2, 3.0, 5.2],
    camera: "line",
    focus: 9,
  },
  "ctx:hydraulic": {
    id: "ctx:hydraulic",
    label: "Hydraulic power unit",
    kind: "Visual-only model",
    description: "Reservoir, pump motor, filter and pipework feeding the press. Visual only: the simulator has no hydraulic variables.",
    parts: ["Reservoir", "Pump motor", "Filter", "Pipework"],
    anchor: [-4.2, 1.2, 6.0],
    camera: "line",
    focus: 6,
  },
  "ctx:compressor": {
    id: "ctx:compressor",
    label: "Air compressor and dryer",
    kind: "Visual-only model",
    description: "Receiver tank, compressor head, motor and air dryer. Visual only: no pneumatic variables exist in the simulator.",
    parts: ["Receiver tank", "Compressor head", "Motor", "Air dryer"],
    anchor: [2.8, 1.5, 6.2],
    camera: "line",
    focus: 7,
  },
  "ctx:electrical": {
    id: "ctx:electrical",
    label: "Electrical cabinets and cable tray",
    kind: "Visual-only model",
    description: "A row of cabinets (motor control, drives, PLC representation, distribution) with an overhead cable tray. Visual representation only: no PLC or drive integration exists.",
    parts: ["Motor control cabinet", "Drive cabinet", "PLC cabinet (representation)", "Distribution panel", "Cable tray"],
    anchor: [9.0, 1.7, 5.6],
    camera: "line",
    focus: 9,
  },
  "ctx:cooling": {
    id: "ctx:cooling",
    label: "Cooling and lubrication skid",
    kind: "Visual-only model",
    description: "Coolant tank, pump, radiator with fan and lubrication unit. This is a separate visual skid. The instrumented machine's own coolant circuit (pressure, flow) is the real, mapped one.",
    parts: ["Coolant tank", "Pump", "Radiator", "Cooling fan", "Lubrication reservoir"],
    anchor: [-5.5, 1.6, -7.8],
    camera: "line",
    focus: 8,
  },
  "ctx:inspection": {
    id: "ctx:inspection",
    label: "Quality inspection station",
    kind: "Visual-only model",
    description: "Stage 3 of the simulated production line: a platform with a camera post. The robot sets the machined workpiece on the platform; the scanner sweeps a laser line over it (Scanning) and shows PASS or FAIL. The result comes from a deterministic simulator rule (every third workpiece fails); it is not a physical measurement and no vision system exists.",
    parts: ["Inspection platform", "Camera housing", "Laser line (simulated)", "Result lamp and screen"],
    anchor: [6.66, 1.0, -1.1],
    camera: "robot",
    focus: 6,
  },
  "ctx:output": {
    id: "ctx:output",
    label: "Output conveyor",
    kind: "Visual-only model",
    description: "Stage 4 of the simulated production line: workpieces that passed the simulated inspection are set here by the robot and ride to the end stop. When three have collected they are returned to the feeder so the demonstration can keep running (a simulation of downstream pick-up).",
    parts: ["Frame and legs", "Belt", "Side guards", "End stop"],
    anchor: [10.2, 0.8, -1.0],
    camera: "robot",
    focus: 6,
  },
  "ctx:reject": {
    id: "ctx:reject",
    label: "Rejection bin",
    kind: "Visual-only model",
    description: "Stage 4 of the simulated production line: workpieces that failed the simulated inspection are set here by the robot while a red indicator flashes. When three have collected the bin is emptied back to the feeder (an operator is simulated).",
    parts: ["Bin walls and floor", "Rejection indicator (simulated)"],
    anchor: [9.2, 0.6, -3.65],
    camera: "robot",
    focus: 5,
  },
};

export const CONTEXT_LIST = Object.values(CONTEXT_OBJECTS);

export const isContextId = (id: string | null | undefined): id is ContextId => !!id && id.startsWith("ctx:");
