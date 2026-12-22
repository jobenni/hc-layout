// What `git status --porcelain` says is not committed in a worktree, for the Nettoyer card.
// Plain text in, plain values out.

import { utf8Bytes } from "./meeting-id.js";

const ESCAPES = { n: "\n", t: "\t", '"': '"', "\\": "\\" };

// Herdr's QuickJS has no TextDecoder: UTF-8 bytes back to text, a malformed sequence as U+FFFD.
function decodeUtf8(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length;) {
    const first = bytes[i];
    const length = first < 0x80 ? 1 : first >= 0xf0 && first < 0xf8 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 0;
    const tail = bytes.slice(i + 1, i + length);
    if (length === 0 || tail.length !== length - 1 || tail.some((byte) => (byte & 0xc0) !== 0x80)) {
      text += "\ufffd";
      i += 1;
      continue;
    }
    const code = length === 1 ? first : tail.reduce((value, byte) => (value << 6) | (byte & 0x3f), first & (0xff >> (length + 1)));
    text += String.fromCodePoint(code);
    i += length;
  }
  return text;
}

// Git quotes a path holding unusual characters, with C escapes and bytes in octal.
function unquote(path) {
  if (!(path.length >= 2 && path.startsWith('"') && path.endsWith('"'))) return path;
  const bytes = [];
  const inner = path.slice(1, -1);
  for (let i = 0; i < inner.length; i++) {
    // A whole character, so one outside the BMP keeps both its halves.
    const char = String.fromCodePoint(inner.codePointAt(i));
    if (char !== "\\") {
      bytes.push(...utf8Bytes(char));
      i += char.length - 1;
      continue;
    }
    const octal = /^[0-7]{3}/.exec(inner.slice(i + 1));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      i += 3;
    } else {
      bytes.push(...utf8Bytes(ESCAPES[inner[i + 1]] ?? inner[i + 1] ?? ""));
      i += 1;
    }
  }
  return decodeUtf8(bytes);
}

/**
 * [{ code, path }] from the command's raw stdout (never trimmed: a first line « M a» starts with a
 * space). `code` is the two status letters without their padding; a rename gives its new path.
 */
export function parsePorcelain(text) {
  return String(text ?? "")
    .split("\n")
    .filter((line) => line.length > 3)
    .map((line) => {
      const path = line.slice(3);
      const arrow = path.lastIndexOf(" -> ");
      return { code: line.slice(0, 2).trim(), path: unquote(arrow === -1 ? path : path.slice(arrow + 4)) };
    });
}

/** { files, ignored } from parsePorcelain of `status --porcelain --ignored`: what is not committed, and the paths git ignores (`!!`). */
export function splitIgnored(entries) {
  return {
    files: entries.filter((entry) => entry.code !== "!!"),
    ignored: entries.filter((entry) => entry.code === "!!").map((entry) => entry.path),
  };
}

/** « + n autres » for `left` entries not shown, null when none is left out. */
export const moreText = (left) => (left > 0 ? `+ ${left} ${left === 1 ? "autre" : "autres"}` : null);

/** The first `max` entries, and « + n autres » for the rest (null when none is left out). */
export function summary(entries, max) {
  return { shown: entries.slice(0, max), more: moreText(entries.length - max) };
}
