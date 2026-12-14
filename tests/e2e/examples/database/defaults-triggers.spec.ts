import type { Client } from "pg";
import { expect, inRollback, test } from "./support/fixtures";
import { createProduct, createUser, insertOrder } from "./support/factories";

/** Defaults, sequences, generated values, triggers and the availability view. */
test.describe("Defaults and generated values", () => {
  test("DEF-01 a minimal order gets the documented defaults", async ({ db }) => {
    await inRollback(db, async () => {
      const order = await insertOrder(db, await createUser(db));
      expect(order).toMatchObject({
        status: "pending",
        currency: "EUR",
        tax_total: "0.00",
        discount_total: "0.00",
        cart_id: null,
        paid_at: null,
        cancelled_at: null,
      });
      expect(Number(order.order_number)).toBeGreaterThanOrEqual(100000);
      expect(order.created_at).toEqual(order.updated_at);
    });
  });

  test("DEF-02 order numbers increase and are never reused, even after a rollback", async ({ db }) => {
    const rolledBack = await inRollback(db, async () => Number((await insertOrder(db, await createUser(db))).order_number));
    await inRollback(db, async () => {
      const user = await createUser(db);
      const first = Number((await insertOrder(db, user)).order_number);
      const second = Number((await insertOrder(db, user)).order_number);
      // Sequences are not transactional: a rolled-back checkout leaves a gap instead of a reused number.
      expect(first).toBeGreaterThan(rolledBack);
      expect(second).toBeGreaterThan(first);
    });
  });

  test("DEF-03 payments default to provider stripe, status pending and EUR", async ({ db }) => {
    await inRollback(db, async () => {
      const order = await insertOrder(db, await createUser(db));
      const { rows } = await db.query(
        "INSERT INTO payments (order_id, provider_payment_intent, amount) VALUES ($1, 'pi_defaults', 14.99) RETURNING provider, status, currency, failure_code",
        [order.id],
      );
      expect(rows[0]).toEqual({ provider: "stripe", status: "pending", currency: "EUR", failure_code: null });
    });
  });
});

test.describe("Triggers: updated_at", () => {
  // Rows are inserted with an old updated_at (INSERT does not fire the BEFORE UPDATE trigger), then updated.
  const cases = {
    orders: async (db: Client) => {
      const order = await insertOrder(db, await createUser(db), { updated_at: "2000-01-01" });
      return { where: `id = '${order.id}'`, change: "status = 'paid'" };
    },
    payments: async (db: Client) => {
      const order = await insertOrder(db, await createUser(db));
      const { rows } = await db.query(
        "INSERT INTO payments (order_id, provider_payment_intent, amount, updated_at) VALUES ($1, 'pi_trg', 1, '2000-01-01') RETURNING id",
        [order.id],
      );
      return { where: `id = '${rows[0].id}'`, change: "status = 'succeeded'" };
    },
    stock_levels: async (db: Client) => {
      const product = await createProduct(db, { withStock: false });
      await db.query("INSERT INTO stock_levels (product_id, quantity_on_hand, updated_at) VALUES ($1, 5, '2000-01-01')", [product.id]);
      return { where: `product_id = '${product.id}'`, change: "quantity_on_hand = 4" };
    },
  };

  for (const [table, arrange] of Object.entries(cases)) {
    test(`TRG-01 updating ${table} sets updated_at to the transaction time`, async ({ db }) => {
      await inRollback(db, async () => {
        const { where, change } = await arrange(db);
        await db.query(`UPDATE ${table} SET ${change} WHERE ${where}`);
        const { rows } = await db.query(`SELECT updated_at = now() AS refreshed FROM ${table} WHERE ${where}`);
        expect(rows[0].refreshed).toBe(true);
      });
    });
  }

  test("TRG-02 updating an order keeps created_at", async ({ db }) => {
    await inRollback(db, async () => {
      const order = await insertOrder(db, await createUser(db), { created_at: "2000-01-01T00:00:00Z", updated_at: "2000-01-01T00:00:00Z" });
      const { rows } = await db.query("UPDATE orders SET status = 'paid' WHERE id = $1 RETURNING created_at, updated_at > created_at AS moved", [order.id]);
      expect(rows[0]).toEqual({ created_at: new Date("2000-01-01T00:00:00Z"), moved: true });
    });
  });
});

test.describe("View: product_availability (what checkout and the catalog show)", () => {
  const cases: [string, { onHand: number; reserved: number } | null, string, boolean][] = [
    ["11 available (threshold 10)", { onHand: 11, reserved: 0 }, "in_stock", true],
    ["exactly 10 available", { onHand: 10, reserved: 0 }, "low_stock", true],
    ["1 available", { onHand: 6, reserved: 5 }, "low_stock", true],
    ["all units reserved", { onHand: 5, reserved: 5 }, "out_of_stock", false],
    ["nothing on hand", { onHand: 0, reserved: 0 }, "out_of_stock", false],
    ["no stock row", null, "out_of_stock", false],
  ];
  for (const [name, stock, availability, isAvailable] of cases) {
    test(`AVL-01 ${name} -> ${availability}`, async ({ db }) => {
      await inRollback(db, async () => {
        const product = await createProduct(db, stock ? { onHand: stock.onHand, reserved: stock.reserved } : { withStock: false });
        const { rows } = await db.query("SELECT availability, is_available FROM product_availability WHERE product_id = $1", [product.id]);
        expect(rows[0]).toEqual({ availability, is_available: isAvailable });
      });
    });
  }
});
