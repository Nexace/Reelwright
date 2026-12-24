---
name: reelwright-direction
description: Choose a committed visual world before building a Reelwright film and critique rendered frames on stills/sheet.jpg (theme, type pairing, palette, hierarchy, contrast, anti-slop rules, taste/check/audit gates). Use when starting a film's look, picking or drafting a theme, or reviewing stills before rendering. For making a whole film, the product-video skill (installed as reelwright) is the entry.
---

# Reelwright direction

Lock one visual world before writing scenes, then judge every change on rendered frames at delivery size (`stills/sheet.jpg`).

## 1. Commit a visual world before building

Write `"brief"` into `project.json` with: audience, the kind of film (launch/ad, walkthrough, explainer, showcase), one thing to remember, one focal motion moment, theme, type pairing, and what to avoid.

- Match the brief first. Never override a pinned brand palette, font, or era to chase taste rules.
- Pick a theme: `reelwright themes` (27 built-ins), or draft one offline with `reelwright theme-brief "<what the product is>" <name>`. From a site or moodboard you own: `reelwright theme-from <url|image> <name>`.
- Compare alternatives on one sheet: `reelwright remix <name>` (3 furthest themes across 16x9, 9x16, 1x1).
- Validate brand assets and palette contrast: `reelwright brand <name> check` (fails on invalid colour, ink on bg < 4.5:1, missing logo, small raster logo, missing alpha or SVG `viewBox`).
- Choose one focal motion moment (the reveal, payoff, or signature transition). Keep surrounding shots restrained.
- Test colour grades side by side when grading footage: `reelwright grade-compare <image|video> --presets grade`.

## 2. Frame critique rubric (`stills/sheet.jpg`)

Run `reelwright audio <name>` first (if voiced), then `reelwright stills <name>`, and inspect `stills/sheet.jpg` yourself before showing the user. Use `reelwright stills <name> --zoom "<selector>"` for tight detail checks.

- **Hierarchy:** one clear focal point per frame. Secondary elements recede by size, weight, or opacity.
- **Contrast:** body text ≥ 4.5:1, large text (≥ 32 px `KIT.u`, or bold ≥ 24 px `KIT.u`) ≥ 3:1 against real pixels behind it.
- **Type scale:** target `84 * KIT.u` min headlines and `44 * KIT.u` min supporting copy for phone viewing; `KIT.fitText` prevents overflow. Never fake weight by scaling glyphs.
- **Spacing and balance:** keep copy inside `KIT.safe`; avoid everything bunched on one side (`> 28%` off-centre for ≥ 1 s) or frames that sit `< 2%` empty or `> 85%` cramped.
- **Temporal rhythm:** check consecutive stills across cuts and transitions, not one hero frame in isolation. Confirm one accent colour and consistent theme fonts throughout.
- **Labelling:** invented numbers carry `"Illustrative data"`, AI media carries `KIT.aiLabel(el)`.

## 3. Anti-slop list

Reject default AI-looking compositions unless the brief explicitly asks for them:

- Icon + heading + blurb card grids repeated across scenes.
- Gradient-filled headline text with no material reason.
- Decorative glassmorphism cards over busy backgrounds that drop text contrast.
- Emoji used as UI icons instead of clean SVG shapes, typography, or `KIT.doodle` marks.
- Unchosen pill kickers above every headline.
- Hand-held camera drift over product UI shots or competing hero moves in the same frame.

## 4. Gates and checks

Run before rendering (`reelwright all`):

- `reelwright check <name>`: text clipped, outside frame, covered, or in caption row (exit 1 on findings).
- `reelwright audit <name> --contrast`: WCAG AA contrast against actual rendered pixels behind every visible text, with suggested replacement colours.
- `node tools/checks/taste.page.mjs projects/<name>`: WARN-only check for `motion` spikes/dead stops, `balance`, `empty`/cramped frames, `contrast`, and `pacing`.
- `node tools/checks/taste-shotcards.page.mjs projects/<name>`: advice per `KIT.shotcards` helper used.
- Optional opt-in aesthetic checks (`"qa": {"aesthetic-rules": true}`): `node tools/checks/aesthetic-rules.page.mjs projects/<name>` checks wordmark 1 s hold, ≤ 3 beat hits, caption/text min heights, and locked camera on product shots.
- Show an offline preview with `reelwright embed <name>` once stills pass.

## Handoffs and references

- Motion curves and runtime determinism: skill `reelwright-motion`.
- Story pacing, hooks, and copy: skill `reelwright-launch-film`.
- Final encode and ship gates: skill `reelwright-delivery`.
- Docs: `docs/playbook/themes.md`, `docs/playbook/theme-brief.md`, `docs/playbook/grading-effects.md`, `docs/playbook/text-rules.md`, `docs/recipes/README.md`, `docs/recipes/shotcards/README.md`.
