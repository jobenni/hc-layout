import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundleScript, parseBundle } from "../../mods/benni-cockpit/bundle.js";

function readThroughShell(paths) {
  return execFileSync("sh", ["-c", bundleScript, "sh", ...paths], { encoding: "utf8" });
}

test("a bundle reads a missing file as null and leaves the others intact", () => {
  const folder = mkdtempSync(join(tmpdir(), "cockpit-bundle-"));
  const title = join(folder, "title.md");
  const missing = join(folder, "absent.md");
  const steps = join(folder, "steps.md");
  writeFileSync(title, "Refonte du parseur\n");
  writeFileSync(steps, "- [x] Lire\n- [ ] Écrire\n");
  const paths = [title, missing, steps];

  const files = parseBundle(readThroughShell(paths), paths);

  assert.equal(files[title], "Refonte du parseur\n");
  assert.equal(files[missing], null);
  assert.equal(files[steps], "- [x] Lire\n- [ ] Écrire\n");
});

test("a bundle keeps an empty file, accents, marker-like lines and a missing last newline", () => {
  const folder = mkdtempSync(join(tmpdir(), "cockpit-bundle-"));
  const empty = join(folder, "vide.md");
  const tricky = join(folder, "question.md");
  const after = join(folder, "après espace.md");
  writeFileSync(empty, "");
  writeFileSync(tricky, "@1\n!0\n|déjà vu ?\n\nfin sans saut");
  writeFileSync(after, "ok\n");
  const paths = [empty, tricky, after];

  const files = parseBundle(readThroughShell(paths), paths);

  assert.equal(files[empty], "");
  assert.equal(files[tricky], "@1\n!0\n|déjà vu ?\n\nfin sans saut\n");
  assert.equal(files[after], "ok\n");
});

test("a bundle cut short is an error, not missing files", () => {
  const paths = ["/a.md", "/b.md"];
  assert.throws(() => parseBundle("@0\n|titre\n", paths));
  assert.throws(() => parseBundle("", paths));
});

test("a bundle reads every line of a file holding bytes that are not UTF-8", () => {
  const folder = mkdtempSync(join(tmpdir(), "cockpit-bundle-"));
  const broken = join(folder, "coupé.md");
  const next = join(folder, "suivant.md");
  writeFileSync(broken, Buffer.from([0x61, 0x76, 0x61, 0x6e, 0x74, 0x0a, 0xc3, 0x0a, 0x61, 0x70, 0x72, 0xc3, 0xa8, 0x73, 0x0a]));
  writeFileSync(next, "ok\n");
  const paths = [broken, next];

  const files = parseBundle(readThroughShell(paths), paths);

  assert.equal(files[broken], "avant\n�\naprès\n");
  assert.equal(files[next], "ok\n");
});
