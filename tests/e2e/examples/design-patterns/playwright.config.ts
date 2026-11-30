import { defineConfig } from "@playwright/test";

// The examples need no browser, app or database, so there is no webServer or globalSetup here.
export default defineConfig({
  testDir: ".",
  reporter: [["list"]],
});
