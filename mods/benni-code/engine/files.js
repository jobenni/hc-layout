// The engine's own files: JSON written whole through a rename, so a crash never leaves half a file.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";

export const STATE_FOLDER = process.env.BENNI_ENGINE_HOME ?? join(homedir(), ".local/state/benni-engine");
export const statePath = (...parts) => join(STATE_FOLDER, ...parts);

export async function readJson(path, missing) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return missing;
    throw error;
  }
  return JSON.parse(text);
}

export async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const draft = `${path}.${randomUUID()}.tmp`;
  await writeFile(draft, JSON.stringify(value), { mode: 0o600 });
  await rename(draft, path);
}
