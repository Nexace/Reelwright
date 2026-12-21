// tools/dispatch.mjs — internal command-dispatch Module for Reelwright.
// Interface:
//   run(command, args?, opts?) -> Promise<{ exit, stdout, stderr, aborted? }>
//     Runs any built-in or plug-in command in-process by default (capturing stdout/stderr, isolating env/cwd/exit).
//     Pass { capture: false } to stream to parent stdio.
//     Pass { isolate: true } (or { signal }) to run in a child process when OS-level isolation is required
//     (e.g. concurrent batch rows with per-row PAGES/AbortSignal, or json wrapping commands whose children use inherited stdio).
//   runCli(argv?, opts?) -> Promise<number>
//     Top-level CLI entry point used by bin/reelwright.mjs (handles --json flag rewrite and real process.exit).
//   commandNames(root?), didYouMean(name, names), helpText(root?), hasOwnJson(name, root?), ROOT
import { sizeOf } from "./formats.mjs";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const BUILTIN_NAMES = [
  "new", "add", "from-url", "theme-from", "record", "vo", "beatgrid", "sched",
  "info", "music", "mix", "stills", "frames", "encode", "qa", "themes", "beats",
  "verify", "preview", "gen", "remix", "clean", "audio", "film", "all",
];

class ExitSignal {
  constructor(code) { this.code = code ?? 0; }
}

const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
};

export function commandNames(root = ROOT) {
  const dir = path.join(root, "tools", "commands");
  const plug = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".mjs")).map((f) => f.slice(0, -4)) : [];
  return [...new Set([...BUILTIN_NAMES, ...plug])].sort();
}

export const didYouMean = (name, names) =>
  names.filter((n) => n.startsWith(name.slice(0, 3)) || lev(name, n) <= Math.max(2, Math.floor(name.length / 3)))
    .sort((a, b) => lev(name, a) - lev(name, b))
    .slice(0, 3);

export function hasOwnJson(name, root = ROOT) {
  const f = path.join(root, "tools", "commands", name + ".mjs");
  return /^[\w-]+$/.test(name || "") && fs.existsSync(f) && fs.readFileSync(f, "utf8").includes('"--json"');
}

export function helpText(root = ROOT) {
  const header = (f) => {
    const l = fs.readFileSync(f, "utf8").split("\n").filter((x, i) => i || !x.startsWith("#!"));
    return l.slice(0, l.findIndex((x) => !x.startsWith("//"))).map((x) => x.replace(/^\/\/ ?/, ""));
  };
  const bin = path.join(root, "bin", "reelwright.mjs");
  const cmds = path.join(root, "tools", "commands");
  const plug = fs.existsSync(cmds) ? fs.readdirSync(cmds).filter((f) => f.endsWith(".mjs")).sort() : [];
  return [...header(bin), ...plug.flatMap((f) => header(path.join(cmds, f)).map((x) => "  " + x))].join("\n");
}

function rewriteJsonFlag(rawArgv, root) {
  const argv = [...rawArgv], j = argv.indexOf("--json"), c = argv[0];
  if (j >= 0 && c && c !== "json" && c !== "help" && !hasOwnJson(c, root)) {
    return ["json", ...argv.filter((_, i) => i !== j)];
  }
  return argv;
}

function restoreEnv(origEnv) {
  for (const k of Object.keys(process.env)) if (!(k in origEnv)) delete process.env[k];
  for (const [k, v] of Object.entries(origEnv)) if (process.env[k] !== v) process.env[k] = v;
}

function runIsolated(command, args, { root = ROOT, capture = true, env, signal } = {}) {
  if (signal?.aborted) return Promise.resolve({ exit: 1, stdout: "", stderr: "", aborted: true });
  const bin = path.join(root, "bin", "reelwright.mjs");
  const childEnv = env ? Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([, v]) => v !== undefined)) : process.env;
  return new Promise((resolve) => {
    let stdout = "", stderr = "";
    const c = spawn(process.execPath, [bin, ...(command ? [command] : []), ...args], {
      cwd: root,
      env: childEnv,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    if (capture) {
      c.stdout.on("data", (b) => { stdout += b.toString("utf8"); });
      c.stderr.on("data", (b) => { stderr += b.toString("utf8"); });
    }
    const onAbort = () => c.kill("SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    c.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      resolve({ exit: 1, stdout, stderr: stderr + err.message, ...(signal?.aborted ? { aborted: true } : {}) });
    });
    c.on("close", (code, sig) => {
      signal?.removeEventListener("abort", onAbort);
      resolve({ exit: sig ? 1 : (code ?? 1), stdout, stderr, ...(signal?.aborted ? { aborted: true } : {}) });
    });
  });
}

async function executeInProcess(rawArgv, { root = ROOT, capture = true, env, topLevel = false } = {}) {
  const origCwd = process.cwd();
  const origEnv = { ...process.env };
  const origExit = process.exit;
  const origStdoutWrite = process.stdout.write;
  const origStderrWrite = process.stderr.write;
  const outChunks = [], errChunks = [];
  const cleanups = [];
  let exitCode = 0;

  const interceptExit = !topLevel;
  const exitWith = (code = 0) => {
    if (interceptExit) throw new ExitSignal(code);
    origExit(code);
  };

  if (capture) {
    const tap = (chunks) => function (chunk, encoding, cb) {
      if (typeof encoding === "function") { cb = encoding; encoding = undefined; }
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString(encoding || "utf8"));
      if (cb) cb();
      return true;
    };
    process.stdout.write = tap(outChunks);
    process.stderr.write = tap(errChunks);
  }
  if (interceptExit) {
    process.exit = (code = 0) => { throw new ExitSignal(code); };
  }

  try {
    process.chdir(root);
    // Windows has `python`, not `python3`; PYTHONUTF8 stops cp1252 errors on our UTF-8 JSON and ▶ output.
    const PY = (env && env.PYTHON) || process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
    process.env.PYTHONUTF8 = "1";
    process.env.REELWRIGHT_NODE = process.execPath;   // tools/qa.py runs its node checks with the same node
    if (env) {
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = String(v);
      }
    }

    const argv = rewriteJsonFlag(rawArgv, root);
    const [cmd0 = "help", ...args] = argv;
    // `stills` with --at, --frames, --range, --zoom or --against is tools/commands/stills2.mjs (not together with --formats)
    const cmd = cmd0 === "stills" && !args.includes("--formats") && args.some((a) => /^--(at|frames|range|zoom|against|pad|min-ssim)$/.test(a)) ? "stills2" : cmd0;

    const SIZES = { "16x9": "1920x1080", "9x16": "1080x1920", "1x1": "1080x1080", "4x5": "1080x1350", "16x10": "1920x1200" };
    let formats = null, TIMEOUT_MS = 0, LOCK = null;
    let proj = "projects/example";

    // `json` wraps another command and must receive the raw command + args untouched (including flags and directory names like `docs`).
    if (cmd !== "json") {
      const st = args.indexOf("--style");   // any command: build with themes/<name>.css, output <out>-<name>.mp4
      if (st >= 0) process.env.REELWRIGHT_STYLE = args.splice(st, 2)[1];
      const lg = args.indexOf("--lang");     // any command: voice project.json langs.<code>, output <out>-<code>.mp4
      if (lg >= 0) process.env.REELWRIGHT_LANG = args.splice(lg, 2)[1];
      const bl = args.indexOf("--blur");   // frames: motion blur averaged in linear light (tools/motion-blur.mjs): auto or a sample count
      if (bl >= 0) process.env.REELWRIGHT_BLUR = args.splice(bl, 2)[1] || "auto";
      const nc = args.indexOf("--no-cache");   // frames: render every frame (tools/renderers/pvk.mjs frame cache off)
      if (nc >= 0) { args.splice(nc, 1); process.env.REELWRIGHT_NO_CACHE = "1"; }
      const as = args.indexOf("--as");   // encode: also write this format beside the mp4 (tools/renderers/pvk.mjs encode)
      if (as >= 0) process.env.REELWRIGHT_OUT_FORMAT = args.splice(as, 2)[1] || "";
      // render options → env (tools/render_opts.mjs): --quality draft|looks|standard|high|delivery, --crf N, --video-bitrate 8M, --max-bitrate 10M,
      // --buffer-size 20M, --keyframe-interval N, --vp9-cpu-used 0-8, --resolution 4k|portrait-4k|square-4k|2x, --hardware-acceleration auto|on|off, --workers N, --low-memory
      // --supersample N: pvk captures at N x the output pixels and encode downscales with lanczos (real SSAA; off by default)
      for (const [flag, envKey] of [["--quality", "QUALITY"], ["--crf", "CRF"], ["--video-bitrate", "VIDEO_BITRATE"], ["--max-bitrate", "MAX_BITRATE"], ["--buffer-size", "BUFFER_SIZE"],
        ["--keyframe-interval", "KEYFRAME_INTERVAL"], ["--vp9-cpu-used", "VP9_CPU_USED"], ["--resolution", "RESOLUTION"], ["--hardware-acceleration", "HARDWARE"],
        ["--supersample", "SUPERSAMPLE"]]) {
        const i = args.indexOf(flag); if (i >= 0) process.env["REELWRIGHT_" + envKey] = args.splice(i, 2)[1] || "";
      }
      const wk = args.indexOf("--workers"); if (wk >= 0) process.env.PAGES = args.splice(wk, 2)[1] || "";
      const lm = args.indexOf("--low-memory"); if (lm >= 0) { args.splice(lm, 1); process.env.REELWRIGHT_LOW_MEMORY = "1"; }
      const fo = args.indexOf("--formats");
      formats = fo >= 0 ? (args.splice(fo, 2)[1] || "").split(",").filter(Boolean) : null;
      if (formats) {   // the named shapes or any WxH with even sides (tools/formats.mjs)
        try { if (!formats.length) throw new Error(`it takes a comma list of ${Object.keys(SIZES).join(", ")} or WxH sizes`); for (const f of formats) SIZES[f] ??= sizeOf(f); }
        catch (e) { console.log(`--formats: ${e.message}`); exitWith(1); }
      }
      // safety and resume flags (tools/renderers/hyperframes.mjs, pvk.mjs, tools/render_lock.mjs), only on the commands that render, so `batch --strict` keeps its own
      const RENDERING = ["frames", "film", "all", "stills", "encode"].includes(cmd);
      if (RENDERING) {
        const take = (flag, envKey, check = (v) => /^\d+(\.\d+)?$/.test(v) && +v > 0) => {
          const i = args.indexOf(flag); if (i < 0) return undefined;
          const v = args.splice(i, 2)[1];
          if (v === undefined || !check(v)) { console.error(`${flag} takes a positive number${/^--(browser|player-ready|protocol)-timeout$/.test(flag) ? " of milliseconds" : " of seconds"}, not "${v ?? ""}"`); exitWith(1); }
          for (const e of [].concat(envKey)) process.env[e] = v;
          return v;
        };
        const flag = (f, envKey) => { const i = args.indexOf(f); if (i >= 0) { args.splice(i, 1); process.env[envKey] = "1"; } };
        TIMEOUT_MS = Number(take("--timeout", "REELWRIGHT_TIMEOUT")) * 1000 || 0;   // the renderers stop themselves at this time (exit 124); the kill below is the backstop
        take("--max-render", "REELWRIGHT_MAX_RENDER"); take("--segment", "REELWRIGHT_SEGMENT");
        take("--browser-timeout", "PRODUCER_PUPPETEER_LAUNCH_TIMEOUT_MS"); take("--protocol-timeout", "PRODUCER_PUPPETEER_PROTOCOL_TIMEOUT_MS");
        take("--player-ready-timeout", ["PRODUCER_PLAYER_READY_TIMEOUT_MS", "REELWRIGHT_PLAYER_READY_TIMEOUT"]);
        flag("--stream", "REELWRIGHT_STREAM");   // hyperframes: frames go to ffmpeg as they are captured, no frame files (tools/renderers/hyperframes.mjs)
        flag("--strict", "REELWRIGHT_STRICT"); flag("--best-effort", "REELWRIGHT_BEST_EFFORT"); flag("--cache", "REELWRIGHT_HF_CACHE"); flag("--resume", "REELWRIGHT_RESUME");
        const lt = take("--lock-timeout", []), lk = args.indexOf("--lock");
        if (lk >= 0) { args.splice(lk, 1); LOCK = { timeoutMs: Number(lt || 0) * 1000 }; }
      }
      if (!["new", "from-url", "theme-from", "slideshow", "make"].includes(cmd) && args.length) {
        const a = args[0].replace(/[\\/]+$/, "");
        if (isDir(a)) { proj = a; args.shift(); }
        else if (isDir(path.join("projects", a))) { proj = path.join("projects", a); args.shift(); }
      }

      // --variables '<json>' | --variables-file <file> [--strict-variables]   any command: composition variables for this run
      // (checked first, written to the page's kit-vars.js, put back on exit; tools/commands/batch.mjs, docs/playbook/variables.md)
      {
        // --props / --props-file are Remotion's names for the same thing (tools/commands/props.mjs; checked against props.schema.json when the project has one)
        for (const [from, to] of [["--props", "--variables"], ["--props-file", "--variables-file"]]) { const i = args.indexOf(from); if (i >= 0) args[i] = to; }
        const [vj, vf] = ["--variables", "--variables-file"].map((f) => { const i = args.indexOf(f); return i >= 0 ? args.splice(i, 2)[1] : undefined; });
        const sv = args.indexOf("--strict-variables"); if (sv >= 0) args.splice(sv, 1);
        if (vj || vf) (await import("./commands/props.mjs")).checkProps(proj, { json: vj, file: vf });
        if (vj || vf) {
          const restoreVars = (await import("./commands/batch.mjs")).applyVariables(proj, { json: vj, file: vf, strict: sv >= 0 });
          if (typeof restoreVars === "function") cleanups.push(restoreVars);
        }
      }

      // --composition <id>   any command: this project.json "compositions" entry laid over the project for this run (tools/compositions.mjs)
      {
        const i = args.indexOf("--composition");
        if (i >= 0) {
          const restoreComp = (await import("./compositions.mjs")).applyComposition(proj, args.splice(i, 2)[1] || "");
          if (typeof restoreComp === "function") cleanups.push(restoreComp);
        }
      }
    }

    function isDir(p) { return fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false; }
    function step(name) { console.log(`\n\x1b[1;32m▶ ${name}\x1b[0m  (${proj})`); }
    function runChild(bin, ...a) {
      const r = spawnSync(bin, a, {
        ...(capture ? { encoding: "utf8", stdio: "pipe", maxBuffer: 1 << 28 } : { stdio: "inherit" }),
        ...(TIMEOUT_MS && { timeout: TIMEOUT_MS + 20000, killSignal: "SIGKILL" }),
      });
      if (capture) {
        if (r.stdout) outChunks.push(r.stdout);
        if (r.stderr) errChunks.push(r.stderr);
      }
      if (r.error?.code === "ETIMEDOUT") { console.error(`${path.basename(a[0] || bin)}: stopped after --timeout ${TIMEOUT_MS / 1000} s`); exitWith(124); }
      if (r.error) { console.error(`${bin}: ${r.error.message}`); exitWith(1); }
      if (r.status !== 0) exitWith(r.status ?? 1);
    }
    const py = (tool, ...a) => runChild(PY, path.join("tools", tool), proj, ...a);
    const render = (mode, ...a) => runChild(process.execPath, path.join("tools", "render.mjs"), proj, mode, ...a);
    const project = () => JSON.parse(fs.readFileSync(path.join(proj, "project.json"), "utf8"));
    const rm = (...ps) => ps.forEach((p) => fs.rmSync(path.join(proj, p), { recursive: true, force: true }));
    function hasTrack() { const f = project().music?.file; return !!f && fs.existsSync(path.join(proj, f)); }

    const C = {
      async new() {
        const take = (f) => { const i = args.indexOf(f); return i >= 0 ? args.splice(i, 2)[1] : undefined; }, video = take("--video"), audio = take("--audio");
        if (video || audio) {   // G1: a HyperFrames project that plays your media (H.264 conversion; transcript only through the existing whisper-cli path)
          try {
            const m = await import("./new_media.mjs");
            const r = m.scaffold({ ROOT: root, name: args[0], video, audio });
            console.log(`created ${path.relative(root, r.dest)} (${r.width}x${r.height}, ${r.fps} fps, ${r.dur} s) — edit hf/film.js, then: reelwright all ${args[0]}`);
          } catch (e) { console.error(e.message); exitWith(1); }
          return;
        }
        const r = args.indexOf("--renderer"), rend = r >= 0 ? args.splice(r, 2)[1] : "pvk";
        const hf = rend === "hyperframes";
        const flag = (f) => { const i = args.indexOf(f); return i >= 0 && !!args.splice(i, 1); };
        const ex = args.indexOf("--example"), example = ex >= 0 ? args.splice(ex, 2)[1] : undefined;   // tools/new_project.mjs
        const agents = flag("--agents"), skills = flag("--skills"), tailwind = flag("--tailwind");
        const np = await import("./new_project.mjs");
        if (example === "list") return console.log(np.examples(root).join("\n"));
        const name = args[0];
        if (!name) { console.log("usage: reelwright new <name> [--renderer hyperframes|remotion] [--example <name>|list] [--agents] [--skills]"); exitWith(1); }
        const dest = path.join("projects", name);
        if (fs.existsSync(dest)) { console.log(`${dest} already exists`); exitWith(1); }
        if (example !== undefined && !np.examples(root).includes(example)) {
          console.log(`--example ${example}: not a project to start from. Choose one of:\n  ${np.examples(root).join("\n  ")}`); exitWith(1);
        }
        const extras = () => {   // opt-in: agent files, project skills; --tailwind is skipped (needs an npm install)
          if (agents) { np.agentFiles(root, dest, name); console.log(`wrote ${dest}/AGENTS.md and CLAUDE.md`); }
          if (skills) console.log(`installed project skills (${np.installSkills(root, dest).join(", ") || "none found"}) in ${dest}/.claude/skills`);
          if (tailwind) console.log("--tailwind skipped: Tailwind needs an npm install, which `new` never runs (add it in the film's own package if you need it)");
        };
        if (rend === "remotion" && example === undefined) {   // optional, not open source: rm/ gets its own node_modules on the first build, after a yes
          const p = JSON.parse(fs.readFileSync(path.join("projects", "example-hf", "project.json"), "utf8"));
          fs.mkdirSync(dest, { recursive: true });
          fs.writeFileSync(path.join(dest, "project.json"), JSON.stringify({ ...p, title: name, renderer: "remotion", out: `out/${name}.mp4`, ci: undefined }, null, 2) + "\n");
          fs.cpSync(path.join("templates", "remotion"), path.join(dest, "rm"), { recursive: true, filter: (s) => !/node_modules/.test(s) });
          // stub page so sched.py and theme.mjs run before the first render; the renderer replaces it with the QA host page
          fs.mkdirSync(path.join(dest, "film"), { recursive: true });
          fs.writeFileSync(path.join(dest, "film", "index.html"), '<!doctype html>\n<link rel="stylesheet" href="theme.css">\n');
          console.log(`created ${dest} — edit project.json (script) and rm/src/Film.jsx (the edit; React, rendered by Remotion)`);
          console.log(`Remotion is not installed yet: the first \`reelwright all ${name}\` shows its licence (free only for individuals,`);
          console.log(`companies of up to 3 people and non-profits) and asks before installing ~250 MB into ${dest}/rm/node_modules.`);
          return extras();
        }
        const src = path.join("projects", example ?? (hf ? "example-hf" : "example"));
        const skip = new Set(["clips", "frames", "stills", "vo", "out", "mix.wav", "timeline.json",
          "music/bed.wav", "music/grid.json", "film/data.js", "film/clip.js", "hf/kit", "hf/kit-data.js"]);
        fs.cpSync(src, dest, { recursive: true, filter: (s) => !skip.has(path.relative(src, s).split(path.sep).join("/")) &&
          (example === undefined || !/(^|[\\/])(node_modules|\.cache|stills-[^\\/]*|frames-[^\\/]*)([\\/]|$)/.test(path.relative(src, s))) });
        console.log(hf ? `created ${dest} — edit project.json (script) and hf/film.js (the edit)`
          : `created ${dest} — edit project.json (script), record.mjs (the take), film/film.js (the edit)`);
        console.log(`then: reelwright all ${name}`);
        extras();
      },
      add() {
        const name = args[0];
        const dir = path.join("vendor", "hyperframes", "registry", "components", name || "");
        if (!name || !/^[\w-]+$/.test(name) || !isDir(dir)) {
          console.log("usage: reelwright add [project] <component>   (list: vendor/hyperframes/registry/components/)"); exitWith(1);
        }
        const item = JSON.parse(fs.readFileSync(path.join(dir, "registry-item.json"), "utf8"));
        const files = (item.files || []).map((f) => f.path);
        if (files.length !== 1 || !files[0].endsWith(".html")) {
          console.log(`${name} needs ${files.join(", ")} — only single-file components are vendored`); exitWith(1);
        }
        const dest = path.join(proj, "hf", "blocks", name + ".html");
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, `<!-- ${name} from the HyperFrames catalog (heygen-com/hyperframes, Apache-2.0, see ` +
          `vendor/hyperframes/LICENSE and VENDORED.md). Drive it from render(t) via KIT.block("${name}"). -->\n` +
          fs.readFileSync(path.join(dir, files[0]), "utf8"));
        console.log(`${dest} — ${item.description || item.title}`);
      },
      async "from-url"() {
        const y = args.indexOf("--yes"), yes = y >= 0 && !!args.splice(y, 1);
        const [url, name] = args;
        if (!/^(https?|file):\/\//i.test(url || "")) {
          console.log("usage: reelwright from-url <url> [name] [--yes]   (only capture sites you own or have the right to use)"); exitWith(1);
        }
        const { fromUrl } = await import("./from_url.mjs");
        let r;
        try { r = await fromUrl(url, name); } catch (e) { console.error(e.message); exitWith(1); }
        console.log(`\ndrafted ${path.relative(root, r.dir)} — the voiceover:\n`);
        for (const l of r.lines) console.log(`  ${l.id.padEnd(5)} ${l.text}`);
        if (r.numbers.length) console.log(`\nnumbers inside the screenshots (shown with a "Source:" credit — real figures only):\n` +
          r.numbers.map((n) => `  ${n.id.padEnd(5)} ${n.nums.join("  ")}`).join("\n"));
        proj = path.relative(root, r.dir);
        if (!yes) return console.log(`\nedit the lines in ${proj}/project.json (and on-screen copy in hf/site.js), then: reelwright all ${r.name}`);
        C.all();
      },
      async "theme-from"() {
        const [src, name] = args;
        if (!src) { console.log("usage: reelwright theme-from <url|image> [name]   (only capture sites you own or have the right to use)"); exitWith(1); }
        const { themeFrom } = await import("./from_url.mjs");
        let r;
        try { r = await themeFrom(src, name); } catch (e) { console.error(e.message); exitWith(1); }
        console.log(`${path.relative(root, r.out)} (on ${r.d.base})\n  ${r.d.notes.join("\n  ")}\nuse it: "style": "${r.name}" in project.json, or --style ${r.name}`);
      },
      record() {
        const f = path.join(proj, "record.mjs");
        if (!fs.existsSync(f)) return console.log(`(${proj} has no record.mjs — nothing to record)`);
        step("record"); runChild(process.execPath, f);
      },
      vo() {
        if (process.env.REELWRIGHT_LANG) {   // the base-language VO too: --lang cues map from its word positions
          const lang = process.env.REELWRIGHT_LANG; delete process.env.REELWRIGHT_LANG;
          step("vo"); py("vo.py"); process.env.REELWRIGHT_LANG = lang;
        }
        step("vo"); py("vo.py", ...args);
      },
      beatgrid() { step("beatgrid"); py("beatgrid.py"); },
      sched() { step("sched"); py("sched.py"); },
      info() { step("info"); render("info"); },
      music() { step("music"); py("music.py"); },
      mix() { step("mix"); py("mix.py"); },
      stills() { step("stills"); render("stills", ...args); py("sheet.py"); },
      frames() { step("frames"); render("frames", ...args); },
      encode() { step("encode"); render("encode"); },
      qa() { step("qa"); py("qa.py"); },
      async themes() { const m = await import("./theme.mjs"); console.log(m.themes().join("\n")); },
      async beats() {
        try { const m = await import("./beats.mjs"); await m.cli(proj, args); }
        catch (e) { console.error(e.message); exitWith(1); }
      },
      verify() { step("verify"); render("verify"); },
      preview() { runChild(process.execPath, path.join("tools", "preview.mjs"), proj); },
      gen() { runChild(process.execPath, path.join("tools", "gen.mjs"), proj, ...args); },
      async remix() {
        const { furthest, variety } = await import("./look.mjs");
        const looks = furthest(proj).map((s, i) => [s, Object.keys(SIZES)[i]]);
        if (!fs.existsSync(path.join(proj, "timeline.json"))) C.info();
        const dur = JSON.parse(fs.readFileSync(path.join(proj, "timeline.json"), "utf8")).DUR;
        const ts = [0.25, 0.5, 0.75].map((f) => +(f * dur).toFixed(2)).join(",");
        const out = path.join(proj, "stills-remix"), keep = path.join(proj, "stills-keep"), stills = path.join(proj, "stills");
        rm("stills-remix"); fs.mkdirSync(out);
        // the user's own stills come back after, also when a step fails (run() exits the process)
        const restore = () => { if (fs.existsSync(keep)) { rm("stills"); fs.renameSync(keep, stills); } };
        if (fs.existsSync(stills)) { fs.renameSync(stills, keep); process.once("exit", restore); cleanups.push(restore); }
        const ENV = ["REELWRIGHT_STYLE", "REELWRIGHT_FORMAT", "REELWRIGHT_SIZE"], saved = ENV.map((k) => process.env[k]);
        looks.forEach(([s, f], i) => {
          console.log(`\n\x1b[1;36m■ ${s} · ${f}\x1b[0m`);
          Object.assign(process.env, { REELWRIGHT_STYLE: s, REELWRIGHT_FORMAT: f, REELWRIGHT_SIZE: SIZES[f] });
          C.sched(); step("stills"); render("stills", ts);
          fs.renameSync(stills, path.join(out, `${i + 1} ${s} · ${f}`));
        });
        ENV.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i])));
        restore();
        C.sched();   // back to project.json's own size and look
        (await import("./theme.mjs")).writeTheme(path.resolve(proj), project());
        py("sheet.py", "stills-remix");
        const [st, msg] = variety(proj);
        console.log(`\nvariety: ${st} ${msg}`);
      },
      clean() {
        rm("frames", "stills", ".cache", "mix.wav", "music/bed.wav", ...fs.readdirSync(proj).filter((f) => /^(frames|stills)-/.test(f)));
        console.log(`cleaned ${proj} (mp4 kept)`);
      },
      audio() { args.length = 0; C.vo(); C.sched(); C.info(); C.music(); C.mix(); },
      film() { args.length = 0; C.sched(); C.info(); C.mix(); rm("frames"); C.frames(); C.encode(); },
      all() {
        args.length = 0;
        C.record(); C.vo();
        if (hasTrack()) C.beatgrid();
        C.sched(); C.info(); C.music(); C.mix();
        rm("frames"); C.frames(); C.encode(); C.qa();
        console.log(`\n\x1b[1;32m✔ done:\x1b[0m ${path.join(proj, project().out || "out/film.mp4")}`);
      },
    };

    if (LOCK && Object.hasOwn(C, cmd)) {   // --lock: wait for the renders asked before this one (tools/render_lock.mjs), hold it until this command ends
      const { acquire } = await import("./render_lock.mjs");
      try { acquire({ ...LOCK, log: (m) => console.log(m) }); } catch (e) { console.error(e.message); exitWith(1); }
      for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));
    }

    // --formats: shared steps once, then these steps per format with the frame size in the env (tools/sched.py and
    // tools/render.mjs read it). frames/ and stills/ are parked as frames-<fmt>/ and stills-<fmt>/ between formats.
    const PER_FORMAT = {
      film: ["sched", "info", "frames", "encode"], all: ["sched", "info", "frames", "encode", "qa"],
      stills: ["sched", "stills"], frames: ["sched", "frames"], encode: ["encode"], qa: ["qa"],
    };
    const SHARED = { film: ["sched", "info", "mix"], all: ["record", "vo", "beatgrid", "sched", "info", "music", "mix"] };
    if (formats && Object.hasOwn(PER_FORMAT, cmd)) {
      const extra = args.splice(0).filter(() => !SHARED[cmd]);   // film/all take no extra args, as without --formats
      for (const s of SHARED[cmd] || []) if (s !== "beatgrid" || hasTrack()) await C[s]();
      for (const f of formats) {
        console.log(`\n\x1b[1;36m■ format ${f}\x1b[0m`);
        Object.assign(process.env, { REELWRIGHT_FORMAT: f, REELWRIGHT_SIZE: SIZES[f] });
        const d = cmd === "stills" ? "stills" : "frames";
        rm(d);   // start from this format's parked dir, or empty
        if (fs.existsSync(path.join(proj, `${d}-${f}`))) fs.renameSync(path.join(proj, `${d}-${f}`), path.join(proj, d));
        for (const s of PER_FORMAT[cmd]) { args.splice(0, args.length, ...extra); await C[s](); }
        if (fs.existsSync(path.join(proj, d))) fs.renameSync(path.join(proj, d), path.join(proj, `${d}-${f}`));
      }
      delete process.env.REELWRIGHT_FORMAT; delete process.env.REELWRIGHT_SIZE;
      if (PER_FORMAT[cmd].includes("sched")) await C.sched();   // leave the data file at project.json's own size
    } else if (/^[\w-]+$/.test(cmd) && fs.existsSync(path.join("tools", "commands", cmd + ".mjs"))) {
      // a plug-in command (wins over a built-in of the same name): default export gets what the built-ins use
      const m = await import(pathToFileURL(path.join(root, "tools", "commands", cmd + ".mjs")).href);
      await m.default({ proj, args, ROOT: root, PY, run: runChild, py, render, step, project, rm });
    } else if (Object.hasOwn(C, cmd)) {
      await C[cmd]();
    } else if (!["help", "--help", "-h"].includes(cmd0)) {   // exit code 2 = usage; the names it is close to
      const near = didYouMean(cmd0, commandNames(root));
      console.error(`reelwright: unknown command "${cmd0}"${near.length ? `\ndid you mean: ${near.join(", ")}` : ""}\n(reelwright help lists every command)`);
      exitWith(2);
    } else {
      console.log(helpText(root));
    }
  } catch (e) {
    if (e instanceof ExitSignal) exitCode = e.code;
    else throw e;
  } finally {
    if (capture) {
      process.stdout.write = origStdoutWrite;
      process.stderr.write = origStderrWrite;
    }
    if (interceptExit) process.exit = origExit;
    for (const fn of cleanups.reverse()) fn();
    if (!topLevel) {
      restoreEnv(origEnv);
      process.chdir(origCwd);
    }
  }
  return { exit: exitCode, stdout: outChunks.join(""), stderr: errChunks.join("") };
}

export async function run(command, args = [], opts = {}) {
  const { root = ROOT, capture = true, env, isolate = false, signal } = opts;
  if (isolate || signal) return runIsolated(command, args, { root, capture, env, signal });
  const rawArgv = command ? [command, ...args] : [...args];
  return executeInProcess(rawArgv, { root, capture, env, topLevel: false });
}

export async function runCli(argv = process.argv.slice(2), opts = {}) {
  const r = await executeInProcess(argv, { root: opts.root || ROOT, capture: false, env: opts.env, topLevel: true });
  return r.exit;
}
