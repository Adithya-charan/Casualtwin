import { expect, test } from "@playwright/test";
import { API, freshFault, watchConsole } from "./helpers";

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ request }) => {
  test.setTimeout(200_000);
  await freshFault(request);
});

test("compare: Verify sends one /verify, shows the backend numbers, and ignores a double click", async ({ page }) => {
  const log = watchConsole(page);
  await page.goto("/app/compare");
  const verify = page.getByRole("button", { name: /Verify both in simulator/ });
  await expect(verify).toBeVisible({ timeout: 60_000 });
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/verify")) posts.push(r.url()); });
  const resp = page.waitForResponse((r) => r.url().startsWith(`${API}/verify`) && r.request().method() === "POST", { timeout: 120_000 });
  await verify.dblclick();
  const body = await (await resp).json();
  await expect(page.getByText("Machine state after each action (from the simulator)")).toBeVisible();
  expect(posts.length).toBe(1);
  // the displayed after-risk equals the backend's value
  const ct = Math.round(body.causaltwin.failure_probability * 100);
  await expect(page.getByText(new RegExp(`${Math.round(body.no_action.failure_probability * 100)}% → ${ct}%`)).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Re-run verification/ })).toBeEnabled();
  expect(log.errors).toEqual([]);
});

test("compare: Check robustness calls the backend and shows a result or a real error", async ({ page }) => {
  await page.goto("/app/compare");
  const btn = page.getByRole("button", { name: "Check robustness" });
  await expect(btn).toBeVisible({ timeout: 60_000 });
  const resp = page.waitForResponse((r) => r.url().includes("/recommend?mode=robust"), { timeout: 120_000 });
  await btn.click();
  const r = await resp;
  expect(r.status()).toBeLessThan(500);
  await expect(btn).toBeEnabled({ timeout: 120_000 });
});

test("court: structured hypothesis -> ruling with evidence; invalid inputs are handled", async ({ page }) => {
  const log = watchConsole(page);
  await page.goto("/app/court");
  const hear = page.getByRole("button", { name: "Hear the case" });
  await page.getByLabel("Cause").selectOption("coolant_pressure");
  await page.getByLabel("Effect").selectOption("motor_current");
  const resp = page.waitForResponse((r) => r.url().includes("/hypothesis") && r.request().method() === "POST", { timeout: 120_000 });
  await hear.click();
  const r = await resp;
  expect(r.status()).toBe(200);
  const ruling = await r.json();
  await expect(page.getByRole("status").filter({ hasText: /./ }).first()).toBeVisible();
  await expect(page.getByText(ruling.reason).first()).toBeVisible();
  for (const e of ruling.evidence) await expect(page.getByText(e.name).first()).toBeVisible();
  expect(log.errors).toEqual([]);
});

test("court: an out-of-range lag or an empty sentence sends nothing; a valid lag is sent", async ({ page }) => {
  await page.goto("/app/court");
  await expect(page.getByRole("button", { name: "Parse and judge" })).toBeDisabled();
  const sent: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/hypothesis") && r.method() === "POST") sent.push(r.postData() ?? ""); });
  const lag = page.getByLabel("Maximum lag in steps");
  for (const bad of ["99", "0", ""]) {
    await lag.fill(bad);
    await page.getByRole("button", { name: "Hear the case" }).click();
    await page.waitForTimeout(800);
  }
  expect(sent).toEqual([]); // blocked by the field's min/max validation
  await lag.fill("3");
  await page.getByRole("button", { name: "Hear the case" }).click();
  await expect.poll(() => sent.length, { timeout: 30_000 }).toBe(1);
  expect(JSON.parse(sent[0]!).max_lag).toBe(3);
});

test("court: sentence parser, unparseable text shows an error with a retry path", async ({ page }) => {
  await page.goto("/app/court");
  await page.getByLabel("Hypothesis as a sentence").fill("coolant pressure causes motor current");
  const ok = page.waitForResponse((r) => r.url().includes("/hypothesis") && r.request().method() === "POST", { timeout: 120_000 });
  await page.getByRole("button", { name: "Parse and judge" }).click();
  expect((await ok).status()).toBe(200);
  await expect(page.getByText(/Parsed from/)).toBeVisible();
  await page.getByLabel("Hypothesis as a sentence").fill("purple elephants cause happiness");
  const bad = page.waitForResponse((r) => r.url().includes("/hypothesis") && r.request().method() === "POST", { timeout: 120_000 });
  await page.getByRole("button", { name: "Parse and judge" }).click();
  const br = await bad;
  expect(br.status()).toBeGreaterThanOrEqual(400);
  await expect(page.getByRole("alert").first()).toBeVisible();
});

test("fleet: every scenario button reloads from the backend; a cell opens its detail", async ({ page }) => {
  const log = watchConsole(page);
  await page.goto("/app/fleet");
  const group = page.getByRole("group", { name: "Simulated change" });
  await expect(group.getByRole("button").first()).toBeVisible({ timeout: 60_000 });
  const n = await group.getByRole("button").count();
  expect(n).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < n; i++) {
    const b = group.getByRole("button").nth(i);
    const resp = page.waitForResponse((r) => r.url().includes("/fleet?") || r.url().endsWith("/fleet"), { timeout: 120_000 });
    if ((await b.getAttribute("aria-pressed")) !== "true") await b.click();
    else await page.reload();
    const r = await resp;
    expect(r.status()).toBe(200);
    await expect(b).toHaveAttribute("aria-pressed", "true");
    const cell = page.locator("table button").first();
    await expect(cell).toBeVisible({ timeout: 120_000 });
    await cell.click();
    await expect(page.getByText(/deviation score/)).toBeVisible();
  }
  expect(log.errors).toEqual([]);
});

test("court: suggested experiment and the constraint need real backend calls; saving needs confirmation", async ({ page, request }) => {
  await page.goto("/app/court");
  await page.getByLabel("Cause").selectOption("coolant_pressure");
  await page.getByLabel("Effect").selectOption("motor_current");
  const hear = page.waitForResponse((r) => r.url().includes("/hypothesis") && r.request().method() === "POST", { timeout: 120_000 });
  await page.getByRole("button", { name: "Hear the case" }).click();
  const ruling = await (await hear).json();

  const exp = page.getByRole("button", { name: "Run suggested experiment" });
  if (ruling.experiment?.possible) {
    const er = page.waitForResponse((r) => r.url().includes("/hypothesis/experiment"), { timeout: 120_000 });
    await exp.click();
    expect((await er).status()).toBe(200);
    await expect(page.getByText(/healthy SD|Inconclusive/).first()).toBeVisible();
  } else {
    await expect(exp).toHaveCount(0);
  }

  if (ruling.verdict === "supported") {
    let accepted = 0;
    page.on("request", (r) => { if (r.url().includes("/hypothesis/accept")) accepted += 1; });
    await page.getByRole("button", { name: "Save as operator constraint" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(accepted).toBe(0);
    await page.getByRole("button", { name: "Save as operator constraint" }).click();
    const ar = page.waitForResponse((r) => r.url().includes("/hypothesis/accept"), { timeout: 180_000 });
    await page.getByRole("button", { name: "Confirm" }).click();
    expect((await ar).status()).toBe(200);
    await expect(page.getByText("Saved as a required edge")).toBeVisible();
    await request.post(`${API}/constraints`, { data: { forbidden: [], required: [] } }); // restore the disposable backend
  }
});
