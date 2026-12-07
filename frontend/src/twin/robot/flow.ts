// Robot event handling shared by the 3D scene and the headless tests: when the gripper closes on / opens over a part, the part
// changes owner (belt/CNC/inspection -> gripper -> CNC/inspection/output/bin/tray) and the production line is told.
// `grip` is the grip-centre in world metres (the scene reads it from the tool marker; tests compute it from forward kinematics).

import { cell, countAt, emptyTray, grab, grabAt, release, releaseAt, shipOutputs, stationPart, type Product } from "./cell";
import { onLineEvent, line } from "./line";
import { beltWorld, binSlotWorld, cncPartWorld, inspPartWorld, outPartWorld, OUT, traySlotWorld, type V3 } from "./layout";
import type { Runtime, RobotEvent, Station } from "./kinematics";

const dist = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function stationTarget(at: Station, rt: Runtime): V3 | null {
  switch (at) {
    case "belt": { const st = stationPart(); return st ? beltWorld(st.x) : null; }
    case "cnc": return cncPartWorld(line.cnc.slide);
    case "inspect": return inspPartWorld();
    case "out": return outPartWorld(OUT.dropX);
    case "reject": return binSlotWorld(rt.binSlot);
  }
}

/** Drain `rt.events`. Call once per frame after stepping the arm. */
export function handleEvents(rt: Runtime, grip: V3 | null): void {
  while (rt.events.length) {
    const e = rt.events.shift() as RobotEvent;
    if (e === "cycle") {
      if (!rt.line && rt.slot === 0) emptyTray(); // three parts placed: the tray is emptied back to the feeder
      if (rt.line) shipOutputs();
      continue;
    }
    if (!grip) continue;
    if (e === "grab") {
      const st = stationPart();
      const w = st ? beltWorld(st.x) : null;
      rt.holding = grab(w ? dist(grip, w) : Infinity) !== null;
    } else if (e === "release") {
      release(rt.slot, dist(grip, traySlotWorld(rt.slot)));
    } else {
      const [kind, at] = e.split(":") as ["grab" | "release" | "start" | "clear", Station];
      const t = stationTarget(at, rt);
      let p: Product | null = null;
      if (kind === "grab") {
        p = grabAt(at, t ? dist(grip, t) : Infinity);
        rt.holding = p !== null;
        if (at === "inspect" && p?.result) {
          rt.variant = p.result;
          rt.binSlot = countAt("bin") % 3;
        }
      } else if (kind === "release") {
        p = releaseAt(at, t ? dist(grip, t) : Infinity, rt.binSlot);
      } else p = null;
      onLineEvent(e, p ?? (kind === "start" || kind === "clear" ? null : p));
    }
  }
  void cell;
}
