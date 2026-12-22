// A text too long to open whole, read by parts cut at line ends. Read only.

import { exec } from "herdr";
import { PART_BYTES } from "./files-model.js";

/** The first line end at or after a byte, so that two parts meet without losing or repeating a line. */
const CUT = 'cut_at() { if [ "$2" -le 0 ]; then echo 0; else rest=$(tail -c +"$2" "$1" | head -c 1048576 | head -n 1 | wc -c); echo $(($2 - 1 + rest)); fi; }';
const READ = `${CUT}; from=$(cut_at "$1" "$2"); to=$(cut_at "$1" "$3"); [ "$to" -gt "$from" ] && tail -c +$((from + 1)) "$1" | head -c $((to - from))`;

/** Part `number`, from 0. */
export async function readPart(path, number) {
  const read = await exec("/bin/sh", ["-c", READ, "sh", path, String(number * PART_BYTES), String((number + 1) * PART_BYTES)]);
  return read.stdout;
}
