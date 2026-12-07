import { create } from "zustand";
import { dropHeldOnBelt, resetCell } from "./cell";
import { resetLine } from "./line";
import { HOME, beginCycle, createRuntime, type Joints, type Runtime } from "./kinematics";

/** Live animation state. Mutated every frame by the scene; deliberately NOT React state. */
export const robotRuntime: Runtime = createRuntime();
robotRuntime.line = true; // the production line is the default workflow; "tray" is the original three-slot pick-and-place demo

/** Restart the automatic cycle from the arm's current pose. A part still in the gripper goes back onto the belt first. */
export function restartAutomatic(): void {
  if (robotRuntime.line) { applyWorkflow("line"); return; }
  dropHeldOnBelt();
  robotRuntime.holding = false;
  robotRuntime.released = false;
  beginCycle(robotRuntime, 0);
}

export type Workflow = "line" | "tray";

/** Switch workflow: parts and machines start again from their initial state and the arm goes on from where it is. */
export function applyWorkflow(w: Workflow): void {
  resetCell();
  resetLine();
  robotRuntime.line = w === "line";
  robotRuntime.slot = 0;
  robotRuntime.variant = "pass";
  robotRuntime.binSlot = 0;
  robotRuntime.holding = false;
  robotRuntime.released = false;
  beginCycle(robotRuntime, 0);
}

export type RobotMode = "auto" | "manual";
export type RobotRun = "running" | "paused";
export type RobotPolicy = "normal" | "restricted" | "stopped";
export type RobotStatus = "Idle" | "Moving" | "Picking" | "Carrying" | "Placing" | "Returning" | "Paused" | "Safety stop";

interface RobotUi {
  workflow: Workflow;
  mode: RobotMode;
  run: RobotRun;
  /** operator-side simulated cell safety fault (visualisation only; there is no robot telemetry in the backend) */
  safetyFault: boolean;
  /** what the visual interlock policy currently allows */
  policy: RobotPolicy;
  status: RobotStatus;
  manualTarget: Joints;
  manualGrip: number;
  /** bumped by Reset Position so the scene restarts the cycle */
  resetTick: number;
  setWorkflow: (w: Workflow) => void;
  setMode: (m: RobotMode) => void;
  setRun: (r: RobotRun) => void;
  setSafetyFault: (v: boolean) => void;
  setPolicy: (p: RobotPolicy) => void;
  setStatus: (s: RobotStatus) => void;
  setManualJoint: (i: number, v: number) => void;
  setManualGrip: (v: number) => void;
  reset: () => void;
}

const reduced = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const useRobotStore = create<RobotUi>((set) => ({
  workflow: "line",
  mode: "auto",
  run: reduced ? "paused" : "running",
  safetyFault: false,
  policy: "normal",
  status: "Idle",
  manualTarget: [...HOME] as Joints,
  manualGrip: 1,
  resetTick: 0,
  setWorkflow: (workflow) => { applyWorkflow(workflow); set({ workflow, mode: "auto", run: "running" }); },
  setMode: (mode) => set((s) => ({ mode, manualTarget: mode === "manual" ? ([...robotRuntime.joints] as Joints) : s.manualTarget, manualGrip: mode === "manual" ? robotRuntime.grip : s.manualGrip })),
  setRun: (run) => set({ run }),
  setSafetyFault: (safetyFault) => set({ safetyFault }),
  setPolicy: (policy) => set((s) => (s.policy === policy ? s : { policy })),
  setStatus: (status) => set((s) => (s.status === status ? s : { status })),
  setManualJoint: (i, v) => set((s) => { const t = [...s.manualTarget] as Joints; t[i] = v; return { manualTarget: t }; }),
  setManualGrip: (manualGrip) => set({ manualGrip }),
  reset: () => set((s) => ({ mode: "auto", run: "running", manualTarget: [...HOME] as Joints, manualGrip: 1, resetTick: s.resetTick + 1 })),
}));
