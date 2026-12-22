import { test } from "node:test";
import assert from "node:assert/strict";
import { elapsed, inOrder, stateSummary } from "../../mods/benni-code/views/subagents-model.js";

const one = (id, state, startedAt, endedAt = null) => ({ id, state, startedAt, endedAt });
const all = [one("a", "done", "2026-12-22T10:00:00Z", "2026-12-22T10:01:30Z"), one("b", "running", "2026-12-22T09:00:00Z"), one("c", "failed", "2026-12-22T11:00:00Z", "2026-12-22T11:00:05Z")];

test("those at work come first, then the latest", () => {
  assert.deepEqual(inOrder(all).map(({ id }) => id), ["b", "c", "a"]);
  assert.equal(stateSummary(all), "1 au travail · 1 échec · 1 terminé");
  assert.equal(elapsed(all[0], 0), 90000);
  assert.equal(elapsed(all[1], Date.parse("2026-12-22T09:00:10Z")), 10000);
});
