import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { PASSWORD, SECRET_INPUT } from "./global-setup.ts";

test("encrypted transfer: wrong password is refused, right password yields the exact file", async ({ page }) => {
  await page.addInitScript(() => delete (window as unknown as Record<string, unknown>).showSaveFilePicker);
  await page.goto("/#/receive");
  await page.getByTestId("start-camera").click();
  await expect(page.getByTestId("session-file")).toHaveText("Encrypted transfer", { timeout: 30_000 });
  // Nothing about the file is shown before unlocking.
  await expect(page.getByTestId("session-panel")).not.toContainText("secret-notes");

  await page.getByTestId("receive-password").fill("not the password");
  await page.getByTestId("unlock").click();
  await expect(page.getByTestId("wrong-password")).toBeVisible();
  await expect(page.getByTestId("receive-done")).toHaveCount(0);

  await page.getByTestId("receive-password").fill(PASSWORD);
  await page.getByTestId("unlock").click();
  await expect(page.getByTestId("receive-done")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("done-name")).toHaveText("secret-notes.txt");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-file").click()]);
  expect(readFileSync(await download.path()).equals(readFileSync(SECRET_INPUT))).toBe(true);
});
