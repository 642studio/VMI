import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { pool, withTransaction } from "./pool.js";

const MIGRATIONS_DIR = resolve(process.cwd(), "db", "migrations");

interface MigrationRow {
  id: string;
  executed_at: Date;
}

const ensureMigrationsTable = async (): Promise<void> => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      id text PRIMARY KEY,
      executed_at timestamptz NOT NULL DEFAULT now()
    )
  `);
};

const listMigrationFiles = async (): Promise<string[]> => {
  const files = await readdir(MIGRATIONS_DIR);

  return files
    .filter((file) => file.endsWith(".sql"))
    .sort((left, right) => left.localeCompare(right));
};

const executedMigrations = async (): Promise<Set<string>> => {
  const rows = await pool.query<MigrationRow>("SELECT id, executed_at FROM public.schema_migrations");
  return new Set(rows.rows.map((row) => row.id));
};

export const runMigrations = async (): Promise<string[]> => {
  await ensureMigrationsTable();
  const files = await listMigrationFiles();
  const done = await executedMigrations();
  const applied: string[] = [];

  for (const file of files) {
    if (done.has(file)) {
      continue;
    }

    const sql = await readFile(resolve(MIGRATIONS_DIR, file), "utf8");

    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query("INSERT INTO public.schema_migrations (id) VALUES ($1)", [file]);
    });

    applied.push(file);
  }

  return applied;
};
