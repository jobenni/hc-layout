// The choices of settings-preferences-model.js, shared by the copies of the mod and kept by Herdr in one object,
// « benni-code.preferences » of shared.json. Any view may read them while it draws: a change draws every copy again.
//
//   preference("chatWidth")               the value, or its first one
//   choosePreference("chatWidth", 920)

import { setShared, shared } from "herdr";
import { oncePerTurn } from "../ui/per-turn.js";
import { monoFont } from "../ui/tokens.js";
import { preferenceNamed, valueOf } from "./settings-preferences-model.js";

const KEY = "benni-code.preferences";

const chosen = oncePerTurn(() => shared(KEY) ?? {});

export const preference = (name) => valueOf(preferenceNamed(name), chosen()[name]);
export function choosePreference(name, value) {
  setShared(KEY, { ...shared(KEY), [name]: value });
  chosen.forget();
}

/** How wide the conversation and the message may be. */
export const chatWidth = () => preference("chatWidth");

/** The face of files and diffs: the person's own choice, else the terminals'. */
export const codeFont = () => preference("codeFont") ?? monoFont();
