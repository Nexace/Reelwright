// qa-strict [project]   run `qa` and exit 1 on any WARN line as well as any FAIL (the CI mode: nothing that qa would only mention gets through).
//                        Prints qa's own output, then a one-line verdict. The same as upstream HyperFrames' `--strict`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { run } from "../dispatch.mjs";

// Kept for backwards compatibility; qa-strict reads structured results written by tools/qa.py via REELWRIGHT_QA_RESULT.
export const warnCount = (out) => (out || "").split("\n").filter((l) => /^\s*WARN\b/.test(l)).length;

export default async function qaStrict({ proj, args, ROOT }) {
  const resultFile = path.join(os.tmpdir(), `reelwright-qa-${process.pid}-${crypto.randomBytes(6).toString("hex")}.json`);
  let r, result = null;
  try {
    r = await run("qa", [proj, ...args], { root: ROOT, capture: true, env: { REELWRIGHT_QA_RESULT: resultFile } });
    if (fs.existsSync(resultFile)) result = JSON.parse(fs.readFileSync(resultFile, "utf8"));
  } finally {
    fs.rmSync(resultFile, { force: true });
  }
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.exit) { console.log(`\nqa-strict: qa failed (exit ${r.exit})`); process.exit(r.exit); }
  const warns = result ? result.warnings : 0;
  if (warns) { console.log(`\nqa-strict: ${warns} WARN line${warns > 1 ? "s" : ""}: fix them, or switch the check off in project.json "qa" with a reason`); process.exit(1); }
  console.log("\nqa-strict: no FAIL, no WARN");
}
