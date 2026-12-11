import { test } from "node:test";
import assert from "node:assert/strict";
import { readTitle } from "../../mods/benni-cockpit/titles.js";

test("a title over 70 characters is cut to 69 plus an ellipsis", () => {
  const long = "Refonte du parseur de contrat avec un lexer séparé et des tests complets ici";
  const title = readTitle(long);
  assert.equal(title.length, 70);
  assert.equal(title, "Refonte du parseur de contrat avec un lexer séparé et des tests compl…");
});

test("a title drops its leading # and blank text gives no title", () => {
  assert.equal(readTitle("## Export CSV des tâches\n"), "Export CSV des tâches");
  assert.equal(readTitle(""), null);
  assert.equal(readTitle("  \n\n"), null);
  assert.equal(readTitle("#"), null);
});
