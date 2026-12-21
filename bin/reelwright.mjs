#!/usr/bin/env node
// reelwright <command> [project]   (project defaults to projects/example)
//
//   new <name> [--renderer hyperframes|remotion]   copy the example (or example-hf, or templates/remotion) into projects/<name>
//   new <name> --video <file> [--audio <file>]   a HyperFrames project that plays your media (non-H.264 video is converted; transcript.json from its audio only
//                    if `transcribe install` was run or whisper-cli and $WHISPER_MODEL are set up: nothing is downloaded)
//                    --example <name|list> start from projects/<name>; --agents write AGENTS.md + CLAUDE.md into it;
//                    --skills copy the repo's project skills into it; --tailwind is skipped (needs an install)
//   add <component>  copy a HyperFrames catalog component into <project>/hf/blocks/ (use with KIT.block)
//   record           run <project>/record.mjs → screen take (clips/) + film/clip.js
//   vo               voiceover from project.json lines (edge-tts) → vo/
//   beatgrid         fit the beat grid of music/track.mp3 → music/grid.json (only with a real track)
//   sched            place VO lines on the timeline → film/data.js
//   info             timeline.json (duration + SFX cues) from the director
//   music            music/bed.wav (your track, or the built-in synth bed)
//   mix              mix.wav (voice + ducked music + SFX)
//   stills [t,t,..]  preview frames → stills/ + stills/sheet.jpg
//   frames           render every frame → frames/ (pvk: unchanged frames come from .cache/frames/)
//   encode           frames + mix.wav → the mp4 in project.json "out", plus .srt, .vtt and .manifest.json beside it
//   qa               blips and blank frames, then gates (loudness, captions, flash, illustrative, seekable): FAIL exits 1;
//                    and a variety line (WARN when another film in projects/ has the same theme or look)
//   verify           inputs still match <out>.manifest.json, and freshly rendered frames match its hashes: FAIL exits 1
//   preview          live scrubber at http://localhost:4173: the film's own page, mix.wav waveform, reloads on save
//   remix            stills at 25/50/75 % in the 3 themes furthest from this one × 16x9, 9x16, 1x1 → stills-remix/sheet.jpg
//   clean            delete frames/ stills/ .cache/ and intermediate audio (keeps the mp4)
//   themes           list the styles in themes/ (use with "style" in project.json or --style <name>)
//   from-url <url> [name] [--yes]   capture a public page → projects/<name>/ (HyperFrames): drafts the voiceover
//                    from the page's text by rules (no AI), prints it and stops; edit project.json, then `all <name>`.
//                    --yes builds straight away. Read-only: never submits anything on the site.
//   theme-from <url|image> [name]   draft themes/<name>.css from a page's colours and fonts (nearest bundled OFL
//                    font when the real one isn't bundled) or an image's colours; use with "style": "<name>"
//                    Only capture sites you own or have the right to use.
//   beats [project] import <file.csv|timeline.json> [--replace] | export [file.csv] [--replace]   beat-sheet CSV <-> project.json
//                    lines + beats (docusphere headers, both variants); only those keys of project.json change.
//                    --replace overwrites existing lines/beats but keeps extra fields (gap, langs, …) of same-id lines,
//                    and prints which lines were kept, dropped, added; rows with an empty VO Script are skipped.
//                    export refuses to overwrite an existing csv unless --replace
//   gen [project] --provider higgsfield "<prompt>" --out assets/<file> [--kind image|video] [--yes]
//                    opt-in paid generation (key in env or .reelwright/credentials.json): shows the estimate, asks, saves to assets/
//   gen [project] --import <file> --source firefly|express "<note>"   register a file made in Firefly / Express (offline)
//   all              record → vo → (beatgrid) → sched → info → music → mix → frames → encode → qa
//   audio            vo → sched → info → music → mix   (after editing the script)
//   film             sched → info → mix → frames → encode   (after editing film.js)
//
//   --lang <code>         voice project.json langs.<code> (its voice + lines), output <out>-<code>.mp4 + .srt/.vtt
//   --style <name>        build with themes/<name>.css, output <out>-<name>.mp4
//   --formats 16x9,9x16,1x1,4x5,16x10   film|all|stills|frames|encode|qa per format (1920×1080, 1080×1920, 1080×1080, 1080×1350, 1920×1200):
//                         audio once, then out/<name>-<fmt>.mp4, stills-<fmt>/ and frames-<fmt>/
//   --as <format>         extra output beside the mp4: webm, mov, gif, apng, png (a folder) or hls; same as project.json
//                         "output": {"format": …}
//   --no-cache            frames: render every frame instead of reusing .cache/frames/
//   --composition <id>    any command: project.json "compositions" entry laid over the project for this run (tools/compositions.mjs)
//   --json                any command: ONE JSON envelope on stdout { ok, command, args, exit, stdout, stderr, data?, _meta } (tools/commands/json.mjs);
//                         the commands that print their own JSON with --json (doctor, check, catalog, …) keep doing that. Exit codes: 0 ok, 1 failed, 2 usage
//                         (an unknown command: "did you mean" on stderr). The update notice in _meta is always null: there is no network call to ask.
//   frames [from] [to] --cache | --resume [--segment N]   HyperFrames: render only that range, keep frames by content hash in .cache/frames-hf/,
//                         re-render only changed ones in segments of N frames (default 240); --resume finishes an interrupted render
//   --resolution 4k|portrait-4k|square-4k   frames and stills at that size from the same layout (the aspect must match the film); both renderers
//   --supersample N       pvk: capture at N x the output pixels (2, 3 or 4) and downscale with lanczos at encode — real SSAA for
//                         text and shader edges; off by default, project.json "output".supersample is the same switch
//   safety (frames, film, all, stills, encode): --strict (the producer fails on capture warnings) | --best-effort (hyperframes: the default; pvk:
//                         carry on past page errors), --timeout S (kill the step, exit 124), --max-render S (hyperframes: abort a render that would run
//                         longer), --browser-timeout MS, --player-ready-timeout MS, --protocol-timeout MS, --lock [--lock-timeout S] (renders on this
//                         machine run one at a time, in the order asked: tools/render_lock.mjs). Cost and disk first: `preflight`.
//
// Plug-in commands (tools/commands/<name>.mjs; each file's header comment is its help, listed below):
import { runCli } from "../tools/dispatch.mjs";

await runCli(process.argv.slice(2));
