import { test } from "node:test";
import assert from "node:assert/strict";
import { fnv1a64Hex, meetingIdOf, utf8Bytes } from "../../mods/benni-cockpit/meeting-id.js";

test("the empty string hashes to the FNV-1a 64 offset basis, so its meeting id is ev-cbf29ce484222325", () => {
  assert.equal(meetingIdOf(""), "ev-cbf29ce484222325");
});

// fnv1a_64_vector[0..11] of test_fnv.c, the FNV reference (https://github.com/lcn2/fnv), for
// fnv_test_str[0..11]; entries 12 and on hash a trailing NUL byte and are left out.
const REFERENCE_VECTORS = [
  ["", "cbf29ce484222325"],
  ["a", "af63dc4c8601ec8c"],
  ["b", "af63df4c8601f1a5"],
  ["c", "af63de4c8601eff2"],
  ["d", "af63d94c8601e773"],
  ["e", "af63d84c8601e5c0"],
  ["f", "af63db4c8601ead9"],
  ["fo", "08985907b541d342"],
  ["foo", "dcb27518fed9d577"],
  ["foob", "dd120e790c2512af"],
  ["fooba", "cac165afa2fef40a"],
  ["foobar", "85944171f73967e8"],
];

test("the published FNV-1a 64 vectors match, leading zeros kept", () => {
  for (const [text, hex] of REFERENCE_VECTORS) assert.equal(fnv1a64Hex(text), hex, JSON.stringify(text));
});

test("event ids are hashed as their UTF-8 bytes, accents and characters beyond the BMP included", () => {
  for (const text of ["AAMkAGI2=", "réunion à 14 h", "€", "\u{1F600}x", "\uD800"]) {
    assert.deepEqual(utf8Bytes(text), [...Buffer.from(text, "utf8")], JSON.stringify(text));
  }
});
