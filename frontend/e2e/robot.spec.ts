import { expect, test, type Page } from "@playwright/test";
import { API, watchConsole } from "./helpers";

// The robot arm is a visual simulation (no backend robot): these tests drive the real controls and read the scene's own state.
type Prod = { id: number; where: "belt" | "gripper" | "tray" | "cnc" | "inspect" | "out" | "bin"; slot: number; serial: number; processed: boolean; result: "pass" | "fail" | null; world: number[] };
type LineSnap = { cnc: { status: string; phase: string }; insp: { status: string }; counts: { machined: number; passed: number; rejected: number }; fault: string | null; log: string[] };
type Snap = { joints: number[]; grip: number; holding: boolean; speed: number; label: string; picked: number; placed: number; cycles: number; gripWorld: number[]; lastGrabError: number | null; lastPlaceError: number | null; products: Prod[]; lineMode: boolean; variant: string; stage: string; line: LineSnap; stationError: Record<string, number> };
// the canvas can remount (the app lowers quality on a slow renderer), so wait for the hook each time
const snap = async (page: Page): Promise<Snap> => {
  await page.waitForFunction(() => typeof (window as unknown as { __ctRobot?: unknown }).__ctRobot === "function", undefined, { timeout: 30_000 });
  return page.evaluate(() => (window as unknown as { __ctRobot: () => Snap }).__ctRobot());
};

async function openRobot(page: Page) {
  await page.goto("/app/overview");
  await page.waitForFunction(() => typeof (window as unknown as { __ctRobot?: unknown }).__ctRobot === "function", undefined, { timeout: 90_000 });
  await page.getByRole("list", { name: "Machine components" }).getByRole("button", { name: /Six-axis robotic arm/ }).evaluate((b) => (b as HTMLButtonElement).click());
  const panel = page.getByRole("region", { name: "Robot controls" });
  await expect(panel).toBeVisible();
  return panel;
}

test("robot tray demo: the arm picks a part from the conveyor, carries it across the cell, places it in the tray and the part follows the gripper", async ({ page }) => {
  test.setTimeout(420_000); // software-rendered headless Chromium draws few frames per second and the arm advances by the (clamped) frame delta
  const log = watchConsole(page);
  const panel = await openRobot(page);
  await panel.getByRole("button", { name: "Tray demo (3 slots)" }).click(); // the original three-slot pick-and-place workflow
  expect((await snap(page)).lineMode).toBe(false);
  await panel.getByRole("button", { name: "Reset Position" }).click();
  const seen = new Set<string>();
  const moved = new Set<number>();
  let maxHeldGap = 0, maxCarry = 0, carried = 0, maxJ6 = 0;
  const home = (await snap(page)).joints;
  const pick = { x: 7.1, z: -5.2 }; // world position of the belt's pick station (layout.ts)
  let s = await snap(page);
  const deadline = Date.now() + 400_000;
  while (Date.now() < deadline && !(s.placed >= 1 && s.cycles >= 1)) {
    s = await snap(page);
    seen.add(s.label);
    s.joints.forEach((v, i) => { if (Math.abs(v - home[i]!) > 0.3) moved.add(i); });
    maxJ6 = Math.max(maxJ6, Math.abs(s.joints[5]! - home[5]!));
    const held = s.products.find((p) => p.where === "gripper");
    if (held) {
      carried += 1;
      maxHeldGap = Math.max(maxHeldGap, Math.hypot(...held.world.map((v, i) => v - s.gripWorld[i]!)));
      maxCarry = Math.max(maxCarry, Math.hypot(s.gripWorld[0]! - pick.x, s.gripWorld[2]! - pick.z));
    }
    await page.waitForTimeout(150);
  }
  expect(s.picked).toBeGreaterThanOrEqual(1);
  expect(s.placed).toBeGreaterThanOrEqual(1);
  expect(carried).toBeGreaterThan(0);
  expect(maxHeldGap).toBeLessThan(0.005); // the carried part sits on the rendered gripper's grip centre (within 5 mm)
  expect(maxCarry).toBeGreaterThan(3); // the gripper carried it more than 3 m from the conveyor pick station
  expect(s.lastGrabError!).toBeLessThan(0.01); // the gripper was within 1 cm of the part when it closed
  expect(s.lastPlaceError!).toBeLessThan(0.01);
  expect(s.products.some((p) => p.where === "tray" && p.slot === 0)).toBe(true); // the part stays in the tray
  for (const st of ["Moving", "Picking", "Carrying", "Placing"]) expect(seen).toContain(st);
  expect([...moved].filter((i) => i !== 5).sort()).toEqual([0, 1, 2, 4]); // J1, J2, J3, J5 clear 0.3 rad from home during the cycle; J4 is manual-only
  // J6 only squares the gripper to the part: with the current cell layout it turns +0.20 / -0.26 rad (kinematics.ts alignedJ6), so it is checked against 0.1 rad
  expect(maxJ6).toBeGreaterThan(0.1);
  await expect(panel.getByLabel("Part counters")).toContainText(/placed in the output tray/);
  expect(log.errors).toEqual([]);
});

test("robot: pause freezes, resume continues, a simulated safety fault stops it, reset returns home", async ({ page }) => {
  const panel = await openRobot(page);
  await page.waitForTimeout(2500);
  await panel.getByRole("button", { name: "Pause Robot" }).click();
  // the arm eases to a stop (speed falls by a fixed step per rendered frame), so wait for the actual stop rather than a fixed time: a
  // software-rendered headless browser draws about 3 frames per second and needs ~2.5 s
  await expect.poll(async () => (await snap(page)).speed, { timeout: 30_000 }).toBe(0);
  const a = await snap(page);
  await page.waitForTimeout(1000);
  expect((await snap(page)).joints).toEqual(a.joints);
  await expect(panel.getByRole("status", { name: "Robot operating state" })).toContainText("Paused");
  await panel.getByRole("button", { name: "Resume Robot" }).click();
  await page.waitForTimeout(1500);
  expect((await snap(page)).joints).not.toEqual(a.joints);

  await panel.getByRole("button", { name: /Simulate cell safety fault/ }).click();
  await expect.poll(async () => (await snap(page)).speed, { timeout: 30_000 }).toBe(0);
  const b = await snap(page);
  await expect(panel.getByRole("status", { name: "Robot operating state" })).toContainText("Safety stop");
  await page.waitForTimeout(1000);
  expect((await snap(page)).joints).toEqual(b.joints);
  await panel.getByRole("button", { name: /Clear simulated safety fault/ }).click();

  await panel.getByRole("button", { name: "Pause Robot" }).click();
  await panel.getByRole("button", { name: "Reset Position" }).click();
  await expect.poll(async () => (await snap(page)).joints[0], { timeout: 15_000 }).toBeCloseTo(0.5, 1);
});

test("robot: manual mode moves exactly the joint that is commanded and the gripper opens and closes", async ({ page }) => {
  const panel = await openRobot(page);
  await panel.getByRole("button", { name: "Reset Position" }).click();
  await panel.getByRole("button", { name: "Pause Robot" }).click();
  await panel.getByRole("button", { name: "Resume Robot" }).click();
  await panel.getByRole("button", { name: "Manual Mode" }).click();
  await page.waitForTimeout(500);
  const before = (await snap(page)).joints;
  await panel.getByLabel("J4 forearm roll angle").fill("1.2");
  await expect.poll(async () => (await snap(page)).joints[3], { timeout: 8000 }).toBeCloseTo(1.2, 1);
  const after = await snap(page);
  [0, 1, 2, 4, 5].forEach((i) => expect(Math.abs(after.joints[i]! - before[i]!)).toBeLessThan(0.05));
  await panel.getByLabel("Gripper opening").fill("0");
  await expect.poll(async () => (await snap(page)).grip, { timeout: 5000 }).toBeLessThan(0.05);
  await panel.getByLabel("Gripper opening").fill("1");
  await expect.poll(async () => (await snap(page)).grip, { timeout: 5000 }).toBeGreaterThan(0.95);
});

test("robot: a simulated machine fault from the backend restricts the arm to reduced speed (visual policy)", async ({ page, request }) => {
  test.setTimeout(300_000); // measured: ~3 frames/s headless, POST /simulate/reset takes ~9 s; the default 120 s was exhausted
  await request.post(`${API}/simulate/reset`);
  await request.post(`${API}/simulate/start`);
  const panel = await openRobot(page);
  await panel.getByRole("button", { name: "Reset Position" }).click();
  await expect.poll(async () => (await snap(page)).speed, { timeout: 15_000 }).toBeGreaterThan(0.95);
  await request.post(`${API}/simulate/fault`, { data: { kind: "coolant_degradation", severity: 0.8 } });
  await expect(panel.getByText("Restricted speed")).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await snap(page)).speed, { timeout: 10_000 }).toBeCloseTo(0.4, 1);
  await request.post(`${API}/simulate/reset`);
});

test("robot production line: three full cycles through CNC, inspection, output conveyor and rejection bin, with exact counts", async ({ page }) => {
  test.setTimeout(1_500_000); // headless Chromium renders few frames per second and the line advances by the clamped frame delta
  const log = watchConsole(page);
  const panel = await openRobot(page);
  await expect(panel.getByRole("button", { name: "Production line" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("production-panel")).toContainText("Simulated production data");
  await panel.getByRole("button", { name: "Reset Position" }).click();
  const cnc = new Set<string>(), insp = new Set<string>(), where = new Set<string>(), labels = new Set<string>(), stages = new Set<string>();
  let maxGap = 0;
  let s = await snap(page);
  const deadline = Date.now() + 1_450_000;
  while (Date.now() < deadline && s.cycles < 3) {
    s = await snap(page);
    cnc.add(s.line.cnc.status); insp.add(s.line.insp.status); labels.add(s.label); stages.add(s.stage);
    for (const p of s.products) where.add(p.where);
    const held = s.products.find((p) => p.where === "gripper");
    if (held) maxGap = Math.max(maxGap, Math.hypot(...held.world.map((v, i) => v - s.gripWorld[i]!)));
    await page.waitForTimeout(200);
  }
  expect(s.cycles).toBeGreaterThanOrEqual(3);
  expect(s.line.counts).toEqual({ machined: 3, passed: 2, rejected: 1 }); // every third workpiece fails the simulated inspection
  for (const st of ["Waiting for workpiece", "Loading", "Processing", "Processing complete", "Unloading"]) expect(cnc, st).toContain(st);
  for (const st of ["Waiting", "Scanning", "PASS", "FAIL"]) expect(insp, st).toContain(st);
  for (const w of ["belt", "gripper", "cnc", "inspect", "out", "bin"]) expect(where, w).toContain(w);
  for (const st of ["Moving", "Picking", "Carrying", "Placing", "Returning"]) expect(labels).toContain(st);
  expect(stages.size).toBe(5);
  expect(maxGap).toBeLessThan(0.005); // the carried part sits on the gripper's grip centre
  for (const k of ["grab:belt", "release:cnc", "grab:cnc", "release:inspect", "grab:inspect", "release:out", "release:reject"]) expect(s.stationError[k], k).toBeLessThan(0.01);
  expect(s.line.log).toContain("sort:reject:3");
  // the production panel shows the same counts
  await expect(page.getByTestId("pw-processed")).toHaveText("3");
  await expect(page.getByTestId("pw-passed")).toHaveText("2");
  await expect(page.getByTestId("pw-rejected")).toHaveText("1");
  expect(log.errors).toEqual([]);
});

test("robot production line: a simulated machine fault holds the line, the CNC shows a fault hold and the arm does not enter it", async ({ page, request }) => {
  test.setTimeout(300_000); // same reason as the reduced-speed test above
  await request.post(`${API}/simulate/reset`);
  await request.post(`${API}/simulate/start`);
  const panel = await openRobot(page);
  await panel.getByRole("button", { name: "Reset Position" }).click();
  await request.post(`${API}/simulate/fault`, { data: { kind: "coolant_degradation", severity: 0.8 } });
  await expect(page.getByTestId("pw-fault")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("pw-fault")).toContainText("coolant degradation");
  await expect(page.getByTestId("pw-cnc")).toContainText("Fault hold");
  // let the arm run on for a while: with the fault active it never loads the CNC
  await page.waitForTimeout(25_000);
  const s = await snap(page);
  expect(s.line.fault).toBe("coolant_degradation");
  expect(s.line.cnc.status).not.toBe("Loading");
  expect(s.line.counts.machined).toBe(0);
  expect(s.products.some((p) => p.where === "cnc")).toBe(false);
  await request.post(`${API}/simulate/reset`);
});

test("robot production line: workflow switch, reset and pause stop the whole line together", async ({ page }) => {
  const panel = await openRobot(page);
  await panel.getByRole("button", { name: "Tray demo (3 slots)" }).click();
  await expect(page.getByTestId("production-panel")).toHaveCount(0);
  await panel.getByRole("button", { name: "Production line" }).click();
  await expect(page.getByTestId("production-panel")).toBeVisible();
  await panel.getByRole("button", { name: "Pause Robot" }).click();
  await page.waitForTimeout(1500);
  const a = await snap(page);
  await page.waitForTimeout(1500);
  const b = await snap(page);
  expect(b.joints).toEqual(a.joints);
  expect(b.products.map((p) => p.world)).toEqual(a.products.map((p) => p.world)); // parts on the belt stop with the line
  await expect(page.getByTestId("production-panel")).toContainText("Paused");
  await panel.getByRole("button", { name: "Reset Position" }).click();
  await expect(page.getByTestId("pw-processed")).toHaveText("0");
});
