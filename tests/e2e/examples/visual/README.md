# Visual tests

Runnable visual regression examples for the Smartphone Shop. They compare how pages look (screenshots) and how they are structured (ARIA snapshots) with approved baselines, using Playwright's built-in `toHaveScreenshot()` and `toMatchAriaSnapshot()`. They run against the real app and are kept separate from the 122-test main suite.

Visual overview: [visual tests mindmap](mindmap.md).

## What visual tests are

Functional tests check behaviour: "the cart badge shows 3". They don't notice when a button loses its colour, a price wraps onto two lines or the layout breaks. Visual tests close that gap:

1. The first run saves a **baseline**: a screenshot (or an ARIA snapshot) of a page or element, reviewed by a person and committed.
2. Every later run takes a new screenshot and compares it with the baseline pixel by pixel.
3. If too many pixels differ, the test fails and the report shows the **expected**, **actual** and **diff** images.
4. If the change was intended, you update the baseline and commit it.

Two kinds of snapshot are used here:

| Kind | Assertion | Compares | Strength | Weakness |
| --- | --- | --- | --- | --- |
| Screenshot | `expect(page or locator).toHaveScreenshot()` | Pixels (PNG) | Catches any visual change: colours, spacing, fonts, images | Depends on OS, fonts and browser version; needs stable data |
| ARIA snapshot | `expect(locator).toMatchAriaSnapshot()` | The accessibility tree (roles, names, states) as YAML | Same on every OS, readable in code review, also checks accessibility | Doesn't see colours or layout |

## Folder contents

```text
examples/visual/
├── playwright.config.ts      # viewport 1280x720, light theme, snapshot paths and tolerance; reuses the main webServer and baseURL
├── visual.spec.ts            # 7 screenshot tests and 2 ARIA snapshot tests
├── __screenshots__/
│   └── win32/                # screenshot baselines for Windows (one folder per OS)
├── __aria__/                 # ARIA snapshot baselines (YAML, the same on every OS)
└── README.md
```

The HTML report goes to `examples/visual/playwright-report/` and failure output (actual and diff images) to `examples/visual/test-results/`. Both are gitignored. The baselines in `__screenshots__/` and `__aria__/` are meant to be committed.

## Tests

9 tests: 7 screenshots and 2 ARIA snapshots.

| Test | Snapshot | What it covers | How it stays stable |
| --- | --- | --- | --- |
| login page | `login-page.png`, full page | Header for visitors, login form, footer | Static page |
| catalog filtered to screen protectors | `catalog-screen-protectors.png`, full page | Filter form, 10 product cards with images, prices and availability badges | Fixed category; every lazy-loaded image is loaded first |
| product details with a phone photo | `product-details-photo.png`, element `productPage.details` | WebP photo, title, SKU, price, badge, quantity and button (Google Pixel 8 256GB) | Seeded product; image loaded first |
| out-of-stock product details | `product-details-out-of-stock.png`, element | Disabled quantity and "Out of stock" button (Baseus 20W USB-C Charger Black) | Seeded product with stock 0 |
| cart with two products, header masked | `cart-two-products.png`, full page with `mask` | Cart lines, quantities, line totals, subtotal €49.97 | The header shows the random customer name, so it is covered by a mask (the pink box in the baseline) |
| checkout with validation errors | `checkout-validation-errors.png`, element `<main>` | Error message under every required field, order summary €19.99 + €4.99 = €24.98 | Empty form submitted; mouse moved away so no hover state |
| search suggestions from a mocked API | `search-suggestions.png`, element `catalogPage.suggestionsPanel` | Suggestion panel layout and price formatting | Data comes from `ProductsApiMock`, not the database |
| login form structure | `login-page.aria.yml` | Heading, help text, labelled email and password fields, button | Accessibility tree, no pixels |
| out-of-stock product cannot be added | `product-out-of-stock.aria.yml` | Product heading, SKU, price text, `combobox "Quantity" [disabled]`, `button "Out of stock" [disabled]` | Accessibility tree; the price is matched by a regular expression |

Every test gets its own new customer (the suite's fixtures), and none of them pays for an order, so stock doesn't change.

## Prerequisites

The same setup as the main suite ([tests/e2e/README.md](../../README.md#prerequisites)):

1. PostgreSQL running, and the database created and seeded. For screenshots, start from fresh seed data: `cd frontend && npm run db:reset`, or one run of the main `npm test` (it resets the database first).
2. `frontend/.env.local` with `DATABASE_URL` and `SESSION_SECRET`, and `npm ci` done in `frontend/`.
3. In `tests/e2e`: `npm ci` and `npx playwright install chromium`.

## How to run

All commands run in `tests/e2e`. If nothing is running on port 3100, Playwright first builds and starts the app, as for the main suite.

1. Open a terminal in `tests/e2e`:

   ```powershell
   cd tests/e2e
   ```

2. Compare the app with the baselines:

   ```powershell
   npm run test:visual
   ```

   Expected result: `9 passed`.

3. If a test fails, open the report. For every failed screenshot it shows the expected, actual and diff images, and a slider to compare them:

   ```powershell
   npx playwright show-report examples/visual/playwright-report
   ```

4. If the change is intended (for example a new button colour), update the baselines, review the new images and commit them:

   ```powershell
   npm run test:visual:update
   ```

Other commands:

| Goal | Command (from `tests/e2e`) |
| --- | --- |
| Only the screenshot tests | `npm run test:visual -- -g "screenshots"` |
| Only the ARIA snapshot tests | `npm run test:visual -- -g "ARIA snapshots"` |
| One test | `npm run test:visual -- -g "cart with two products"` |
| Update one baseline | `npm run test:visual:update -- -g "login page"` |
| Check that the tests are stable | `npm run test:visual -- --repeat-each=3` |
| Against an app that's already running | `$env:E2E_BASE_URL="http://localhost:3000"; npm run test:visual` |
| Playwright UI mode, with a visual diff view | `npm run test:visual -- --ui` |

Good to know:

- `npm test`, `npm run allure` and CI don't run these tests. The main config only looks in `tests/`. `npm run typecheck` does check `visual.spec.ts`.
- **Baselines are per operating system.** The committed baselines are in `__screenshots__/win32/` and were created on Windows. On Linux or macOS the first run reports missing baselines; create them with `npm run test:visual:update` on that OS. For CI, generate the Linux baselines on Linux, ideally in the official Playwright Docker image, so fonts and rendering match. ARIA snapshots are shared by all systems.
- Run against a freshly seeded database. If the data changes, for example a product drops to 10 units or fewer, its badge changes to "Low stock" and the screenshot fails, correctly.

## Step by step: how it was set up

1. **A separate config**, [playwright.config.ts](playwright.config.ts):
   - Reuses the main config's `webServer` and `use.baseURL`, so it tests the same app on port 3100.
   - Fixes the conditions that change pixels: Desktop Chrome, viewport `1280x720`, `colorScheme: "light"`.
   - `toHaveScreenshot.pathTemplate` stores baselines in `__screenshots__/{platform}/`, one folder per OS.
   - `maxDiffPixelRatio: 0.01` allows up to 1% of the pixels to differ, to absorb anti-aliasing noise. Real layout changes are much larger.
   - `animations: "disabled"` stops CSS animations and transitions; the caret is hidden by default.
   - `toMatchAriaSnapshot.pathTemplate` stores ARIA snapshots in `__aria__/`.
2. **The tests**, [visual.spec.ts](visual.spec.ts), use the suite's fixtures and page objects (`loginPage`, `catalogPage`, `productPage`, `cartPage`, `checkoutPage`, `addToCart`, `db`). Each test first brings the page to a known state with a web-first assertion, then takes the snapshot:
   - **Full page:** `expect(page).toHaveScreenshot("name.png", { fullPage: true })`.
   - **One element:** `expect(productPage.details).toHaveScreenshot("name.png")`. A smaller area means fewer unrelated failures.
   - **Masking:** `mask: [page.getByRole("banner")]` covers the header, which shows each test's random customer name.
   - **Waiting for images:** the `loadImages()` helper scrolls to every image in the area and waits until it has loaded, because Next.js lazy-loads images below the fold.
   - **Mocked data:** the suggestion panel uses `ProductsApiMock`, so its content never depends on the database.
   - **ARIA:** `expect(locator).toMatchAriaSnapshot({ name: "file.aria.yml" })`.
3. **A page object addition:** `CatalogPage.suggestionsPanel` exposes the suggestion panel, so the spec has no raw selector.
4. **npm scripts** in `tests/e2e/package.json`: `test:visual` and `test:visual:update`.
5. **The baselines** were created with `npm run test:visual:update` and checked by eye: images loaded, mask in place, error messages visible.

## How the tests were verified

- `npm run typecheck` passes.
- `npm run test:visual -- --repeat-each=3`: 27 of 27 passed, so every screenshot is stable across runs and parallel workers.
- Negative check: replacing `login-page.png` with a different image made the test fail with a size and pixel difference. Restoring it made it pass again.
- Each baseline PNG was opened and checked for loaded images, the masked header, the expected prices (€49.97 cart subtotal, €24.98 checkout total) and all checkout error messages.
- The main suite still has 122 tests (`npx playwright test --list`).

## Adding a visual test

1. Bring the page into a known state with fixed data: seeded products, a mocked API or a new customer.
2. Wait for something visible with a web-first assertion (`toHaveText`, `toHaveCount`), and load images with `loadImages()` when the area has any.
3. Prefer an element screenshot over a full page, and mask anything that changes on every run (names, dates, order numbers).
4. Give the snapshot a clear name: `await expect(locator).toHaveScreenshot("my-area.png")`.
5. Run `npm run test:visual:update -- -g "<test title>"` once, check the new PNG by eye, then run `npm run test:visual -- -g "<test title>" --repeat-each=3` to confirm it is stable.

## Good practices used here

| Practice | Where |
| --- | --- |
| Fixed viewport, browser, colour scheme | `playwright.config.ts` |
| Baselines per OS, never mixed | `__screenshots__/{platform}/` |
| Small tolerance for anti-aliasing, not for real changes | `maxDiffPixelRatio: 0.01` |
| No animations, no caret, no hover state | `animations: "disabled"`, default caret hiding, `page.mouse.move(0, 0)` |
| Stable data | Seeded products, `ProductsApiMock`, a new customer per test, no paid orders |
| Mask what can't be stable | Header with the customer name |
| Element screenshots where possible | Product details, checkout `<main>`, suggestion panel |
| Wait for content before the snapshot | Web-first assertions and `loadImages()` |
| ARIA snapshots for structure, screenshots for looks | 2 ARIA tests next to 7 screenshot tests |
| Review baselines like code | Baselines are committed, and updates are checked by eye |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `A snapshot doesn't exist at …__screenshots__/linux/…` | No baselines for this OS yet. Run `npm run test:visual:update` on that OS and review the images |
| A few hundred pixels differ around text | Different fonts or browser version. Update Playwright browsers (`npx playwright install chromium`) or regenerate the baselines on that machine |
| A product badge says "Low stock" or "Out of stock" | The data changed. Reset it with `cd frontend && npm run db:reset` |
| An image is blank in the actual screenshot | Call `loadImages()` for that area before the snapshot |
| Every test fails with a server error | Port 3100 is used by another app, or the frontend doesn't build. See [tests/e2e/README.md](../../README.md#running) |
