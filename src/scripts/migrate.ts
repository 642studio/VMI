import { runMigrations } from "../infrastructure/db/migrator.js";
import { pool } from "../infrastructure/db/pool.js";

const main = async (): Promise<void> => {
  try {
    const applied = await runMigrations();
    if (applied.length === 0) {
      // eslint-disable-next-line no-console
      console.log("No new migrations.");
    } else {
      // eslint-disable-next-line no-console
      console.log(`Applied migrations: ${applied.join(", ")}`);
    }
  } finally {
    await pool.end();
  }
};

void main();
