import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readdir, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAIN_FILES, chainFolder, deleteAudio, deleteChainFiles, leftoverChains, prepareChainFolder } from "../../mods/benni-cockpit/recording-files.js";

// The file system the recorder is given, over a real temporary folder.
const nodeFiles = {
  list: (folder) => readdir(folder).catch((error) => (error.code === "ENOENT" ? [] : Promise.reject(error))),
  remove: (path) => rm(path, { force: true }),
  removeFolder: (folder) => rmdir(folder).catch((error) => (error.code === "ENOENT" ? undefined : Promise.reject(error))),
  makeFolder: (folder) => mkdir(folder, { recursive: true }).then(() => undefined),
};

async function chainWith(names) {
  const root = await mkdtemp(join(tmpdir(), "cockpit-recordings-"));
  const folder = join(root, "c1");
  await mkdir(folder);
  for (const name of names) await writeFile(join(folder, name), "x");
  return { root, folder };
}

test("the audio file is deleted when the transcription ends, transcript and draft stay", async () => {
  const { root, folder } = await chainWith([CHAIN_FILES.audio, CHAIN_FILES.transcript]);
  assert.equal(chainFolder(root, "c1"), folder);
  await deleteAudio(nodeFiles, root, "c1");
  assert.deepEqual(await readdir(folder), ["transcript.txt"]);
});

test("transcript and draft are deleted, with the chain's folder, after a successful write or an abandon", async () => {
  const { root } = await chainWith([CHAIN_FILES.transcript, CHAIN_FILES.draft]);
  await deleteChainFiles(nodeFiles, root, "c1");
  assert.deepEqual(await readdir(root), []);
});

test("abandoning a recording deletes its audio too, and a chain without a folder is fine", async () => {
  const { root } = await chainWith([CHAIN_FILES.audio]);
  await deleteChainFiles(nodeFiles, root, "c1");
  await deleteChainFiles(nodeFiles, root, "c2");
  assert.deepEqual(await readdir(root), []);
});

test("at start, folders no chain knows are listed with what they hold, oldest leftovers included", async () => {
  const { root } = await chainWith([CHAIN_FILES.transcript]);
  await prepareChainFolder(nodeFiles, root, "c2");
  await mkdir(join(root, "c3"));
  await writeFile(join(root, "c3", CHAIN_FILES.audio), "x");
  await writeFile(join(root, "c3", CHAIN_FILES.draft), "x");
  assert.deepEqual(await leftoverChains(nodeFiles, root, new Set(["c2"])), [
    { id: "c1", files: ["transcript.txt"] },
    { id: "c3", files: ["audio.wav", "draft.md"] },
  ]);
  assert.deepEqual(await leftoverChains(nodeFiles, join(root, "absent"), new Set()), []);
});

test("a chain id that could leave the recordings folder is refused", () => {
  assert.throws(() => chainFolder("/r", "../benni"), /id d'enregistrement invalide/);
  assert.throws(() => chainFolder("/r", ""), /id d'enregistrement invalide/);
});
