// The studio's server (reelwright studio → tools/commands/studio.mjs). Plain node:http, no framework, no new dependency.
//
// Trust boundary, in the order a request meets it (docs/playbook/studio.md has the prose):
//   1. listens on 127.0.0.1 only, and every request's Host must be localhost:PORT / 127.0.0.1:PORT (no DNS rebinding:
//      another site can't read the repo or the project through the user's browser);
//   2. the only state-changing routes are POST /__save and POST /__run, and they need `content-type: application/json`
//      AND an Origin equal to the studio's own origin (a cross-site page can send neither: it can't write, and with the
//      Host check it can't read either);
//   3. writes touch exactly <project>/project.json and <project>/brand.json, validated, atomically (tmp + rename);
//   4. jobs run only from a fixed allow-list of repo commands, via spawn(process.execPath, [...]) with no shell and a
//      numeric-only argument; one at a time (409 while busy);
//   5. static GET is read-only, from the repo root (and the project folder when it lives outside it), path traversal
//      and dot-folders (.git, .reelwright/credentials.json, .env) refused.
// The studio edits data (project.json, brand.json). It never writes film.js or any animation code.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { themes, writeTheme } from "../theme.mjs";
import { copyKit, kitFiles } from "../kit_files.mjs";
import { HIDE, CLOCK, TEXT_RULE } from "./shims.mjs";
import { panels, checkPanelFields } from "./panels.mjs";   // H5 right-panel routes (undo, renders queue, lint, assets, catalog, captions, source…)
import { agent } from "./agent.mjs";   // remotion:2.8.1: POST /__agent, the MCP-free look / inspect / select / set-style / frame (docs/playbook/studio.md)

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf", ".mp4": "video/mp4", ".webm": "video/webm" };
const MAX_BODY = 2 * 1048576;
const posix = (p) => p.split(path.sep).join("/");
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
// changes that are only a build writing its own output: never a reason to reload the page
const SKIP = /^(\.?frames|stills|out|slideshows|\.cache)([-./]|$)|^hf\/kit\/|(^|\/)theme\.css$|^timeline\.json$|\.(mp4|tmp)$/;
// jobs that change what the film is made from (the page reloads when they end); the others only write stills/out/…
const INPUT_JOBS = new Set(["sched", "audio"]);

export function startStudio({ ROOT, DIR, port, editSource = false }) {   // editSource: `studio --edit-source` lets the source panel write text files inside the project
  ROOT = fs.realpathSync(ROOT); DIR = fs.realpathSync(DIR);
  const inRoot = DIR.startsWith(ROOT + path.sep);
  // a project outside the repo (a temp folder) is served under /__p/; inside, under its own repo path as preview.mjs does
  const mount = inRoot ? "/" + posix(path.relative(ROOT, DIR)) : "/__p";
  const readProject = () => JSON.parse(fs.readFileSync(path.join(DIR, "project.json"), "utf8"));
  const isHf = (P) => P.renderer === "hyperframes";
  // symlink-aware: a link inside the project that points out of it does not count as inside. A file that doesn't exist
  // yet (project.json "out") is judged by its parent folder.
  const real = (f) => { try { return fs.realpathSync(f); } catch { return path.join(real(path.dirname(f)), path.basename(f)); } };
  const inside = (p) => { const f = real(path.resolve(DIR, p)); return f === DIR || f.startsWith(DIR + path.sep); };
  const fileInside = (p) => { try { return inside(p) && fs.statSync(path.resolve(DIR, p)).isFile(); } catch { return false; } };
  const reply = (res, code, obj) => {
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(obj));
  };

  // ── what render.mjs does before a render: theme.css, and for HyperFrames the kit copied into hf/kit/ ──
  // theme.mjs exits on a bad style or brand.json (and prints why): here that's text for the log pane, not the end of the studio
  function prepare() {
    const lines = [], ce = console.error, exit = process.exit;
    console.error = (...a) => lines.push(a.join(" "));
    process.exit = () => { throw new Error("theme.css not updated"); };
    try {
      const P = readProject();
      writeTheme(DIR, P);
      if (isHf(P)) copyKit(path.join(DIR, "hf"));
    } catch (e) { lines.push(e.message); } finally { console.error = ce; process.exit = exit; }
    return lines.join("\n");
  }
  prepare();

  // ── validation: what a save may write ──
  function checkProject(P) {
    if (!Array.isArray(P.lines)) return "project.json: \"lines\" must be an array of { id, text }";
    const seen = new Set();
    for (const l of P.lines) {
      if (!isObj(l) || typeof l.id !== "string" || typeof l.text !== "string") return "project.json: every line needs a string id and text";
      if (!/^[\w-]+$/.test(l.id)) return `project.json: line id "${l.id}" must be letters, digits, _ or - (it names files in vo/)`;
      if (seen.has(l.id)) return `project.json: duplicate line id "${l.id}"`;
      seen.add(l.id);
      if ("gap" in l && !num(l.gap, 0, 60)) return `project.json: line "${l.id}" gap must be a number from 0 to 60`;
    }
    if ("style" in P && !(typeof P.style === "string" && themes().includes(P.style))) return `project.json: unknown style (have: ${themes().join(", ")})`;
    if ("fps" in P && !num(P.fps, 1, 240)) return "project.json: fps must be a number from 1 to 240";
    for (const k of ["width", "height"]) if (k in P && !(Number.isInteger(P[k]) && P[k] > 0 && P[k] <= 8192)) return `project.json: ${k} must be a whole number`;
    if ("renderer" in P && !(typeof P.renderer === "string" && /^[\w-]+$/.test(P.renderer))) return "project.json: renderer must be a name";
    if ("out" in P && !(typeof P.out === "string" && inside(P.out))) return "project.json: out must be a path inside the project";
    return checkPanelFields(P, () => X.fxNames());
  }
  // theme.mjs reads brand.json's logo and font files and copies/inlines them into theme.css, which is served: every
  // path it will read (the logo, and the src of EVERY font entry that is an object, in an array or an object) must be
  // a real file inside the project. theme.mjs treats any non-string font value as { family, src }, so only a string
  // (a bundled family name) or a plain object is allowed.
  function checkBrand(B) {
    if ("logo" in B && !(typeof B.logo === "string" && fileInside(B.logo))) return "brand.json: logo must be an existing file inside the project";
    if ("colors" in B && !isObj(B.colors)) return "brand.json: colors must be an object";
    if ("fonts" in B) {
      if (!isObj(B.fonts)) return "brand.json: fonts must be an object of role: family | { family, src }";
      for (const [role, f] of Object.entries(B.fonts)) {
        if (typeof f === "string") continue;
        if (!isObj(f)) return `brand.json: fonts.${role} must be a family name or { family, src }`;
        if (typeof f.family !== "string") return `brand.json: fonts.${role}.family must be a string`;
        if (!(typeof f.src === "string" && fileInside(f.src))) return `brand.json: fonts.${role}.src must be an existing file inside the project`;
      }
    }
    return null;
  }
  const FILES = { project: ["project.json", checkProject], brand: ["brand.json", checkBrand] };

  // ── jobs: the allow-list. One at a time; output tail goes to every open page ──
  const clients = new Set();
  const send = (o) => { for (const c of clients) c.write(`data: ${JSON.stringify(o)}\n\n`); };
  const bin = path.join(ROOT, "bin", "reelwright.mjs");
  const JOBS = {
    sched: () => [bin, "sched", DIR],
    audio: () => [bin, "audio", DIR],                                       // network: edge-tts
    stills: (t) => [bin, "stills", DIR, ...(t == null ? [] : [String(t)])], // t: a validated number, the only extra argument
    taste: () => [path.join(ROOT, "tools", "checks", "taste.page.mjs"), DIR],
    embed: () => [bin, "embed", DIR],
    mix: () => [bin, "mix", DIR],                                           // applies the audio rack (project.json "fx", "limiter"); offline
    check: () => [bin, "check", DIR],                                       // the layout audit (a lint pass in the browser)
    captions: () => [bin, "captions", DIR],                                 // transcript.json from the voiceover's word times
    // a validated plain object from panels.mjs (/__slideshow): numbers rounded, transition names from a list, folder and name from strict patterns
    slideshow: (a) => [bin, "slideshow", a.src, "--out", a.out, "--seconds", String(a.seconds), "--tdur", String(a.tdur), "--transition", a.transition, "--size", a.size],
    add: (name) => [bin, "add", DIR, name],                                // name: validated against the catalog by panels.mjs
    film: (r) => [bin, "film", DIR, ...r.args],                             // a queued render: every flag value comes from a fixed list
  };
  const DIRECT = new Set(["sched", "audio", "mix", "stills", "taste", "embed", "check", "captions"]);   // what POST /__run may start by itself
  let job = null, child = null, lastJobEnd = 0;
  const results = { still: null, sheet: null, embed: null };               // survive a page reload
  const url = (f) => `${mount}/${posix(path.relative(DIR, f))}?v=${fs.statSync(f).mtimeMs | 0}`;
  function finishJob(kind, t) {
    const out = path.join(DIR, "stills");
    if (kind === "stills" && job.code === 0) {
      // `stills` clears stills/ first, so each run replaces the other's files
      results.sheet = results.still = null;
      if (t == null) { const s = path.join(out, "sheet.jpg"); if (fs.existsSync(s)) results.sheet = url(s); }
      else {
        const f = fs.existsSync(out) && fs.readdirSync(out).filter((x) => /^t.*\.jpg$/.test(x)).sort()[0];
        if (f) results.still = { url: url(path.join(out, f)), t };
      }
    }
    if (kind === "embed" && job.code === 0 && fs.existsSync(path.join(DIR, "out", "embed.html"))) results.embed = url(path.join(DIR, "out", "embed.html"));
  }
  function runJob(kind, t) {
    if (job && job.state === "running") return false;
    job = { cmd: kind === "stills" && t == null ? "contact sheet" : kind === "film" ? `render ${t.label}` : kind === "add" ? `add ${t}` : kind, state: "running", code: null, out: "" };
    const note = (s) => { job.out = (job.out + s.replace(ANSI, "")).slice(-8000); send({ job }); };
    // own process group (POSIX), so closing the studio can end the render's python/chromium children with it
    child = spawn(process.execPath, JOBS[kind](t), { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32", ...(kind === "film" && { env: { ...process.env, ...t.env } }) });
    child.stdout.on("data", (d) => note(String(d)));
    child.stderr.on("data", (d) => note(String(d)));
    const end = (code, why) => {
      if (job.state !== "running") return;   // 'error' then 'close' both fire for a failed spawn
      job.state = "done"; job.code = code; if (why) job.out += `\n${why}`;
      child = null; lastJobEnd = Date.now();
      try { finishJob(kind, t); } catch (e) { job.out += `\n${e.message}`; }
      if (kind === "film") { t.state = t.cancel ? "cancelled" : code === 0 ? "done" : "failed"; t.code = code; send({ queue: queueView() }); }
      send({ job, results });
      clearTimeout(pumpTimer); pumpTimer = setTimeout(pump, 50);                  // the next queued render
      // the files the job wrote reach the page as one reload, after the watcher has seen them (flush() ignores a
      // render's own writes unless the job changes the film's inputs); edits made while it ran are released here too
      schedule(300);
    };
    child.on("error", (e) => end(1, `could not start: ${e.message}`));
    child.on("close", (code) => end(code ?? 1));
    send({ job });
    return true;
  }

  // ── the renders queue: one render at a time (the job lock), the rest wait here in the order they were asked ──
  const renders = []; let rseq = 0, pumpTimer = null;
  const queueView = () => renders.map(({ id, label, state, code }) => ({ id, label, state, code }));
  function pump() {
    if (job && job.state === "running") return;
    const next = renders.find((r) => r.state === "queued");
    if (!next) return;
    next.state = "running";
    if (!runJob("film", next)) next.state = "queued";
    send({ queue: queueView() });
  }
  function enqueue(o) {
    if (renders.filter((r) => r.state === "queued").length >= 20) throw new Error("the render queue is full (20 waiting)");
    const label = [o.format, o.resolution, o.quality, o.fps && `${o.fps}fps`, o.gpu && "gpu", o.props && "props"].filter(Boolean).join(" ") || "default";
    const r = { id: ++rseq, label, state: "queued", code: null, cancel: false, env: { ...(o.fps && { FPS: String(o.fps) }), ...(o.gpu && { PRODUCER_BROWSER_GPU_MODE: "hardware" }) },
      args: [...(o.format ? ["--formats", o.format] : []), ...(o.resolution ? ["--resolution", o.resolution] : []), ...(o.quality ? ["--quality", o.quality] : []),
        ...(o.props ? ["--props-file", path.join(DIR, "props.json")] : [])] };   // the file the Props tab wrote: the only path that reaches the command line
    renders.push(r); if (renders.length > 50) renders.splice(0, renders.length - 50);
    send({ queue: queueView() }); pump(); return r;
  }
  function cancel(id) {
    const r = renders.find((x) => x.id === id);
    if (!r || !["queued", "running"].includes(r.state)) return false;
    if (r.state === "queued") r.state = "cancelled"; else { r.cancel = true; killJob(); }
    send({ queue: queueView() }); return true;
  }
  const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
  // a write by a panel (undo, redo, source, transcript) to project.json / brand.json is what a save is: theme and kit follow, the lines are placed again
  // changed(rel): the page reloads for the studio's own write even where the watcher misses it (Linux recursive fs.watch lost the second rename over a file)
  const afterWrite = (rel) => { changed(rel); if (/^(project|brand)\.json$/.test(rel)) { prepare(); runJob("sched"); } };
  const X = panels({ ROOT, DIR, PY: python, reply, inside, posix, num, readProject, isHf, afterWrite, editSource });
  const A = agent({ DIR, readProject, isHf, send, editSource, writeSource: X.write, busy: () => !!job && job.state === "running" });
  const jobsApi = { busy: () => !!job && job.state === "running", enqueue, cancel, job: (kind, arg) => runJob(kind, arg) };
  const GETS = new Set(["/__history", "/__peaks", "/__fx", "/__files", "/__file", "/__catalog", "/__assets", "/__lint", "/__transcript", "/__props", "/__slideshow"]);

  // ── static files and the page ──
  function resolveStatic(pathname) {
    let p = decodeURIComponent(pathname), base = ROOT;
    if (p.includes("\0")) return null;
    if (!inRoot && (p === "/__p" || p.startsWith("/__p/"))) { base = DIR; p = p.slice(4); }
    const f = path.join(base, p);
    if (f !== base && !f.startsWith(base + path.sep)) return null;
    const r = real(f);
    if (r !== base && !r.startsWith(base + path.sep)) return null;
    if (posix(path.relative(base, f)).split("/").some((s) => s.startsWith("."))) return null;   // .git, .env, .reelwright/
    if (posix(path.relative(base, r)).split("/").some((s) => s.startsWith("."))) return null;
    return f;
  }
  function info() {
    const text = fs.readFileSync(path.join(DIR, "project.json"), "utf8"), P = JSON.parse(text);
    const brand = path.join(DIR, "brand.json"), mix = path.join(DIR, "mix.wav");
    let voiced = null;
    try { voiced = JSON.parse(fs.readFileSync(path.join(DIR, "vo", "lines.json"), "utf8")); } catch { /* not voiced yet */ }
    return { dir: inRoot ? posix(path.relative(ROOT, DIR)) : DIR, page: `${mount}/${isHf(P) ? "hf" : "film"}/index.html`,
      width: P.width || 1920, height: P.height || 1080, fps: Number(P.fps || 60), title: P.title || path.basename(DIR),
      themes: themes(), project: text, brand: fs.existsSync(brand) ? fs.readFileSync(brand, "utf8") : null,
      mix: fs.existsSync(mix) ? url(mix) : null,
      // lines whose text differs from the one the voiceover was made from (vo/lines.json keeps it): need `audio`
      stale: (P.lines || []).filter((l) => !voiced || !voiced[l.id] || voiced[l.id].text !== l.text).map((l) => l.id),
      job, results, queue: queueView(), editSource, rev, idle: !(job && job.state === "running") && !renders.some((r) => r.state === "queued") && !timer && !pending.size, agent: { ...(A.view().t > 0 && { t: A.view().t }), ...(A.view().select?.line && { select: A.view().select.line }), css: A.css() } };
  }
  function serve(req, res) {
    const u = new URL(req.url, "http://localhost");
    if (u.pathname === "/__save" || u.pathname === "/__run" || u.pathname === "/__agent" || (X.POSTS.has(u.pathname) && !GETS.has(u.pathname))) return reply(res, 405, { error: "POST only" });
    if (req.method !== "GET") return reply(res, 405, { error: "GET only" });
    if (u.pathname === "/") { res.writeHead(302, { location: "/tools/studio/studio.html" }); return res.end(); }
    if (u.pathname === "/__studio") return reply(res, 200, info());
    if (GETS.has(u.pathname)) return void X.get(u, res).catch((e) => reply(res, 500, { error: e.message }));
    if (u.pathname === "/__events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      res.write(`data: ${JSON.stringify({ rev })}\n\n`); clients.add(res); req.on("close", () => clients.delete(res));   // rev: a page that loaded before the last reload was sent reloads now
      return;
    }
    const f = resolveStatic(u.pathname);
    if (!f) { res.writeHead(403); return res.end("forbidden"); }
    let P = null; try { P = readProject(); } catch { /* served as a plain file */ }
    if (P && f === path.join(DIR, isHf(P) ? "hf" : "film", "index.html") && fs.existsSync(f)) {
      // the film page gets the player shims (tools/studio/shims.mjs); for HyperFrames also the producer's text rule
      res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-store" });
      return res.end(fs.readFileSync(f, "utf8").replace(/<head[^>]*>/i, (h) => h + (isHf(P) ? TEXT_RULE : "") + HIDE + X.propsScript())
        .replace(/<\/body>/i, () => CLOCK + "</body>"));
    }
    fs.stat(f, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "content-type": TYPES[path.extname(f).toLowerCase()] || "application/octet-stream",
        "content-length": st.size, "cache-control": "no-store" });
      fs.createReadStream(f).pipe(res);
    });
  }

  // ── POST /__save, POST /__run ──
  function save(res, b) {
    const spec = Object.hasOwn(FILES, b.file) ? FILES[b.file] : null;
    if (!spec || typeof b.text !== "string") return reply(res, 400, { error: "file must be \"project\" or \"brand\", text a string" });
    let obj;
    try { obj = JSON.parse(b.text); } catch (e) { return reply(res, 400, { error: `not valid JSON: ${e.message}` }); }
    if (!isObj(obj)) return reply(res, 400, { error: `${spec[0]} must be a JSON object` });
    const bad = spec[1](obj);
    if (bad) return reply(res, 400, { error: bad });
    if (job && job.state === "running") return reply(res, 409, { error: `busy: ${job.cmd} is running` });
    // tmp file in the project folder, then rename: a reader never sees half a file
    const target = path.join(DIR, spec[0]), tmp = path.join(DIR, `.${spec[0]}.${process.pid}.tmp`);
    const before = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
    try { fs.writeFileSync(tmp, b.text.endsWith("\n") ? b.text : b.text + "\n"); fs.renameSync(tmp, target); }
    catch (e) { fs.rmSync(tmp, { force: true }); return reply(res, 500, { error: `could not write ${spec[0]}: ${e.message}` }); }
    X.record(spec[0], before);   // undo puts this text back
    const warn = prepare();                  // theme.css and the kit follow project.json / brand.json
    runJob("sched");                         // places the lines again; the page reloads when it ends
    reply(res, 200, { ok: true, warn });
  }
  function run(res, b) {
    if (typeof b.cmd !== "string" || !DIRECT.has(b.cmd)) return reply(res, 400, { error: "unknown command" });
    let t = null;
    if (b.cmd === "stills" && b.t != null) {
      if (!num(b.t, 0, 36000)) return reply(res, 400, { error: "t must be a number of seconds" });
      t = +b.t.toFixed(2);                   // the only argument that reaches a command line: a plain decimal number
    }
    if (!runJob(b.cmd, t)) return reply(res, 409, { error: `busy: ${job.cmd} is running` });
    reply(res, 202, { ok: true });
  }
  function post(req, res, u) {
    if (u.pathname !== "/__save" && u.pathname !== "/__run" && u.pathname !== "/__agent" && !X.POSTS.has(u.pathname)) return reply(res, 404, { error: "not found" });
    if (req.headers.origin !== `http://${req.headers.host}`) return reply(res, 403, { error: "bad Origin" });
    if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] || "")) return reply(res, 415, { error: "content-type must be application/json" });
    let n = 0; const chunks = [];
    // over the cap: answer once, then let the rest of the upload drain unread (destroying the socket would eat the 413)
    req.on("data", (c) => { n += c.length; if (n > MAX_BODY) { if (!res.writableEnded) reply(res, 413, { error: "too large" }); chunks.length = 0; } else chunks.push(c); });
    req.on("end", () => {
      if (res.writableEnded) return;
      let b;
      try { b = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return reply(res, 400, { error: "body must be JSON" }); }
      if (!isObj(b)) return reply(res, 400, { error: "body must be a JSON object" });
      if (u.pathname === "/__agent")   // look / inspect / select / set-style / frame: one command at a time, errors carry their HTTP status
        return void A.handle(b).then((r) => reply(res, 200, r), (e) => reply(res, Number.isInteger(e.code) ? e.code : 500, { error: e.message }));
      try { if (X.POSTS.has(u.pathname)) X.post(u.pathname, b, res, jobsApi); else (u.pathname === "/__save" ? save : run)(res, b); } catch (e) { reply(res, 500, { error: e.message }); }
    });
  }

  // ── watch: the project folder and the kit, as preview.mjs does; one debounced event for the page ──
  let pending = new Set(), timer = null, rev = 0;   // rev: how many reloads were sent; info() and every page load carry it
  const flush = () => {
    timer = null;
    if (job && job.state === "running") return;   // held until the job ends (schedule() then runs again)
    const files = [...pending]; pending = new Set();
    // a render stamps hf/index.html with the frame size and puts it back: not an edit
    const keep = INPUT_JOBS.has(job?.cmd) ? files : files.filter((f) => !(f === "hf/index.html" && Date.now() - lastJobEnd < 1500));
    if (!keep.length) return;
    if (keep.some((f) => /^(project|brand)\.json$|^(tools|themes)\//.test(f))) prepare();
    console.log("changed:", keep.join(", "));
    send({ changed: keep, rev: ++rev });
  };
  function schedule(ms = 150) { clearTimeout(timer); timer = setTimeout(flush, ms); }
  function changed(rel) {
    if (!rel || SKIP.test(rel)) return;
    // a folder's own event is no edit (its files report themselves): Windows sends one when a folder is only listed (/__files, /__assets), which reloaded the page
    if (fs.statSync(path.join(DIR, rel), { throwIfNoEntry: false })?.isDirectory()) return;
    A.invalidate(); pending.add(rel); schedule();
  }
  const watchers = [
    fs.watch(DIR, { recursive: true }, (_, f) => changed(f && posix(f))),
    fs.watch(path.join(ROOT, "tools"), (_, f) => kitFiles().includes(f) && changed("tools/" + f)),
    fs.watch(path.join(ROOT, "tools", "shotcards"), (_, f) => f && !f.endsWith(".mjs") && changed("tools/shotcards/" + f)),   // copyKit copies these into hf/kit/shotcards/
    fs.watch(path.join(ROOT, "themes"), (_, f) => f && f.endsWith(".css") && changed("themes/" + f)),
  ];
  // a watcher can fail (folder removed, too many watches): say so, keep serving
  for (const w of watchers) w.on("error", (e) => console.error(`studio: file watcher stopped: ${e.message}`));
  // the running job and everything it started: a process group on POSIX, `taskkill /T` on Windows
  const killJob = () => {
    if (!child || !child.pid) return;
    try {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else process.kill(-child.pid, "SIGTERM");
    } catch { child.kill(); }
  };

  return new Promise((resolve, reject) => {
    const HOSTS = new Set();
    const server = http.createServer((req, res) => {
      // no DNS rebinding: a page on another name that resolves to 127.0.0.1 is refused here
      if (!HOSTS.has(req.headers.host)) { res.writeHead(403); return res.end("forbidden host"); }
      try {
        const u = new URL(req.url, "http://localhost");
        if (req.method === "POST") post(req, res, u); else serve(req, res);
      } catch (e) { res.writeHead(e instanceof URIError ? 400 : 500); res.end(e.message); }
    });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const p = server.address().port;
      HOSTS.add(`localhost:${p}`); HOSTS.add(`127.0.0.1:${p}`);
      resolve({ port: p, url: `http://localhost:${p}/`,
        close() {
          clearTimeout(timer); clearTimeout(pumpTimer); watchers.forEach((w) => w.close()); killJob(); A.close();
          for (const c of clients) c.end();
          server.closeAllConnections?.(); server.close();
        } });
    });
  });
}
