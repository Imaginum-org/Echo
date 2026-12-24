import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Db } from "./client";

function key(): Buffer {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("APP_SECRET must be set to a long random string (see .env.example).");
  }
  return createHash("sha256").update(secret).digest();
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

export function decrypt(sealed: string): string {
  const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64"));
  if (!iv || !tag || !data) throw new Error("Malformed secret");
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Stores a secret encrypted with APP_SECRET, for tokens that come from an OAuth sign-in. */
export async function setSecret(db: Db, name: string, value: unknown): Promise<void> {
  const sealed = encrypt(JSON.stringify(value));
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [`secret:${name}`, JSON.stringify(sealed)],
  );
}

export async function getSecret<T>(db: Db, name: string): Promise<T | undefined> {
  const { rows } = await db.query<{ value: string }>("SELECT value FROM settings WHERE key = $1", [`secret:${name}`]);
  const sealed = rows[0]?.value;
  return sealed ? (JSON.parse(decrypt(sealed)) as T) : undefined;
}
