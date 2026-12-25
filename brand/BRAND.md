# Echo brand

Status: final. Palette, type and logo are settled. Regenerate every logo and icon file with `corepack pnpm brand:assets`
(scripts/brand-assets.ts); don't edit the generated files by hand.

## Concept

Echo is a control room for your marketing. It is a machine that runs on a schedule: your material goes in, posts and
replies go out on time, and the results come back and tune the next run. The identity borrows from things that really
run on schedules and signals: departure boards, signal and wiring diagrams, factory control panels, oscilloscopes and
technical drawings. It should feel precise, mechanical, warm and a little physical, like a well-made instrument on a
workbench, not a SaaS template.

Two materials carry it. "Paper" is the light theme: warm off-white like a drafting sheet or a printed timetable, with
near-black ink and hairline rules. "Control room" is the dark theme: a warm near-black panel with cream text. On both,
one signal colour, orange, marks what is live, active or needs a decision: the logo, the current item, the key action,
a pulse moving along a wire. It is a signal, never wallpaper. Everything else is ink, rules and small mono labels.

## Palette

Copy these custom properties. Contrast ratios are WCAG 2 against the theme background.

```css
:root {
  /* Paper (light) */
  --paper: #F2F0EA;        /* page background */
  --paper-raised: #FBFAF6; /* panels, cards, inputs */
  --paper-sunk: #E9E6DD;   /* wells, table heads, code blocks */
  --rule: #D8D4C9;         /* 1px lines and grids (decorative) */
  --rule-strong: #8C887B;  /* input borders, focusable edges: 3.1:1 */
  --ink: #16150F;          /* text: 16.1:1 */
  --ink-muted: #5F5B50;    /* secondary text: 6.0:1 */
  --signal: #FF5B1F;       /* fills, LEDs, the logo. Not for small text on paper (2.7:1) */
  --signal-ink: #C2410C;   /* orange text on paper: 4.5:1 (5.0:1 on raised) */
  --on-signal: #16150F;    /* text on a signal fill: 5.9:1. Never white on orange (3.1:1) */
  --ok: #16A34A;           /* live / sent LED */
  --ok-ink: #166534;       /* green text: 6.3:1 */
  --wait: #D99A00;         /* waiting LED */
  --wait-ink: #8A5A00;     /* amber text: 5.2:1 */
  --fault: #DC2626;        /* fault LED */
  --fault-ink: #B91C1C;    /* red text: 5.7:1 */
  --focus: #16150F;        /* focus ring: 2px solid, 2px offset */
}

@media (prefers-color-scheme: dark) {
  :root {
    /* Control room (dark) */
    --paper: #0F100D;
    --paper-raised: #181914;
    --paper-sunk: #0A0B08;
    --rule: #2C2D26;
    --rule-strong: #6A6B60;  /* 3.5:1 */
    --ink: #ECEAE2;          /* 15.9:1 */
    --ink-muted: #9C998D;    /* 6.7:1 */
    --signal: #FF6B35;       /* 6.7:1, fine as text too */
    --signal-ink: #FF6B35;
    --on-signal: #0F100D;    /* 6.7:1 */
    --ok: #3DDC84;
    --ok-ink: #3DDC84;       /* 10.7:1 */
    --wait: #E5B53A;
    --wait-ink: #E5B53A;     /* 10.0:1 */
    --fault: #F2554C;
    --fault-ink: #F2554C;    /* 5.6:1 */
    --focus: #FF6B35;
  }
}
```

Rules:

- No purple, indigo or violet anywhere. No gradients (a faint scanline or dot texture is the only exception), no
  gradient text, no blurred blobs or glows, no glass.
- Orange is for one thing per view: the live item, the key action, the logo. A primary button is an orange fill with
  ink text.
- Status is shown with a small solid LED (8px square or circle) plus a mono label, not with colourful pills.

## Type

Both fonts are free (SIL Open Font Licence) and self-hosted.

- **Archivo** (variable: width 62 to 125, weight 100 to 900). Fontsource package `@fontsource-variable/archivo`, file
  `wdth.css` (or `files/archivo-latin-wdth-normal.woff2`), which carries both axes.
  - Display headings: expanded and heavy, `font-stretch: 125%; font-weight: 800;` with tight tracking
    (`letter-spacing: -0.02em`) and line height 0.95 to 1.05. Industrial signage, not a magazine.
  - Section headings: `font-stretch: 112%; font-weight: 700;`.
  - UI and body text: normal width, `font-stretch: 100%; font-weight: 400` (500 for labels, 600 for emphasis).
  - Declare it with `font-stretch: 62% 125%` in `@font-face` so the width axis is usable.
- **JetBrains Mono** (variable weight). Package `@fontsource-variable/jetbrains-mono`. For machine text: times, counts,
  statuses, IDs, log lines, keyboard shortcuts and micro-labels.
  - Micro-labels: 11 to 12px, `font-weight: 500`, uppercase, `letter-spacing: 0.08em`, with a code or number
    (`01 / INGEST`, `Q-04`, `TX 09:00`).
  - Use `font-variant-numeric: tabular-nums` (Archivo) wherever numbers line up.

Stacks:

```css
--font-sans: "Archivo Variable", "Archivo", system-ui, sans-serif;
--font-mono: "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "Cascadia Mono", Consolas, monospace;
```

## Shape and detail

- 1px rules, radii of 2 to 6px (4px default), hairline or dot grids at low contrast (`--rule`).
- Shadows only as crisp offsets (for example `3px 3px 0 var(--ink)` on a pressed key), never soft or blurred.
- Motion only where it means something: a pulse travelling along a wire, a split-flap character flipping when a value
  changes, a live LED blinking. Always respect `prefers-reduced-motion`.

## Logo

### The mark: the trace E

An E drawn as three signal traces running off one bus. Each trace ends in a node, and each is shorter than the one
above, like an echo dying away. It reads as a letter (Echo), as a wiring diagram (automation: signals leaving on
their lines) and as decay (an echo). The top node is the live one and is the only part that turns orange.

Why this one: of the options explored (`brand/explorations/logo-options-round-1.png`: the trace E, a loop with a
signal, a split-flap E tile, offset copies and a decaying pulse), it is the only one that says all three of "E",
"signal" and "echo" in one shape. The split-flap tile was the most legible at 16px but says nothing about echo; the
loop read as a toggle switch; the pulse read as a bar chart. The trace E holds up at 16px with a hand-hinted version
and has a built-in place for the signal colour.

Files (all generated):

| File | Use |
|---|---|
| `brand/echo-mark.svg` | Mark, ink with orange node, for light backgrounds |
| `brand/echo-mark-reverse.svg` | Mark, cream with orange node, for dark backgrounds |
| `brand/echo-mark-mono.svg` | Mark, one colour (`currentColor`) |
| `brand/echo-logo.svg` / `echo-logo-reverse.svg` / `echo-logo-mono.svg` | Mark and wordmark, same three versions |
| `brand/echo-logo.png` | Logo on a paper plate (README; reads on GitHub light and dark) |
| `brand/echo-mark-512.png` | Mark on transparent |
| `brand/echo-app-512.png` | App icon tile, for avatars (bot profile pictures, social accounts) |
| `brand/echo-app.ico` | Windows app and installer icon: 16, 24, 32, 48, 64, 128, 256 (BMP below 256, PNG at 256) |
| `brand/echo-tray.png` (32px), `brand/echo-tray-16.png` | Windows tray |
| `brand/echo-brand-sheet.png` | Everything at a glance, light and dark |

### Wordmark

"echo", lower case, in Archivo at `font-stretch: 125%; font-weight: 800; letter-spacing: -0.02em`. In the logo files
it is drawn as paths. The E body of the mark runs from the baseline to the top of the h, and the mark sits 0.32
mark-heights to the left of the word. To set it live in HTML (for example in a sidebar):

```css
.wordmark { font-family: var(--font-sans); font-stretch: 125%; font-weight: 800; letter-spacing: -0.02em;
  text-transform: lowercase; }
```

### App icon

The mark in ink on a signal-orange tile (corner radius 12/64). Orange reads on light and dark taskbars, tabs and
trays. Below 32px the icon is hand-hinted: 2px traces with 4px square nodes at 16px, 3px traces with 5px nodes at
24px. The favicons (`icon.svg`, `favicon.ico`, `apple-icon.png`, `icon-192/512.png`) are this tile.

### Usage

- **Clear space:** a quarter of the mark's height on every side (one node's diameter).
- **Minimum size:** mark 16px (below 24px prefer the app icon tile, which is hinted); full logo 88px wide on screen.
- **Colour versions:** ink with an orange node on paper (primary); cream with an orange node on control-room dark
  (reverse); one colour in ink, cream or orange; ink on an orange tile (app icon). Never an orange node on an
  orange background, never white on orange.
- **Don't:** rotate or skew it, outline it, add shadows, glows or gradients, recolour it purple or blue, separate the
  nodes from the traces, or set the wordmark in another font.

### Inline SVG (for the dashboard)

One colour plus the live node. `currentColor` follows the text colour; the node uses the signal token.

```html
<svg viewBox="0 0 64 64" width="24" height="24" aria-hidden="true" focusable="false">
  <path fill="currentColor" d="M10 8H48V16H18V28H38V36H18V48H28V56H10ZM31.5 32a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0ZM21.5 52a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0Z"/>
  <path fill="var(--signal)" d="M41.5 12a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1 -13 0Z"/>
</svg>
```

App icon tile (for a 32px or larger square):

```html
<svg viewBox="0 0 64 64" width="32" height="32" aria-hidden="true" focusable="false">
  <rect width="64" height="64" rx="12" fill="#FF5B1F"/>
  <path fill="#16150F" d="M14 14H44V20H20V28H36V34H20V42H28V48H14ZM39 17a5 5 0 1 1 10 0a5 5 0 1 1 -10 0ZM31 31a5 5 0 1 1 10 0a5 5 0 1 1 -10 0ZM23 45a5 5 0 1 1 10 0a5 5 0 1 1 -10 0Z"/>
</svg>
```

Geometry (64-unit grid): bus x 10 to 18, traces 8 units thick at y 8, 28 and 48, node centres at x 48, 38 and 28,
node radius 6.5. If the mark animates (for example a pulse running along the traces on a loading screen), keep it
to the top trace and respect `prefers-reduced-motion`.

## Dashboard components

Written by the dashboard agent. The dashboard (`apps/web`) uses the tokens above in `app/globals.css`, where every class
below is defined. Older names (`--bg`, `--panel`, `--line`, `--mute`, `--accent`, `--warn`, `--bad` and so on) are
mapped onto the new tokens, so pages written against them still work. Prefer the new token names in new code.

**Shell.** The sidebar is a control panel. Pages are grouped (Run, Audience, Setup) and numbered 01 to 09; the list in
`app/nav-items.ts` is the single source for both the sidebar and page codes. The navigation is drawn as a bus wire
with one node per page, and the current page's node is lit orange. At the foot, the system block shows the clock in
the schedule's time zone, database and AI model state, posts due in 24 hours, and how many items need the owner.
Under 900px the sidebar becomes a top bar.

**React helpers** (`app/ui.tsx`):

| Helper | What it draws |
|---|---|
| `<PageHeader title description actions code?>` | The title plate: a ruler with the page code ("01 / Run", found from the title when it matches a sidebar entry; pass `code` to override), an expanded heavy h1 and the lead text. |
| `<CardHead title code? aside?>` | A panel heading with an optional mono section code before the title ("01", "RX"), and a hairline under it. |
| `<Stat label value tone? unit? detail?>` | An instrument readout inside `.stats`: mono label with an LED, the number on split-flap tiles (they flip when the value changes between visits), optional unit and a detail line. `tone`: ok, warn, bad, signal. |
| `<Led tone? live? label?>` | A status lamp. `tone`: ok, wait, bad, signal, off. `live` blinks. |
| `<EmptyState icon title actions?>` | A dashed "slot waiting to be filled" panel with the icon on a small scope grid. |
| `<PlatformBadge platform>` | A two-letter code plate (BS, MA, LI, YT…) and the platform name. |

**Classes** (plain HTML works too):

| Class | Use |
|---|---|
| `.panel`, `.card` | Raised paper surface, 1px rule, 4px radius, no shadow. |
| `.card-head`, `.card-code` | Panel heading with a hairline under it; the mono code before the title. |
| `.stats` > `.stat` (`.k`, `.v`, `.unit`, `.d`) | A joined strip of readouts split by hairlines. `.ok`, `.warn`, `.bad`, `.signal` on `.stat` light its LED and colour the number. |
| `.flap` > `.flap-d` | Split-flap digit tiles (the `Flap` client component in `app/flap.tsx` adds the flip). |
| `.pill.s-<status>` | A status: LED plus mono uppercase label. Green: published, approved, replied, on, sent, subscribed, ok. Amber: pending_review, pending, wait. Blinking green (working): drafting, publishing, sending. Orange with orange label: needs_attention. Red: failed. Hollow red: rejected. Unlit: skipped, off, dismissed, ignored, unsubscribed. |
| `.led` + `ok` / `wait` / `bad` / `signal` / `off`, `.live`, `.sq` | A standalone 8px lamp; `.live` blinks; `.sq` makes it square. |
| `.platform.p-<platform>` | Code plate per platform: discord DC, telegram TG, bluesky BS, mastodon MA, linkedin LI, facebook FB, instagram IG, threads TH, youtube YT, plus x, reddit, tiktok, email, newsletter, whatsapp, pinterest. Plates are ink, not brand colours (several brand colours are purple). |
| `.micro`, `.mono`, `.tag`, `.tag.signal`, `kbd` | Machine text: mono uppercase micro-label; mono with tabular numbers; a small boxed code ("TX 09:00", "Today"); a keyboard key. |
| `.timeline` > `.tl-item.s-<status>` (`.tl-rail`, `.tl-time`, `.tl-code`), `.tl-now` | The Queue's departure-board timeline: times on a rail, a node per item coloured by status, a solid wire for the past and a dashed one ahead, and an orange "Now" wire with a travelling pulse. Add `.past` to items before now. |
| `.day`, `.day-head` (`.tag`, `.count`) | A day heading over a heavy rule. |
| `.sig` + `.sig-tag` (`.tx`) | Signal blocks: RX for what came in, TX for what goes out. |
| `.quote`, `.suggest` (`.label`) | Incoming text; an outgoing reply in a boxed well. |
| `.notes`, `.note-error` | Brand-check flags (amber bar); an error (red bar). |
| `.alert` + `.alert-ok` / `.alert-bad` / `.alert-info` / `.alert-warn` | Banners with a coloured left bar. |
| `.setup`, `.progress` (`.seg` with `--steps`), `.checklist`, `.tick`, `.go` | The commissioning checklist: caution stripe on top, segmented gauge, numbered steps. |
| `.meter` (+ `signal`, `ok`, `wait`, `bad`) | A horizontal gauge: `<div class="meter"><i style="width:40%"></i></div>`. |
| `.bar-row` (`.v`), `.swatch` | Labelled bar rows (label, meter, value); legend chips. |
| `.kv` | Key and value readouts in a `<dl>`, split by dashed rules. |
| `.rank` (`.rank-no`), `.divided` | A ranked list with big mono numbers; any list split by dashed rules. |
| `.log` | Machine output in a sunk well (report previews, log lines). |
| `.scope` (`.scope-label`) | An oscilloscope screen with a flat trace, for "no data yet". |
| `.tabs` | Selector keys; the current one is an ink key. |
| `.conn-grid` > `.panel.conn`, `.port-no` | A patch bay: panels joined by hairlines, each with a port number. |
| `.list` | Rows of name, status and description. |
| `.empty` | Dashed empty slot (use `EmptyState`). |
| `button`, `.btn` + `.primary` / `.danger` / `.ghost` | Keys with a 2px hard edge that press down. One `.primary` (orange, ink text) per view where possible. |
| `.form-actions` | A sticky command strip at the bottom of a long form. |
| `.page-code`, `.lead`, `.page-actions` | Parts of the page header. |
| `.sr-only`, `.num`, `th.num`, `td.right`, `.muted`, `.small`, `.row`, `.stack`, `.stack-lg`, `.grid2`, `.spacer`, `.rule` | Utilities. |

**Icons** (`app/icons.tsx`): 24px grid, 1.6px stroke, square ends, mitred corners. The Queue is a timetable, the
Inbox a signal into a tray, Insights a scope trace, Brand and schedule three faders, Brand brain a data store,
Connections one source wired to three outputs, Settings a rotary knob. Also `ClockIcon` and `PulseIcon`. No sparkles
for AI: `SparkIcon` (old name kept) is now a transmitter, and `BoltIcon` is "run the next step".

**Motion:** LEDs blink only for work in progress and for items that need the owner; the Now wire carries a pulse;
split-flap digits flip only when a value changed since the last visit in this tab. All of it stops under
`prefers-reduced-motion`.
