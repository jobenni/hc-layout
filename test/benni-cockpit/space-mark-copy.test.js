import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const textOf = (path) => readFileSync(new URL(`../../mods/${path}`, import.meta.url), "utf8");
const markTable = (text) => text.split("\n").find((line) => line.startsWith("const MARK = "));

test("the Cockpit's space mark colours are benni-spaces' MARK table, character for character", () => {
  const source = markTable(textOf("benni-spaces/main.js"));
  assert.ok(source, "benni-spaces/main.js has no `const MARK = ` line");
  assert.equal(markTable(textOf("benni-cockpit/space-mark.js")), source);
});

test("the copy says where it comes from", () => {
  assert.match(textOf("benni-cockpit/space-mark.js").split("\n")[0], /Repeated from benni-spaces main\.js/);
});
