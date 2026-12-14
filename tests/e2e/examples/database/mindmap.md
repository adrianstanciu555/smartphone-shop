# Database tests mindmap

Overview of the database tests for the Checkout & Orders module: the module, the isolation design, the six test levels, the findings and how to run them. Details are in the [README](README.md).

```mermaid
%%{init: {
  "theme": "base",
  "themeVariables": {
    "primaryColor": "#1e293b", "primaryTextColor": "#ffffff",
    "git0": "#1e293b", "gitBranchLabel0": "#ffffff",
    "cScale0": "#334155", "cScaleLabel0": "#ffffff",
    "cScale1": "#1d4ed8", "cScaleLabel1": "#ffffff",
    "cScale2": "#7e22ce", "cScaleLabel2": "#ffffff",
    "cScale3": "#047857", "cScaleLabel3": "#ffffff",
    "cScale4": "#b45309", "cScaleLabel4": "#ffffff",
    "cScale5": "#be123c", "cScaleLabel5": "#ffffff",
    "cScale6": "#0e7490", "cScaleLabel6": "#ffffff",
    "cScale7": "#4338ca", "cScaleLabel7": "#ffffff",
    "cScale8": "#9a3412", "cScaleLabel8": "#ffffff",
    "cScale9": "#15803d", "cScaleLabel9": "#ffffff",
    "cScale10": "#a21caf", "cScaleLabel10": "#ffffff",
    "cScale11": "#0369a1", "cScaleLabel11": "#ffffff"
  }
}}%%
mindmap
  root((Database tests - Checkout and Orders))
    Module under test
      orders, order_items, payments
      order_status_history
      stock_levels, stock_movements
      carts hand-off
      product_availability view
      Real placeOrder and getOrder
    Isolation
      One throwaway schema per worker
      Built from schema.sql
      search_path test schema, public
      Tests may commit like the app
      inRollback and savepoints
      Factories with unique rows
      Stale schemas dropped by a later run after 1 h
    1 Schema - 10
      28 tables, 16 enums, 1 view
      Column types and nullability
      Money as numeric 10,2, no float or money type
      Keys and delete rules
      Indexes and EXPLAIN
      Sequence, generated column, triggers
    2 Constraints - 24
      Boundary accepted, next rejected
      SQLSTATE and constraint name
      Idempotency and intent uniqueness
      Overselling guard
      Delete rules
      GAP-01..03 known gaps
    3 Defaults and triggers - 13
      Order and payment defaults
      Order numbers never reused
      updated_at triggers
      Availability view boundaries
    4 Checkout integration - 21
      Happy path writes one full set
      Delivery fee and VAT rounding
      Declined card and retry
      Idempotent replays
      Rejected before any write
      Fault injection rollback
      Snapshots, ownership, injection text
      No card numbers stored
    5 Concurrency - 7
      Gate lock plus pg_stat_activity
      Last unit: one winner
      8 buyers, 3 units
      Re-read, no lost update
      Double submit: one order
      No deadlock, plus control
    6 Integrity audit - 51
      16 invariants as SQL
      On real checkout data
      Negative control per rule
      Live data read-only, tag live
    Findings
      DEF-DB-01 total not tied to parts
      DEF-DB-02 two succeeded payments
      DEF-DB-03 no status transition guard
      DEF-DB-04 item without stock row dropped
      DEF-DB-05 double submit answers cart_empty
    Run
      cd tests/e2e
      npm run test:db
      126 passed, 5 of them expected failures
      Skip the live audit with grep-invert
      Stable over repeat-each 5
```
