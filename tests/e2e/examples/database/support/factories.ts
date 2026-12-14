import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { App } from "./fixtures";

/** Every factory call creates new, uniquely named rows, so tests never depend on each other's data. */
let sequence = 0;
const nextId = () => `${process.pid}-${++sequence}`;

export type Product = { id: string; name: string; sku: string; price: string; taxRate: string };

export async function createUser(db: Client): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, name, status)
     VALUES ($1, 'not-a-real-hash', 'DB Test Customer', 'active') RETURNING id`,
    [`dbtest-${nextId()}@example.test`],
  );
  return rows[0].id;
}

async function brandId(db: Client): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO brands (name, slug) VALUES ('DB Test Brand', 'db-test-brand')
     ON CONFLICT (name) DO UPDATE SET slug = EXCLUDED.slug RETURNING id`,
  );
  return rows[0].id;
}

type ProductOptions = { price?: string; taxRate?: string; onHand?: number; reserved?: number; withStock?: boolean };

/** Product plus its stock row (unless `withStock: false`). Amounts are strings, as pg returns numeric. */
export async function createProduct(
  db: Client,
  { price = "100.00", taxRate = "5.00", onHand = 50, reserved = 0, withStock = true }: ProductOptions = {},
): Promise<Product> {
  const id = nextId();
  const name = `DB Test Phone ${id}`;
  const sku = `DBTEST-${id}`;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (sku, name, brand_id, category, price, tax_rate)
     VALUES ($1, $2, $3, 'smartphone', $4, $5) RETURNING id`,
    [sku, name, await brandId(db), price, taxRate],
  );
  if (withStock) {
    await db.query("INSERT INTO stock_levels (product_id, quantity_on_hand, quantity_reserved) VALUES ($1, $2, $3)", [
      rows[0].id,
      onHand,
      reserved,
    ]);
  }
  return { id: rows[0].id, name, sku, price, taxRate };
}

/** Cart with `[product, quantity]` items, added in list order. */
export async function createCart(
  db: Client,
  userId: string,
  items: [Product, number][] = [],
  status: "active" | "converted" | "abandoned" = "active",
): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO carts (user_id, status) VALUES ($1, $2) RETURNING id", [
    userId,
    status,
  ]);
  for (const [product, quantity] of items) {
    await db.query(
      "INSERT INTO cart_items (cart_id, product_id, quantity, added_at) VALUES ($1, $2, $3, clock_timestamp())",
      [rows[0].id, product.id, quantity],
    );
  }
  return rows[0].id;
}

/** A customer with an active cart holding `items`. */
export async function customerWithCart(db: Client, items: [Product, number][]): Promise<{ userId: string; cartId: string }> {
  const userId = await createUser(db);
  return { userId, cartId: await createCart(db, userId, items) };
}

export function shippingAddress(overrides: Record<string, string> = {}) {
  return {
    recipient: "Ana Popescu",
    phone: "+40712345678",
    line1: "Strada Exemplu 1",
    city: "Bucharest",
    postalCode: "010101",
    country: "RO",
    ...overrides,
  };
}

type CheckoutOptions = {
  card?: "success" | "declined";
  deliveryMethod?: "standard" | "express";
  idempotencyKey?: string;
  address?: ReturnType<typeof shippingAddress>;
};

/** Input for the real placeOrder(); cards are the app's dummy TEST_CARDS. */
export function checkoutInput(app: App, { card = "success", deliveryMethod = "standard", idempotencyKey, address }: CheckoutOptions = {}) {
  return {
    idempotencyKey: idempotencyKey ?? randomUUID(),
    deliveryMethod,
    address: address ?? shippingAddress(),
    cardNumber: app.TEST_CARDS[card],
  };
}

type Row = Record<string, unknown>;

async function insertRow(db: Client, table: string, values: Row): Promise<Row> {
  const columns = Object.keys(values);
  const { rows } = await db.query(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`,
    Object.values(values),
  );
  return rows[0];
}

/** A minimal valid orders row, for constraint tests that bypass the application. */
export function insertOrder(db: Client, userId: string, overrides: Row = {}): Promise<Row> {
  return insertRow(db, "orders", {
    user_id: userId,
    idempotency_key: randomUUID(),
    delivery_method: "standard",
    shipping_address: JSON.stringify(shippingAddress()),
    subtotal: "10.00",
    shipping_total: "4.99",
    total: "14.99",
    ...overrides,
  });
}

export function insertOrderItem(db: Client, orderId: unknown, product: Product, overrides: Row = {}): Promise<Row> {
  return insertRow(db, "order_items", {
    order_id: orderId,
    product_id: product.id,
    product_name: product.name,
    sku: product.sku,
    unit_price: product.price,
    tax_rate: product.taxRate,
    quantity: 1,
    line_total: product.price,
    ...overrides,
  });
}

export async function stockOf(db: Client, productId: string): Promise<{ onHand: number; reserved: number; available: number }> {
  const { rows } = await db.query(
    `SELECT quantity_on_hand AS "onHand", quantity_reserved AS reserved, quantity_available AS available
     FROM stock_levels WHERE product_id = $1`,
    [productId],
  );
  return rows[0];
}

/** Row counts of every checkout table for one customer: used to prove that nothing (or exactly one set) was written. */
export async function footprint(db: Client, userId: string) {
  const { rows } = await db.query(
    `SELECT (SELECT count(*) FROM orders WHERE user_id = $1)::int AS orders,
            (SELECT count(*) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.user_id = $1)::int AS items,
            (SELECT count(*) FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.user_id = $1)::int AS payments,
            (SELECT count(*) FROM order_status_history h JOIN orders o ON o.id = h.order_id WHERE o.user_id = $1)::int AS history,
            (SELECT count(*) FROM stock_movements m JOIN orders o ON o.id::text = m.reference WHERE o.user_id = $1)::int AS movements`,
    [userId],
  );
  return rows[0] as { orders: number; items: number; payments: number; history: number; movements: number };
}

/** Deletes everything a customer's checkouts wrote; used by tests that knowingly commit defective data. */
export async function purgeCustomer(db: Client, userId: string): Promise<void> {
  await db.query(
    `WITH o AS (SELECT id FROM orders WHERE user_id = $1),
          m AS (DELETE FROM stock_movements WHERE reference IN (SELECT id::text FROM o)),
          p AS (DELETE FROM payments WHERE order_id IN (SELECT id FROM o))
     SELECT 1`,
    [userId],
  );
  // order_items and order_status_history cascade; carts go after the orders that reference them.
  await db.query("DELETE FROM orders WHERE user_id = $1", [userId]);
  await db.query("DELETE FROM carts WHERE user_id = $1", [userId]);
}
