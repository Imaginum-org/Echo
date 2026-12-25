# Reach: contacts, opt-in and the email newsletter (v1 phase 2)

Reach lets people agree to hear from you, keeps a record of how each person agreed, and sends them a
newsletter written from what you published. Everything is free: email goes out through an SMTP account you
already have, and the public sign-up page runs on your own computer.

## The rules it follows

- **Consent first.** Echo messages only people with a consent record: who agreed, when, how, and on which
  channel (email, Telegram or Discord). The record is kept in an append-only log.
- **Double opt-in for the sign-up form.** The form records a pending consent and emails a confirmation link.
  Nobody gets the newsletter until they click it. The link works for 3 days.
- **Unsubscribe wins.** Every email has a one-click unsubscribe link and `List-Unsubscribe` headers, so mail
  apps show their own Unsubscribe button. Once someone unsubscribes, you can't add them back by hand or by
  import; only their own new sign-up (confirmed by email) or a new `/subscribe` brings them back.
- **Do-not-mail list.** Unsubscribed and deleted addresses are kept only as a one-way hash, so they never get
  mail again and no personal details are kept.
- **No tracking.** Issues have no images, no tracking pixels and no tracked links.

## 1. Set up email (SMTP)

Any SMTP account works. None of these is required; pick one you already have.

| Option | Settings | Limits to know |
|---|---|---|
| Your Gmail | `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=you@gmail.com`, `SMTP_PASS=` an app password (Google Account → Security → 2-Step Verification on → App passwords) | About 500 emails a day. Good for a small list. |
| Your Outlook.com or Microsoft 365 mailbox | `SMTP_HOST=smtp-mail.outlook.com` (365: `smtp.office365.com`), `SMTP_PORT=587`, your address and password or app password | Daily limits apply; some accounts need SMTP turned on by an admin. |
| Your own domain's mailbox (from your web host) | Host, port and login from your host's email settings | Usually the best deliverability for your own domain. |
| An SMTP service's free tier (optional) | Brevo, Mailjet, SMTP2GO and others give SMTP logins on a free plan | Free plans have daily or monthly caps and may change. Not needed. |
| Testing only | Run [Mailpit](https://github.com/axllent/mailpit) locally: `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025` | Catches every email in a local inbox; nothing is delivered. |

Then set the sender, as a name and an address your account may send from:

```
MAIL_FROM=Acme Studio <news@acme.example>
```

Restart Echo, open **Newsletter** on the dashboard and use **Send test email** to check the settings.

Sending pace: Echo sends in batches (20 emails, then a 60-second pause, by default). Change it under
**Newsletter → Settings → Sending pace** if your provider allows more. One issue sends at a time.

## 2. Turn on the public server (sign-up form, confirm and unsubscribe links)

The links in emails must work from anywhere, so they're served by a tiny public server that the worker starts.
It answers only these addresses, and everything else is a 404. The dashboard is never exposed.

| Address | What it does |
|---|---|
| `GET /subscribe`, `POST /subscribe` | The sign-up form (name, email, a consent box). Rate-limited per visitor, with a hidden honeypot field and no scripts. |
| `GET /confirm?token=…` | The link in the confirmation email. |
| `GET /unsubscribe?token=…` | A page with one Unsubscribe button. |
| `POST /unsubscribe?token=…` | That button, and one-click unsubscribe from mail apps (`List-Unsubscribe-Post`). |
| `GET /media/<id>.jpg` | Instagram image cards, as before. |

Expose it for free with **Tailscale Funnel**:

1. Install Tailscale from https://tailscale.com/download and sign in (the free Personal plan is enough).
2. Run `tailscale funnel --bg 3101`. It prints an address like `https://your-pc.tail1234.ts.net`.
3. Put it in `.env`:

   ```
   PUBLIC_URL=https://your-pc.tail1234.ts.net
   ```

4. Restart the worker. Your sign-up page is now at `https://your-pc.tail1234.ts.net/subscribe`. Share that
   link anywhere: your website, your bio, a QR code at a stall.

`MEDIA_PUBLIC_URL` (from the Instagram setup) still works and means the same thing; set either one.
`PUBLIC_PORT` (or the older `MEDIA_PORT`) changes the port from 3101.

Links are signed with `APP_SECRET`. Don't change it later, or the unsubscribe links in emails already sent stop
working.

The links only work while the PC running Echo is on. If someone clicks an unsubscribe link while it's off, the
mail app's one-click unsubscribe is retried by most providers; you can also unsubscribe anyone by hand on the
**Contacts** page.

## 3. Telegram and Discord opt-in

- **Telegram:** people send `/subscribe` to your bot in a private chat, or open
  `https://t.me/<your bot>?start=subscribe` (the Contacts page shows your link). `/unsubscribe` stops it. In
  groups the bot only points to the private chat, and only when the command names it (`/subscribe@yourbot`).
- **Discord:** the bot adds two slash commands, `/subscribe` and `/unsubscribe`, answered privately (only the
  person sees the reply). They work in servers that added the bot and in DMs with it. If the commands don't
  appear, re-invite the bot with the scopes `bot` and `applications.commands`. Global commands can take a few
  minutes to show up the first time.

Both record consent with the person's Telegram chat ID or Discord user ID.

**Optional digest:** under **Newsletter → Settings → Digest for chat subscribers**, Echo can also send each issue
as one short direct message to Telegram and Discord subscribers, about one a second. Someone who blocked the bot
is marked unsubscribed. Discord can only deliver to people who share a server with the bot and allow DMs.
The digest goes out with each email issue, so it needs the email setup (steps 1 and 2) too, plus
`TELEGRAM_BOT_TOKEN` or `DISCORD_BOT_TOKEN` in `.env`.

## 4. Contacts

**Contacts** lists everyone with their consent per channel, with search, a channel filter and counts.

- **Add a contact:** name, email and a required "How did they agree?" note, such as "Asked to join at our stall
  on 12 Jan". They're subscribed at once (you vouch for the consent).
- **Import a CSV:** columns `name`, `email`, `consent_source` (a header row is optional; semicolons work too).
  Tick the box to confirm these people agreed. Rows with no `consent_source` use the note you give for the file.
  People who unsubscribed before, or are on the do-not-mail list, are skipped.
- **Export CSV:** every contact matching the current search, with each channel's status.
- **Contact page:** consent per channel with its evidence, the full history, Unsubscribe per channel, and
  **Delete**, which removes their personal data and keeps only the hash on the do-not-mail list.

## 5. The newsletter

Under **Newsletter → Settings**: turn on scheduled issues and pick weekly, every two weeks or monthly, the day
and time (in the time zone from Brand and schedule), the sender name, a reply-to address, notes on voice for
the intro, and your **postal address**. Anti-spam laws (CAN-SPAM in the US, CASL in Canada and others) require
a postal address in every marketing email; a PO box works. Echo won't send without it.

How an issue is made:

1. 24 hours before the send time (change it under Sending pace), Echo drafts the issue from the posts published
   since the last issue and your brand brain: a subject, a preheader and a Markdown body. Nothing is drafted
   if no posts went out since the last issue. **Draft an issue now** makes one at any time.
2. Fixed checks run (banned words, placeholders, links that aren't in your posts or material, images), then the
   same AI brand check as posts.
3. It follows your autopilot level:
   - **Manual approval:** it waits for you.
   - **Review window:** it goes out at its time unless you reject it.
   - **Full auto:** it goes out at its time.
   A flagged issue always waits for you. You get a Telegram message with the subject and a link to the
   dashboard either way.
4. On the issue page you can edit it, see the HTML preview and the plain-text version, send a test to
   yourself, send now, schedule it, reject it or have it written again.

Sending: one job per issue sends to every confirmed email subscriber in batches, and records each delivery as
sent, failed or skipped. "Try again later" replies are retried up to 3 times; a "no such mailbox" reply is a
failure and the address goes on the do-not-mail list. A login error or a daily sending limit stops the issue;
fix it and choose **Retry**, and it carries on where it stopped. Nobody gets the same issue twice, even after
a restart. Someone who unsubscribes while an issue is going out is skipped.

## Troubleshooting

| Problem | Fix |
|---|---|
| "PUBLIC_URL isn't set" on the Newsletter page | Do step 2. The newsletter can't be sent without working unsubscribe links. |
| "The mail server refused the login" | Check `SMTP_USER` and `SMTP_PASS`. Gmail and Outlook need an app password, not your normal password. |
| "The mail account hit a sending limit" | Your provider's daily cap. Choose Retry tomorrow, or lower the pace. |
| Sign-up page says "Sign-ups are paused" | SMTP or `PUBLIC_URL` isn't set, so the confirmation email can't be sent. |
| Confirmation emails land in spam | Send from an address on your own domain with SPF and DKIM set up by your mail host, or use your normal mailbox. |
| `/subscribe` doesn't show in Discord | Re-invite the bot with `applications.commands`, wait a few minutes, and restart the bot. |

## Known limits

- The public pages and links work only while the PC running Echo is on and Tailscale Funnel is running.
- Some corporate mail scanners open every link in an email, which can confirm a sign-up without the person
  clicking. Unsubscribe links need a button press, so scanners can't unsubscribe anyone.
- A person who joins by email and by Telegram shows as two contacts.
- Bounces are only caught when the SMTP server refuses an address straight away; bounce emails that arrive
  later aren't read.
