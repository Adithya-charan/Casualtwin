// Articulated six-axis arm: kinematics, pick-and-place plan and a frame-rate-independent stepper.
// Pure functions and plain data (no React, no three.js) so the motion can be unit-tested.
//
// Frame: the robot's own local frame (metres, before the ContextPart scale). J1 turns about +Y; J2, J3 and J5 turn about
// the arm's local Z axis (positive angle tips the link toward -X in its plane); J4 rolls about the forearm axis and J6
// about the tool axis. All angles are radians. This is a *visual* model of an arm: nothing here is robot telemetry.

import { BIN, INSP, OUT, PRODUCT_W, ROBOT_S, TRAY_SLOTS, binSlotRobot, cncOutsideWorld, cncPartWorld, pickTarget, toRobot, traySlotRobot } from "./layout";

export type Joints = [number, number, number, number, number, number];
export const JOINT_NAMES = ["J1 base", "J2 shoulder", "J3 elbow", "J4 forearm roll", "J5 wrist bend", "J6 flange roll"] as const;

export const SHOULDER_Y = 0.86; // J2 pivot height above the floor
export const L1 = 1.0; // J2 -> J3 (upper arm)
export const L2 = 0.9; // J3 -> J5 (forearm incl. the J4 housing)
export const TOOL = 0.33; // J5 -> gripper grip centre

export const HOME: Joints = [0.5, -0.45, 1.05, 0, 0.5, 0];
export const LIMITS: readonly (readonly [number, number])[] = [
  [-3.05, 3.05], [-1.6, 0.8], [-2.4, 2.4], [-3.05, 3.05], [-2.2, 2.2], [-6.2, 6.2],
];
/** Peak joint speeds (rad/s) of the minimum-jerk profile at 100 % speed. */
export const VMAX: readonly number[] = [1.8, 0.9, 1.0, 2.0, 1.8, 2.5];

/** Grip centre of the part waiting on the conveyor, derived from the real belt geometry (see layout.ts). */
export const PICK = pickTarget();
export const TRAVEL_Y = 1.1; // grip-centre height while moving between the belt and the tray (clear of the belt guards, tray and floor)
/** Workpiece edge in robot-local units. */
export const WORKPIECE = PRODUCT_W / ROBOT_S;

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const clampJoints = (j: Joints): Joints => j.map((v, i) => clamp(v, LIMITS[i]![0], LIMITS[i]![1])) as Joints;

/** Joints that put the grip centre at (x, y, z) with the tool pointing straight down (elbow up). Null when out of reach. */
export function solveDown(x: number, y: number, z: number, j6 = 0): Joints | null {
  const psi = Math.atan2(-z, x);
  const r = Math.hypot(x, z);
  const wy = y + TOOL;
  const dx = r;
  const dy = wy - SHOULDER_Y;
  const d = Math.hypot(dx, dy);
  if (d > L1 + L2 - 1e-6 || d < Math.abs(L1 - L2) + 1e-6) return null;
  const alpha = Math.atan2(dx, dy); // angle of the shoulder->wrist line from vertical, toward +radial
  const beta = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
  const psi1 = alpha - beta; // upper arm, elbow up
  const ex = L1 * Math.sin(psi1);
  const ey = L1 * Math.cos(psi1);
  const psi2 = Math.atan2(dx - ex, dy - ey); // forearm direction
  const j2 = -psi1;
  const j3 = psi1 - psi2;
  const j5 = -Math.PI + psi2;
  return [psi, j2, j3, 0, j5, j6];
}

export interface Vec3 { x: number; y: number; z: number }
/** Elbow, wrist (J5) and grip-centre positions for J4 = 0 (planar arm turned by J1). */
export function forward(j: Joints): { elbow: Vec3; wrist: Vec3; tip: Vec3 } {
  const [j1, j2, j3, , j5] = j;
  const rad = (r: number, y: number): Vec3 => ({ x: r * Math.cos(j1), y, z: -r * Math.sin(j1) });
  const a1 = j2;
  const a2 = j2 + j3;
  const a3 = j2 + j3 + j5;
  const er = -L1 * Math.sin(a1), ey = SHOULDER_Y + L1 * Math.cos(a1);
  const wr = er - L2 * Math.sin(a2), wy = ey + L2 * Math.cos(a2);
  const tr = wr - TOOL * Math.sin(a3), ty = wy + TOOL * Math.cos(a3);
  return { elbow: rad(er, ey), wrist: rad(wr, wy), tip: rad(tr, ty) };
}

/** Conditions a segment can wait for before it starts (see line.ts for how the production line sets them). */
export type Gate = "part" | "cncReady" | "cncDone" | "inspReady" | "scanDone" | "outFree";
export type Gates = Partial<Record<Gate, boolean>>;
export type Station = "belt" | "cnc" | "inspect" | "out" | "reject";

export type RobotEvent = "grab" | "release" | "cycle" | `${"grab" | "release" | "start" | "clear"}:${Station}`;

export type RobotLabel = "Idle" | "Moving" | "Picking" | "Carrying" | "Placing" | "Returning";

export interface Segment {
  label: RobotLabel;
  to: Joints;
  /** target gripper opening, 0 closed .. 1 open */
  grip: number;
  /** minimum duration (s) at 100 % speed */
  min: number;
  /** event fired when the segment completes */
  done?: RobotEvent;
  /** the segment may only start when this condition holds (the arm idles where it is until then) */
  gate?: Gate;
}

function pose(x: number, y: number, z: number, j6: number, what: string): Joints {
  const s = solveDown(x, y, z, j6);
  // an unreachable target is a layout bug: fail loudly instead of clamping the arm into a smaller motion
  if (!s) throw new Error(`robot target "${what}" is out of reach: (${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)}) robot-local`);
  return s;
}

/** J6 that turns the gripper so its fingers sit square to the faces of a part that lies axis-aligned in the world (J1 - J6 = multiple of 90 deg). */
export const alignedJ6 = (psi: number): number => psi - Math.round(psi / (Math.PI / 2)) * (Math.PI / 2);

const pickPsi = Math.atan2(-PICK.z, PICK.x);
const aPick = pose(PICK.x, TRAVEL_Y, PICK.z, alignedJ6(pickPsi), "conveyor approach");
const pickAt = pose(PICK.x, PICK.y, PICK.z, alignedJ6(pickPsi), "conveyor pick");

/** One production cycle per tray slot (starts and ends at HOME). Segment indices are the same in every plan. */
function buildPlan(slot: number): readonly Segment[] {
  const t = traySlotRobot(slot);
  const j6 = alignedJ6(Math.atan2(-t.z, t.x));
  const aPlace = pose(t.x, TRAVEL_Y, t.z, j6, `tray slot ${slot + 1} approach`);
  const placeAt = pose(t.x, t.y, t.z, j6, `tray slot ${slot + 1} place`);
  return [
    { label: "Idle", to: HOME, grip: 1, min: 0.8 },
    { label: "Moving", to: aPick, grip: 1, min: 1.0, gate: "part" }, // rotate toward the conveyor, shoulder and elbow extend over the part
    { label: "Picking", to: pickAt, grip: 1, min: 0.8 }, // lower to the part with the gripper open
    { label: "Picking", to: pickAt, grip: 0, min: 0.6, done: "grab" }, // close: the part is now carried
    { label: "Carrying", to: aPick, grip: 0, min: 0.7 }, // lift clear of the belt
    { label: "Carrying", to: aPlace, grip: 0, min: 1.2 }, // transfer across the cell to the tray
    { label: "Placing", to: placeAt, grip: 0, min: 0.8 }, // lower into the tray slot
    { label: "Placing", to: placeAt, grip: 1, min: 0.6, done: "release" }, // open: the part stays in the tray
    { label: "Placing", to: aPlace, grip: 1, min: 0.6 },
    { label: "Returning", to: HOME, grip: 1, min: 1.2 },
  ];
}

// ------------------------------------------------------------------------------------------------ production line
// Stations (all from layout.ts): CNC loading position behind its door, inspection platform, output conveyor, rejection bin.
const rl = (v: { x: number; y: number; z: number }): { x: number; y: number; z: number } => v;
const j6At = (x: number, z: number): number => alignedJ6(Math.atan2(-z, x));
const lineTargets = (() => {
  const cncP = rl(toRobot(cncPartWorld(0)));
  const cncO = rl(toRobot(cncOutsideWorld()));
  const insP = { x: INSP.x, y: (0.6 / ROBOT_S) + WORKPIECE / 2, z: INSP.z };
  const outP = { x: OUT.dropX, y: OUT.top + WORKPIECE / 2, z: OUT.z };
  const jc = j6At(cncP.x, cncP.z);
  return {
    cncOut: pose(cncO.x, cncO.y, cncO.z, j6At(cncO.x, cncO.z), "CNC door waypoint"),
    cncAbove: pose(cncP.x, cncP.y + 0.12, cncP.z, jc, "CNC fixture approach"),
    cncAt: pose(cncP.x, cncP.y, cncP.z, jc, "CNC fixture"),
    insAbove: pose(insP.x, TRAVEL_Y, insP.z, j6At(insP.x, insP.z), "inspection approach"),
    insAt: pose(insP.x, insP.y, insP.z, j6At(insP.x, insP.z), "inspection platform"),
    outAbove: pose(outP.x, TRAVEL_Y, outP.z, j6At(outP.x, outP.z), "output conveyor approach"),
    outAt: pose(outP.x, outP.y, outP.z, j6At(outP.x, outP.z), "output conveyor"),
    cncP, insP, outP,
  };
})();
export const LINE_POINTS = lineTargets;

/** One full production cycle (32 segments, HOME to HOME). `reject` = bin slot index for a failed part, or -1 for a passed part. */
function buildLinePlan(reject: number): readonly Segment[] {
  const T = lineTargets;
  const bin = reject >= 0 ? binSlotRobot(reject) : null;
  const jb = bin ? j6At(bin.x, bin.z) : 0;
  const aSort = bin ? pose(bin.x, TRAVEL_Y, bin.z, jb, `bin slot ${reject + 1} approach`) : T.outAbove;
  const sortAt = bin ? pose(bin.x, bin.y, bin.z, jb, `bin slot ${reject + 1}`) : T.outAt;
  const at: Station = bin ? "reject" : "out";
  return [
    { label: "Idle", to: HOME, grip: 1, min: 0.8 }, // 0
    { label: "Moving", to: aPick, grip: 1, min: 1.0, gate: "part" }, // 1  input conveyor
    { label: "Picking", to: pickAt, grip: 1, min: 0.8 }, // 2
    { label: "Picking", to: pickAt, grip: 0, min: 0.6, done: "grab:belt" }, // 3
    { label: "Carrying", to: aPick, grip: 0, min: 0.7 }, // 4
    { label: "Carrying", to: T.cncOut, grip: 0, min: 1.4, gate: "cncReady" }, // 5  to the open CNC door (waits until the CNC is empty and open)
    { label: "Carrying", to: T.cncAbove, grip: 0, min: 0.9 }, // 6  through the door, above the fixture
    { label: "Placing", to: T.cncAt, grip: 0, min: 0.7 }, // 7
    { label: "Placing", to: T.cncAt, grip: 1, min: 0.6, done: "release:cnc" }, // 8
    { label: "Placing", to: T.cncAbove, grip: 1, min: 0.6 }, // 9
    { label: "Returning", to: T.cncOut, grip: 1, min: 0.8, done: "start:cnc" }, // 10 clear of the machine: door closes, machining starts
    { label: "Returning", to: HOME, grip: 1, min: 1.2 }, // 11 stand by at home while the CNC machines
    { label: "Moving", to: T.cncOut, grip: 1, min: 1.4, gate: "cncDone" }, // 12 door open, part machined
    { label: "Moving", to: T.cncAbove, grip: 1, min: 0.9 }, // 13
    { label: "Picking", to: T.cncAt, grip: 1, min: 0.7 }, // 14
    { label: "Picking", to: T.cncAt, grip: 0, min: 0.6, done: "grab:cnc" }, // 15
    { label: "Carrying", to: T.cncAbove, grip: 0, min: 0.6 }, // 16
    { label: "Carrying", to: T.cncOut, grip: 0, min: 0.8, done: "clear:cnc" }, // 17
    { label: "Carrying", to: T.insAbove, grip: 0, min: 1.2, gate: "inspReady" }, // 18 to the inspection platform
    { label: "Placing", to: T.insAt, grip: 0, min: 0.8 }, // 19
    { label: "Placing", to: T.insAt, grip: 1, min: 0.6, done: "release:inspect" }, // 20
    { label: "Placing", to: T.insAbove, grip: 1, min: 0.6, done: "start:inspect" }, // 21 clear: the scanner starts
    { label: "Returning", to: HOME, grip: 1, min: 1.0 }, // 22 stand by while the part is scanned
    { label: "Moving", to: T.insAbove, grip: 1, min: 1.2, gate: "scanDone" }, // 23 result known
    { label: "Picking", to: T.insAt, grip: 1, min: 0.8 }, // 24
    { label: "Picking", to: T.insAt, grip: 0, min: 0.6, done: "grab:inspect" }, // 25
    { label: "Carrying", to: T.insAbove, grip: 0, min: 0.7, done: "clear:inspect" }, // 26
    { label: "Carrying", to: aSort, grip: 0, min: 1.3, gate: bin ? undefined : "outFree" }, // 27 PASS: output conveyor; FAIL: rejection bin
    { label: "Placing", to: sortAt, grip: 0, min: 0.9 }, // 28
    { label: "Placing", to: sortAt, grip: 1, min: 0.6, done: `release:${at}` }, // 29
    { label: "Placing", to: aSort, grip: 1, min: 0.6 }, // 30
    { label: "Returning", to: HOME, grip: 1, min: 1.2 }, // 31
  ];
}

export const LINE_PASS: readonly Segment[] = buildLinePlan(-1);
export const LINE_FAIL: readonly (readonly Segment[])[] = Array.from({ length: BIN.cap }, (_, k) => buildLinePlan(k));

export const PLANS: readonly (readonly Segment[])[] = Array.from({ length: TRAY_SLOTS }, (_, k) => buildPlan(k));
/** Slot-0 plan: the segment indices and labels are identical for every slot. */
export const CYCLE: readonly Segment[] = PLANS[0]!;
export const POSE = { aPick, pickAt } as const;

/** Minimum-jerk easing: zero speed and acceleration at both ends. */
export const ease = (t: number): number => {
  const u = clamp(t, 0, 1);
  return u * u * u * (10 - 15 * u + 6 * u * u);
};

export function segmentDuration(from: Joints, seg: Segment): number {
  let t = seg.min;
  for (let i = 0; i < 6; i++) t = Math.max(t, (1.875 * Math.abs(seg.to[i]! - from[i]!)) / VMAX[i]!);
  return t;
}



export interface Runtime {
  joints: Joints;
  grip: number; // 0 closed .. 1 open
  holding: boolean;
  seg: number;
  segT: number; // seconds elapsed in the segment at 100 % speed
  segDur: number;
  from: Joints;
  fromGrip: number;
  speed: number; // current time-scale 0..1 (ramps; never jumps)
  label: RobotLabel;
  events: RobotEvent[];
  /** tray slot the current cycle places into */
  slot: number;
  /** completed pick-and-place cycles (a cycle counts when the part was released into the tray) */
  cycles: number;
  /** the part of the current cycle has been released into the tray */
  released: boolean;
  /** idle at home waiting for the conveyor to bring a part to the pick station */
  waiting: boolean;
  /** what the arm is waiting for (null when it is not waiting) */
  waitFor: Gate | null;
  /** production-line mode (LINE_PASS / LINE_FAIL plans) instead of the three-slot tray demo */
  line: boolean;
  /** outcome of the part now being handled and the bin slot a failed part goes to */
  variant: "pass" | "fail";
  binSlot: number;
}

/** The plan the arm is following. */
export function planOf(rt: Runtime): readonly Segment[] {
  return rt.line ? (rt.variant === "fail" ? LINE_FAIL[rt.binSlot]! : LINE_PASS) : PLANS[rt.slot]!;
}
/** Index of the last segment (the move back to HOME) of the current plan. */
export const lastSegmentOf = (rt: Runtime): number => planOf(rt).length - 1;

export function createRuntime(): Runtime {
  return { joints: [...HOME] as Joints, grip: 1, holding: false, seg: 0, segT: 0, segDur: 0.8, from: [...HOME] as Joints, fromGrip: 1, speed: 0, label: "Idle", events: [], slot: 0, cycles: 0, released: false, waiting: false, waitFor: null, line: false, variant: "pass", binSlot: 0 };
}

const SPEED_RAMP = 2.0; // time-scale change per second: a stop takes at most half a second

function ramp(rt: Runtime, target: number, dt: number): void {
  const d = target - rt.speed;
  rt.speed += clamp(d, -SPEED_RAMP * dt, SPEED_RAMP * dt);
}

/** Restart the cycle from wherever the arm is, so the next segment is a smooth move toward the first waypoint. */
export function beginCycle(rt: Runtime, index = 0): void {
  const plan = planOf(rt);
  rt.seg = index;
  rt.segT = 0;
  rt.from = [...rt.joints] as Joints;
  rt.fromGrip = rt.grip;
  rt.segDur = segmentDuration(rt.from, plan[index]!);
  rt.label = plan[index]!.label;
}

/** Index of the last segment (the move back to HOME). */
export const LAST_SEGMENT = CYCLE.length - 1;

/**
 * Automatic mode: advance the pick-and-place cycle by `dt` seconds at time-scale `target`.
 * `partReady` says a part waits at the pick station; the approach to the conveyor does not start without one.
 */
export function stepAuto(rt: Runtime, dt: number, target: number, partReady = true, gates?: Gates): void {
  ramp(rt, target, dt);
  let left = dt * rt.speed;
  rt.waiting = false;
  rt.waitFor = null;
  for (let guard = 0; guard < 64; guard++) {
    const plan = planOf(rt);
    const seg = plan[rt.seg]!;
    if (seg.gate && rt.segT === 0 && !(seg.gate === "part" ? partReady : gates?.[seg.gate] ?? true)) { rt.waiting = true; rt.waitFor = seg.gate; break; }
    if (left <= 0) break;
    const step = Math.min(left, rt.segDur - rt.segT);
    rt.segT += step;
    left -= step;
    const k = ease(rt.segT / rt.segDur);
    for (let i = 0; i < 6; i++) rt.joints[i] = rt.from[i]! + (seg.to[i]! - rt.from[i]!) * k;
    rt.grip = rt.fromGrip + (seg.grip - rt.fromGrip) * k;
    if (rt.segT < rt.segDur - 1e-9) break;
    if (seg.done) {
      rt.events.push(seg.done);
      if (seg.done.startsWith("release")) {
        rt.holding = false;
        if (seg.done === "release" || seg.done === "release:out" || seg.done === "release:reject") rt.released = true;
      } else if (seg.done.startsWith("grab")) rt.holding = true;
    }
    let next = rt.seg + 1;
    if (next >= plan.length) {
      next = 0;
      if (rt.released) {
        rt.released = false;
        rt.cycles += 1;
        if (!rt.line) rt.slot = rt.cycles % TRAY_SLOTS;
        else rt.variant = "pass";
        rt.events.push("cycle");
      }
    }
    beginCycle(rt, next);
  }
  rt.label = rt.waiting ? (rt.holding ? "Carrying" : "Idle") : planOf(rt)[rt.seg]!.label;
}

/** Manual mode: each joint moves toward its target at no more than its own speed limit (smoothed), so joints stay independent. */
export function stepManual(rt: Runtime, dt: number, targets: Joints, gripTarget: number, speedTarget: number): void {
  ramp(rt, speedTarget, dt);
  const k = rt.speed;
  for (let i = 0; i < 6; i++) {
    const want = clamp(targets[i]!, LIMITS[i]![0], LIMITS[i]![1]);
    const err = want - rt.joints[i]!;
    // proportional approach limited by the joint's speed: decelerates into the target, never exceeds VMAX
    const v = clamp(err * 4, -VMAX[i]!, VMAX[i]!) * k;
    rt.joints[i] = rt.joints[i]! + clamp(v * dt, -Math.abs(err), Math.abs(err));
  }
  const ge = gripTarget - rt.grip;
  rt.grip += clamp(ge * 6 * k * dt, -Math.abs(ge), Math.abs(ge));
  rt.label = "Moving";
}
