---
name: reelwright-motion
description: Author deterministic, seek-driven motion across GSAP, Remotion, Rive, Skia, anime.js, Three.js, and GLSL shaders in Reelwright using easing/duration tables, exits faster than entrances, masks, shutter angles, seeded randomness, and rand-lint/gate checks. Use when animating scenes, choosing eases or springs, picking a runtime, adding shader transitions, or fixing seekability failures. For making a whole film, the product-video skill (installed as reelwright) is the entry.
---

# Reelwright motion

Every frame must be a pure function of film time `t`. Frames render out of order across parallel pages, so never carry state between frames or run a real-time clock.

## 1. Runtime guide (seek-only)

| Runtime | Use it through | Key rule |
|---|---|---|
| Native KIT | `KIT.easing`, `KIT.spring`, `KIT.keys`, `KIT.stagger`, `KIT.direct` | Default choice; zero extra bundle. |
| GSAP + plugins | `KIT.gsap((tl) => { ... })` | Paused timeline seeked by `g.set(t)`; never call `gsap.to/from/fromTo`, `.play()`, or `gsap.timeline()`. (Not MIT: Webflow licence.) |
| Remotion (opt-in) | `useCurrentFrame() / fps`, `rm/src/kit.js` | Ask about licence first (`docs/playbook/remotion.md`). Use `random('seed')`, never `Math.random()`, timers, or CSS transitions. |
| Rive `.riv` | `KIT.rive(box, { src, animation \| stateMachine, start, dur, inputs })` | Low-level seek API; state machines replay in `1/60` s ticks from film-time `inputs`. Never `new rive.Rive()` or `.play()`. |
| Lottie / anime / Three / Skia | `KIT.lottie`, `KIT.anime`, `KIT.three`, `KIT.skia`, `KIT.animations` | Always `autoplay: false` / `update(t)` only. Never `THREE.Clock`, `setAnimationLoop`, or `lottie.loadAnimation`. |
| GLSL transitions | `KIT.shader(A, B, { shader, t, dur })` / `KIT.cut(CUT, { from: A, to: B, transition })` | 26 WebGL transitions run deterministically on SwiftShader from `t`. Use on reveal/turn moments, not every cut. |

## 2. Craft rules: easing, duration, springs

From `KIT.motionRules` (`docs/playbook/motion-rules.md`):

- **Base enter durations (s):** micro `0.15`, chip `0.2`, icon `0.25`, card `0.3`, panel `0.4`, scene `0.5`, hero `0.6`, ambient `1.2`. Multiply by `KIT.dur(...)` for theme tempo.
- **Distance scaling (`R.distDur(px, base)`):** `0.8×` (50 px), `1.0×` (100 px), `1.2×` (200 px), `1.4×` (400 px), `1.7×` (800 px), `1.9×` (full screen), `2.0×` (beyond).
- **Exits faster than entrances:** `65–75%` of enter duration (`R.exitDur(enter, 0.7)`). Use decelerating eases (`emphasized`, `power3.out`) for enters and accelerating eases (`emphasizedAccel`, `accelerate`) for exits. Never linear on spatial moves.
- **Springs (`KIT.spring`):** `veryStiff` 400/28 (snaps), `stiff` 300/24 (toggles), `standard` 200/18 (default), `bouncy` 150/12 (~17% overshoot), `veryBouncy` 120/7.
- **Stagger budget:** keep group entrances under `0.5 s` total (`KIT.direct` 20 ms stagger / 500 ms budget; `KIT.direct.hierarchy` puts secondary layers at 25–40% travel, one frame behind).
- **Start scale:** never start visible entrances at scale `0`; use `0.93` or masked reveals. Add subtle wind-up with `KIT.anticipate(t, t0)`.
- **Stepped/held time:** use `KIT.step(fps)` for posterized feel and `KIT.hold(t, t0, t1)` for deliberate pauses.

## 3. Reveals, shutter, and determinism

- **Masks over muddy crossfades:** use `KIT.text.split` + `KIT.text.reveal` with `mask` (line-box `clip-path` wipes) or `KIT.cut` / `KIT.shader` transitions. Animate `wght`/`GRAD`/`opsz` via `KIT.text.axes` instead of scaling text.
- **Shutter angle per shot:** with `"motionBlur": true` or `--blur`, register `KIT.shot.shutter(deg, from, to)` at top level (0–360°: crisp UI `90°`, action `270–360°`, default `180°`). Never register inside `render(t)`.
- **Finite repeats and seeded randomness:** compute repeat counts from duration (never `repeat: -1`). Replace `Math.random()` with `KIT.random(seed)`, `KIT.noise`, or `KIT.doodle.hash`.

## 4. Determinism gates

Run before rendering:

- `reelwright rand-lint <name>`: catches `Math.random()`, `Date.now()`, `new Date()`, `performance.now()`, `requestAnimationFrame`, and timers in film scripts (exit 1).
- `reelwright gate <name>`: hashes 16 frames forward, reverse, cached, and cold + checks dead air (exit 1).
- `reelwright audit <name> --motion`: checks `*.motion.json` assertions (exit 1 on failure).
- `reelwright qa <name>`: enforces `seekable`, `seekable-runtimes` (`tools/checks/seekable-runtimes.py` bans GSAP `ScrambleText`, `MotionPath`, `RoughEase`, `from: "random"`, `utils.random`, `autoplay: true`), `hero-ease`, `shot-shutter`, and WARN `motion-rules` (`tools/checks/motion-rules.page.mjs`).
- Browse ideas: `reelwright deck` (46 named moves) and `reelwright gallery` (shotcards and effects).

## Handoffs and references

- Visual direction and frame critique: skill `reelwright-direction`.
- Camera moves in product demos: skill `reelwright-screen-demo`.
- Docs: `docs/playbook/motion-rules.md`, `docs/playbook/motion.md`, `docs/playbook/motion-blur.md`, `docs/playbook/runtimes.md`, `docs/playbook/shader-transitions.md`, `docs/playbook/remotion.md`, `docs/playbook/timing.md`, `docs/playbook/text-rules.md`.
