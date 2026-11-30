import type { Locator, Page } from "@playwright/test";
import { PRODUCTS } from "../../src/data/test-data";
import { expect, test } from "../../src/fixtures";
import { fakeProduct, ProductsApiMock } from "../../src/mocks/ProductsApiMock";

// <main> leaves out the header, whose greeting shows the random name of each test's customer.
const mainContent = (page: Page): Locator => page.getByRole("main");

/** Next.js lazy-loads images below the fold; load every image in scope so screenshots never catch a blank one. */
async function loadImages(page: Page, scope: Locator): Promise<void> {
  for (const image of await scope.getByRole("img").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

test.describe("Visual regression: screenshots", () => {
  test("login page", async ({ loginPage, page }) => {
    await loginPage.goto();

    await expect(page).toHaveScreenshot("login-page.png", { fullPage: true });
  });

  test("catalog filtered to screen protectors", async ({ catalogPage, page }) => {
    await catalogPage.goto({ category: "screen_protector" });
    await catalogPage.expectResultsCount(10);
    await loadImages(page, catalogPage.productCards);

    await expect(page).toHaveScreenshot("catalog-screen-protectors.png", { fullPage: true });
  });

  test("product details with a phone photo", async ({ db, productPage, page }) => {
    const product = await db.getProductByName(PRODUCTS.smartphone);
    await productPage.goto(product.id);
    await loadImages(page, productPage.details);

    await expect(productPage.details).toHaveScreenshot("product-details-photo.png");
  });

  test("out-of-stock product details", async ({ db, productPage, page }) => {
    const product = await db.getProductByName(PRODUCTS.outOfStock);
    await productPage.goto(product.id);
    await loadImages(page, productPage.details);

    await expect(productPage.details).toHaveScreenshot("product-details-out-of-stock.png");
  });

  test("cart with two products, header masked", async ({ addToCart, cartPage, page }) => {
    await addToCart(PRODUCTS.iphoneCase, 2);
    await addToCart(PRODUCTS.cheapCable, 1);
    await cartPage.goto();
    await expect(cartPage.items).toHaveCount(2);
    await loadImages(page, mainContent(page));

    await expect(page).toHaveScreenshot("cart-two-products.png", {
      fullPage: true,
      mask: [page.getByRole("banner")],
    });
  });

  test("checkout with validation errors", async ({ addToCart, checkoutPage, page }) => {
    await addToCart(PRODUCTS.iphoneCase, 1);
    await checkoutPage.goto();

    await checkoutPage.pay();
    await expect(checkoutPage.fieldError("cvc")).toHaveText("CVC must be 3 digits.");
    await page.mouse.move(0, 0);

    await expect(mainContent(page)).toHaveScreenshot("checkout-validation-errors.png");
  });

  test("search suggestions from a mocked API", async ({ catalogPage, page }) => {
    await ProductsApiMock.respondWith(page, [
      fakeProduct({ name: "Mockphone X 1TB", price: { amount: 1999.99, currency: "EUR" } }),
      fakeProduct({ name: "Mockphone X Case", category: "case", price: { amount: 9.5, currency: "EUR" } }),
    ]);
    await catalogPage.goto();

    await catalogPage.typeSearch("mockphone");
    await expect(catalogPage.suggestionNames).toHaveText(["Mockphone X 1TB", "Mockphone X Case"]);

    await expect(catalogPage.suggestionsPanel).toHaveScreenshot("search-suggestions.png");
  });
});

test.describe("Visual regression: ARIA snapshots", () => {
  test("login form structure", async ({ loginPage, page }) => {
    await loginPage.goto();

    await expect(mainContent(page)).toMatchAriaSnapshot({ name: "login-page.aria.yml" });
  });

  test("out-of-stock product cannot be added", async ({ db, productPage }) => {
    const product = await db.getProductByName(PRODUCTS.outOfStock);
    await productPage.goto(product.id);

    await expect(productPage.details).toMatchAriaSnapshot({ name: "product-out-of-stock.aria.yml" });
  });
});
