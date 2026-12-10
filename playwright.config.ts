import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const TMP = join(import.meta.dirname, "artifacts/tmp/e2e");
const camera = (video: string) => ({
  ...devices["Desktop Chrome"],
  permissions: ["camera"],
  launchOptions: {
    // Chrome's built-in fake capture device plays this file as the camera: a virtual camera with no hardware.
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${join(TMP, video)}`],
  },
});

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "artifacts/test-results/e2e.json" }]],
  outputDir: "artifacts/tmp/playwright",
  use: { baseURL: "http://localhost:4173", trace: "retain-on-failure" },
  webServer: { command: "npm run preview", url: "http://localhost:4173", reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testMatch: /(app|lab|offline|a11y|loopback|screenshots)\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
    { name: "camera", use: camera("camera.y4m"), testMatch: /camera\.spec\.ts/ },
    // Demo recordings are produced on request only: PHOTON_DEMO=1 npx playwright test --project=demo
    ...(process.env.PHOTON_DEMO ? [{ name: "demo", use: { ...devices["Desktop Chrome"] }, testMatch: /demo\.spec\.ts/ }] : []),
    { name: "camera-encrypted", use: camera("camera-encrypted.y4m"), testMatch: /camera-encrypted\.spec\.ts/ },
  ],
});
