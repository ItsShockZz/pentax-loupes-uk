// What Vercel publishes. Server code must never be readable on the live site:
// the functions' shared code lives in api/_lib/, which Vercel neither serves as
// a file nor runs as a function. Anything in a top-level folder is served.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { PRIVATE_RE } from "./private-terms.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const ignored = fs.readFileSync(path.join(ROOT, ".vercelignore"), "utf8")
  .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full).split(path.sep).join("/");
    if (ignored.includes(rel) || ignored.includes(entry.name) || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) walk(full, out);
    else out.push(rel);
  }
  return out;
}

const deployed = walk(ROOT);

test("server code lives only under api/_lib, never in a folder Vercel serves", () => {
  assert.equal(fs.existsSync(path.join(ROOT, "lib")), false);
  for (const file of deployed) {
    if (!/\.(js|mjs|cjs|ts|py)$/.test(file) || file.startsWith("api/")) continue;
    assert.ok(file.startsWith("js/"), `${file} would be served as a public file`);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), "utf8"), /process\.env|node:(fs|crypto|net|tls)/, `${file} is served but reads server settings`);
  }
  for (const file of deployed.filter((f) => f.startsWith("api/_lib/"))) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), "utf8"), /export default/, `${file} is shared code, not a function`);
  }
});

test("no deployed file names a personal mailbox or a private name: the alert recipient comes from PASSPORT_NOTIFY_TO", () => {
  for (const file of deployed) {
    if (!/\.(js|mjs|html|json|txt|xml|css|webmanifest)$/.test(file)) continue;
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.doesNotMatch(text, PRIVATE_RE, file);
  }
});

/** A PDF's compressed streams, inflated, so text and metadata inside them are read too. */
function pdfStreams(bytes) {
  const out = [];
  const text = bytes.toString("latin1");
  const re = /(?<!end)stream\r?\n/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) break;
    try {
      out.push(zlib.inflateSync(bytes.subarray(start, end)).toString("latin1"));
    } catch {
      // Not Flate-compressed (or an image): its raw bytes are scanned already.
    }
    re.lastIndex = end + "endstream".length;
  }
  return out;
}

test("no deployed PDF, picture, video or font carries a private name or address in its bytes or metadata", () => {
  const binary = deployed.filter((f) => /\.(pdf|jpe?g|png|webp|avif|gif|svg|ico|mp4|webm|woff2?)$/i.test(f));
  assert.ok(binary.some((f) => f.endsWith(".pdf")) && binary.some((f) => /\.(jpe?g|png)$/.test(f)));
  for (const file of binary) {
    const bytes = fs.readFileSync(path.join(ROOT, file));
    assert.doesNotMatch(bytes.toString("latin1"), PRIVATE_RE, file);
    if (file.endsWith(".pdf")) for (const stream of pdfStreams(bytes)) assert.doesNotMatch(stream, PRIVATE_RE, `${file} (a compressed stream)`);
  }
});

test("the brochure's build sources are not published, its PDF is", () => {
  for (const f of ["brochure/build.py", "brochure/brochure.html", "brochure/photos/README.txt", "README.md", "TODO.md", "SECURITY.md", "tests", "scripts", ".env.example"]) {
    assert.ok(ignored.includes(f) || ignored.includes(".env.*") && f.startsWith(".env"), `${f} must be in .vercelignore`);
  }
  assert.ok(deployed.includes("brochure/PENTAX-Loupes-UK-Brochure.pdf"));
});
