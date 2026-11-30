import type { CategoryLabel } from "../../../src/pages/CatalogPage";
import { expect } from "../../../src/fixtures";
import { Given, Then, When } from "./fixtures";

Given("I am on the catalog page", async ({ catalogPage }) => {
  await catalogPage.goto();
});

When("I search for {string}", async ({ catalogPage }, term: string) => {
  await catalogPage.search(term);
});

When("I filter by the {category} category", async ({ catalogPage }, category: CategoryLabel) => {
  await catalogPage.search("", category);
});

Then("I see {int} products", async ({ catalogPage }, count: number) => {
  await catalogPage.expectResultsCount(count);
});

Then("every product name contains {string}", async ({ catalogPage }, text: string) => {
  for (const name of await catalogPage.productNames.allTextContents()) {
    expect(name.toLowerCase()).toContain(text.toLowerCase());
  }
});

Then("I see the no-results message {string}", async ({ catalogPage }, message: string) => {
  await expect(catalogPage.noResults).toHaveText(message);
});
