---
name: product-video
description: Make, edit, rebuild or render product videos and motion-graphics films with Reelwright (scripted screen recordings, voiceover, beat-synced edits, a live preview page to show in the chat, a taste check, mp4 output). Use when the user asks for an app walkthrough, launch film, explainer, promo video, or wants to rebuild or re-render a film in this repo.
---

# Reelwright

Build films with the `pvk` wrapper (`bin/pvk`). It runs `video.sh` from any folder and puts Homebrew's ffmpeg on PATH. If `pvk` is not on PATH, run `bin/pvk` from the repo root.

## Commands

`pvk <command> [name]` is the same as `./video.sh` (or `node bin/reelwright.mjs` on Windows). The default project is `projects/example`; `pvk` with no command prints every command (README → Every command).

- **Try first:** `pvk make "<brief>" [--audience a] [--length s] [--voice|--music-only]`: from one sentence it picks the template (a URL → `from-url`, `--folder` → `slideshow`, promo/launch/teaser → `promo`, demo/app → `new`, explainer/motion → `new --renderer hyperframes`) and a theme, drafts the lines (`script: …` in the brief is split into lines; otherwise marked `[DRAFT]` placeholders to replace) and prints the plan. Show the plan and lines to the user; re-run with `--yes` to create `projects/<name>` with AGENTS.md/CLAUDE.md in it. Offline; it never renders or pays. docs/playbook/make.md.
- `pvk new <name>` (pvk renderer, screen recordings), `--renderer hyperframes` (motion graphics) or `--renderer remotion` (opt-in React, see Rules). README → Renderers says which.
- `pvk from-url <url> <name>`: draft a HyperFrames film from a site you own; `pvk theme-from <url|image> <name>`: draft a theme from a page or image.
- `pvk beats <name> import <file.csv|timeline.json>` / `export [file.csv]`: beat-sheet round trip with `project.json` (`--replace` to overwrite).
- `pvk gen <name> --provider higgsfield "<prompt>" --out assets/<file>`: optional, paid AI media. See Rules.
- `pvk themes` (27), then `"style"` in `project.json`; some are HyperFrames frame presets (docs/playbook/themes.md). `pvk remix <name>` shows other themes and formats on one sheet. `pvk theme-brief "<what the product is>" <name>`: offline draft theme from a one-line brief (palette, fonts, what to avoid); show the user what it picked.
- `pvk add --list [tag]`; `pvk add <name> <component|block>`: a HyperFrames catalog component goes to `hf/blocks/` (use `KIT.block`), a block to `hf/compositions/` (use `KIT.mount`, hyperframes films only). It prints the variables and the usage line. docs/playbook/blocks.md.
- `pvk audio <name>`: after script or voice changes. `pvk film <name>`: after edit changes.
- `pvk all <name>`: everything from recording to mp4, ending with `qa`. Renders take minutes, so run it in the background.
- `pvk stills <name> [t,t,...]`: preview frames. `pvk preview <name>`: live scrubber for the user. `pvk studio <name>`: local editor on :4175 for lines, gaps, style and raw project.json (never film.js); docs/playbook/studio.md.
- `pvk embed <name>`: one self-contained preview page, `projects/<name>/out/embed.html` (film + mix in the HyperFrames player, no network). Show it in the chat; `#12.5` opens it on a moment.
- `node tools/checks/taste.page.mjs projects/<name>`: taste check before rendering (motion jerk, balance, empty space, contrast, pacing). WARN only.
- `pvk qa <name>`: blank frames, jumps and the gates (loudness, captions, flash, illustrative, seekable), plus HyperFrames lint for hyperframes films (docs/playbook/qa-lint.md). A FAIL exits 1.
- `pvk manim <name> install [ce|gl] --yes | doctor | render | verify`: optional Manim scenes (`KIT.manim`, docs/playbook/manim.md). `install` downloads into the shared `.venv-manim`, so only with `--yes` and the user's go-ahead; `all` does not run `render`, so run it after `sched`.
- `pvk verify <name>`: inputs and frames still match the manifest.
- `pvk clean <name>`: delete frames, stills and the frame cache (gigabytes), keeping the mp4.
- Variants and per-run data: `pvk batch <name> rows.csv` (one film per row of composition variables), `--props '{...}'` or `--variables '{...}'` on any command, `pvk props <name> check`; `pvk compare a b --at t,t` and `pvk grade-compare <image>` put variants side by side; `pvk stills <name> --zoom "<selector>"` (or `--range`, `--against ref.mp4`) is `stills2`. docs/playbook/variables.md.
- Before the render: `pvk check <name>` (text clipped or covered), `pvk audit <name>` (contrast, motion assertions), `pvk gate <name>` (determinism, dead air), `pvk rand-lint <name>` (clocks and `Math.random` in your scripts), `pvk arc <name>` (energy arc), `pvk preflight <name>` (disk), `pvk deck` (46 named moves to start an edit from). After it: `pvk ship <name>`, `pvk verify-av <name>`, `pvk beatsync <name>`, `pvk qa-strict <name>` (CI mode), `pvk diff ref.mp4 out.mp4`, and `pvk review <name>` for the clean-context reviewer (docs/playbook/final-review.md). docs/playbook/delivery.md, shotcraft-lints.md.
- Sound and media: `pvk audiofx`, `pvk audio-clip`, `pvk spectrum`, `pvk audio-report`, `pvk narrate` (cloud providers are paid: `--yes` only after the user's go-ahead), `pvk captions <name> <caption-component>`; `pvk animimg`, `pvk add-lottie` (`--inline`: one plain JSON), `pvk measure`, `pvk face`, `pvk reverse`, `pvk transcode`, `pvk range`, `pvk capture` / `pvk capture-trio` (only pages the user owns); `pvk promo <name>` starts the Ink Press template; `pvk brand <name> check`; `pvk code <name> highlight <file>` and `pvk manim-lint <name>`. docs/playbook/audio-fx.md, codecs.md, lottie.md, manim-native.md.
- Options: `--style <name>`, `--formats 16x9,9x16,1x1,4x5,16x10`, `--as webm|mov|gif|apng|png|hls` (extra output beside the mp4), `--lang <code>`, `--no-cache`.

## Workflow: brief → script → stills → taste → preview → render

1. **Brief.** Ask for the audience, length, voice or music-only, the one thing to remember, and what must be shown. Put it in `project.json` as `"brief"`.
2. **Script.** Write the VO lines into `projects/<name>/project.json` and show them to the user before building. A spreadsheet script: `pvk beats <name> import sheet.csv`.
3. **Build the scenes.** `pvk new <name>` (with `--renderer hyperframes` for motion graphics), then adapt `record.mjs` (the take) and `film/film.js` (or `hf/film.js`). Start each scene from a recipe in `docs/recipes/` (proven patterns, each with a still) and pick a theme (from `pvk themes`, or `pvk theme-brief` from the brief's product type). Heavier pieces: `pvk add` blocks, runtimes (`KIT.gsap`, `KIT.lottie`, `KIT.anime`, `KIT.three`; docs/playbook/runtimes.md). After `new`, set `title` and `out` in `project.json` and drop the copied `langs` block. For a HyperFrames film, start `hf/index.html` from `docs/recipes/film/hf/index.html` and paste the "Shared setup" from `docs/recipes/README.md` into `hf/film.js`, replacing the template's scenes.
4. **Stills.** `pvk audio <name>` first (the voiceover needs internet; stills need its timings), then `pvk stills <name>` (after a script edit: `pvk audio` again; after a film.js edit: `pvk sched`); read `stills/sheet.jpg` yourself before showing anything.
5. **Taste.** `node tools/checks/taste.page.mjs projects/<name>` (and `node tools/checks/taste-shotcards.page.mjs projects/<name>` for a film that uses `KIT.shotcards`). Fix every line (or say why the shot wants it): a `motion` jump or dead stop means missing easing, `balance`/`empty` mean recompose, `contrast` means recolour, `pacing` means re-time or trim the line.
6. **Preview in the chat.** `pvk embed <name>`, then show `projects/<name>/out/embed.html` to the user: in the desktop app send it as a file with `display: "render"` (side panel), or publish it as a private artifact (≤ 16 MB); with neither, give the user the path to open in a browser. `embed` prints only problems (WARN lines); silence means it played with no network. Iterate 3-6 until they're happy; re-run `embed` after each change.
7. **Render.** `pvk all <name>` in the background. Fix every FAIL gate and look at frames around every time QA flags; WARN lines (taste, overlap, tiny-text, wordy, dark, HyperFrames lint) are worth fixing: `overlap` during a crossfade means the scenes overlap too long (shorten the crossfade or fade one out first); `variety` means another film here has the same look (pick another with `pvk remix <name>`, or say why it stays).
8. Report the mp4 path from `project.json` → `out`. Then `pvk clean <name>`.

## Rules (from AGENTS.md)

- Every timing in `film.js` (pvk or `hf/`) comes from `W()`, `V()`, `clip.filmAt()`, recorder marks, or `KIT.snap()`. Never hard-code seconds.
- `render(t)` must be a pure function of `t`. See `docs/PLAYBOOK.md`.
- Never let a recording perform a real write (publish, pay, send). Mock it.
- Label fake numbers "Illustrative data" unless the user says otherwise.
- Put `KIT.aiLabel(el)` on every AI-generated still or clip. `pvk gen` is optional and paid (`docs/CONNECTORS.md`): use it only when the owner asks for generated media, show them the estimate it prints, and never pass `--yes` or make a paid call without asking first. No build step calls it.
- Remotion is opt-in and not open source (company licence above 3 people): use `--renderer remotion` only when asked or needed, and tell the user about the licence first (docs/playbook/remotion.md); it installs per project only after a typed yes, never in CI. Never edit `vendor/hyperframes/` for a film. Don't change `tools/` for a single film. Put film-specific work in that project's `film.js`.

Phase 11 kit modules (every page is listed in docs/playbook/README.md; `pvk docs <topic>` prints one):
- Shot cards: `KIT.shotcards.<helper>` returns `{ el, end, set(t) }` (88 cards, camera, opening, outro, transition, rhythm, typography, UI entrance, data, effects, interaction): pick one in docs/recipes/shotcards/README.md or b-index.md, call `set(t)` from `render(t)`. The taste step prints advice per helper used (`node tools/checks/taste-shotcards.page.mjs projects/<name>`).
- Rules and parts: `KIT.motionRules` (duration and distance scaling, easing and state-feedback tables; motion-rules.md), `KIT.components` (info strip, odometer, flash cut, ticker, clip card; kit-components.md), `KIT.dotLottie` and the Lottie rules (lottie.md), `KIT.vars()` and `KIT.props()` (variables.md, codecs.md).
- Camera and time: `KIT.shot.keys`, `KIT.timeRemap`, `KIT.world` (one canvas, one camera; docs/recipes/one-world.md), `KIT.morph.handoff`, `KIT.shoot(el, state, { sharp: true })`, `KIT.velocityAt` / `KIT.lagged` / `KIT.dampedSettle` (camera-time.md, shotcraft-lints.md); `KIT.interpolate`, `KIT.random(seed)`, `KIT.noise`, `KIT.shape`, `KIT.fitText`, `KIT.player` (timing.md).
- Text, media and effects: `KIT.readS`, `KIT.scaleArea`, `KIT.animatedImage` (text-media.md), `KIT.level` / `KIT.spectrum` / `KIT.waveform` after `pvk spectrum`, `KIT.fx.*` colour, blur, lighting, distortion, patterns and reveals (effects.md), safe-area text sizes (text-rules.md). `KIT.math` tables, matrices, graphs and 3D extras from Manim (manim-native.md).

Craft beyond the layouts is in `docs/PLAYBOOK.md`: `KIT.shot.*` camera moves, `KIT.doodle.*` hand-drawn marks (theme `doodle`), `KIT.math.*` charts, curves and equations, and `KIT.easing` / `KIT.spring` / `KIT.keys` for motion. The craft layer on top: `KIT.direct` (entrance budget + hierarchy), `KIT.anticipate`, `KIT.step` / `KIT.hold`, `KIT.spring({ visualDuration, bounce, velocity })` and `KIT.spring.presets`, `KIT.text.split` / `KIT.text.reveal` / `KIT.text.axes` (masked line reveals, tracking, variable axes), `KIT.hit` (snap to a detected onset), `KIT.shot.focus` (rack focus), `KIT.shot.shutter` (per-shot shutter angle), `KIT.mark` / `KIT.until` / `KIT.dur` (named VO markers), `KIT.cut` (cut-centred transition windows), `KIT.easing.svg`, `KIT.range().retime()`, `KIT.noise` and `KIT.stagger` (seeded noise and grid stagger) — timing.md, text-rules.md, sound.md, shader-transitions.md, qa-lint.md. Output and formats: docs/playbook/output-formats.md.

## Craft skills (load the one for the step you are on)

- `reelwright-direction`: visual world in `project.json` brief, theme choice, `stills/sheet.jpg` critique, anti-slop list, `check` / `audit --contrast` / `taste` gates.
- `reelwright-sound`: `KIT.cue` SFX kinds, peak alignment, repeat variation, music beds and drop, ducking, `-14` LUFS target, `audio-report`, `verify-av`, cue sheet.
- `reelwright-motion`: seek-driven GSAP, Remotion, Rive, Skia, Lottie, anime, Three, and GLSL shaders, easing/duration tables, shutter, `rand-lint` / `gate`.
- `reelwright-screen-demo`: scripted `record.mjs` takes, cursor glides, click ripples, punch-ins, magnifier, mock writes, `W()` retiming, device frames.
- `reelwright-launch-film`: 3-part 0–3 s hook, story beats, audience pace, anti-slop copy, camera craft, mute-first, 9:16 safe zones, `--formats`.
- `reelwright-delivery`: x264/codec defaults, two-pass GIF, `transcode`, `qa`/`qa-strict`, `verify-av`, `beatsync`, `diff`, `review`, `ship`, `clean`.

## References (load the one you need)

docs/playbook/skill-references.md maps each topic (film, captions, overlays, motion, look, sound, story, storyboard, review, format, runtimes) to its page and commands. Prompts for data and maps, recreating a reference and editing existing footage: docs/playbook/prompting-*.md. Extra recipes: docs/recipes/pr-to-video.md, lyric-video.md, faceless-explainer.md. Commands for scripting and the catalog: `catalog`, `captions`, `check`, `doctor`, `browser`, `compositions`, `docs`, `audio-report`, `json` (skills `reelwright-cli` and `reelwright-registry`). Craft skills: `reelwright-direction`, `reelwright-sound`, `reelwright-motion`, `reelwright-screen-demo`, `reelwright-launch-film`, `reelwright-delivery`. The recipe index, including the shot cards, is docs/recipes/README.md.

Read `README.md` and `docs/PLAYBOOK.md` before a real film.
