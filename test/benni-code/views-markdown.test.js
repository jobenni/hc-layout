import { test } from "node:test";
import assert from "node:assert/strict";
import { textSections } from "../../mods/benni-code/ui/markdown-blocks.js";

const LONGEST = 4500;
const sectionsOf = (markdown) => textSections({ markdown, start: 7 });
const holdsItsPlace = (markdown) => sectionsOf(markdown).every((section) => markdown.slice(section.start - 7).startsWith(section.markdown));

test("long Markdown is cut at its headings and paragraphs, never inside a fence", () => {
  const text = `intro\n\n# Un\n\ntexte\n\n~~~sh\n# pas un titre\n~~~\n\n## Deux\n${"mot ".repeat(500)}\n\nfin`;
  assert.deepEqual(sectionsOf(text).map(({ markdown }) => markdown.split("\n")[0].slice(0, 8)), ["intro", "# Un", "## Deux", "fin"]);
  assert.ok(holdsItsPlace(text), "a match of a search still lands on its words");
});

test("a long list is cut between two items of its first level", () => {
  const list = Array.from({ length: 200 }, (_, index) => `- point ${index} ${"mot ".repeat(20)}\n  - détail`).join("\n");
  const sections = sectionsOf(list);
  assert.ok(sections.length > 3 && sections.every(({ markdown }) => markdown.length < LONGEST && markdown.startsWith("- point")));
  assert.ok(holdsItsPlace(list));
});

test("a short text stays whole", () => {
  assert.deepEqual(sectionsOf("- a\n- b"), [{ kind: "text", markdown: "- a\n- b", start: 7 }]);
});
