import { expect, test } from "@playwright/test";

const API = process.env.E2E_API_URL ?? "http://localhost:8001";

test.beforeAll(async ({ request }) => {
  // an active coolant fault so that the analysis pages have an incident to work on
  await request.post(`${API}/simulate/reset`);
  await request.post(`${API}/simulate/start`);
  await request.post(`${API}/simulate/fault`, { data: { kind: "coolant_degradation", severity: 0.8 } });
  await expect
    .poll(async () => (await (await request.get(`${API}/status`)).json()).incident, { timeout: 90_000, intervals: [3000] })
    .not.toBeNull();
});

test("every sidebar page opens without a crash", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/app/overview");
  const links = page.locator('nav[aria-label="Main"] a[href^="/app/"]');
  await expect(links).toHaveCount(16, { timeout: 60_000 });
  const hrefs = await links.evaluateAll((els) => els.map((e) => e.getAttribute("href") as string));
    for (const href of hrefs) {
    await page.goto(href);
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("main")).not.toBeEmpty();
  }
  expect(errors).toEqual([]);
});

test("what-if: slider -> backend run -> result -> reset", async ({ page }) => {
  await page.goto("/app/whatif");
  const run = page.getByRole("button", { name: /Run Simulation/ });
  await expect(run).toBeDisabled({ timeout: 60_000 });
  await page.getByRole("slider", { name: "Coolant Pressure" }).fill("10");
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.getByText("Baseline risk")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Within variable limits · not Guardian-reviewed|outside its safe range/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Reset sliders" }).click();
  await expect(page.getByText("Baseline risk")).toHaveCount(0);
  await expect(run).toBeDisabled();
});

test("counterfactual: custom branch comes from the backend and Reset restores the defaults", async ({ page }) => {
  await page.goto("/app/counterfactual");
  const go = page.getByRole("button", { name: /Run counterfactual/ });
  await expect(go).toBeDisabled();
  await page.getByRole("slider", { name: "Change in percent" }).fill("10");
  await go.click();
  await expect(page.getByText(/Your change: coolant_pressure \+10%/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Reset to the recommended branches/ }).click();
  await expect(page.getByText(/CausalTwin fix:/).first()).toBeVisible({ timeout: 60_000 });
});

test("safety: a limit change needs confirmation and cancel leaves the backend untouched", async ({ page, request }) => {
  const before = (await (await request.get(`${API}/safety/limits`)).json()).limits;
  await page.goto("/app/safety");
  const vib = page.locator("label", { hasText: "Maximum vibration" }).locator("input");
  await vib.fill(String(before.max_vibration + 1));
  await page.getByRole("button", { name: /Review changes/ }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Loosening a limit");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  const after = (await (await request.get(`${API}/safety/limits`)).json()).limits;
  expect(after).toEqual(before);
});

test("assistant: a Guardian question is answered from backend state, never as approval of a non-executable fix", async ({ page }) => {
  await page.goto("/app/assistant");
  await page.getByLabel(/Evidence-grounded operator question/).fill("Is the recommended fix approved by the Safety Guardian?");
  await page.getByRole("button", { name: "Ask CausalTwin" }).click();
  const answer = page.getByText(/Safety Guardian's decision|no active recommendation|has not reviewed/i);
  await expect(answer.first()).toBeVisible({ timeout: 90_000 });
  const text = await answer.first().innerText();
  if (/HUMAN_REVIEW|REJECTED/.test(text)) expect(text).toMatch(/not executable/);
  expect(text).not.toMatch(/approved.*\(not executable/i);
  await page.getByRole("button", { name: "Clear answer" }).click();
  await expect(answer).toHaveCount(0);
});
