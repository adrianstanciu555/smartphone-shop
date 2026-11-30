import { Given, Then } from "./fixtures";

Given("I am logged in as a new customer", async ({ signedInCustomer }) => {
  void signedInCustomer; // The fixture registers and logs in a unique customer.
});

Given("I have {int} of {string} in my cart", async ({ addToCart }, quantity: number, productName: string) => {
  await addToCart(productName, quantity);
});

Then("the cart badge shows {int}", async ({ header }, count: number) => {
  await header.expectCartCount(count);
});
