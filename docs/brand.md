# Brand, logo and website

## Logo and icons

The full brand guide (idea, colours, type, logo use and dashboard components) is in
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

The script draws text as SVG paths from the self-hosted variable fonts in `website/assets/fonts` (Anybody with its
width axis, and Hanken Grotesk) using fontkit, so the files need no fonts to display. It uses sharp from
`@mkt/core` to make the PNG and ICO files. The ICO files hold BMP images below 256px and a PNG at 256px, which
Windows tools and installer builders read.

## Website

`website/` is the product website: plain HTML, CSS and a little JavaScript, with no build step, no frameworks, no
external requests and no trackers.

| File | What it is |
|---|---|
| `index.html` | Home: hero with the self-typing poster wall, platforms, the story of one post on five sheets, real app screens, the three autopilot levels as moving belts, feature demos, download, limits and FAQ |
| `get-started.html` | Setup guide: each step of the Windows app as a colour sheet with a moving picture and a step rail, then running from source and what a normal day looks like |
| `privacy.html` | Privacy notice |
| `404.html` | Page not found |
| `styles.css` | All styles; colours match brand/BRAND.md. One light palette on purpose |
| `main.js` | Menu, when animations run (`data-scene` once in view, `data-loop` while on screen), the poster wall, app screen tabs, the setup guide's step rail, copy buttons. The pages work without it |
| `assets/screens/` | Real screens of the dashboard with sample data, in a desktop and a phone (`-m`) size. Retake them when the dashboard changes |
| `assets/fonts/` | Anybody and Hanken Grotesk (woff2) with their OFL licences |

To preview it, serve the folder with any static server, for example:

```
python -m http.server 3300 --bind 127.0.0.1 --directory website
```

Example posts, replies and charts belong to a made-up coffee roaster and are labelled as examples. The app screens are
real, with sample data. The site makes no customer claims.

### Hosting notes

- The Windows download links point at
  `https://github.com/Imaginum-org/Echo/releases/latest/download/Echo-Setup-x64.exe`, so each release must attach a
  file with exactly that name.
- `404.html` uses relative links. If the site is hosted in a subfolder and a missing page is several folders deep,
  its styles won't load; at the site root it works everywhere.
- `og:image` is a relative URL. Some social sites need an absolute one: once the site has a domain, change the
  `og:image` meta tags to the full address.
