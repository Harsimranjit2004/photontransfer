import { expect, test } from "@playwright/test";
import { INPUT } from "./global-setup.ts";

/** Captures the documentation screenshots in docs/screenshots from the real, running app. */
test("documentation screenshots", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.screenshot({ path: "docs/screenshots/home-light.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: "docs/screenshots/home-dark.png" });
  await page.emulateMedia({ colorScheme: "light" });

  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles(INPUT);
  await expect(page.getByTestId("send-summary")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/send-review.png", fullPage: true });
  await page.getByTestId("start-send").click();
  await expect.poll(async () => Number(await page.getByTestId("send-frames").textContent())).toBeGreaterThan(20);
  await page.screenshot({ path: "docs/screenshots/send-live.png" });

  await page.goto("/#/receive");
  await page.screenshot({ path: "docs/screenshots/receive-idle.png" });
  await page.goto("/#/lab");
  await page.getByLabel("File size (KiB)").fill("32");
  await page.getByLabel("Trials per transport").fill("6");
  await page.getByTestId("lab-run").click();
  await expect(page.getByTestId("lab-table").locator("tbody tr")).toHaveCount(4, { timeout: 60_000 });
  await page.screenshot({ path: "docs/screenshots/lab-compare.png", fullPage: true });
  await page.getByTestId("tab-recovery").click();
  await page.getByTestId("recovery-run").click();
  await expect(page.locator("svg.chart polyline")).toHaveCount(4, { timeout: 60_000 });
  await page.screenshot({ path: "docs/screenshots/lab-recovery.png", fullPage: true });
  await page.getByTestId("tab-inspect").click();
  await page.getByTestId("sample-manifest").click();
  await page.screenshot({ path: "docs/screenshots/lab-inspector.png", fullPage: true });
  await page.goto("/#/settings");
  await page.screenshot({ path: "docs/screenshots/settings.png", fullPage: true });
});
