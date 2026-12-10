import { expect, test } from "@playwright/test";
import { INPUT } from "./global-setup.ts";

test("works with the network disconnected after first load", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByTestId("offline-state")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  // Everything needed later, including the WebAssembly decoder and both workers, is already cached.
  const cached = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((k) => k.startsWith("photon-"));
    const keys = (await (await caches.open(names[0]!)).keys()).map((r) => new URL(r.url).pathname);
    return {
      caches: names.length,
      wasm: keys.some((k) => k.endsWith(".wasm")),
      workers: keys.filter((k) => k.includes(".worker-")).length,
      fonts: keys.filter((k) => k.endsWith(".woff2")).length,
    };
  });
  expect(cached.caches).toBe(1);
  expect(cached.wasm).toBe(true);
  expect(cached.workers).toBe(2);
  expect(cached.fonts).toBeGreaterThan(0);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.goto("/#/send");
  await page.getByTestId("file-input").setInputFiles(INPUT);
  await page.getByTestId("start-send").click();
  await expect(page.getByTestId("send-state")).toHaveText("LIVE");
  await expect.poll(async () => Number(await page.getByTestId("send-frames").textContent())).toBeGreaterThan(5);
  // The decoder loads offline too.
  const wasmOk = await page.evaluate(async () => {
    const names = await caches.keys();
    const keys = await (await caches.open(names[0]!)).keys();
    const url = keys.find((r) => r.url.endsWith(".wasm"))!.url;
    const res = await fetch(url);
    return res.ok && (await WebAssembly.validate(await res.arrayBuffer()));
  });
  expect(wasmOk).toBe(true);
  await page.goto("/#/lab");
  await expect(page.getByTestId("lab-run")).toBeVisible(); // lazily loaded chunk served from cache
});
