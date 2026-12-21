// json <command> [project] [args…]   run any command and print ONE JSON envelope on stdout:
//                        { ok, command, args, exit, stdout, stderr, data?, _meta: { version, node, ms, update }, error?, did_you_mean? }
//                        exit codes: 0 ok, 1 the command failed (a FAIL gate, an error), 2 usage (unknown command or none: did_you_mean lists close names).
//                        `data` is the command's own output when it already prints JSON (catalog, doctor, compositions --json, …).
import fs from "node:fs";
import path from "node:path";
import { commandNames, didYouMean, run } from "../dispatch.mjs";

export { commandNames, didYouMean };

export default async function cmd({ args, ROOT }) {
  const t0 = Date.now(), version = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  const meta = () => ({ version, node: process.version, ms: Date.now() - t0, update: null });   // update: no network here, so never a notice
  const [name, ...rest] = args, names = commandNames(ROOT);
  const done = (o, code) => { console.log(JSON.stringify({ ...o, _meta: meta() })); process.exit(code); };
  if (!name) done({ ok: false, command: null, args: [], exit: 2, error: "usage: reelwright json <command> [project] [args…]", did_you_mean: [] }, 2);
  if (!names.includes(name) && name !== "help") done({ ok: false, command: name, args: rest, exit: 2, error: `unknown command "${name}"`, did_you_mean: didYouMean(name, names) }, 2);
  // isolate: true preserves OS-level stdout/stderr capture for commands that spawn child processes with inherited stdio
  const r = await run(name, rest, { root: ROOT, isolate: true });
  const exit = r.exit, out = { ok: exit === 0, command: name, args: rest, exit, stdout: r.stdout, stderr: r.stderr };
  try { out.data = JSON.parse(r.stdout); } catch { /* plain text output */ }
  if (exit) out.error = (r.stderr.trim().split("\n").pop() || r.stdout.trim().split("\n").pop() || `exit ${exit}`).slice(0, 300);
  done(out, exit ? 1 : 0);
}
