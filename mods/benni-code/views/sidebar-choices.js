// What the person chose about the list of threads, kept by Herdr and shared by every copy of the mod.

import { setShared, shared } from "herdr";
import { preference } from "./settings-preferences.js";
import { ROW_DETAILS_FIRST, projectsByName, projectsByUse } from "./sidebar-model.js";

const choice = (name, first) => ({ read: () => shared(`benni-code.${name}`) ?? first, keep: (value) => setShared(`benni-code.${name}`, value) });

/** The ids of ROW_DETAILS a card shows. */
export const rowDetails = choice("rowDetails", ROW_DETAILS_FIRST);
/** Project ids, as their folders were put in order; empty while the last used comes first. */
export const projectOrder = choice("projectOrder", []);
/** The projects of a picker, in the order chosen in the settings. */
export const pickableProjects = (projects) => (preference("projectOrder") === "name" ? projectsByName(projects) : projectsByUse(projects));
/** Config folders whose threads are listed; empty for all of them. */
export const shownAccounts = choice("shownAccounts", []);
/** What was searched, newest first. */
export const pastSearches = choice("pastSearches", []);
const groupIcons = choice("groupIcons", {});
const sideChatIds = choice("sideChats", []);

const PAST_SEARCHES = 8;
export function noteSearch(query) {
  const words = query.trim();
  if (words.length < 2) return;
  pastSearches.keep([words, ...pastSearches.read().filter((one) => one.toLowerCase() !== words.toLowerCase())].slice(0, PAST_SEARCHES));
}

export const GROUP_ICONS = ["layers", "rocket", "flame", "star", "target", "hammer", "wrench", "zap", "brain", "shield", "book-open", "tag"];
export const iconOfGroup = (id) => groupIcons.read()[id] ?? GROUP_ICONS[0];
export const chooseGroupIcon = (id, icon) => groupIcons.keep({ ...groupIcons.read(), [id]: icon });

/** Threads opened to ask something beside another one: the list leaves them out. */
export const sideChats = () => sideChatIds.read();
export const isSideChat = (id) => sideChats().includes(id);
export function noteSideChat(id, threads) {
  const known = new Set(threads.map((thread) => thread.id));
  sideChatIds.keep([...sideChats().filter((one) => known.has(one)), id]);
}
export const listSideChat = (id) => sideChatIds.keep(sideChats().filter((one) => one !== id));
