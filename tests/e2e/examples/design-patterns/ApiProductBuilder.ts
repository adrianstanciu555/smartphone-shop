import type { ApiProduct } from "../../src/api/ApiClient";
import { fakeProduct } from "../../src/mocks/ProductsApiMock";

/** Builder for fake products returned by mocked GET /api/v1/products responses. */
export class ApiProductBuilder {
  private readonly product: ApiProduct = fakeProduct();
  private fixedId?: string;

  static aProduct(): ApiProductBuilder {
    return new ApiProductBuilder();
  }

  withId(id: string): this {
    this.fixedId = id;
    return this;
  }

  named(name: string): this {
    this.product.name = name;
    return this;
  }

  ofBrand(brand: string): this {
    this.product.brand = brand;
    return this;
  }

  inCategory(category: string): this {
    this.product.category = category;
    return this;
  }

  pricedAt(amount: number): this {
    this.product.price = { amount, currency: "EUR" };
    return this;
  }

  outOfStock(): this {
    this.product.availability = "out_of_stock";
    return this;
  }

  lowStock(): this {
    this.product.availability = "low_stock";
    return this;
  }

  withImage(url: string): this {
    this.product.images = [...this.product.images, url];
    return this;
  }

  /** Each build gets a new id and SKU unless withId() was called, so one builder can produce several products. */
  build(): ApiProduct {
    const { id, sku } = fakeProduct();
    return {
      ...this.product,
      id: this.fixedId ?? id,
      sku,
      price: { ...this.product.price },
      images: [...this.product.images],
    };
  }
}
