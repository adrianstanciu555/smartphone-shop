import { mergeTests } from "@playwright/test";
import { createBdd, test as bddTest } from "playwright-bdd";
import { test as shopTest } from "../../../src/fixtures";

// The suite's fixtures (page objects, signedInCustomer, addToCart, db) become available in every step.
export const test = mergeTests(bddTest, shopTest);

export const { Given, When, Then } = createBdd(test);
