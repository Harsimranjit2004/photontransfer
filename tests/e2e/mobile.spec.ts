import { expect, test } from "@playwright/test";
import { INPUT } from "./global-setup.ts";

const ROUTES: Array<[string, string]> = [
  ["/", "home"],
  ["/#/send", "send"],
  ["/#/receive", "receive"],
  ["/#/lab", "lab"],
  ["/#/help", "help"],
  ["/#/settings", "settings"],
];

test("mobile layout: no horizontal scrolling, navigation reachable, on every page", async ({ page }) => {
  for (const [route, name] of ROUTES) {
    await page.goto(route);
    await page.locator("main h1, main h2").first().waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${route} overflows horizontally`).toBeLessThanOrEqual(0);
    await expect(page.getByRole("navigation", { name: "Main" })).toBeInViewport();
    await page.screenshot({ path: `docs/screenshots/mobile-${name}.png` });
  }
});

test("mobile sender: the code fits the screen with whole-pixel modules", async ({ page }) => {
  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles(INPUT);
  await page.getByTestId("start-send").click();
  const canvas = page.getByTestId("qr-canvas");
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  const vw = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw);
  expect(Number(await canvas.getAttribute("data-scale"))).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: "docs/screenshots/mobile-sending.png" });
});

for (const [w, h, label] of [
  [768, 1024, "tablet"],
  [360, 640, "small-phone"],
] as const) {
  test(`layout holds at ${label} size ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    for (const [route] of ROUTES) {
      await page.goto(route);
      await page.locator("main h1, main h2").first().waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${route} at ${w}px`).toBeLessThanOrEqual(
        0,
      );
    }
  });
}
