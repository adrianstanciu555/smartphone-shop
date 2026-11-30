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
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: { ...devices["Desktop Chrome"], ...mainConfig.use },
  // Same app server as the main suite (production build on :3100, reused if already running). No database reset.
  webServer: mainConfig.webServer,
});
