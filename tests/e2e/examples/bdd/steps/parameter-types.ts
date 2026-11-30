import { defineParameterType } from "playwright-bdd";
import { CARDS } from "../../../src/data/test-data";
import type { CategoryLabel } from "../../../src/pages/CatalogPage";
import type { DeliveryMethod } from "../../../src/pages/CheckoutPage";

// Domain parameter types: a step like "I choose overnight delivery" fails to match instead of failing at runtime.
defineParameterType({
  name: "category",
  regexp: /Smartphones|Cases|Chargers|Cables|Headphones|Screen protectors/,
  transformer: (label) => label as CategoryLabel,
});
defineParameterType({
  name: "deliveryMethod",
  regexp: /standard|express/,
  transformer: (method) => method as DeliveryMethod,
});

defineParameterType({
  name: "testCard",
  regexp: /successful|declined|unsupported/,
  transformer: (card) => (card === "successful" ? CARDS.success : CARDS[card as "declined" | "unsupported"]),
});
