// What a view sends, checked where it comes in: an unknown value is refused, never taken for a default.

export const RUNTIME_MODES = ["default", "acceptEdits", "auto", "bypassPermissions"];
export const INTERACTION_MODES = ["build", "plan"];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** what: a French noun, "Mode", "Décision"… */
export function oneOf(value, allowed, what) {
  if (!allowed.includes(value)) throw new Error(`${what} : valeur inconnue (${value})`);
  return value;
}

export const ifGiven = (value, check, ...how) => (value === undefined ? undefined : check(value, ...how));

export const yesOrNo = (value, what) => oneOf(value, [true, false], what);

export function textAnswers(answers) {
  const isTextOnly = answers !== null && typeof answers === "object" && !Array.isArray(answers) && Object.values(answers).every((answer) => typeof answer === "string");
  if (!isTextOnly) throw new Error("Réponses illisibles : un texte est attendu par question");
  return answers;
}

export function namesOnly(names) {
  if (!Array.isArray(names) || !names.every((name) => typeof name === "string")) throw new Error("Serveurs approuvés : une liste de noms est attendue");
  return names;
}

export function dateOrNull(value, what) {
  if (value !== null && (typeof value !== "string" || Number.isNaN(Date.parse(value)))) throw new Error(`${what} : date illisible`);
  return value;
}
