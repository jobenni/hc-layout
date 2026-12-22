/** A FileDiff's hunks as one list of lines, each with the number it has in the new file (the old one when removed). */
export function diffLines(diff) {
  return diff.hunks.flatMap((hunk) => {
    const [, oldStart, newStart] = hunk.header.match(/@@ -(\d+)(?:,\d+)? \+(\d+)/) ?? [null, "1", "1"];
    let before = Number(oldStart);
    let after = Number(newStart);
    return [
      { kind: "hunk", text: hunk.header },
      ...hunk.lines.map((line) => {
        const number = line.sign === "-" ? before : after;
        if (line.sign !== "+") before += 1;
        if (line.sign !== "-") after += 1;
        return { kind: "line", sign: line.sign, text: line.text, number };
      }),
    ];
  });
}
