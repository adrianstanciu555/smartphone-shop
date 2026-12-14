import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test as base, expect } from "@playwright/test";
import { Client } from "pg";

type OrdersModule = typeof import("../../../../../frontend/lib/orders");
type DbModule = typeof import("../../../../../frontend/lib/db");

/** The real checkout code from frontend/lib/orders.ts, connected to the worker's test schema. */
export type App = Pick<OrdersModule, "placeOrder" | "getOrder" | "TEST_CARDS">;

export type TestSchema = {
  name: string;
  /** Connection URL whose search_path is the test schema. */
  url: string;
  /** application_name of the app's pool connections, to find them in pg_stat_activity. */
  appName: string;
};

type WorkerFixtures = {
  /** Throwaway schema built from database/migrations/schema.sql; dropped when the worker ends. */
  schema: TestSchema;
  /** Session on the test schema for setup and assertions. */
  db: Client;
  app: App;
};

type TestFixtures = {
  /** Opens another session on the test schema (closed after the test), e.g. for lock tests. */
  connect: () => Promise<Client>;
};

const repoRoot = path.resolve(__dirname, "../../../../..");
const SCHEMA_PREFIX = "dbtest_";
const STALE_AFTER_SECONDS = 3600;

function baseUrl(): string {
  const url = process.env.DB_TEST_BASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Create frontend/.env.local or export DATABASE_URL.");
  // Remembered before the `app` fixture points DATABASE_URL at the test schema.
  process.env.DB_TEST_BASE_URL = url;
  return url;
}

// Schemas are named dbtest_<epoch>_<random>; ones left by a killed run are dropped by a later run once older than an hour.
async function dropStaleSchemas(client: Client): Promise<void> {
  const { rows } = await client.query<{ nspname: string }>("SELECT nspname FROM pg_namespace WHERE nspname LIKE $1", [
    `${SCHEMA_PREFIX}%`,
  ]);
  const cutoff = Math.floor(Date.now() / 1000) - STALE_AFTER_SECONDS;
  for (const { nspname } of rows) {
    const epoch = Number(nspname.split("_")[1]);
    if (!Number.isFinite(epoch) || epoch >= cutoff) continue;
    // Several workers start at once and may race for the same stale schema; losing the race is harmless.
    await client.query(`DROP SCHEMA IF EXISTS "${nspname}" CASCADE`).catch(() => undefined);
  }
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  schema: [
    async ({}, use) => {
      const admin = new Client({ connectionString: baseUrl() });
      await admin.connect();
      const name = `${SCHEMA_PREFIX}${Math.floor(Date.now() / 1000)}_${randomBytes(4).toString("hex")}`;
      try {
        await dropStaleSchemas(admin);
        await admin.query(`CREATE SCHEMA ${name}`);
        await admin.query(`SET search_path = ${name}, public`);
        await admin.query("SET client_min_messages = warning");
        await admin.query(readFileSync(path.join(repoRoot, "database/migrations/schema.sql"), "utf8"));

        const url = new URL(baseUrl());
        // Extensions (citext, pg_trgm) live in public, so it stays on the search_path.
        url.searchParams.set("options", `-c search_path=${name},public`);
        await use({ name, url: url.toString(), appName: `${name}_app` });
      } finally {
        await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
        await admin.end();
      }
    },
    { scope: "worker" },
  ],

  db: [
    async ({ schema }, use) => {
      const client = new Client({ connectionString: schema.url });
      await client.connect();
      await use(client);
      await client.end();
    },
    { scope: "worker" },
  ],

  app: [
    async ({ schema }, use) => {
      // frontend/lib/db.ts creates its pool from DATABASE_URL when it is first imported.
      const url = new URL(schema.url);
      url.searchParams.set("application_name", schema.appName);
      process.env.DATABASE_URL = url.toString();
      const orders: OrdersModule = await import("../../../../../frontend/lib/orders");
      const { pool }: DbModule = await import("../../../../../frontend/lib/db");
      await use(orders);
      await pool.end();
    },
    { scope: "worker" },
  ],

  connect: async ({ schema }, use) => {
    const clients: Client[] = [];
    await use(async () => {
      const client = new Client({ connectionString: schema.url });
      await client.connect();
      clients.push(client);
      return client;
    });
    for (const client of clients) await client.end().catch(() => {});
  },
});

export { expect };

/** URL of the application's real (public) schema in read-only mode, for the live-data audit. */
export function liveDataUrl(): string {
  const url = new URL(baseUrl());
  url.searchParams.set("options", "-c search_path=public -c default_transaction_read_only=on");
  return url.toString();
}

/** Runs `work` in a transaction that is always rolled back, so cases never see each other's rows. */
export async function inRollback<T>(db: Client, work: (db: Client) => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    return await work(db);
  } finally {
    await db.query("ROLLBACK");
  }
}

/** A failed statement aborts the transaction; a savepoint lets one case assert several failures. */
export async function savepoint<T>(db: Client, work: () => Promise<T>): Promise<T> {
  await db.query("SAVEPOINT case_step");
  try {
    return await work();
  } finally {
    await db.query("ROLLBACK TO SAVEPOINT case_step");
  }
}

export const SQLSTATE = {
  uniqueViolation: "23505",
  foreignKeyViolation: "23503",
  checkViolation: "23514",
  notNullViolation: "23502",
  invalidTextRepresentation: "22P02",
  numericOverflow: "22003",
  generatedAlways: "428C9",
  lockNotAvailable: "55P03",
  deadlockDetected: "40P01",
} as const;

type PgError = Error & { code?: string; constraint?: string };

/** Asserts that `promise` fails with the given SQLSTATE and, when given, the named constraint (or one of them). */
export async function expectPgError(promise: Promise<unknown>, code: string, constraint?: string | string[]): Promise<PgError> {
  const error = await promise.then(
    () => undefined,
    (e: PgError) => e,
  );
  expect(error, `expected SQLSTATE ${code}, but the statement succeeded`).toBeDefined();
  expect(error!.code, error!.message).toBe(code);
  if (typeof constraint === "string") expect(error!.constraint, error!.message).toBe(constraint);
  else if (constraint) expect(constraint, error!.message).toContain(error!.constraint);
  return error!;
}
