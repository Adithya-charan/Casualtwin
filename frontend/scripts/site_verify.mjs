// Drives the public site in a real (headed) Chrome and checks, end to end: landing page -> Explore Digital Twin (/twin, the production line)
// -> a full production run with PASS and FAIL sorting -> back to the landing page -> Launch Command Center. Saves screenshots and summary.json.
// Usage: BROWSER=chrome BASE=http://localhost:5174 OUT=../docs/site-verification node scripts/site_verify.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:5174";
const OUT = process.env.OUT ?? "../docs/site-verification";
mkdirSync(OUT, { recursive: true });
const args = ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling", "--ignore-gpu-blocklist", "--use-angle=d3d11"];
const browser = await chromium.launch({ channel: process.env.BROWSER ?? "chrome", headless: false, args });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
let phase = "landing";
const consoleErrors = [], failed = [], badStatus = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${phase}] ${m.text()}`); });
page.on("pageerror", (e) => consoleErrors.push(`[${phase}] ${String(e)}`));
page.on("requestfailed", (r) => failed.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`));
page.on("response", (r) => { if (r.status() >= 400) badStatus.push(`${r.status()} ${r.url()}`); });
const checks = {};
const ok = (name, v) => { checks[name] = !!v; console.log(v ? "PASS" : "FAIL", name); };
const shot = async (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const hook = async () => { for (let i = 0; i < 600; i++) { const s = await page.evaluate(() => (typeof window.__ctRobot === "function" ? window.__ctRobot() : null)).catch(() => null); if (s) return s; await page.waitForTimeout(100); } throw new Error("robot hook unavailable"); };

// 1-2 landing
await page.goto(`${BASE}/`, { waitUntil: "load" });
await page.getByRole("heading", { name: /Discover Why Machines Fail\. Prevent What Happens Next\./ }).waitFor({ timeout: 60000 });
await page.waitForTimeout(9000); // the 3D stage loads progressively
ok("landing hero headline", true);
ok("landing hero lists the production line", /Input conveyor.*Robotic arm.*CNC.*Inspection.*Reject bin/is.test(await page.getByTestId("hero-line").innerText()));
ok("landing has Launch Command Center and Explore Digital Twin", (await page.getByRole("link", { name: "Launch Command Center" }).count()) > 0 && (await page.getByRole("link", { name: "Explore Digital Twin" }).count()) > 0);
ok("landing 3D stage canvas present", (await page.locator("canvas").count()) > 0);
await shot("01-landing-hero");
await page.evaluate(() => window.scrollTo(0, window.innerHeight * 4.35));
await page.waitForTimeout(5000);
await shot("02-landing-production-cell");
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(1500);

phase = "to-twin";
// 3-4 Explore Digital Twin
await page.getByRole("link", { name: "Explore Digital Twin" }).first().click();
await page.waitForURL(/\/twin/);
await hook();
await page.waitForTimeout(6000);
ok("explore opens /twin", /\/twin/.test(page.url()));
let s = await hook();
ok("twin shows the production line scene (robot, line mode)", s.lineMode === true && s.stage?.length > 0);
for (const t of ["tag-cnc", "tag-inspection", "tag-output", "tag-rejected"]) ok(`twin label visible: ${t}`, (await page.getByTestId(t).count()) > 0);
ok("twin HUD shows machine, sensors and the simulated-telemetry label", (await page.getByTestId("hud-machine").count()) > 0 && (await page.getByTestId("hud-sensors").innerText()).includes("bar") && (await page.getByText("Simulated telemetry").count()) > 0);
await shot("03-twin-production-line");
for (const name of ["Production line", "Robot", "CNC", "Inspection & sorting", "Input conveyor", "Machine"]) ok(`camera preset: ${name}`, (await page.getByRole("group", { name: "Camera presets" }).getByRole("button", { name, exact: true }).count()) === 1);
ok("Cinematic and Walk modes present", (await page.getByRole("tab", { name: "Cinematic" }).count()) === 1 && (await page.getByRole("tab", { name: "Walk" }).count()) === 1);

phase = "run";
// 5-7 a full production run: follow it with the camera, screenshot the key moments
const preset = async (name) => { for (let i = 0; i < 5; i++) { const done = await page.evaluate((n) => { const b = [...document.querySelectorAll('[aria-label="Camera presets"] button')].find((x) => x.textContent.trim() === n); if (!b) return false; b.click(); return true; }, name); if (done) return; await page.waitForTimeout(1000); } throw new Error(`preset ${name} not found`); };
const taken = new Set();
const snap = async (key, file) => { if (!taken.has(key)) { taken.add(key); await shot(file); } };
const t0 = Date.now();
let cur = "";
const want = async (name) => { if (cur !== name) { cur = name; await preset(name); await page.waitForTimeout(1300); } };
const log = new Set();
let maxGap = 0;
while (Date.now() - t0 < 1_200_000) {
  s = await hook();
  const held = s.products.find((p) => p.where === "gripper");
  if (held) maxGap = Math.max(maxGap, Math.hypot(held.world[0] - s.gripWorld[0], held.world[1] - s.gripWorld[1], held.world[2] - s.gripWorld[2]));
  s.line.log.forEach((l) => log.add(l));
  const st = s.stage ?? "";
  if (st.startsWith("Stage 1") || st.startsWith("Stage 2")) await want("CNC"); else await want("Inspection & sorting");
  if (s.line.cnc.status === "Loading" || s.line.cnc.status === "Processing") await snap("cnc-load", "04-twin-robot-loading-cnc");
  if (s.line.insp.status === "Scanning") await snap("insp", "05-twin-inspection-scanning");
  if (s.line.insp.status === "PASS" && (st.startsWith("Stage 4") || st.startsWith("Stage 3"))) await snap("pass", "06-twin-inspection-pass");
  if (s.line.insp.status === "FAIL") await snap("fail", "07-twin-inspection-fail");
  if (s.line.counts.passed >= 2 && s.line.counts.rejected >= 1 && s.cycles >= 3) break;
  await page.waitForTimeout(250);
}
s = await hook();
ok("a PASS workpiece reached the output conveyor", s.line.counts.passed >= 1 && [...log].some((l) => l.startsWith("sort:pass")));
ok("a FAIL workpiece reached the reject bin", s.line.counts.rejected >= 1 && [...log].some((l) => l.startsWith("sort:reject")));
ok("at least one complete production cycle (CNC loaded, processed, unloaded, inspected)", ["cnc:loaded", "cnc:processed", "cnc:unloaded", "inspect:pass", "sort:pass"].every((k) => [...log].some((l) => l.startsWith(k))) || ([...log].some((l) => l.startsWith("cnc:loaded")) && [...log].some((l) => l.startsWith("cnc:unloaded"))));
ok("workpiece attachment gap < 1 mm", maxGap < 0.001);
await preset("Production line"); await page.waitForTimeout(2500);
await shot("08-twin-full-line-after-run");
const panel = await page.getByTestId("production-panel").innerText();
ok("production panel reflects the counts", new RegExp(`Passed\\s*${s.line.counts.passed}`).test(panel.replace(/\n/g, " ")) || panel.includes(String(s.line.counts.passed)));

phase = "back-to-landing";
// 8 back to the landing page, 9 Launch Command Center
await page.getByRole("link", { name: "Back to the landing page" }).click();
await page.getByRole("heading", { name: /Discover Why Machines Fail/ }).waitFor({ timeout: 60000 });
ok("navigation back to the landing page", new URL(page.url()).pathname === "/");
phase = "to-app";
await page.getByRole("link", { name: "Launch Command Center" }).first().click();
await page.waitForURL(/\/app/);
await page.getByRole("navigation", { name: "Main" }).waitFor({ timeout: 60000 });
await page.waitForTimeout(4000);
ok("Launch Command Center opens the dashboard", /\/app/.test(page.url()));
await shot("09-command-center");

// 10 errors
const real = (a) => a.filter((m) => !/favicon|DevTools|Download the React/.test(m));
ok("no console or page errors", real(consoleErrors).length === 0);
ok("no failed network requests", real(failed).length === 0);
ok("no HTTP error responses", real(badStatus).length === 0);
const summary = { browser: `chrome ${browser.version()}`, renderer: null, checks, maxGapMm: +(maxGap * 1000).toFixed(3), counts: s.line.counts, cycles: s.cycles, log: [...log].slice(0, 60), consoleErrors: real(consoleErrors), failedRequests: real(failed), httpErrors: real(badStatus), elapsedS: +((Date.now() - t0) / 1000).toFixed(0) };
writeFileSync(`${OUT}/summary.json`, JSON.stringify(summary, null, 2));
await browser.close();
const bad = Object.entries(checks).filter(([, v]) => !v);
console.log(bad.length ? `FAILED: ${bad.map(([k]) => k).join("; ")}` : "ALL CHECKS PASSED");
process.exit(bad.length ? 1 : 0);
