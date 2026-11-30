import type { CheckoutBody } from "../../src/api/ApiClient";
import { CARDS, checkoutBody, type Address } from "../../src/data/test-data";

type Field = keyof CheckoutBody;

/**
 * Builder for the JSON body of POST /api/v1/checkout.
 * Starts from a valid body; each method changes one thing and returns the builder, so calls can be chained.
 */
export class CheckoutBodyBuilder {
  private readonly body: CheckoutBody = checkoutBody();

  static aCheckout(): CheckoutBodyBuilder {
    return new CheckoutBodyBuilder();
  }

  withAddress(address: Partial<Address>): this {
    Object.assign(this.body, address);
    return this;
  }

  express(): this {
    this.body.deliveryMethod = "express";
    return this;
  }

  standard(): this {
    this.body.deliveryMethod = "standard";
    return this;
  }

  withCard(cardNumber: string): this {
    this.body.cardNumber = cardNumber;
    return this;
  }

  withDeclinedCard(): this {
    return this.withCard(CARDS.declined);
  }

  withExpiry(expiry: string): this {
    this.body.expiry = expiry;
    return this;
  }

  with<K extends Field>(field: K, value: CheckoutBody[K]): this {
    this.body[field] = value;
    return this;
  }

  /** Returns a copy, so the builder can be reused for further variants. */
  build(): CheckoutBody {
    return { ...this.body };
  }

  /** For negative tests: the same body with some required fields left out. */
  buildWithout(...fields: Field[]): Partial<CheckoutBody> {
    const body: Partial<CheckoutBody> = this.build();
    for (const field of fields) delete body[field];
    return body;
  }
}
