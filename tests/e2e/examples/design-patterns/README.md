# Builder and factory patterns

Two creational design patterns for test data, with runnable examples based on this project. The examples live in `tests/e2e/examples/design-patterns/` and run on their own: they need no browser, app or database, and are not part of the 122-test suite.

Visual overview: [builder and factory patterns mindmap](mindmap.md).

## How to run

Prerequisite: `npm ci` in `tests/e2e` (the same install as for the main suite). No `npx playwright install`, `.env.local`, PostgreSQL or running app is needed.

1. Open a terminal in `tests/e2e`:

   ```powershell
   cd tests/e2e
   ```

2. Run all examples:

   ```powershell
   npx playwright test --config examples/design-patterns/playwright.config.ts
   ```

3. Check the result. Every example shows a check mark and the run ends with `15 passed` in about a second.

Other ways to run them:

| Goal | Command (from `tests/e2e`) |
| --- | --- |
| Only the builder examples | `npx playwright test --config examples/design-patterns/playwright.config.ts -g "Builder pattern"` |
| Only the factory examples | `npx playwright test --config examples/design-patterns/playwright.config.ts -g "Factory pattern"` |
| Watch and step through them in Playwright UI mode | `npx playwright test --config examples/design-patterns/playwright.config.ts --ui` |
| Type-check the examples with the rest of the framework | `npm run typecheck` |

To see what a failure looks like, change an expected value in [design-patterns.spec.ts](design-patterns.spec.ts) (for example `"01/20"` to `"02/20"`) and run again. The output shows the expected and received values. Undo the change afterwards.

Good to know:

- `npm test`, `npm run allure` and CI don't run these examples, because the main config only looks in `tests/`. CI still type-checks them through `npm run typecheck`.
- The VS Code Testing panel uses the main config, so the examples don't appear there unless you also enable `examples/design-patterns/playwright.config.ts` in the Playwright extension. Otherwise run them from the terminal.

## What they are

Both patterns move "how to create a valid object" out of the tests, so a test only states what is special about its data.

### Factory

A **factory** is a function or object whose job is to create objects. The caller asks for *what* it needs (for example "a declined payment") and the factory decides *how* to build it.

- Good for: objects with a few known variants, unique values (emails, ids), defaults kept in one place.
- Forms used here:
  - **Simple factory:** a function such as `newCustomer()` that returns a ready object.
  - **Factory object:** a group of named creators, such as `PaymentFactory.declined()`.
  - **Factory method:** one entry point that picks the variant from an argument, such as `paymentFor("expired")`.

### Builder

A **builder** creates an object step by step. It starts from a valid default, each method changes one part and returns the builder (a *fluent* interface), and `build()` returns the finished object.

- Good for: objects with many fields and many combinations, where a factory would need too many parameters or variants.
- Reads like a sentence: `aCheckout().express().withDeclinedCard().build()`.

### Which one to use

| Question | Factory | Builder |
| --- | --- | --- |
| How many variants? | A few, each with a name | Many combinations |
| How does the caller ask? | `PaymentFactory.expired()` | `.withExpiry("01/20").express()` |
| Defaults | Inside each factory method | In the builder's starting object |
| Best for in this project | Customers, cards, ready-made mock data | Checkout bodies, mocked products with custom fields |

They work well together: a factory can use a builder internally (see `MockProductFactory` below).

## Already in the project

The suite already uses factories (no builders yet):

| Factory | File | Creates |
| --- | --- | --- |
| `newCustomer(prefix)` | [src/data/test-data.ts](../../src/data/test-data.ts) | Unique customer credentials, so parallel tests never share an account |
| `payment(cardNumber)`, `checkoutBody(card, delivery)` | [src/data/test-data.ts](../../src/data/test-data.ts) | Card data and the `POST /checkout` body with defaults |
| `fakeProduct(overrides)`, `productPage(items)` | [src/mocks/ProductsApiMock.ts](../../src/mocks/ProductsApiMock.ts) | Fake products and paged responses for mocked API tests |
| `ProductsApiMock.respondWith` / `failWith` / `abort` / `held` / `patchRealResponse` | [src/mocks/ProductsApiMock.ts](../../src/mocks/ProductsApiMock.ts) | Static factory methods; each installs one kind of mocked response |
| `newCustomerApi()` fixture | [src/fixtures/index.ts](../../src/fixtures/index.ts) | A new logged-in API client with its own cookie jar |

## Files in this folder

| File | Pattern | What it shows |
| --- | --- | --- |
| [CheckoutBodyBuilder.ts](CheckoutBodyBuilder.ts) | Builder | Builds the `POST /api/v1/checkout` body: delivery method, card, expiry, address fields, and `buildWithout()` for negative tests |
| [ApiProductBuilder.ts](ApiProductBuilder.ts) | Builder | Builds fake products for mocked `GET /api/v1/products` responses: name, brand, category, price, availability, images, and a new id per build unless `withId()` is used |
| [factories.ts](factories.ts) | Factory | `CustomerFactory`, `PaymentFactory`, the `paymentFor()` factory method, and `MockProductFactory` built on top of `ApiProductBuilder` |
| [design-patterns.spec.ts](design-patterns.spec.ts) | Both | 15 examples that show and check how the builders and factories behave |
| [playwright.config.ts](playwright.config.ts) | — | Minimal config: no web server, no database reset, list reporter |

## Step by step

### 1. Write a builder

`CheckoutBodyBuilder` reuses the existing data, so it stays in line with the rest of the suite:

1. **Start from a valid object.** The private `body` field starts as `checkoutBody()`, the existing factory (address, `standard` delivery, success card), so the defaults have one source. The first example checks this.
2. **One method per change.** `express()`, `withDeclinedCard()`, `withExpiry()`, `withAddress()` each change one part and `return this`, so calls chain.
3. **A generic escape hatch.** `with(field, value)` sets any field with type checking, for cases without a named method.
4. **Return a copy from `build()`.** Later calls on the same builder don't change objects you already built (example "one builder gives independent variants").
5. **Support negative tests.** `buildWithout("city", "cvc")` returns a body with required fields missing, typed as `Partial<CheckoutBody>`, which `ApiClient.checkout()` accepts.

`ApiProductBuilder` follows the same steps, starting from `fakeProduct()`. Its `build()` also gives every product a new `id` and SKU, so one builder can produce several distinct products; call `withId()` when a test needs a fixed id.

### 2. Write factories

In `factories.ts`:

1. **`CustomerFactory`** wraps `newCustomer()` and adds `many(count)` and `withUpperCaseEmail(customer)`, which derives a variant from an existing object (for the case-insensitive login rule).
2. **`PaymentFactory`** has one method per card scenario of the simulated provider: `success`, `declined`, `unsupported`, `luhnFailure`, `expired`, `invalidMonth`. The card numbers and expiry dates are the same as in `checkout.spec.ts`. Every call returns a new object, so a test that changes its payment cannot affect another test.
3. **`paymentFor(scenario)`** is a factory method: data-driven tests can loop over scenario names instead of calling each method.
4. **`MockProductFactory`** gives ready-made mock data (`phone()`, `accessory(category)`, `outOfStock()`, `page(count)`) and uses `ApiProductBuilder` for the details. This is the common combination: factories for named presets, a builder underneath. The accessory categories come from `CATALOG.categories`, so they cannot drift from the seeded catalog.

### 3. Run the examples

Run them as described in [How to run](#how-to-run). They import `test` and `expect` from `@playwright/test`, because they don't need the suite's fixtures. Real specs in `tests/` keep importing them from `src/fixtures`.

## Using them in real specs

To use the patterns in the suite, move the files to `src/data/` (builders and factories), change their `../../src/...` imports to paths relative to `src/data/` (for example `../api/ApiClient` and `./test-data`), and import them from specs under `tests/`. Examples:

An API checkout test with an express, declined payment:

```ts
import { randomUUID } from "node:crypto";
import { test } from "../../src/fixtures";
import { expectError, expectStatus } from "../../src/api/ApiClient";
import { API_PRODUCTS } from "../../src/data/test-data";
import { CheckoutBodyBuilder } from "../../src/data/CheckoutBodyBuilder";

test("a declined express payment returns 402", async ({ customerApi, db }) => {
  const product = await db.getProductByName(API_PRODUCTS.gan65Charger);
  await expectStatus(await customerApi.addCartItem(product.id, 1), 200);

  const body = CheckoutBodyBuilder.aCheckout().express().withDeclinedCard().build();
  await expectError(await customerApi.checkout(body, randomUUID()), 402, "payment_declined");
});
```

A validation test with missing fields (inside a test like the one above, with `expect` also imported from `src/fixtures`):

```ts
const body = CheckoutBodyBuilder.aCheckout().buildWithout("city", "postalCode");
const error = await expectError(await customerApi.checkout(body, randomUUID()), 422, "validation_error");
expect(error.details?.map((d) => d.field)).toEqual(expect.arrayContaining(["city", "postalCode"]));
```

A mocked-API UI test with custom products (inside a test with the `page` fixture; imports `ProductsApiMock` from `src/mocks/ProductsApiMock`, and `MockProductFactory` and `ApiProductBuilder` from `src/data/`):

```ts
const mock = await ProductsApiMock.respondWith(page, [
  MockProductFactory.phone("Mockphone Pro"),
  ApiProductBuilder.aProduct().named("Mockphone Lite").outOfStock().build(),
]);
```

Keep the suite rules in mind: stock-changing API tests still need their own product from `API_PRODUCTS`, and each test still needs its own customer.

## Best practices applied

| Practice | Where |
| --- | --- |
| Defaults are valid, so a test changes only what matters to it | Both builders start from `checkoutBody()` / `fakeProduct()` data; the first example checks it |
| Fluent methods named after the domain, not the field | `express()`, `withDeclinedCard()`, `outOfStock()`, `aCheckout()` |
| `build()` returns a new object; built objects never share state | `build()` copies nested `price` and `images`; examples "one builder gives independent variants" and "builds a mocked product step by step…" |
| Unique values are created per object, not per builder | `ApiProductBuilder.build()` makes a new `id` and SKU; `CustomerFactory` a new email |
| Factories return a new object on every call | Example "every call returns a new object" |
| Named factory methods instead of flags | `PaymentFactory.expired()` instead of `payment({ expired: true })` |
| One source of truth for test data | Factories reuse `CARDS`, `ADDRESS`, `payment()`, `CATALOG` and `fakeProduct()` from `src/` |
| Factories may use builders, not the other way round | `MockProductFactory` uses `ApiProductBuilder` |
| No hidden I/O | Builders and factories only create data; tests decide when to call the API or database |

## When not to use them

- A plain constant is enough when the data never changes (for example `ADDRESS` or `CARDS`).
- A builder for an object with two or three fields adds code without making tests clearer; a factory with an `overrides` parameter, like `fakeProduct()`, is enough.
- Keep defaults valid. If a builder's starting object is invalid, every test has to fix it first.
