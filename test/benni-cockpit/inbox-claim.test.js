// The claim script run on a machine before its inbox is imported, spawned with `sh` on a temp folder.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INBOX_CLAIM_SCRIPT, INBOX_STALE_SECONDS, claimedPaths } from "../../mods/benni-cockpit/inbox-claim.js";

const NOW = 1765375200;

function claim(dir, now = NOW) {
  const result = spawnSync("sh", ["-c", INBOX_CLAIM_SCRIPT, "sh", dir, String(now)], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return claimedPaths(result.stdout);
}

test("each proposal file is renamed .taking-<now> and listed", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-inbox-"));
  writeFileSync(join(dir, "s1.md"), "idée : x\n");
  writeFileSync(join(dir, "s2.md"), "à faire : y\n");
  writeFileSync(join(dir, "notes.txt"), "pas une proposition\n");
  assert.deepEqual(claim(dir).sort(), [join(dir, `s1.md.taking-${NOW}`), join(dir, `s2.md.taking-${NOW}`)]);
  assert.deepEqual(readdirSync(dir).sort(), ["notes.txt", `s1.md.taking-${NOW}`, `s2.md.taking-${NOW}`]);
});

test("an empty or missing inbox claims nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-inbox-"));
  assert.deepEqual(claim(dir), []);
  assert.deepEqual(claim(join(dir, "absent")), []);
});

test("a claim left by an import that died is taken again once stale, a fresh one is left to its owner", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-inbox-"));
  const stale = NOW - INBOX_STALE_SECONDS - 1;
  const fresh = NOW - 5;
  writeFileSync(join(dir, `s1.md.taking-${stale}`), "idée : x\n");
  writeFileSync(join(dir, `s2.md.taking-${fresh}`), "idée : y\n");
  writeFileSync(join(dir, "s3.md.taking-abc"), "idée : z\n");
  assert.deepEqual(claim(dir), [join(dir, `s1.md.taking-${NOW}`)]);
  assert.ok(existsSync(join(dir, `s2.md.taking-${fresh}`)));
  assert.ok(existsSync(join(dir, "s3.md.taking-abc")));
});

test("a second claim at the same time finds nothing left to take", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-inbox-"));
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "s1.md"), "idée : x\n");
  assert.equal(claim(dir).length, 1);
  assert.deepEqual(claim(dir, NOW + 1), []);
});

test("given an extension, the same claim takes the delegation requests (<id>.json) instead", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-deleg-requests-"));
  writeFileSync(join(dir, "a1b2c3d4.json"), "{}\n");
  writeFileSync(join(dir, "s1.md"), "idée : x\n");
  const result = spawnSync("sh", ["-c", INBOX_CLAIM_SCRIPT, "sh", dir, String(NOW), "json"], { encoding: "utf8" });
  assert.deepEqual(claimedPaths(result.stdout), [join(dir, `a1b2c3d4.json.taking-${NOW}`)]);
  assert.ok(existsSync(join(dir, "s1.md")));
});
