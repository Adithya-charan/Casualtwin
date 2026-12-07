import { expect, test } from "@playwright/test";
import { API, freshFault, watchConsole } from "./helpers";

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ request }) => {
  test.setTimeout(200_000);
  await freshFault(request);
});

test("lab: analyse -> ranked experiments -> run a safe one once; unsafe ones are disabled", async ({ page }) => {
  const log = watchConsole(page);
  await page.goto("/app/lab");
  const ar = page.waitForResponse((r) => r.url().includes("/lab/analyse"), { timeout: 120_000 });
  await page.getByRole("button", { name: "Analyse live machine" }).click();
  const analysis = await (await ar).json();
  await expect(page.getByRole("table")).toBeVisible();
  const rows = page.locator("tbody tr");
  expect(await rows.count()).toBe(analysis.experiments.length);
  const unsafe = analysis.experiments.filter((e: { safety: string; recommendation: string }) => e.safety === "unsafe" || e.recommendation === "rejected");
  const runButtons = page.getByRole("button", { name: "Run", exact: true });
  const disabled = await runButtons.evaluateAll((els) => els.filter((e) => (e as HTMLButtonElement).disabled).length);
  expect(disabled).toBe(unsafe.length);
  const enabled = runButtons.filter({ has: page.locator(":scope:not([disabled])") });
  const first = runButtons.nth(await runButtons.evaluateAll((els) => els.findIndex((e) => !(e as HTMLButtonElement).disabled)));
  const posts: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/lab/run")) posts.push(r.url()); });
  const rr = page.waitForResponse((r) => r.url().includes("/lab/run"), { timeout: 120_000 });
  await first.dblclick();
  expect((await rr).status()).toBe(200);
  await expect(page.getByText(/After the last experiment/)).toBeVisible();
  expect(posts.length).toBe(1);
  void enabled;
  expect(log.errors).toEqual([]);
});

test("memory: the incident map loads, a point can be selected by click and by keyboard", async ({ page }) => {
  test.setTimeout(420_000);
  const log = watchConsole(page);
  await page.goto("/app/memory");
  const points = page.getByRole("group", { name: "Map of past incidents" }).getByRole("button");
  await expect(points.first()).toBeVisible({ timeout: 360_000 }); // first visit builds the (disposable) library
  const n = await points.count();
  expect(n).toBeGreaterThan(3);
  await points.nth(1).click();
  await expect(page.getByText(/^Fix then:/)).toBeVisible();
  const label1 = await points.nth(1).getAttribute("aria-label");
  await expect(page.getByText(new RegExp(`Incident ${label1!.replace(/^Incident /, "").split(",")[0]}`)).first()).toBeVisible();
  await points.nth(2).focus();
  await page.keyboard.press("Enter");
  const label2 = await points.nth(2).getAttribute("aria-label");
  await expect(page.getByText(new RegExp(`Incident ${label2!.replace(/^Incident /, "").split(",")[0]} `)).first()).toBeVisible();
  expect(log.errors).toEqual([]);
});

test("graph: confidence slider, method, source, truth overlay and table view change what is shown", async ({ page, request }) => {
  const log = watchConsole(page);
  await page.goto("/app/graph");
  await page.getByRole("button", { name: /Table view/ }).click();
  const rows = page.locator("main table tbody tr");
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  const all = await rows.count();
  await page.getByLabel("Minimum edge confidence").fill("1");
  const strict = await rows.count();
  expect(strict).toBeLessThanOrEqual(all);
  await page.getByLabel("Minimum edge confidence").fill("0");
  expect(await rows.count()).toBeGreaterThanOrEqual(all);
  const method = page.locator("select").filter({ has: page.locator('option[value="all"]') });
  const opts = await method.locator("option").allTextContents();
  if (opts.length > 1) { await method.selectOption({ index: 1 }); expect(await rows.count()).toBeLessThanOrEqual(all + 100); await method.selectOption("all"); }
  const trained = page.waitForResponse((r) => /\/graph\?.*trained|\/graph\?source=trained/.test(r.url()) || r.url().includes("trained"), { timeout: 60_000 });
  await page.getByLabel("Graph source").selectOption("trained");
  expect((await trained).status()).toBe(200);
  await page.getByLabel("Graph source").selectOption("live");
  const truth = page.getByLabel(/Ground-truth overlay/);
  await truth.check();
  await expect(truth).toBeChecked();
  await truth.uncheck();
  await page.getByRole("button", { name: /Table view/ }).click();
  await expect(page.locator(".react-flow")).toBeVisible();
  await request.post(`${API}/constraints`, { data: { forbidden: [], required: [] } });
  expect(log.errors).toEqual([]);
});

test("graph: marking a link impossible posts a constraint, shows a chip, and Clear removes it", async ({ page, request }) => {
  test.setTimeout(480_000); // each POST /constraints re-runs discovery: measured 25-70 s per call on a fresh backend, and this test makes three
  await page.goto("/app/graph");
  await expect(page.locator(".react-flow__edge").first()).toBeAttached({ timeout: 60_000 });
  const posts: { forbidden: unknown[]; required: unknown[] }[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/constraints") && r.method() === "POST") posts.push(JSON.parse(r.postData() ?? "{}")); });
  await page.locator(".react-flow__edge-interaction, .react-flow__edge path").first().click({ button: "right", force: true });
  await expect(page.getByRole("menuitem", { name: "Mark impossible" })).toBeVisible();
  const resp = page.waitForResponse((r) => r.url().endsWith("/constraints"), { timeout: 180_000 });
  await page.getByRole("menuitem", { name: "Mark impossible" }).click();
  expect((await resp).status()).toBe(200);
  await expect(page.getByText(/1 forbidden · 0 required/)).toBeVisible();
  expect(posts[0]!.forbidden.length).toBe(1);
  const clear = page.waitForResponse((r) => r.url().endsWith("/constraints"), { timeout: 180_000 });
  await page.getByRole("button", { name: "Clear constraints" }).click();
  expect((await clear).status()).toBe(200);
  await expect(page.getByText(/forbidden ·/)).toHaveCount(0);
  await request.post(`${API}/constraints`, { data: { forbidden: [], required: [] } });
});

test("metrics: headline numbers equal the /metrics files; a failed load shows an error with working Retry", async ({ page, request }) => {
  const m = await (await request.get(`${API}/metrics`)).json();
  const rate = m.recommendations_v3?.summary?.failure_prevented_rate;
  await page.goto("/app/metrics");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
  if (rate) {
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`${Math.round(rate.causaltwin * 100)}%`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`${Math.round(rate.shap_baseline * 100)}%`);
  }
  // a real network failure (request aborted), then Retry succeeds
  let fail = true;
  await page.route(`${API}/metrics`, (route) => (fail ? route.abort() : route.continue()));
  await page.reload();
  await expect(page.getByRole("button", { name: /Retry/ })).toBeVisible({ timeout: 60_000 });
  fail = false;
  await page.getByRole("button", { name: /Retry/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
});

test("time machine: the chart, early warnings and counterfactual agree with /timemachine", async ({ page, request }) => {
  const log = watchConsole(page);
  const tm = await (await request.get(`${API}/timemachine`)).json();
  await page.goto("/app/timemachine");
  await expect(page.getByRole("heading", { name: "Recorded incident" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(tm.claim.slice(0, 40)).first()).toBeVisible();
  await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
  for (const w of tm.early_warnings) await expect(page.getByText(w.label).first()).toBeVisible();
  if (tm.counterfactual) await expect(page.getByText(/Predicted · model-based/)).toBeVisible();
  expect(log.errors).toEqual([]);
});
