---
name: reelwright-delivery
description: Encode, verify, and ship finished Reelwright films with the real x264/codec defaults, two-pass GIF output, transcode knobs, hardware encoding, qa/qa-strict, verify-av, beatsync, diff, review, ship manifest, and clean. Use when tuning final render quality, hitting file-size caps, exporting GIF/WebM/ProRes/HLS, or running the delivery checklist. For making a whole film, the product-video skill (installed as reelwright) is the entry.
---

# Reelwright delivery

Verify pixels, audio, sync, and metadata on the delivered mp4 before reporting the path and running `clean`.

## 1. Encode defaults (what `encode` already gives you)

- **Frames:** PNG intermediates (`frames/f%05d.png` on `pvk` and HyperFrames) with `--font-render-hinting=none --force-color-profile=srgb`, plus a static `128×128` dither tile (`tools/kit-dither.png`) to prevent dark-gradient banding (`output.dither: false` disables it).
- **Default H.264:** `-preset slow -crf 16 -tune animation -x264-params aq-mode=3:aq-strength=1.0`, `yuv420p`, `high` profile, BT.709 limited-range conversion and tags (`bt709`, `tv`), `-movflags +faststart`.
- **Quality presets (`--quality`):** `draft` (`crf 28`, `veryfast`), `standard` (`crf 20`, `medium`), `looks` (`crf 16`, `slow` — default), `high` (`crf 14`, `slow`), `delivery` (`crf 12`, `slower`).
- **Sharpness & masters:** `--supersample N` (2–4, `pvk` only) for SSAA text/shader edges; `--resolution 4k|portrait-4k|square-4k` for 4K delivery; `output.master: "prores"` writes a 4444 `<out>-master.mov` beside the mp4.
- **Hardware encode (opt-in):** `--hardware-acceleration auto|on|off` (H.264/H.265 only: VideoToolbox, NVENC, QSV, VAAPI; default `off`).

## 2. Extra formats, GIF, and size caps

Reelwright has no named platform preset flags (YouTube/X/LinkedIn/Reels/TikTok). Hit platform specs with real format, resolution, and bitrate knobs:

- **Extra output beside mp4:** `--as webm|mov|gif|apng|png|hls` (or `project.json` `"output"`). Alpha requires `output.alpha: true` and no painted backdrop.
- **Multi-aspect delivery:** `--formats 16x9,9x16,1x1,4x5,16x10` (or any even `WxH`).
- **GIF (two-pass palette):** `reelwright transcode <mp4> --codec gif --gif-fps 15 --scale 0.5 --out preview.gif` runs ffmpeg `palettegen` + `paletteuse` with looping and no audio.
- **Codec conversion:** `reelwright transcode [video] --codec h264|h265|vp8|vp9|av1|prores|gif|mp3|aac|wav` with `--crf`, `--preset`, `--pix-fmt`, `--color-space`, `--color-primaries`, `--color-trc`, `--color-range`, `--prores-profile`, `--metadata key=value`.
- **Hit a file-size cap:** cap bitrate with `--video-bitrate <rate> --max-bitrate <rate> --buffer-size <size>` (or raise `--crf` / reduce `--scale`).
- **Clip or still slice:** `reelwright range [video] --frames 0-9,100- [--stills dir]`.

## 3. Delivery checklist

Run in order on the final build:

1. `reelwright preflight <name>`: confirms free disk fits frame output (+10% buffer).
2. `reelwright gate <name>`: determinism across 16 shuffled frames + dead-air check (exit 1).
3. `reelwright qa <name>` (or `reelwright qa-strict <name>` in CI to fail on any WARN): blank frames, jumps, `loudness` (`-14` ±1 LU, true peak `≤ -1` dBTP), `captions`, `flash`, `illustrative`, `seekable`, `seekable-runtimes`, `hero-ease`, `shot-shutter`, plus HyperFrames lint. Opt-in quality gates: `"qa": {"cambi": true}` (banding mean `< 6`) and `"qa": {"vmaf": true}` (against `output.master`, mean `≥ 93`).
4. `reelwright verify-av <name>`: checks AAC priming, global offset, and lag per cue (WARN past 1 frame).
5. `reelwright beatsync <name>`: cut-to-beat error in frames.
6. `reelwright diff ref.mp4 out.mp4 --bar 0.9`: SSIM, missed/extra cuts, and audio offset against a reference.
7. `reelwright verify <name>`: inputs and rendered frames match `<out>.manifest.json`.
8. `reelwright measure <mp4> probe`: verify width, height, fps, codecs, and exact duration.
9. `reelwright review <name>`: prints the independent clean-context review brief; inspect frames around every flagged time and review every rendered format.
10. `reelwright ship <name> [--sign "name"]`: writes `ship.json` ledger (sha256, readtime, safe-zone, facts, motionscan, dead-air, av-sync). Re-rendering voids previous sign-offs.
11. Report the mp4 path from `project.json` → `out`, then `reelwright clean <name>` (deletes frames/stills/cache, keeps the mp4).

## Handoffs and references

- Loudness and cue mix details: skill `reelwright-sound`.
- Contrast and aesthetic critique: skill `reelwright-direction`.
- Docs: `docs/playbook/codecs.md`, `docs/playbook/output-formats.md`, `docs/playbook/delivery.md`, `docs/playbook/final-review.md`, `docs/playbook/qa-lint.md`, `docs/REPRODUCIBLE.md`.
