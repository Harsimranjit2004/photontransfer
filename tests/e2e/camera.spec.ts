import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { INPUT } from "./global-setup.ts";

/**
 * Virtual-camera end-to-end test. Path under test:
 * file -> POTP packets -> QR frames -> Y4M video (CLI) -> Chrome fake camera ->
 * getUserMedia -> zxing-wasm decode in a worker -> fountain decode -> SHA-256 -> download.
 * This is a simulated camera, not a physical device.
 */
test("receives a file through the virtual camera and saves identical bytes", async ({ page }) => {
  // Force the plain-download path; the native save dialog cannot be driven headlessly.
  await page.addInitScript(() => delete (window as unknown as Record<string, unknown>).showSaveFilePicker);
  await page.goto("/#/receive");
  await page.getByTestId("start-camera").click();
  await expect(page.getByTestId("scan-indicator")).toHaveText("CODE LOCKED", { timeout: 30_000 });
  await expect(page.getByTestId("session-file")).toHaveText("report-Q3 (final).bin");
  await expect(page.getByTestId("receive-done")).toBeVisible({ timeout: 90_000 });

  await page.screenshot({ path: "docs/screenshots/receive-complete.png" });
  const original = readFileSync(INPUT);
  await expect(page.getByTestId("done-name")).toHaveText("report-Q3 (final).bin");
  await expect(page.getByTestId("done-sha")).toHaveAttribute("data-sha", createHash("sha256").update(original).digest("hex"));

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-file").click()]);
  expect(download.suggestedFilename()).toBe("report-Q3 (final).bin");
  const saved = readFileSync(await download.path());
  expect(saved.equals(original)).toBe(true);

  // The camera must be released once the transfer is done.
  const live = await page.evaluate(() => document.querySelectorAll("video").length);
  expect(live).toBe(0);
});

test("cancel releases the camera and a restart works", async ({ page }) => {
  await page.goto("/#/receive");
  await page.getByTestId("start-camera").click();
  await expect(page.getByTestId("scan-indicator")).toHaveText("CODE LOCKED", { timeout: 30_000 });
  await page.screenshot({ path: "docs/screenshots/receive-scanning.png" });
  await page.getByTestId("cancel-receive").click();
  await expect(page.getByTestId("start-camera")).toBeVisible();
  expect(await page.evaluate(() => (document.querySelector("video") as HTMLVideoElement).srcObject)).toBeNull();
  await page.getByTestId("start-camera").click();
  await expect(page.getByTestId("scan-indicator")).toHaveText("CODE LOCKED", { timeout: 30_000 });
});
