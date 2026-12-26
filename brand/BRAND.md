# Echo brand

Regenerate every logo and icon file with `corepack pnpm brand:assets` (scripts/brand-assets.ts); don't edit the generated
files by hand.

## The idea: flyposted

A street wall pasted with one campaign. The same message is repeated, and reshaped for every platform it goes to. That
repetition is the echo, and it is what the product does: say it once, post it everywhere.

So the brand is flat coloured sheets, pasted edge to edge at the sizes real posts have (9:16, 4:5, 1:1, 1.91:1), with
type that squeezes and stretches to fill each one. It should feel like marketing made by people: loud, warm and plain
spoken. On the website it runs at full volume. In the dashboard it works quietly: calm surfaces, with a poster colour
only where it means something.

## Colour

| Name | Hex | On the website | In the dashboard |
|---|---|---|---|
| Pink | `#FFB3D1` | The brand's ground: hero, header, page tops | Selected, or needs you. Nothing else |
| Bottle green | `#0E3B2C` | All text; the dark sheet; main buttons | Text, sidebar, main buttons |
| Marigold | `#FFC21A` | Sheets | Waiting: in review, setup steps left; Instagram's sheet |
| Sky | `#8FC7F2` | Sheets | Done or on its way: approved, sent, on |
| Mist | `#F3F7F4` | Quiet reading sections | Page ground |
| White | `#FFFFFF` | Sheets | Panels |

Text on pink, marigold, sky, mist and white is always bottle green (at least 6.8:1). Text on green is mist or pink.

Supporting colours, light then dark (dashboard only; the website has one light palette):

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | `#F3F7F4` | `#0A2A20` | Page ground |
| `--paper-raised` | `#FFFFFF` | `#123D2F` | Panels |
| `--paper-sunk` | `#E6EEEA` | `#0C3226` | Secondary buttons, wells |
| `--rule` | `#D5E0DA` | `#265544` | Lines between rows (decorative) |
| `--rule-strong` | `#6B867B` | `#7FA193` | Input borders (over 3:1) |
| `--ink` | `#0E3B2C` | `#F3F7F4` | Text |
| `--ink-muted` | `#4F6B60` | `#ADC6BA` | Secondary text (over 4.5:1) |
| `--action` | `#0E3B2C` | `#FFB3D1` | Main buttons |
| `--fault-ink` | `#B3202E` | `#FFA8A1` | Errors. On white, mist or `--fault-soft`, never on pink (too low contrast) |

## Type

Both fonts are free (SIL Open Font Licence) and self-hosted.

- **Anybody** (variable: width 50 to 150, weight 100 to 900). Headlines, the wordmark, big numbers. Heavy (800 to 900),
  tight tracking (-0.02 to -0.03em), line height 0.85 to 1. **The width axis is the brand's signature:** set a line
  narrow or wide so it fills its sheet, and mix widths in one stack. Never fake it by scaling the letters. Declare
  `font-stretch: 50% 150%` in `@font-face`.
- **Hanken Grotesk** (variable weight). Everything you read: body 15 to 19px, labels 600 to 700. Use
  `font-variant-numeric: tabular-nums` where numbers line up.

Packages: `@fontsource-variable/anybody` (`wdth.css`) and `@fontsource-variable/hanken-grotesk` (`wght.css`).

## Shape and layout

- Square corners. No shadows, no outlines around sheets, no gradients.
- Sheets butt together, at unequal sizes. Avoid rows of identical cards.
- When a sheet stands for a post, give it that platform's real proportions.
- **Motion explains.** Something moves because it shows what Echo does: a poster is pasted up, a claim is struck out and
  falls off the draft, a week fills in day by day, a post rides past the checks. Four moves cover it: *paste* (revealed
  from the top edge), *rise*, *pop*, and *stretch* (the width axis). Nothing fades in for decoration.
- Scenes play once when they come into view. Loops run only while they are on screen, and the website has a
  "Pause motion" button. Style the finished picture first and animate towards it, so the page is complete with
  `prefers-reduced-motion`, with motion paused and without JavaScript.
- Show it before you say it: a heading, one sentence and a picture of the thing working beats a paragraph.
- The name appears once, large. Don't repeat it as a pattern.

## What to avoid

These are what made the earlier version look like every other AI tool: near-black screens with one neon accent,
capitals in a typewriter font, status lights, split-flap digits, clocks, wiring diagrams, section codes such as
"01 / RUN", sparkles, purple gradients, glass, and platform logos scattered as decoration. Never invent statistics, customers or
testimonials; label example content as an example.

## Words

Say what it does, to the person using it. Short sentences, no jargon, no hype. "Need you", not "Awaiting operator
action". Headlines are a plain statement: "Say it once. Post it everywhere."

## Platform logos

The website shows the logos of the platforms Echo works with, so people see at a glance where it posts.

- A white glyph on a square tile in the platform's own colour (`.logo .l-instagram` and so on in `website/styles.css`).
- Always next to the platform's name, or in a row whose items are named for screen readers. Never as loose decoration.
- Only platforms Echo supports. X, WhatsApp and Reddit appear once, crossed out, under "Before you install".
- The shapes come from [Simple Icons](https://simpleicons.org) (CC0). The marks belong to their owners: don't redraw,
  recolour or combine them with Echo's mark.

## Logo

The mark is an E whose three arms each end in a dot and get shorter, like an echo dying away. It is always one colour.

| File | Use |
|---|---|
| `brand/echo-mark.svg` | Mark in green, for light and coloured grounds |
| `brand/echo-mark-reverse.svg` | Mark in pink, for green |
| `brand/echo-mark-mono.svg` | Mark in `currentColor` |
| `brand/echo-logo.svg` / `echo-logo-reverse.svg` / `echo-logo-mono.svg` | Mark and wordmark, same three versions |
| `brand/echo-logo.png` | Logo on a pink sheet (README) |
| `brand/echo-mark-512.png` | Mark on transparent |
| `brand/echo-app-512.png` | App icon, for avatars and social accounts |
| `brand/echo-app.ico` | Windows app and installer icon, 16 to 256px |
| `brand/echo-tray.png` (32px), `brand/echo-tray-16.png` | Windows tray |
| `brand/echo-brand-sheet.png` | Everything at a glance |

- **Wordmark:** "echo", lower case, in Anybody at width 112, weight 850, tracking -0.03em.
- **App icon:** the green mark on a square pink sheet. The 16 and 24px versions are drawn separately so they stay sharp.
- **Clear space:** a quarter of the mark's height on every side. **Smallest size:** mark 16px, full logo 88px wide.
- **Don't** tilt or outline it, add effects, use two colours, or set the wordmark in another font.

Geometry (64-unit grid): stem x 10 to 18, arms 8 units thick at y 8, 28 and 48, dot centres at x 48, 38 and 28, dot
radius 6.5. For inline use, copy the path from `EchoMark` in `apps/web/app/icons.tsx`.

## Dashboard components

Tokens and classes are in `apps/web/app/globals.css`; React helpers are in `apps/web/app/ui.tsx`.

| Helper | What it draws |
|---|---|
| `<PageHeader title description actions>` | Page title and what the page is for |
| `<CardHead title aside>` | A panel's heading |
| `<Stat label value tone unit detail>` | A key number, inside `.stats`. `tone`: ok (sky), needs (pink), bad (red) |
| `<Poster platform time>` | A queued post's time, on a poster in its platform's proportions |
| `<PlatformBadge platform>` | A platform's name with a small sheet in the shape of its posts |
| `<EmptyState title actions>` | One sky sheet that says what will appear here and what to do |
| `<Mark tone>` | A small coloured square beside a state that is also written out |

Useful classes: `.panel`, `.pill.s-<status>`, `.slots` > `.slot` (the queue), `.talk` (a conversation in the inbox),
`.tabs`, `.alert-ok/-warn/-bad`, `.setup`, `.meter` (`.best`), `.kv`, `.divided`, `.rank`, `.form-actions`,
`button` / `.btn` with `.primary`, `.danger` or `.ghost`. Use one primary button per view where possible.
