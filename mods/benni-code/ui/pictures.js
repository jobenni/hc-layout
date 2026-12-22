// Pictures from anywhere on this Mac. Herdr only draws files of its own folder, so each one gets a small copy in
// this mod's hidden .images/ (hidden: writing there does not reload the mod). A cache: it can be deleted any time.
//
//   loadPicture(path, longestSide?)   → the path image() takes, or null when it is no picture sips can read

import { exec } from "herdr";
import { createHash } from "crypto";
import { execAppHome } from "../client.js";

const FOLDER = "mods/benni-code/.images";
const THUMBNAIL_SIDE = 900;
const MAKE = 'mkdir -p "$1" && find "$1" -type f -name "*.png" -mtime +14 -delete; [ -s "$3" ] || sips -s format png -Z "$4" "$2" --out "$3" >/dev/null 2>&1; [ -s "$3" ]';

/** Path and size → its small copy, or null: asked once per window. */
const known = new Map();

export async function loadPicture(path, longestSide = THUMBNAIL_SIDE) {
  const wanted = `${path}\n${longestSide}`;
  if (known.has(wanted)) return known.get(wanted);
  const name = `${createHash("sha256").update(wanted).digest("hex").slice(0, 24)}.png`;
  const made = await exec("/bin/sh", ["-c", MAKE, "sh", `${execAppHome()}/${FOLDER}`, path, `${execAppHome()}/${FOLDER}/${name}`, String(longestSide)]);
  known.set(wanted, made.code === 0 ? `${FOLDER}/${name}` : null);
  return known.get(wanted);
}
