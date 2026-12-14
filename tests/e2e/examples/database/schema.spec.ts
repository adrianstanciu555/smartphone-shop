import { randomUUID } from "node:crypto";
import { expect, inRollback, test } from "./support/fixtures";

/** Structure tests: the migration builds the objects the Checkout & Orders module relies on. */
const MODULE_TABLES = ["orders", "order_items", "payments", "order_status_history", "stock_levels", "stock_movements", "stock_reservations"];

test.describe("Schema: Checkout & Orders", () => {
  test("SCH-01 schema.sql applies cleanly to an empty schema and creates every object", async ({ db, schema }) => {
    const { rows } = await db.query(
      `SELECT (SELECT count(*)::int FROM pg_tables WHERE schemaname = $1) AS tables,
              (SELECT count(*)::int FROM pg_views WHERE schemaname = $1) AS views,
              (SELECT count(*)::int FROM pg_type WHERE typnamespace = $1::regnamespace AND typtype = 'e') AS enums`,
      [schema.name],
    );
    expect(rows[0]).toEqual({ tables: 28, views: 1, enums: 16 });
  });

  test("SCH-02 module columns have the expected types and nullability", async ({ db, schema }) => {
    const expected: [string, string, string, "YES" | "NO"][] = [
      ["orders", "id", "uuid", "NO"],
      ["orders", "order_number", "bigint", "NO"],
      ["orders", "user_id", "uuid", "NO"],
      ["orders", "cart_id", "uuid", "YES"],
      ["orders", "idempotency_key", "uuid", "NO"],
      ["orders", "status", "order_status", "NO"],
      ["orders", "delivery_method", "delivery_method", "NO"],
      ["orders", "shipping_address", "jsonb", "NO"],
      ["orders", "currency", "character", "NO"],
      ["orders", "paid_at", "timestamp with time zone", "YES"],
      ["order_items", "product_name", "text", "NO"],
      ["order_items", "sku", "text", "NO"],
      ["order_items", "quantity", "integer", "NO"],
      ["payments", "provider_payment_intent", "text", "NO"],
      ["payments", "status", "payment_status", "NO"],
      ["payments", "failure_code", "text", "YES"],
      ["order_status_history", "from_status", "order_status", "YES"],
      ["order_status_history", "to_status", "order_status", "NO"],
      ["stock_movements", "type", "stock_move_type", "NO"],
      ["stock_movements", "reference", "text", "YES"],
    ];
    const { rows } = await db.query(
      `SELECT table_name || '.' || column_name AS col,
              CASE WHEN data_type = 'USER-DEFINED' THEN udt_name ELSE data_type END AS type, is_nullable
       FROM information_schema.columns WHERE table_schema = $1 AND table_name = ANY($2)`,
      [schema.name, MODULE_TABLES],
    );
    const actual = new Map(rows.map((r) => [r.col, [r.type, r.is_nullable]]));
    for (const [table, column, type, nullable] of expected) {
      expect(actual.get(`${table}.${column}`), `${table}.${column}`).toEqual([type, nullable]);
    }
  });

  test("SCH-03 checkout money columns are numeric(10,2), and no column uses a floating-point or money type", async ({ db, schema }) => {
    const { rows } = await db.query(
      `SELECT table_name || '.' || column_name AS col, data_type, numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_schema = $1
         AND (table_name, column_name) IN (('orders','subtotal'), ('orders','tax_total'), ('orders','discount_total'),
              ('orders','shipping_total'), ('orders','total'), ('order_items','unit_price'), ('order_items','line_total'),
              ('payments','amount'), ('products','price'))`,
      [schema.name],
    );
    expect(rows).toHaveLength(9);
    for (const r of rows) expect([r.data_type, r.numeric_precision, r.numeric_scale], r.col).toEqual(["numeric", 10, 2]);

    const inexact = await db.query(
      `SELECT table_name || '.' || column_name AS col FROM information_schema.columns
       WHERE table_schema = $1 AND data_type IN ('real', 'double precision', 'money')`,
      [schema.name],
    );
    expect(inexact.rows).toEqual([]);
  });

  test("SCH-04 keys, unique constraints and foreign-key delete rules match the design", async ({ db, schema }) => {
    const { rows } = await db.query(
      `SELECT conname, contype::text || trim(confdeltype::text) AS kind FROM pg_constraint
       WHERE connamespace = $1::regnamespace AND contype IN ('p', 'u', 'f')`,
      [schema.name],
    );
    const actual = Object.fromEntries(rows.map((r) => [r.conname, r.kind]));
    // p = primary key, u = unique, f = foreign key; delete rule a = NO ACTION, c = CASCADE.
    expect(actual).toMatchObject({
      orders_pkey: "p",
      orders_order_number_key: "u",
      orders_cart_id_key: "u", // one order per cart
      orders_user_id_idempotency_key_key: "u", // checkout idempotency
      payments_provider_payment_intent_key: "u",
      order_items_order_id_product_id_key: "u",
      orders_user_id_fkey: "fa", // a customer with orders cannot be hard-deleted
      orders_cart_id_fkey: "fa",
      order_items_order_id_fkey: "fc",
      order_items_product_id_fkey: "fa",
      order_status_history_order_id_fkey: "fc",
      stock_reservations_order_id_fkey: "fc",
      payments_order_id_fkey: "fa",
      stock_levels_product_id_fkey: "fc",
      stock_movements_product_id_fkey: "fa",
    });
  });

  test("SCH-05 indexes used by checkout and order history exist with the right columns", async ({ db, schema }) => {
    const { rows } = await db.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = ANY($2)", [
      schema.name,
      MODULE_TABLES,
    ]);
    const defs = new Map(rows.map((r) => [r.indexname, r.indexdef as string]));
    const expected = {
      idx_orders_user: "(user_id, created_at DESC)",
      idx_orders_status: "(status)",
      orders_user_id_idempotency_key_key: "(user_id, idempotency_key)",
      idx_payments_order: "(order_id)",
      idx_order_status_history_order: "(order_id, created_at)",
      idx_stock_movements_product: "(product_id, created_at DESC)",
      idx_reservations_expiry: "WHERE (status = 'active'::reservation_status)",
    };
    for (const [name, fragment] of Object.entries(expected)) expect(defs.get(name), name).toContain(fragment);
  });

  test("SCH-06 the idempotency lookup is served by an index on user_id", async ({ db }) => {
    const plan = await inRollback(db, async () => {
      // The test tables are tiny, so the planner prefers a Seq Scan; disabling it shows an index is usable.
      await db.query("SET LOCAL enable_seqscan = off");
      const { rows } = await db.query("EXPLAIN (FORMAT JSON) SELECT id, status FROM orders WHERE user_id = $1 AND idempotency_key = $2", [
        randomUUID(),
        randomUUID(),
      ]);
      return rows[0]["QUERY PLAN"][0].Plan;
    });
    // Either the unique (user_id, idempotency_key) index or idx_orders_user (user_id, created_at DESC) is a valid choice.
    expect(plan["Node Type"]).toMatch(/Index/);
    expect(["orders_user_id_idempotency_key_key", "idx_orders_user"]).toContain(plan["Index Name"]);
  });

  test("SCH-07 order numbers come from order_number_seq starting at 100000", async ({ db, schema }) => {
    const { rows } = await db.query(
      `SELECT s.start_value::bigint AS start, c.column_default
       FROM information_schema.sequences s, information_schema.columns c
       WHERE s.sequence_schema = $1 AND s.sequence_name = 'order_number_seq'
         AND c.table_schema = $1 AND c.table_name = 'orders' AND c.column_name = 'order_number'`,
      [schema.name],
    );
    expect(rows[0].start).toBe("100000");
    expect(rows[0].column_default).toContain("nextval('order_number_seq'::regclass)");
  });

  test("SCH-08 stock_levels.quantity_available is a stored generated column (on_hand - reserved)", async ({ db, schema }) => {
    const { rows } = await db.query(
      `SELECT is_generated, generation_expression FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'stock_levels' AND column_name = 'quantity_available'`,
      [schema.name],
    );
    expect(rows[0]).toEqual({ is_generated: "ALWAYS", generation_expression: "(quantity_on_hand - quantity_reserved)" });
  });

  test("SCH-09 BEFORE UPDATE updated_at triggers exist on orders, payments and stock_levels", async ({ db, schema }) => {
    const { rows } = await db.query(
      `SELECT event_object_table AS tbl FROM information_schema.triggers
       WHERE trigger_schema = $1 AND action_timing = 'BEFORE' AND event_manipulation = 'UPDATE'
         AND action_statement = 'EXECUTE FUNCTION set_updated_at()'`,
      [schema.name],
    );
    expect(rows.map((r) => r.tbl)).toEqual(expect.arrayContaining(["orders", "payments", "stock_levels"]));
  });

  test("SCH-10 status enums contain exactly the documented values", async ({ db, schema }) => {
    const { rows } = await db.query(
      `SELECT t.typname, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
       FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
       WHERE t.typnamespace = $1::regnamespace AND t.typname IN ('order_status', 'payment_status', 'delivery_method')
       GROUP BY t.typname`,
      [schema.name],
    );
    expect(Object.fromEntries(rows.map((r) => [r.typname, r.labels]))).toEqual({
      delivery_method: ["standard", "express"],
      order_status: ["pending", "paid", "processing", "shipped", "delivered", "cancelled", "return_requested", "returned", "refunded", "payment_failed"],
      payment_status: ["pending", "requires_action", "succeeded", "failed", "cancelled", "refunded", "partially_refunded"],
    });
  });
});
