---
name: reelwright-screen-demo
description: Build scripted product walkthroughs and screen demos on Reelwright's CDP recorder using eased cursor paths, click ripples, punch-ins, magnifier lenses, typing cadence, mock writes, VO word timing W(), recorder marks, device frames, and beat-synced cuts. Use when recording a web or mobile app take or editing a demo film with clips. For making a whole film, the product-video skill (installed as reelwright) is the entry.
---

# Reelwright screen demo

Reelwright records a product once as a repeatable Playwright take (`projects/<name>/record.mjs`), then retimes it in `film/film.js` to the voiceover and music beat.

## 1. Record a clean, safe take (`record.mjs`)

- Start from `reelwright new <name>` (`pvk` renderer). Each project owns `record.mjs` (CDP `Page.startScreencast` at `2×` `deviceScaleFactor`, writing `clips/flow/f*.jpg`, `index.json`, and `film/clip.js`).
- **Mock every write:** never let a recording publish, pay, send email, or delete real data. Route to a local fixture (`demo-app/`) or intercept write requests with mock responses.
- **Log three streams:**
  - `marks`: named moments (`mark("open")`, `mark("filter")`, `mark("inspect")`, `mark("end")`).
  - `taps`: clicks/taps with `{ name, x, y, t }`.
  - `moves`: sampled pointer positions `{ t, x, y }` along an eased glide between targets (see `projects/dashboard/record.mjs`).
- **Wait before rolling:** await `networkidle` and image decode so assets do not pop in mid-take. Nudge the mouse 1 px after a static pause if you need CDP to emit a frame.
- **Typing cadence:** type character-by-character with steady `wait(ms)` (e.g. `~70 ms` per char) so input reads clearly when retimed.
- Run `reelwright record <name>` to produce `clips/flow/` and `film/clip.js`. For static landing-page tours you own, use `reelwright capture <url>` or `reelwright capture-trio <url> <out_dir>`.

## 2. Retime to VO words and beats

Anchor clip time to film time with `KIT.clip(CLIP, [[clipT, filmT], ...])`:

- Pair each tap or mark with its spoken word using `W(line, word)`, `WE(line, word)`, `V(line)`, or `KIT.snap(t)`.
- `clip.speeds` logs playback rates between anchors and warns outside `0.4–2.5×` — tighten gaps or adjust anchors if a segment crawls or races.
- Use `clip.frameAt(clip.clipAt(t))` inside `render(t)` to swap frames cleanly.
- Snap major cuts or clicks to real music hits with `KIT.hit(t)` after `reelwright beatsync <name> --write`.

## 3. Device frames, cursor, ripples, punch-ins

Built-in helpers in `tools/engine.js`:

- **Phone frame:** `KIT.phone({ w, h, bar })` renders a status bar, clipped screen, and built-in tap ripple (`.kit-tap`, 0.6 s decay) whenever you pass `clip.taps`. Zoom inside the screen with `cam = { z, fx, fy }` via `KIT.camAt(keys, t)`.
- **Browser frame:** `KIT.browser({ w, h, url })` adds window chrome (`52 px` title bar), URL bar, and clipped view area. Map page coordinates `(x, y)` to `(x, y + 52)` inside the rig.
- **Cursor:** `KIT.cursor(parent)` draws a crisp SVG cursor driven by `clip.pointerAt(ct)` (eased in/out between logged `moves`) with press scale via `.set(x, y, down, op)`.
- **Click ripples (desktop):** add a ripple element positioned at `rip.x`, `rip.y + 52` expanding and fading over `0.5 s` after `rip.ft` (`projects/dashboard/film/film.js`).
- **Focus punch-ins:** either scale the whole device wrap around the active control while typing, or key `{ t, z/s, fx, fy }` through `KIT.camAt` to zoom smoothly into small buttons.
- **Detail callout:** `KIT.magnifier(KIT.stage, size)` opens a round zoomed lens over tiny UI text or badges on the spoken cue.
- **Typing overlay note:** Reelwright has no built-in keystroke HUD in `record.mjs`. For animated typed prompts or shortcut badges, use `KIT.typewriter` or a small DOM badge keyed to `clip.filmAt()`.

## 4. Pair with sound and captions

- Queue `KIT.cue(q.ft, 'tap', 0.8)` or `'click'` on every `clip.taps` entry; add `'whoosh'` before camera punch-ins and `'typing'` / `'pop'` on typed inputs and callouts.
- Add karaoke captions via `KIT.subtitles([...])` (kept clear of the focal UI).
- Verify with `reelwright sched <name>`, `reelwright stills <name>`, and `reelwright preview <name>` before rendering.

## Handoffs and references

- SFX alignment and ducking: skill `reelwright-sound`.
- Visual direction and contrast: skill `reelwright-direction`.
- Motion easing and blur: skill `reelwright-motion`.
- Examples: `projects/example/record.mjs`, `projects/example/film/film.js`, `projects/dashboard/record.mjs`, `projects/dashboard/film/film.js`.
