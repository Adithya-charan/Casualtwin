// Single source of truth for where the robot cell, the conveyor and the output tray are, so the robot's pick and place targets are
// *derived from the real scene geometry* instead of being typed in as unrelated local numbers. Pure data, no three.js.
//
// World frame: metres, +Y up, the factory floor is y = 0. The robot is not rotated, so robot-local x/z are world x/z offsets from the
// base, divided by ROBOT_S (the cell's uniform display scale). Robot-local units are what kinematics.ts works in.

export interface V3 { x: number; y: number; z: number }

export const ROBOT_POS: readonly [number, number, number] = [7.6, 0, -2.8];
export const ROBOT_S = 1.7;

export const CONV_POS: readonly [number, number, number] = [-0.8, 0, -5.2];
export const CONV_S = 1.3;
export const BELT_LEN = 14; // conveyor-local length
export const BELT_SURFACE = 0.82; // conveyor-local height of the belt surface
export const BELT_GUARD_TOP = 0.99; // conveyor-local height of the top of the side guards
export const BELT_HALF_WIDTH = 0.5; // conveyor-local: the side guards sit at z = +-0.5

/** Edge of the (cubic) workpiece in metres. */
export const PRODUCT_W = 0.2;
/** Conveyor-local x where the belt stops a part for the robot (photo-eye + stopper), and the spacing of parts on the belt. */
export const PICK_BELT_X = 6.08;
export const BELT_PITCH = 1.4;
export const BELT_START_X = -6.6; // first conveyor-local x a part may occupy

export const toWorldFromRobot = (p: V3): V3 => ({ x: ROBOT_POS[0] + p.x * ROBOT_S, y: p.y * ROBOT_S, z: ROBOT_POS[2] + p.z * ROBOT_S });
export const toRobot = (p: V3): V3 => ({ x: (p.x - ROBOT_POS[0]) / ROBOT_S, y: p.y / ROBOT_S, z: (p.z - ROBOT_POS[2]) / ROBOT_S });

/** World centre of a workpiece lying on the belt at conveyor-local x. */
export const beltWorld = (bx: number): V3 => ({ x: CONV_POS[0] + CONV_S * bx, y: BELT_SURFACE * CONV_S + PRODUCT_W / 2, z: CONV_POS[2] });

/** Output tray (robot-local): three slots in a row; the arm fills them one by one. */
export const TRAY_SLOTS = 3;
export const TRAY_X = 1.15;
export const TRAY_Z0 = 0.3;
export const TRAY_PITCH = 0.2;
export const TRAY_TOP = 0.14; // robot-local height of the tray floor
export const traySlotRobot = (k: number): V3 => ({ x: TRAY_X, y: TRAY_TOP + PRODUCT_W / ROBOT_S / 2, z: TRAY_Z0 + k * TRAY_PITCH });
export const traySlotWorld = (k: number): V3 => toWorldFromRobot(traySlotRobot(k));

/** Safety fence around the cell (robot-local rectangle) and its height. The belt passes through the opening in the west side. */
export const FENCE = { x0: -1.0, x1: 1.6, z0: -1.9, z1: 1.3, height: 1.0 } as const;
/** Robot-local z range of the belt opening in the west fence side (the belt and its guards pass here). */
export const BELT_GAP = { z0: -1.85, z1: -0.95 } as const;

/** Where the part waits on the belt, and the tray slots, in robot-local metres: these are the arm's work targets. */
export const pickTarget = (): V3 => toRobot(beltWorld(PICK_BELT_X));

// ------------------------------------------------------------------------------------------------------------------------
// Production line stations (CNC loading position, inspection platform, output conveyor, rejection bin).
// All of them stand inside the arm's reach of ROBOT_POS; kinematics.ts derives every target from these numbers (and throws on an
// unreachable one), the scene draws the stations from the same numbers.

/** CNC machining centre: the procedural model is rotated 90 degrees so its loading door faces the robot (door plane x ~ 5.89). */
export const CNC_POS: readonly [number, number, number] = [4.9, 0, -1.5];
export const CNC_S = 0.9;
/** model-local -> world for the CNC (rotation about Y by +90 degrees: local +z -> world +x, local +x -> world -z). */
export const cncWorld = (lx: number, ly: number, lz: number): V3 => ({ x: CNC_POS[0] + CNC_S * lz, y: CNC_S * ly, z: CNC_POS[2] - CNC_S * lx });
/** CNC-local position of the fixture plate's top and how far the table slides into the machine during machining (model-local z). */
export const CNC_FIX = { x: 0, top: 1.49, z: 0.4 } as const;
export const CNC_SLIDE_DZ = -0.55;
export const CNC_DOOR_X = CNC_POS[0] + CNC_S * 1.1;
/** World centre of the part sitting on the CNC fixture; `slide` 0 = at the door, 1 = under the spindle. */
export const cncPartWorld = (slide: number): V3 => cncWorld(CNC_FIX.x, CNC_FIX.top + PRODUCT_W / 2 / CNC_S, CNC_FIX.z + CNC_SLIDE_DZ * slide);
/** Waypoint just outside the open door, at transit height (a part may be carried through the door from here). */
export const cncOutsideWorld = (): V3 => ({ x: CNC_DOOR_X + 0.65, y: 1.75, z: CNC_POS[2] });

/** Inspection platform (robot-local x/z, world height of the platform top). */
export const INSP = { x: -0.55, z: 1.0, topWorld: 0.6, half: 0.15 } as const;
export const inspPartWorld = (): V3 => toWorldFromRobot({ x: INSP.x, y: INSP.topWorld / ROBOT_S + PRODUCT_W / ROBOT_S / 2, z: INSP.z });

/** Output conveyor (robot-local): a short belt that leaves the cell through an opening in the east fence. */
export const OUT = { z: 1.05, x0: 0.55, x1: 2.3, dropX: 0.8, endX: 2.15, top: 0.32, pitch: 0.4, half: 0.17, cap: 3 } as const;
export const outPartWorld = (x: number): V3 => toWorldFromRobot({ x, y: OUT.top + PRODUCT_W / ROBOT_S / 2, z: OUT.z });
/** Opening in the east fence side for the output belt (robot-local z range). */
export const OUT_GAP = { z0: OUT.z - 0.25, z1: OUT.z + 0.25 } as const;

/** Rejection bin (robot-local): inner floor square with three part slots. */
export const BIN = { x: 0.95, z: -0.5, half: 0.3, wall: 0.2, floor: 0.04, cap: 3 } as const;
export const BIN_SLOT_OFFSETS: readonly (readonly [number, number])[] = [[-0.12, -0.12], [0.12, -0.12], [0.0, 0.12]];
export const binSlotRobot = (k: number): V3 => ({ x: BIN.x + BIN_SLOT_OFFSETS[k]![0], y: BIN.floor + PRODUCT_W / ROBOT_S / 2, z: BIN.z + BIN_SLOT_OFFSETS[k]![1] });
export const binSlotWorld = (k: number): V3 => toWorldFromRobot(binSlotRobot(k));

/** Rejects below are not a product of the backend: a deterministic simulator rule (every third workpiece fails the simulated inspection). */
export const FAIL_EVERY = 3;
