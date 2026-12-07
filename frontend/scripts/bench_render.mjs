// Measures the 3D factory in a real (headed) browser and prints what was actually used.
// Usage: BROWSER=chrome|msedge FORCE_GPU=1 BASE=http://localhost:5174 node scripts/bench_render.mjs
// Reads only the app's own PerfProbe snapshot (window.__ctPerf). Nothing here is estimated.
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:5174";
const CHANNEL = process.env.BROWSER ?? "chrome";
const FORCE_GPU = process.env.FORCE_GPU === "1";
const SAMPLE_S = Number(process.env.SAMPLE_S ?? 10);
const W = 1600, H = 900;

const args = ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling", "--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--use-angle=d3d11", `--window-size=${W},${H + 120}`];
if (FORCE_GPU) args.push("--force_high_performance_gpu");

const browser = await chromium.launch({ channel: CHANNEL, headless: false, args });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const t0 = Date.now();
await page.goto(`${BASE}/app/overview`, { waitUntil: "commit" });
const snap0 = () => page.evaluate(() => (window.__ctPerf ? window.__ctPerf() : null));
// the canvas can remount (e.g. when the app lowers quality); wait for the probe to come back and count it
let remounts = 0;
const snap = async () => {
  for (let i = 0; i < 100; i++) {
    const s = await snap0().catch(() => null);
    if (s) return s;
    if (i === 0) remounts += 1;
    await page.waitForTimeout(100);
  }
  throw new Error("performance probe unavailable for 10 s");
};

// initial factory loading: until every progressive stage is mounted and frames are being drawn
let loadMs = null, first = null;
while (Date.now() - t0 < 180_000) {
  const s = await snap0().catch(() => null);
  if (s && s.renderer && s.fps > 0 && s.zonesTotal > 0 && s.zonesLoaded >= s.zonesTotal) { loadMs = Date.now() - t0; first = s; break; }
  await page.waitForTimeout(100);
}
if (!first) { console.log(JSON.stringify({ error: "scene did not finish loading in 180 s", last: await snap() })); await browser.close(); process.exit(1); }

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { mean: xs.reduce((a, b) => a + b, 0) / xs.length, min: s[0], p50: q(0.5), p05: q(0.05) };
};

async function measure(label) {
  await page.bringToFront();
  await page.waitForTimeout(3500); // let the camera transition finish
  const fps = [], worst = [], calls = [], tris = [];
  let low = false, dpr = 1, canvas = null;
  const end = Date.now() + SAMPLE_S * 1000;
  while (Date.now() < end) {
    const s = await snap();
    fps.push(s.fps); worst.push(s.worstMs); calls.push(s.calls); tris.push(s.triangles);
    low = low || s.lowQuality; dpr = s.dpr; canvas = s.canvas;
    await page.waitForTimeout(500);
  }
  // frame cost independent of vsync: ms per gl.render with gl.finish (median of 3 runs of 12 renders each)
  const benches = [];
  for (let i = 0; i < 3; i++) benches.push(await page.evaluate(() => window.__ctBench()));
  const steady = stats(benches.map((b) => b.steadyMs)), shadow = stats(benches.map((b) => b.withShadowMs));
  const visibility = await page.evaluate(() => document.visibilityState);
  const f = stats(fps), w = stats(worst);
  // a scene that auto-lowered quality, or a hidden page, was throttled by the browser: not a valid measurement
  const valid = !low && visibility === "visible" && f.p05 > 20 && Math.round(stats(calls).p50) > 10;
  return { scene: label, samples: fps.length, fps_mean: +f.mean.toFixed(1), fps_min: +f.min.toFixed(1), fps_p05: +f.p05.toFixed(1),
    worst_frame_ms_median: +w.p50.toFixed(1), worst_frame_ms_max: +Math.max(...worst).toFixed(1),
    render_ms_steady: +steady.p50.toFixed(2), render_ms_with_shadow_refresh: +shadow.p50.toFixed(2), valid, page_visibility: visibility, draw_calls: Math.round(stats(calls).p50), triangles: Math.round(stats(tris).p50), auto_low_quality: low, dpr, canvas };
}

const preset = async (name) => page.getByRole("toolbar", { name: "Camera presets" }).getByRole("button", { name, exact: true }).click();
const results = [];
await preset("Factory Overview"); results.push(await measure("Factory overview, equipment visible"));
await preset("CNC"); results.push(await measure("CNC view"));
await preset("Robot cell"); results.push(await measure("Robot-cell view"));
await preset("Conveyor"); results.push(await measure("Conveyor view"));
await preset("Factory Overview");
await page.getByRole("button", { name: "Hide factory equipment models" }).click();
await page.getByRole("button", { name: "Show factory equipment models" }).waitFor({ timeout: 10_000 }); // toggle took effect
results.push(await measure("Factory overview, equipment hidden"));

const info = await page.evaluate(() => ({ ua: navigator.userAgent, cores: navigator.hardwareConcurrency, mem: navigator.deviceMemory ?? null }));
console.log(JSON.stringify({
  browser: `${CHANNEL} ${browser.version()}`, force_high_performance_gpu_flag: FORCE_GPU, viewport: `${W}x${H}`, ...info,
  renderer: first.renderer, vendor: first.vendor, software_rasteriser: first.software,
  initial_load_ms: loadMs, canvas_remounts: remounts, geometries: first.geometries, textures: first.textures, results,
}, null, 2));
await browser.close();
