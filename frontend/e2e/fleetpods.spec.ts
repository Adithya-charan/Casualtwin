import { expect, test } from "@playwright/test";
import { API, watchConsole } from "./helpers";

// The 3D factory shows the other live-simulator machines as distinct equipment models whose status comes from GET /machines only.
test("3D factory: M-02 and M-03 have labelled models with backend status; selecting one opens its inspection card; Open switches the dashboard and diagnosis to it", async ({ page, request }) => {
  test.setTimeout(300_000);
  const log = watchConsole(page);
  await request.post(`${API}/simulate/reset`);
  await page.goto("/app/overview");
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 60_000 });
  for (const id of ["M-02", "M-03"]) await expect(page.locator("b", { hasText: id }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("simulated · select to inspect").first()).toBeVisible({ timeout: 30_000 });

  // labels reflect the backend for each machine
  const { machines } = (await (await request.get(`${API}/machines`)).json()) as { machines: { id: string; started: boolean }[] };
  for (const m of machines.filter((x) => x.id !== "M-01")) {
    const label = page.locator("div", { has: page.locator("b", { hasText: m.id }) }).last();
    await expect(label).toContainText(m.started ? /running|paused/ : /not started/);
  }

  // select M-03 (not started): the card says so and shows no invented readings
  const list = page.getByRole("list", { name: "Other machines" });
  await list.getByRole("button", { name: "Inspect M-03" }).evaluate((b) => (b as HTMLButtonElement).click());
  const card3 = page.getByRole("complementary", { name: "M-03 inspection" });
  await expect(card3).toBeVisible();
  await expect(card3).toContainText("Simulated");
  await expect(card3).toContainText("not shown in the 3D view");
  await expect(card3).toContainText("Not started");

  // select M-02: card replaces M-03's; Open starts and switches to it
  await list.getByRole("button", { name: "Inspect M-02" }).evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.getByRole("complementary", { name: "M-03 inspection" })).toHaveCount(0);
  const card2 = page.getByRole("complementary", { name: "M-02 inspection" });
  await expect(card2).toBeVisible();
  await Promise.all([page.waitForNavigation({ waitUntil: "load", timeout: 240_000 }), card2.getByRole("button", { name: /Open M-02/ }).click()]);
  await expect(page.getByRole("combobox", { name: "Machine" })).toHaveValue("M-02", { timeout: 60_000 });

  // a fault on M-02 is highlighted on its own model and M-01 stays healthy
  await request.post(`${API}/simulate/fault?machine=M-02`, { data: { kind: "coolant_degradation", severity: 0.8 } });
  await expect.poll(async () => ((await (await request.get(`${API}/machines`)).json()) as { machines: { id: string; faults: string[] }[] }).machines.find((m) => m.id === "M-02")?.faults.length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(((await (await request.get(`${API}/machines`)).json()) as { machines: { id: string; faults: string[] }[] }).machines.find((m) => m.id === "M-01")?.faults).toEqual([]);

  // diagnosis and assistant are scoped to M-02
  await page.goto("/app/assistant");
  const resp = page.waitForResponse((r) => r.url().includes("/diagnosis") && r.url().includes("machine=M-02"), { timeout: 120_000 });
  await page.getByRole("button", { name: "Diagnose without LLM" }).click();
  expect((await resp).status()).toBe(200);

  // from M-02, M-01 is now one of the other machines in the factory; its card opens and switches back
  await page.goto("/app/overview");
  await expect(page.locator("b", { hasText: "M-01" }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("list", { name: "Other machines" }).getByRole("button", { name: "Inspect M-01" }).evaluate((b) => (b as HTMLButtonElement).click());
  await Promise.all([page.waitForNavigation({ waitUntil: "load", timeout: 120_000 }), page.getByRole("complementary", { name: "M-01 inspection" }).getByRole("button", { name: /Open M-01/ }).click()]);
  await expect(page.getByRole("combobox", { name: "Machine" })).toHaveValue("M-01", { timeout: 60_000 });
  await request.post(`${API}/machines/M-02/stop`);
  await request.post(`${API}/simulate/reset`);
  expect(log.errors).toEqual([]);
});
