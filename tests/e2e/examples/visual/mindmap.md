# Visual tests mindmap

Overview of the visual regression examples in this folder: what visual tests are, the two snapshot types, the config, the logic of each test, the 9 tests, how they stay stable, how to run them and how they were verified. Details are in the [README](README.md).

```mermaid
%%{init: {
  "theme": "base",
  "themeVariables": {
    "primaryColor": "#1e293b", "primaryTextColor": "#ffffff",
    "git0": "#1e293b", "gitBranchLabel0": "#ffffff",
    "cScale0": "#334155", "cScaleLabel0": "#ffffff",
    "cScale1": "#1d4ed8", "cScaleLabel1": "#ffffff",
    "cScale2": "#7e22ce", "cScaleLabel2": "#ffffff",
    "cScale3": "#047857", "cScaleLabel3": "#ffffff",
    "cScale4": "#b45309", "cScaleLabel4": "#ffffff",
    "cScale5": "#be123c", "cScaleLabel5": "#ffffff",
    "cScale6": "#0e7490", "cScaleLabel6": "#ffffff",
    "cScale7": "#4338ca", "cScaleLabel7": "#ffffff",
    "cScale8": "#9a3412", "cScaleLabel8": "#ffffff",
    "cScale9": "#15803d", "cScaleLabel9": "#ffffff",
    "cScale10": "#a21caf", "cScaleLabel10": "#ffffff",
    "cScale11": "#0369a1", "cScaleLabel11": "#ffffff"
  }
}}%%
mindmap
  root((Visual tests))
    What visual tests are
      First run saves a baseline
      A person reviews and commits it
      Later runs compare with the baseline
      Too many different pixels - test fails
        Report shows expected, actual and diff
      Intended change - update the baseline
    Snapshot types
      Screenshot - toHaveScreenshot
        Compares pixels in a PNG
        Sees colours, spacing, fonts, images
        One baseline folder per OS
      ARIA snapshot - toMatchAriaSnapshot
        Compares the accessibility tree as YAML
        Roles, names, disabled states
        Same on every OS
    Config - playwright.config.ts
      Reuses webServer and baseURL - app on port 3100
      Desktop Chrome, viewport 1280x720, light theme
      Screenshot baselines - screenshots folder, one subfolder per OS
      Tolerance - maxDiffPixelRatio 0.01
      Animations disabled, caret hidden
      ARIA baselines - aria folder, shared by all OS
      Own report and test-results folders
      No database reset
    Logic of each test
      1 - Arrange a known state
        Seeded product, new customer or mocked API
      2 - Wait for content
        Web-first assertion
      3 - Load images
        loadImages scrolls to each image and waits
      4 - Remove what changes
        Mask the header, move the mouse away
      5 - Take the snapshot
        Full page or one element
      6 - Compare with the baseline
        Pass - within tolerance
        Fail - diff in the report
    Tests - 9
      Screenshots - 7
        Login page - full page
        Catalog screen protectors - full page, 10 cards
        Product with phone photo - details element
        Out-of-stock product - details element
        Cart with two products - full page, header masked
          Subtotal 49.97 EUR
        Checkout validation errors - main element
          Total 24.98 EUR
        Search suggestions - panel, mocked API
      ARIA snapshots - 2
        Login form structure
        Out-of-stock product - quantity and button disabled
    Stability
      Fixed viewport, browser and theme
      Seeded data, no paid orders
      New customer per test
      Mocked API for suggestions
      Element screenshots where possible
      Mask random content
      Images loaded before the snapshot
      Baselines per OS, never mixed
    How to run
      Prerequisites
        Freshly seeded database
        frontend/.env.local
        npm ci and Chromium
      npm run test:visual - compare, 9 tests
      npm run test:visual:update - accept a change
      Filter with -g
        screenshots - 7 tests
        ARIA snapshots - 2 tests
      show-report examples/visual/playwright-report
      Not run by npm test or CI
      Windows baselines only
        Other OS - run the update there first
    Verification
      npm run typecheck passes
      9 of 9 passed
      repeat-each 3 - 27 of 27 passed
      Wrong baseline - test failed, restored - passed
      Every baseline image checked by eye
      Main suite still 122 tests
```
