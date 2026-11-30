import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import mainConfig from "../../playwright.config";

export default defineConfig({
  testDir: ".",
  // Own output folders, so the main suite's report and results are not overwritten.
  outputDir: path.join(__dirname, "test-results"),
  fullyParallel: true,
  timeout: 60_000,
  reporter: [["list"], ["html", { open: "never", outputFolder: path.join(__dirname, "playwright-report") }]],
  use: {
    ...devices["Desktop Chrome"],
    ...mainConfig.use,
    viewport: { width: 1280, height: 720 },
    colorScheme: "light",
  },
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      // Baselines differ per OS (fonts, anti-aliasing), so each platform keeps its own folder.
      pathTemplate: "{testDir}/__screenshots__/{platform}/{arg}{ext}",
      maxDiffPixelRatio: 0.01,
      animations: "disabled",
    },
    toMatchAriaSnapshot: {
      pathTemplate: "{testDir}/__aria__/{arg}{ext}",
    },
  },
  // Same app server as the main suite (production build on :3100, reused if already running). No database reset.
  webServer: mainConfig.webServer,
});
