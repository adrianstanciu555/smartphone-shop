import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { expect, test } from "./support/fixtures";
import {
  checkoutInput,
  createCart,
  createProduct,
  createUser,
  customerWithCart,
  footprint,
  purgeCustomer,
  shippingAddress,
  stockOf,
} from "./support/factories";

/**
 * Integration tests: the real placeOrder() / getOrder() from frontend/lib/orders.ts against the
 * worker's test schema. Checkouts commit, so every test creates its own customer and products.
 */
async function orderRow(db: Client, orderId: string) {
  const { rows } = await db.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  return rows[0];
}

async function cartStatus(db: Client, cartId: string) {
  const { rows } = await db.query(
    "SELECT c.status, (SELECT count(*)::int FROM cart_items WHERE cart_id = c.id) AS items FROM carts c WHERE c.id = $1",
    [cartId],
  );
  return rows[0];
}

test.describe("Checkout: successful payment", () => {
  test("CHK-01 writes the order, snapshots, payment, history and stock movements in one consistent set", async ({ db, app }) => {
    const phone = await createProduct(db, { price: "19.99" });
    const charger = await createProduct(db, { price: "100.00" });
    const { userId, cartId } = await customerWithCart(db, [[phone, 2], [charger, 1]]);
    const address = shippingAddress();

    const result = await app.placeOrder(userId, checkoutInput(app, { address }));
    expect(result).toEqual({ ok: true, orderId: expect.any(String) });
    const orderId = (result as { orderId: string }).orderId;

    // 39.98 + 100.00 = 139.98 >= 50.00 -> free standard delivery.
    // VAT is included: round(3998 * 5 / 105) + round(10000 * 5 / 105) = 190 + 476 cents.
    const order = await orderRow(db, orderId);
    expect(order).toMatchObject({
      user_id: userId,
      cart_id: cartId,
      status: "paid",
      delivery_method: "standard",
      subtotal: "139.98",
      tax_total: "6.66",
      discount_total: "0.00",
      shipping_total: "0.00",
      total: "139.98",
      currency: "EUR",
      shipping_address: address,
    });
    expect(order.paid_at).not.toBeNull();

    const items = await db.query(
      "SELECT product_id, product_name, sku, unit_price, tax_rate, quantity, line_total FROM order_items WHERE order_id = $1 ORDER BY line_total",
      [orderId],
    );
    expect(items.rows).toEqual([
      { product_id: phone.id, product_name: phone.name, sku: phone.sku, unit_price: "19.99", tax_rate: "5.00", quantity: 2, line_total: "39.98" },
      { product_id: charger.id, product_name: charger.name, sku: charger.sku, unit_price: "100.00", tax_rate: "5.00", quantity: 1, line_total: "100.00" },
    ]);

    const payments = await db.query("SELECT provider, provider_payment_intent, status, amount, failure_code FROM payments WHERE order_id = $1", [orderId]);
    expect(payments.rows).toEqual([
      { provider: "dummy", provider_payment_intent: expect.stringMatching(/^dummy_pi_/), status: "succeeded", amount: "139.98", failure_code: null },
    ]);

    const history = await db.query("SELECT from_status, to_status FROM order_status_history WHERE order_id = $1 ORDER BY id", [orderId]);
    expect(history.rows).toEqual([
      { from_status: null, to_status: "pending" },
      { from_status: "pending", to_status: "paid" },
    ]);

    expect(await stockOf(db, phone.id)).toEqual({ onHand: 48, reserved: 0, available: 48 });
    expect(await stockOf(db, charger.id)).toEqual({ onHand: 49, reserved: 0, available: 49 });
    const movements = await db.query("SELECT product_id, type, quantity FROM stock_movements WHERE reference = $1 ORDER BY quantity", [orderId]);
    expect(movements.rows).toEqual([
      { product_id: phone.id, type: "deduct", quantity: -2 },
      { product_id: charger.id, type: "deduct", quantity: -1 },
    ]);

    expect(await cartStatus(db, cartId)).toEqual({ status: "converted", items: 2 });
  });

  const deliveryCases: [string, string, "standard" | "express", { subtotal: string; tax: string; shipping: string; total: string }][] = [
    ["standard just below the free threshold", "49.99", "standard", { subtotal: "49.99", tax: "2.38", shipping: "4.99", total: "54.98" }],
    ["standard exactly at the free threshold", "50.00", "standard", { subtotal: "50.00", tax: "2.38", shipping: "0.00", total: "50.00" }],
    ["express below the threshold", "10.00", "express", { subtotal: "10.00", tax: "0.48", shipping: "9.99", total: "19.99" }],
    ["express above the threshold (never free)", "100.00", "express", { subtotal: "100.00", tax: "4.76", shipping: "9.99", total: "109.99" }],
  ];
  for (const [name, price, deliveryMethod, expected] of deliveryCases) {
    test(`CHK-02 delivery fee: ${name}`, async ({ db, app }) => {
      const product = await createProduct(db, { price });
      const { userId } = await customerWithCart(db, [[product, 1]]);
      const result = await app.placeOrder(userId, checkoutInput(app, { deliveryMethod }));
      const order = await orderRow(db, (result as { orderId: string }).orderId);
      expect({ subtotal: order.subtotal, tax: order.tax_total, shipping: order.shipping_total, total: order.total }).toEqual(expected);
    });
  }

  test("CHK-03 VAT is rounded per line, not on the order total", async ({ db, app }) => {
    // Each 0.10 line holds 0.476 cents of VAT -> 0 cents per line. Rounding the 0.30 total would give 1 cent.
    const products = [await createProduct(db, { price: "0.10" }), await createProduct(db, { price: "0.10" }), await createProduct(db, { price: "0.10" })];
    const { userId } = await customerWithCart(db, products.map((p) => [p, 1]));
    const result = await app.placeOrder(userId, checkoutInput(app));
    const order = await orderRow(db, (result as { orderId: string }).orderId);
    expect([order.subtotal, order.tax_total]).toEqual(["0.30", "0.00"]);
  });

  test("CHK-04 buying exactly the remaining stock leaves 0 and the product becomes out of stock", async ({ db, app }) => {
    const product = await createProduct(db, { onHand: 2 });
    const { userId } = await customerWithCart(db, [[product, 2]]);
    expect((await app.placeOrder(userId, checkoutInput(app))).ok).toBe(true);
    expect(await stockOf(db, product.id)).toEqual({ onHand: 0, reserved: 0, available: 0 });
    const { rows } = await db.query("SELECT availability FROM product_availability WHERE product_id = $1", [product.id]);
    expect(rows[0].availability).toBe("out_of_stock");
  });
});

test.describe("Checkout: declined payment and retries", () => {
  test("CHK-05 a declined card records a failed order and payment but keeps stock and cart", async ({ db, app }) => {
    const product = await createProduct(db, { price: "30.00", onHand: 5 });
    const { userId, cartId } = await customerWithCart(db, [[product, 1]]);

    const result = await app.placeOrder(userId, checkoutInput(app, { card: "declined" }));
    expect(result).toMatchObject({ ok: false, code: "payment_declined", orderId: expect.any(String) });
    const orderId = (result as { orderId: string }).orderId;

    const order = await orderRow(db, orderId);
    expect(order).toMatchObject({ status: "payment_failed", paid_at: null, cart_id: null, total: "34.99" });
    const payment = await db.query("SELECT status, amount, failure_code FROM payments WHERE order_id = $1", [orderId]);
    expect(payment.rows).toEqual([{ status: "failed", amount: "34.99", failure_code: "card_declined" }]);
    const history = await db.query("SELECT from_status, to_status, note FROM order_status_history WHERE order_id = $1 ORDER BY id", [orderId]);
    expect(history.rows).toEqual([
      { from_status: null, to_status: "pending", note: null },
      { from_status: "pending", to_status: "payment_failed", note: "card_declined" },
    ]);

    expect(await stockOf(db, product.id)).toEqual({ onHand: 5, reserved: 0, available: 5 });
    expect((await footprint(db, userId)).movements).toBe(0);
    expect(await cartStatus(db, cartId)).toEqual({ status: "active", items: 1 });
  });

  test("CHK-06 after a decline, a retry with a new key succeeds on the same cart", async ({ db, app }) => {
    const product = await createProduct(db, { onHand: 5 });
    const { userId, cartId } = await customerWithCart(db, [[product, 1]]);

    await app.placeOrder(userId, checkoutInput(app, { card: "declined" }));
    const retry = await app.placeOrder(userId, checkoutInput(app));
    expect(retry.ok).toBe(true);

    const { rows } = await db.query("SELECT status, cart_id FROM orders WHERE user_id = $1 ORDER BY order_number", [userId]);
    expect(rows).toEqual([
      { status: "payment_failed", cart_id: null },
      { status: "paid", cart_id: cartId },
    ]);
    expect((await stockOf(db, product.id)).onHand).toBe(4);
  });
});

test.describe("Checkout: idempotency", () => {
  test("CHK-07 repeating a paid checkout with the same key returns the same order and charges once", async ({ db, app }) => {
    const product = await createProduct(db, { onHand: 5 });
    const { userId } = await customerWithCart(db, [[product, 1]]);
    const input = checkoutInput(app);

    const first = await app.placeOrder(userId, input);
    const before = await footprint(db, userId);
    const again = await app.placeOrder(userId, input);

    expect(again).toEqual(first);
    expect(await footprint(db, userId)).toEqual(before);
    expect(before).toEqual({ orders: 1, items: 1, payments: 1, history: 2, movements: 1 });
    expect((await stockOf(db, product.id)).onHand).toBe(4);
  });

  test("CHK-08 repeating a declined checkout with the same key returns the original decline, even with a good card", async ({ db, app }) => {
    const product = await createProduct(db);
    const { userId } = await customerWithCart(db, [[product, 1]]);
    const key = randomUUID();

    const declined = await app.placeOrder(userId, checkoutInput(app, { card: "declined", idempotencyKey: key }));
    const replay = await app.placeOrder(userId, checkoutInput(app, { card: "success", idempotencyKey: key }));

    expect(replay).toMatchObject({ ok: false, code: "payment_declined", orderId: (declined as { orderId: string }).orderId });
    expect((await footprint(db, userId)).orders).toBe(1);
  });
});

test.describe("Checkout: rejected before any write", () => {
  test("CHK-09 an active cart without items returns cart_empty and writes nothing", async ({ db, app }) => {
    const { userId } = await customerWithCart(db, []);
    expect(await app.placeOrder(userId, checkoutInput(app))).toMatchObject({ ok: false, code: "cart_empty" });
    expect(await footprint(db, userId)).toEqual({ orders: 0, items: 0, payments: 0, history: 0, movements: 0 });
  });

  test("CHK-10 a customer whose only cart is already converted gets cart_empty and no new cart", async ({ db, app }) => {
    const product = await createProduct(db);
    const userId = await createUser(db);
    await createCart(db, userId, [[product, 1]], "converted");
    expect(await app.placeOrder(userId, checkoutInput(app))).toMatchObject({ ok: false, code: "cart_empty" });
    const { rows } = await db.query("SELECT count(*)::int AS carts FROM carts WHERE user_id = $1", [userId]);
    expect(rows[0].carts).toBe(1);
    expect((await footprint(db, userId)).orders).toBe(0);
  });

  const shortages: [string, { onHand: number; reserved: number }, number][] = [
    ["quantity above stock on hand", { onHand: 2, reserved: 0 }, 3],
    ["reserved units are not available", { onHand: 5, reserved: 4 }, 2],
  ];
  for (const [name, stock, quantity] of shortages) {
    test(`CHK-11 insufficient stock (${name}) is rejected and nothing changes`, async ({ db, app }) => {
      const product = await createProduct(db, stock);
      const { userId, cartId } = await customerWithCart(db, [[product, quantity]]);
      const result = await app.placeOrder(userId, checkoutInput(app));
      expect(result).toMatchObject({ ok: false, code: "insufficient_stock" });
      expect(await footprint(db, userId)).toEqual({ orders: 0, items: 0, payments: 0, history: 0, movements: 0 });
      expect(await stockOf(db, product.id)).toMatchObject(stock);
      expect(await cartStatus(db, cartId)).toEqual({ status: "active", items: 1 });
    });
  }

  test("CHK-12 a cart product without a stock row blocks checkout instead of being dropped", async ({ db, app }) => {
    test.fail(true, "Known issue DEF-DB-04: the stock lock uses an inner join, so the item is silently left out of the order");
    const stocked = await createProduct(db);
    const unstocked = await createProduct(db, { withStock: false });
    const { userId, cartId } = await customerWithCart(db, [[stocked, 1], [unstocked, 1]]);

    try {
      const result = await app.placeOrder(userId, checkoutInput(app));

      // Whatever the outcome, an order must never contain fewer lines than the cart it converted.
      const items = result.ok
        ? (await db.query("SELECT count(*)::int AS n FROM order_items WHERE order_id = $1", [result.orderId])).rows[0].n
        : 0;
      expect({ ok: result.ok, items, cart: (await cartStatus(db, cartId)).status }).toEqual({ ok: false, items: 0, cart: "active" });
    } finally {
      // Keep the defective order out of the integrity audit, which may run later in this worker.
      await purgeCustomer(db, userId);
    }
  });
});

test.describe("Checkout: atomicity (fault injection)", () => {
  test("CHK-13 a failure at the last step rolls back the order, payment, history, stock and cart", async ({ db, app }) => {
    const product = await createProduct(db, { onHand: 5 });
    const { userId, cartId } = await customerWithCart(db, [[product, 2]]);

    // Fails the final statement of placeOrder (cart -> converted), after stock was deducted.
    await db.query(`
      CREATE FUNCTION fail_cart_conversion() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'injected failure'; END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_cart_conversion BEFORE UPDATE ON carts FOR EACH ROW
        WHEN (OLD.id = '${cartId}' AND NEW.status = 'converted') EXECUTE FUNCTION fail_cart_conversion();`);
    try {
      await expect(app.placeOrder(userId, checkoutInput(app))).rejects.toThrow("injected failure");
    } finally {
      await db.query("DROP TRIGGER trg_fail_cart_conversion ON carts; DROP FUNCTION fail_cart_conversion();");
    }

    expect(await footprint(db, userId)).toEqual({ orders: 0, items: 0, payments: 0, history: 0, movements: 0 });
    expect(await stockOf(db, product.id)).toEqual({ onHand: 5, reserved: 0, available: 5 });
    expect(await cartStatus(db, cartId)).toEqual({ status: "active", items: 1 });

    // The same cart can still be bought once the fault is gone.
    expect((await app.placeOrder(userId, checkoutInput(app))).ok).toBe(true);
  });
});

test.describe("Orders: snapshots, ownership and stored data", () => {
  test("CHK-14 an order keeps the product name and price it was bought at", async ({ db, app }) => {
    const product = await createProduct(db, { price: "200.00" });
    const { userId } = await customerWithCart(db, [[product, 1]]);
    const { orderId } = (await app.placeOrder(userId, checkoutInput(app))) as { orderId: string };

    await db.query("UPDATE products SET name = 'Renamed', price = 1.00 WHERE id = $1", [product.id]);

    const order = await app.getOrder(userId, orderId);
    expect(order?.items).toEqual([{ productId: product.id, name: product.name, quantity: 1, unitPriceCents: 20000, lineTotalCents: 20000 }]);
    expect(order?.totalCents).toBe(20000);
  });

  test("CHK-15 getOrder returns an order only to its owner and handles unknown or malformed ids", async ({ db, app }) => {
    const product = await createProduct(db);
    const { userId } = await customerWithCart(db, [[product, 1]]);
    const otherUserId = await createUser(db);
    const { orderId } = (await app.placeOrder(userId, checkoutInput(app))) as { orderId: string };

    expect((await app.getOrder(userId, orderId))?.id).toBe(orderId);
    expect(await app.getOrder(otherUserId, orderId)).toBeNull();
    expect(await app.getOrder(userId, randomUUID())).toBeNull();
    expect(await app.getOrder(userId, "1 OR 1=1")).toBeNull();
  });

  test("CHK-16 hostile and non-ASCII address text is stored verbatim as data", async ({ db, app }) => {
    const product = await createProduct(db);
    const { userId } = await customerWithCart(db, [[product, 1]]);
    const address = shippingAddress({ recipient: "Robert'); DROP TABLE orders;--", line1: "Șoseaua Ștefan cel Mare 1 \u{1F4F1}", city: "Iași" });

    const { orderId } = (await app.placeOrder(userId, checkoutInput(app, { address }))) as { orderId: string };

    expect((await orderRow(db, orderId)).shipping_address).toEqual(address);
    const { rows } = await db.query("SELECT to_regclass('orders') IS NOT NULL AS exists");
    expect(rows[0].exists).toBe(true);
  });

  test("CHK-17 card numbers are never stored in any table (PCI DSS)", async ({ db, app, schema }) => {
    const product = await createProduct(db, { onHand: 5 });
    const { userId } = await customerWithCart(db, [[product, 1]]);
    await app.placeOrder(userId, checkoutInput(app, { card: "declined" }));
    await app.placeOrder(userId, checkoutInput(app, { card: "success" }));

    const { rows: tables } = await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = $1", [schema.name]);
    const cards = Object.values(app.TEST_CARDS);
    for (const { tablename } of tables) {
      const { rows } = await db.query(
        `SELECT count(*)::int AS n FROM ${tablename} t WHERE t::text LIKE ANY ($1)`,
        [cards.map((card) => `%${card}%`)],
      );
      expect(rows[0].n, `card number found in ${tablename}`).toBe(0);
    }
  });
});
