import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { PNG } from "pngjs";
import { Rng } from "@photon/core";
import { y4mFrame, y4mHeader } from "@photon/sim";
import { TMP } from "./global-setup.ts";

/**
 * Full UI loopback. The sender UI transmits in one browser; what it actually paints is
 * captured as screenshots at arbitrary moments, assembled into a video, and played to the
 * receiver UI in a second browser as its camera. Frames are sampled asynchronously, so
 * some are missed and some repeat: exactly what the fountain code is for.
 */
test("sender UI -> captured pixels -> virtual camera -> receiver UI reproduces the file", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  const original = Buffer.from(new Rng(77).bytes(18_000));
  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles({ name: "loopback.dat", mimeType: "application/octet-stream", buffer: original });
  await page.getByTestId("start-send").click();
  const canvas = page.getByTestId("qr-canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(async () => Number(await page.getByTestId("send-frames").textContent())).toBeGreaterThan(1);

  const W = 1280;
  const H = 720;
  const parts: Uint8Array[] = [y4mHeader(W, H, 15)];
  const seen = new Set<string>();
  for (let i = 0; i < 110; i++) {
    const png = PNG.sync.read(await canvas.screenshot());
    expect(png.width).toBeLessThanOrEqual(H);
    const gray = new Uint8Array(W * H).fill(255);
    const ox = (W - png.width) >> 1;
    const oy = (H - png.height) >> 1;
    for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) gray[(y + oy) * W + x + ox] = png.data[(y * png.width + x) * 4]!;
    seen.add(Buffer.from(gray.subarray(W * (H >> 1), W * (H >> 1) + W * 8)).toString("base64"));
    parts.push(y4mFrame({ width: W, height: H, data: gray }));
  }
  expect(seen.size).toBeGreaterThan(35); // the capture saw many distinct frames
  mkdirSync(TMP, { recursive: true });
  const video = join(TMP, "loopback.y4m");
  writeFileSync(video, Buffer.concat(parts));

  const browser = await chromium.launch({
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${video}`],
  });
  try {
    const ctx = await browser.newContext({ baseURL, permissions: ["camera"] });
    const rx = await ctx.newPage();
    await rx.addInitScript(() => delete (window as unknown as Record<string, unknown>).showSaveFilePicker);
    await rx.goto("/#/receive");
    await rx.getByTestId("start-camera").click();
    await expect(rx.getByTestId("receive-done")).toBeVisible({ timeout: 120_000 });
    await expect(rx.getByTestId("done-name")).toHaveText("loopback.dat");
    const [download] = await Promise.all([rx.waitForEvent("download"), rx.getByTestId("save-file").click()]);
    expect(readFileSync(await download.path()).equals(original)).toBe(true);
  } finally {
    await browser.close();
  }
});
