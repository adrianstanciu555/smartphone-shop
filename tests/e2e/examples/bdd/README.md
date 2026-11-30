# BDD support

Runnable Behaviour-Driven Development (BDD) examples for the Smartphone Shop. Scenarios are written in Gherkin (`.feature` files), and the Playwright runner runs them against the real app through [playwright-bdd](https://vitalets.github.io/playwright-bdd/). They are kept separate from the 122-test main suite.

Visual overview: [BDD support mindmap](mindmap.md).

## What is BDD?

**Behaviour-Driven Development** describes how the system should behave as concrete examples in plain language, written together by the product owner, developers and testers. The same text is the requirement, the documentation and the automated test.

The examples use **Gherkin**, a structured language with a few keywords:

| Keyword | Meaning | Example from this folder |
| --- | --- | --- |
| `Feature` | The capability under test, usually a user story ("As a … I want … so that …") | `Feature: Shopping cart` |
| `Background` | Steps that run before every scenario of the feature | `Given I am logged in as a new customer` |
| `Scenario` | One concrete example of the behaviour | `Scenario: A product cannot exceed 10 units in the cart` |
| `Given` | The starting state (preconditions) | `Given I have 8 of "McDodo Braided USB-C Cable 1.5m Black" in my cart` |
| `When` | The action the user takes | `When I add 3 of "…" to the cart` |
| `Then` | The expected, observable outcome | `Then the cart badge shows 8` |
| `And` / `But` | Continue the previous step type | `And my cart contains:` |
| `Scenario Outline` + `Examples` | One scenario run once per table row | Category filter for 3 categories |
| Data table | Structured input or expectations under a step | Expected cart lines and order summary |
| `@tag` | Labels for filtering and reporting | `@smoke`, `@High`, `@Medium`, `@Low` |

### What "BDD support" means in this project

"BDD support" means the test framework can run Gherkin scenarios directly:

1. `.feature` files hold the scenarios in plain language.
2. **Step definitions** (TypeScript) connect each Gherkin step to code. They reuse the suite's page objects, fixtures and DB helper.
3. A tool turns the scenarios into runnable tests. Here, `playwright-bdd` generates Playwright tests, so BDD scenarios get the same runner, parallel workers, fixtures, traces and HTML report as the rest of the suite.

The priority tags follow the style of [docs/BDD test cases.md](../../../../docs/BDD%20test%20cases.md), where test cases are written as Gherkin with `@High` / `@Medium` / `@Low`.

### How it works

```mermaid
flowchart LR
  F["features/*.feature<br/>Gherkin scenarios"] --> G["npx bddgen"]
  S["steps/*.ts<br/>step definitions"] --> G
  G --> T[".features-gen/<br/>generated Playwright tests"]
  T --> R["npx playwright test"]
  X["src/fixtures, src/pages, src/helpers/db<br/>existing framework"] --> S
  R --> A["App on :3100 + PostgreSQL"]
```

`bddgen` checks that every step has a definition. A step without one stops the generation with an error that suggests the missing code.

## Folder contents

```text
examples/bdd/
├── playwright.config.ts      # defineBddConfig: features + steps; reuses the main webServer and baseURL
├── features/
│   ├── catalog.feature       # search, category filter (Scenario Outline), empty state
│   ├── cart.feature          # add with quantity, merge quantities, 10-unit limit (data tables)
│   └── checkout.feature      # default delivery, delivery fees (Scenario Outline with a data table), declined card
├── steps/
│   ├── fixtures.ts           # merges playwright-bdd's test with the suite's fixtures; exports Given/When/Then
│   ├── parameter-types.ts    # {category}, {deliveryMethod}, {testCard}: domain values allowed in steps
│   ├── common.steps.ts       # login, items already in the cart, cart badge
│   ├── catalog.steps.ts
│   ├── cart.steps.ts
│   └── checkout.steps.ts
└── README.md
```

Generated files go to `examples/bdd/.features-gen/` and the HTML report to `examples/bdd/playwright-report/`. Both are gitignored.

## Scenarios

12 tests from 9 scenarios (the two outlines run once per `Examples` row). 2 are tagged `@smoke`. Each outline row gets a readable title, such as "Cables shows 15 products" or "express delivery costs €9.99", from a `# title-format:` comment above `Examples`.

| Feature | Scenario | Tags | Gherkin features shown | Checks |
| --- | --- | --- | --- | --- |
| Product catalog | Search products by name | `@High @smoke` | `Background` | 11 results, every name contains "iphone" |
| Product catalog | Filter products by category (Smartphones, Cables, Screen protectors) | `@Medium` | `Scenario Outline`, `Examples`, custom `{category}` parameter | 25, 15 and 10 results |
| Product catalog | No product matches the search | `@Low` | — | 0 results and the empty-state message |
| Shopping cart | Add a product with the chosen quantity | `@High @smoke` | Data table | Confirmation, cart badge 3, cart in the database |
| Shopping cart | Adding the same product again merges the quantities | `@Medium` | `Given` with existing state | Badge 5, one cart line with 5 units in the database |
| Shopping cart | A product cannot exceed 10 units in the cart | `@Medium` | — | Limit error, badge stays 8 |
| Checkout | Standard delivery is preselected | `@Medium` | `When` step that opens the page | The standard option is checked |
| Checkout | The delivery cost depends on the method and the subtotal (standard, express) | `@High` | `Scenario Outline` with placeholders inside a key-value data table, `{deliveryMethod}` | €79.99 product: standard €0.00 (total €79.99), express €9.99 (total €89.98) |
| Checkout | A declined card keeps the cart for a retry | `@High` | `{testCard}` parameter | Error message, card details cleared, cart kept, order `payment_failed` in the database |

The scenarios don't change stock (no paid orders), and every scenario gets its own new customer, so they can run in parallel and be repeated without a database reset.

## Prerequisites

The same setup as the main suite ([tests/e2e/README.md](../../README.md#prerequisites)):

1. PostgreSQL running, and the database created and seeded (`cd frontend && npm run db:reset`, or one run of the main `npm test`).
2. `frontend/.env.local` with `DATABASE_URL` and `SESSION_SECRET`, and `npm ci` done in `frontend/`.
3. In `tests/e2e`: `npm ci` (installs `playwright-bdd`) and `npx playwright install chromium`.

## How to run

1. Open a terminal in `tests/e2e`:

   ```powershell
   cd tests/e2e
   ```

2. Generate the tests and run them in one command:

   ```powershell
   npm run test:bdd
   ```

   This runs `bddgen --config examples/bdd/playwright.config.ts`, then `playwright test --config examples/bdd/playwright.config.ts`. If nothing is running on port 3100, Playwright first builds and starts the app, as for the main suite.

3. Check the result: `12 passed`. It takes about a minute when the app has to be built, and well under a minute when it's already running.

4. Open the HTML report, which shows every Gherkin step as a test step:

   ```powershell
   npx playwright show-report examples/bdd/playwright-report
   ```

Other ways to run them (extra arguments after `--` go to Playwright):

| Goal | Command (from `tests/e2e`) |
| --- | --- |
| Only `@smoke` scenarios | `npm run test:bdd -- --grep "@smoke"` |
| Only high-priority scenarios | `npm run test:bdd -- --grep "@High"` |
| One feature | `npm run test:bdd -- --grep "Shopping cart"` |
| With a visible browser | `npm run test:bdd -- --headed` |
| Playwright UI mode | `npm run test:bdd -- --ui` |
| Only regenerate the tests (e.g. to check for missing steps) | `npx bddgen --config examples/bdd/playwright.config.ts` |
| Against an app that's already running elsewhere | `$env:E2E_BASE_URL="http://localhost:3000"; npm run test:bdd` |

Good to know:

- `npm test`, `npm run allure` and CI don't run these scenarios. The main config only looks in `tests/`. `npm run typecheck` does check the step definitions.
- There is no database reset before these scenarios. Run `npm run db:reset` in `frontend/` if the catalog data was changed by hand.
- After editing a `.feature` file, run `npm run test:bdd` (not `npx playwright test`) so the tests are generated again.

## Step by step: how it was set up

1. **Install the library** in `tests/e2e`: `npm install -D playwright-bdd`. It adds the `bddgen` command and the `defineBddConfig` and `createBdd` functions.
2. **Configure it** in [playwright.config.ts](playwright.config.ts): `defineBddConfig({ features, steps })` returns the folder of generated tests, which becomes `testDir`. The config reuses `webServer` and `use.baseURL` from the main config, so it tests the same app on port 3100.
3. **Connect the existing fixtures** in [steps/fixtures.ts](steps/fixtures.ts): `mergeTests(bddTest, shopTest)` combines playwright-bdd's `test` with the suite's `test` from `src/fixtures`. `createBdd(test)` then returns `Given`, `When` and `Then` functions whose steps receive the suite fixtures: `catalogPage`, `productPage`, `checkoutPage`, `header`, `signedInCustomer`, `addToCart` and `db`.
4. **Write the features** in [features/](features): one file per user story, with a `Feature` description, a `Background`, scenarios with priority tags, a `Scenario Outline` and data tables.
5. **Write the step definitions** in [steps/](steps). Each step is a short function that calls a page object or the DB helper:

   ```ts
   When("I add {int} of {string} to the cart", async ({ db, productPage }, quantity: number, productName: string) => {
     const product = await db.getProductByName(productName);
     await productPage.goto(product.id);
     await productPage.addToCart(quantity);
   });
   ```

   `{int}` and `{string}` are built-in Cucumber expressions: they match a number and a quoted text and pass them to the function as arguments.
6. **Define domain parameter types** in [steps/parameter-types.ts](steps/parameter-types.ts) with `defineParameterType`. `{category}`, `{deliveryMethod}` and `{testCard}` accept only the values the shop knows (for example `standard|express`) and convert them, so `{testCard}` turns `declined` into the card number. A step with an unknown value, such as "I choose overnight delivery", then matches no step definition and `bddgen` reports it before any test runs.
7. **Ignore the generated files:** `.features-gen/` was added to `tests/e2e/.gitignore`.
8. **Add an npm script:** `test:bdd` in `tests/e2e/package.json` runs `bddgen`, then Playwright.

## Adding a new scenario

1. Write the scenario in a `.feature` file. Use the business language, not UI details: "When I add 2 of … to the cart", not "When I click the button with test id add-to-cart-button".
2. Run `npx bddgen --config examples/bdd/playwright.config.ts`. Steps that already exist are reused. For each new step, `bddgen` fails and prints a code snippet for it.
3. Paste the snippet into the matching `steps/*.steps.ts` file and implement it with page objects, fixtures and the DB helper. Selectors stay inside the page objects.
4. Run `npm run test:bdd` and check the report.

Example: the scenario below reuses `Given I am on the catalog page` and needs three new steps. `bddgen` prints a snippet for each of them.

```gherkin
@Medium
Scenario: An out-of-stock product cannot be added
  Given I am on the catalog page
  When I open the product "Baseus 20W USB-C Charger Black"
  Then the product availability is "Out of stock"
  And the add to cart button is disabled
```

Possible step definitions, using the existing `catalogPage.openProduct()` and `ProductPage` locators:

```ts
When("I open the product {string}", async ({ catalogPage }, name: string) => {
  await catalogPage.openProduct(name);
});

Then("the product availability is {string}", async ({ productPage }, text: string) => {
  await expect(productPage.availability).toHaveText(text);
});

Then("the add to cart button is disabled", async ({ productPage }) => {
  await expect(productPage.addToCartButton).toBeDisabled();
});
```

## Good practices used here

| Practice | Where |
| --- | --- |
| Declarative steps: describe behaviour, not clicks | All features; UI details live in page objects |
| Given / When / Then in that order, with exactly one `When` per scenario | Every scenario. A scenario never starts with `Then`; the delivery check is an outline instead of a before/after pair |
| Concrete example values that a product owner can read | `€79.99`, `11 products`, `"Payment declined. Your card was not charged."` |
| Shared setup in `Background`, only for steps every scenario needs | All three features (checkout keeps "I am on the checkout page" out of it, because one scenario opens the page as its action) |
| `Scenario Outline` for the same rule with different data, with readable example titles | Category filter and delivery cost, with `# title-format:` |
| Domain parameter types instead of free text | `{category}`, `{deliveryMethod}`, `{testCard}` |
| Reusable step definitions | `the cart badge shows {int}` and `I have {int} of {string} in my cart` are used in two features |
| Steps reuse the existing framework | Page objects, `signedInCustomer`, `addToCart`, `db` and `expect` come from `src/fixtures` |
| Results are checked in the UI and in the database | Cart contents and order status come from `db` |
| Independent scenarios | A new customer per scenario, no stock changes |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `bddgen` reports missing step definitions | Add the printed snippet to a file in `steps/`, or fix the wording (or the parameter value) so it matches an existing step |
| Changes in a `.feature` file are ignored | Run `npm run test:bdd`, which regenerates the tests; plain `npx playwright test --config …` uses the last generated files |
| `No tests found` | Run `bddgen` first; `.features-gen/` is created by it |
| Wrong product counts | Reset and reseed the database: `cd frontend && npm run db:reset` |
| Web server timeout | Build errors in `frontend/`, or port 3100 used by another app; see [tests/e2e/README.md](../../README.md#running) |
