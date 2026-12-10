import { expect, test } from "@playwright/test";

test("lab: transport comparison shows fountain codes beating repetition under loss", async ({ page }) => {
  await page.goto("/#/lab");
  await page.getByLabel("File size (KiB)").fill("24");
  await page.getByLabel("Trials per transport").fill("4");
  await page.getByTestId("lab-run").click();
  const rows = page.getByTestId("lab-table").locator("tbody tr");
  await expect(rows).toHaveCount(4, { timeout: 60_000 });
  const cell = async (i: number, col: number): Promise<number> => Number(await rows.nth(i).locator("td").nth(col).textContent());
  const rlf = await cell(1, 2);
  expect(rlf).toBeGreaterThan(1.2); // cannot beat 1/(1-0.2)
  expect(rlf).toBeLessThan(1.45);
  await expect(rows.nth(1).locator("td").nth(1)).toHaveText("4/4");
  const seq = await cell(0, 2);
  if (!Number.isNaN(seq)) expect(seq).toBeGreaterThan(rlf);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export CSV" }).click()]);
  expect(dl.suggestedFilename()).toBe("photon-transport-comparison.csv");
});

test("lab: packet inspector parses samples and flags corruption", async ({ page }) => {
  await page.goto("/#/lab");
  await page.getByTestId("tab-inspect").click();
  await page.getByTestId("sample-manifest").click();
  const table = page.getByTestId("inspect-table");
  await expect(table).toContainText("MANIFEST");
  await expect(table).toContainText("sample.txt");
  await page.getByRole("button", { name: "Corrupted packet" }).click();
  await expect(table).toContainText("bad-crc");
  await page.getByTestId("inspect-hex").fill("not hex");
  await expect(page.getByRole("alert")).toContainText("invalid hex");
});

test("lab: recovery curve, optical budget and device measurements render", async ({ page }) => {
  await page.goto("/#/lab");
  await page.getByTestId("tab-recovery").click();
  await page.getByTestId("recovery-run").click();
  await expect(page.locator("svg.chart polyline")).toHaveCount(4, { timeout: 60_000 });
  await page.getByTestId("tab-optics").click();
  await expect(page.getByRole("cell", { name: "22-L (profile)" })).toBeVisible();
  await page.getByTestId("stream-toggle").click();
  await expect(page.getByTestId("qr-canvas")).toBeVisible();
  await page.getByTestId("stream-toggle").click();
  await page.getByTestId("tab-perf").click();
  await page.getByTestId("perf-run").click();
  await expect(page.getByTestId("perf-table").locator("tbody tr")).toHaveCount(13, { timeout: 90_000 });
  await expect(page.getByTestId("perf-table")).toContainText("20/20 decoded");
});
