// What the git dialogs decide before asking git. No host call here.

const STATE_WORDS = { M: "modifié", A: "ajouté", D: "supprimé", R: "renommé", C: "copié", U: "en conflit", "?": "nouveau", T: "type changé" };

/** One letter and one word for a git.status state (« .M », « A. », « ?? »). */
export function fileState(state) {
  const letter = state.replace(/[. ]/g, "")[0] ?? "M";
  return { letter: letter === "?" ? "N" : letter, word: STATE_WORDS[letter] ?? "modifié" };
}

/** « origin/main » → « main ». */
export const localName = (branch) => branch.replace(/^origin\//, "");

/** `selection`: "on" when every file is chosen, "off" when none is, else "some". */
export function selectionState(files, excluded) {
  const chosen = files.filter(({ path }) => !excluded.has(path)).length;
  return chosen === 0 ? "off" : chosen === files.length ? "on" : "some";
}

/** The params of git.commit: `files` only when some are left out, so git adds everything otherwise. */
export function commitRequest({ folder, message, files, excluded, push }) {
  const chosen = files.map(({ path }) => path).filter((path) => !excluded.has(path));
  return { folder, message: message.trim(), ...(chosen.length === files.length ? {} : { files: chosen }), push };
}

/** A branch name from a commit message: « Corrige l'entête » → « corrige-l-entete ». */
export const branchFrom = (message) => message.split("\n")[0].normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48).replace(/^-+|-+$/g, "");

/** Title and body to start a pull request from: the only commit's subject, else the branch's name and its commits. */
export function pullRequestDraft(branch, commits, title = "") {
  const subjects = commits.map(({ subject }) => subject);
  const words = localName(branch ?? "").split("/").at(-1).replaceAll("-", " ").trim();
  const fromBranch = words ? words[0].toUpperCase() + words.slice(1) : "";
  return {
    title: title || (subjects.length === 1 ? subjects[0] : fromBranch),
    body: subjects.length > 1 ? subjects.toReversed().map((subject) => `- ${subject}`).join("\n") : "",
  };
}
