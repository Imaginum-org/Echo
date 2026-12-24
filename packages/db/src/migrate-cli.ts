import { closeDb, getDb } from "./client";
import { migrate } from "./migrate";

const applied = await migrate(getDb());
console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
await closeDb();
