// node tools/selfcheck/renderer-seam.mjs — exercises the Renderer Seam (tools/render.mjs) and its
// Adapters (pvk, hyperframes, remotion) directly through loadRenderer() and listFrames(), confirming
// frame naming is hidden behind the Seam and no caller (like tools/manifest.mjs) branches on it. Offline.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadRenderer, listFrames } from "../render.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "renderer-seam-"));

try {
  // ── 1. loadRenderer returns a uniform Adapter Interface for every built-in renderer ──
  const pvkDefault = await loadRenderer({});
  const pvk = await loadRenderer("pvk");
  const hf = await loadRenderer({ renderer: "hyperframes" });
  const rm = await loadRenderer("remotion");

  assert.equal(pvkDefault.name, "pvk");
  for (const [label, ad] of [["pvk", pvk], ["hyperframes", hf], ["remotion", rm]]) {
    assert.equal(ad.name, label);
    assert.equal(typeof ad.render, "function", `${label}: default render function`);
    assert.ok(ad.framePattern instanceof RegExp, `${label}: framePattern RegExp`);
    assert.equal(typeof ad.listFrames, "function", `${label}: listFrames(dir)`);
  }

  await assert.rejects(() => loadRenderer("no-such-renderer"), /unknown renderer "no-such-renderer"/);
  await assert.rejects(() => loadRenderer("../escape"), /unknown renderer/);

  // ── 2. listFrames hides each Adapter's on-disk naming convention behind the Seam ──
  const dir = path.join(tmp, "frames");
  fs.mkdirSync(dir);
  for (const f of [
    "f00002.png", "f00000.png", "f00001.png",
    "frame_000003.png", "frame_000001.png", "frame_000002.png",
    "f00000.jpg", "t00.50.jpg", "hdr.mp4", "notes.txt",
  ]) fs.writeFileSync(path.join(dir, f), "");

  assert.deepEqual(
    (await listFrames(dir, "pvk")).map((f) => path.basename(f)),
    ["f00000.png", "f00001.png", "f00002.png"],
    "pvk Adapter lists f%05d.png in time order",
  );
  assert.deepEqual(
    (await listFrames(dir, { renderer: "hyperframes" })).map((f) => path.basename(f)),
    ["frame_000001.png", "frame_000002.png", "frame_000003.png"],
    "hyperframes Adapter lists frame_%06d.png in time order",
  );
  assert.deepEqual(
    (await listFrames(dir, { renderer: "remotion" })).map((f) => path.basename(f)),
    ["frame_000001.png", "frame_000002.png", "frame_000003.png"],
    "remotion Adapter lists frame_%06d.png in time order",
  );
  assert.deepEqual(
    pvkDefault.listFrames(dir),
    pvk.listFrames(dir),
    "default project without renderer uses pvk Adapter",
  );

  // ── 3. tools/manifest.mjs does not branch on renderer names for frame patterns ──
  const manifestSrc = fs.readFileSync(path.join(ROOT, "tools", "manifest.mjs"), "utf8");
  assert.ok(!/const\s+FRAME\s*=/.test(manifestSrc), "manifest.mjs no longer hardcodes a renderer -> frame regex map");
  assert.ok(!/frame_\\d\{6\}|\^f\\d\{5\}/.test(manifestSrc), "manifest.mjs contains no renderer-specific frame regexes");

  console.log("renderer-seam self-check: loadRenderer + listFrames for pvk/hyperframes/remotion, unknown rejection, manifest.mjs free of frame-name branching");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
