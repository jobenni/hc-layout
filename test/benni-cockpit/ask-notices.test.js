import { test } from "node:test";
import assert from "node:assert/strict";
import { askKey, nextToasts, announcedSessionsOn } from "../../mods/benni-cockpit/ask-notices.js";

const NOW = 1_800_000_000_000;
const LONG_AGO = NOW - 3_600_000;
const options = (lastToastAt = LONG_AGO) => ({ lastToastAt, burstMs: 10000 });

test("an ask is keyed by its machine and session, this computer being the empty machine", () => {
  assert.equal(askKey(null, "c3debd8a"), "|c3debd8a");
  assert.equal(askKey("wsl", "c3debd8a"), "wsl|c3debd8a");
});

test("a question is announced once per appearance, with the blocked sound", () => {
  const first = nextToasts([], { "": ["s1"] }, NOW, options());
  assert.deepEqual(first.toasts, [{ kind: "single", keys: ["|s1"], sound: true }]);
  assert.deepEqual(first.announced, ["|s1"]);
  assert.equal(first.lastToastAt, NOW);

  const edited = nextToasts(first.announced, { "": ["s1"] }, NOW + 60000, options(first.lastToastAt));
  assert.deepEqual(edited.toasts, []);
  assert.deepEqual(edited.announced, ["|s1"]);
  assert.equal(edited.lastToastAt, NOW);
});

test("a question deleted then written again is announced again", () => {
  const deleted = nextToasts(["|s1"], { "": [] }, NOW, options());
  assert.deepEqual(deleted.toasts, []);
  assert.deepEqual(deleted.announced, []);

  const again = nextToasts(deleted.announced, { "": ["s1"] }, NOW + 1000, options());
  assert.deepEqual(again.toasts, [{ kind: "single", keys: ["|s1"], sound: true }]);
});

test("a question within 10 s of the last question toast gives one collapsed toast without sound", () => {
  const burst = nextToasts(["|s1"], { "": ["s1", "s2"], wsl: ["s3"] }, NOW, options(NOW - 4000));
  assert.deepEqual(burst.toasts, [{ kind: "burst", keys: ["|s2", "wsl|s3"], sound: false }]);
  assert.deepEqual(burst.announced, ["|s1", "|s2", "wsl|s3"]);
  assert.equal(burst.lastToastAt, NOW);
});

test("several questions appearing together give one collapsed toast with one sound", () => {
  const together = nextToasts([], { "": ["s1", "s2"] }, NOW, options());
  assert.deepEqual(together.toasts, [{ kind: "burst", keys: ["|s1", "|s2"], sound: true }]);
});

test("after a restart an announced question stays quiet and a new one is announced", () => {
  const saved = JSON.parse(JSON.stringify(nextToasts([], { "": ["s1"] }, NOW, options()).announced));
  const afterRestart = nextToasts(saved, { "": ["s1", "s2"] }, NOW + 600000, options(NOW));
  assert.deepEqual(afterRestart.toasts, [{ kind: "single", keys: ["|s2"], sound: true }]);
});

test("a machine that could not be read keeps its announced questions", () => {
  const failed = nextToasts(["wsl|s1", "|s2"], { "": [], wsl: null }, NOW, options());
  assert.deepEqual(failed.toasts, []);
  assert.deepEqual(failed.announced, ["wsl|s1"]);

  const notListed = nextToasts(failed.announced, { "": [] }, NOW, options());
  assert.deepEqual(notListed.announced, ["wsl|s1"]);

  const back = nextToasts(notListed.announced, { "": [], wsl: ["s1"] }, NOW + 60000, options());
  assert.deepEqual(back.toasts, []);
  assert.deepEqual(back.announced, ["wsl|s1"]);
});

test("the sessions announced on one machine are read back from the announced keys", () => {
  const announced = [askKey("", "s1"), askKey("wsl", "s9"), askKey(null, "s2")];
  assert.deepEqual(announcedSessionsOn(announced, ""), ["s1", "s2"]);
  assert.deepEqual(announcedSessionsOn(announced, "wsl"), ["s9"]);
  assert.deepEqual(announcedSessionsOn(announced, "vps"), []);
});
