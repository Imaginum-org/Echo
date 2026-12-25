"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { addEmailContact, deleteContactData, importContacts, parseContactsCsv, unsubscribeByOwner } from "@mkt/core";
import { CONSENT_CHANNELS, updateContact, type ConsentChannel } from "@mkt/db";
import { db } from "@/lib/server";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, params: Record<string, string>) => redirect(`${path}?${new URLSearchParams(params).toString()}`);
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const tags = (s: string) =>
  [...new Set(s.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20).map((t) => t.slice(0, 40));

export async function addContactAction(f: FormData) {
  let msg: Record<string, string>;
  try {
    const res = await addEmailContact(db(), {
      name: str(f, "name"),
      email: str(f, "email"),
      tags: tags(str(f, "tags")),
      evidence: str(f, "evidence"),
    });
    msg =
      res.result === "added"
        ? { saved: `Added ${res.contact.email}. They'll get the next newsletter.` }
        : res.result === "updated"
          ? { saved: `${res.contact.email} was already a contact; their email consent is recorded now.` }
          : res.result === "already_subscribed"
            ? { saved: "That address is already subscribed. Nothing changed." }
            : {
                error:
                  res.result === "unsubscribed"
                    ? "That person unsubscribed earlier. Only they can subscribe again, through your sign-up form or a bot."
                    : "That address is on the do-not-mail list (it unsubscribed or was deleted). Only the person can subscribe again, through your sign-up form.",
              };
  } catch (err) {
    msg = { error: message(err) };
  }
  revalidatePath("/contacts");
  back("/contacts", msg);
}

export async function importContactsAction(f: FormData) {
  let msg: Record<string, string>;
  try {
    if (f.get("agreed") !== "on") throw new Error("Tick the box to confirm these people agreed to get email from you.");
    const file = f.get("file");
    const text = file instanceof File && file.size ? await file.text() : str(f, "csv");
    if (!text.trim()) throw new Error("Choose a CSV file, or paste the rows.");
    if (text.length > 5_000_000) throw new Error("That file is too big. Import at most 10,000 rows at a time.");
    const parsed = parseContactsCsv(text);
    const res = await importContacts(db(), parsed.rows, str(f, "evidence"));
    const problems = [...parsed.errors, ...res.errors].sort((a, b) => a.line - b.line);
    const parts = [
      `Imported ${res.added} new contact(s)`,
      res.updated && `recorded consent for ${res.updated} existing contact(s)`,
      res.alreadySubscribed && `${res.alreadySubscribed} were already subscribed`,
      res.refused && `skipped ${res.refused} who unsubscribed earlier or are on the do-not-mail list`,
      problems.length && `skipped ${problems.length} row(s): ${problems.slice(0, 5).map((p) => `line ${p.line}: ${p.message}`).join("; ")}${problems.length > 5 ? "; …" : ""}`,
    ].filter(Boolean);
    msg = res.added || res.updated ? { saved: `${parts.join(", ")}.` } : { error: `${parts.join(", ")}.` };
  } catch (err) {
    msg = { error: message(err) };
  }
  revalidatePath("/contacts");
  back("/contacts", msg);
}

export async function unsubscribeContactAction(f: FormData) {
  const id = str(f, "id");
  const channel = str(f, "channel") as ConsentChannel;
  let msg: Record<string, string>;
  try {
    if (!CONSENT_CHANNELS.includes(channel)) throw new Error("Unknown channel");
    if (!(await unsubscribeByOwner(db(), id, channel, str(f, "note")))) throw new Error("That contact no longer exists.");
    msg = { saved: channel === "email" ? "Unsubscribed. Their address is on the do-not-mail list now." : "Unsubscribed." };
  } catch (err) {
    msg = { error: message(err) };
  }
  revalidatePath(`/contacts/${id}`);
  back(`/contacts/${id}`, msg);
}

export async function updateContactAction(f: FormData) {
  const id = str(f, "id");
  await updateContact(db(), id, { name: str(f, "name").slice(0, 200), tags: tags(str(f, "tags")) });
  revalidatePath(`/contacts/${id}`);
  back(`/contacts/${id}`, { saved: "Saved." });
}

export async function deleteContactAction(f: FormData) {
  const id = str(f, "id");
  if (f.get("confirm") !== "on") back(`/contacts/${id}`, { error: "Tick the box to confirm the deletion." });
  await deleteContactData(db(), id);
  revalidatePath("/contacts");
  back("/contacts", { saved: "Deleted. Their details are gone; a hash of their email stays on the do-not-mail list so they never get mail again." });
}
