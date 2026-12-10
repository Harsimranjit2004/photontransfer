import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { INPUT } from "./global-setup.ts";

const ROUTES = ["/", "/#/send", "/#/receive", "/#/lab", "/#/help", "/#/settings"];

for (const scheme of ["light", "dark"] as const) {
  test(`axe finds no WCAG A/AA violations (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    for (const route of ROUTES) {
      await page.goto(route);
      await page.locator("main h1, main h2").first().waitFor();
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${route} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    }
  });
}

test("axe: live transmission view", async ({ page }) => {
  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles(INPUT);
  await page.getByTestId("start-send").click();
  await expect(page.getByTestId("send-state")).toHaveText("LIVE");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
});
