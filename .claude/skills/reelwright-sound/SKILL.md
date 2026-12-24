---
name: reelwright-sound
description: Design and mix sound for a Reelwright film using offline synthesized KIT.cue SFX, peak alignment, repeat variation, ducking, music drops, loudness targets, audio-report, verify-av, and cue sheets. Use when adding SFX, tuning a music bed or ducking, syncing hits to audio onsets, or fixing loudness/A-V sync checks. For making a whole film, the product-video skill (installed as reelwright) is the entry.
---

# Reelwright sound

Reelwright synthesizes all SFX and built-in music beds offline in numpy (`tools/mix.py`, `tools/music.py`). Default to this royalty-free library.

## 1. Choose `KIT.cue(t, kind, gain)` per visual event

Register cues once at load, timed from `W()`, `V()`, `clip.filmAt()`, `KIT.snap()`, `KIT.mark()`, or `KIT.hit()`:

- UI presses and switches: `click`, `tap`, `pop`, `toggle`.
- Typing and capture: `tick`, `typing`, `shutter`.
- Arrivals, success, highlights: `notification`, `chime`, `sparkle`, `bubble`.
- Paper and hand-drawn films: `paper`, `scratch`.
- Movement (light to heavy, falling): `swish`, `whooshsoft`, `whoosh`, `whooshfast`, `whooshdeep`, `whooshdown`.
- Big hits and breaks: `riser`, `impact`, `thud`, `subdrop`, `glitch`.

## 2. Peak alignment, variation, and restraint

- **Peak-aligned automatically:** `tools/mix.py` starts each sound early so its peak lands on `t` (`whoosh` 0.3 s, `riser` 1.45 s, `whooshdeep` 0.4 s, `whooshsoft` 0.25 s, `whooshfast`/`sparkle`/`notification` 0.12 s, `swish` 0.08 s, `paper` 0.07 s, `toggle` 0.06 s, `subdrop` 0.03 s, `bubble` 0.01 s). Pass the visual hit time, not an offset.
- **Repeat variation:** new kinds (`tick`, `typing`, `paper`, `scratch`, `swish`, `shutter`, `sparkle`, `whooshsoft`, `whooshfast`, `whooshdeep`, `subdrop`, `toggle`, `notification`, `bubble`, `thud`) repeated within 0.5 s alternate pitch (0, +1, −1 semitone) and step down `×0.8` each. Enable `"qa": {"sfx-repeat": true}` to check repeats via `tools/checks/sfx-repeat.py`.
- **One big phrase per film:** keep to one `riser` and one `subdrop` (`tools/mix.py` warns if a film has more). Classic close: `riser` → `impact` → `sparkle`.
- **Per-cue fades:** cues accept `fadeIn` and `fadeOut` in seconds; `project.json` also supports `fx` (`vo`, `music`, `sfx`, `lines`), `automation` (`gain`, `cutoff`, `fade_in`, `fade_out`), and `limiter`.

## 3. Music beds, drop, and ducking

Set `"music": { "style": ... }` in `project.json` (or supply a licensed track via `music.file` and run `reelwright beatgrid <name>`):

- `chill` (100 BPM): pad, pluck arpeggio, soft kick (default).
- `drive` (100 BPM): four-on-the-floor, supersaw stabs, filtered intro, drop.
- `house` (124 BPM): offbeat hats, clap on 2 and 4, sidechain pump, chord stabs.
- `hiphop` (90 BPM): boom-bap, swung 16th hats, sub bass, mellow keys.
- `drive`, `house`, and `hiphop` honour `drop_bar` (time the reveal to the drop) and `end_bar` (final chord + boom). `music.bpm` overrides tempo.
- **VO ducking:** music ducks automatically under speech (`music.duck_db`, default `-10` dB; bridges gaps < 0.6 s).
- **SFX ducking:** music ducks `-6 dB` (30 ms down, 300 ms up) under `subdrop`. Set `"music": { "duck_sfx": true }` to duck under `impact` and `riser` too.

## 4. Mix targets and checks

- **Targets:** `project.json` `"loudness"` defaults to `-14` LUFS. `tools/mix.py` normalises with `loudnorm=I={lufs}:TP=-2.5:LRA=11` to keep safe headroom under the encoder.
- **QA gate:** `reelwright qa <name>` requires integrated loudness within `±1` LU of target and true peak `≤ -1` dBTP on the delivered mp4.
- **Build & inspect:**
  - `reelwright audio <name>`: rebuilds `vo`, `sched`, `info`, `music`, and `mix.wav`.
  - `reelwright info <name>`: writes the cue sheet in `timeline.json` (`cues`, `VO`, `DUR`).
  - `reelwright audio-report <file> [--at t] [--json]`: onsets, loudness sections, and tempo.
  - `reelwright beatsync <name> --write`: measures hits on the mp4 and writes `music/onsets.json` so `KIT.hit(t, { band: 'snare' })` snaps cuts to real onsets.
  - `reelwright verify-av <name>`: checks AAC priming, global offset, and lag per SFX cue (WARN past 1 frame).
  - `reelwright audiofx --list`: inspect offline audio FX rack presets and jobs; `reelwright spectrum <file>` exports FFT bands for `KIT.level` / `KIT.spectrum` / `KIT.waveform`.
  - `reelwright silence <media> [--noise auto] [--trim out.wav]`: find or trim leading/trailing silence.
  - `reelwright marks <name>`: regenerate `marks.json` for `KIT.mark`, `KIT.until`, `KIT.dur`.

## 5. Paid/generated audio policy

Default to the offline `KIT.cue` library and free `edge-tts` (`vo`). Generated external SFX (such as ElevenLabs SFX) are not built into Reelwright; only generate or import them if the user explicitly asks and approves any cost. For cloud narration providers (`reelwright narrate speak --yes`), show character count and get the user's yes before passing `--yes`.

## Handoffs and references

- Final delivery checks and encode: skill `reelwright-delivery`.
- Cutting visuals to words and beats: skill `reelwright-launch-film`.
- Docs: `docs/playbook/sound.md`, `docs/playbook/audio-fx.md`, `docs/playbook/video-audio.md`.
