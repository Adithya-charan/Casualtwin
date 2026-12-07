import { expect, test } from "@playwright/test";
import { watchConsole } from "./helpers";

test("public site: landing shows the production line, Explore Digital Twin opens the line scene, Home and Launch Command Center work", async ({ page }) => {
  test.setTimeout(240_000);
  const log = watchConsole(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Discover Why Machines Fail. Prevent What Happens Next." })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("hero-line")).toContainText(/Robotic arm.*CNC.*Inspection.*Reject bin/is);
  await expect(page.getByRole("link", { name: "Launch Command Center" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Explore Digital Twin" }).first().click();
  await expect(page).toHaveURL(/\/twin/);
  // the same production-line components as the dashboard: robot hook in line mode and the station labels
  await expect.poll(() => page.evaluate(() => { const f = (window as unknown as { __ctRobot?: () => { lineMode: boolean } }).__ctRobot; return f ? f().lineMode : null; }), { timeout: 120_000 }).toBe(true);
  for (const t of ["tag-cnc", "tag-inspection", "tag-output", "tag-rejected"]) await expect(page.getByTestId(t)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("line-hud")).toContainText(/Simulated telemetry/);
  await expect(page.getByTestId("production-panel")).toBeVisible();
  const presets = page.getByRole("group", { name: "Camera presets" });
  for (const name of ["Production line", "Robot", "CNC", "Inspection & sorting", "Input conveyor"]) await expect(presets.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Walk" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the landing page" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("link", { name: "Launch Command Center" }).first().click();
  await expect(page).toHaveURL(/\/app/);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible({ timeout: 60_000 });
  expect(log.errors).toEqual([]);
});
