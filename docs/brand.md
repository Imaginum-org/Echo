# Brand, logo and website

## Logo and icons

The full brand guide (concept, palette tokens, type, logo usage and the inline SVG source) is in
[brand/BRAND.md](../brand/BRAND.md).

Every logo, app icon, favicon and the social image are generated from one script. After changing the mark, run:

```
corepack pnpm brand:assets
```

It writes:

| Where | Files |
|---|---|
| `brand/` | `echo-mark.svg`, `echo-mark-reverse.svg`, `echo-mark-mono.svg`, `echo-logo.svg`, `echo-logo-reverse.svg`, `echo-logo-mono.svg`, `echo-logo.png` (README), `echo-mark-512.png`, `echo-app-512.png` (avatars), `echo-app.ico` (Windows app and installer), `echo-tray.png` and `echo-tray-16.png` (Windows tray), `echo-brand-sheet.png` (everything at a glance) |
| `apps/web/` | `app/icon.svg`, `app/favicon.ico`, `app/apple-icon.png`, `public/icon-192.png`, `public/icon-512.png` |
| `website/` | `favicon.svg`, `favicon.ico`, `apple-touch-icon.png`, `assets/echo-logo.svg`, `assets/echo-logo-reverse.svg`, `assets/echo-mark.svg`, `assets/echo-app-32.png`, `assets/echo-tray-16.png`, `assets/og-image.png` |

The script draws text as SVG paths from the self-hosted variable fonts in `website/assets/fonts` (Archivo with its
width axis, and JetBrains Mono) using fontkit, so the files need no fonts to display. It uses sharp from
`@mkt/core` to make the PNG and ICO files. The ICO files hold BMP images below 256px and a PNG at 256px, which
Windows tools and installer builders read.

## Website

`website/` is the product website: plain HTML, CSS and a little JavaScript, with no build step, no frameworks, no
external requests and no trackers.

| File | What it is |
|---|---|
| `index.html` | Home: hero with a live departure board, how Echo runs (wiring diagram), autopilot selector, modules, run log, downloads, limits and FAQ |
| `get-started.html` | Setup guide: install the Windows app, or run from source |
| `privacy.html` | Privacy notice |
| `404.html` | Page not found |
| `styles.css` | All styles; tokens match brand/BRAND.md; light and dark follow the system setting |
| `main.js` | Menu, clocks, split-flap board, run log print-in, copy buttons. The pages work without it |
| `assets/fonts/` | Archivo and JetBrains Mono (woff2) with their OFL licences |

To preview it, serve the folder with any static server, for example:

```
python -m http.server 3300 --bind 127.0.0.1 --directory website
```

Motion (the departure board flips, the pulses on the diagram, the run log printing) stops when the visitor's system
asks for reduced motion. The diagram then shows its pulses held still part way along the wires.

### The screenshot slot

The site uses drawn UI fragments instead of product screenshots. There is one marked slot for a real screenshot:
the figure in module M-09 (Desktop) on the home page, marked with an HTML comment. Replace its contents with an
`<img>` (for example `assets/screens/windows-app.webp`) when a screenshot of the Windows app exists.

### Hosting notes

- The Windows download links point at
  `https://github.com/Imaginum-org/Echo/releases/latest/download/Echo-Setup-x64.exe`, so each release must attach a
  file with exactly that name.
- `404.html` uses relative links. If the site is hosted in a subfolder and a missing page is several folders deep,
  its styles won't load; at the site root it works everywhere.
- `og:image` is a relative URL. Some social sites need an absolute one: once the site has a domain, change the
  `og:image` meta tags to the full address.
