import { expect, test } from "@playwright/test";
import { watchConsole } from "./helpers";

async function ask(page: import("@playwright/test").Page, q: string): Promise<void> {
  await page.getByLabel(/Evidence-grounded operator question/).fill(q);
  await page.getByRole("button", { name: "Ask CausalTwin" }).click();
}

test("assistant: different wording is routed to the right engine and labelled with its true source", async ({ page }) => {
  test.setTimeout(240_000);
  const log = watchConsole(page);
  await page.goto("/app/assistant");
  await expect(page.getByTestId("ask-context")).toContainText(/Answering for Machine M-0\d/, { timeout: 60_000 });
  const cases: [string, RegExp, RegExp][] = [
    ["How does a robotic arm work?", /Equipment documentation/, /not a reading from a real plant/],
    ["whats the purpose of the reject bin", /Equipment documentation/, /reject bin/i],
    ["What happens if coolant pressure increases by 5%?", /What-if simulator/, /model prediction/],
    ["Explain the causal graph", /Causal engine/, /learned/i],
    ["qwerty zxcv blorp", /Assistant \(no engine data used\)/, /could not tell what you are asking/],
  ];
  for (const [q, source, text] of cases) {
    await ask(page, q);
    const turn = page.getByTestId("ask-turn").filter({ hasText: q }).last();
    await expect(turn).toBeVisible({ timeout: 90_000 });
    await expect(turn.getByTestId("ask-source")).toContainText(source);
    await expect(turn).toContainText(text);
    await expect(turn).not.toContainText(/Intent: unsupported/);
  }
  expect(log.errors).toEqual([]);
});

test("assistant: a follow-up is understood from the previous answer, and an ambiguous question asks back", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/app/assistant");
  await expect(page.getByTestId("ask-context")).toBeVisible({ timeout: 60_000 });
  await ask(page, "What happens if coolant pressure increases by 5%?");
  await expect(page.getByTestId("ask-turn").first()).toContainText(/increasing|Raising/i, { timeout: 90_000 });
  await ask(page, "and for 10%?");
  const second = page.getByTestId("ask-turn").nth(1);
  await expect(second).toContainText(/10%/, { timeout: 90_000 });
  await expect(second.getByTestId("ask-source")).toContainText(/What-if simulator/);
  await ask(page, "coolant");
  const third = page.getByTestId("ask-turn").nth(2);
  await expect(third).toContainText(/coolant pressure or coolant flow/, { timeout: 90_000 });
  await expect(page.getByRole("list", { name: "Suggested follow-up questions" })).toBeVisible();
});
