// node tools/selfcheck/audit-fixes.mjs — fast offline regression tests for the verified audit fixes (H1-H17, M1-M27).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BIN = path.join(ROOT, "bin", "reelwright.mjs");
const PY = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const rw = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: "utf8" });
const py = (code, ...args) => spawnSync(PY, ["-c", code, ...args], { cwd: ROOT, encoding: "utf8" });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rw-audit-fixes-"));
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; };

try {
  // H1: code --id rejects path traversal and absolute paths
  await test("H1 code --id validation", () => {
    const src = path.join(tmp, "a.js");
    fs.writeFileSync(src, "const x = 1;\n");
    for (const bad of ["../escape", "a/b", "/tmp/abs", ".."]) {
      const r = rw("code", "projects/example-hf", "highlight", src, "--id", bad);
      assert.equal(r.status, 1, `expected exit 1 for --id ${bad}, got ${r.status}`);
      assert.match(r.stdout + r.stderr, /invalid --id/);
    }
  });

  // H2: slideshow name rejects path traversal and absolute paths
  await test("H2 slideshow name validation", () => {
    const dir = path.join(tmp, "slides");
    fs.mkdirSync(dir);
    for (const bad of ["../escape", "a/b", "/tmp/abs", ".."]) {
      const r = rw("slideshow", dir, bad);
      assert.equal(r.status, 1, `expected exit 1 for slideshow name ${bad}`);
      assert.match(r.stdout + r.stderr, /invalid name/);
    }
  });

  // H3: new <name> rejects path traversal and absolute paths
  await test("H3 new project name validation", () => {
    for (const bad of ["../escape", "a/b", "/tmp/abs", "..", "."]) {
      const r = rw("new", bad);
      assert.equal(r.status, 1, `expected exit 1 for new ${bad}`);
      assert.match(r.stdout + r.stderr, /invalid project name/);
    }
  });

  // H4: studio server refuses symlink pointing outside project/repo
  await test("H4 studio symlink guard", async () => {
    const outside = path.join(tmp, "secret.txt");
    fs.writeFileSync(outside, "top-secret");
    const proj = path.join(tmp, "proj");
    fs.mkdirSync(proj);
    fs.writeFileSync(path.join(proj, "project.json"), JSON.stringify({ title: "t", width: 320, height: 180, fps: 30, lines: [] }));
    fs.symlinkSync(outside, path.join(proj, "link.txt"));
    const { startStudio } = await import("../studio/server.mjs");
    const srv = await startStudio({ ROOT, DIR: proj, port: 0 });
    try {
      const res = await fetch(`${srv.url}__p/link.txt`);
      assert.equal(res.status, 403, `expected 403 for escaping symlink, got ${res.status}`);
    } finally { srv.close(); }
  });

  // H5: studio /__source rejects ./project.json and hf/../project.json
  await test("H5 studio /__source normalized project.json guard", async () => {
    const proj = path.join(tmp, "proj-h5");
    fs.mkdirSync(path.join(proj, "hf"), { recursive: true });
    fs.writeFileSync(path.join(proj, "project.json"), JSON.stringify({ title: "t", renderer: "hyperframes", lines: [] }));
    const { startStudio } = await import("../studio/server.mjs");
    const srv = await startStudio({ ROOT, DIR: proj, port: 0, editSource: true });
    try {
      for (const p of ["project.json", "./project.json", "hf/../project.json"]) {
        const res = await fetch(`${srv.url}__source`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: srv.url.slice(0, -1) },
          body: JSON.stringify({ path: p, text: "{}" }),
        });
        assert.equal(res.status, 400, `expected 400 for /__source ${p}, got ${res.status}`);
      }
    } finally { srv.close(); }
  });

  // H9: remotion Film.jsx scene divs are absolutely positioned
  await test("H9 remotion scene divs position absolute", () => {
    const src = fs.readFileSync(path.join(ROOT, "templates/remotion/src/Film.jsx"), "utf8");
    const matches = src.match(/<div style=\{\{\s*position:\s*'absolute',\s*left:\s*(?:S\.x|0)/g) || [];
    assert.ok(matches.length >= 3, `expected at least 3 absolutely positioned scene divs, got ${matches.length}`);
  });

  // H10: qa.py uses os.path.abspath in libvmaf_frames
  await test("H10 qa.py abspath in libvmaf_frames", () => {
    const src = fs.readFileSync(path.join(ROOT, "tools/qa.py"), "utf8");
    assert.match(src, /os\.path\.abspath\(main\)/);
    assert.match(src, /os\.path\.abspath\(ref\)/);
  });

  // H11 & M16: mix.py handles VO/SFX starting past the end without broadcast error
  await test("H11 mix.py VO/SFX past end", () => {
    const proj = path.join(tmp, "proj-h11");
    fs.mkdirSync(path.join(proj, "vo"), { recursive: true });
    const wav = path.join(proj, "vo", "l1.mp3");
    const gen = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=0.2", "-c:a", "libmp3lame", wav], { encoding: "utf8" });
    assert.equal(gen.status, 0, gen.stderr);
    fs.writeFileSync(path.join(proj, "project.json"), JSON.stringify({ title: "t", lines: [] }));
    fs.writeFileSync(path.join(proj, "timeline.json"), JSON.stringify({ DUR: 1.0, VO: { l1: { at: 5.0 } }, cues: [{ kind: "pop", t: 9.0 }] }));
    const r = spawnSync(PY, [path.join(ROOT, "tools/mix.py"), proj], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(proj, "mix.wav")));
    assert.ok(!fs.existsSync(path.join(proj, "mix.f32")));
  });

  // H14 & M15: audio_fx/mixfx same in/out path and alimiter clamping
  await test("H14/M15 audio_fx + mixfx in-place and ceiling clamp", () => {
    const wav = path.join(tmp, "tone.wav");
    const gen = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=0.3", wav], { encoding: "utf8" });
    assert.equal(gen.status, 0, gen.stderr);
    const r = py(`
import sys, os
sys.path.insert(0, sys.argv[1])
import mixfx, audio_fx
f = mixfx.limiter_filter(48000, ceiling_db=-60)
assert "limit=0.06250" in f, f
f2 = mixfx.limiter_filter(48000, ceiling_db=10)
assert "limit=1.00000" in f2, f2
mixfx.limit(sys.argv[2], sys.argv[2], 48000, ceiling_db=-6)
assert os.path.getsize(sys.argv[2]) > 1000
audio_fx.apply_file(sys.argv[2], sys.argv[2], [{"fx": "highpass", "freq": 100}], 48000)
assert os.path.getsize(sys.argv[2]) > 1000
`, path.join(ROOT, "tools"), wav);
    assert.equal(r.status, 0, r.stderr);
  });

  // H15: hit-sync.js preserves numeric KIT.dur(s)
  await test("H15 hit-sync.js preserves numeric KIT.dur", () => {
    const code = fs.readFileSync(path.join(ROOT, "tools/hit-sync.js"), "utf8");
    const ctx = { window: { KIT: { dur: (s) => s * 1.5, MUSIC: { marks: { intro: { t: 1, dur: 2.5 } } } } } };
    vm.runInNewContext(code, ctx);
    assert.ok(Math.abs(ctx.window.KIT.dur(0.6) - 0.9) < 1e-9);
    assert.equal(ctx.window.KIT.dur("intro"), 2.5);
  });

  // H16: dotlottie.mjs rejects corrupt central directory offsets cleanly
  await test("H16 dotlottie corrupt offset throws Error (not RangeError)", async () => {
    const { readZip } = await import("../dotlottie.mjs");
    // minimal valid CD pointing out of bounds
    const cd = Buffer.alloc(46 + 1 + 22);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(1, 28); // nl = 1
    cd.writeUInt32LE(5000, 42); // bad local header offset
    cd[46] = 97; // "a"
    cd.writeUInt32LE(0x06054b50, 47);
    cd.writeUInt16LE(1, 57);
    cd.writeUInt32LE(0, 63);
    assert.throws(() => readZip(cd), (e) => e instanceof Error && !(e instanceof RangeError));
  });

  // H17: bin/reelwright.mjs treats commands with [--json] header as owning --json
  await test("H17 --json preserved for audio-report/beatsync", () => {
    const bin = fs.readFileSync(BIN, "utf8");
    assert.match(bin, /\\\[--json\\\]/);
  });

  // M1: --style / --lang with no value exit 1
  await test("M1 --style/--lang missing value rejected", () => {
    for (const flag of ["--style", "--lang"]) {
      const r = rw("themes", flag);
      assert.equal(r.status, 1, `expected exit 1 for ${flag} without value`);
      assert.match(r.stderr, new RegExp(`${flag} needs`));
    }
  });

  // M5: remotion.mjs escapes </script> in RW_PROPS
  await test("M5 remotion.mjs escapes script close in props", () => {
    const src = fs.readFileSync(path.join(ROOT, "tools/renderers/remotion.mjs"), "utf8");
    assert.match(src, /JSON\.stringify\(props\)\.replace\(\/</);
  });

  // M8: render_opts.mjs drops NaN crf and keeps even dimensions
  await test("M8 render_opts NaN crf and even dims", async () => {
    const { outputFromEnv, resolution } = await import("../render_opts.mjs");
    const o = outputFromEnv({ REELWRIGHT_CRF: "not-a-num", REELWRIGHT_KEYFRAME_INTERVAL: "30" });
    assert.equal(o.crf, undefined);
    assert.equal(o.keyframeInterval, 30);
    const r = resolution({ width: 270, height: 270 }, 1.5);
    assert.equal(r.width % 2, 0);
    assert.equal(r.height % 2, 0);
  });

  // M14: motion.mjs rejects negative step
  await test("M14 motion.mjs rejects negative step", async () => {
    const { loadAssertions } = await import("../checks/motion.mjs");
    const f = path.join(tmp, "bad.motion.json");
    fs.writeFileSync(f, JSON.stringify({ assertions: [{ selector: "#a", range: [0, 1], step: -0.1, still: "x" }] }));
    const r = loadAssertions([f]);
    assert.equal(r.list.length, 0);
    assert.match(r.errors[0], /positive number/);
  });

  // M18: beats.mjs ignores Object.prototype keys in CSV headers
  await test("M18 beats.mjs ignores prototype header keys", async () => {
    const { beatsFromCSV } = await import("../beats.mjs");
    const r = beatsFromCSV("VO Script,constructor,toString\nhello,1,2\n");
    assert.equal(r.beats[0].raw.constructor, "1");
    assert.equal(r.beats[0].raw.toString, "2");
  });

  // M24: compare.mjs rejects NaN --at; batch.mjs rejects NaN --concurrency
  await test("M24 compare/batch NaN validation", () => {
    const r1 = rw("compare", "a", "b", "--at", "abc");
    assert.equal(r1.status, 1);
    const r2 = rw("batch", "projects/example-hf", "rows.json", "--concurrency", "abc");
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /--concurrency/);
  });

  // live macOS tester: unknown --renderer is rejected and creates nothing
  await test("renderer: unknown --renderer rejected", () => {
    const name = "rw-audit-badrenderer";
    fs.rmSync(path.join(ROOT, "projects", name), { recursive: true, force: true });
    const r = rw("new", name, "--renderer", "bogus");
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /unknown --renderer/);
    assert.ok(!fs.existsSync(path.join(ROOT, "projects", name)), "nothing created");
    const r2 = rw("new", name, "--renderer");
    assert.equal(r2.status, 1);
    assert.ok(!fs.existsSync(path.join(ROOT, "projects", name)), "nothing created");
  });

  // live macOS tester: --style / --lang need a value that is not another flag
  await test("style/lang: missing or flag-like value rejected", () => {
    for (const a of [["themes", "--style"], ["themes", "--style", "--lang"], ["themes", "--lang"], ["themes", "--lang", "--style", "x"]]) {
      const r = rw(...a);
      assert.equal(r.status, 1, a.join(" "));
      assert.match(r.stdout + r.stderr, /--(style|lang) needs/);
    }
    assert.equal(rw("themes", "--style", "swiss").status, 0);
  });

  // live macOS tester: missing prerequisites give one-line errors, not tracebacks or raw ffmpeg output
  await test("missing frames / timeline / VO: clean one-line errors", () => {
    const proj = path.join(tmp, "bare");
    fs.cpSync(path.join(ROOT, "projects", "example"), proj, { recursive: true });
    for (const d of ["frames", "timeline.json", "vo", "out"]) fs.rmSync(path.join(proj, d), { recursive: true, force: true });
    const clean = (r, re) => {
      const out = (r.stdout + r.stderr).trim();
      assert.equal(r.status, 1, out);
      assert.match(out, re);
      assert.doesNotMatch(out, /Traceback/);
      assert.ok(out.split("\n").length <= 2, "short message: " + out);
    };
    clean(spawnSync(process.execPath, [path.join(ROOT, "tools", "render.mjs"), proj, "encode"], { cwd: ROOT, encoding: "utf8" }), /no frames in .*run frames first/);
    clean(spawnSync(PY, [path.join(ROOT, "tools", "qa.py"), proj], { cwd: ROOT, encoding: "utf8" }), /qa: no frames\/ .*run frames first/);
    clean(spawnSync(PY, [path.join(ROOT, "tools", "sched.py"), proj], { cwd: ROOT, encoding: "utf8" }), /sched: no voiceover timings/);
    clean(spawnSync(PY, [path.join(ROOT, "tools", "music.py"), proj], { cwd: ROOT, encoding: "utf8" }), /music: no timeline\.json .*run .reelwright sched. first/);
    clean(spawnSync(PY, [path.join(ROOT, "tools", "mix.py"), proj], { cwd: ROOT, encoding: "utf8" }), /mix: no timeline\.json .*run .reelwright sched. first/);
  });

  console.log(`audit-fixes: ok (${passed} checks)`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
