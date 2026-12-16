# Nguyen The Duy

Everything below is an animated SVG made of contribution squares. No JavaScript, no
hover states, no external assets — each card carries its own CSS keyframes and its own
subset of JetBrains Mono as base64. Cards loop every 12s and hold the finished state
for most of the cycle; `prefers-reduced-motion: reduce` shows the finished card only.

> **Sample data.** `profile/data/github.json` does not exist yet, so the stats,
> languages and streak cards are drawn from bundled sample numbers and labelled
> “Sample data”. Run `npm run fetch` with a `GITHUB_TOKEN` to replace them with real
> numbers, then `npm run render`.

<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/header-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/header-light.svg"><img src="profile/cards/header-light.svg" alt="Nguyen The Duy — face and name drawn as a grid of contribution squares" width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/about-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/about-light.svg"><img src="profile/cards/about-light.svg" alt="git log --graph of the last four things I shipped" width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/stack-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/stack-light.svg"><img src="profile/cards/stack-light.svg" alt="The tools I reach for, one flipping tile each" width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/stats-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/stats-light.svg"><img src="profile/cards/stats-light.svg" alt="Commits, pull requests, issues, stars and repos as block towers, log scale" width="49%"></picture> <picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/languages-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/languages-light.svg"><img src="profile/cards/languages-light.svg" alt="Language breakdown as a 10x10 grid where each square is one percent" width="49%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/streak-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/streak-light.svg"><img src="profile/cards/streak-light.svg" alt="A year of contribution squares, the longest streak lit up day by day" width="100%"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/projects-heading-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/projects-heading-light.svg"><img src="profile/cards/projects-heading-light.svg" alt="projects" width="100%"></picture>

<a href="https://hanzi.stonerduy.com"><picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/project-1-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/project-1-light.svg"><img src="profile/cards/project-1-light.svg" alt="hanzi — Hanzi lookup: pinyin, Sino-Vietnamese, radical, stroke count and stroke order for 9,565 characters." width="49%"></picture></a> <a href="https://github.com/stoner-lab/otchet-skill"><picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/project-2-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/project-2-light.svg"><img src="profile/cards/project-2-light.svg" alt="otchet — Agent skill that builds a Russian coursework report end to end: cover, TOC, figures, DOCX plus PDF, then self-checks it." width="49%"></picture></a>

<a href="https://github.com/stoner-lab"><picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/link-1-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/link-1-light.svg"><img src="profile/cards/link-1-light.svg" alt="GitHub" width="23%"></picture></a> <a href="mailto:stonerduy@gmail.com"><picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/link-2-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/link-2-light.svg"><img src="profile/cards/link-2-light.svg" alt="Email" width="23%"></picture></a>

<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/footer-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/footer-light.svg"><img src="profile/cards/footer-light.svg" alt="git push origin main — everything up-to-date" width="100%"></picture>

---

<sub>Built from `profile/config.json` and bundled sample data — edit that file, run `npm run render`, commit. Cards refresh daily in CI.</sub>
