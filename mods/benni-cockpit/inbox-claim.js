// Claims a machine's inbox before importing it: each `<session>.md` of the folder is renamed
// `<session>.md.taking-<now>` (mv is atomic, so of two Herdr clients only one gets a file), and a
// claim older than INBOX_STALE_SECONDS, left by an import that died, is taken again. Run as
// exec("sh", ["-c", INBOX_CLAIM_SCRIPT, "sh", <inbox folder>, <now in seconds>], { on }); it prints
// the claimed paths, one per line. The claimed files are deleted once tasks.json holds them.
// A third argument names another extension: "json" claims the delegation requests the same way.

export const INBOX_STALE_SECONDS = 600;

export const INBOX_CLAIM_SCRIPT = [
  'dir=$1 now=$2 ext=${3:-md}',
  '[ -d "$dir" ] || exit 0',
  'for file in "$dir"/*."$ext" "$dir"/*."$ext".taking-*; do',
  '  [ -f "$file" ] || continue',
  '  case "$file" in',
  '    *.taking-*)',
  '      at=${file##*.taking-}',
  '      case "$at" in ""|*[!0-9]*) continue ;; esac',
  `      [ $((now - at)) -gt ${INBOX_STALE_SECONDS} ] || continue`,
  '      base=${file%.taking-*} ;;',
  '    *) base=$file ;;',
  '  esac',
  '  claimed="$base.taking-$now"',
  '  mv "$file" "$claimed" 2>/dev/null && printf "%s\\n" "$claimed"',
  'done',
  'exit 0',
].join("\n");

/** The claim script's output as paths. */
export const claimedPaths = (stdout) => stdout.split("\n").filter((line) => line !== "");
