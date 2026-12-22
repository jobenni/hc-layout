// Messages not sent yet: one draft per thread or per project of a new thread, and those put aside. Every copy reads
// them here; only the conversation's copy keeps them on disk (keepOnDisk), in its localStorage.

import { tellCopies } from "../client-navigation.js";

const DRAFTS_KEY = "drafts";
const STASH_KEY = "stash";
const STASH_MAX = 30;

/** @typedef {{ text: string, attachments: string[] }} Message */
/** @type {{ drafts: Record<string, Message>, stash: (Message & { at: number })[], loaded: boolean }} */
const kept = { drafts: {}, stash: [], loaded: false };

export const isEmpty = ({ text, attachments }) => text === "" && attachments.length === 0;
export const newDraftKey = (project) => `new:${project ?? ""}`;

export function loadFromDisk() {
  if (kept.loaded) return;
  kept.drafts = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "{}");
  kept.stash = JSON.parse(localStorage.getItem(STASH_KEY) ?? "[]");
  kept.loaded = true;
}

export function keepOnDisk() {
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(kept.drafts));
  localStorage.setItem(STASH_KEY, JSON.stringify(kept.stash));
}

export const listDrafts = () => kept.drafts;
export const draftOf = (key) => kept.drafts[key] ?? { text: "", attachments: [] };

export function keepDraft(key, message) {
  const existed = key in kept.drafts;
  if (isEmpty(message)) delete kept.drafts[key];
  else kept.drafts[key] = message;
  keepOnDisk();
  if (existed !== key in kept.drafts) tellCopies();
}

/** From the sidebar: the conversation's copy writes it down when it hears of the change. */
export function dropDraft(project) {
  delete kept.drafts[newDraftKey(project)];
  tellCopies();
}

export const newThreadDrafts = (projects) => projects.filter(({ id }) => newDraftKey(id) in kept.drafts).map((project) => ({ project, ...kept.drafts[newDraftKey(project.id)] }));

export const stashed = () => kept.stash;

export function putAside(message) {
  kept.stash = [{ ...message, at: Date.now() }, ...kept.stash].slice(0, STASH_MAX);
  keepOnDisk();
}

export function takeBack(message) {
  kept.stash = kept.stash.filter((one) => one !== message);
  keepOnDisk();
}

export function emptyStash() {
  kept.stash = [];
  keepOnDisk();
}
