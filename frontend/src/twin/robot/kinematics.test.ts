import { beforeEach, describe, expect, it } from "vitest";
import { BELT_SPEED, cell, dropHeldOnBelt, emptyTray, grab, release, resetCell, stationPart, stepBelt } from "./cell";
import { HOME, LAST_SEGMENT, LIMITS, PICK, PLANS, POSE, TOOL, TRAVEL_Y, alignedJ6, beginCycle, createRuntime, forward, solveDown, stepAuto, stepManual, type Joints } from "./kinematics";
import { BELT_GAP, BELT_GUARD_TOP, BELT_PITCH, CONV_S, FENCE, PICK_BELT_X, ROBOT_POS, ROBOT_S, TRAY_SLOTS, beltWorld, toWorldFromRobot, traySlotRobot, traySlotWorld } from "./layout";

const tipWorld = (j: Joints) => toWorldFromRobot(forward(j).tip);
const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe("robot cell layout: the targets are the real belt and tray positions, and they are reachable", () => {
  it("the conveyor pick station is inside the arm's reach and far from where the arm used to work", () => {
    const base = { x: ROBOT_POS[0], y: 0, z: ROBOT_POS[2] };
    const pick = beltWorld(PICK_BELT_X);
    const horizontal = Math.hypot(pick.x - base.x, pick.z - base.z);
    expect(horizontal).toBeGreaterThan(1.5); // not a tiny motion beside the base
    expect(horizontal).toBeLessThan(1.85 * ROBOT_S); // reach is L1 + L2 = 1.9 robot units
    // PICK (robot-local) corresponds to the belt world position through the layout transform
    const back = toWorldFromRobot(PICK);
    expect(dist(back, pick)).toBeLessThan(1e-9);
  });

  it("inverse kinematics puts the grip centre on every work target with the tool pointing down", () => {
    const targets = [PICK, { x: PICK.x, y: TRAVEL_Y, z: PICK.z }, ...Array.from({ length: TRAY_SLOTS }, (_, k) => traySlotRobot(k)), ...Array.from({ length: TRAY_SLOTS }, (_, k) => ({ ...traySlotRobot(k), y: TRAVEL_Y }))];
    for (const p of targets) {
      const j = solveDown(p.x, p.y, p.z)!;
      expect(j).not.toBeNull();
      const f = forward(j);
      expect(f.tip.x).toBeCloseTo(p.x, 6);
      expect(f.tip.y).toBeCloseTo(p.y, 6);
      expect(f.tip.z).toBeCloseTo(p.z, 6);
      expect(f.wrist.y - f.tip.y).toBeCloseTo(TOOL, 6);
    }
    expect(solveDown(3, 0.5, 0)).toBeNull(); // out of reach is reported, never clamped
  });

  it("the pick pose actually puts the gripper on the part waiting on the belt, and the place poses on the tray slots", () => {
    expect(dist(tipWorld(POSE.pickAt), beltWorld(PICK_BELT_X))).toBeLessThan(1e-6);
    for (let k = 0; k < TRAY_SLOTS; k++) {
      const place = PLANS[k]![6]!.to;
      expect(dist(tipWorld(place), traySlotWorld(k))).toBeLessThan(1e-6);
    }
  });

  it("every waypoint of every plan is inside the joint limits", () => {
    for (const plan of PLANS) for (const s of plan) s.to.forEach((v, i) => { expect(v).toBeGreaterThanOrEqual(LIMITS[i]![0]); expect(v).toBeLessThanOrEqual(LIMITS[i]![1]); });
  });

  it("J6 squares the gripper to an axis-aligned part (J1 - J6 is a multiple of 90 degrees)", () => {
    for (const psi of [1.78, -0.25, -0.41, 0.3]) {
      const turns = (psi - alignedJ6(psi)) / (Math.PI / 2);
      expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-9);
      expect(Math.abs(alignedJ6(psi))).toBeLessThanOrEqual(Math.PI / 4 + 1e-9);
    }
  });
});

describe("part flow on the conveyor and tray", () => {
  beforeEach(() => resetCell());

  it("the belt brings parts to the stopper one pitch apart and holds the lead part there", () => {
    expect(stationPart()?.x).toBeCloseTo(PICK_BELT_X, 9);
    stepBelt(10, 1);
    const xs = cell.products.map((p) => p.x).sort((a, b) => b - a);
    expect(xs[0]).toBeCloseTo(PICK_BELT_X, 9); // stopped at the stopper
    for (let i = 1; i < xs.length; i++) expect(xs[i - 1]! - xs[i]!).toBeGreaterThanOrEqual(BELT_PITCH - 1e-9);
  });

  it("a paused belt (time-scale 0) does not move", () => {
    const before = cell.products.map((p) => p.x);
    stepBelt(5, 0);
    expect(cell.products.map((p) => p.x)).toEqual(before);
  });

  it("grab takes the lead part off the belt, the next part then advances to the station at belt speed", () => {
    const first = grab(0.001)!;
    expect(first.where).toBe("gripper");
    expect(stationPart()).toBeNull();
    const next = cell.products.filter((p) => p.where === "belt").sort((a, b) => b.x - a.x)[0]!;
    const gap = PICK_BELT_X - next.x;
    expect(gap).toBeCloseTo(BELT_PITCH, 9);
    stepBelt(gap / BELT_SPEED + 0.01, 1);
    expect(stationPart()?.id).toBe(next.id);
  });

  it("released parts stay in their tray slots, and a full tray is emptied back to the feeder end of the belt", () => {
    for (let k = 0; k < TRAY_SLOTS; k++) {
      expect(grab(0)).not.toBeNull();
      expect(release(k, 0)!.where).toBe("tray");
      stepBelt(10, 1);
    }
    expect(cell.products.filter((p) => p.where === "tray").map((p) => p.slot).sort()).toEqual([0, 1, 2]);
    expect(emptyTray()).toBe(TRAY_SLOTS);
    expect(cell.products.filter((p) => p.where === "tray")).toHaveLength(0);
    const onBelt = cell.products.filter((p) => p.where === "belt").sort((a, b) => b.x - a.x);
    expect(onBelt).toHaveLength(cell.products.length);
    for (let i = 1; i < onBelt.length; i++) expect(onBelt[i - 1]!.x - onBelt[i]!.x).toBeGreaterThanOrEqual(BELT_PITCH - 1e-9);
    expect(onBelt[onBelt.length - 1]!.x).toBeGreaterThan(-7); // still on the belt
  });

  it("a part left in the gripper by a reset goes back onto the belt", () => {
    grab(0);
    dropHeldOnBelt();
    expect(cell.products.every((p) => p.where === "belt")).toBe(true);
  });
});

describe("pick-and-place cycle in the real cell", () => {
  it("does not start the approach until a part waits at the pick station", () => {
    const rt = createRuntime();
    beginCycle(rt, 0);
    for (let n = 0; n < 60 * 10; n++) stepAuto(rt, 1 / 60, 1, false);
    expect(rt.waiting).toBe(true);
    expect(rt.seg).toBe(1); // finished the idle segment, holding at the start of the conveyor approach
    expect(rt.joints).toEqual([...HOME]);
    stepAuto(rt, 1 / 60, 1, true);
    stepAuto(rt, 1 / 60, 1, true);
    expect(rt.waiting).toBe(false);
    expect(rt.joints).not.toEqual([...HOME]);
  });

  it("runs five consecutive cycles: the gripper reaches the belt part, carries it across the cell, sets it in the tray and returns home", () => {
    resetCell();
    const rt = createRuntime();
    beginCycle(rt, 0);
    const grabErr: number[] = [];
    const placeErr: number[] = [];
    const cycles: number[] = [];
    let tipMinY = Infinity, travelMax = 0, maxJump = 0, gripMin = 1, gripMax = 0;
    let atPick: { x: number; y: number; z: number } | null = null;
    const moved = new Set<number>();
    let prev: Joints = [...rt.joints] as Joints;
    const fence = FENCE;
    const guardTopRobot = (BELT_GUARD_TOP * CONV_S) / ROBOT_S;
    for (let n = 0; n < 60 * 150; n++) { // 150 s at 60 Hz
      stepAuto(rt, 1 / 60, 1, stationPart() !== null);
      stepBelt(1 / 60, rt.speed);
      const tip = tipWorld(rt.joints);
      for (const e of rt.events.splice(0)) {
        if (e === "grab") {
          const st = stationPart();
          expect(st).not.toBeNull();
          grabErr.push(dist(tip, beltWorld(st!.x)));
          expect(grab(0)).not.toBeNull();
          atPick = tip;
        } else if (e === "release") {
          placeErr.push(dist(tip, traySlotWorld(rt.slot)));
          expect(release(rt.slot, 0)).not.toBeNull();
          if (atPick) travelMax = Math.max(travelMax, Math.hypot(tip.x - atPick.x, tip.z - atPick.z));
        } else if (e === "cycle") {
          cycles.push(rt.cycles);
          if (rt.slot === 0) emptyTray();
        }
      }
      rt.joints.forEach((v, i) => {
        if (Math.abs(v - HOME[i]!) > 0.2) moved.add(i);
        maxJump = Math.max(maxJump, Math.abs(v - prev[i]!));
        if (v < LIMITS[i]![0] - 1e-9 || v > LIMITS[i]![1] + 1e-9) expect.fail(`joint ${i} out of range`);
      });
      prev = [...rt.joints] as Joints;
      gripMin = Math.min(gripMin, rt.grip); gripMax = Math.max(gripMax, rt.grip);

      // collision checks in robot-local metres: elbow, wrist and gripper stay inside the fence, above the floor and clear of the belt guards
      const f = forward(rt.joints);
      for (const [name, pt] of [["elbow", f.elbow], ["wrist", f.wrist], ["tip", f.tip]] as const) {
        expect(pt.x, `${name} x`).toBeGreaterThan(fence.x0);
        expect(pt.x, `${name} x`).toBeLessThan(fence.x1);
        expect(pt.z, `${name} z`).toBeGreaterThan(fence.z0);
        expect(pt.z, `${name} z`).toBeLessThan(fence.z1);
        expect(pt.y, `${name} above floor`).toBeGreaterThan(0.1);
      }
      tipMinY = Math.min(tipMinY, f.tip.y);
      if (f.tip.y < guardTopRobot) {
        const betweenGuards = f.tip.z > BELT_GAP.z0 && f.tip.z < BELT_GAP.z1 && Math.abs(f.tip.x - PICK.x) < 0.4;
        const overTray = f.tip.z > BELT_GAP.z1;
        expect(betweenGuards || overTray, `low tip at (${f.tip.x.toFixed(2)}, ${f.tip.y.toFixed(2)}, ${f.tip.z.toFixed(2)})`).toBe(true);
      }
      if (f.wrist.y < 0.9) expect(f.wrist.x * f.wrist.x + f.wrist.z * f.wrist.z).toBeGreaterThan(0.6 * 0.6); // never through the base turret
    }
    expect(cell.picked).toBeGreaterThanOrEqual(5);
    const inGripper = cell.products.filter((p) => p.where === "gripper").length;
    expect(inGripper).toBeLessThanOrEqual(1);
    expect(cell.placed + inGripper).toBe(cell.picked); // every picked part ends in the tray (or is still being carried)
    expect(cycles.length).toBeGreaterThanOrEqual(5);
    expect(Math.max(...grabErr)).toBeLessThan(0.005); // gripper centred on the part within 5 mm
    expect(Math.max(...placeErr)).toBeLessThan(0.005);
    expect(travelMax).toBeGreaterThan(3); // the gripper carries the part more than 3 m across the cell, belt to tray
    expect([...moved].sort()).toEqual([0, 1, 2, 4, 5]); // J4 is only used manually
    expect(maxJump).toBeLessThan(0.06); // no teleporting between frames (rad per 1/60 s)
    expect(gripMin).toBeLessThan(0.05);
    expect(gripMax).toBeGreaterThan(0.95);
    expect(tipMinY).toBeGreaterThan(0.19);
    expect(cell.recycled).toBeGreaterThanOrEqual(3); // the tray was emptied at least once
    expect(rt.slot).toBe(rt.cycles % TRAY_SLOTS);
  });

  it("the arm travels belt -> tray through the air above the fence height", () => {
    // sample the transfer segment between the lifted pick pose and the lifted place pose
    const plan = PLANS[0]!;
    const a = plan[4]!.to, b = plan[5]!.to;
    let minTip = Infinity, minElbow = Infinity;
    for (let u = 0; u <= 1; u += 0.02) {
      const j = a.map((v, i) => v + (b[i]! - v) * u) as Joints;
      const f = forward(j);
      minTip = Math.min(minTip, f.tip.y); minElbow = Math.min(minElbow, f.elbow.y);
      expect(Math.hypot(f.tip.x, f.tip.z)).toBeGreaterThan(0.9); // clear of the base turret
    }
    expect(minTip).toBeGreaterThan(FENCE.height); // above the fence while crossing
    expect(minElbow).toBeGreaterThan(FENCE.height);
  });

  it("a stop request ramps the time-scale to zero and freezes the arm; resuming continues from the same pose", () => {
    const rt = createRuntime();
    beginCycle(rt, 1);
    for (let n = 0; n < 60; n++) stepAuto(rt, 1 / 60, 1);
    for (let n = 0; n < 40; n++) stepAuto(rt, 1 / 60, 0);
    expect(rt.speed).toBe(0);
    const frozen = [...rt.joints];
    for (let n = 0; n < 60; n++) stepAuto(rt, 1 / 60, 0);
    expect(rt.joints).toEqual(frozen);
    for (let n = 0; n < 30; n++) stepAuto(rt, 1 / 60, 1);
    expect(rt.joints).not.toEqual(frozen);
  });

  it("reset (a move to the last segment) returns smoothly to home", () => {
    const rt = createRuntime();
    beginCycle(rt, 3);
    for (let n = 0; n < 60 * 2; n++) stepAuto(rt, 1 / 60, 1);
    beginCycle(rt, LAST_SEGMENT);
    for (let n = 0; n < 60 * 4; n++) stepAuto(rt, 1 / 60, 1, false);
    HOME.forEach((v, i) => expect(rt.joints[i]!).toBeCloseTo(v, 3));
  });

  it("manual mode moves only the commanded joint, within its limit", () => {
    const rt = createRuntime();
    const t = [...HOME] as Joints;
    t[3] = 2.0; // J4 only
    for (let n = 0; n < 60 * 4; n++) stepManual(rt, 1 / 60, t, 1, 1);
    expect(rt.joints[3]).toBeCloseTo(2.0, 2);
    [0, 1, 2, 4, 5].forEach((i) => expect(rt.joints[i]).toBeCloseTo(HOME[i]!, 6));
    t[3] = 99;
    for (let n = 0; n < 60 * 6; n++) stepManual(rt, 1 / 60, t, 0, 1);
    expect(rt.joints[3]).toBeCloseTo(LIMITS[3]![1], 2);
    expect(rt.grip).toBeLessThan(0.05);
  });
});
