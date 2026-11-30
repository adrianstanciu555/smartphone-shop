import type { DataTable } from "playwright-bdd";
import { ADDRESS, payment } from "../../../src/data/test-data";
import { expect } from "../../../src/fixtures";
import type { CheckoutPage, DeliveryMethod } from "../../../src/pages/CheckoutPage";
import { Given, Then, When } from "./fixtures";

async function openCheckout({ checkoutPage }: { checkoutPage: CheckoutPage }) {
  await checkoutPage.goto();
  await expect(checkoutPage.heading).toBeVisible();
}

Given("I am on the checkout page", openCheckout);
When("I open the checkout page", openCheckout);

When("I choose {deliveryMethod} delivery", async ({ checkoutPage }, method: DeliveryMethod) => {
  await checkoutPage.chooseDelivery(method);
});

When("I pay with a {testCard} card", async ({ checkoutPage }, cardNumber: string) => {
  await checkoutPage.placeOrder(ADDRESS, payment(cardNumber));
});

Then("{deliveryMethod} delivery is selected", async ({ checkoutPage }, method: DeliveryMethod) => {
  await expect(checkoutPage.deliveryOption(method)).toBeChecked();
});

Then("the order summary shows:", async ({ checkoutPage }, table: DataTable) => {
  const { subtotal, delivery, total } = table.rowsHash();
  await checkoutPage.expectSummary({ subtotal, delivery, total });
});

Then("I see the payment error {string}", async ({ checkoutPage }, message: string) => {
  await expect(checkoutPage.formError).toHaveText(message);
});

Then("the card details are cleared", async ({ checkoutPage }) => {
  await expect(checkoutPage.field("cardNumber")).toHaveValue("");
  await expect(checkoutPage.field("cvc")).toHaveValue("");
});

Then("my latest order has the status {string}", async ({ db, signedInCustomer }, status: string) => {
  const orders = await db.getOrdersForUser(signedInCustomer.email);
  expect(orders.at(-1)?.status).toBe(status);
});
