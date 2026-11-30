import type { Page } from "@playwright/test";
import { CARDS, PRODUCTS, ADDRESS, payment } from "../../src/data/test-data";
import { fakeProduct, ProductsApiMock } from "../../src/mocks/ProductsApiMock";
import { expect, test } from "./axe";

const focusedTestId = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null);

test.describe("Accessibility: automated WCAG 2.2 AA scan", () => {
  test("login page", async ({ loginPage, scanA11y }) => {
    await loginPage.goto();

    expect(await scanA11y()).toEqual([]);
  });

  test("catalog with all products", async ({ catalogPage, scanA11y }) => {
    await catalogPage.goto();
    await catalogPage.expectResultsCount(100);

    expect(await scanA11y()).toEqual([]);
  });

  test("catalog empty state", async ({ catalogPage, scanA11y }) => {
    await catalogPage.goto({ q: "no-such-phone-xyz" });
    await expect(catalogPage.noResults).toBeVisible();

    expect(await scanA11y()).toEqual([]);
  });

  test("catalog with search suggestions open", async ({ catalogPage, page, scanA11y }) => {
    await ProductsApiMock.respondWith(page, [fakeProduct({ name: "Mockphone X 1TB" }), fakeProduct({ name: "Mockphone X Case" })]);
    await catalogPage.goto();
    await catalogPage.typeSearch("mockphone");
    await expect(catalogPage.suggestions).toHaveCount(2);

    expect(await scanA11y()).toEqual([]);
  });

  test("product details", async ({ db, productPage, scanA11y }) => {
    await productPage.goto((await db.getProductByName(PRODUCTS.smartphone)).id);
    await expect(productPage.title).toBeVisible();

    expect(await scanA11y()).toEqual([]);
  });

  test("out-of-stock product details", async ({ db, productPage, scanA11y }) => {
    await productPage.goto((await db.getProductByName(PRODUCTS.outOfStock)).id);
    await expect(productPage.addToCartButton).toBeDisabled();

    expect(await scanA11y()).toEqual([]);
  });

  test("cart with a product", async ({ addToCart, cartPage, scanA11y }) => {
    await addToCart(PRODUCTS.iphoneCase, 2);
    await cartPage.goto();
    await expect(cartPage.items).toHaveCount(1);

    expect(await scanA11y()).toEqual([]);
  });

  test("checkout form", async ({ addToCart, checkoutPage, scanA11y }) => {
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();
    await expect(checkoutPage.heading).toBeVisible();

    expect(await scanA11y()).toEqual([]);
  });

  test("checkout with validation errors", async ({ addToCart, checkoutPage, scanA11y }) => {
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();
    await checkoutPage.pay();
    await expect(checkoutPage.fieldError("cvc")).toBeVisible();

    expect(await scanA11y()).toEqual([]);
  });

  // Guards against a scan that silently checks nothing (wrong tags, wrong page): known defects must be reported.
  test("the scan reports injected violations", async ({ loginPage, page, scanA11y }) => {
    await loginPage.goto();
    await page.evaluate(() => {
      const image = document.createElement("img");
      image.src = "/products/accessories/clear-case.svg";
      const button = document.createElement("button");
      document.querySelector("main")?.append(image, button);
    });

    const violations = await scanA11y();

    expect(violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule: "image-alt", impact: "critical", help: "Images must have alternative text" }),
        expect.objectContaining({ rule: "button-name", impact: "critical" }),
      ]),
    );
  });
});

test.describe("Accessibility: keyboard", () => {
  test("Tab order on the login page follows the visual order", async ({ loginPage, page }) => {
    await loginPage.goto();

    const order: (string | null)[] = [];
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press("Tab");
      order.push(await focusedTestId(page));
    }

    expect(order).toEqual(["nav-home", "nav-catalog", "nav-cart", "nav-login", "login-email", "login-password", "login-submit"]);
  });

  test("a customer can log in with the keyboard only", async ({ loginPage, header, page, customer }) => {
    await loginPage.goto();
    await loginPage.emailInput.focus();

    await page.keyboard.type(customer.email);
    await page.keyboard.press("Tab");
    await page.keyboard.type(customer.password);
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/catalog$/);
    await expect(header.userName).toHaveText(customer.name);
  });

  test("the catalog search runs with the Enter key", async ({ catalogPage, page }) => {
    await catalogPage.goto();
    await catalogPage.searchInput.focus();

    await page.keyboard.type("iphone");
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/q=iphone/);
    await catalogPage.expectResultsCount(11);
  });

  test("a focused field shows a visible focus indicator", async ({ loginPage }) => {
    await loginPage.goto();
    const borderColor = () => loginPage.emailInput.evaluate((el) => getComputedStyle(el).borderColor);
    const before = await borderColor();

    await loginPage.emailInput.focus();

    expect(await borderColor()).not.toBe(before);
  });
});

test.describe("Accessibility: semantics", () => {
  for (const pageName of ["login", "catalog", "product"] as const) {
    test(`${pageName} page has a language, a title, one h1 and the main landmarks`, async ({ page, loginPage, catalogPage, productPage, db }) => {
      if (pageName === "login") await loginPage.goto();
      if (pageName === "catalog") await catalogPage.goto();
      if (pageName === "product") await productPage.goto((await db.getProductByName(PRODUCTS.smartphone)).id);

      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await expect(page).toHaveTitle(/Smartphone Shop/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByRole("banner")).toHaveCount(1);
      await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(1);
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("contentinfo")).toHaveCount(1);
    });
  }

  test("checkout errors are linked to their fields", async ({ addToCart, checkoutPage }) => {
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();

    await checkoutPage.pay();

    await expect(checkoutPage.field("recipient")).toHaveAttribute("aria-invalid", "true");
    await expect(checkoutPage.field("recipient")).toHaveAccessibleDescription("Full name is required.");
    await expect(checkoutPage.field("cvc")).toHaveAccessibleDescription("CVC must be 3 digits.");
    await expect(checkoutPage.field("line2")).toHaveAttribute("aria-invalid", "false");
  });

  test("delivery options are a labelled group of radio buttons", async ({ addToCart, checkoutPage, page }) => {
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();

    const group = page.getByRole("group", { name: "Delivery method" });
    await expect(group.getByRole("radio")).toHaveCount(2);
    await expect(checkoutPage.deliveryOption("standard")).toBeChecked();
  });

  test("a declined payment is announced as an alert", async ({ addToCart, checkoutPage, page }) => {
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();

    await checkoutPage.placeOrder(ADDRESS, payment(CARDS.declined));

    // Scoped to <main>: Next.js adds its own role="alert" route announcer to every page.
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Payment declined. Your card was not charged.");
  });

  test("the search suggestion status is described to screen readers", async ({ catalogPage, page }) => {
    await ProductsApiMock.respondWith(page, [fakeProduct({ name: "Mockphone X 1TB" })]);
    await catalogPage.goto();

    await catalogPage.typeSearch("mockphone");

    await expect(catalogPage.suggestions).toHaveCount(1);
    await expect(catalogPage.suggestionsPanel).toHaveAttribute("role", "status");
    // The input is described by the live region; with results it reads the list label.
    await expect(catalogPage.searchInput).toHaveAccessibleDescription("Suggestions");
  });

  test("every catalog image has alternative text", async ({ catalogPage }) => {
    await catalogPage.goto();

    for (const image of await catalogPage.productImages.all()) {
      await expect(image).toHaveAttribute("alt", /\S/);
    }
  });
});

test.describe("Accessibility: reflow at 320 px (WCAG 1.4.10)", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  const noHorizontalScroll = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

  test("catalog needs no horizontal scrolling", async ({ catalogPage, page }) => {
    await catalogPage.goto();
    await catalogPage.expectResultsCount(100);

    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test("product page needs no horizontal scrolling", async ({ db, productPage, page }) => {
    await productPage.goto((await db.getProductByName(PRODUCTS.smartphone)).id);
    await expect(productPage.title).toBeVisible();

    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test("checkout needs no horizontal scrolling", async ({ addToCart, checkoutPage, page }) => {
    test.fail(true, "Known issue: for signed-in customers the header (greeting and Log out button) does not wrap and is wider than 320 px");
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();
    await expect(checkoutPage.heading).toBeVisible();

    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test("checkout form content fits in 320 px", async ({ addToCart, checkoutPage, page }) => {
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();
    await expect(checkoutPage.heading).toBeVisible();

    const fits = await page.getByRole("main").evaluate((main) => main.scrollWidth <= document.documentElement.clientWidth);
    expect(fits).toBe(true);
  });
});
