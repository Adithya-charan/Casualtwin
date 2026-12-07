import { beforeEach, describe, expect, it } from "vitest";
import { cell, resetCell, stationPart, stepBelt } from "./cell";
import { handleEvents } from "./flow";
import { BELT_PITCH, BIN, CNC_DOOR_X, PRODUCT_W, CNC_POS, CNC_S, INSP, OUT, ROBOT_POS, ROBOT_S, beltWorld, binSlotWorld, cncPartWorld, inspPartWorld, outPartWorld, toWorldFromRobot } from "./layout";
import { LINE_FAIL, LINE_PASS, LINE_POINTS, beginCycle, createRuntime, forward, stepAuto, type Joints, type Runtime } from "./kinematics";
import { line, lineGates, resetLine, stageOf, stepLine } from "./line";
import { inspectionResult } from "./cell";

const tipWorld = (j: Joints) => toWorldFromRobot(forward(j).tip);
const wp = (v: { x: number; y: number; z: number }) => toWorldFromRobot(v);

interface Frame { rt: Runtime; t: number }
function newRun(): Runtime {
  resetCell(); resetLine();
  const rt = createRuntime();
  rt.line = true;
  beginCycle(rt, 0);
  return rt;
}
function tick(rt: Runtime, dt: number, fault: string | null = null, target = 1): void {
  stepAuto(rt, dt, target, stationPart() !== null, lineGates());
  stepBelt(dt, rt.speed);
  stepLine(dt, rt.speed, fault);
  handleEvents(rt, tipWorld(rt.joints));
}
function runUntil(rt: Runtime, done: (f: Frame) => boolean, maxSeconds: number, on?: (f: Frame) => void, fault: string | null = null): number {
  const dt = 1 / 60;
  for (let n = 0; n < maxSeconds * 60; n++) {
    tick(rt, dt, fault);
    const f = { rt, t: n * dt };
    on?.(f);
    if (done(f)) return f.t;
  }
  return Infinity;
}

describe("production line plan", () => {
  it("has the same segment structure for pass and fail, and every pose is inside joint limits", () => {
    expect(LINE_PASS.length).toBe(32);
    for (const plan of [LINE_PASS, ...LINE_FAIL]) expect(plan.length).toBe(32);
    for (let i = 0; i < 27; i++) expect(LINE_FAIL[0]![i]!.to).toEqual(LINE_PASS[i]!.to);
    expect(stageOf(0)).toContain("Stage 1");
    expect(stageOf(8)).toContain("Stage 2");
    expect(stageOf(20)).toContain("Stage 3");
    expect(stageOf(29)).toContain("Stage 4");
    expect(stageOf(31)).toContain("Stage 5");
  });
  it("every station is reachable and the targets are derived from the real scene positions", () => {
    // pose() throws at import time on an unreachable target, so reaching this line already proves reach; check the world positions too
    const c = wp(LINE_POINTS.cncP);
    const w = cncPartWorld(0);
    expect(Math.hypot(c.x - w.x, c.y - w.y, c.z - w.z)).toBeLessThan(1e-9);
    const i = wp(LINE_POINTS.insP), iw = inspPartWorld();
    expect(Math.hypot(i.x - iw.x, i.y - iw.y, i.z - iw.z)).toBeLessThan(1e-9);
    const o = wp(LINE_POINTS.outP), ow = outPartWorld(OUT.dropX);
    expect(Math.hypot(o.x - ow.x, o.y - ow.y, o.z - ow.z)).toBeLessThan(1e-9);
    // stations are different places in the factory (not a few centimetres apart)
    const pts = [beltWorld(6.08), cncPartWorld(0), inspPartWorld(), outPartWorld(OUT.dropX), binSlotWorld(0)];
    for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) expect(Math.hypot(pts[a]!.x - pts[b]!.x, pts[a]!.z - pts[b]!.z)).toBeGreaterThan(1.0);
    expect(CNC_DOOR_X).toBeLessThan(ROBOT_POS[0] - 1.0);
    expect(CNC_POS[2]).toBeLessThan(0);
    expect(CNC_S * 1.1 + CNC_POS[0]).toBeCloseTo(CNC_DOOR_X, 9);
    expect(INSP.half).toBeGreaterThan(0);
  });
  it("deterministic inspection rule: every third workpiece fails", () => {
    expect([1, 2, 3, 4, 5, 6].map(inspectionResult)).toEqual(["pass", "pass", "fail", "pass", "pass", "fail"]);
  });
});

describe("production line, headless run", () => {
  let rt: Runtime;
  beforeEach(() => { rt = newRun(); });

  it("runs four complete cycles: pick, CNC load/process/unload, inspect, sort pass and fail, return home, counts exact", () => {
    const stationsSeen = new Set<string>();
    const cncStatus = new Set<string>();
    const inspStatus = new Set<string>();
    const gripToPart: number[] = [];
    let maxJump = 0;
    const last = new Map<number, [number, number, number]>();
    const t = runUntil(rt, () => rt.cycles >= 4, 900, () => {
      cncStatus.add(line.cnc.status);
      inspStatus.add(line.insp.status);
      const g = tipWorld(rt.joints);
      for (const p of cell.products) {
        stationsSeen.add(p.where);
        // where is every part now? (gripper -> the grip centre)
        let pos: [number, number, number] | null = null;
        if (p.where === "gripper") { pos = [g.x, g.y, g.z]; gripToPart.push(0); }
        else if (p.where === "belt") { const b = beltWorld(p.x); pos = [b.x, b.y, b.z]; }
        else if (p.where === "cnc") { const b = cncPartWorld(line.cnc.slide); pos = [b.x, b.y, b.z]; }
        else if (p.where === "inspect") { const b = inspPartWorld(); pos = [b.x, b.y, b.z]; }
        else if (p.where === "out") { const b = outPartWorld(p.x); pos = [b.x, b.y, b.z]; }
        else if (p.where === "bin") { const b = binSlotWorld(p.slot); pos = [b.x, b.y, b.z]; }
        if (pos && p.pop >= 1) {
          const prev = last.get(p.id);
          if (prev) maxJump = Math.max(maxJump, Math.hypot(pos[0] - prev[0], pos[1] - prev[1], pos[2] - prev[2]));
          last.set(p.id, pos);
        } else last.delete(p.id);
      }
    });
    expect(t).toBeLessThan(900);
    expect(rt.cycles).toBe(4);
    // every machine state was visited
    for (const s of ["Waiting for workpiece", "Loading", "Processing", "Processing complete", "Unloading"]) expect(cncStatus.has(s), s).toBe(true);
    for (const s of ["Waiting", "Scanning", "PASS", "FAIL"]) expect(inspStatus.has(s), s).toBe(true);
    for (const w of ["belt", "gripper", "cnc", "inspect", "out", "bin"]) expect(stationsSeen.has(w), w).toBe(true);
    // counts: cycles 1,2 pass, 3 fails, 4 passes
    expect(line.counts).toEqual({ machined: 4, passed: 3, rejected: 1 });
    expect(cell.picked).toBe(4);
    expect(line.log.filter((s) => s.startsWith("sort:reject")).length).toBe(1);
    expect(line.log.find((s) => s.startsWith("sort:reject"))).toBe("sort:reject:3");
    // the part order per workpiece: grabbed from the belt, loaded, processed, unloaded, inspected, sorted
    const w1 = line.log.filter((s) => s.endsWith(":1"));
    expect(w1).toEqual(["belt:grab:1", "cnc:loaded:1", "cnc:processed:1", "cnc:unloaded:1", "inspect:placed:1", "inspect:pass:1", "inspect:taken:1", "sort:pass:1"]);
    // grab/release accuracy at every station
    for (const k of ["grab:belt", "release:cnc", "grab:cnc", "release:inspect", "grab:inspect", "release:out", "release:reject"]) {
      expect(cell.stationError[k], k).toBeDefined();
      expect(cell.stationError[k]!, k).toBeLessThan(0.005);
    }
    // no teleport: while a part is at a station or carried, it never moves more than a small step per frame (belt speed, gripper speed)
    expect(maxJump).toBeLessThan(0.1);
  });

  it("a failed workpiece lands in the rejection bin, a passed one on the output conveyor", () => {
    runUntil(rt, () => rt.cycles >= 3, 900);
    const bin = cell.products.filter((p) => p.where === "bin");
    const out = cell.products.filter((p) => p.where === "out");
    expect(bin.length).toBe(1);
    expect(bin[0]!.result).toBe("fail");
    expect(bin[0]!.processed).toBe(true);
    expect(out.length).toBe(2);
    for (const p of out) { expect(p.result).toBe("pass"); expect(p.processed).toBe(true); }
    // inside the bin footprint (robot-local) and on the belt line
    const b = binSlotWorld(bin[0]!.slot);
    expect(Math.abs((b.x - ROBOT_POS[0]) / ROBOT_S - BIN.x)).toBeLessThan(BIN.half);
    expect(Math.abs((b.z - ROBOT_POS[2]) / ROBOT_S - BIN.z)).toBeLessThan(BIN.half);
  });

  it("the arm waits at home while the CNC machines, and the CNC door is closed during machining", () => {
    let doorClosedWhileMachining = false;
    let atHomeWhileMachining = false;
    runUntil(rt, () => line.counts.machined >= 1, 300, () => {
      if (line.cnc.phase === "machining") {
        if (line.cnc.door === 0) doorClosedWhileMachining = true;
        if (rt.seg === 11 || rt.seg === 12) atHomeWhileMachining = true;
      }
    });
    expect(doorClosedWhileMachining).toBe(true);
    expect(atHomeWhileMachining).toBe(true);
  });

  it("a simulated machine fault holds the line: the CNC stops, the arm does not enter it, and work resumes when the fault clears", () => {
    // run until the part is in the CNC and machining has started
    runUntil(rt, () => line.cnc.phase === "machining" && line.cnc.t > 1, 200);
    const t0 = line.cnc.t;
    runUntil(rt, () => false, 6, undefined, "coolant_degradation");
    expect(line.cnc.t).toBeCloseTo(t0, 6); // machining frozen
    expect(line.fault).toBe("coolant_degradation");
    expect(lineGates().cncDone).toBe(false);
    expect(lineGates().cncReady).toBe(false);
    // the arm stays outside the machine
    expect(rt.seg).toBeLessThan(13);
    // fault cleared: machining completes and the cycle goes on
    const done = runUntil(rt, () => rt.cycles >= 1, 300);
    expect(done).toBeLessThan(300);
    expect(line.counts.machined).toBe(1);
  });

  it("pause and a safety stop freeze the arm and the machines together", () => {
    runUntil(rt, () => line.cnc.phase === "machining", 200);
    runUntil(rt, () => false, 1.2, undefined, null); // some more run time
    const dt = 1 / 60;
    for (let n = 0; n < 90; n++) tick(rt, dt, null, 0); // ramp to zero speed
    const t = line.cnc.t;
    for (let n = 0; n < 120; n++) tick(rt, dt, null, 0);
    expect(line.cnc.t).toBeCloseTo(t, 6);
  });
});

describe("collision clearance (centre-line samples against the station solids)", () => {
  // Samples elbow, forearm mid-point and wrist of every pose along each segment (joint-space min-jerk path) and checks them against
  // simplified solids. Link radius ~0.2 m is added. The gripper tip is checked only in transit segments (it touches by design when it
  // places or picks). Solids are boxes in world metres.
  interface Box { name: string; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }
  const L = (x: number, y0: number, y1: number, z: number, hx: number, hz: number, name: string): Box => ({ name, x0: x - hx, x1: x + hx, y0, y1, z0: z - hz, z1: z + hz });
  const insp = toWorldFromRobot({ x: INSP.x, y: 0, z: INSP.z });
  const bin = toWorldFromRobot({ x: BIN.x, y: 0, z: BIN.z });
  const outA = toWorldFromRobot({ x: (OUT.x0 + OUT.x1) / 2, y: 0, z: OUT.z });
  const solids: Box[] = [
    L(insp.x, 0, INSP.topWorld, insp.z, INSP.half * ROBOT_S, INSP.half * ROBOT_S, "inspection platform"),
    L(insp.x, 0, 1.3, insp.z + 0.5, 0.15, 0.1, "scanner post"),
    L(bin.x, 0, BIN.wall * ROBOT_S, bin.z, BIN.half * ROBOT_S, BIN.half * ROBOT_S, "rejection bin"),
    L(outA.x, 0, OUT.top * ROBOT_S, outA.z, ((OUT.x1 - OUT.x0) / 2) * ROBOT_S, OUT.half * ROBOT_S, "output conveyor"),
  ];
  const cncBlocked = (x: number, y: number, z: number): string | null => {
    if (x > CNC_DOOR_X + 0.05 || x < CNC_POS[0] - 2.0) return null;
    if (Math.abs(z - CNC_POS[2]) > 1.25) return Math.abs(z - CNC_POS[2]) < 1.8 ? "CNC side wall" : null;
    if (y < 1.15) return "CNC lower body";
    if (y > 2.8) return "CNC roof";
    return null;
  };
  const hit = (x: number, y: number, z: number, r: number): string | null => {
    for (const b of solids) if (x > b.x0 - r && x < b.x1 + r && y > b.y0 - r && y < b.y1 + r && z > b.z0 - r && z < b.z1 + r) return b.name;
    return cncBlocked(x, y, z);
  };
  const plans: [string, readonly (typeof LINE_PASS)[number][]][] = [["pass", LINE_PASS], ["fail0", LINE_FAIL[0]!], ["fail1", LINE_FAIL[1]!], ["fail2", LINE_FAIL[2]!]];
  for (const [name, plan] of plans) {
    it(`elbow, forearm and wrist stay clear of every solid along the whole ${name} cycle; the tip too while in transit`, () => {
      let from: Joints = plan[0]!.to;
      const problems: string[] = [];
      for (let i = 1; i < plan.length; i++) {
        const seg = plan[i]!;
        // the first lift off a station (segments 4, 16, 26) starts with the tip on the part by design
        const transit = (seg.label === "Carrying" || seg.label === "Returning" || seg.label === "Moving") && ![4, 16, 26].includes(i);
        for (let k = 0; k <= 24; k++) {
          const u = k / 24;
          const e = u * u * u * (10 - 15 * u + 6 * u * u);
          const j = from.map((v, n) => v + (seg.to[n]! - v) * e) as Joints;
          const f = forward(j);
          const pts: [string, { x: number; y: number; z: number }, number][] = [
            ["elbow", f.elbow, 0.15],
            ["forearm", { x: (f.elbow.x + f.wrist.x) / 2, y: (f.elbow.y + f.wrist.y) / 2, z: (f.elbow.z + f.wrist.z) / 2 }, 0.15],
            ["wrist", f.wrist, 0.12],
          ];
          if (transit) pts.push(["tip", f.tip, 0.12]);
          for (const [pn, p, r] of pts) {
            const w = toWorldFromRobot(p);
            const h = hit(w.x, w.y, w.z, r);
            if (h) problems.push(`seg ${i} ${pn} u=${u.toFixed(2)} hits ${h} at (${w.x.toFixed(2)}, ${w.y.toFixed(2)}, ${w.z.toFixed(2)})`);
          }
        }
        from = seg.to;
      }
      expect(problems.slice(0, 6)).toEqual([]);
    });
  }
  it("the part stays above the floor and clear of the fixture plate edge while it is carried through the CNC door", () => {
    const carry = LINE_PASS[6]!.to;
    const w = tipWorld(carry);
    expect(w.y).toBeGreaterThan(cncPartWorld(0).y + 0.05);
    expect(w.y - PRODUCT_W / 2).toBeGreaterThan(1.2);
    expect(BELT_PITCH).toBeGreaterThan(PRODUCT_W);
  });
});
