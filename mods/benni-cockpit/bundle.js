// Many small files of another machine read in one `sh` call:
//   exec("sh", ["-c", bundleScript, "sh", ...paths], { on: machine })
// then parseBundle(stdout, paths). Each file comes as a header line, `@<index>` when it is there
// (followed by its lines, each behind a `|`, so no line of a file can pass for a header) or
// `!<index>` when it is not, and the output ends with `=end`. Only the first MAX_FILE_BYTES of a
// file are read, and a file always comes back ending with a newline. `sed` runs under LC_ALL=C:
// in a UTF-8 locale, macOS sed stops at the first byte that is not UTF-8 (a file cut mid-character).

const MAX_FILE_BYTES = 65536;

export const bundleScript = `index=0
for path in "$@"; do
  if [ -f "$path" ] && [ -r "$path" ]; then
    printf '@%d\\n' "$index"
    head -c ${MAX_FILE_BYTES} -- "$path" | LC_ALL=C sed 's/^/|/'
    echo
  else
    printf '!%d\\n' "$index"
  fi
  index=$((index + 1))
done
echo '=end'
`;

/** { [path]: text or null when absent }; throws when the output is cut short. */
export function parseBundle(stdout, paths) {
  const linesByIndex = new Map();
  let current = null;
  let ended = false;
  for (const line of (stdout ?? "").split("\n")) {
    const header = /^([@!])(\d+)$/.exec(line);
    if (header) {
      current = header[1] === "@" ? [] : null;
      linesByIndex.set(Number(header[2]), current);
    } else if (line === "=end") {
      ended = true;
    } else if (line.startsWith("|") && current) {
      current.push(line.slice(1));
    }
  }
  if (!ended) throw new Error("lecture incomplète des fichiers de suivi");
  const files = {};
  paths.forEach((path, index) => {
    if (!linesByIndex.has(index)) throw new Error(`fichier de suivi absent de la réponse : ${path}`);
    const lines = linesByIndex.get(index);
    files[path] = lines === null ? null : lines.map((line) => line + "\n").join("");
  });
  return files;
}
