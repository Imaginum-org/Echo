import type { NewsletterSettings } from "@mkt/db";
import { escapeHtml } from "./markdown";

/**
 * The public pages: the sign-up form and the short pages after confirming or unsubscribing.
 * Plain HTML with inline CSS, no scripts, no web fonts and nothing loaded from anywhere else.
 * Styled in Echo's paper-and-ink look with one orange signal.
 */

const CSS = `
:root{--paper:#F2F0EA;--raised:#FBFAF6;--rule:#D8D4C9;--rule-strong:#8C887B;--ink:#16150F;--muted:#5F5B50;--signal:#FF5B1F;--fault:#B91C1C;--focus:#16150F;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--paper:#0F100D;--raised:#181914;--rule:#2C2D26;--rule-strong:#6A6B60;--ink:#ECEAE2;--muted:#9C998D;--signal:#FF6B35;--fault:#F2554C;--focus:#FF6B35}}
*{box-sizing:border-box}
html{background:var(--paper)}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 16px;
  font:16px/1.55 "Archivo Variable","Archivo",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);
  background-image:radial-gradient(var(--rule) 1px,transparent 1px);background-size:16px 16px}
main{width:100%;max-width:460px;background:var(--raised);border:1px solid var(--ink);border-radius:4px;padding:28px 28px 24px;box-shadow:4px 4px 0 var(--ink)}
.label{display:flex;align-items:center;gap:8px;margin:0 0 18px;font:500 11.5px/1 "JetBrains Mono",ui-monospace,"Cascadia Mono",Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.led{width:8px;height:8px;background:var(--signal);flex:none}
.led.off{background:var(--rule-strong)}
h1{font-size:28px;line-height:1.05;letter-spacing:-.02em;font-weight:800;font-stretch:112%;margin:0 0 10px}
p{margin:0 0 14px}
.lead{color:var(--muted);margin-bottom:22px}
form{display:grid;gap:14px}
label{display:grid;gap:6px;font-size:14px;font-weight:500}
label .opt{font-weight:400;color:var(--muted)}
input[type=text],input[type=email]{font:inherit;color:var(--ink);background:var(--paper);border:1px solid var(--rule-strong);border-radius:4px;padding:10px 12px;width:100%}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:400;font-size:14px;line-height:1.45}
.check input{width:18px;height:18px;margin:1px 0 0;flex:none;accent-color:var(--ink)}
button{font:inherit;font-weight:700;font-size:15px;color:#16150F;background:var(--signal);border:1px solid var(--ink);border-radius:4px;padding:11px 18px;cursor:pointer;box-shadow:2px 2px 0 var(--ink);justify-self:start}
button:active{transform:translate(2px,2px);box-shadow:none}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.error{border-left:3px solid var(--fault);padding:6px 0 6px 12px;color:var(--fault);font-size:14px;margin:0 0 16px}
.fine{font-size:13px;color:var(--muted);margin:18px 0 0;padding-top:14px;border-top:1px solid var(--rule)}
a{color:var(--ink)}
footer{max-width:460px;margin-top:18px;font-size:12.5px;color:var(--muted);text-align:center;white-space:pre-line}
`;

export interface PageInput {
  brandName: string;
  title: string;
  /** Inner HTML (already escaped). */
  body: string;
  postalAddress?: string;
  /** The orange "live" light: on for success and the form, off for errors and endings. */
  signal?: boolean;
  label?: string;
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
<body>
<main>
<p class="label"><span class="led${p.signal === false ? " off" : ""}" aria-hidden="true"></span>${escapeHtml(brand)} / ${escapeHtml(p.label ?? "Newsletter")}</p>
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
    label: "Sign up",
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
    label: "Unsubscribe",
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
