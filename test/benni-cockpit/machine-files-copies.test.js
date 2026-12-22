import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const MODS_CARRYING_IT = ["benni-spaces", "benni-settings", "benni-routines", "benni-cockpit"];
const bytesOf = (mod) => readFileSync(new URL(`../../mods/${mod}/machine-files.js`, import.meta.url));

test("the four copies of machine-files.js are byte for byte identical", () => {
  const reference = bytesOf(MODS_CARRYING_IT[0]);
  for (const mod of MODS_CARRYING_IT.slice(1)) {
    assert.ok(bytesOf(mod).equals(reference), `mods/${mod}/machine-files.js differs from mods/benni-spaces/machine-files.js`);
  }
});

test("the copies name every mod that carries one", () => {
  const header = bytesOf(MODS_CARRYING_IT[0]).toString("utf8").split("\n").slice(0, 3).join(" ");
  for (const mod of MODS_CARRYING_IT) assert.match(header, new RegExp(mod));
});
