// Imports @playwright/test directly: these examples run outside the main suite, without the app or database.
import { expect, test } from "@playwright/test";
import { ADDRESS, CARDS, checkoutBody } from "../../src/data/test-data";
import { ApiProductBuilder } from "./ApiProductBuilder";
import { CheckoutBodyBuilder } from "./CheckoutBodyBuilder";
import { CustomerFactory, MockProductFactory, PaymentFactory, paymentFor } from "./factories";

test.describe("Builder pattern", () => {
  test("the default checkout body equals the existing checkoutBody() factory", () => {
    expect(CheckoutBodyBuilder.aCheckout().build()).toEqual(checkoutBody());
  });

  test("chained calls change only what the test cares about", () => {
    const body = CheckoutBodyBuilder.aCheckout().express().withDeclinedCard().withAddress({ city: "Cluj-Napoca" }).build();

    expect(body).toMatchObject({ deliveryMethod: "express", cardNumber: CARDS.declined, city: "Cluj-Napoca" });
    expect(body.recipient).toBe(ADDRESS.recipient);
  });

  test("buildWithout() leaves out required fields for negative tests", () => {
    const body = CheckoutBodyBuilder.aCheckout().buildWithout("city", "cvc");

    expect(body).not.toHaveProperty("city");
    expect(body).not.toHaveProperty("cvc");
    expect(body.postalCode).toBe(ADDRESS.postalCode);
  });

  test("one builder gives independent variants", () => {
    const builder = CheckoutBodyBuilder.aCheckout();
    const standard = builder.build();
    const express = builder.express().build();

    expect(standard.deliveryMethod).toBe("standard");
    expect(express.deliveryMethod).toBe("express");
  });

  test("builds a mocked product step by step, with a new id per build unless one is set", () => {
    const builder = ApiProductBuilder.aProduct()
      .named("Galaxy Mock 5G")
      .ofBrand("Samsung")
      .pricedAt(899.99)
      .lowStock()
      .withImage("/products/phones/samsung-galaxy-s24.webp");
    const product = builder.build();

    expect(product).toMatchObject({
      name: "Galaxy Mock 5G",
      brand: "Samsung",
      price: { amount: 899.99, currency: "EUR" },
      availability: "low_stock",
      images: ["/products/phones/samsung-galaxy-s24.webp"],
    });
    expect(builder.build().id).not.toBe(product.id);
    expect(builder.withId("fixed-id").build().id).toBe("fixed-id");

    product.images.push("/changed.svg");
    product.price.amount = 1;
    expect(builder.build()).toMatchObject({ price: { amount: 899.99 }, images: ["/products/phones/samsung-galaxy-s24.webp"] });
  });
});

test.describe("Factory pattern", () => {
  test("every customer gets unique credentials", () => {
    const customers = CustomerFactory.many(5);

    expect(new Set(customers.map((c) => c.email)).size).toBe(5);
  });

  test("a derived customer keeps the password and changes only the email case", () => {
    const customer = CustomerFactory.create();
    const upper = CustomerFactory.withUpperCaseEmail(customer);

    expect(upper.email).toBe(customer.email.toUpperCase());
    expect(upper.password).toBe(customer.password);
  });

  test("every call returns a new object, so tests cannot change each other's data", () => {
    const first = PaymentFactory.success();
    first.cardNumber = CARDS.declined;

    expect(PaymentFactory.success().cardNumber).toBe(CARDS.success);
  });

  const scenarios = [
    ["success", { cardNumber: CARDS.success }],
    ["declined", { cardNumber: CARDS.declined }],
    ["unsupported", { cardNumber: CARDS.unsupported }],
    ["luhnFailure", { cardNumber: "4242 4242 4242 4241" }],
    ["expired", { cardNumber: CARDS.success, expiry: "01/20" }],
    ["invalidMonth", { cardNumber: CARDS.success, expiry: "13/30" }],
  ] as const;

  for (const [scenario, expected] of scenarios) {
    test(`factory method creates the ${scenario} payment`, () => {
      expect(paymentFor(scenario)).toMatchObject(expected);
    });
  }

  test("mock product factory returns ready-made catalog data", () => {
    const page = MockProductFactory.page(3);

    expect(page.items).toHaveLength(3);
    expect(new Set(page.items.map((p) => p.id)).size).toBe(3);
    expect(MockProductFactory.outOfStock().availability).toBe("out_of_stock");
    expect(MockProductFactory.accessory("charger").category).toBe("charger");
  });
});
