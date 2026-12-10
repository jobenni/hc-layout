// What `git status --porcelain` says is not committed in a worktree, for the Nettoyer card.
// Plain text in, plain values out.

const ESCAPES = { n: "\n", t: "\t", '"': '"', "\\": "\\" };

// Git quotes a path holding unusual characters, with C escapes and bytes in octal.
function unquote(path) {
  if (!(path.length >= 2 && path.startsWith('"') && path.endsWith('"'))) return path;
  const bytes = [];
  const inner = path.slice(1, -1);
  for (let i = 0; i < inner.length; i++) {
    const char = inner[i];
    if (char !== "\\") {
      bytes.push(...new TextEncoder().encode(char));
      continue;
    }
    const octal = /^[0-7]{3}/.exec(inner.slice(i + 1));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      i += 3;
    } else {
      bytes.push(...new TextEncoder().encode(ESCAPES[inner[i + 1]] ?? inner[i + 1] ?? ""));
      i += 1;
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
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
