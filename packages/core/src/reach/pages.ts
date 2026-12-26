import type { NewsletterSettings } from "@mkt/db";
import { escapeHtml } from "./markdown";

/**
 * The public pages: the sign-up form and the short pages after confirming or unsubscribing.
 * Plain HTML with inline CSS, no scripts, no web fonts and nothing loaded from anywhere else.
 * One white sheet on a flat colour: pink for the form and good news, pale green for errors and goodbyes.
 */

const CSS = `
:root{--ground:#FFB3D1;--calm:#DDE8E2;--sheet:#FFFFFF;--field:#F3F7F4;--rule:#D5E0DA;--rule-strong:#6B867B;--ink:#0E3B2C;--muted:#4F6B60;--action:#0E3B2C;--on-action:#FFFFFF;--fault:#B3202E;--fault-soft:#FBE3E3;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--ground:#0A2A20;--calm:#0A2A20;--sheet:#123D2F;--field:#0A2A20;--rule:#265544;--rule-strong:#7FA193;--ink:#F3F7F4;--muted:#ADC6BA;--action:#FFB3D1;--on-action:#0E3B2C;--fault:#FFA8A1;--fault-soft:#4A2426}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 16px;
  font:17px/1.55 "Hanken Grotesk",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--ground)}
body.calm{background:var(--calm)}
main{width:100%;max-width:520px;background:var(--sheet);padding:36px 36px 32px}
.from{margin:0 0 14px;font-weight:700}
h1{font-size:clamp(34px,9vw,46px);line-height:1;letter-spacing:-.035em;font-weight:900;margin:0 0 14px;text-wrap:balance;overflow-wrap:anywhere}
p{margin:0 0 14px}
.lead{margin-bottom:24px}
form{display:grid;gap:16px}
label{font-size:15.5px;font-weight:650}
label .opt{font-weight:400;color:var(--muted)}
input[type=text],input[type=email]{font:inherit;font-size:17px;font-weight:400;color:var(--ink);background:var(--field);border:1px solid var(--rule-strong);border-radius:0;padding:11px 13px;width:100%;min-height:48px;margin-top:6px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
.check{display:flex;gap:12px;align-items:flex-start;font-weight:400;line-height:1.45}
.check input{width:22px;height:22px;margin:0;flex:none;accent-color:var(--action)}
button{font:inherit;font-weight:700;color:var(--on-action);background:var(--action);border:0;border-radius:0;min-height:52px;padding:10px 26px;cursor:pointer;justify-self:start}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.error{background:var(--fault-soft);padding:12px 16px;color:var(--fault);margin:0 0 18px}
.fine{font-size:14.5px;color:var(--muted);margin:22px 0 0}
a{color:var(--ink);text-underline-offset:3px}
footer{max-width:520px;margin-top:20px;font-size:14.5px;text-align:center;white-space:pre-line}
@media (max-width:480px){main{padding:26px 22px 24px}}
`;

export interface PageInput {
  brandName: string;
  title: string;
  /** Inner HTML (already escaped). */
  body: string;
  postalAddress?: string;
  /** Pink ground for the form and good news (the default); false gives the calm ground, for errors and endings. */
  signal?: boolean;
}

export function publicPage(p: PageInput): string {
  const brand = p.brandName.trim() || "Newsletter";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(p.title)} · ${escapeHtml(brand)}</title>
<style>${CSS}</style>
</head>
<body${p.signal === false ? ' class="calm"' : ""}>
<main>
${p.brandName.trim() ? `<p class="from">${escapeHtml(brand)}</p>` : ""}
<h1>${escapeHtml(p.title)}</h1>
${p.body}
</main>
${p.postalAddress?.trim() ? `<footer>${escapeHtml(brand)}\n${escapeHtml(p.postalAddress.trim())}</footer>` : ""}
</body>
</html>`;
}

export function cadenceText(ns: Pick<NewsletterSettings, "enabled" | "cadence">): string {
  if (!ns.enabled) return "An occasional email";
  return ns.cadence === "weekly" ? "One email a week" : ns.cadence === "fortnightly" ? "One email every two weeks" : "One email a month";
}

export interface SignupFormInput {
  brandName: string;
  newsletter: Pick<NewsletterSettings, "enabled" | "cadence" | "postalAddress">;
  stamp: string;
  error?: string;
  values?: { name?: string; email?: string };
}

export function signupPage(f: SignupFormInput): string {
  const brand = f.brandName.trim() || "our";
  const owner = f.brandName.trim() || "us";
  return publicPage({
    brandName: f.brandName,
    title: `Get ${f.brandName.trim() ? `${f.brandName.trim()}'s` : "the"} newsletter`,
    postalAddress: f.newsletter.postalAddress,
    body: `<p class="lead">${escapeHtml(cadenceText(f.newsletter))} with what we've been sharing. No tracking pixels, no tracked links. Unsubscribe with one click, any time.</p>
${f.error ? `<p class="error" role="alert">${escapeHtml(f.error)}</p>` : ""}
<form method="post" action="/subscribe">
<label>Name <span class="opt">(optional)</span><input type="text" name="name" autocomplete="name" maxlength="100" value="${escapeHtml(f.values?.name ?? "")}"></label>
<label>Email<input type="email" name="email" required autocomplete="email" maxlength="254" value="${escapeHtml(f.values?.email ?? "")}"></label>
<div class="hp" aria-hidden="true"><label>Leave this field empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<input type="hidden" name="t" value="${escapeHtml(f.stamp)}">
<label class="check"><input type="checkbox" name="consent" value="yes" required>Yes, email me ${escapeHtml(brand === "our" ? "the" : `${brand}'s`)} newsletter. I can unsubscribe at any time with the link in every email.</label>
<button type="submit">Subscribe</button>
</form>
<p class="fine">We'll email you a link to confirm. Nothing is sent until you click it. Your address is kept by ${escapeHtml(owner)} only for this newsletter and is never shared or sold.</p>`,
  });
}

export function messagePage(brandName: string, title: string, paragraphs: string[], opts: { signal?: boolean; postalAddress?: string; html?: string } = {}): string {
  return publicPage({
    brandName,
    title,
    signal: opts.signal,
    postalAddress: opts.postalAddress,
    body: paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("\n") + (opts.html ?? ""),
  });
}

export function unsubscribePage(brandName: string, maskedEmail: string, token: string, postalAddress?: string): string {
  return publicPage({
    brandName,
    title: "Unsubscribe",
    signal: false,
    postalAddress,
    body: `<p class="lead">Stop sending ${escapeHtml(brandName.trim() ? `${brandName.trim()}'s` : "the")} newsletter to ${escapeHtml(maskedEmail)}?</p>
<form method="post" action="/unsubscribe?token=${encodeURIComponent(token)}">
<button type="submit">Unsubscribe</button>
</form>`,
  });
}

/** "ann@example.com" becomes "a**@example.com", so the page confirms the address without showing it. */
export function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 1)}${"*".repeat(Math.max(2, Math.min(user.length - 1, 6)))}@${domain}`;
}
