// The claim script run on a machine before its delegation requests are admitted, spawned with `sh` on a temp folder.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REQUEST_CLAIM_SCRIPT, REQUEST_STALE_SECONDS, claimedPaths } from "../../mods/benni-cockpit/request-claim.js";

const NOW = 1765375200;

function claim(dir, now = NOW) {
  const result = spawnSync("sh", ["-c", REQUEST_CLAIM_SCRIPT, "sh", dir, String(now)], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return claimedPaths(result.stdout);
}

const requestsFolder = () => mkdtempSync(join(tmpdir(), "cockpit-deleg-requests-"));

test("each request file is renamed .taking-<now> and listed, other files left alone", () => {
  const dir = requestsFolder();
  writeFileSync(join(dir, "a1.json"), "{}\n");
  writeFileSync(join(dir, "b2.json"), "{}\n");
  writeFileSync(join(dir, "notes.md"), "pas une demande\n");
  assert.deepEqual(claim(dir).sort(), [join(dir, `a1.json.taking-${NOW}`), join(dir, `b2.json.taking-${NOW}`)]);
  assert.deepEqual(readdirSync(dir).sort(), [`a1.json.taking-${NOW}`, `b2.json.taking-${NOW}`, "notes.md"]);
});

test("an empty or missing folder claims nothing", () => {
  const dir = requestsFolder();
  assert.deepEqual(claim(dir), []);
  assert.deepEqual(claim(join(dir, "absent")), []);
});

test("a claim left by a look that died is taken again once stale, a fresh one is left to its owner", () => {
  const dir = requestsFolder();
  const stale = NOW - REQUEST_STALE_SECONDS - 1;
  const fresh = NOW - 5;
  writeFileSync(join(dir, `a1.json.taking-${stale}`), "{}\n");
  writeFileSync(join(dir, `b2.json.taking-${fresh}`), "{}\n");
  writeFileSync(join(dir, "c3.json.taking-abc"), "{}\n");
  assert.deepEqual(claim(dir), [join(dir, `a1.json.taking-${NOW}`)]);
  assert.ok(existsSync(join(dir, `b2.json.taking-${fresh}`)));
  assert.ok(existsSync(join(dir, "c3.json.taking-abc")));
});

test("a second claim at the same time finds nothing left to take", () => {
  const dir = requestsFolder();
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "a1.json"), "{}\n");
  assert.equal(claim(dir).length, 1);
  assert.deepEqual(claim(dir, NOW + 1), []);
});
