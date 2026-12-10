import { expect, test } from "@playwright/test";
import { INPUT } from "./global-setup.ts";

test("home page explains the product and links to both flows", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("screen and a camera");
  await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
  await page.getByTestId("go-send").click();
  await expect(page).toHaveURL(/#\/send$/);
  await expect(page).toHaveTitle(/Send/);
  await page.goBack();
  await page.getByTestId("go-receive").click();
  await expect(page.getByTestId("start-camera")).toBeVisible();
});

test("send flow: select, review, transmit, pause, resume, stop", async ({ page }) => {
  await page.goto("/#/send");
  await expect(page.getByTestId("start-send")).toBeDisabled();
  await page.getByTestId("file-input").setInputFiles(INPUT);
  const summary = page.getByTestId("send-summary");
  await expect(summary).toContainText("46.9 KiB");
  await expect(summary).toContainText("None"); // no encryption yet
  await expect(page.getByText(/Estimated time/)).toBeVisible();

  await page.getByTestId("start-send").click();
  await expect(page.getByTestId("send-state")).toHaveText("LIVE");
  const canvas = page.getByTestId("qr-canvas");
  await expect(canvas).toBeVisible();
  // Modules must map to whole device pixels.
  expect(Number(await canvas.getAttribute("data-scale"))).toBeGreaterThanOrEqual(2);
  const frames = page.getByTestId("send-frames");
  await expect.poll(async () => Number(await frames.textContent()), { timeout: 10_000 }).toBeGreaterThan(12);

  // The animation really changes what is on screen.
  const a = await canvas.screenshot();
  await page.waitForTimeout(400);
  expect((await canvas.screenshot()).equals(a)).toBe(false);

  // Elapsed time advances while live, and nothing is drawn over the code.
  await expect.poll(async () => parseFloat((await page.getByTestId("send-elapsed").textContent()) ?? "0")).toBeGreaterThan(0.5);
  await expect(page.getByTestId("stage").getByRole("button")).toHaveCount(0);

  await page.getByRole("button", { name: "Pause" }).first().click();
  await expect(page.getByTestId("send-state")).toHaveText("PAUSED");
  const paused = Number(await frames.textContent());
  await page.waitForTimeout(500);
  expect(Number(await frames.textContent())).toBe(paused);
  await page.getByRole("button", { name: "Resume" }).first().click();
  await expect.poll(async () => Number(await frames.textContent())).toBeGreaterThan(paused);

  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("send-stopped")).toContainText("Whether the file arrived is shown on the receiving device");
  await expect(page.getByTestId("start-send")).toBeEnabled();
});

test("password switches the transfer to encrypted and several files become a bundle", async ({ page }) => {
  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("alpha ".repeat(2000)) },
    { name: "b.csv", mimeType: "text/csv", buffer: Buffer.from("x,y\n1,2\n".repeat(1500)) },
  ]);
  await expect(page.getByTestId("send-summary")).toContainText("smaller"); // text compresses
  await expect(page.getByText(/bundled into one ZIP/)).toBeVisible();
  await page.getByTestId("password").fill("correct horse battery");
  await expect(page.getByTestId("send-summary")).toContainText("AES-256-GCM");
});

test("advanced settings reject incompatible configurations", async ({ page }) => {
  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles(INPUT);
  await page.getByText("Experimental", { exact: true }).click();
  await page.getByLabel("QR version (1-40)").fill("2");
  await page.getByLabel("Error correction").selectOption("H");
  await expect(page.getByRole("alert").filter({ hasText: "holds too little data" })).toBeVisible();
  await expect(page.getByTestId("start-send")).toBeDisabled();
  await page.getByLabel("QR version (1-40)").fill("18");
  await expect(page.getByTestId("start-send")).toBeEnabled();
  await page.getByLabel("Frame rate (fps)").fill("0");
  await expect(page.getByRole("alert").filter({ hasText: "Frame rate" })).toBeVisible();
});

test("oversized files are refused with an explanation", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByLabel("Largest file to send (MiB)").fill("1");
  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles({ name: "big.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(1_200_000, 7) });
  await expect(page.getByRole("alert").filter({ hasText: "above the 1 MiB limit" })).toBeVisible();
  await expect(page.getByTestId("start-send")).toBeDisabled();
});

test("camera failure is explained instead of failing silently", async ({ page }) => {
  await page.goto("/#/receive");
  await page.getByTestId("start-camera").click();
  await expect(page.getByTestId("receive-error")).toContainText(/camera/i);
  await expect(page.getByTestId("start-camera")).toBeEnabled();
});

test("settings: theme, history opt-in and reset persist", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByTestId("theme-select").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByTestId("history-toggle")).not.toBeChecked();
  await page.getByTestId("history-toggle").check();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByTestId("history-toggle")).toBeChecked();
  await page.getByTestId("clear-history").click();
  await expect(page.getByRole("status").filter({ hasText: "history cleared" })).toBeVisible();
  await page.getByTestId("reset-settings").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
});

test("no request leaves the origin", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["localhost", "127.0.0.1"].includes(u.hostname) && !["data:", "blob:"].includes(u.protocol)) external.push(r.url());
  });
  for (const route of ["/", "/#/send", "/#/receive", "/#/lab", "/#/help", "/#/settings"]) await page.goto(route);
  await page
    .getByTestId("tab-inspect")
    .waitFor({ state: "detached" })
    .catch(() => undefined);
  expect(external).toEqual([]);
});

test("keyboard: skip link and navigation are reachable", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Send", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/send$/);
});
