import dotenv from "dotenv";
import path from "path";
import type { Application } from "express";
import { Pool } from "pg";

let initialized = false;
let cachedApp: Application;
let cachedPool: Pool;

const resolveTestDatabaseUrl = (): { adminUrl: string | undefined; testUrl: string; dbName: string } => {
  dotenv.config({ path: path.resolve(process.cwd(), ".env") });
  dotenv.config({ path: path.resolve(process.cwd(), ".env.test"), override: true });

  const explicitTestUrl = process.env.TEST_DATABASE_URL;
  const primaryUrl = process.env.DATABASE_URL;

  if (explicitTestUrl) {
    const parsed = new URL(explicitTestUrl);
    const dbName = parsed.pathname.replace(/^\//, "");
    if (!dbName || dbName === "neondb") {
      throw new Error("TEST_DATABASE_URL must point to a dedicated test database, not 'neondb'.");
    }
    return { adminUrl: primaryUrl, testUrl: explicitTestUrl, dbName };
  }

  if (!primaryUrl) {
    throw new Error("DATABASE_URL or TEST_DATABASE_URL must be set to run integration tests.");
  }

  const primaryParsed = new URL(primaryUrl);
  const testParsed = new URL(primaryUrl);
  const testDbName = "devpulse_test";
  testParsed.pathname = `/${testDbName}`;

  if (primaryParsed.pathname === testParsed.pathname) {
    throw new Error("Refusing to run integration tests against the primary database.");
  }

  return {
    adminUrl: primaryUrl,
    testUrl: testParsed.toString(),
    dbName: testDbName,
  };
};

const ensureTestDatabaseExists = async (adminUrl: string | undefined, dbName: string) => {
  if (!adminUrl) return;
  const adminPool = new Pool({ connectionString: adminUrl });
  try {
    const exists = await adminPool.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName],
    );
    if (exists.rowCount === 0) {
      await adminPool.query(`CREATE DATABASE "${dbName.replace(/"/g, "")}"`);
    }
  } finally {
    await adminPool.end();
  }
};

export const initTestEnv = async (): Promise<{ app: Application; pool: Pool }> => {
  if (!initialized) {
    const { adminUrl, testUrl, dbName } = resolveTestDatabaseUrl();
    await ensureTestDatabaseExists(adminUrl, dbName);

    // Must be set before dynamically importing src/config and src/app
    process.env.DATABASE_URL = testUrl;

    const [{ default: app }, { pool }, { default: createTable }] = await Promise.all([
      import("../../src/app"),
      import("../../src/config"),
      import("../../src/db/schema"),
    ]);

    const currentDbResult = await pool.query<{ db: string }>("SELECT current_database() AS db");
    if (currentDbResult.rows[0]?.db !== dbName) {
      throw new Error(`Expected test database '${dbName}', got '${currentDbResult.rows[0]?.db}'.`);
    }

    await createTable();

    cachedApp = app;
    cachedPool = pool;
    initialized = true;
  }

  return { app: cachedApp, pool: cachedPool };
};

export const resetTestDb = async () => {
  const { pool } = await initTestEnv();
  await pool.query("TRUNCATE TABLE issues, users RESTART IDENTITY CASCADE");
};

export const closeTestDb = async () => {
  if (!initialized) return;
  await cachedPool.query("TRUNCATE TABLE issues, users RESTART IDENTITY CASCADE");
  await cachedPool.end();
  initialized = false;
};
