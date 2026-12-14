/**
 * Data-integrity invariants of the Checkout & Orders module.
 * Each query returns the violating rows, so an empty result means the rule holds.
 * integrity-audit.spec.ts runs them on orders created by the real checkout and, read-only, on the live data.
 */
export type Invariant = { id: string; rule: string; sql: string };

export const invariants: Invariant[] = [
  {
    id: "INV-01",
    rule: "orders.subtotal equals the sum of its order_items.line_total",
    sql: `SELECT o.id FROM orders o
          WHERE o.subtotal <> (SELECT coalesce(sum(i.line_total), 0) FROM order_items i WHERE i.order_id = o.id)`,
  },
  {
    id: "INV-02",
    rule: "orders.total = subtotal - discount_total + shipping_total",
    sql: "SELECT id FROM orders WHERE total <> subtotal - discount_total + shipping_total",
  },
  {
    id: "INV-03",
    rule: "order_items.line_total = unit_price * quantity",
    sql: "SELECT id FROM order_items WHERE line_total <> unit_price * quantity",
  },
  {
    id: "INV-04",
    rule: "orders.tax_total = sum(round(line_total * tax_rate / (100 + tax_rate), 2)) (VAT included in the price)",
    sql: `SELECT o.id FROM orders o
          WHERE o.tax_total <> (SELECT coalesce(sum(round(i.line_total * i.tax_rate / (100 + i.tax_rate), 2)), 0)
                                FROM order_items i WHERE i.order_id = o.id)`,
  },
  {
    id: "INV-05",
    rule: "shipping_total: express 9.99; standard 0.00 from a 50.00 subtotal, else 4.99",
    sql: `SELECT id FROM orders
          WHERE shipping_total <> CASE WHEN delivery_method = 'express' THEN 9.99
                                       WHEN subtotal >= 50 THEN 0 ELSE 4.99 END`,
  },
  {
    id: "INV-06",
    rule: "payments.amount equals orders.total",
    sql: "SELECT p.id FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.amount <> o.total",
  },
  {
    id: "INV-07",
    rule: "every order has at least one item and exactly one payment",
    sql: `SELECT o.id FROM orders o
          WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id)
             OR (SELECT count(*) FROM payments p WHERE p.order_id = o.id) <> 1`,
  },
  {
    id: "INV-08",
    rule: "paid order: succeeded payment, paid_at set, linked to a converted cart of the same customer",
    sql: `SELECT o.id FROM orders o LEFT JOIN carts c ON c.id = o.cart_id
          WHERE o.status = 'paid'
            AND (o.paid_at IS NULL OR c.id IS NULL OR c.status <> 'converted' OR c.user_id <> o.user_id
                 OR NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'succeeded'))`,
  },
  {
    id: "INV-09",
    rule: "payment_failed order: failed payment with a failure_code, no paid_at, no cart link",
    sql: `SELECT o.id FROM orders o
          WHERE o.status = 'payment_failed'
            AND (o.paid_at IS NOT NULL OR o.cart_id IS NOT NULL
                 OR NOT EXISTS (SELECT 1 FROM payments p
                                WHERE p.order_id = o.id AND p.status = 'failed' AND p.failure_code IS NOT NULL))`,
  },
  {
    id: "INV-10",
    rule: "status history starts with NULL -> pending and its latest entry equals orders.status",
    // created_at is the transaction start time, so rows of one checkout tie; id breaks the tie.
    sql: `SELECT o.id FROM orders o
          WHERE NOT EXISTS (SELECT 1 FROM order_status_history h
                            WHERE h.order_id = o.id AND h.from_status IS NULL AND h.to_status = 'pending')
             OR o.status IS DISTINCT FROM (SELECT h.to_status FROM order_status_history h
                                           WHERE h.order_id = o.id ORDER BY h.created_at DESC, h.id DESC LIMIT 1)`,
  },
  {
    id: "INV-11",
    rule: "each paid order line has exactly one 'deduct' stock movement of -quantity",
    sql: `SELECT i.id FROM order_items i JOIN orders o ON o.id = i.order_id
          WHERE o.status = 'paid'
            AND (SELECT count(*) FROM stock_movements m
                 WHERE m.reference = o.id::text AND m.product_id = i.product_id
                   AND m.type = 'deduct' AND m.quantity = -i.quantity) <> 1`,
  },
  {
    id: "INV-12",
    rule: "no 'deduct' stock movement references an order that is not paid",
    sql: `SELECT m.id FROM stock_movements m JOIN orders o ON o.id::text = m.reference
          WHERE m.type = 'deduct' AND o.status <> 'paid'`,
  },
  {
    id: "INV-13",
    rule: "stock is never negative and reserved never exceeds on hand",
    sql: "SELECT product_id FROM stock_levels WHERE quantity_on_hand < 0 OR quantity_reserved > quantity_on_hand",
  },
  {
    id: "INV-14",
    rule: "shipping_address snapshot has all required keys",
    sql: `SELECT id FROM orders
          WHERE NOT (shipping_address ?& ARRAY['recipient', 'phone', 'line1', 'city', 'postalCode', 'country'])`,
  },
  {
    id: "INV-15",
    rule: "orders and their payments are in EUR",
    sql: `SELECT o.id FROM orders o
          WHERE o.currency <> 'EUR'
             OR EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.currency <> o.currency)`,
  },
  {
    id: "INV-16",
    rule: "a paid order contains exactly the products and quantities of the cart it converted",
    sql: `SELECT o.id FROM orders o
          WHERE o.status = 'paid'
            AND EXISTS (
              (SELECT product_id, quantity FROM cart_items WHERE cart_id = o.cart_id
               EXCEPT SELECT product_id, quantity FROM order_items WHERE order_id = o.id)
              UNION ALL
              (SELECT product_id, quantity FROM order_items WHERE order_id = o.id
               EXCEPT SELECT product_id, quantity FROM cart_items WHERE cart_id = o.cart_id))`,
  },
];
