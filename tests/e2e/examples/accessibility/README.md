# Accessibility tests

Runnable accessibility (a11y) examples for the Smartphone Shop. They combine automated WCAG scans with [axe-core](https://github.com/dequelabs/axe-core) (through `@axe-core/playwright`) and targeted Playwright checks for keyboard use, semantics and reflow. They run against the real app and are kept separate from the 122-test main suite.

Visual overview: [accessibility tests mindmap](mindmap.md).

## What accessibility tests are

Accessibility tests check that people who use a keyboard, a screen reader, zoom or a small screen can use the shop. The reference is **WCAG**, level **A and AA**. The European standard EN 301 549, used for the European Accessibility Act, points to WCAG 2.1 AA. The scans here also include the rules added in WCAG 2.2 AA.

No single tool covers everything, so the examples use three layers:

| Layer | Tool | Finds | Example |
| --- | --- | --- | --- |
| Automated scan | axe-core via `AxeBuilder` | Rule violations a machine can detect. This is only part of WCAG; many criteria need a person | Missing alt text, unlabelled fields, low colour contrast, invalid ARIA, duplicate ids |
| Targeted checks | Playwright assertions such as `toHaveAccessibleDescription`, `getByRole`, keyboard presses | Behaviour that needs a scenario | Tab order, logging in with the keyboard only, errors linked to fields, alerts |
| Manual review | People, screen readers | Meaning and experience | Is the alt text useful? Is the error message clear? (not automated here) |

## Folder contents

```text
examples/accessibility/
├── playwright.config.ts      # reuses the main webServer and baseURL; own report and test-results folders
├── axe.ts                    # scanA11y fixture: WCAG 2.2 A/AA tags, readable violation summary, full results attached to the report
├── accessibility.spec.ts     # 26 tests in 4 groups
├── mindmap.md                # visual overview
└── README.md
```

The HTML report goes to `examples/accessibility/playwright-report/` and failure output to `examples/accessibility/test-results/`. Both are gitignored.

## Tests

26 tests in 4 groups. One of them is a known failure (see [Findings](#findings)).

### 1. Automated WCAG 2.2 AA scan (10 tests)

Each test brings a page into a known state, then runs axe with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa`, and expects no violations.

| Test | State scanned |
| --- | --- |
| login page | Anonymous login form |
| catalog with all products | 100 product cards |
| catalog empty state | Search with no results |
| catalog with search suggestions open | Suggestion panel with 2 products from `ProductsApiMock` |
| product details | Google Pixel 8 256GB |
| out-of-stock product details | Disabled quantity and button |
| cart with a product | Signed-in customer, 2 units in the cart |
| checkout form | Empty checkout form with the order summary |
| checkout with validation errors | Error under every required field |
| the scan reports injected violations | Self-check: an image without alt text and a button without a name are added to the page, and the scan must report `image-alt` and `button-name` |

The last test protects the others: if the tags or the setup were wrong and axe checked nothing, the "no violations" tests would still pass, but this one would fail.

### 2. Keyboard (4 tests)

| Test | Checks | WCAG |
| --- | --- | --- |
| Tab order on the login page follows the visual order | Tab moves through: logo, Catalog, Cart, Log in, Email, Password, Log in button | 2.4.3 Focus Order |
| a customer can log in with the keyboard only | Typing, Tab and Enter log a new customer in | 2.1.1 Keyboard |
| the catalog search runs with the Enter key | Enter in the search box returns the 11 iPhone results | 2.1.1 Keyboard |
| a focused field shows a visible focus indicator | The email field's border colour changes on focus | 2.4.7 Focus Visible |

### 3. Semantics (8 tests)

| Test | Checks | WCAG |
| --- | --- | --- |
| login, catalog and product page each have a language, a title, one h1 and the main landmarks (3 tests) | `lang="en"`, a title, exactly one `h1`, one banner, one "Main" navigation, one main and one contentinfo region | 3.1.1, 2.4.2, 1.3.1 |
| checkout errors are linked to their fields | Invalid fields have `aria-invalid="true"`, and their accessible description is the error text | 3.3.1 Error Identification, 1.3.1 |
| delivery options are a labelled group of radio buttons | A group named "Delivery method" with 2 radio buttons, standard checked | 1.3.1 Info and Relationships |
| a declined payment is announced as an alert | The payment error inside `<main>` has `role="alert"` | 4.1.3 Status Messages |
| the search suggestion status is described to screen readers | The panel is a `role="status"` live region, and the search box is described by it | 4.1.3 Status Messages |
| every catalog image has alternative text | All 100 product images have non-empty `alt` | 1.1.1 Non-text Content |

### 4. Reflow at 320 px (4 tests)

WCAG 1.4.10 asks that content works at 320 CSS pixels wide (the same as 400% zoom on a 1280 px screen) without horizontal scrolling.

| Test | Result |
| --- | --- |
| catalog needs no horizontal scrolling | Passes (anonymous visitor) |
| product page needs no horizontal scrolling | Passes (anonymous visitor) |
| checkout needs no horizontal scrolling | **Known failure**, marked with `test.fail()` |
| checkout form content fits in 320 px | Passes: the `<main>` content fits, so only the header overflows |

## Findings

Running the tests against the app found these:

| # | Finding | WCAG | Severity | How it is handled |
| --- | --- | --- | --- | --- |
| 1 | For signed-in customers the header (Cart link, "Hello, name" greeting and Log out button) does not wrap. At 320 px the page scrolls sideways and the Log out button is off screen. Visitors who aren't logged in are not affected. | 1.4.10 Reflow (AA) | Medium | `test.fail()` with the reason, so the run stays green. When the header is fixed (for example `flex-wrap` on the nav), the test passes unexpectedly and Playwright reports it, as a reminder to remove `test.fail()`. |
| 2 | With results, the suggestion live region is announced as "Suggestions" (the list label), without the number of results or the product names. | Not a WCAG failure | Low | Documented. Saying "2 suggestions" would help screen reader users. The test pins the current text, so a change is noticed. |

The axe scans found **no violations** on any of the 9 page states.

## Prerequisites

The same setup as the main suite ([tests/e2e/README.md](../../README.md#prerequisites)):

1. PostgreSQL running and the database seeded (`cd frontend && npm run db:reset`, or one run of the main `npm test`).
2. `frontend/.env.local` with `DATABASE_URL` and `SESSION_SECRET`, and `npm ci` done in `frontend/`.
3. In `tests/e2e`: `npm ci` (installs `@axe-core/playwright`) and `npx playwright install chromium`.

## How to run

All commands run in `tests/e2e`. If nothing is running on port 3100, Playwright first builds and starts the app, as for the main suite.

1. Open a terminal in `tests/e2e`:

   ```powershell
   cd tests/e2e
   ```

2. Run all accessibility tests:

   ```powershell
   npm run test:a11y
   ```

   Expected result: `26 passed`. The known reflow failure counts as passed, because it is expected to fail.

3. Open the report. Every scan has an `axe-results` attachment with the full axe output: passes, violations, and checks that need a person ("incomplete"):

   ```powershell
   npx playwright show-report examples/accessibility/playwright-report
   ```

Other commands:

| Goal | Command (from `tests/e2e`) |
| --- | --- |
| Only the axe scans | `npm run test:a11y -- -g "automated WCAG"` |
| Only the keyboard tests | `npm run test:a11y -- -g "keyboard"` |
| Only the semantics tests | `npm run test:a11y -- -g "semantics"` |
| Only the reflow tests | `npm run test:a11y -- -g "reflow"` |
| Check that the tests are stable | `npm run test:a11y -- --repeat-each=2` |
| With a visible browser | `npm run test:a11y -- --headed` |
| Against an app that's already running | `$env:E2E_BASE_URL="http://localhost:3000"; npm run test:a11y` |

Good to know:

- `npm test`, `npm run allure` and CI don't run these tests. The main config only looks in `tests/`. `npm run typecheck` does check them.
- There is no database reset before these tests. They don't pay for orders, so stock doesn't change. Each signed-in test uses a new customer.

## Reading a failure

When a scan finds a violation, the test fails with a diff against the expected empty list. Each violation appears as a short summary instead of the full axe output:

```json
{
  "rule": "image-alt",
  "impact": "critical",
  "help": "Images must have alternative text",
  "targets": ["img"]
}
```

- `rule` is the axe rule id. Search for it on [Deque University](https://dequeuniversity.com/rules/axe/) for the explanation and fix.
- `impact` is axe's severity: minor, moderate, serious or critical.
- `targets` are CSS selectors of the failing elements.
- The `axe-results` attachment has the full details, including the HTML of each element.

## Step by step: how it was set up

1. **Install axe:** `npm install -D @axe-core/playwright` in `tests/e2e`.
2. **A separate config**, [playwright.config.ts](playwright.config.ts). It reuses the main config's `webServer` and `use.baseURL`, so it tests the same app on port 3100, and writes its report and results to its own folders.
3. **A shared scan fixture**, [axe.ts](axe.ts), as recommended by Playwright:
   - `scanA11y()` creates an `AxeBuilder` with the same WCAG tags for every test, so all pages are measured against the same standard.
   - It attaches the full axe results to the report.
   - It returns a short summary (rule, impact, help, targets), so `expect(violations).toEqual([])` gives a readable diff.
   - `test` and `expect` extend the suite's fixtures, so page objects, `addToCart`, `customer` and `db` work as in the main suite.
4. **The tests**, [accessibility.spec.ts](accessibility.spec.ts):
   - Every test first brings the page into a known state and waits for it with a web-first assertion. Scanning a half-loaded page gives random results.
   - Mocked data (`ProductsApiMock`) opens the suggestion panel without depending on the database.
   - A self-check test proves that the scan finds real violations.
   - Accessibility attributes are checked through the accessibility tree (`getByRole`, `toHaveAccessibleDescription`), the way assistive technology sees the page.
   - The real defect found is kept visible with `test.fail()` and a reason, not hidden with `disableRules` or a skip.
5. **An npm script** in `tests/e2e/package.json`: `test:a11y`.

## How the tests were verified

- `npm run typecheck` passes.
- `npm run test:a11y -- --repeat-each=2`: 52 of 52 passed, so the tests are stable across runs and parallel workers.
- The self-check test shows that axe reports `image-alt` and `button-name` when those defects are injected.
- The first run failed 3 tests. Each was investigated:
  - The alert check matched 2 elements, because Next.js adds a `role="alert"` route announcer. The check is now scoped to `<main>`.
  - The suggestion description is the list label "Suggestions", not the product names. The test now asserts the real behaviour, which is recorded as finding 2.
  - Checkout scrolled sideways at 320 px. The failure screenshot showed the signed-in header overflowing, and a separate test confirms that the `<main>` content fits. This is finding 1, kept as a known failure.
- The main suite still has 122 tests (`npx playwright test --list`).

## Adding an accessibility test

1. Bring the page to the state you want to check, and wait for it with a web-first assertion.
2. Scan it: `expect(await scanA11y()).toEqual([])`.
3. For behaviour that axe can't see, add a targeted check: keyboard (`page.keyboard.press("Tab")`), names and descriptions (`toHaveAccessibleName`, `toHaveAccessibleDescription`), roles (`getByRole`).
4. If you find a real defect that can't be fixed now, keep the test, add `test.fail(true, "Known issue: …")` and record it under [Findings](#findings). Don't disable the rule.

## Good practices used here

| Practice | Where |
| --- | --- |
| One shared WCAG configuration for every scan | `scanA11y` fixture in `axe.ts` |
| Scan meaningful states, not only page loads | Empty state, open suggestion panel, validation errors, disabled controls |
| Prove that the scanner works | "the scan reports injected violations" |
| Readable failures, full evidence attached | Violation summary in the assertion, `axe-results` attachment |
| Automated scans plus targeted checks | 10 scans, 16 keyboard, semantics and reflow tests |
| Check through the accessibility tree | `getByRole`, `toHaveAccessibleDescription` |
| Map each check to a WCAG criterion | Tables above |
| Keep known defects visible | `test.fail()` with a reason, plus a Findings table |
| Stable data and isolation | Seeded data, mocked API, a new customer per test, no paid orders |
| Know the limits | Manual review is still needed for meaning and screen reader experience |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| A scan fails after a UI change | Read `rule` and `targets` in the failure, then open the `axe-results` attachment for the HTML. Fix the markup, or record the finding if it can't be fixed now |
| "Expected to fail, but passed" on the reflow test | The header was fixed. Remove `test.fail()` from "checkout needs no horizontal scrolling" and update [Findings](#findings) |
| `strict mode violation` on `getByRole("alert")` | Next.js adds a route announcer with `role="alert"`. Scope the locator, for example `page.getByRole("main").getByRole("alert")` |
| Wrong product counts | Reset the database: `cd frontend && npm run db:reset` |
| Every test fails with a server error | Port 3100 is used by another app, or the frontend doesn't build. See [tests/e2e/README.md](../../README.md#running) |
