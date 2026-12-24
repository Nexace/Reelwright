---
name: reelwright-launch-film
description: Structure launch films, promos, and teasers in Reelwright with a three-part 0-3 s hook, story beats, audience pacing, specific anti-slop copy rules, purposeful camera craft, mute-first readability, 9:16 safe zones, and --formats variants. Use when planning a launch script, pacing an ad or promo, writing on-screen copy, or adapting a film to vertical social formats. For making a whole film, the product-video skill (installed as reelwright) is the entry.
---

# Reelwright launch film

Start fast with `reelwright make "<brief>" --audience <a> --length <s>` (plan only; `--yes` creates the project) or `reelwright promo <name>` for the 36 s Ink Press template.

## 1. Hook in 0–3 s (three non-repeating parts)

Open on the point, never a logo spinner or loading state. Combine three distinct jobs in the first 3 s:

- **Visual action:** show the tension, outcome, or striking UI state immediately at `t = 0`.
- **VO line:** state the problem or payoff in concrete terms (no throat-clearing).
- **On-screen caption:** deliver the scannable punchline or stat, not a word-for-word transcript of the VO.

## 2. Story beats and audience pacing

Default arc for a launch film (a story plan, not a gate; `reelwright arc <name> --mix` separately checks the film's energy arc):

1. **Hook (~10%):** stop the scroll, name the stakes.
2. **Grind / tension (~20%):** show the friction briefly.
3. **Reveal (~15%):** land the product on the music drop (`drop_bar`) with one signature transition or camera move.
4. **Features (~25%):** 2–3 tight proofs that climb in energy with brief breaths between.
5. **Payoff (~15%):** clear outcome, loudest moment.
6. **End card (~15%):** product name, crisp CTA, still and opaque for ≥ 1 s.

Adapt pace to the audience:

- **Social launch / teaser (10–30 s):** cut on every bar or beat (`KIT.snap()`, `KIT.hit()`), tighter lines, louder drop.
- **Partner / sales pitch (30–60 s):** longer holds for charts and claims, clear chapter rhythm.
- **Meeting room / keynote (45–90 s):** breathing room between beats, readable from the back row.

Script round-trip from a spreadsheet: `reelwright beats <name> import sheet.csv`.

## 3. Copy rules

- Use specific, falsifiable claims and the exact product name. Write the CTA as one concrete action.
- Cut AI tells: no `"it's not X, it's Y"` contrasts, forced triads, inflated claims, or stock hype phrases.
- Label invented numbers `"Illustrative data"` (QA `illustrative` gate). Record real claims in `project.json` `"facts"` (`claim` + `source`) for `ship` checks.
- Keep VO pace comfortable (`taste.page.mjs` flags lines over `6.5` words/s).

## 4. Camera craft, mute-first, and 9:16 safe zones

- **Camera:** favor slow, purposeful push-ins, crisp holds, and deliberate pull-backs (`KIT.shot.keys`, `KIT.camAt`). Avoid constant drift or > 3 whole-frame beat hits (`aesthetic-rules` R4).
- **Cut on words and beats:** anchor scene changes to `W()`, `WE()`, `KIT.snap()`, and `KIT.hit()`. Measure final alignment with `reelwright beatsync <name>`.
- **Mute-first:** film must read clearly with sound off. Use `KIT.subtitles` (≤ 2 lines, contrast ≥ 4.5:1) or catalog captions via `reelwright captions <name> <caption-component>`. Target `84 * KIT.u` headlines and `44 * KIT.u` supporting text (`docs/playbook/text-rules.md`).
- **9:16 safe zones:** lay content inside `KIT.safe` (vertical keeps top `12%`, bottom `20%`, sides `8%` clear). `reelwright ship <name>` runs `safe-zone` (WARN) against real app overlays: top `13%`, bottom `22%`, right rail `12%` (`38–80%` height). Also verify `reelwright check <name> --caption-zone`.
- **Multi-aspect variants:** render variants from one edit with `--formats 16x9,9x16,1x1,4x5,16x10` (or any even `WxH`). Check every rendered format's stills, not just 16x9.

## Handoffs and references

- Visual world and frame critique: skill `reelwright-direction`.
- Sound beds, drop, and riser/impact phrase: skill `reelwright-sound`.
- Final QA and delivery checklist: skill `reelwright-delivery`.
- Docs: `docs/playbook/make.md`, `docs/playbook/text-rules.md`, `docs/playbook/camera-time.md`, `docs/playbook/shotcraft-lints.md`, `docs/playbook/output-formats.md`, `docs/recipes/hook-title.md`, `docs/recipes/end-card.md`, `docs/recipes/ink-press-promo.md`, `docs/recipes/faceless-explainer.md`.
