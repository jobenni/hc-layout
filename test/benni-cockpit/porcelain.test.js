import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePorcelain, summary, splitIgnored } from "../../mods/benni-cockpit/porcelain.js";

test("porcelain lines give one entry each with its status code and path", () => {
  assert.deepEqual(parsePorcelain(" M a\n?? b\nD  c\n"), [
    { code: "M", path: "a" },
    { code: "??", path: "b" },
    { code: "D", path: "c" },
  ]);
});

test("nine entries show the first six and « + 3 autres »; six or fewer show all with nothing more", () => {
  const entries = parsePorcelain(Array.from({ length: 9 }, (_, i) => ` M f${i}`).join("\n"));
  const { shown, more } = summary(entries, 6);
  assert.deepEqual(shown.map((entry) => entry.path), ["f0", "f1", "f2", "f3", "f4", "f5"]);
  assert.equal(more, "+ 3 autres");
  assert.deepEqual(summary(entries.slice(0, 7), 6).more, "+ 1 autre");
  assert.deepEqual(summary(entries.slice(0, 6), 6), { shown: entries.slice(0, 6), more: null });
});

test("a renamed file is listed under its new path, and a quoted path loses its quotes", () => {
  assert.deepEqual(parsePorcelain('R  old/a.md -> new/a.md\n?? "notes/été.md"\n'), [
    { code: "R", path: "new/a.md" },
    { code: "??", path: "notes/été.md" },
  ]);
});

test("bytes git writes in octal come back as their UTF-8 characters", () => {
  assert.deepEqual(parsePorcelain(' M "caf\\303\\251 \\"x\\".md"'), [{ code: "M", path: 'café "x".md' }]);
});

test("with --ignored, what git ignores is set apart from what is not committed", () => {
  const { files, ignored } = splitIgnored(parsePorcelain(" M src/a.ts\n!! .env\n?? notes.md\n!! node_modules/\n"));
  assert.deepEqual(files, [{ code: "M", path: "src/a.ts" }, { code: "??", path: "notes.md" }]);
  assert.deepEqual(ignored, [".env", "node_modules/"]);
});

test("quoted paths decode without TextEncoder or TextDecoder, which Herdr's QuickJS lacks", () => {
  const { TextEncoder: encoder, TextDecoder: decoder } = globalThis;
  delete globalThis.TextEncoder;
  delete globalThis.TextDecoder;
  try {
    assert.deepEqual(parsePorcelain('?? "a b.txt"\n?? "notes/été 🎉.md"\n M "caf\\303\\251 \\"x\\".md"\n?? "bad\\377.md"'), [
      { code: "??", path: "a b.txt" },
      { code: "??", path: "notes/été 🎉.md" },
      { code: "M", path: 'café "x".md' },
      { code: "??", path: "bad�.md" },
    ]);
  } finally {
    globalThis.TextEncoder = encoder;
    globalThis.TextDecoder = decoder;
  }
});
