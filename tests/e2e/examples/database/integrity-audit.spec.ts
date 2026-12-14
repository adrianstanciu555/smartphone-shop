import { Client } from "pg";
import { expect, inRollback, liveDataUrl, test } from "./support/fixtures";
import { checkoutInput, createProduct, customerWithCart } from "./support/factories";
import { invariants } from "./support/invariants";

/**
 * Data-integrity audit: the cross-table rules in support/invariants.ts must hold for every order.
 * 1. On orders produced by the real checkout in the test schema.
 * 2. Negative controls: each rule must detect a deliberately corrupted order (inside a rolled-back transaction).
 * 3. Read-only, on the live data of the application (tag @live; skip with --grep-invert @live).
 */

type Seeded = { paidOrderId: string; declinedOrderId: string };
let seeded: Seeded;

test.beforeAll(async ({ db, app }) => {
  const phone = await createProduct(db, { price: "12.50" });
  const phoneCase = await createProduct(db, { price: "9.99" });
  const book = await createProduct(db, { price: "20.00", taxRate: "0.00" });
  const flagship = await createProduct(db, { price: "999.99" });

  const place = async (items: Parameters<typeof customerWithCart>[1], options: Parameters<typeof checkoutInput>[1] = {}) => {
    const { userId } = await customerWithCart(db, items);
    return { userId, result: await app.placeOrder(userId, checkoutInput(app, options)) };
  };

  // Standard delivery below the free threshold (25.00 + 20.00 = 45.00), a quantity of 2 and two VAT rates.
  const paid = await place([[phone, 2], [book, 1]]);
  await place([[flagship, 1]]);
  await place([[phoneCase, 3]], { deliveryMethod: "express" });
  const declined = await place([[flagship, 2]], { card: "declined" });
  // Declined, then paid with a new key on the same cart.
  await app.placeOrder(declined.userId, checkoutInput(app));

  expect(paid.result.ok && !declined.result.ok).toBe(true);
  seeded = {
    paidOrderId: (paid.result as { orderId: string }).orderId,
    declinedOrderId: (declined.result as { orderId: string }).orderId,
  };
  const { rows } = await db.query("SELECT subtotal, shipping_total, total FROM orders WHERE id = $1", [seeded.paidOrderId]);
  expect(rows[0]).toEqual({ subtotal: "45.00", shipping_total: "4.99", total: "49.99" });
});

test.describe("Integrity audit: orders written by the real checkout", () => {
  test("AUD-00 the audit has orders of every outcome to check", async ({ db }) => {
    const { rows } = await db.query("SELECT DISTINCT status FROM orders");
    expect(rows.map((r) => r.status)).toEqual(expect.arrayContaining(["paid", "payment_failed"]));
  });

  for (const { id, rule, sql } of invariants) {
    test(`AUD ${id} ${rule}`, async ({ db }) => {
      const { rows } = await db.query(sql);
      expect(rows, `rows violating ${id}`).toEqual([]);
    });
  }
});

/** How to break each rule on one seeded order, whose id is bound to $1. */
const corruptions: Record<string, { order: keyof Seeded; sql: string }> = {
  "INV-01": { order: "paidOrderId", sql: "UPDATE orders SET subtotal = subtotal + 0.01, total = total + 0.01 WHERE id = $1" },
  "INV-02": { order: "paidOrderId", sql: "UPDATE orders SET total = total + 0.01 WHERE id = $1" },
  "INV-03": { order: "paidOrderId", sql: "UPDATE order_items SET line_total = line_total + 0.01 WHERE order_id = $1" },
  "INV-04": { order: "paidOrderId", sql: "UPDATE orders SET tax_total = tax_total + 0.01 WHERE id = $1" },
  "INV-05": { order: "paidOrderId", sql: "UPDATE orders SET delivery_method = 'express' WHERE id = $1" },
  "INV-06": { order: "paidOrderId", sql: "UPDATE payments SET amount = amount - 0.01 WHERE order_id = $1" },
  "INV-07": { order: "paidOrderId", sql: "DELETE FROM payments WHERE order_id = $1" },
  "INV-08": { order: "paidOrderId", sql: "UPDATE orders SET paid_at = NULL WHERE id = $1" },
  "INV-09": { order: "declinedOrderId", sql: "UPDATE orders SET paid_at = now() WHERE id = $1" },
  "INV-10": {
    order: "paidOrderId",
    sql: "INSERT INTO order_status_history (order_id, from_status, to_status) VALUES ($1, 'paid', 'shipped')",
  },
  "INV-11": { order: "paidOrderId", sql: "DELETE FROM stock_movements WHERE reference = $1::text" },
  "INV-12": { order: "paidOrderId", sql: "UPDATE orders SET status = 'cancelled' WHERE id = $1" },
  // The CHECK constraint makes this state impossible, so the control drops it inside the rolled-back transaction.
  "INV-13": {
    order: "paidOrderId",
    sql: `UPDATE stock_levels SET quantity_reserved = quantity_on_hand + 1
          WHERE product_id = (SELECT product_id FROM order_items WHERE order_id = $1 LIMIT 1)`,
  },
  "INV-14": { order: "paidOrderId", sql: "UPDATE orders SET shipping_address = shipping_address - 'postalCode' WHERE id = $1" },
  "INV-15": { order: "paidOrderId", sql: "UPDATE payments SET currency = 'USD' WHERE order_id = $1" },
  "INV-16": {
    order: "paidOrderId",
    sql: "UPDATE cart_items SET quantity = quantity + 1 WHERE cart_id = (SELECT cart_id FROM orders WHERE id = $1)",
  },
};

test.describe("Integrity audit: negative controls (each rule detects a corrupted order)", () => {
  test("NEG-00 every invariant has a negative control", () => {
    expect(Object.keys(corruptions).sort()).toEqual(invariants.map((i) => i.id).sort());
  });

  for (const { id, sql } of invariants) {
    test(`NEG ${id} detects a corrupted order`, async ({ db }) => {
      const corruption = corruptions[id];
      await inRollback(db, async () => {
        expect((await db.query(sql)).rows).toEqual([]);

        if (id === "INV-13") await db.query("ALTER TABLE stock_levels DROP CONSTRAINT stock_levels_check");
        const { rowCount } = await db.query(corruption.sql, [seeded[corruption.order]]);
        expect(rowCount, "the corruption must change a row").toBeGreaterThan(0);

        const { rows } = await db.query(sql);
        expect(rows.length, `${id} did not detect: ${corruption.sql}`).toBeGreaterThan(0);
      });
    });
  }
});

test.describe("Integrity audit: live application data (read-only)", { tag: "@live" }, () => {
  let live: Client;

  test.beforeAll(async () => {
    live = new Client({ connectionString: liveDataUrl() });
    await live.connect();
  });
  test.afterAll(async () => {
    await live?.end();
  });

  test("LIVE-00 the audit session cannot write", async () => {
    await expect(live.query("UPDATE orders SET total = total WHERE false")).rejects.toMatchObject({ code: "25006" });
  });

  for (const { id, rule, sql } of invariants) {
    test(`LIVE ${id} ${rule}`, async () => {
      const { rows } = await live.query(sql);
      expect(rows, `live rows violating ${id}`).toEqual([]);
    });
  }
});
