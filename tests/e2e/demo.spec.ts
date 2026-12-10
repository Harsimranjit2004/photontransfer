import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { INPUT, TMP } from "./global-setup.ts";

/**
 * Records the demonstration videos in artifacts/demo/video. Not part of the normal test run:
 *
 *   PHOTON_DEMO=1 npx playwright test --project=demo
 *
 * The receiver recording uses Chromium's fake camera fed by a generated video, not a physical camera.
 */
const OUT = join(import.meta.dirname, "../../artifacts/demo/video");

test("record sender demonstration", async ({ browser, baseURL }) => {
  mkdirSync(OUT, { recursive: true });
  const ctx = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: join(TMP, "video-sender"), size: { width: 1280, height: 720 } },
  });
  const page = await ctx.newPage();
  await page.goto("/");
  await page.waitForTimeout(1200);
  await page.getByTestId("go-send").click();
  await page.waitForTimeout(600);
  await page.getByTestId("file-input").setInputFiles(INPUT);
  await expect(page.getByTestId("send-summary")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.getByTestId("start-send").click();
  await expect(page.getByTestId("send-state")).toHaveText("LIVE");
  await page.waitForTimeout(5000);
  await page.getByRole("button", { name: "Pause" }).first().click();
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Resume" }).first().click();
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Stop" }).click();
  await page.waitForTimeout(1200);
  const video = page.video()!;
  await ctx.close();
  copyFileSync(await video.path(), join(OUT, "sender.webm"));
});

test("record receiver demonstration (virtual camera)", async ({ baseURL }) => {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${join(TMP, "camera.y4m")}`],
  });
  try {
    const ctx = await browser.newContext({
      baseURL,
      permissions: ["camera"],
      viewport: { width: 900, height: 900 },
      recordVideo: { dir: join(TMP, "video-receiver"), size: { width: 900, height: 900 } },
    });
    const page = await ctx.newPage();
    await page.addInitScript(() => delete (window as unknown as Record<string, unknown>).showSaveFilePicker);
    await page.goto("/#/receive");
    await page.waitForTimeout(1000);
    await page.getByTestId("start-camera").click();
    await expect(page.getByTestId("receive-done")).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await page.getByText("Technical details").click();
    await page.waitForTimeout(2500);
    const video = page.video()!;
    await ctx.close();
    copyFileSync(await video.path(), join(OUT, "receiver-virtual-camera.webm"));
  } finally {
    await browser.close();
  }
});
