// Pull requests and issues of the projects' repositories (types in protocol/forge.d.ts).

import { ifGiven, yesOrNo } from "../checked.js";
import { forgeOf } from "../forge/forge.js";

const ACTIONS = new Set(["merge", "auto-merge", "cancel-auto-merge", "ready", "draft", "close", "reopen", "update-branch"]);
const TIED_TO_HEAD = new Set(["merge", "auto-merge", "update-branch"]);
const METHODS = new Set(["merge", "squash", "rebase", "rebase-merge"]);

function numbered({ number }) {
  if (!Number.isInteger(number) || number < 1) throw new Error("Numéro invalide");
}

function filled(text, what) {
  if (typeof text !== "string" || !text.trim()) throw new Error(`${what} est vide`);
}

export const methods = (engine) => {
  const forge = forgeOf(engine);
  engine.registerTopic("forge", { read: () => null });

  const read = (kind, part, argumentOf = () => undefined) => async (params) => { numbered(params); return forge.read(kind, part, params, argumentOf(params)); };
  const write = (kind, action, check = () => {}) => async (params) => { numbered(params); check(params); await forge.write(kind, action, params); return null; };
  const hasBody = ({ body }) => filled(body, "Le commentaire");
  const hasTitle = ({ title }) => { if (title !== undefined) filled(title, "Le titre"); };

  const isReaction = ({ reaction, on }) => { filled(reaction, "La réaction"); if (typeof on !== "boolean") throw new Error("Dis s'il faut mettre ou retirer la réaction"); };
  const isEdit = ({ comment, body }) => { filled(comment, "Le commentaire à modifier"); hasBody({ body }); };

  return {
    "forge.repositories": async () => forge.describe(),
    "forge.refresh": async ({ project = null } = {}) => { forge.refresh(project); return null; },
    "forge.candidates": async ({ project, text = "", refresh }) => forge.read("issues", "candidates", { project, refresh }, text),

    "forge.pulls": async (filters = {}) => { const { rows, ...list } = await forge.list("pulls", filters); return { ...list, pullRequests: rows }; },
    "forge.pull": read("pulls", "detail"),
    "forge.pull.activity": read("pulls", "activity"),
    "forge.pull.diff": read("pulls", "diff", ({ commit, path }) => ({ commit, path })),
    "forge.pull.checkLog": read("pulls", "checkLog", ({ check }) => check),
    "forge.pull.comment": write("pulls", "comment", hasBody),
    "forge.pull.reply": write("pulls", "reply", hasBody),
    "forge.pull.resolve": write("pulls", "resolve", ({ resolved }) => yesOrNo(resolved, "Fil résolu")),
    "forge.pull.review": write("pulls", "review", ({ verdict, body = "", comments = [], expectedHead }) => {
      filled(expectedHead, "La version relue");
      if (["comment", "request-changes"].includes(verdict) && !body.trim() && comments.length === 0) throw new Error("Cet avis demande un commentaire");
    }),
    "forge.pull.react": write("pulls", "react", isReaction),
    "forge.pull.editComment": write("pulls", "editComment", isEdit),
    "forge.pull.viewedFiles": read("pulls", "viewedFiles"),
    "forge.pull.setViewed": write("pulls", "setViewed", ({ paths, viewed }) => { yesOrNo(viewed, "Fichier vu"); if (!Array.isArray(paths) || paths.length === 0) throw new Error("Choisis au moins un fichier"); }),
    "forge.pull.deleteBranch": write("pulls", "deleteBranch"),
    "forge.pull.revert": async (params) => { numbered(params); hasTitle(params); return forge.write("pulls", "revert", params); },
    "forge.pull.queue": write("pulls", "queue", ({ on, expectedHead }) => { yesOrNo(on, "File de fusion"); if (on) filled(expectedHead, "La version relue"); }),
    "forge.pull.reviewers": write("pulls", "reviewers"),
    "forge.pull.labels": write("pulls", "labels"),
    "forge.pull.edit": write("pulls", "edit", hasTitle),
    "forge.pull.act": write("pulls", "act", ({ action, method, expectedHead, deleteBranch }) => {
      ifGiven(deleteBranch, yesOrNo, "Suppression de la branche");
      if (!ACTIONS.has(action)) throw new Error("Action inconnue");
      if (TIED_TO_HEAD.has(action)) filled(expectedHead, "La version relue");
      if (["merge", "auto-merge"].includes(action) && !METHODS.has(method)) throw new Error("Choisis une méthode de fusion");
    }),

    "forge.issues": async (filters = {}) => { const { rows, ...list } = await forge.list("issues", filters); return { ...list, issues: rows }; },
    "forge.issue": read("issues", "detail"),
    "forge.issue.create": async (params) => { filled(params.title, "Le titre"); return forge.write("issues", "create", params); },
    "forge.issue.comment": write("issues", "comment", hasBody),
    "forge.issue.react": write("issues", "react", isReaction),
    "forge.issue.editComment": write("issues", "editComment", isEdit),
    "forge.issue.edit": write("issues", "edit", hasTitle),
    "forge.issue.setState": write("issues", "setState", ({ state }) => filled(state, "L'état")),
  };
};
