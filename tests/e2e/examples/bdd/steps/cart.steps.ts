import type { DataTable } from "playwright-bdd";
import { expect } from "../../../src/fixtures";
import { Then, When } from "./fixtures";

When("I add {int} of {string} to the cart", async ({ db, productPage }, quantity: number, productName: string) => {
  const product = await db.getProductByName(productName);
  await productPage.goto(product.id);
  await productPage.addToCart(quantity);
});

Then("I see the cart confirmation {string}", async ({ productPage }, message: string) => {
  await expect(productPage.successMessage).toHaveText(message);
});

Then("I see the cart error {string}", async ({ productPage }, message: string) => {
  await expect(productPage.errorMessage).toHaveText(message);
});

Then("my cart contains:", async ({ db, signedInCustomer }, table: DataTable) => {
  const expected = Object.fromEntries(table.hashes().map((row) => [row.product, Number(row.quantity)]));
  expect(await db.getActiveCartQuantities(signedInCustomer.email)).toEqual(expected);
});
