// The files of a recording chain, one folder per chain under the recordings root
// (<appdir>/cockpit-recordings/<chainId>/), holding at most the audio, the transcript and the draft.
// Nothing is kept once a chain ends. The file system is given by the caller:
//   { list(folder) → names ([] when missing), remove(path), removeFolder(folder), makeFolder(folder) }.

export const CHAIN_FILES = { audio: "audio.wav", transcript: "transcript.txt", draft: "draft.md", writeResult: "write-result.json" };

/** The recordings root's folder under the app's folder (outside benni/, which the worker watches). */
export const RECORDINGS_FOLDER = "cockpit-recordings";

const CHAIN_ID = /^[A-Za-z0-9-]+$/;

/** The folder of chain `id` under `root`; an id that could leave the root is refused. */
export function chainFolder(root, id) {
  if (!CHAIN_ID.test(String(id))) throw new Error(`id d'enregistrement invalide : ${id}`);
  return `${root}/${id}`;
}

/** The path of one of CHAIN_FILES' files of chain `id`. */
export const chainFile = (root, id, name) => `${chainFolder(root, id)}/${name}`;

/** Before a capture starts. */
export const prepareChainFolder = (files, root, id) => files.makeFolder(chainFolder(root, id));

/** Once the transcript is written (story 73). */
export const deleteAudio = (files, root, id) => files.remove(chainFile(root, id, CHAIN_FILES.audio));

/**
 * Once the fiche is written (story 78) or the chain abandoned (story 79): every file of the
 * chain's folder, then the folder.
 */
export async function deleteChainFiles(files, root, id) {
  const folder = chainFolder(root, id);
  for (const name of await files.list(folder)) await files.remove(`${folder}/${name}`);
  await files.removeFolder(folder);
}

/**
 * At start: the chain folders under `root` that no chain in `knownIds` owns (a crash or a restart
 * left them), as [{ id, files }] sorted by id, so nothing stays on disk unseen.
 */
export async function leftoverChains(files, root, knownIds) {
  const ids = (await files.list(root)).filter((name) => CHAIN_ID.test(name) && !knownIds.has(name)).sort();
  const leftovers = [];
  for (const id of ids) leftovers.push({ id, files: (await files.list(chainFolder(root, id))).sort() });
  return leftovers;
}
