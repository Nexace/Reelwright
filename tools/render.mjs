// node tools/render.mjs <project> <mode>
//   info                 → <project>/timeline.json (duration, VO, SFX cues) — mix.py reads it
//   stills 1.2,8.5,...     → <project>/stills/t<time>.jpg   (check moments before a full render)
//   frames [from] [to]   → <project>/frames/<renderer frames> (PAGES browser pages in parallel, default 4)
//   encode               → <project>/<project.json "out">  (frames + mix.wav, H.264 + AAC), then <out>.manifest.json
//   verify               inputs still match the manifest, re-rendered frames match it (tools/manifest.mjs)
// Look: project.json "style" and brand.json → <page dir>/theme.css (tools/theme.mjs).
// Frame size: project.json width/height (default 1920×1080; 1080×1920 for vertical), or REELWRIGHT_SIZE (--formats).
//
// Renderer Seam contract: project.json "renderer" (default "pvk") picks an Adapter at tools/renderers/<name>.mjs.
// Each Adapter exports:
//   default       async (projectDir, projectJson, mode, extraArgs) — implements info, stills, frames and encode:
//                 info → timeline.json {DUR, cues, VO}, stills → stills/*.jpg, frames → PNG files in frames/ in time
//                 order (on-disk naming belongs to the Adapter), encode → the mp4 at "out" (frames + mix.wav).
//   framePattern  RegExp matching a single rendered frame filename in frames/.
//   listFrames    (dir) → string[] of full paths to this Adapter's frames in dir, sorted in time order.
// Callers ask the Seam (`loadRenderer` / `listFrames`) instead of branching on renderer name.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeTheme } from "./theme.mjs";
import { writeManifest, verify } from "./manifest.mjs";

const rendererName = (nameOrProject) => (typeof nameOrProject === "string" ? nameOrProject : nameOrProject?.renderer) || "pvk";

export async function loadRenderer(nameOrProject = "pvk") {
  const name = rendererName(nameOrProject);
  const file = new URL(`./renderers/${name}.mjs`, import.meta.url);
  if (!/^[\w-]+$/.test(name) || !fs.existsSync(file)) {
    throw new Error(`unknown renderer "${name}" in project.json (no tools/renderers/${name}.mjs)`);
  }
  const mod = await import(file);
  const framePattern = mod.framePattern;
  const listFrames = typeof mod.listFrames === "function"
    ? mod.listFrames
    : (framePattern ? (dir) => fs.readdirSync(dir).filter((f) => framePattern.test(f)).sort().map((f) => path.join(dir, f)) : null);
  if (!listFrames) throw new Error(`renderer "${name}" must export listFrames(dir) or framePattern`);
  return { name, render: mod.default, framePattern, listFrames };
}

export async function listFrames(dir, nameOrProject = "pvk") {
  return (await loadRenderer(nameOrProject)).listFrames(dir);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [proj, mode, ...rest] = process.argv.slice(2);
  if (!proj || !mode) { console.log("usage: node tools/render.mjs <project> info|stills|frames|encode|verify"); process.exit(1); }
  const DIR = path.resolve(proj);
  const P = JSON.parse(fs.readFileSync(path.join(DIR, "project.json"), "utf8"));
  const style = process.env.REELWRIGHT_STYLE;   // `--style <name>` builds another look without editing project.json
  const fmt = process.env.REELWRIGHT_FORMAT;    // `--formats` (tools/dispatch.mjs): this format's size in REELWRIGHT_SIZE
  if (fmt) [P.width, P.height] = process.env.REELWRIGHT_SIZE.split("x").map(Number);
  const lang = process.env.REELWRIGHT_LANG;     // `--lang <code>`: voiced from project.json langs.<code>
  const suffix = [lang, style, fmt].filter(Boolean).map((s) => "-" + s).join("");
  if (suffix) P.out = (P.out || "out/film.mp4").replace(/(\.mp4)?$/, `${suffix}.mp4`);
  writeTheme(DIR, P);
  let adapter;
  try { adapter = await loadRenderer(P); } catch (e) { console.error(e.message); process.exit(1); }
  const FPS = Number(process.env.FPS || P.fps || 60);
  if (mode === "verify") await verify(DIR, P, FPS, adapter);
  else {
    await adapter.render(DIR, P, mode, rest);
    if (mode === "encode") await writeManifest(DIR, P, FPS, adapter);
  }
}
