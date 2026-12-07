// Drives the real app in a headed browser and verifies the simulated production line end to end: pick from the input conveyor, CNC
// load / process / unload, inspection, PASS to the output conveyor, FAIL to the rejection bin, return home, repeat.
// Reads state through the app's read-only hook window.__ctRobot and the production panel's DOM. Saves screenshots and summary.json.
// Usage: BROWSER=chrome BASE=http://localhost:5174 CYCLES=4 OUT=../docs/line-verification node scripts/line_verify.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:5174";
const CHANNEL = process.env.BROWSER ?? "chrome";
const CYCLES = Number(process.env.CYCLES ?? 4);
const OUT = process.env.OUT ?? "../docs/line-verification";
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
// start from a clean line: Reset Position resets parts, machines and counters
await page.getByRole("list", { name: "Machine components" }).getByRole("button", { name: /Six-axis robotic arm/ }).evaluate((b) => b.click());
await page.getByRole("button", { name: "Reset Position" }).click();
await page.getByRole("button", { name: "Close inspection panel" }).click();
await page.waitForTimeout(800);

const shots = new Set();
const shot = async (name) => { if (shots.has(name)) return; shots.add(name); await page.screenshot({ path: `${OUT}/${name}.png` }); };
const panel = async () => page.evaluate(() => {
  const t = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? null;
  return { stage: t("pw-stage"), robot: t("pw-robot"), workpiece: t("pw-workpiece"), cnc: t("pw-cnc"), inspection: t("pw-inspection"), conveyor: t("pw-conveyor"), processed: t("pw-processed"), passed: t("pw-passed"), rejected: t("pw-rejected") };
});
const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
let s = await hook();
const start = s.cycles;
const t0 = Date.now();
const prev = new Map();
let maxGap = 0, maxJump = 0, maxJumpWhat = "";
const cncStates = new Set(), inspStates = new Set(), wheres = new Set(), labels = new Set(), stages = new Set();
const panelSamples = [];
let shotsTaken = 0;
let lastSeg = -1;
while (s.cycles < start + CYCLES && Date.now() - t0 < 900_000) {
  s = await hook();
  const g = s.gripWorld, L = s.line;
  cncStates.add(L.cnc.status + "/" + L.cnc.phase); inspStates.add(L.insp.status); labels.add(s.label); stages.add(s.stage);
  for (const p of s.products) {
    wheres.add(p.where);
    const before = prev.get(p.id);
    if (p.where === "gripper") maxGap = Math.max(maxGap, D(p.world, g));
    // teleport check: any part that stays in the same place-state must not jump; a recycle (to the belt from the bin/output) is allowed
    if (before && before.where === p.where) {
      const j = D(before.world, p.world);
      if (j > maxJump) { maxJump = j; maxJumpWhat = `${p.where} #${p.id}`; }
    }
    prev.set(p.id, { where: p.where, world: p.world });
  }
  const c = s.cycles - start;
  const tag = `c${c + 1}-${s.variant}`;
  const take = async (n) => { shotsTaken++; await shot(n); };
  if (c === 0) {
    if (s.seg === 3 && s.grip < 0.2) await take("01-input-pick");
    else if (s.seg === 6 && s.grip < 0.05) await take("02-carry-through-cnc-door");
    else if (s.seg === 9 && s.grip > 0.95) await take("03-cnc-loaded-released");
    else if (L.cnc.phase === "machining" && L.cnc.t > 1.5) await take("04-cnc-processing");
    else if (s.seg === 12 && !s.waitFor) await take("05-cnc-complete-door-open");
    else if (s.seg === 15 && s.grip < 0.05) await take("06-cnc-unloaded-gripper-closed");
    else if (L.insp.status === "Scanning" && L.insp.t > 1) await take("07-inspection-scanning");
    else if (L.insp.status === "PASS" && s.seg >= 23) await take("08-inspection-pass");
    else if (s.seg === 28 && s.variant === "pass") await take("09-pass-to-output-conveyor");
    else if (s.seg === 30 && s.variant === "pass" && s.grip > 0.95) await take("10-pass-placed-on-output");
    else if (s.seg === 31) await take("11-return-home");
  }
  if (c === 2) {
    if (L.insp.status === "FAIL" && s.seg >= 23) await take("12-inspection-fail");
    else if (s.seg === 28 && s.variant === "fail") await take("13-fail-to-rejection-bin");
    else if (s.seg === 30 && s.variant === "fail" && s.grip > 0.95) await take("14-fail-placed-in-bin");
  }
  if (s.seg !== lastSeg) { lastSeg = s.seg; panelSamples.push({ t: +((Date.now() - t0) / 1000).toFixed(1), cycle: c + 1, seg: s.seg, stage: s.stage, robot: s.label, cnc: L.cnc.status, insp: L.insp.status, counts: L.counts }); }
  await page.waitForTimeout(50);
}
const end = await hook();
await page.getByRole("list", { name: "Machine components" }).getByRole("button", { name: /Six-axis robotic arm/ }).evaluate((b) => b.click());
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/15-final-with-panel.png` });
const fin = await panel();
const summary = {
  browser: `${CHANNEL} ${browser.version()}`, renderer: perf?.renderer ?? null, fps_at_start: perf ? +perf.fps.toFixed(1) : null, auto_low_quality: perf?.lowQuality ?? null,
  cycles_completed: end.cycles - start, counts: end.line.counts, picked: end.picked, recycled: end.recycled, panel_counts_at_end: fin,
  station_error_mm: Object.fromEntries(Object.entries(end.stationError).map(([k, v]) => [k, +(v * 1000).toFixed(2)])),
  max_gap_between_part_and_gripper_mm: +(maxGap * 1000).toFixed(3), max_part_move_between_samples_m: +maxJump.toFixed(3), max_part_move_what: maxJumpWhat,
  cnc_states_seen: [...cncStates], inspection_states_seen: [...inspStates], part_locations_seen: [...wheres], robot_states_seen: [...labels], stages_seen: [...stages],
  production_log: end.line.log, console_errors: errors.slice(0, 10), screenshots: [...shots].sort(), elapsed_s: +((Date.now() - t0) / 1000).toFixed(1),
};
writeFileSync(`${OUT}/summary.json`, JSON.stringify({ summary, panel_samples: panelSamples }, null, 2));
console.log(JSON.stringify(summary, null, 2));
await browser.close();
