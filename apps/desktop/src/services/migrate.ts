/** Creates or updates Echo's tables (packages/db/migrations) before the dashboard and worker start. */
import "../child";
import { closeDb, getDb } from "@mkt/db";
import { migrate } from "@mkt/db/migrate";

const applied = await migrate(getDb());
console.log(applied.length ? `[migrate] applied ${applied.join(", ")}` : "[migrate] the database is up to date");
await closeDb();
process.exit(0);
