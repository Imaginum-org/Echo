import { escapeHtml, markdownToHtml, markdownToText, type MdStyles } from "./markdown";

/**
 * Email templates. Simple, single-column, inline styles only, with no images, no web fonts and
 * no tracking pixels or redirect links: nothing in them loads from the internet.
 */

const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
const INK = "#16150F";
const MUTED = "#5F5B50";
const RULE = "#D8D4C9";

function styles(accent: string): MdStyles {
  return {
    h2: `font-size:20px;line-height:1.3;margin:28px 0 8px;color:${INK};`,
    h3: `font-size:17px;line-height:1.35;margin:22px 0 6px;color:${INK};`,
    p: "margin:0 0 16px;",
    ul: "margin:0 0 16px;padding-left:22px;",
    ol: "margin:0 0 16px;padding-left:22px;",
    li: "margin:0 0 6px;",
    blockquote: `margin:0 0 16px;padding:2px 0 2px 14px;border-left:3px solid ${RULE};color:${MUTED};`,
    hr: `border:0;border-top:1px solid ${RULE};margin:24px 0;`,
    a: `color:${accent};text-decoration:underline;`,
    code: "font-family:Consolas,Menlo,monospace;font-size:14px;background:#F2F0EA;padding:1px 4px;border-radius:3px;",
  };
}

/** Link colour: the brand colour when it's dark enough to read on white, otherwise ink. */
export function readableAccent(hex: string | undefined): string {
  const m = hex?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return INK;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => {
    const c = parseInt(h!, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (1.05 / (lum + 0.05)) >= 4.5 ? hex! : INK;
}

function page(title: string, preheader: string, inner: string): string {
  // The preheader is the grey preview line in inboxes; it's hidden in the email itself.
  const pre = preheader
    ? `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;" aria-hidden="true">${escapeHtml(preheader)}${"&#8199;&#65279;&#847; ".repeat(40)}</div>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;color:${INK};">
${pre}
<div role="article" aria-roledescription="email" aria-label="${escapeHtml(title)}" lang="en" style="max-width:600px;margin:0 auto;padding:32px 20px 40px;font-family:${FONT};font-size:16px;line-height:1.6;color:${INK};">
${inner}
</div>
</body>
</html>`;
}

export interface IssueEmailInput {
  subject: string;
  preheader: string;
  /** Markdown. */
  body: string;
  brandName: string;
  brandColor?: string;
  postalAddress: string;
  /** The contact's own unsubscribe link (or a placeholder in previews). */
  unsubscribeUrl: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** A newsletter issue as HTML and plain text, with the footer every issue must carry. */
export function renderIssueEmail(i: IssueEmailInput): RenderedEmail {
  const accent = readableAccent(i.brandColor);
  const brand = i.brandName.trim() || "Our newsletter";
  const reason = `You're getting this email because you agreed to hear from ${brand}.`;
  const bar = /^#[0-9a-f]{6}$/i.test(i.brandColor ?? "") ? i.brandColor! : INK;
  const html = page(
    i.subject,
    i.preheader,
    `<div style="border-top:4px solid ${bar};padding-top:14px;font-size:13px;letter-spacing:0.04em;text-transform:uppercase;color:${MUTED};">${escapeHtml(brand)}</div>
<h1 style="font-size:26px;line-height:1.2;margin:8px 0 22px;color:${INK};">${escapeHtml(i.subject)}</h1>
${markdownToHtml(i.body, styles(accent))}
<hr style="border:0;border-top:1px solid ${RULE};margin:32px 0 16px;">
<p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:${MUTED};">${escapeHtml(reason)} <a href="${escapeHtml(i.unsubscribeUrl)}" style="color:${INK};text-decoration:underline;">Unsubscribe</a> at any time with one click.</p>
${i.postalAddress.trim() ? `<p style="margin:0;font-size:13px;line-height:1.5;color:${MUTED};white-space:pre-line;">${escapeHtml(i.postalAddress.trim())}</p>` : ""}`,
  );
  const text = [
    brand.toUpperCase(),
    "",
    i.subject,
    "=".repeat(Math.min(i.subject.length, 60)),
    "",
    markdownToText(i.body),
    "",
    "--",
    reason,
    `Unsubscribe with one click: ${i.unsubscribeUrl}`,
    i.postalAddress.trim(),
  ]
    .join("\n")
    .trim();
  return { subject: i.subject, html, text: `${text}\n` };
}

export interface ConfirmEmailInput {
  name: string;
  brandName: string;
  confirmUrl: string;
  postalAddress: string;
  validDays: number;
}

/** The double opt-in email: one link, and what happens if they ignore it. */
export function renderConfirmEmail(c: ConfirmEmailInput): RenderedEmail {
  const brand = c.brandName.trim() || "our newsletter";
  const subject = `Confirm your subscription to ${brand}`;
  const hello = c.name.trim() ? `Hi ${c.name.trim().split(/\s+/)[0]},` : "Hi,";
  const ask = `Someone, hopefully you, asked to get ${brand}'s newsletter at this address. To confirm, use the link below.`;
  const ignore = `The link works for ${c.validDays} days. If you didn't ask for this, ignore this email and you won't hear from us.`;
  const html = page(
    subject,
    `Confirm to start getting ${brand}'s newsletter.`,
    `<p style="margin:0 0 16px;">${escapeHtml(hello)}</p>
<p style="margin:0 0 20px;">${escapeHtml(ask)}</p>
<p style="margin:0 0 24px;"><a href="${escapeHtml(c.confirmUrl)}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:4px;">Confirm my subscription</a></p>
<p style="margin:0 0 16px;font-size:14px;color:${MUTED};">Or copy this address into your browser:<br><span style="word-break:break-all;">${escapeHtml(c.confirmUrl)}</span></p>
<p style="margin:0 0 16px;font-size:14px;color:${MUTED};">${escapeHtml(ignore)}</p>
${c.postalAddress.trim() ? `<p style="margin:24px 0 0;font-size:13px;color:${MUTED};white-space:pre-line;">${escapeHtml(brand)}\n${escapeHtml(c.postalAddress.trim())}</p>` : ""}`,
  );
  const text = [hello, "", ask, "", c.confirmUrl, "", ignore, "", brand, c.postalAddress.trim()].join("\n").trim();
  return { subject, html, text: `${text}\n` };
}
