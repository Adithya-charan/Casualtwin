// Read-only snapshot of the production line for React panels and in-scene labels (the animation state itself is mutable, not React).
import { useEffect, useState } from "react";
import { useSimStore } from "../../state/stores";
import { cell, stationPart } from "./cell";
import { OUT } from "./layout";
import { planOf } from "./kinematics";
import { line, stageOf } from "./line";
import { robotRuntime as rt, useRobotStore } from "./robotStore";

export type Tone = "ok" | "wait" | "fault" | "robot" | "idle";

export interface LineView {
  lineMode: boolean;
  stage: string;
  robot: string;
  waitFor: string | null;
  workpiece: string;
  cnc: string;
  cncTone: Tone;
  inspection: string;
  inspTone: Tone;
  lastResult: "pass" | "fail" | null;
  counts: { processed: number; passed: number; rejected: number; machined: number };
  progress: number;
  conveyor: string;
  conveyorTone: Tone;
  outQueue: number;
  binCount: number;
  fault: string | null;
  policy: "normal" | "restricted" | "stopped";
  paused: boolean;
}

const WAIT_TEXT: Record<string, string> = {
  part: "a part at the pick station",
  cncReady: "the CNC to be empty with its door open",
  cncDone: "the CNC to finish machining",
  inspReady: "the inspection platform to be free",
  scanDone: "the inspection result",
  outFree: "room on the output conveyor",
};

export function snapshot(faultKind: string | null, policy: "normal" | "restricted" | "stopped", paused: boolean): LineView {
  const plan = planOf(rt);
  const c = line.cnc.status;
  const held = faultKind !== null;
  const stopped = policy === "stopped" || paused;
  const cncShown = held ? "Fault hold" : c;
  const cncTone: Tone = held ? "fault" : c === "Processing complete" ? "ok" : c === "Loading" || c === "Unloading" ? "robot" : "wait";
  const i = line.insp.status;
  const inspTone: Tone = i === "PASS" ? "ok" : i === "FAIL" ? "fault" : i === "Scanning" ? "wait" : "idle";
  const conveyor = stopped ? "Paused" : line.sinceTransfer < 2 ? "Workpiece transferred" : stationPart() ? "Running · part at pick station" : "Running";
  const inCycle = rt.seg >= 3 && rt.seg <= 30;
  const processed = line.counts.passed + line.counts.rejected;
  return {
    lineMode: rt.line,
    stage: stageOf(rt.seg),
    robot: rt.label,
    waitFor: rt.waitFor ? (WAIT_TEXT[rt.waitFor] ?? rt.waitFor) : null,
    workpiece: inCycle && cell.serial > 0 ? `WP-${String(cell.serial).padStart(4, "0")}` : "none (next part queued)",
    cnc: cncShown,
    cncTone,
    inspection: i === "Waiting" ? "Waiting" : i === "Scanning" ? `Scanning ${Math.round(line.insp.scan * 100)}%` : i,
    inspTone,
    lastResult: line.insp.last,
    counts: { processed, passed: line.counts.passed, rejected: line.counts.rejected, machined: line.counts.machined },
    progress: Math.min(1, (rt.seg + (rt.segDur > 0 ? rt.segT / rt.segDur : 0)) / plan.length),
    conveyor,
    conveyorTone: stopped ? "wait" : "ok",
    outQueue: cell.products.filter((p) => p.where === "out").length,
    binCount: cell.products.filter((p) => p.where === "bin").length,
    fault: faultKind,
    policy,
    paused,
  };
}

/** Panel snapshot, refreshed at `hz` and only re-rendered when something visible changed. */
export function useLineView(hz = 4): LineView {
  const fault = useSimStore((s) => s.activeFaultKind);
  const policy = useRobotStore((s) => s.policy);
  const paused = useRobotStore((s) => s.run === "paused");
  const [v, setV] = useState<LineView>(() => snapshot(fault ?? null, policy, paused));
  useEffect(() => {
    const id = window.setInterval(() => {
      const n = snapshot(fault ?? null, policy, paused);
      setV((p) => (JSON.stringify(p) === JSON.stringify(n) ? p : n));
    }, 1000 / hz);
    return () => window.clearInterval(id);
  }, [fault, policy, paused, hz]);
  return v;
}
void OUT;
