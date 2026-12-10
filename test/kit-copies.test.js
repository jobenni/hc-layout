import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const KIT_COPIES = ["benni-settings", "benni-routines", "gh-issues", "benni-cockpit"];
const kitOf = (mod) => readFileSync(new URL(`../mods/${mod}/kit.js`, import.meta.url), "utf8");

test("every mod's kit.js is benni-settings' kit.js, character for character", () => {
  const source = kitOf(KIT_COPIES[0]);
  for (const mod of KIT_COPIES.slice(1)) assert.equal(kitOf(mod), source, `mods/${mod}/kit.js differs from mods/benni-settings/kit.js`);
});
