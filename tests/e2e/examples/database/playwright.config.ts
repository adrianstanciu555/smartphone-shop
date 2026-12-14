import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const frontendEnv = path.resolve(__dirname, "../../../../frontend/.env.local");

// Same DATABASE_URL as the app. Each worker builds its own throwaway schema in that database.
if (!process.env.DATABASE_URL && existsSync(frontendEnv)) process.loadEnvFile(frontendEnv);

export default defineConfig({
  testDir: ".",
  outputDir: path.join(__dirname, "test-results"),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 4,
  timeout: 30_000,
  reporter: [["list"], ["html", { open: "never", outputFolder: path.join(__dirname, "playwright-report") }]],
  // Database only: no browser, no web server and no global database reset.
});
