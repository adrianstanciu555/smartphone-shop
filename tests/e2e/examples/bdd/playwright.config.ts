import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { defineBddConfig } from "playwright-bdd";
import mainConfig from "../../playwright.config";

// bddgen turns the .feature files into Playwright tests in .features-gen/, which becomes the testDir.
const testDir = defineBddConfig({
  features: "features/*.feature",
  steps: "steps/*.ts",
});

export default defineConfig({
  testDir,
  // Own output folders, so the main suite's report and results are not overwritten.
  outputDir: path.join(__dirname, "test-results"),
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: path.join(__dirname, "playwright-report") }]],
  use: { ...devices["Desktop Chrome"], ...mainConfig.use },
  // Same app server as the main suite (production build on :3100, reused if already running). No database reset.
  webServer: mainConfig.webServer,
});
