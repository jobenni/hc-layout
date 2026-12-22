import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const textOf = (path) => readFileSync(new URL(`../../mods/${path}`, import.meta.url), "utf8");
const lengthTextOf = (text) => {
  const from = text.indexOf("function lengthText(ms) {");
  return from < 0 ? null : text.slice(from, text.indexOf("\n}\n", from) + 2);
};
const twoOf = (text) => text.split("\n").find((line) => line.startsWith("const two = "));

test("the pill writes lengths as the Cockpit's strips do: lengthText and its helper are benni-cockpit's, character for character", () => {
  const source = textOf("benni-cockpit/recording-view.js");
  const copy = textOf("tabs-graph/pipeline-pill.js");
  assert.ok(lengthTextOf(source), "recording-view.js has no lengthText");
  assert.equal(lengthTextOf(copy), lengthTextOf(source));
  assert.equal(twoOf(copy), twoOf(source));
  assert.match(copy, /\/\/ Repeated from benni-cockpit recording-view\.js lengthText/);
});
