// Pictures made from documents: the pages of a PDF, and the preview macOS gives of anything else. Herdr only draws
// files of its own folder: they go to this mod's hidden .images/ like every picture (ui/pictures.js), a cache.
//
//   pdfFacts(path)             { pages, ratio, isLocked }; throws when it is broken
//   pdfPages(path, from, to)   the pictures of those pages, in order
//   quickLook(path)            one picture, or null
//   soundWave(path)            the shape of a sound, or null
//   keptPicture(key, make)     a small copy of the picture `make(file)` writes, or null
//   embeddedPicture(base64)    the picture a notebook holds, or null

import { exec, writeTextFile } from "herdr";
import { createHash } from "crypto";
import { loadPicture } from "../ui/pictures.js";
import { execAppHome } from "../client.js";

const FOLDER = "mods/benni-code/.images";
const PAGE_WIDTH = 1400;
const PREVIEW_SIDE = 900;
const MAKE_PAGES = 'mkdir -p "$1" && pdftoppm -png -scale-to-x "$5" -scale-to-y -1 -f "$3" -l "$4" "$2" "$1/$6" && ls "$1" | grep "^$6-"';
const MAKE_PREVIEW = 'mkdir -p "$1/$3" && { [ -n "$(ls "$1/$3")" ] || qlmanage -t -s "$4" -o "$1/$3" "$2" >/dev/null 2>&1; }; ls "$1/$3" | head -1';

const nameOf = (...parts) => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 24);

export async function pdfFacts(path) {
  const told = await exec("pdfinfo", [path]).catch(() => { throw new Error("Les PDF se lisent avec poppler, absent de ce Mac : brew install poppler."); });
  if (/incorrect password/i.test(told.stderr)) return { pages: 0, ratio: 1, isLocked: true };
  const pages = Number(told.stdout.match(/^Pages:\s+(\d+)/m)?.[1]);
  const [, width, height] = told.stdout.match(/^Page size:\s+([\d.]+) x ([\d.]+)/m) ?? [];
  if (told.code !== 0 || !(pages > 0)) throw new Error("Ce PDF est abîmé : il ne se lit pas ici.");
  return { pages, ratio: Number(height) / Number(width) || 1.414, isLocked: false };
}

/** `version` changes with the file, so an edited one is drawn again. */
export async function pdfPages(path, version, from, to) {
  const name = nameOf(path, version, String(from), String(to));
  const made = await exec("/bin/sh", ["-c", MAKE_PAGES, "sh", `${execAppHome()}/${FOLDER}`, path, String(from), String(to), String(PAGE_WIDTH), name], { timeout: 60000 });
  if (made.code !== 0) throw new Error("Les pages de ce PDF ne se lisent pas.");
  return made.stdout.trim().split("\n").sort().map((file) => `${FOLDER}/${file}`);
}

export async function quickLook(path, version) {
  const name = nameOf(path, version);
  const made = await exec("/bin/sh", ["-c", MAKE_PREVIEW, "sh", `${execAppHome()}/${FOLDER}`, path, name, String(PREVIEW_SIDE)]).catch(() => null);
  const file = made?.stdout.trim();
  return file ? `${FOLDER}/${name}/${file}` : null;
}

const folderMade = () => exec("mkdir", ["-p", `${execAppHome()}/${FOLDER}`]);

/** `make(file)` writes a picture of any kind to `file`, asked once per `key`. */
export async function keptPicture(key, make) {
  await folderMade();
  const file = `${execAppHome()}/${FOLDER}/${nameOf(key)}.source`;
  if ((await exec("test", ["-s", file])).code !== 0) await make(file);
  return loadPicture(file);
}

const DRAW_WAVE = '[ -s "$2" ] || ffmpeg -loglevel error -y -i "$1" -filter_complex "aformat=channel_layouts=mono,showwavespic=s=1240x220:colors=0x51a2ff" -frames:v 1 "$2" </dev/null; [ -s "$2" ]';

export async function soundWave(path, version) {
  await folderMade();
  const name = `${nameOf(path, version, "wave")}.png`;
  const drawn = await exec("/bin/sh", ["-c", DRAW_WAVE, "sh", path, `${execAppHome()}/${FOLDER}/${name}`], { timeout: 60000 }).catch(() => null);
  return drawn?.code === 0 ? `${FOLDER}/${name}` : null;
}

/** The text goes through a file: a picture is longer than what a command line may hold. */
export const embeddedPicture = (base64) => keptPicture(base64, async (file) => {
  await writeTextFile(`${file}.txt`, base64, null).catch(() => {});
  await exec("/bin/sh", ["-c", 'base64 -D -i "$1.txt" -o "$1"; rm -f "$1.txt"', "sh", file]);
});
