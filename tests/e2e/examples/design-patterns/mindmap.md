# Builder and factory patterns mindmap

Overview of the builder and factory examples in this folder: what each pattern is, where the suite already uses factories, the example code, the 15 example tests and how to run them. Details are in the [README](README.md).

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
  root((Builder and factory patterns))
    Factory
      What it is
        Creates ready-to-use objects
        Caller says what it needs
        Factory decides how to build it
      Forms
        Simple factory - newCustomer
        Factory object - PaymentFactory
        Factory method - paymentFor scenario
        Static factory methods - ProductsApiMock
      Already in the suite
        newCustomer - unique credentials
        payment and checkoutBody
        fakeProduct and productPage
        ProductsApiMock - respondWith, failWith, abort, held, patchRealResponse
        newCustomerApi fixture
      Examples in factories.ts
        CustomerFactory - create, many, withUpperCaseEmail
        PaymentFactory - success, declined, unsupported, luhnFailure, expired, invalidMonth
        paymentFor - picks the payment by scenario name
        MockProductFactory - phone, accessory, outOfStock, page
    Builder
      What it is
        Builds an object step by step
        Starts from valid defaults
        Fluent methods return the builder
        build returns the finished copy
      CheckoutBodyBuilder
        aCheckout - starts from checkoutBody
        express, standard
        withCard, withDeclinedCard, withExpiry
        withAddress
        with field and value - type-checked
        buildWithout - missing fields for negative tests
      ApiProductBuilder
        aProduct - starts from fakeProduct
        named, ofBrand, inCategory, pricedAt
        outOfStock, lowStock, withImage
        withId - fixed id when needed
        build - new id and SKU each time, copies price and images
    Which one to use
      Factory - a few named variants
      Builder - many combinations of fields
      Factory may use a builder
        MockProductFactory uses ApiProductBuilder
      Plain constant when data never changes
        ADDRESS and CARDS
    Best practices
      Valid defaults
      Method names from the domain
      New object on every build and every call
      Unique values per object, not per builder
      Named methods instead of flags
      One source of truth - reuses src data
      No hidden API or database calls
    Example tests 15
      Builder pattern 5
        Default equals checkoutBody
        Chained calls change only what matters
        buildWithout leaves out fields
        One builder gives independent variants
        Mocked product - new id per build, nested copies
      Factory pattern 10
        Unique customer credentials
        Upper-case email keeps the password
        New object on every call
        paymentFor - 6 card scenarios
        Mock product factory data
    How to run
      Needs only npm ci in tests/e2e
        No browser, app or database
      All 15 - playwright test with the design-patterns config
      Filter by group
        Builder pattern - 5 tests
        Factory pattern - 10 tests
      UI mode with --ui
      npm run typecheck
      Not run by npm test or CI
        CI still type-checks them
```
