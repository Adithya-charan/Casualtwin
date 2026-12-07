// Production line state machines (CNC, inspection) and counters. A deterministic, clearly SIMULATED layer: the backend has no CNC,
// inspection or conveyor telemetry, so nothing here is read from or written to real equipment. Pure logic, unit-testable.
//
// Robot events (see kinematics.ts) drive the machines: the robot releases a part at the CNC -> "Loading"; when the gripper has
// cleared, the door closes, the table slides in and machining runs; when done the table slides out and the door opens ("Processing
// complete"); the robot takes the part ("Unloading") and the CNC returns to "Waiting for workpiece". The inspection works the same way.

import { cell, countAt, inspectionResult, type Product } from "./cell";
import type { Gates, RobotEvent } from "./kinematics";

export type CncStatus = "Waiting for workpiece" | "Loading" | "Processing" | "Processing complete" | "Unloading";
export type InspStatus = "Waiting" | "Scanning" | "PASS" | "FAIL";
type CncPhase = "idle" | "closing" | "in" | "machining" | "out" | "opening";

/** Durations in seconds at 100 % time-scale. */
export const TIMES = { door: 0.9, slide: 0.9, process: 5.0, scan: 3.0 } as const;

export interface LineState {
  cnc: { status: CncStatus; phase: CncPhase; door: number; slide: number; t: number; spin: number; partId: number | null };
  insp: { status: InspStatus; t: number; scan: number; partId: number | null; last: "pass" | "fail" | null };
  counts: { machined: number; passed: number; rejected: number };
  /** simulated fault on the instrumented machine holds the line (CNC loading and machining stop) */
  fault: string | null;
  /** seconds since a part was taken from the input conveyor (drives the "Workpiece transferred" label) */
  sinceTransfer: number;
  /** seconds since a failed part was released into the bin (drives the rejection indicator) */
  sinceReject: number;
  /** completed production cycles by outcome, in order, for logs and tests */
  log: string[];
}

export const line: LineState = {
  cnc: { status: "Waiting for workpiece", phase: "idle", door: 1, slide: 0, t: 0, spin: 0, partId: null },
  insp: { status: "Waiting", t: 0, scan: 0, partId: null, last: null },
  counts: { machined: 0, passed: 0, rejected: 0 },
  fault: null,
  sinceTransfer: 99,
  sinceReject: 99,
  log: [],
};

export function resetLine(): void {
  line.cnc = { status: "Waiting for workpiece", phase: "idle", door: 1, slide: 0, t: 0, spin: 0, partId: null };
  line.insp = { status: "Waiting", t: 0, scan: 0, partId: null, last: null };
  line.counts = { machined: 0, passed: 0, rejected: 0 };
  line.fault = null;
  line.sinceTransfer = 99;
  line.sinceReject = 99;
  line.log = [];
}

const note = (s: string): void => { line.log.push(s); if (line.log.length > 200) line.log.shift(); };
const byId = (id: number | null): Product | undefined => (id === null ? undefined : cell.products.find((p) => p.id === id));

/** Advance the machines by `dt` seconds at time-scale `speed` (0 = stopped). `fault` is the simulator's active fault kind, if any. */
export function stepLine(dt: number, speed: number, fault: string | null): void {
  line.fault = fault;
  line.sinceTransfer += dt;
  line.sinceReject += dt;
  const d = dt * speed;
  const c = line.cnc;
  // the CNC holds (all motion and the machining timer freeze) while the instrumented machine has a simulated fault
  if (!fault) {
    if (c.phase === "idle" && c.status === "Waiting for workpiece") c.door = Math.min(1, c.door + d / TIMES.door);
    else if (c.phase === "closing") {
      c.door = Math.max(0, c.door - d / TIMES.door);
      if (c.door <= 0) c.phase = "in";
    } else if (c.phase === "in") {
      c.slide = Math.min(1, c.slide + d / TIMES.slide);
      if (c.slide >= 1) { c.phase = "machining"; c.t = 0; }
    } else if (c.phase === "machining") {
      c.t += d;
      c.spin += d * 40;
      if (c.t >= TIMES.process) {
        const p = byId(c.partId);
        if (p) p.processed = true;
        line.counts.machined += 1;
        note(`cnc:processed:${p?.serial ?? 0}`);
        c.phase = "out";
      }
    } else if (c.phase === "out") {
      c.slide = Math.max(0, c.slide - d / TIMES.slide);
      if (c.slide <= 0) c.phase = "opening";
    } else if (c.phase === "opening") {
      c.door = Math.min(1, c.door + d / TIMES.door);
      if (c.door >= 1) { c.phase = "idle"; c.status = "Processing complete"; }
    }
    // an empty, waiting CNC keeps its door open
    if (c.phase === "idle" && c.status === "Processing complete") c.door = 1;
  }
  const i = line.insp;
  if (i.status === "Scanning") {
    i.t += d;
    i.scan = Math.min(1, i.t / TIMES.scan);
    if (i.t >= TIMES.scan) {
      const p = byId(i.partId);
      const r = p ? inspectionResult(p.serial) : "pass";
      if (p) p.result = r;
      i.last = r;
      i.status = r === "pass" ? "PASS" : "FAIL";
      note(`inspect:${r}:${p?.serial ?? 0}`);
    }
  }
}

/** Gate conditions the robot waits for (see Segment.gate in kinematics.ts). */
export function lineGates(): Gates {
  const c = line.cnc;
  const hold = line.fault !== null;
  return {
    cncReady: !hold && c.status === "Waiting for workpiece" && c.phase === "idle" && c.door >= 1,
    cncDone: !hold && c.status === "Processing complete" && c.phase === "idle" && c.door >= 1,
    inspReady: line.insp.status === "Waiting",
    scanDone: line.insp.status === "PASS" || line.insp.status === "FAIL",
    outFree: !cell.products.some((p) => p.where === "out" && p.x < 1.4) && countAt("out") < 3,
  };
}

/** React to a robot event at a station. `p` is the workpiece involved (null when nothing was there). */
export function onLineEvent(ev: RobotEvent, p: Product | null): void {
  const c = line.cnc;
  const i = line.insp;
  switch (ev) {
    case "grab:belt": line.sinceTransfer = 0; note(`belt:grab:${p?.serial ?? 0}`); break;
    case "release:cnc": c.status = "Loading"; c.partId = p?.id ?? null; note(`cnc:loaded:${p?.serial ?? 0}`); break;
    case "start:cnc": if (c.partId !== null) { c.status = "Processing"; c.phase = "closing"; } break;
    case "grab:cnc": c.status = "Unloading"; note(`cnc:unloaded:${p?.serial ?? 0}`); break;
    case "clear:cnc": c.status = "Waiting for workpiece"; c.phase = "idle"; c.partId = null; break;
    case "release:inspect": i.partId = p?.id ?? null; i.status = "Waiting"; note(`inspect:placed:${p?.serial ?? 0}`); break;
    case "start:inspect": if (i.partId !== null) { i.status = "Scanning"; i.t = 0; i.scan = 0; } break;
    case "grab:inspect": note(`inspect:taken:${p?.serial ?? 0}`); break;
    case "clear:inspect": i.status = "Waiting"; i.partId = null; i.t = 0; i.scan = 0; break;
    case "release:out": line.counts.passed += 1; note(`sort:pass:${p?.serial ?? 0}`); break;
    case "release:reject": line.counts.rejected += 1; line.sinceReject = 0; note(`sort:reject:${p?.serial ?? 0}`); break;
    default: break;
  }
}

export type Stage = "Stage 1 · Input conveyor" | "Stage 2 · CNC machining" | "Stage 3 · Quality inspection" | "Stage 4 · Automatic sorting" | "Stage 5 · Return and repeat";

/** Production stage for the robot's current plan segment (indices are those of LINE_PASS / LINE_FAIL in kinematics.ts). */
export function stageOf(seg: number): Stage {
  if (seg <= 4) return "Stage 1 · Input conveyor";
  if (seg <= 17) return "Stage 2 · CNC machining";
  if (seg <= 26) return "Stage 3 · Quality inspection";
  if (seg <= 30) return "Stage 4 · Automatic sorting";
  return "Stage 5 · Return and repeat";
}
