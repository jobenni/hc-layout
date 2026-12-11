// Claims a machine's delegation requests before admitting them: each `<id>.json` of the folder is
// renamed `<id>.json.taking-<now>` (mv is atomic, so of two Herdr clients only one gets a file),
// and a claim older than REQUEST_STALE_SECONDS, left by a look that died, is taken again. Run as
// exec("sh", ["-c", REQUEST_CLAIM_SCRIPT, "sh", <requests folder>, <now in seconds>], { on }); it
// prints the claimed paths, one per line.

export const REQUEST_STALE_SECONDS = 600;

export const REQUEST_CLAIM_SCRIPT = [
  'dir=$1 now=$2',
  '[ -d "$dir" ] || exit 0',
  'for file in "$dir"/*.json "$dir"/*.json.taking-*; do',
  '  [ -f "$file" ] || continue',
  '  case "$file" in',
  '    *.taking-*)',
  '      at=${file##*.taking-}',
  '      case "$at" in ""|*[!0-9]*) continue ;; esac',
  `      [ $((now - at)) -gt ${REQUEST_STALE_SECONDS} ] || continue`,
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
