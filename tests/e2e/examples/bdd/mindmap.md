# BDD support mindmap

Overview of the BDD examples in this folder: what BDD and Gherkin are, how `playwright-bdd` runs the `.feature` files, the setup, the 9 scenarios (12 tests), the step definitions and how to run them. Details are in the [README](README.md).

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
  root((BDD support))
    What is BDD
      Behaviour described as concrete examples
      Shared language for product owner, developers, testers
      One text is requirement, documentation and test
    Gherkin
      Feature - the user story
      Background - steps before every scenario
      Scenario - one example
      Given - start state
      When - the user action
      Then - the expected result
      And, But - continue the previous step type
      Scenario Outline and Examples - one run per row
      Data tables - structured input or expectations
      Tags - smoke, High, Medium, Low
    How it works
      features - Gherkin scenarios
      steps - TypeScript step definitions
      bddgen generates Playwright tests
        Output in .features-gen, gitignored
        Missing steps stop the generation
      playwright test runs them
      App on port 3100 and PostgreSQL
    Setup
      playwright-bdd 9.2.1 dev dependency
      playwright.config.ts
        defineBddConfig - features and steps
        Reuses webServer and baseURL of the main config
        No database reset
      fixtures.ts
        mergeTests - playwright-bdd test and suite test
        createBdd - Given, When, Then
      parameter-types.ts
        category - the 6 category labels
        deliveryMethod - standard or express
        testCard - successful, declined, unsupported
      npm script test:bdd - bddgen, then playwright test
    Features - 9 scenarios, 12 tests
      Product catalog - 5 tests
        Search iphone - 11 products - High, smoke
        Outline - filter by category - Medium
          Smartphones - 25
          Cables - 15
          Screen protectors - 10
        No match - 0 products and message - Low
      Shopping cart - 3 tests
        Add 3 units - badge 3, cart in DB - High, smoke
        Add 2, then 3 - merged to 5 - Medium
        8 in cart, add 3 - limit error, stays 8 - Medium
      Checkout - 4 tests
        Standard delivery preselected - Medium
        Outline - delivery cost on a 79.99 EUR product - High
          Standard - free, total 79.99 EUR
          Express - 9.99 EUR, total 89.98 EUR
        Declined card - High
          Payment error shown
          Card details cleared
          Cart kept - badge 1
          Order status payment_failed in DB
    Step definitions
      common - logged in, items in cart, cart badge
      catalog - open catalog, search, category filter, results, no-results message
      cart - add to cart, confirmation, limit error, cart contents table
      checkout - open page, delivery, pay, summary table, payment error, order status
      Reuse the framework
        Page objects
        signedInCustomer, addToCart, db
        expect from src/fixtures
    How to run
      Prerequisites
        Database created and seeded
        frontend/.env.local
        npm ci and Chromium installed
      npm run test:bdd - all 12
      Filters after --
        grep smoke - 2 tests
        grep High - 5 tests
        grep a feature name
        headed or ui
      HTML report in examples/bdd/playwright-report
      Not run by npm test or CI
        npm run typecheck checks the steps
    Best practices
      Declarative steps, no UI details
      Given, When, Then in order, one When
      Concrete example values
      Background only for shared setup
      Outlines with readable titles
      Domain parameter types
      Reusable steps across features
      Checks in the UI and the database
      Independent scenarios - new customer, no stock changes
```
