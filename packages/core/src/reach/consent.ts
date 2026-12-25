import {
  deleteContact,
  findContactByDiscord,
  findContactByEmail,
  findContactByTelegram,
  getConsent,
  getContact,
  insertContact,
  isSuppressed,
  isValidEmail,
  normalizeEmail,
  suppressEmail,
  unsuppressEmail,
  updateContact,
  writeConsent,
  type ConsentChannel,
  type Contact,
  type Db,
} from "@mkt/db";

/**
 * The consent rules, in one place:
 * 1. Nobody gets email without a confirmed ("subscribed") email consent.
 * 2. Unsubscribe wins. Once someone unsubscribes, only their own new opt-in (a bot command or a
 *    confirmed sign-up) subscribes them again. You can't re-add them by hand or by import.
 * 3. An unsubscribed or deleted address goes on the suppression list (a hash, no personal data)
 *    and never gets newsletter mail while it's there.
 */

/** True only when this contact may get newsletter email right now. */
export async function canEmail(db: Db, contact: Pick<Contact, "id" | "email"> | null): Promise<boolean> {
  if (!contact?.email) return false;
  const consent = await getConsent(db, contact.id, "email");
  if (consent?.status !== "subscribed") return false;
  return !(await isSuppressed(db, contact.email));
}

// ── Opt-ins by the person themselves ───────────────────────────────────────

export interface ChatOptIn {
  userId: string;
  name: string;
  /** Telegram only: the private chat to message. */
  chatId?: string;
  evidence: string;
}

export interface OptInResult {
  contact: Contact;
  /** False when they were already in that state, so nothing changed. */
  changed: boolean;
}

/** Records that someone sent /subscribe to the Telegram bot in a private chat. */
export async function subscribeTelegram(db: Db, o: ChatOptIn): Promise<OptInResult> {
  let contact = await findContactByTelegram(db, o.userId);
  if (!contact) {
    contact = await insertContact(db, { name: o.name, telegramUserId: o.userId, telegramChatId: o.chatId, source: "telegram" });
  } else if (o.chatId && contact.telegram_chat_id !== o.chatId) {
    contact = (await updateContact(db, contact.id, { telegram_chat_id: o.chatId })) ?? contact;
  }
  return setChannel(db, contact, "telegram", "subscribed", "telegram", o.evidence);
}

export async function unsubscribeTelegram(db: Db, userId: string, evidence: string): Promise<OptInResult | null> {
  const contact = await findContactByTelegram(db, userId);
  if (!contact) return null;
  return setChannel(db, contact, "telegram", "unsubscribed", "telegram", evidence);
}

/** Records that someone used /subscribe with the Discord bot. */
export async function subscribeDiscord(db: Db, o: ChatOptIn): Promise<OptInResult> {
  const contact =
    (await findContactByDiscord(db, o.userId)) ?? (await insertContact(db, { name: o.name, discordUserId: o.userId, source: "discord" }));
  return setChannel(db, contact, "discord", "subscribed", "discord", o.evidence);
}

export async function unsubscribeDiscord(db: Db, userId: string, evidence: string): Promise<OptInResult | null> {
  const contact = await findContactByDiscord(db, userId);
  if (!contact) return null;
  return setChannel(db, contact, "discord", "unsubscribed", "discord", evidence);
}

async function setChannel(
  db: Db,
  contact: Contact,
  channel: ConsentChannel,
  status: "subscribed" | "unsubscribed",
  source: string,
  evidence: string,
): Promise<OptInResult> {
  const current = await getConsent(db, contact.id, channel);
  if (current?.status === status) return { contact, changed: false };
  await writeConsent(db, { contactId: contact.id, channel, status, source, evidence });
  return { contact, changed: true };
}

/** How soon the same address can be sent another confirmation email. */
export const CONFIRM_RESEND_MS = 15 * 60_000;

export type SignupResult =
  | { action: "send_confirmation"; contact: Contact }
  /** Already confirmed, or a confirmation went out moments ago: send nothing, show the same page. */
  | { action: "nothing"; contact: Contact; why: "already_subscribed" | "recently_sent" };

/**
 * Step one of double opt-in, from the public sign-up form: records a pending consent. The caller
 * then emails the confirmation link. Nobody gets the newsletter until they click it.
 */
export async function requestEmailSignup(
  db: Db,
  s: { name: string; email: string; ipHash?: string; evidence: string },
  now = new Date(),
): Promise<SignupResult> {
  if (!isValidEmail(s.email)) throw new Error("That doesn't look like an email address.");
  const email = normalizeEmail(s.email);
  let contact = await findContactByEmail(db, email);
  if (!contact) contact = await insertContact(db, { name: s.name, email, source: "form" });
  else if (!contact.name && s.name.trim()) contact = (await updateContact(db, contact.id, { name: s.name.trim().slice(0, 200) })) ?? contact;
  const consent = await getConsent(db, contact.id, "email");
  if (consent?.status === "subscribed" && !(await isSuppressed(db, email))) {
    return { action: "nothing", contact, why: "already_subscribed" };
  }
  if (consent?.status === "pending" && consent.confirm_sent_at && now.getTime() - new Date(consent.confirm_sent_at).getTime() < CONFIRM_RESEND_MS) {
    return { action: "nothing", contact, why: "recently_sent" };
  }
  await writeConsent(db, { contactId: contact.id, channel: "email", status: "pending", source: "form", evidence: s.evidence, ipHash: s.ipHash });
  return { action: "send_confirmation", contact };
}

export type ConfirmResult = "confirmed" | "already_subscribed" | "not_pending" | "unknown";

/** Step two of double opt-in: the person clicked the link in the confirmation email. */
export async function confirmEmailSignup(db: Db, contactId: string, s: { ipHash?: string; evidence?: string } = {}): Promise<ConfirmResult> {
  const contact = await getContact(db, contactId);
  if (!contact?.email) return "unknown";
  const consent = await getConsent(db, contact.id, "email");
  if (consent?.status === "subscribed") return "already_subscribed";
  // Unsubscribe wins: a confirm link from before an unsubscribe does nothing.
  if (consent?.status !== "pending") return "not_pending";
  await writeConsent(db, {
    contactId: contact.id,
    channel: "email",
    status: "subscribed",
    source: "form",
    evidence: s.evidence ?? "Sign-up form, double opt-in confirmed",
    ipHash: s.ipHash,
  });
  // They opted in again themselves, so an earlier unsubscribe no longer applies.
  await unsuppressEmail(db, contact.email);
  return "confirmed";
}

export type UnsubscribeResult = "unsubscribed" | "already_unsubscribed" | "unknown";

/** Unsubscribes an email contact (from a link, a one-click header or the dashboard) and suppresses the address. */
export async function unsubscribeEmail(
  db: Db,
  contactId: string,
  s: { source: string; evidence: string; ipHash?: string },
): Promise<UnsubscribeResult> {
  const contact = await getContact(db, contactId);
  if (!contact) return "unknown";
  const consent = await getConsent(db, contact.id, "email");
  if (contact.email) await suppressEmail(db, contact.email, "unsubscribed");
  if (consent?.status === "unsubscribed") return "already_unsubscribed";
  if (!consent && !contact.email) return "unknown";
  await writeConsent(db, { contactId: contact.id, channel: "email", status: "unsubscribed", source: s.source, evidence: s.evidence, ipHash: s.ipHash });
  return "unsubscribed";
}

/** Unsubscribes a contact from one channel on your instruction (the dashboard's Unsubscribe button). */
export async function unsubscribeByOwner(db: Db, contactId: string, channel: ConsentChannel, note = ""): Promise<boolean> {
  const evidence = `Unsubscribed by you on the dashboard${note ? `: ${note}` : ""}`;
  if (channel === "email") return (await unsubscribeEmail(db, contactId, { source: "dashboard", evidence })) !== "unknown";
  const contact = await getContact(db, contactId);
  if (!contact) return false;
  await setChannel(db, contact, channel, "unsubscribed", "dashboard", evidence);
  return true;
}

// ── Contacts you add ───────────────────────────────────────────────────────

export type AddResult =
  | { result: "added" | "updated"; contact: Contact }
  | { result: "already_subscribed" | "unsubscribed" | "suppressed"; contact?: Contact };

/**
 * Adds an email contact who told you they agreed (in person, on a call, on a paper form). You must
 * say how they agreed. Someone who unsubscribed, or whose address is suppressed, can't be re-added.
 */
export async function addEmailContact(
  db: Db,
  c: { name: string; email: string; tags?: string[]; evidence: string; source?: "manual" | "import" },
): Promise<AddResult> {
  const evidence = c.evidence.trim();
  if (!evidence) throw new Error("Say how they agreed to get email from you.");
  if (!isValidEmail(c.email)) throw new Error(`"${c.email}" doesn't look like an email address.`);
  const source = c.source ?? "manual";
  const email = normalizeEmail(c.email);
  if (await isSuppressed(db, email)) return { result: "suppressed", contact: (await findContactByEmail(db, email)) ?? undefined };
  const existing = await findContactByEmail(db, email);
  if (existing) {
    const consent = await getConsent(db, existing.id, "email");
    if (consent?.status === "unsubscribed") return { result: "unsubscribed", contact: existing };
    if (consent?.status === "subscribed") return { result: "already_subscribed", contact: existing };
    await writeConsent(db, { contactId: existing.id, channel: "email", status: "subscribed", source, evidence });
    return { result: "updated", contact: existing };
  }
  const contact = await insertContact(db, { name: c.name, email, tags: c.tags, source });
  await writeConsent(db, { contactId: contact.id, channel: "email", status: "subscribed", source, evidence });
  return { result: "added", contact };
}

export interface ImportRow {
  line: number;
  name: string;
  email: string;
  consentSource: string;
}

export interface ImportSummary {
  added: number;
  updated: number;
  alreadySubscribed: number;
  /** Unsubscribed earlier or on the suppression list: not imported. */
  refused: number;
  errors: { line: number; message: string }[];
}

/** Imports parsed CSV rows. Every row needs a consent note: its own, or the one you gave for the file. */
export async function importContacts(db: Db, rows: ImportRow[], fallbackEvidence: string): Promise<ImportSummary> {
  const out: ImportSummary = { added: 0, updated: 0, alreadySubscribed: 0, refused: 0, errors: [] };
  for (const row of rows) {
    const note = [row.consentSource.trim(), fallbackEvidence.trim()].filter(Boolean)[0] ?? "";
    try {
      const res = await addEmailContact(db, {
        name: row.name,
        email: row.email,
        evidence: note ? `Imported from CSV: ${note}` : "",
        source: "import",
      });
      if (res.result === "added") out.added++;
      else if (res.result === "updated") out.updated++;
      else if (res.result === "already_subscribed") out.alreadySubscribed++;
      else out.refused++;
    } catch (err) {
      out.errors.push({ line: row.line, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

/** Deletes a contact's personal data. Their email's hash stays on the suppression list. */
export async function deleteContactData(db: Db, contactId: string): Promise<boolean> {
  return deleteContact(db, contactId);
}
