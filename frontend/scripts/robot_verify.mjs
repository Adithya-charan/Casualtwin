// Drives the real app in a headed browser, watches the robot through the app's own read-only hook (window.__ctRobot) and saves
// screenshots at each stage of the pick-and-place cycle plus a JSON summary of at least N consecutive cycles.
// Usage: BROWSER=chrome BASE=http://localhost:5174 CYCLES=3 OUT=../docs/robot-verification node scripts/robot_verify.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:5174";
const CHANNEL = process.env.BROWSER ?? "chrome";
const CYCLES = Number(process.env.CYCLES ?? 3);
const OUT = process.env.OUT ?? "../docs/robot-verification";
mkdirSync(OUT, { recursive: true });

const args = ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling", "--ignore-gpu-blocklist", "--use-angle=d3d11"];
const browser = await chromium.launch({ channel: CHANNEL, headless: false, args });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${BASE}/app/overview`, { waitUntil: "commit" });
const hook = async () => {
  for (let i = 0; i < 600; i++) {
    const s = await page.evaluate(() => (typeof window.__ctRobot === "function" ? window.__ctRobot() : null)).catch(() => null);
    if (s) return s;
    await page.waitForTimeout(100);
  }
  throw new Error("robot hook unavailable for 60 s");
};
await hook();
await page.getByRole("toolbar", { name: "Camera presets" }).getByRole("button", { name: "Robot cell", exact: true }).click();
await page.getByRole("list", { name: "Machine components" }).getByRole("button", { name: /Six-axis robotic arm/ }).evaluate((b) => b.click());
await page.getByRole("button", { name: "Close inspection panel" }).click();
await page.waitForTimeout(2500);
const perf = await page.evaluate(() => (window.__ctPerf ? window.__ctPerf() : null));

const shots = new Set();
const shot = async (name) => { if (shots.has(name)) return; shots.add(name); await page.screenshot({ path: `${OUT}/${name}.png` }); };
const log = [];
const grabErrs = [], placeErrs = [];
let s = await hook();
const startCycles = s.cycles;
let lastPicked = s.picked, lastPlaced = s.placed, maxGap = 0, maxCarry = 0, minCarryY = 9, minJ = 9;
const PICK = [7.1, -5.2];
const t0 = Date.now();
while (s.cycles < startCycles + CYCLES && Date.now() - t0 < 600_000) {
  s = await hook();
  const g = s.gripWorld;
  const held = s.products.find((p) => p.where === "gripper");
  if (held) {
    maxGap = Math.max(maxGap, Math.hypot(held.world[0] - g[0], held.world[1] - g[1], held.world[2] - g[2]));
    maxCarry = Math.max(maxCarry, Math.hypot(g[0] - PICK[0], g[2] - PICK[1]));
    minCarryY = Math.min(minCarryY, g[1]);
  }
  if (s.picked > lastPicked) { lastPicked = s.picked; grabErrs.push(s.lastGrabError); }
  if (s.placed > lastPlaced) { lastPlaced = s.placed; placeErrs.push(s.lastPlaceError); }
  // one screenshot per stage of the first cycle
  const c = s.cycles - startCycles;
  if (c === 0 || c === 1) {
    const tag = `cycle${c + 1}`;
    if (s.seg === 0) await shot(`${tag}-A-home`);
    else if (s.seg === 2) await shot(`${tag}-B-conveyor-approach`);
    else if (s.seg === 3 && s.grip > 0.95 && g[1] < 1.3) await shot(`${tag}-C-lowered-on-part`);
    else if (s.seg === 4 && s.grip < 0.05) await shot(`${tag}-D-picked-gripper-closed`);
    else if (s.seg === 5 && held && Math.hypot(g[0] - PICK[0], g[2] - PICK[1]) > 1.6) await shot(`${tag}-E-transfer`);
    else if (s.seg === 6 && held && g[1] < 0.8) await shot(`${tag}-F-lowering-into-tray`);
    else if (s.seg === 8 && s.grip > 0.95) await shot(`${tag}-G-placed-gripper-open`);
    else if (s.seg === 9) await shot(`${tag}-H-returning`);
  }
  log.push({ t: +((Date.now() - t0) / 1000).toFixed(1), seg: s.seg, label: s.label, cycles: s.cycles, picked: s.picked, placed: s.placed });
  await page.waitForTimeout(60);
}
const end = await hook();
const summary = {
  browser: `${CHANNEL} ${browser.version()}`, renderer: perf?.renderer ?? null, fps_at_start: perf ? +perf.fps.toFixed(1) : null, auto_low_quality: perf?.lowQuality ?? null,
  cycles_completed: end.cycles - startCycles, picked: end.picked, placed: end.placed, recycled: end.recycled,
  grab_error_mm: grabErrs.map((e) => +(e * 1000).toFixed(2)), place_error_mm: placeErrs.map((e) => +(e * 1000).toFixed(2)),
  max_gap_between_part_and_gripper_mm: +(maxGap * 1000).toFixed(3), max_carry_distance_from_pick_m: +maxCarry.toFixed(2), min_gripper_height_while_carrying_m: +minCarryY.toFixed(2),
  tray_slots_now: end.products.filter((p) => p.where === "tray").map((p) => p.slot), console_errors: errors.slice(0, 10), screenshots: [...shots], elapsed_s: +((Date.now() - t0) / 1000).toFixed(1),
};
writeFileSync(`${OUT}/summary.json`, JSON.stringify({ summary, timeline_sample: log.filter((_, i) => i % 25 === 0) }, null, 2));
console.log(JSON.stringify(summary, null, 2));
await browser.close();
