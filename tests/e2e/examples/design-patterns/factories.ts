import type { ApiProduct, ProductPage } from "../../src/api/ApiClient";
import { CARDS, CATALOG, newCustomer, payment, type Customer, type Payment } from "../../src/data/test-data";
import { productPage } from "../../src/mocks/ProductsApiMock";
import { ApiProductBuilder } from "./ApiProductBuilder";

type AccessoryCategory = Exclude<keyof typeof CATALOG.categories, "smartphone">;

/** Factory for test customers. Every call returns new, unique credentials. */
export const CustomerFactory = {
  create(prefix = "pattern"): Customer {
    return newCustomer(prefix);
  },

  many(count: number, prefix = "pattern"): Customer[] {
    return Array.from({ length: count }, () => newCustomer(prefix));
  },

  /** The same account with an upper-case email, for the case-insensitive login rule. */
  withUpperCaseEmail(customer: Customer): Customer {
    return { ...customer, email: customer.email.toUpperCase() };
  },
};

/** Factory for card payments: one method per scenario the simulated provider supports. */
export const PaymentFactory = {
  success: (): Payment => payment(CARDS.success),
  declined: (): Payment => payment(CARDS.declined),
  unsupported: (): Payment => payment(CARDS.unsupported),
  luhnFailure: (): Payment => payment("4242 4242 4242 4241"),
  expired: (): Payment => ({ ...payment(), expiry: "01/20" }),
  invalidMonth: (): Payment => ({ ...payment(), expiry: "13/30" }),
};

export type CardScenario = keyof typeof PaymentFactory;

/** Factory method: the caller names the scenario, the factory decides how to build it. */
export function paymentFor(scenario: CardScenario): Payment {
  return PaymentFactory[scenario]();
}

/** Factory for mocked catalog data. Uses the builder internally for the details. */
export const MockProductFactory = {
  phone: (name = "Mockphone 2 256GB"): ApiProduct =>
    ApiProductBuilder.aProduct().named(name).inCategory("smartphone").pricedAt(699.99).build(),

  accessory: (category: AccessoryCategory): ApiProduct =>
    ApiProductBuilder.aProduct().named(`Mock ${category}`).inCategory(category).pricedAt(19.99).build(),

  outOfStock: (): ApiProduct => ApiProductBuilder.aProduct().named("Sold-out Mockphone").outOfStock().build(),

  page: (count: number): ProductPage =>
    productPage(Array.from({ length: count }, (_, i) => MockProductFactory.phone(`Mockphone ${i + 1}`)), count),
};
