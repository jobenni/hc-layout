// What the person approves, in full: every field of a tool's input, and what "always" would grant.

const VALUE_MAX = 8000;
const FIELDS_MAX = 40;

const readable = (value) => (typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? "");

/** What does not fit is counted in `leftOut`, and said in `value`. */
export function clipped(text) {
  if (text.length <= VALUE_MAX) return { value: text, leftOut: 0 };
  const leftOut = text.length - VALUE_MAX;
  return { value: `${text.slice(0, VALUE_MAX)}\n… (${leftOut} caractères de plus, non affichés)`, leftOut };
}

/** → [{ name, value, leftOut }], as Claude gave them; what does not fit is counted, never dropped in silence. */
export function inputFields(input) {
  const entries = Object.entries(input ?? {});
  const fields = entries.slice(0, FIELDS_MAX).map(([name, value]) => ({ name, ...clipped(readable(value)) }));
  const others = entries.slice(FIELDS_MAX);
  if (others.length === 0) return fields;
  return [...fields, { name: "…", value: `${others.length} champs de plus, non affichés`, leftOut: JSON.stringify(Object.fromEntries(others)).length }];
}

const UNTIL = {
  session: "jusqu'à la fin de cette session", cliArg: "jusqu'à la fin de cette session",
  localSettings: "pour toi, dans ce projet (.claude/settings.local.json)", projectSettings: "pour tous, dans ce projet (.claude/settings.json)", userSettings: "dans tous tes projets",
};
const MODES = {
  acceptEdits: "accepter toutes les modifications de fichiers sans demander", bypassPermissions: "ne plus rien demander du tout", auto: "laisser Claude juger seul de ce qu'il faut demander",
  default: "demander à chaque fois", plan: "passer en mode plan", dontAsk: "refuser sans demander ce qui n'est pas déjà autorisé",
};
const RULES = { allow: "autoriser sans demander", deny: "refuser", ask: "toujours demander pour" };
const ruleText = ({ toolName, ruleContent }) => (ruleContent ? `${toolName}(${ruleContent})` : `${toolName}, quoi qu'il fasse`);

const DESCRIBERS = {
  addRules: ({ rules, behavior }) => rules?.map((rule) => `${RULES[behavior]} ${ruleText(rule)}`),
  addDirectories: ({ directories }) => directories?.map((directory) => `donner accès au dossier ${directory}`),
  setMode: ({ mode }) => MODES[mode] && [MODES[mode]],
};

/** One French line per thing granted. What is not understood is shown as Claude wrote it. */
export function grantsOf(suggestions) {
  return suggestions.flatMap((suggestion) => {
    const until = UNTIL[suggestion.destination];
    const isKnownRule = suggestion.type !== "addRules" || RULES[suggestion.behavior];
    const lines = until && isKnownRule ? DESCRIBERS[suggestion.type]?.(suggestion) : null;
    if (!lines) return [`appliquer ${JSON.stringify(suggestion)}`];
    return lines.map((line) => `${line}, ${until}`);
  });
}
