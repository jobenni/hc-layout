// A file as the editor shows it, and its save, refused when the disk moved since the read.

import { access, chmod, constants, lstat, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { pathInside } from "./file-tree.js";

const TEXT_MAX_BYTES = 1024 * 1024;
const BEGINNING_BYTES = 256 * 1024;
const EXTENSIONS_BY_KIND = {
  image: ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "icns", "tif", "tiff", "heic"],
  pdf: ["pdf"],
  audio: ["mp3", "m4a", "wav", "aac", "flac", "ogg", "opus"],
  video: ["mp4", "mov", "m4v", "webm", "mkv", "avi"],
  document: ["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "epub", "pages", "numbers", "key"],
  archive: ["zip", "gz", "tgz", "bz2", "xz", "zst", "7z", "rar", "tar", "dmg", "jar"],
  font: ["ttf", "otf", "woff", "woff2"],
};
const KIND_BY_EXTENSION = new Map(Object.entries(EXTENSIONS_BY_KIND).flatMap(([kind, extensions]) => extensions.map((extension) => [extension, kind])));

export const revisionOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const binaryKindOf = (path) => KIND_BY_EXTENSION.get(extname(path).slice(1).toLowerCase()) ?? "binary";

function textOf(bytes, { cut = false } = {}) {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes, { stream: cut });
  } catch {
    return null;
  }
}

async function firstBytes(path, length) {
  const file = await open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

const isWithin = (root, path) => path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);

async function nearestExisting(path) {
  for (let candidate = path; ; candidate = dirname(candidate)) {
    if (await lstat(candidate).catch(() => null)) return candidate;
    if (candidate === dirname(candidate)) return candidate;
  }
}

/** Where a write really lands once links are followed; throws when that is outside `folder`. */
async function realTarget(folder, path) {
  const target = pathInside(folder, path);
  const existing = await nearestExisting(target);
  const [realRoot, realExisting] = await Promise.all([realpath(folder), realpath(existing).catch(() => null)]);
  if (!realExisting || !isWithin(realRoot, realExisting)) throw new Error(`« ${path} » mène hors du dossier du projet : écriture refusée`);
  return join(realExisting, relative(existing, target));
}

const canWrite = async (folder, path) => {
  try {
    await access(await realTarget(folder, path), constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

export async function readProjectFile(folder, path) {
  const absolutePath = resolve(folder, path.replace(/^~(?=\/|$)/, homedir()));
  const facts = await stat(absolutePath).catch((error) => { throw error.code === "ENOENT" ? new Error(`« ${path} » n'existe plus`) : error; });
  if (facts.isDirectory()) throw new Error(`« ${path} » est un dossier`);
  if (!facts.isFile()) throw new Error(`« ${path} » n'est pas un fichier ordinaire`);
  const about = { path, absolutePath, size: facts.size, modifiedAt: facts.mtime.toISOString() };
  if (facts.size > TEXT_MAX_BYTES) {
    const beginning = textOf(await firstBytes(absolutePath, BEGINNING_BYTES), { cut: true });
    return beginning === null ? { ...about, kind: binaryKindOf(path) } : { ...about, kind: "largeText", beginning };
  }
  const bytes = await readFile(absolutePath);
  const text = textOf(bytes);
  if (text === null) return { ...about, kind: binaryKindOf(path) };
  return { ...about, kind: "text", text, revision: revisionOf(bytes), writable: await canWrite(folder, absolutePath) };
}

async function currentRevision(path) {
  const facts = await stat(path).catch(() => null);
  if (!facts) return null;
  if (!facts.isFile()) throw new Error("Ce n'est pas un fichier ordinaire");
  return revisionOf(await readFile(path));
}

/** `revision` is the one the text was read at, or null to create a file that must not exist yet. */
export async function writeProjectFile(folder, path, { text, revision }) {
  const target = await realTarget(folder, path);
  const found = await currentRevision(target);
  if (found !== revision) {
    throw new Error(revision === null ? `« ${path} » existe déjà` : `« ${path} » a changé sur le disque depuis sa lecture : rien n'a été écrit`);
  }
  await mkdir(dirname(target), { recursive: true });
  const bytes = Buffer.from(text, "utf8");
  const draft = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    await writeFile(draft, bytes, { flag: "wx" });
    if (found !== null) await chmod(draft, (await stat(target)).mode);
    await rename(draft, target);
  } catch (error) {
    await rm(draft, { force: true });
    throw error;
  }
  return { revision: revisionOf(bytes) };
}
