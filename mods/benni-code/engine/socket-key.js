// What a view shows to be let in: a secret in a file only its owner reads, written as the very header to send, so
// that `curl -H @<file>` never puts it on a command line. No Claude is told of it, nor given it. It keeps an agent
// from reaching the socket by chance or by habit, not one that goes and reads the file: it runs as the same user.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { statePath } from "./files.js";

const HEADER = "x-benni-key";
const KEY_FILE = statePath("engine-key");
const WRITTEN = new RegExp(`^${HEADER}: ([0-9a-f]{64})\\n$`);
const IS_REQUIRED = process.env.BENNI_ENGINE_KEY !== "optional";

const readKey = async () => WRITTEN.exec(await readFile(KEY_FILE, "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; }))?.[1] ?? null;

/** Kept from one engine to the next: two that start together, or a view in between, agree on it. */
async function keptKey() {
  const known = await readKey();
  if (known) return known;
  const isBroken = await readFile(KEY_FILE).then(() => true, () => false);
  await writeFile(KEY_FILE, `${HEADER}: ${randomBytes(32).toString("hex")}\n`, { mode: 0o600, flag: isBroken ? "w" : "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  return readKey();
}

/** → (headers) => throws unless the caller may use the engine. */
export async function doorkeeper() {
  const key = Buffer.from(await keptKey());
  await chmod(KEY_FILE, 0o600);
  return ({ [HEADER]: shown }) => {
    if (shown === undefined && !IS_REQUIRED) return;
    const given = Buffer.from(shown ?? "");
    if (given.length !== key.length || !timingSafeEqual(given, key)) throw new Error("Cet appel ne vient pas de l'application");
  };
}
