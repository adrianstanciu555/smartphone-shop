import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { SQLSTATE, expect, expectPgError, inRollback, savepoint, test } from "./support/fixtures";
import { createCart, createProduct, createUser, insertOrder, insertOrderItem } from "./support/factories";

/**
 * Constraint tests: every rule the database itself must enforce for orders, payments and stock.
 * Each case builds its own rows inside a rolled-back transaction, so cases are independent.
 */
async function given(db: Client) {
  return {
    userId: await createUser(db),
    otherUserId: await createUser(db),
    product: await createProduct(db, { price: "19.99", onHand: 5 }),
  };
}

test.describe("Constraints: money and quantities", () => {
  for (const column of ["subtotal", "tax_total", "discount_total", "shipping_total", "total"]) {
    test(`CON-01 orders.${column}: 0.00 accepted, -0.01 rejected`, async ({ db }) => {
      await inRollback(db, async () => {
        const { userId } = await given(db);
        const zero = { subtotal: "0.00", shipping_total: "0.00", total: "0.00" };
        await savepoint(db, () => insertOrder(db, userId, { ...zero, [column]: "0.00" }));
        await expectPgError(insertOrder(db, userId, { ...zero, [column]: "-0.01" }), SQLSTATE.checkViolation, `orders_${column}_check`);
      });
    });
  }

  test("CON-02 numeric(10,2) rounds half away from zero to cents and rejects amounts above 99,999,999.99", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId } = await given(db);
      const rounded = await savepoint(db, () => insertOrder(db, userId, { subtotal: "10.005", total: "14.995" }));
      expect([rounded.subtotal, rounded.total]).toEqual(["10.01", "15.00"]);
      const max = await savepoint(db, () => insertOrder(db, userId, { subtotal: "99999999.99", total: "99999999.99" }));
      expect(max.total).toBe("99999999.99");
      await expectPgError(insertOrder(db, userId, { total: "100000000.00" }), SQLSTATE.numericOverflow);
    });
  });

  test("CON-03 order_items.quantity: 1 accepted, 0 and -1 rejected", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId, product } = await given(db);
      const order = await insertOrder(db, userId);
      await savepoint(db, () => insertOrderItem(db, order.id, product, { quantity: 1 }));
      for (const quantity of [0, -1]) {
        await savepoint(db, () =>
          expectPgError(insertOrderItem(db, order.id, product, { quantity }), SQLSTATE.checkViolation, "order_items_quantity_check"),
        );
      }
    });
  });

  test("CON-04 order_items.tax_rate: 0.00 and 5.00 accepted, -0.01 and 5.01 rejected", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId, product } = await given(db);
      const order = await insertOrder(db, userId);
      for (const taxRate of ["0.00", "5.00"]) await savepoint(db, () => insertOrderItem(db, order.id, product, { tax_rate: taxRate }));
      for (const taxRate of ["-0.01", "5.01"]) {
        await savepoint(db, () =>
          expectPgError(insertOrderItem(db, order.id, product, { tax_rate: taxRate }), SQLSTATE.checkViolation, "order_items_tax_rate_check"),
        );
      }
    });
  });
});

test.describe("Constraints: uniqueness (no duplicate orders or charges)", () => {
  test("CON-05 an idempotency key creates one order per customer, but another customer may reuse it", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId, otherUserId } = await given(db);
      const key = randomUUID();
      await insertOrder(db, userId, { idempotency_key: key });
      await savepoint(db, () => insertOrder(db, otherUserId, { idempotency_key: key }));
      await expectPgError(insertOrder(db, userId, { idempotency_key: key }), SQLSTATE.uniqueViolation, "orders_user_id_idempotency_key_key");
    });
  });

  test("CON-06 a cart is linked to at most one order; many orders may have no cart (declined payments)", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId } = await given(db);
      const cartId = await createCart(db, userId, [], "converted");
      await insertOrder(db, userId, { cart_id: cartId });
      await savepoint(db, async () => {
        await insertOrder(db, userId, { cart_id: null });
        await insertOrder(db, userId, { cart_id: null });
      });
      await expectPgError(insertOrder(db, userId, { cart_id: cartId }), SQLSTATE.uniqueViolation, "orders_cart_id_key");
    });
  });

  test("CON-07 a product appears at most once per order", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId, product } = await given(db);
      const order = await insertOrder(db, userId);
      await insertOrderItem(db, order.id, product);
      await expectPgError(insertOrderItem(db, order.id, product), SQLSTATE.uniqueViolation, "order_items_order_id_product_id_key");
    });
  });

  test("CON-08 a payment provider intent id is recorded only once", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId } = await given(db);
      const order = await insertOrder(db, userId);
      const pay = () => db.query("INSERT INTO payments (order_id, provider_payment_intent, amount) VALUES ($1, 'pi_dup', 14.99)", [order.id]);
      await pay();
      await expectPgError(pay(), SQLSTATE.uniqueViolation, "payments_provider_payment_intent_key");
    });
  });
});

test.describe("Constraints: referential integrity, types and NOT NULL", () => {
  test("CON-09 orders, items and payments must reference existing rows", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId, product } = await given(db);
      await savepoint(db, () => expectPgError(insertOrder(db, randomUUID()), SQLSTATE.foreignKeyViolation, "orders_user_id_fkey"));
      const order = await insertOrder(db, userId);
      await savepoint(db, () =>
        expectPgError(insertOrderItem(db, order.id, { ...product, id: randomUUID() }), SQLSTATE.foreignKeyViolation, "order_items_product_id_fkey"),
      );
      await expectPgError(
        db.query("INSERT INTO payments (order_id, provider_payment_intent, amount) VALUES ($1, 'pi_x', 1)", [randomUUID()]),
        SQLSTATE.foreignKeyViolation,
        "payments_order_id_fkey",
      );
    });
  });

  test("CON-10 unknown delivery methods and order statuses are rejected by the enums", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId } = await given(db);
      await savepoint(db, () => expectPgError(insertOrder(db, userId, { delivery_method: "drone" }), SQLSTATE.invalidTextRepresentation));
      await expectPgError(insertOrder(db, userId, { status: "shipped_twice" }), SQLSTATE.invalidTextRepresentation);
    });
  });

  test("CON-11 shipping_address and idempotency_key are mandatory", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId } = await given(db);
      await savepoint(db, () => expectPgError(insertOrder(db, userId, { shipping_address: null }), SQLSTATE.notNullViolation));
      await expectPgError(insertOrder(db, userId, { idempotency_key: null }), SQLSTATE.notNullViolation);
    });
  });
});

test.describe("Constraints: stock (overselling guard)", () => {
  test("CON-12 deducting more than on hand is rejected; deducting exactly all of it is allowed", async ({ db }) => {
    await inRollback(db, async () => {
      const { product } = await given(db);
      const deduct = (quantity: number) =>
        db.query("UPDATE stock_levels SET quantity_on_hand = quantity_on_hand - $2 WHERE product_id = $1", [product.id, quantity]);
      // on_hand = -1 breaks both on_hand >= 0 and reserved <= on_hand; PostgreSQL reports whichever it checks first.
      await savepoint(db, () =>
        expectPgError(deduct(6), SQLSTATE.checkViolation, ["stock_levels_quantity_on_hand_check", "stock_levels_check"]),
      );
      await deduct(5);
      const { rows } = await db.query("SELECT quantity_on_hand, quantity_available FROM stock_levels WHERE product_id = $1", [product.id]);
      expect(rows[0]).toEqual({ quantity_on_hand: 0, quantity_available: 0 });
    });
  });

  test("CON-13 reserved stock can never exceed stock on hand", async ({ db }) => {
    await inRollback(db, async () => {
      const { product } = await given(db);
      await expectPgError(
        db.query("UPDATE stock_levels SET quantity_reserved = quantity_on_hand + 1 WHERE product_id = $1", [product.id]),
        SQLSTATE.checkViolation,
        "stock_levels_check",
      );
    });
  });

  test("CON-14 quantity_available cannot be written directly", async ({ db }) => {
    await inRollback(db, async () => {
      const { product } = await given(db);
      await expectPgError(db.query("UPDATE stock_levels SET quantity_available = 999 WHERE product_id = $1", [product.id]), SQLSTATE.generatedAlways);
    });
  });

  test("CON-15 a stock movement must change the quantity (0 rejected)", async ({ db }) => {
    await inRollback(db, async () => {
      const { product } = await given(db);
      await expectPgError(
        db.query("INSERT INTO stock_movements (product_id, type, quantity) VALUES ($1, 'deduct', 0)", [product.id]),
        SQLSTATE.checkViolation,
        "stock_movements_quantity_check",
      );
    });
  });
});

test.describe("Constraints: delete rules", () => {
  test("CON-16 deleting an unpaid order cascades to its items, status history and reservations", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId, product } = await given(db);
      const order = await insertOrder(db, userId);
      await insertOrderItem(db, order.id, product);
      await db.query("INSERT INTO order_status_history (order_id, to_status) VALUES ($1, 'pending')", [order.id]);
      await db.query(
        "INSERT INTO stock_reservations (order_id, product_id, quantity, expires_at) VALUES ($1, $2, 1, now() + interval '15 minutes')",
        [order.id, product.id],
      );
      await db.query("DELETE FROM orders WHERE id = $1", [order.id]);
      const { rows } = await db.query(
        `SELECT (SELECT count(*) FROM order_items WHERE order_id = $1)::int AS items,
                (SELECT count(*) FROM order_status_history WHERE order_id = $1)::int AS history,
                (SELECT count(*) FROM stock_reservations WHERE order_id = $1)::int AS reservations`,
        [order.id],
      );
      expect(rows[0]).toEqual({ items: 0, history: 0, reservations: 0 });
    });
  });

  test("CON-17 orders with a payment, sold products, customers with orders and ordered carts cannot be deleted", async ({ db }) => {
    await inRollback(db, async () => {
      const { userId, otherUserId, product } = await given(db);
      const cartId = await createCart(db, userId, [], "converted");
      const order = await insertOrder(db, userId, { cart_id: cartId });
      await insertOrderItem(db, order.id, product);
      await db.query("INSERT INTO payments (order_id, provider_payment_intent, amount) VALUES ($1, $2, 14.99)", [order.id, `pi_${order.id}`]);
      // A customer without carts, so only orders_user_id_fkey can block deleting them.
      await insertOrder(db, otherUserId);

      const cases: [string, unknown, string][] = [
        ["DELETE FROM orders WHERE id = $1", order.id, "payments_order_id_fkey"],
        ["DELETE FROM products WHERE id = $1", product.id, "order_items_product_id_fkey"],
        ["DELETE FROM users WHERE id = $1", otherUserId, "orders_user_id_fkey"],
        ["DELETE FROM carts WHERE id = $1", cartId, "orders_cart_id_fkey"],
      ];
      for (const [sql, id, constraint] of cases) {
        await savepoint(db, () => expectPgError(db.query(sql, [id]), SQLSTATE.foreignKeyViolation, constraint));
      }
    });
  });
});

/**
 * Rules only the application enforces today. Each test states the requirement and is marked
 * test.fail() with the defect id; when the schema starts enforcing it, Playwright reports
 * "expected to fail, but passed" as a reminder to remove the marker.
 */
test.describe("Known gaps: rules not enforced by the database", () => {
  test("GAP-01 an order whose total is not subtotal - discount + shipping is rejected", async ({ db }) => {
    test.fail(true, "Known issue DEF-DB-01: no CHECK ties orders.total to its parts");
    await inRollback(db, async () => {
      const { userId } = await given(db);
      await expectPgError(insertOrder(db, userId, { subtotal: "10.00", shipping_total: "4.99", total: "1.00" }), SQLSTATE.checkViolation);
    });
  });

  test("GAP-02 an order cannot have two succeeded payments", async ({ db }) => {
    test.fail(true, "Known issue DEF-DB-02: no partial unique index on payments (order_id) WHERE status = 'succeeded'");
    await inRollback(db, async () => {
      const { userId } = await given(db);
      const order = await insertOrder(db, userId);
      const pay = (intent: string) =>
        db.query("INSERT INTO payments (order_id, provider_payment_intent, status, amount) VALUES ($1, $2, 'succeeded', 14.99)", [order.id, intent]);
      await pay("pi_first");
      await expectPgError(pay("pi_second"), SQLSTATE.uniqueViolation);
    });
  });

  test("GAP-03 an order cannot jump from payment_failed straight to delivered", async ({ db }) => {
    test.fail(true, "Known issue DEF-DB-03: order status transitions are not guarded by the database");
    await inRollback(db, async () => {
      const { userId } = await given(db);
      const order = await insertOrder(db, userId, { status: "payment_failed" });
      await expect(db.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [order.id])).rejects.toThrow();
    });
  });
});
