import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FORGE_FILES = ["forge.js", "git.js", "github.js", "azure-devops.js", "forge-shapes.js"];
const bytesOf = (mod, file) => readFileSync(new URL(`../../mods/${mod}/${file}`, import.meta.url));

test("the five forge files are byte for byte identical in gh-issues and benni-spaces", () => {
  for (const file of FORGE_FILES) {
    assert.ok(bytesOf("gh-issues", file).equals(bytesOf("benni-spaces", file)), `mods/gh-issues/${file} differs from mods/benni-spaces/${file}`);
  }
});

test("each forge file says it is repeated in both mods", () => {
  for (const file of FORGE_FILES) {
    const header = bytesOf("benni-spaces", file).toString("utf8").split("\n").slice(0, 2).join(" ");
    assert.match(header, /Repeated verbatim in gh-issues and benni-spaces/, file);
  }
});
