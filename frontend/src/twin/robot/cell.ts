// Part flow of the robot cell: workpieces ride the conveyor, wait at the pick station, are carried by the gripper and set in the
// output tray, and the tray is emptied back onto the feeder when it is full. Each workpiece is ONE object whose `where` changes
// (belt -> gripper -> tray -> belt); nothing is hidden or swapped. Pure logic so it can be unit-tested without a renderer.
// Illustrative only: there is no conveyor or robot telemetry in the backend.

import { BELT_PITCH, BELT_START_X, BIN, FAIL_EVERY, OUT, PICK_BELT_X, TRAY_SLOTS } from "./layout";

export type Where = "belt" | "gripper" | "tray" | "cnc" | "inspect" | "out" | "bin";
export type Station = "belt" | "cnc" | "inspect" | "out" | "reject";
export interface Product {
  id: number;
  where: Where;
  /** conveyor-local x while on the belt */
  x: number;
  /** tray slot while in the tray */
  slot: number;
  /** 0..1 scale-in used when a part re-enters the feeder */
  pop: number;
  /** production-line workpiece number (assigned when the robot takes the part from the input conveyor; 0 = none yet) */
  serial: number;
  /** machined by the (simulated) CNC */
  processed: boolean;
  /** simulated inspection result */
  result: "pass" | "fail" | null;
}
export interface CellState {
  products: Product[];
  picked: number;
  placed: number;
  recycled: number;
  /** distance (m) between the gripper's grip centre and the part at the moment of the last grab / release; null before the first one */
  lastGrabError: number | null;
  lastPlaceError: number | null;
  /** production line: last grab / release error (metres) per station, and the running workpiece serial */
  stationError: Record<string, number>;
  serial: number;
  shipped: number;
}

export const PRODUCT_COUNT = 8;
/** Belt speed in conveyor-local units per second at 100 % time-scale (0.35 x 1.3 = 0.455 m/s). */
export const BELT_SPEED = 0.35;

function initialProducts(): Product[] {
  // the lead part already waits at the station; the others queue behind it one pitch apart
  return Array.from({ length: PRODUCT_COUNT }, (_, i) => ({ id: i, where: "belt" as Where, x: PICK_BELT_X - i * BELT_PITCH, slot: 0, pop: 1, serial: 0, processed: false, result: null }));
}

export const cell: CellState = { products: initialProducts(), picked: 0, placed: 0, recycled: 0, lastGrabError: null, lastPlaceError: null, stationError: {}, serial: 0, shipped: 0 };

export function resetCell(): void {
  cell.products = initialProducts();
  cell.picked = 0;
  cell.placed = 0;
  cell.recycled = 0;
  cell.lastGrabError = null;
  cell.lastPlaceError = null;
  cell.stationError = {};
  cell.serial = 0;
  cell.shipped = 0;
}

const onBelt = (): Product[] => cell.products.filter((p) => p.where === "belt").sort((a, b) => b.x - a.x);

/** The part waiting at the pick station, if any (it has reached the stopper and nothing has picked it yet). */
export function stationPart(): Product | null {
  const lead = onBelt()[0];
  return lead && lead.x >= PICK_BELT_X - 1e-6 && lead.pop >= 1 ? lead : null;
}

/** Advance the belt by `dt` seconds at time-scale `speed` (0 = stopped). The lead part stops at the stopper; followers keep their pitch. */
export function stepBelt(dt: number, speed: number): void {
  const list = onBelt();
  let limit = PICK_BELT_X;
  for (const p of list) {
    p.x = Math.max(p.x, Math.min(p.x + BELT_SPEED * speed * dt, limit)); // never backwards, never past the stopper or the part ahead
    limit = p.x - BELT_PITCH;
  }
  // output conveyor: parts ride to the end stop and queue there
  const outs = cell.products.filter((p) => p.where === "out").sort((a, b) => b.x - a.x);
  let outLimit = OUT.endX;
  for (const p of outs) {
    p.x = Math.max(p.x, Math.min(p.x + BELT_SPEED * speed * dt, outLimit));
    outLimit = p.x - OUT.pitch;
  }
  for (const p of cell.products) if (p.pop < 1) p.pop = Math.min(1, p.pop + dt * speed * 2.5);
}

/** The gripper closes on the part at the station: it leaves the belt and is carried. Returns it, or null when nothing is there. */
export function grab(errorMetres: number): Product | null {
  const p = stationPart();
  if (!p) return null;
  p.where = "gripper";
  cell.picked += 1;
  cell.lastGrabError = errorMetres;
  return p;
}

/** The carried part is released into tray slot `slot`. */
export function release(slot: number, errorMetres: number): Product | null {
  const p = cell.products.find((q) => q.where === "gripper");
  if (!p) return null;
  p.where = "tray";
  p.slot = slot;
  cell.placed += 1;
  cell.lastPlaceError = errorMetres;
  return p;
}

/** The tray is full: the parts go back to the feeder end of the belt (an operator emptying the tray), so the loop never runs dry. */
export function emptyTray(): number {
  const inTray = cell.products.filter((p) => p.where === "tray");
  let rear = onBelt().reduce((m, p) => Math.min(m, p.x), PICK_BELT_X + BELT_PITCH);
  for (const p of inTray.sort((a, b) => a.slot - b.slot)) {
    rear = Math.max(BELT_START_X, rear - BELT_PITCH);
    p.where = "belt";
    p.x = rear;
    p.pop = 0;
    cell.recycled += 1;
  }
  return inTray.length;
}

/** A part that was in the gripper when the operator pressed Reset goes back onto the belt at the station. */
export function dropHeldOnBelt(): void {
  const p = cell.products.find((q) => q.where === "gripper");
  if (!p) return;
  p.processed = false; p.result = null; p.serial = 0;
  const others = onBelt();
  const stationTaken = others.length > 0 && others[0]!.x > PICK_BELT_X - BELT_PITCH / 2;
  p.where = "belt";
  // back at the station when it is free, otherwise at the feeder end of the queue
  p.x = stationTaken ? Math.max(BELT_START_X, others.reduce((m, q) => Math.min(m, q.x), PICK_BELT_X) - BELT_PITCH) : PICK_BELT_X;
  p.pop = 1;
}

export const TRAY_CAPACITY = TRAY_SLOTS;

// ------------------------------------------------------------------------------------------ production line
/** Deterministic simulated inspection rule: every FAIL_EVERY-th workpiece fails. Not a measurement. */
export const inspectionResult = (serial: number): "pass" | "fail" => (serial % FAIL_EVERY === 0 ? "fail" : "pass");

const held = (): Product | undefined => cell.products.find((p) => p.where === "gripper");

/** The gripper closes on the part at `at`; it leaves its station and is carried. Returns it, or null when nothing is there. */
export function grabAt(at: Station, errorMetres: number): Product | null {
  let p: Product | null | undefined = null;
  if (at === "belt") {
    p = stationPart();
    if (p) { cell.serial += 1; p.serial = cell.serial; p.processed = false; p.result = null; cell.picked += 1; }
  } else p = cell.products.find((q) => q.where === (at === "cnc" ? "cnc" : "inspect"));
  if (!p) return null;
  p.where = "gripper";
  cell.stationError[`grab:${at}`] = errorMetres;
  return p;
}

/** The carried part is released at `at` (a bin slot index is passed for the rejection bin). */
export function releaseAt(at: Station, errorMetres: number, slot = 0): Product | null {
  const p = held();
  if (!p) return null;
  p.where = at === "cnc" ? "cnc" : at === "inspect" ? "inspect" : at === "out" ? "out" : at === "reject" ? "bin" : "belt";
  if (at === "out") p.x = OUT.dropX;
  if (at === "reject") p.slot = slot;
  cell.stationError[`release:${at}`] = errorMetres;
  return p;
}

export const countAt = (w: Where): number => cell.products.filter((p) => p.where === w).length;

/** Output queue full or bin full: the parts go back to the feeder (downstream pick-up / an operator emptying the bin are simulated). */
export function shipOutputs(): number {
  let n = 0;
  for (const w of ["out", "bin"] as const) {
    if (countAt(w) < (w === "out" ? OUT.cap : BIN.cap)) continue;
    let rear = cell.products.filter((p) => p.where === "belt").reduce((m, p) => Math.min(m, p.x), PICK_BELT_X + BELT_PITCH);
    for (const p of cell.products.filter((q) => q.where === w)) {
      rear = Math.max(BELT_START_X, rear - BELT_PITCH);
      p.where = "belt"; p.x = rear; p.pop = 0; p.processed = false; p.result = null; p.serial = 0;
      cell.recycled += 1; cell.shipped += 1; n += 1;
    }
  }
  return n;
}
