// The original renderer: Playwright pages call window.render(t) from <project>/film/index.html.
// Env: PAGES=6 (more = faster, more RAM), FPS (default project.json fps or 60), BROWSER=chrome|chromium
// frames: cached in <project>/.cache/frames/ by what each frame shows (see fingerprint); REELWRIGHT_NO_CACHE=1
// (--no-cache) renders every frame; REELWRIGHT_FRAMES_DIR renders into another folder (verify).
// project.json "output" ({format, alpha, hdr, prores, master, dither, supersample, bitDepth, crf, gifFps, hlsSegment, scale}, see encode) and "motionBlur" ({shutter, samples}
// or true) are opt-in; the defaults are the fidelity path (PNG frames, -tune animation, aq-mode=3, BT.709 tags, the dither
// tile: docs/playbook/codecs.md). alpha: frames are PNGs with a
// transparent page (the film must not paint a stage background); motionBlur: each frame is the average of `samples`
// sub-frames rendered across the shutter (docs/playbook/motion-blur.md, output-formats.md).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { launch } from "../browser.mjs";
import { blurSpec, linearBlurFilter, shotShutter, subFrameTimes } from "../motion-blur.mjs";
import { pagesMedia, mediaMix } from "./media.mjs";
import { shaderPass } from "./shader_pass.mjs";
import { x264Args, vp9Args, resolution, autoWorkers, outputFromEnv, outputSize, supersample, BT709, FILM_X264 } from "../render_opts.mjs";
import { colorFilter } from "../encode.mjs";
import { hardwareEncode } from "../hw_encode.mjs";

// frames are PNG: a JPEG q94 intermediate would be a second 4:2:0 generation before x264's own, which is what bleeds
// saturated text and coloured syntax. stills/ stay jpeg (the contact sheet and stills2 --against read them).
const SHOT = { type: "png" };
const SHOT_ALPHA = { type: "png", omitBackground: true };
const STILL = { type: "jpeg", quality: 94 };
// html/body and the kit's #stage (the theme paints its background there) transparent for alpha output, injected
// after load so the film's own CSS stays untouched; anything else the film paints stays in the frame
export const TRANSPARENT = "html, body, #stage { background: transparent !important; background-image: none !important; }";
// the kit's dither tile (tools/kit.css) is on for an opaque film capture: the renderer adds this class to <html>
export const DITHER_CLASS = "kit-dither";
// the same text and colour flags the producer (tools/blocks.mjs) and the shader pass set, so every capture path agrees;
// --enable-unsafe-swiftshader: WebGL2 (KIT fx-gl) on a GPU-less Linux box falls back to SwiftShader instead of no context
export const launchArgs = (px) => [`--force-device-scale-factor=${px}`, "--allow-file-access-from-files",
  "--font-render-hinting=none", "--force-color-profile=srgb", "--enable-unsafe-swiftshader"];
// project.json "motionBlur": true | {shutter (deg, default 180), samples (default 8)} → null when off
export const blurOf = (P) => blurSpec(P);   // project.json motionBlur or --blur auto|N; linear light unless { linear: false }
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
// What a frame shows, in the page after render(t): the DOM (render(t) sets inline styles) minus what can't paint,
// video times, scroll offsets and canvas pixels. null (never cached) when a canvas can't be read.
export function fingerprint() {
  const d = document, out = [d.head.outerHTML, ...[...d.documentElement.attributes].map((a) => a.name + "=" + a.value), scrollX, scrollY];
  const shown = (e) => getComputedStyle(e).visibility !== "hidden";
  const walk = (n) => {
    if (n.nodeType === 3) return out.push(n.data);
    if (n.nodeType !== 1) return;
    const cs = getComputedStyle(n);
    // hidden and out of flow, so it moves nothing else: a caption shown later doesn't key every frame. What a hidden
    // subtree can still lend to visible content stays in: <style> rules, and anything with an id (an SVG <symbol>,
    // gradient, clipPath or filter used through <use href> or url(#…)).
    if (cs.display === "none" || /^(absolute|fixed)$/.test(cs.position) &&
      (cs.opacity === "0" || cs.visibility === "hidden" && ![...n.querySelectorAll("*")].some(shown))) {
      for (const e of [n, ...n.querySelectorAll("style, [id]")]) if (e.tagName === "STYLE" || e.id) out.push(e.outerHTML);
      return;
    }
    out.push("<" + n.tagName + [...n.attributes].map((a) => ` ${a.name}="${a.value}"`).join("") + ">");
    if (n.tagName === "VIDEO") out.push(n.currentTime);
    if (n.tagName === "CANVAS") out.push(n.toDataURL());
    if (n.scrollTop || n.scrollLeft) out.push(`scroll ${n.scrollTop},${n.scrollLeft}`);
    for (const c of n.childNodes) walk(c);
    if (n.shadowRoot) for (const c of n.shadowRoot.childNodes) walk(c);
    out.push("</>");
  };
  try { walk(d.body); } catch { return null; }   // a tainted canvas
  return out.join("\n");
}

export default async function pvk(DIR, P, mode, [a3, a4] = []) {
  const FPS = Number(process.env.FPS || P.fps || 60);
  const N = Number(process.env.PAGES) || autoWorkers({ lowMemory: !!process.env.REELWRIGHT_LOW_MEMORY });   // PAGES wins; else min(cores/2, RAM/512 MB)
  const WIDTH = P.width || 1920, HEIGHT = P.height || 1080;
  const SCALE = process.env.REELWRIGHT_RESOLUTION ? resolution(P, process.env.REELWRIGHT_RESOLUTION).scale : 1;   // --resolution 4k: layout size stays, pixels x SCALE
  const SS = supersample(P.output), PX = SCALE * SS;   // --supersample: capture at PX x the layout, encode() downscales to SCALE
  const BEST_EFFORT = !!process.env.REELWRIGHT_BEST_EFFORT, READY_MS = Number(process.env.REELWRIGHT_PLAYER_READY_TIMEOUT) || 0;   // I13 flags, off = as before
  const ALPHA = !!P.output?.alpha, EXT = "png", MB = blurOf(P), DITHER = !ALPHA && P.output?.dither !== false;
  if (P.output?.hdr) { console.error("HDR needs the hyperframes renderer (project.json \"renderer\": \"hyperframes\")"); process.exit(1); }
  const SHOTOPT = ALPHA ? SHOT_ALPHA : SHOT;

  async function openPages(n, alpha = false, px = PX) {
    const browser = await launch(launchArgs(px));
    const pages = [], loaded = new Set();   // every file a page requested (frame cache key)
    let errors = 0;
    for (let i = 0; i < n; i++) {
      const p = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: px });
      p.on("request", (r) => loaded.add(r.url()));
      p.on("pageerror", (e) => { errors++; console.error("PAGE ERROR:", e.message); });
      p.on("console", (m) => { if (m.type() === "error") { errors++; console.error("CONSOLE ERROR:", m.text()); } });
      await p.goto(pathToFileURL(path.join(DIR, "film/index.html")).href, READY_MS ? { timeout: READY_MS } : undefined);
      const ready = p.evaluate(() => window.READY);   // --player-ready-timeout ms bounds the wait; --best-effort carries on past page errors
      const ok = await (READY_MS ? Promise.race([ready, new Promise((_, no) => setTimeout(() => no(new Error(`the film page was not ready after ${READY_MS} ms`)), READY_MS))]) : ready)
        .catch((e) => { console.error(e.message); return false; });
      if (!ok || (errors && !BEST_EFFORT)) { await browser.close(); console.error("film/index.html failed to load — fix the errors above"); process.exit(1); }
      if (errors) console.error(`best-effort: carrying on past ${errors} page error${errors > 1 ? "s" : ""}`);
      if (alpha) await p.addStyleTag({ content: TRANSPARENT });
      if (DITHER) await p.evaluate((c) => document.documentElement.classList.add(c), DITHER_CLASS);
      await pagesMedia(DIR, p, FPS, path.join(DIR, "film"), { frames: mode !== "info" });   // KIT.video / KIT.audio (tools/media.js)
      pages.push(p);
    }
    return { browser, pages, loaded };
  }
  // Everything a frame depends on besides its fingerprint: the files the pages loaded, the stylesheets as parsed, this
  // renderer's own code, the frame size, platform, browser and screenshot settings. The film's own scripts are left
  // out (what they do shows up in the DOM, so a film.js edit re-renders only what it changes); shared scripts such as
  // tools/engine.js are in, since they can change pixels without changing the DOM.
  async function globalKey(browser, page, loaded) {
    const own = [fileURLToPath(import.meta.url), fileURLToPath(new URL("../browser.mjs", import.meta.url))];
    const files = [...loaded, ...own.map((f) => pathToFileURL(f).href)].sort().flatMap((u) => {
      if (!u.startsWith("file:")) return [u];
      const f = fileURLToPath(u);
      if (/\.m?js$/.test(f) && f.startsWith(DIR + path.sep)) return [];
      return [path.relative(DIR, f).split(path.sep).join("/") + " " + (fs.existsSync(f) ? sha(fs.readFileSync(f)) : "missing")];
    });
    const css = await page.evaluate(() => [...document.styleSheets].map((s) => {
      try { return [...s.cssRules].map((r) => r.cssText).join("\n"); } catch { return s.href; }
    }).join("\n"));
    return sha(JSON.stringify({ files, css: sha(css), size: [WIDTH, HEIGHT, SCALE, SS], platform: `${process.platform}-${process.arch}`,
      browser: process.env.BROWSER || "", version: browser.version(), shot: SHOTOPT }));
  }
  async function shot(p, t, file) {
    await p.evaluate((t) => window.render(t), t);
    fs.writeFileSync(file, await p.screenshot(STILL));
  }
  // frames-mode screenshot (alpha-aware); with motionBlur: `samples` sub-frames spread over the shutter, averaged by ffmpeg
  async function frameShot(p, f, file) {
    if (!MB) { await p.evaluate((t) => window.render(t), f / FPS); return fs.writeFileSync(file, await p.screenshot(SHOTOPT)); }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reelwright-mb-"));
    try {
      const deg = await p.evaluate((t) => (window.__reelwrightShutter ? window.__reelwrightShutter(t) : null), f / FPS);   // KIT.shot.shutter
      const spec = shotShutter(MB, deg), times = subFrameTimes(f / FPS, FPS, spec);
      for (let i = 0; i < MB.samples; i++) {
        await p.evaluate((t) => window.render(t), times[i]);
        fs.writeFileSync(path.join(tmp, `s${String(i).padStart(2, "0")}.${EXT}`), await p.screenshot(SHOTOPT));
      }
      const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-framerate", "1", "-i", path.join(tmp, `s%02d.${EXT}`),
        "-vf", MB.linear ? linearBlurFilter(MB.samples, { alpha: ALPHA }) : `${ALPHA ? "premultiply=inplace=1," : ""}tmix=frames=${MB.samples}${ALPHA ? ",unpremultiply=inplace=1" : ""},select=eq(n\\,${MB.samples - 1})`, "-frames:v", "1", "-update", "1",
        file], { stdio: "inherit" });
      if (r.status !== 0) throw new Error(`motion blur: ffmpeg failed (exit ${r.status ?? 1})`);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  if (mode === "info") {
    const { browser, pages } = await openPages(1);
    const film = await pages[0].evaluate(() => window.FILM);
    await browser.close();
    fs.writeFileSync(path.join(DIR, "timeline.json"), JSON.stringify(film, null, 1));
    console.log(`timeline.json: ${film.DUR}s, ${film.cues.length} SFX cues, ${Object.keys(film.VO || {}).length} VO lines`);
  } else if (mode === "stills") {
    const { browser, pages } = await openPages(1, false, SCALE);   // stills are the output size: no supersample
    const dur = await pages[0].evaluate(() => window.FILM.DUR);
    const ts = a3 ? a3.split(",").map(Number) : Array.from({ length: 12 }, (_, i) => +((i + 0.5) * dur / 12).toFixed(2));
    const out = path.join(DIR, "stills");
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    try { for (const t of ts) await shot(pages[0], t, path.join(out, "t" + t.toFixed(2).padStart(6, "0") + ".jpg")); }
    finally { await browser.close(); }
    await shaderPass(path.join(DIR, "film/index.html"), WIDTH, HEIGHT, ts.map((t) => ({ t, file: path.join(out, "t" + t.toFixed(2).padStart(6, "0") + ".jpg") })), SCALE);
    console.log("stills →", out, ts.join(", "));
  } else if (mode === "frames") {
    const { browser, pages, loaded } = await openPages(N, ALPHA);
    const dur = await pages[0].evaluate(() => window.FILM.DUR);
    const from = Number(a3 || 0), to = Number(a4 || Math.ceil(dur * FPS));
    const out = process.env.REELWRIGHT_FRAMES_DIR || path.join(DIR, "frames");   // verify renders elsewhere
    const name = (f) => path.join(out, "f" + String(f).padStart(5, "0") + "." + EXT);
    fs.mkdirSync(out, { recursive: true });
    // a full render of a film that got shorter: drop the old tail, so frames/ holds exactly this film
    if (!a3 && !a4) for (const f of fs.readdirSync(out)) if (new RegExp(`^f\\d{5}\\.${EXT}$`).test(f) && Number(f.slice(1, 6)) >= to) fs.rmSync(path.join(out, f));
    const t0 = Date.now();
    let done = 0, todo = [];
    // each page takes a contiguous run of the list (frames rendered in order, like a single page would)
    const split = (list, fn) => { const span = Math.ceil(list.length / N);
      return Promise.all(pages.map(async (p, k) => { for (const f of list.slice(k * span, (k + 1) * span)) await fn(p, f); })); };
    const progress = () => { if (++done % 300 === 0) {
      const s = (Date.now() - t0) / 1000;
      console.log(`frame ${done}/${todo.length}  ${s.toFixed(0)}s elapsed, ~${(s / done * (todo.length - done)).toFixed(0)}s left`);
    } };
    const all = Array.from({ length: to - from }, (_, i) => from + i);
    try {
      // shortcut: motion blur skips the frame cache (the fingerprint sees one instant, not the shutter window);
      // key it on the shutter + samples if blurred films get long
      if (process.env.REELWRIGHT_NO_CACHE || MB) {
        todo = all;
        await split(all, async (p, f) => { await frameShot(p, f, name(f)); progress(); });
      } else {
        // fingerprint what each frame shows; a frame whose key is cached is copied, the rest are screenshotted
        const fp = {};
        await split(all, async (p, f) => { await p.evaluate((t) => window.render(t), f / FPS); fp[f] = await p.evaluate(fingerprint); });
        const global = await globalKey(browser, pages[0], loaded);
        const CACHE = path.join(DIR, ".cache", "frames");
        fs.mkdirSync(CACHE, { recursive: true });
        const key = (f) => fp[f] != null && path.join(CACHE, sha(global + sha(fp[f])).slice(0, 40) + "." + EXT);
        todo = all.filter((f) => !key(f) || !fs.existsSync(key(f)));
        await split(todo, async (p, f) => {
          await frameShot(p, f, name(f));
          if (key(f)) { fs.copyFileSync(name(f), key(f) + ".tmp"); fs.renameSync(key(f) + ".tmp", key(f)); }
          progress();
        });
        const miss = new Set(todo);
        for (const f of all) if (!miss.has(f)) fs.copyFileSync(key(f), name(f));
      }
    } finally { await browser.close(); }
    // KIT.shader windows: always recomposited after the cache step (the cache holds the crossfade)
    await shaderPass(path.join(DIR, "film/index.html"), WIDTH, HEIGHT, all.map((f) => ({ t: f / FPS, file: name(f) })), PX);   // PX: the frames are supersampled
    const shots = [];   // runs of consecutive re-rendered frames
    for (const f of todo) { const s = shots[shots.length - 1]; if (s && s[1] === f - 1) s[1] = f; else shots.push([f, f]); }
    const list = shots.slice(0, 8).map(([a, b]) => `${a}–${b} (${(a / FPS).toFixed(2)}–${((b + 1) / FPS).toFixed(2)} s)`).join(", ");
    console.log(`frames ${from}–${to} done in ${((Date.now() - t0) / 1000).toFixed(0)}s: ${todo.length} rendered in ` +
      `${shots.length} shot${shots.length === 1 ? "" : "s"}${shots.length ? ": " + list + (shots.length > 8 ? ", …" : "") : ""}` +
      `, ${all.length - todo.length} from cache${process.env.REELWRIGHT_NO_CACHE ? " (--no-cache)" : MB ? " (motion blur: no cache)" : ""}`);
  } else if (mode === "encode") {
    encode(DIR, P, FPS, `frames/f%05d.${EXT}`, 0);
  } else {
    console.log("unknown mode", mode); process.exit(1);
  }
}

// Output formats other than mp4 (project.json "output".format, or --as): written ALONGSIDE the mp4, never instead of it,
// because qa (loudness), the manifest and `all`'s final path all read the mp4 at "out". Extra file = "out" with the
// extension swapped (png: a folder <out-base>-png/).
const PRORES = { proxy: 0, lt: 1, "422": 2, hq: 3, "4444": 4, "4444xq": 5 };
const FORMATS = ["mp4", "webm", "mov", "gif", "apng", "png", "hls"];

// the audio inputs of one encode: the one place that decides what is mixed in (mix.wav today)
function audioInputs(DIR) {
  const audio = mediaMix(DIR) || path.join(DIR, "mix.wav");   // mix.wav + KIT.audio clips, when the film has any
  if (!fs.existsSync(audio)) return { args: [], has: false };
  return { args: ["-i", audio], has: true };
}

// frames + mix.wav → the mp4 at project.json "out" (H.264 + AAC), plus the extra format asked for in "output". Shared with the other renderers.
export function encode(DIR, P, FPS, pattern, start) {
  const o = { ...P.output, ...outputFromEnv() }, fmt = process.env.REELWRIGHT_OUT_FORMAT || o.format || "mp4";
  if (!FORMATS.includes(fmt)) { console.error(`output format "${fmt}" is not one of ${FORMATS.join(", ")}`); process.exit(1); }
  if (o.master != null && o.master !== "prores") { console.error(`output.master "${o.master}" is not one of prores`); process.exit(1); }
  const fdir = path.join(DIR, path.dirname(pattern)), fext = path.extname(pattern);
  const have = fs.existsSync(fdir) ? fs.readdirSync(fdir).filter((f) => f.endsWith(fext) && /\d/.test(f)) : [];
  if (!have.length) { console.error("no frames in " + (path.relative(process.cwd(), fdir) || fdir) + ": run frames first"); process.exit(1); }
  const outFile = path.join(DIR, P.out || "out/film.mp4");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const base = outFile.replace(/\.mp4$/, "");
  const frames = ["-framerate", String(FPS), "-start_number", String(start), "-i", path.join(DIR, pattern)];
  const aud = audioInputs(DIR);
  if (!aud.has) console.log("no mix.wav — encoding silent video");
  const ff = (...a) => { const r = spawnSync("ffmpeg", ["-y", "-v", "error", ...a], { stdio: "inherit" });
    if (r.error) { console.error("ffmpeg could not start (" + (r.error.code || r.error.message) + "): install ffmpeg and make sure it is on PATH"); process.exit(1); }
    if (r.status !== 0) process.exit(r.status || 1); };
  const { width: OW, height: OH } = outputSize(P);
  const down = supersample(o) > 1 ? `scale=${OW}:${OH}:flags=lanczos` : null;   // --supersample: 2x/3x/4x capture → the output size
  // the mp4's RGB → YUV conversion itself, BT.709 limited range: an older ffmpeg (6.x) otherwise converts with BT.601 under bt709 tags
  const toYuv = `${down ? down + ":" : "scale="}out_color_matrix=bt709:out_range=tv`;
  let hw = null;   // output.hardware / --hardware-acceleration: off (default) leaves the software arguments untouched
  try { hw = hardwareEncode("h264", o); } catch (e) { console.error(e.message); process.exit(1); }
  if (hw) console.log("hardware encode:", hw.encoder);
  // ffmpeg 7+ takes primaries / trc from the frame properties: the tags go in as a setparams filter too, or the mp4 says "unknown"
  const vf = [toYuv, colorFilter(BT709), hw?.vf].filter(Boolean);
  ff(...(hw ? hw.pre : []), ...frames, ...aud.args, ...(vf.length ? ["-vf", vf.join(",")] : []), ...(hw ? hw.video : [...x264Args(o), ...FILM_X264]),
    "-movflags", "+faststart", ...(aud.has ? ["-c:a", "aac", "-b:a", "256k", "-shortest"] : []), outFile);
  console.log("→", outFile);
  if (fmt !== "mp4") extra(fmt, o, base, frames, aud, ff, down, outFile);
  // output.master: "prores" → a ProRes 4444 10-bit master beside the mp4 (the same encoder path as --as mov)
  if (o.master === "prores") extra("mov", { ...o, prores: "4444" }, base + "-master", frames, aud, ff, down, outFile);
  subtitles(DIR, outFile);
}

function extra(fmt, o, base, frames, aud, ff, down = null, outFile = base + ".mp4") {
  const alpha = !!o.alpha, sc = [down, o.scale && o.scale !== 1 ? `scale=trunc(iw*${o.scale}/2)*2:-2` : null].filter(Boolean);
  const vf = (...f) => { const l = [...sc, ...f]; return l.length ? ["-vf", l.join(",")] : []; };
  const sound = (...c) => (aud.has ? [...c, "-shortest"] : []);
  const file = base + "." + fmt;
  if (fmt === "webm") {
    ff(...frames, ...aud.args, ...vf(), ...vp9Args(o),
      "-pix_fmt", alpha ? "yuva420p" : "yuv420p", ...(alpha ? ["-auto-alt-ref", "0"] : []), ...sound("-c:a", "libopus", "-b:a", "160k"), file);
  } else if (fmt === "mov") {
    const prof = String(o.prores ?? (alpha ? "4444" : "hq"));
    if (!(prof in PRORES)) { console.error(`output.prores "${prof}" is not one of ${Object.keys(PRORES).join(", ")}`); process.exit(1); }
    const p4 = PRORES[prof] >= 4;
    ff(...frames, ...aud.args, ...vf(), "-c:v", "prores_ks", "-profile:v", String(PRORES[prof]),
      "-pix_fmt", p4 ? (alpha ? "yuva444p10le" : "yuv444p10le") : "yuv422p10le", "-vendor", "apl0", ...sound("-c:a", "pcm_s16le"), file);
  } else if (fmt === "gif") {
    const g = [`fps=${o.gifFps ?? 15}`, ...sc].join(",");
    ff(...frames, "-an", "-filter_complex",
      `[0:v]${g},split[a][b];[a]palettegen=reserve_transparent=${alpha ? 1 : 0}[p];[b][p]paletteuse${alpha ? "=alpha_threshold=128" : ""}`,
      "-loop", "0", file);
  } else if (fmt === "apng") {
    ff(...frames, "-an", ...vf(), "-plays", "0", "-pix_fmt", alpha ? "rgba" : "rgb24", "-f", "apng", file);
  } else if (fmt === "hls") {   // VOD playlist + segments cut from the mp4 (no re-encode; segments start on its keyframes)
    const dir = base + "-hls";
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    ff("-i", outFile, "-c", "copy", "-f", "hls", "-hls_time", String(o.hlsSegment ?? 6), "-hls_playlist_type", "vod",
      "-hls_segment_filename", path.join(dir, "seg_%03d.ts"), path.join(dir, "index.m3u8"));
    return console.log("→", path.join(dir, "index.m3u8"));
  } else {   // png: a folder of numbered stills
    const dir = base + "-png";
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    ff(...frames, "-an", ...vf(), path.join(dir, "frame_%05d.png"));
    return console.log("→", dir + path.sep);
  }
  console.log("→", file);
}

// timeline.json captions (KIT.captionCues) → <out>.srt and <out>.vtt beside the mp4
export function subtitles(DIR, outFile) {
  const tl = path.join(DIR, "timeline.json");
  if (!fs.existsSync(tl)) return;
  const cues = JSON.parse(fs.readFileSync(tl, "utf8")).captions || [];
  if (!cues.length) return;
  const ts = (s, sep) => {
    const ms = Math.max(0, Math.round((Number(s) || 0) * 1000)), p = (n, w = 2) => String(n).padStart(w, "0");
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
  };
  const body = (sep) => cues.map((c, i) => `${i + 1}\n${ts(c.t, sep)} --> ${ts(c.end, sep)}\n${c.text}\n`).join("\n");
  const base = outFile.replace(/\.mp4$/, "");
  fs.writeFileSync(base + ".srt", body(","));
  fs.writeFileSync(base + ".vtt", "WEBVTT\n\n" + body("."));
  console.log("→", base + ".srt", "+ .vtt,", cues.length, "cues");
}
