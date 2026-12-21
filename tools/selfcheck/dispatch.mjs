// node tools/selfcheck/dispatch.mjs — exercises tools/dispatch.mjs directly through its Interface
// (commandNames, didYouMean, helpText, hasOwnJson, run in-process & isolated) and verifies
// qa-strict's structured result channel (REELWRIGHT_QA_RESULT from tools/qa.py). Offline.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ROOT, commandNames, didYouMean, helpText, hasOwnJson, run } from "../dispatch.mjs";
import { commandNames as jsonCommandNames } from "../commands/json.mjs";

const PY = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

// ── 1. metadata & command lookup ──
const names = commandNames(ROOT);
assert.deepEqual(names, jsonCommandNames(ROOT), "json.mjs re-exports dispatch commandNames");
for (const c of ["new", "qa", "film", "all", "themes", "json", "make", "batch", "qa-strict", "skills"]) {
  assert.ok(names.includes(c), `commandNames includes ${c}`);
}
assert.deepEqual(didYouMean("stils", names).slice(0, 1), ["stills"]);
assert.equal(hasOwnJson("catalog", ROOT), true);
assert.equal(hasOwnJson("themes", ROOT), false);
const help = helpText(ROOT);
assert.match(help, /reelwright <command>/);
assert.match(help, /qa-strict \[project\]/);

// ── 2. in-process dispatch: success, failure, usage error, env/cwd isolation, --json rewrite ──
const cwdBefore = process.cwd();
const styleBefore = process.env.REELWRIGHT_STYLE;

let r = await run("themes");
assert.equal(r.exit, 0, r.stderr);
assert.match(r.stdout, /dark-tech/);
assert.equal(r.stderr, "");

r = await run("help");
assert.equal(r.exit, 0);
assert.equal(r.stdout, help + "\n");

r = await run("docs", ["zzzz-nothing"]);
assert.equal(r.exit, 1, "process.exit(1) inside a plug-in is intercepted cleanly");
assert.match(r.stdout, /no doc matches/);

r = await run("stils");
assert.equal(r.exit, 2, "unknown command exits 2 in-process");
assert.match(r.stderr, /did you mean: stills/);
assert.equal(r.stdout, "");

// global flag mutates env during run, must be restored afterwards
r = await run("themes", ["--style", "editorial"]);
assert.equal(r.exit, 0);
assert.equal(process.env.REELWRIGHT_STYLE, styleBefore, "REELWRIGHT_STYLE restored after in-process run");
assert.equal(process.cwd(), cwdBefore, "cwd restored after in-process run");

// --json flag rewrite works through run()
r = await run("themes", ["--json"]);
assert.equal(r.exit, 0, r.stderr);
const envJson = JSON.parse(r.stdout);
assert.equal(envJson.ok, true);
assert.equal(envJson.command, "themes");
assert.match(envJson.stdout, /dark-tech/);

// ── 3. isolated dispatch + AbortSignal ──
const iso = await run("themes", [], { isolate: true });
assert.equal(iso.exit, 0);
assert.match(iso.stdout, /dark-tech/);
const ac = new AbortController();
ac.abort();
const aborted = await run("themes", [], { isolate: true, signal: ac.signal });
assert.equal(aborted.aborted, true);
assert.notEqual(aborted.exit, 0);

// ── 4. structured QA result channel (tools/qa.py -> REELWRIGHT_QA_RESULT) + in-process qa-strict ──
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-qa-"));
try {
  const proj = path.join(tmp, "proj");
  fs.mkdirSync(path.join(proj, "frames"), { recursive: true });
  fs.mkdirSync(path.join(proj, "film"), { recursive: true });
  fs.writeFileSync(path.join(proj, "project.json"), JSON.stringify({
    fps: 2, width: 64, height: 36, qa: { loudness: false },
  }));
  // 1x1 white PNG (verified valid by Pillow; non-black so `dark` check does not trigger)
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  for (const f of ["f00000.png", "f00001.png"]) fs.writeFileSync(path.join(proj, "frames", f), png);
  fs.writeFileSync(path.join(proj, "film", "index.html"),
    `<body><script>window.KIT={token:()=>"#888",safe:{x:0,w:64},stage:document.body,u:1};` +
    `window.VO={};window.FILM={DUR:1};window.render=async()=>{};window.READY=Promise.resolve(true);</script></body>`);

  // Case A: WARN-only film (scale(0) triggers scale-zero WARN, exit 0 from qa, exit 1 from qa-strict)
  fs.writeFileSync(path.join(proj, "film", "film.js"), `const x = "transform: scale(0)";\n`);
  const resWarn = path.join(tmp, "qa-warn.json");
  const q1 = spawnSync(PY, [path.join(ROOT, "tools", "qa.py"), proj], {
    cwd: ROOT, encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "1", REELWRIGHT_NODE: process.execPath, REELWRIGHT_QA_RESULT: resWarn },
  });
  assert.equal(q1.status, 0, q1.stdout + q1.stderr);
  const j1 = JSON.parse(fs.readFileSync(resWarn, "utf8"));
  assert.equal(j1.exit, 0);
  assert.equal(j1.fails, 0);
  assert.equal(j1.warnings, 1, `expected 1 structured warning: ${JSON.stringify(j1)}`);
  assert.equal(j1.warnItems[0].check, "scale-zero");

  const s1 = await run("qa-strict", [proj]);
  assert.equal(s1.exit, 1, "qa-strict fails on WARN-only film via structured result");
  assert.match(s1.stdout, /qa-strict: 1 WARN line:/);

  // Case B: clean film (no FAIL, no WARN -> qa-strict exits 0)
  fs.writeFileSync(path.join(proj, "film", "film.js"), `const x = "transform: scale(0.93)";\n`);
  const resClean = path.join(tmp, "qa-clean.json");
  const q2 = spawnSync(PY, [path.join(ROOT, "tools", "qa.py"), proj], {
    cwd: ROOT, encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "1", REELWRIGHT_NODE: process.execPath, REELWRIGHT_QA_RESULT: resClean },
  });
  assert.equal(q2.status, 0, q2.stdout + q2.stderr);
  const j2 = JSON.parse(fs.readFileSync(resClean, "utf8"));
  assert.deepEqual(j2, { exit: 0, fails: 0, warnings: 0, warnItems: [] });

  const s2 = await run("qa-strict", [proj]);
  assert.equal(s2.exit, 0, s2.stdout + s2.stderr);
  assert.match(s2.stdout, /qa-strict: no FAIL, no WARN/);

  console.log(`dispatch self-check: ${names.length} commands, in-process & isolated run(), env/cwd isolation, --json rewrite, structured QA channel + qa-strict OK`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
