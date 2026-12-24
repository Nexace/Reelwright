// node tools/selfcheck/skill-docs.mjs — the P8 docs (L1 skill references and the two companion skills, L2 three workflow recipes, L4 three prompting
// pages): they exist and are not stubs, every `docs/...` path they mention exists, every `./video.sh <cmd>` / `reelwright <cmd>` they show is a
// real command, every KIT.* name they use is defined in tools/*.js, the skills carry front matter, the L1 reference table covers all
// eleven topics, and the patch for the shared skill file names every new page. Offline.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { commandNames } from "../commands/json.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const rd = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");   // a Windows checkout is CRLF
const cmds = new Set(commandNames(ROOT));
const kit = fs.readdirSync(path.join(ROOT, "tools"), { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(".js")).map((e) => rd(`tools/${e.name}`)).join("\n")
  + "\n" + fs.readdirSync(path.join(ROOT, "tools/shotcards")).filter((f) => f.endsWith(".js")).map((f) => rd(`tools/shotcards/${f}`)).join("\n");

const CRAFT_SKILLS = ["reelwright-direction", "reelwright-sound", "reelwright-motion", "reelwright-screen-demo", "reelwright-launch-film", "reelwright-delivery"];
const EXPECTED_SKILLS = ["product-video", "reelwright-cli", "reelwright-registry", ...CRAFT_SKILLS].sort();
const actualSkills = fs.readdirSync(path.join(ROOT, ".claude/skills"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
assert.deepEqual(actualSkills, EXPECTED_SKILLS, `expected exactly 9 skill folders under .claude/skills, got: ${actualSkills.join(", ")}`);

const SKILL_FILES = EXPECTED_SKILLS.map((n) => `.claude/skills/${n}/SKILL.md`);
const RECIPES = ["pr-to-video", "lyric-video", "faceless-explainer"].map((n) => `docs/recipes/${n}.md`);
const PROMPTS = ["data-maps", "recreate-reference", "editing-existing"].map((n) => `docs/playbook/prompting-${n}.md`);
const ALL = [...RECIPES, ...PROMPTS, "docs/playbook/skill-references.md", "docs/playbook/skill-patch.md", ...SKILL_FILES];
const STOP = new Set(["is", "the", "writes", "never", "a", "and", "or", "of", "in", "to", "command", "does", "skill", "with", "from", "on", "as", "for", "runs", "it", "then", "no", "prints", "finds", "renderer", "wrapper", "if", "page", "has"]);

let paths = 0, commands = 0, apis = 0, links = 0;
for (const f of ALL) {
  const s = rd(f);
  assert.ok(s.split("\n").length >= (f.endsWith("skill-patch.md") ? 8 : 12), `${f} is a stub`);
  for (const m of s.matchAll(/`?((?:docs|tools|vendor)\/[\w./<>-]+\.(?:md|js|mjs|py|json|jpg|png))`?/g)) {
    if (/[<>]/.test(m[1])) continue;
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), `${f}: ${m[1]} does not exist`); paths++;
  }
  for (const m of s.matchAll(/(?:\.\/video\.sh|node bin\/reelwright\.mjs|reelwright|pvk) ([a-z][\w-]*)/g)) {
    if (["json"].includes(m[1]) || cmds.has(m[1]) || STOP.has(m[1])) { commands += cmds.has(m[1]) ? 1 : 0; continue; }
    assert.fail(`${f}: "${m[0]}" is not a command (known: ${[...cmds].join(" ")})`);
  }
  for (const m of s.matchAll(/KIT\.((?:layout|shot|math|fit|doodle)\.)?([a-zA-Z]+)/g)) {
    assert.ok(new RegExp(`(?:K\\.|L\\.|S\\.|\\b)${m[2]}\\b`).test(kit), `${f}: KIT.${m[1] || ""}${m[2]} is not defined in tools/*.js`); apis++;
  }
}
for (const f of RECIPES) { const s = rd(f); assert.match(s, /^# /m); assert.match(s, /## When to use/); assert.match(s, /\[Back to the index\]\(README\.md\)/, f); }
for (const f of PROMPTS) assert.ok((rd(f).match(/^> /gm) || []).length >= 4, `${f}: at least 4 ready-to-paste prompts`);
for (const f of SKILL_FILES) {
  const s = rd(f), dir = path.basename(path.dirname(f));
  const fm = /^---\r?\nname: ([\w-]+)\r?\ndescription: (.{40,})\r?\n---/.exec(s);
  assert.ok(fm, `${f} front matter`);
  assert.equal(fm[1], dir, `${f}: front matter name "${fm[1]}" must match folder "${dir}"`);
  if (CRAFT_SKILLS.includes(dir)) assert.match(fm[2], /\buse when\b/i, `${f}: description must mention when to use it`);
  for (const m of s.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    if (/^https?:/.test(m[1])) continue;
    assert.ok(fs.existsSync(path.join(ROOT, path.dirname(f), m[1])), `${f}: relative link ${m[1]} does not resolve`); links++;
  }
}

const pv = rd(".claude/skills/product-video/SKILL.md");
for (const n of CRAFT_SKILLS) assert.ok(pv.includes(n), `product-video/SKILL.md should name ${n}`);
const ref = rd("docs/playbook/skill-references.md");
for (const topic of ["film", "captions", "overlays", "motion", "look", "sound", "story", "storyboard", "review", "format", "runtimes"])
  assert.match(ref, new RegExp(`^\\| ${topic} \\|`, "m"), `reference "${topic}" is missing`);
assert.match(ref, /## CLI skill/); assert.match(ref, /## Registry skill/); assert.match(ref, /## Craft skills/);
for (const n of CRAFT_SKILLS) assert.ok(ref.includes(n), `skill-references.md should name ${n}`);
const patch = rd("docs/playbook/skill-patch.md");
for (const n of ["skill-references", "prompting-", "pr-to-video", "lyric-video", "faceless-explainer", "catalog", "captions", "check", "doctor", "audio-report", "json"]) assert.ok(patch.includes(n), `patch should name ${n}`);
console.log(`skill-docs self-check: ${ALL.length} pages (${SKILL_FILES.length} skills), ${paths} paths, ${links} links, ${commands} command lines and ${apis} KIT names verified, 11 skill references, patch complete`);
