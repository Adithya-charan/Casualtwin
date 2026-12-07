import { expect, test } from "@playwright/test";
import { watchConsole } from "./helpers";

test("landing: headline, Launch Command Center opens the dashboard, Explore Digital Twin opens /twin", async ({ page }) => {
  const log = watchConsole(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Discover Why Machines Fail/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "Launch Command Center" }).first().click();
  await expect(page).toHaveURL(/\/app/);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible({ timeout: 60_000 });
  await page.goto("/");
  await page.getByRole("link", { name: "Explore Digital Twin" }).first().click();
  await expect(page).toHaveURL(/\/twin/);
  await expect(page.locator("canvas, [role=alert], h1, h2").first()).toBeVisible({ timeout: 60_000 });
  expect(log.errors).toEqual([]);
});
