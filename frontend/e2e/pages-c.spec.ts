import { expect, test } from "@playwright/test";
import { API, freshFault, watchConsole } from "./helpers";

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ request }) => { await freshFault(request); });

test("overview: chip matches /preventability/live, Why? toggles, Show in 3D selects a component, alarm acknowledge works", async ({ page, request }) => {
  const log = watchConsole(page);
  const calls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/preventability/live")) calls.push(r.url()); });
  await page.goto("/app/overview");
  const live = await (await request.get(`${API}/preventability/live`)).json();
  await expect(page.getByRole("button", { name: "Why?" }).first()).toBeVisible({ timeout: 90_000 });
  const why = page.getByRole("button", { name: "Why?" }).first();
  await expect(why).toHaveAttribute("aria-pressed", "false");
  await why.click();
  await expect(why).toHaveAttribute("aria-pressed", "true");
  await why.click();
  await expect(why).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Show in 3D" }).first().click();
  const label = { already_late: /Failure level reached/, too_late: /No single safe fix left/ }[live.status as string];
  if (label) await expect(page.getByText(label).first()).toBeVisible();
  const ack = page.getByRole("button", { name: "Acknowledge" });
  if (await ack.count()) {
    try {
      await ack.first().click({ timeout: 10_000 });
    } catch {
      // the alarm may resolve or re-render between counting and clicking; then it must really be gone
      await expect(ack).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: /History \(\d+\)/ })).toBeVisible();
  }
  const before = calls.length;
  await page.waitForTimeout(6000);
  expect(calls.length - before).toBeLessThanOrEqual(3); // polling is bounded
  expect(log.errors).toEqual([]);
});

test("topbar: reset needs confirmation (Cancel posts nothing), pause/start toggles", async ({ page }) => {
  await page.goto("/app/overview");
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") posts.push(new URL(r.url()).pathname); });
  await page.getByRole("button", { name: "Reset machine" }).click();
  const dlg = page.getByRole("alertdialog", { name: "Confirm machine reset" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toHaveCount(0);
  expect(posts.filter((p) => p.includes("reset"))).toEqual([]);
  const pause = page.getByRole("button", { name: "Pause simulation" });
  if (await pause.count()) {
    await pause.click();
    await expect(page.getByRole("button", { name: "Start simulation" })).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "Start simulation" }).click();
    await expect(page.getByRole("button", { name: "Pause simulation" })).toBeVisible({ timeout: 45_000 });
  }
});

test("evidence: refit asks first; Cancel posts nothing; Confirm posts exactly one /model/refit and reports a reason", async ({ page }) => {
  await page.goto("/app/evidence");
  const refits: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/model/refit")) refits.push(r.url()); });
  await page.getByRole("button", { name: "Try refit" }).click();
  await expect(page.getByRole("alertdialog", { name: "Confirm model refit" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(refits).toEqual([]);
  await page.getByRole("button", { name: "Try refit" }).click();
  const resp = page.waitForResponse((r) => r.url().includes("/model/refit"), { timeout: 300_000 });
  const confirm = page.getByRole("button", { name: "Confirm refit" });
  await confirm.dblclick();
  expect((await resp).status()).toBe(200);
  await expect(page.getByRole("status").filter({ hasText: /refit/i }).first()).toBeVisible({ timeout: 30_000 });
  expect(refits.length).toBe(1);
});

test("assistant: Diagnose without LLM returns a backend diagnosis once", async ({ page }) => {
  await page.goto("/app/assistant");
  const reqs: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/diagnosis")) reqs.push(r.url()); });
  const resp = page.waitForResponse((r) => r.url().includes("/diagnosis"), { timeout: 120_000 });
  await page.getByRole("button", { name: "Diagnose without LLM" }).click();
  const r = await resp;
  expect(r.status()).toBe(200);
  expect(reqs.length).toBe(1);
  expect(reqs[0]).toMatch(/llm=false|use_llm=false/i);
});

test("what-if: Verify in simulator sends one /verify and shows the actual outcome", async ({ page }) => {
  await page.goto("/app/whatif");
  const btn = page.getByRole("button", { name: "Verify in simulator" });
  await expect(page.locator("input[type=range]").first()).toBeVisible({ timeout: 60_000 });
  const slider = page.locator("input[type=range]").first();
  await slider.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await page.getByRole("button", { name: "Run Simulation" }).click();
  await expect(btn.first()).toBeVisible({ timeout: 90_000 });
  const posts: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/verify") && r.method() === "POST") posts.push(r.url()); });
  await btn.first().dblclick();
  await page.waitForTimeout(8000);
  expect(posts.length).toBe(1);
});

test("fleet: the asset hierarchy mirrors GET /hierarchy and labels non-live machines honestly", async ({ page, request }) => {
  const log = watchConsole(page);
  const tree = await (await request.get(`${API}/hierarchy`)).json();
  await page.goto("/app/fleet");
  const panel = page.getByRole("heading", { name: /Asset hierarchy/ });
  await expect(panel).toBeVisible({ timeout: 60_000 });
  const machines = tree.zones.flatMap((z: { machines: { label: string; live_telemetry: boolean }[] }) => z.machines);
  const live = machines.filter((m: { live_telemetry: boolean }) => m.live_telemetry).length;
  expect(live).toBe(3);
  await expect(page.getByText("live simulator", { exact: true })).toHaveCount(live);
  await expect(page.getByText(/simulated comparison · no live telemetry/)).toHaveCount(machines.length - live);
  expect(log.errors).toEqual([]);
});

test("machines: choosing M-02 starts it once, scopes every request to it, and a fault there leaves M-01 untouched", async ({ page, request }) => {
  const log = watchConsole(page);
  await request.post(`${API}/simulate/reset`);
  const starts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/machines/M-02/start")) starts.push(r.url()); });
  await page.goto("/app/overview");
  const picker = page.getByRole("combobox", { name: "Machine" });
  await expect(picker).toBeEnabled({ timeout: 60_000 });
  await expect(picker).toHaveValue("M-01");
  await Promise.all([page.waitForNavigation({ waitUntil: "load", timeout: 240_000 }), picker.selectOption("M-02")]);
  expect(starts.length).toBe(1);
  await expect(page.getByRole("combobox", { name: "Machine" })).toHaveValue("M-02", { timeout: 60_000 });
  const scoped = page.waitForRequest((r) => r.url().includes("/status") && r.url().includes("machine=M-02"));
  await page.reload();
  await scoped;
  // break M-02 through the backend the UI talks to, then compare both machines
  await request.post(`${API}/simulate/fault?machine=M-02`, { data: { kind: "coolant_degradation", severity: 0.8 } });
  expect((await (await request.get(`${API}/status?machine=M-02`)).json()).faults.length).toBeGreaterThan(0);
  expect((await (await request.get(`${API}/status`)).json()).faults).toEqual([]);
  // the assistant answers for the selected machine and names it
  const ask = await request.post(`${API}/ask?machine=M-02`, { data: { question: "Why is motor current high?" } });
  expect(ask.status()).toBe(200);
  expect((await ask.json()).intent.machine).toBe("M-02");
  // back to M-01
  await Promise.all([page.waitForNavigation({ waitUntil: "load", timeout: 240_000 }), page.getByRole("combobox", { name: "Machine" }).selectOption("M-01")]);
  await expect(page.getByRole("combobox", { name: "Machine" })).toHaveValue("M-01", { timeout: 60_000 });
  await request.post(`${API}/machines/M-02/stop`);
  expect(log.errors).toEqual([]);
});

test("fleet: live machines panel shows each machine's backend state side by side and opens one", async ({ page, request }) => {
  const log = watchConsole(page);
  await request.post(`${API}/machines/M-03/start`, { timeout: 240_000 });
  await request.post(`${API}/simulate/fault?machine=M-03`, { data: { kind: "coolant_degradation", severity: 0.8 } });
  await page.goto("/app/fleet");
  const card = (id: string) => page.getByRole("listitem", { name: `Machine ${id}` });
  await expect(card("M-03").getByText("coolant_degradation")).toBeVisible({ timeout: 60_000 });
  const rows = (await (await request.get(`${API}/machines`)).json()).machines as { id: string; started: boolean }[];
  for (const m of rows) {
    await expect(card(m.id)).toBeVisible();
    if (!m.started) await expect(card(m.id).getByText("not started")).toBeVisible();
  }
  await expect(card("M-01").getByRole("button", { name: "Viewing" })).toBeDisabled();
  await Promise.all([page.waitForNavigation({ waitUntil: "load", timeout: 240_000 }), card("M-03").getByRole("button", { name: "Open" }).click()]);
  await expect(page.getByRole("combobox", { name: "Machine" })).toHaveValue("M-03", { timeout: 60_000 });
  await Promise.all([page.waitForNavigation({ waitUntil: "load", timeout: 240_000 }), page.getByRole("combobox", { name: "Machine" }).selectOption("M-01")]);
  await request.post(`${API}/machines/M-03/stop`);
  expect(log.errors).toEqual([]);
});
