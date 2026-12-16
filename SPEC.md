# SPEC — GitHub profile README "made of squares"

Source: public Notion page "Github Readme." (prompt authored by @neev_buildss).
This file is the authoritative build spec. Build exactly this.

## Goal

A GitHub profile README where everything is made of contribution squares: name, face,
stats, streak. Every section is an animated SVG card that builds itself, holds, clears
and builds again. Designed for GitHub dark mode, with a light version too. Can refresh
itself daily with real GitHub numbers via GitHub Actions.

Why SVG: a README cannot run JavaScript, but it can show images, and an SVG can carry
its own CSS animation inside.

## Stack / constraints

- Node.js ES modules (`"type": "module"`), **no framework**.
- Local Node is v24 (>= 22 required). npm registry reachable.
- Dependencies, **pin exact versions**, commit `package-lock.json`:
  - `sharp` — read/derive the photo.
  - `simple-icons` — brand logos.
  - `subset-font` — subset JetBrains Mono per card.
- If `simple-icons` lacks a logo, draw a simple line icon instead.
- Runtime deps only what is needed; no network calls at render time.

## Files

- `profile/config.json` — every detail below. The only file the user edits later.
- `profile/fetch.mjs` — reads public data from the GitHub GraphQL API using
  `GITHUB_TOKEN`: contribution calendar, commits, pull requests, issues, stars, repos,
  followers, language sizes. Writes `profile/data/github.json`.
  No token → print a message and exit **without an error** (exit code 0).
- `profile/render.mjs` — draws every card twice (light and dark) into `profile/cards/`,
  and writes `README.md` at repo root.
- `.github/workflows/profile-cards.yml` — runs daily (cron), on `workflow_dispatch`, and
  on push touching `profile/` (but not `profile/cards/`). Installs, fetches, renders,
  commits only if something changed. Needs `contents: write`, uses built-in
  `GITHUB_TOKEN`.
- `.gitignore` — `node_modules`, `profile/data`.
- `preview.html` (local demo, not pushed as part of README) — shows every card in light
  and dark at GitHub README width (1280 and 630 / 49% / 23% contexts).

Photo: `profile/avatar.jpg`. **It does not exist yet** in this build. `render.mjs` must
fall back to a deterministic procedural placeholder face (same code path, same 40x40
grid) and log a warning; do not crash, do not download anything.

## Identity placeholders (config.json)

- `username`: `your-username` (also used for the "Sample data" state)
- header short name, up to 8 letters: `DUY`
- role, location, about (4 items newest first, as commit messages), stack (up to 16),
  4 projects (name, link, one sentence, main language, 2–3 tags), 4 links — fill with
  clearly-editable placeholders in `config.json`.

## GitHub's rules (must hold)

- Cards load as images: no JavaScript, no hover, no external files. Animate **only**
  with CSS keyframes inside each SVG.
- JetBrains Mono embedded as base64 inside each SVG, **subset** to only the glyphs that
  card uses (use `subset-font`; ship the .ttf in the repo under `profile/fonts/`).
- An SVG cannot have clickable parts: each project and each link is its **own** card
  wrapped in a link in `README.md`.
- `README.md` uses `<picture>` + `prefers-color-scheme` to switch light/dark.
  Widths: full-width cards `width: 100%`; stats/languages and projects in pairs at
  `49%`; link buttons at `23%`. Every image gets alt text.

## Animation

- A card cannot know when it is scrolled to, so every card **loops**:
  build → hold → clear → build again, period **10–14 s**. It must be finished and
  readable for most of that time (hold the finished state roughly half the cycle or
  more).
- Squares pop in one after another with small stagger delays so the build ripples.
- Resting state is always the finished card.
- `prefers-reduced-motion: reduce` → show finished card, no movement (use a media query
  inside the SVG).

## Cards (full width 1280, half width 630)

1. **Header** 1280x420. Left: photo cropped to the face, redrawn as a **40x40 grid** of
   small rounded squares in 7 shades of the accent, plain background = empty squares;
   flip the shade ramp between light and dark so it always reads as a face. Right: the
   name in a **5x7 pixel font** on a grid of squares — the grid starts as a random
   contribution graph, then the name's squares light up left→right and a soft light
   sweeps across them. Role and location underneath.
2. **About** — a `git log --graph` panel. Each line: short hash derived from its text,
   the message, the date. Newest line says `(HEAD -> main)`. The branch line draws down
   as commits appear.
3. **Stack** — 8 square tiles per row, logo + name, flipping in one by one.
4. **Stats** (half width) — commits, PRs, issues, stars, repos as towers of stacked
   blocks dropping in, number on top. **Log scale** so small numbers still show.
5. **Languages** (half width) — 10x10 grid, each square = 1%, filling square by square,
   with a legend.
6. **Streak** — full-year graph; then the longest streak's squares light up day by day.
   Beside it: total contributions, current streak, longest streak with dates.
7. **Projects** — a small heading card, then four half-width cards (repo name,
   description, language dot, tags).
8. **Links** — four small buttons with logos.
9. **Footer** — `git push origin main`, a bar of squares filling up, then
   `Everything up-to-date`.

## Real numbers

Never invent numbers. With no fetched data, use sample data **and** put a small
"Sample data" label on the cards that use it.

## Colours (light / dark)

- Card `#FBF3EC` / `#140A0B`; border `#EAD3CC` / `#2E1A1C`; text `#1E0B0C` / `#FBF3EC`;
  secondary text `#7A5E5A` / `#A98F8B`.
- Square ramp empty→full: `#F1E2DD #F7C6BF #F08A80 #E1141A #9A0B10` /
  `#24100F #5A0D12 #9A1218 #E1141A #FF5A5E`.

## Check it (definition of done)

- `node profile/render.mjs` runs clean, writes README.md + all cards in both themes.
- Every generated SVG parses as XML and has no `<script>`, no external `href`, no
  `<foreignObject>`.
- Local preview page shows the cards in light and dark at README width.
- `README.md` renders the light/dark `<picture>` pairs with alt text.
- Do NOT `git push`, do NOT create a remote, do NOT touch any GitHub account.
