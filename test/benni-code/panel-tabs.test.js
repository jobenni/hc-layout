import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_CHOICES, arrangedTabs, closedTab, movedTab, openedTab, renamedTab } from "../../mods/benni-code/views/panel-tabs-model.js";

const views = ["diff", "files", "terminals"].map((id) => ({ id, label: id, icon: id }));
const shown = (choices, all = views) => arrangedTabs(all, choices).filter(({ isClosed }) => !isClosed).map(({ label }) => label);

test("a tab moves among the open ones, stops at the ends, and one added later keeps its neighbor", () => {
  const moved = movedTab(views, NO_CHOICES, "terminals", -1);
  assert.deepEqual(shown(moved), ["diff", "terminals", "files"]);
  assert.equal(movedTab(views, moved, "diff", -1), moved);
  assert.deepEqual(shown(moved, [views[0], { id: "new", label: "new" }, ...views.slice(1)]), ["diff", "new", "terminals", "files"]);
  assert.deepEqual(shown(movedTab(views, closedTab(NO_CHOICES, "files"), "diff", 1)), ["terminals", "diff"], "past a closed one");
});

test("a closed tab comes back where it was", () => {
  const closed = closedTab(NO_CHOICES, "files");
  assert.deepEqual(shown(closed), ["diff", "terminals"]);
  assert.deepEqual(shown(openedTab(closed, "files")), ["diff", "files", "terminals"]);
});

test("a tab takes a name, and an empty one gives its own back", () => {
  const named = renamedTab(NO_CHOICES, "diff", " Relecture ");
  assert.deepEqual(shown(named)[0], "Relecture");
  assert.deepEqual(shown(renamedTab(named, "diff", " "))[0], "diff");
});
