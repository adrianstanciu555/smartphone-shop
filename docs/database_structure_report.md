# Database structure report

Generated through the Postgres MCP server (read-only queries) on 2026-12-14.

| Item | Value |
|---|---|
| Database | `smartphone_shop` (profile `shop`, `localhost:5432`) |
| Schema | `public` |
| Size | 11 MB |
| Tables | 28 |
| Views | 1 (`product_availability`) |
| Enum types | 16 |
| Extensions | `plpgsql` 1.0, `citext` 1.6, `pg_trgm` 1.6 |
| Triggers | 8 (all `BEFORE UPDATE`, call `set_updated_at()` on `updated_at`) |

## 1. Domains and tables

Row counts are exact counts at generation time.

### Identity and users

| Table | Rows | Columns | Notes |
|---|---|---|---|
| `users` | 130 | id, email (citext), password_hash, name, birthdate, phone, country, role, status, email_verified_at, failed_login_count, locked_until, last_login_at, deleted_at, created_at, updated_at | Unique email; role and status enums |
| `addresses` | 0 | id, user_id, recipient, phone, line1, line2, city, postal_code, country, is_default, created_at, updated_at | One default address per user (partial unique index) |
| `user_consents` | 0 | id, user_id, type, granted, version, created_at | |
| `refresh_tokens` | 0 | id, user_id, token_hash, expires_at, revoked_at, created_at | Unique token hash |
| `user_tokens` | 0 | id, user_id, type, token_hash, expires_at, used_at, created_at | Email verification and password reset |

### Catalog and stock

| Table | Rows | Columns | Notes |
|---|---|---|---|
| `brands` | 24 | id (int), name, slug | Unique name and slug |
| `products` | 100 | id, sku, name, description, brand_id, category, price, currency, tax_rate, rating, popularity, specs (jsonb), is_active, search_vector (generated tsvector), created_at, updated_at | Unique sku |
| `product_images` | 100 | id, product_id, url, alt_text, position | |
| `product_compatibility` | 0 | product_id, phone_model | PK (product_id, phone_model) |
| `price_history` | 0 | id, product_id, old_price, new_price, changed_by, changed_at | |
| `stock_levels` | 100 | product_id, quantity_on_hand, quantity_reserved, quantity_available (generated), low_stock_threshold, updated_at | PK is product_id (1:1 with products) |
| `stock_movements` | 10 | id, product_id, type, quantity, reason, reference, created_by, created_at | |
| `stock_reservations` | 0 | id, order_id, product_id, quantity, status, expires_at, created_at | Unique (order_id, product_id) |
| `low_stock_alerts` | 0 | id, product_id, quantity, threshold, created_at, resolved_at | |

### Cart and orders

| Table | Rows | Columns | Notes |
|---|---|---|---|
| `carts` | 96 | id, user_id, status, created_at, updated_at | One active cart per user |
| `cart_items` | 102 | cart_id, product_id, quantity, added_at | PK (cart_id, product_id) |
| `orders` | 20 | id, order_number, user_id, cart_id, idempotency_key, status, delivery_method, shipping_address (jsonb), subtotal, tax_total, discount_total, shipping_total, total, currency, paid_at, shipped_at, delivered_at, cancelled_at, created_at, updated_at | Unique order_number, cart_id, (user_id, idempotency_key) |
| `order_items` | 20 | id, order_id, product_id, product_name, sku, unit_price, tax_rate, quantity, line_total | Price snapshot; unique (order_id, product_id) |
| `order_status_history` | 40 | id, order_id, from_status, to_status, changed_by, note, created_at | |

### Payments, fulfilment, returns

| Table | Rows | Columns | Notes |
|---|---|---|---|
| `payments` | 20 | id, order_id, provider, provider_payment_intent, status, amount, currency, failure_code, created_at, updated_at | Unique payment intent |
| `payment_webhook_events` | 0 | id, provider_event_id, type, payload, received_at, processed_at, error | Unique provider event id (idempotent webhooks) |
| `refunds` | 0 | id, payment_id, order_id, return_id, provider_refund_id, amount, reason, status, created_by, created_at | |
| `shipments` | 0 | id, order_id, carrier, tracking_number, status, shipped_at, delivered_at, created_at, updated_at | Unique tracking number |
| `shipment_events` | 0 | id, shipment_id, status, description, location, occurred_at, created_at | |
| `returns` | 0 | id, order_id, status, reason, requested_at, handled_by, decision_note, handled_at | |
| `return_items` | 0 | return_id, order_item_id, quantity | PK (return_id, order_item_id) |

### Platform

| Table | Rows | Columns | Notes |
|---|---|---|---|
| `notifications` | 0 | id, user_id, channel, template, recipient, payload, status, attempts, error, sent_at, created_at | |
| `audit_log` | 0 | id, actor_id, action, entity_type, entity_id, details (jsonb), ip_address (inet), created_at | |

## 2. Relationships (foreign keys)

```mermaid
erDiagram
  users ||--o{ carts : has
  users ||--o{ orders : places
  users ||--o{ addresses : has
  carts ||--o{ cart_items : contains
  products ||--o{ cart_items : "in"
  brands ||--o{ products : makes
  products ||--|| stock_levels : "stock"
  products ||--o{ product_images : has
  orders ||--o{ order_items : contains
  products ||--o{ order_items : "sold as"
  orders ||--o{ payments : "paid by"
  orders ||--o{ shipments : ships
  orders ||--o{ returns : "may have"
  payments ||--o{ refunds : "refunded by"
  shipments ||--o{ shipment_events : tracks
```

Delete behaviour:

- **`ON DELETE CASCADE`:** `product_images`, `product_compatibility`, `price_history`, `stock_levels`, `low_stock_alerts` (from products); `carts`, `addresses`, `user_consents`, `refresh_tokens`, `user_tokens` (from users); `cart_items` (from carts); `order_items`, `order_status_history`, `stock_reservations` (from orders); `shipment_events` (from shipments); `return_items` (from returns).
- **`ON DELETE SET NULL`:** `notifications.user_id`, `audit_log.actor_id`.
- **No action (restrict):** `products` and `brands`, `cart_items` and `products`, `orders` and `users`/`carts`, `order_items` and `products`, `payments`/`shipments`/`returns`/`refunds` and `orders`, `stock_movements`/`stock_reservations` and `products`. Referenced rows cannot be deleted while these links exist.

## 3. Constraints worth knowing

| Table | Constraint |
|---|---|
| `products` | `price >= 0`, `rating` 0-5, `tax_rate` 0-5, `popularity >= 0` |
| `stock_levels` | `quantity_on_hand >= 0`, `quantity_reserved >= 0`, `quantity_reserved <= quantity_on_hand`, `low_stock_threshold >= 0`; `quantity_available` is generated (`on_hand - reserved`) |
| `stock_movements` | `quantity <> 0` |
| `cart_items` | `quantity > 0` |
| `orders` | `subtotal`, `tax_total`, `discount_total`, `shipping_total`, `total` all `>= 0` |
| `order_items` | `quantity > 0`, `unit_price >= 0`, `line_total >= 0`, `tax_rate` 0-5 |
| `refunds` | `amount > 0` |
| `users` | email length <= 254, name length <= 100, `failed_login_count >= 0` |

## 4. Indexes (non-primary, non-unique-constraint)

| Table | Index | Definition |
|---|---|---|
| `products` | `idx_products_brand`, `idx_products_category`, `idx_products_price` | btree |
| `products` | `idx_products_name_trgm` | GIN `gin_trgm_ops` on `name` (fast `ILIKE`) |
| `products` | `idx_products_search` | GIN on `search_vector` |
| `products` | `idx_products_specs` | GIN on `specs` |
| `product_images` | `idx_product_images_product` | `(product_id, position)` |
| `product_compatibility` | `idx_compat_model` | `phone_model` |
| `carts` | `uq_carts_active_user` | unique `(user_id)` where `status = 'active'` |
| `addresses` | `idx_addresses_user`, `uq_addresses_default` | unique `(user_id)` where `is_default` |
| `orders` | `idx_orders_status`, `idx_orders_user` | `status`; `(user_id, created_at DESC)` |
| `order_status_history` | `idx_order_status_history_order` | `(order_id, created_at)` |
| `payments`, `shipments`, `returns`, `refunds` | `idx_*_order` | `order_id` |
| `shipment_events` | `idx_shipment_events_shipment` | `(shipment_id, occurred_at)` |
| `stock_movements` | `idx_stock_movements_product` | `(product_id, created_at DESC)` |
| `stock_reservations` | `idx_reservations_expiry` | `expires_at` where `status = 'active'` |
| `low_stock_alerts` | `idx_low_stock_open` | `product_id` where `resolved_at IS NULL` |
| `price_history` | `idx_price_history_product` | `(product_id, changed_at DESC)` |
| `notifications` | `idx_notifications_queued`, `idx_notifications_user` | `created_at` where `status = 'queued'`; `user_id` |
| `audit_log` | `idx_audit_log_actor`, `idx_audit_log_entity` | `(actor_id, created_at DESC)`; `(entity_type, entity_id)` |
| `user_consents`, `user_tokens` | `idx_user_consents_user`, `idx_user_tokens_user` | `(user_id, type)` |
| `refresh_tokens` | `idx_refresh_tokens_user` | `user_id` |
| `users` | `idx_users_role` | `role` |

## 5. View

`product_availability (product_id, availability, is_available)`, a left join of `products` and `stock_levels`:

- `out_of_stock` when available is 0 or less, or there is no stock row
- `low_stock` when available is at or below `low_stock_threshold`
- `in_stock` otherwise

## 6. Enum types

| Enum | Values |
|---|---|
| `cart_status` | active, converted, abandoned |
| `consent_type` | terms, privacy, cookies, marketing |
| `delivery_method` | standard, express |
| `notification_channel` | email, sms |
| `notification_status` | queued, sent, failed |
| `order_status` | pending, paid, processing, shipped, delivered, cancelled, return_requested, returned, refunded, payment_failed |
| `payment_status` | pending, requires_action, succeeded, failed, cancelled, refunded, partially_refunded |
| `product_category` | smartphone, case, charger, cable, headphones, screen_protector |
| `refund_status` | pending, succeeded, failed |
| `reservation_status` | active, committed, released, expired |
| `return_status` | requested, approved, rejected, received, refunded |
| `shipment_status` | created, in_transit, out_for_delivery, delivered, failed |
| `stock_move_type` | restock, reserve, release, deduct, return, adjustment |
| `token_type` | email_verification, password_reset |
| `user_role` | customer, catalog_manager, support_agent, admin |
| `user_status` | unverified, active, locked, suspended, deleted |

## 7. Observations

- Data is concentrated in `users`, `products`, `stock_levels`, `product_images`, `carts`, `cart_items`, plus 20 orders with items and payments. Fulfilment, returns, refunds, notifications, audit and token tables are empty.
- `users` (130) and `carts` (96) exceed the product count, which fits test data created by the e2e suite.
- Orders keep a copy of name, sku, price and tax rate in `order_items`, so history survives product changes.
- Checkout idempotency is enforced in the schema: `orders(user_id, idempotency_key)` and `orders.cart_id` are unique.
- Stock integrity is enforced in the database: `quantity_reserved <= quantity_on_hand`, with `quantity_available` always derived.
- No SQL objects were modified while generating this report.
