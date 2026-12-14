import type { Client } from "pg";
import { expect, SQLSTATE, test, type App, type TestSchema } from "./support/fixtures";
import { checkoutInput, createProduct, customerWithCart, footprint, stockOf, type Product } from "./support/factories";
import { invariants } from "./support/invariants";

/**
 * Concurrency tests: several real placeOrder() calls race on the same rows.
 * Races are made deterministic with a "gate": another session locks the contested row, the test waits
 * until every checkout is provably blocked on it (pg_stat_activity), then releases the gate.
 */

/** Opens a transaction on `gate` that locks `sql`'s rows until release(commit?) is called. */
async function holdLock(gate: Client, sql: string, params: readonly unknown[]) {
  await gate.query("BEGIN");
  await gate.query(sql, [...params]);
  return {
    release: (commit = false) => gate.query(commit ? "COMMIT" : "ROLLBACK"),
  };
}

/** Waits until `count` app connections are waiting for a lock. */
async function waitForBlockedCheckouts(db: Client, schema: TestSchema, count: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const { rows } = await db.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
          [schema.appName],
        );
        return rows[0].n;
      },
      { message: `${count} checkouts waiting for a lock`, timeout: 10_000, intervals: [20, 50, 100] },
    )
    .toBe(count);
}

const lockStock = (product: Product) => ["SELECT 1 FROM stock_levels WHERE product_id = $1 FOR UPDATE", [product.id]] as const;

async function expectNoInvariantViolations(db: Client): Promise<void> {
  for (const { id, rule, sql } of invariants) {
    const { rows } = await db.query(sql);
    expect(rows, `${id}: ${rule}`).toEqual([]);
  }
}

test.describe("Concurrency: overselling", () => {
  test("CC-01 two customers buying the last unit at the same moment: exactly one succeeds", async ({ db, app, schema, connect }) => {
    const product = await createProduct(db, { onHand: 1 });
    const buyers = [await customerWithCart(db, [[product, 1]]), await customerWithCart(db, [[product, 1]])];

    const gate = await holdLock(await connect(), ...lockStock(product));
    const checkouts = buyers.map(({ userId }) => app.placeOrder(userId, checkoutInput(app)));
    await waitForBlockedCheckouts(db, schema, 2);
    await gate.release();

    const codes = (await Promise.all(checkouts)).map((r) => (r.ok ? "ok" : r.code)).sort();
    expect(codes).toEqual(["insufficient_stock", "ok"]);
    expect(await stockOf(db, product.id)).toEqual({ onHand: 0, reserved: 0, available: 0 });
    const { rows } = await db.query(
      "SELECT count(*)::int AS movements, sum(quantity)::int AS sold FROM stock_movements WHERE product_id = $1",
      [product.id],
    );
    expect(rows[0]).toEqual({ movements: 1, sold: -1 });
  });

  test("CC-02 eight customers competing for three units: exactly three orders are paid", async ({ db, app, schema, connect }) => {
    const product = await createProduct(db, { onHand: 3 });
    const buyers = [];
    for (let i = 0; i < 8; i++) buyers.push(await customerWithCart(db, [[product, 1]]));

    const gate = await holdLock(await connect(), ...lockStock(product));
    const checkouts = buyers.map(({ userId }) => app.placeOrder(userId, checkoutInput(app)));
    await waitForBlockedCheckouts(db, schema, 8);
    await gate.release();

    const results = await Promise.all(checkouts);
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok && r.code === "insufficient_stock")).toHaveLength(5);
    expect(await stockOf(db, product.id)).toEqual({ onHand: 0, reserved: 0, available: 0 });
    const { rows } = await db.query(
      "SELECT count(*)::int AS paid FROM orders o JOIN order_items i ON i.order_id = o.id WHERE i.product_id = $1 AND o.status = 'paid'",
      [product.id],
    );
    expect(rows[0].paid).toBe(3);
    await expectNoInvariantViolations(db);
  });

  test("CC-03 a stock change committed while checkout waits is re-read, never overwritten", async ({ db, app, schema, connect }) => {
    // The admin session changes stock while holding the lock; checkout must see the committed value.
    const scenarios = [
      { name: "sold out elsewhere", change: "quantity_on_hand = 0", commit: true, expected: "insufficient_stock", onHand: 0 },
      { name: "restocked (+5)", change: "quantity_on_hand = quantity_on_hand + 5", commit: true, expected: "ok", onHand: 5 },
      { name: "change rolled back", change: "quantity_on_hand = 0", commit: false, expected: "ok", onHand: 0 },
    ];
    for (const { name, change, commit, expected, onHand } of scenarios) {
      await test.step(name, async () => {
        const product = await createProduct(db, { onHand: 1 });
        const { userId } = await customerWithCart(db, [[product, 1]]);

        const admin = await connect();
        const gate = await holdLock(admin, `UPDATE stock_levels SET ${change} WHERE product_id = $1`, [product.id]);
        const checkout = app.placeOrder(userId, checkoutInput(app));
        await waitForBlockedCheckouts(db, schema, 1);
        await gate.release(commit);

        const result = await checkout;
        expect(result.ok ? "ok" : result.code).toBe(expected);
        expect((await stockOf(db, product.id)).onHand).toBe(onHand);
      });
    }
  });
});

test.describe("Concurrency: double submit", () => {
  async function doubleSubmit({ db, app, schema, connect }: { db: Client; app: App; schema: TestSchema; connect: () => Promise<Client> }) {
    const product = await createProduct(db, { onHand: 5 });
    const { userId, cartId } = await customerWithCart(db, [[product, 1]]);
    const input = checkoutInput(app);

    // Both requests pass the idempotency pre-check before either has written its order.
    const gate = await holdLock(await connect(), "SELECT 1 FROM carts WHERE id = $1 FOR UPDATE", [cartId]);
    const submits = [app.placeOrder(userId, input), app.placeOrder(userId, input)];
    await waitForBlockedCheckouts(db, schema, 2);
    await gate.release();
    return { userId, product, results: await Promise.all(submits) };
  }

  test("CC-04 the same checkout submitted twice at once creates one order, one payment and one deduction", async ({ db, app, schema, connect }) => {
    const { userId, product } = await doubleSubmit({ db, app, schema, connect });
    expect(await footprint(db, userId)).toEqual({ orders: 1, items: 1, payments: 1, history: 2, movements: 1 });
    expect((await stockOf(db, product.id)).onHand).toBe(4);
  });

  test("CC-05 both responses of a double submit point to the same paid order", async ({ db, app, schema, connect }) => {
    test.fail(true, "Known issue DEF-DB-05: the second request waits for the cart lock, then finds the cart converted and answers cart_empty");
    const { results } = await doubleSubmit({ db, app, schema, connect });
    const [first] = results.filter((r) => r.ok);
    expect(results).toEqual([first, first]);
  });
});

test.describe("Concurrency: locking order", () => {
  test("CC-06 carts with the same products in opposite order check out together without a deadlock", async ({ db, app }) => {
    for (let round = 1; round <= 10; round++) {
      const a = await createProduct(db, { onHand: 10 });
      const b = await createProduct(db, { onHand: 10 });
      const ab = await customerWithCart(db, [[a, 1], [b, 1]]);
      const ba = await customerWithCart(db, [[b, 1], [a, 1]]);

      const results = await Promise.all([ab, ba].map(({ userId }) => app.placeOrder(userId, checkoutInput(app))));

      expect(results.map((r) => r.ok), `round ${round}`).toEqual([true, true]);
      expect([(await stockOf(db, a.id)).onHand, (await stockOf(db, b.id)).onHand]).toEqual([8, 8]);
    }
  });

  test("CC-07 control: locking the same stock rows in opposite order does deadlock, so CC-06 is meaningful", async ({ db, connect }) => {
    const a = await createProduct(db);
    const b = await createProduct(db);
    const [s1, s2] = [await connect(), await connect()];
    const lock = (session: Client, product: Product) =>
      session.query("SELECT 1 FROM stock_levels WHERE product_id = $1 FOR UPDATE", [product.id]);

    await s1.query("BEGIN");
    await s2.query("BEGIN");
    await lock(s1, a);
    await lock(s2, b);
    const outcomes = await Promise.allSettled([lock(s1, b), lock(s2, a)]);
    await s1.query("ROLLBACK");
    await s2.query("ROLLBACK");

    const errors = outcomes.flatMap((o) => (o.status === "rejected" ? [(o.reason as { code?: string }).code] : []));
    expect(errors).toEqual([SQLSTATE.deadlockDetected]);
  });
});
