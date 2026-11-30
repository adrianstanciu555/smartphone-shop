# Accessibility tests mindmap

Overview of the accessibility examples in this folder: what is tested and why, the three layers, the scan fixture, the logic of each test, the 26 tests, the findings, how to run them and how they were verified. Details are in the [README](README.md).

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
  root((Accessibility tests))
    What and why
      Usable with keyboard, screen reader, zoom, small screen
      WCAG level A and AA
      EN 301 549 points to WCAG 2.1 AA
      Scans also include WCAG 2.2 AA rules
    Three layers
      Automated scan - axe-core
        Missing alt, labels, contrast, ARIA
        Only part of WCAG
      Targeted checks - Playwright
        Keyboard, roles, descriptions, alerts, reflow
      Manual review - people
        Meaning, clarity, screen reader experience
        Not automated here
    Setup
      @axe-core/playwright dev dependency
      playwright.config.ts
        Reuses webServer and baseURL - app on port 3100
        Own report and test-results folders
        No database reset
      axe.ts - scanA11y fixture
        Same WCAG tags for every scan
        Full results attached as axe-results
        Short summary - rule, impact, help, targets
        Extends the suite fixtures
      npm script test:a11y
    Logic of each test
      1 - Bring the page to a known state
        Seeded data, new customer, mocked API
      2 - Wait with a web-first assertion
      3 - Scan with axe or check behaviour
      4 - Expect no violations or the expected state
      5 - Real defect - keep it visible with test.fail
    Tests - 26
      Automated scan - 10
        Login, catalog, empty state
        Suggestions open - mocked API
        Product, out-of-stock product
        Cart, checkout, checkout errors
        Self-check - injected image-alt and button-name found
      Keyboard - 4
        Tab order on login - 2.4.3
        Log in with keyboard only - 2.1.1
        Catalog search with Enter - 2.1.1
        Visible focus indicator - 2.4.7
      Semantics - 8
        Language, title, one h1, landmarks - 3 pages
        Errors linked to fields - 3.3.1
        Delivery radio group with a name - 1.3.1
        Declined payment is an alert - 4.1.3
        Suggestion panel is a status region - 4.1.3
        All catalog images have alt text - 1.1.1
      Reflow at 320 px - 4
        Catalog fits
        Product page fits
        Checkout - known failure
        Checkout main content fits
    Findings
      Signed-in header does not wrap at 320 px
        WCAG 1.4.10 Reflow - medium
        Kept as test.fail with the reason
      Suggestions announced only as Suggestions
        Not a WCAG failure - low
        Count of results would help
      axe found no violations on 9 page states
    How to run
      Prerequisites
        Seeded database
        frontend/.env.local
        npm ci and Chromium
      npm run test:a11y - 26 passed
      Filter with -g
        automated WCAG - 10
        keyboard - 4
        semantics - 8
        reflow - 4
      show-report examples/accessibility/playwright-report
      Not run by npm test or CI
    Verification
      npm run typecheck passes
      repeat-each 2 - 52 of 52 passed
      Self-check proves axe reports real defects
      3 first-run failures investigated
        Route announcer alert - scoped to main
        Suggestion description - real behaviour pinned
        Reflow - real defect, header overflow
      Main suite still 122 tests
```
