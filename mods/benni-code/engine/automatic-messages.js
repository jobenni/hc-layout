// The messages this app sends to a thread by itself. Each says so in its first words, which is also how
// a conversation read again from its transcript tells them from what the person typed.

const OPENING = "Message automatique de l'application :";
const OPENINGS = {
  watch: `${OPENING} la pull request que ce thread surveille a du nouveau.`,
  resume: `${OPENING} la limite d'usage est passée.`,
  agent: `${OPENING} demande d'un autre thread, pas de la personne.`,
};

export const RESUME_TEXT = `${OPENINGS.resume} Reprends là où tu t'étais arrêté.`;
export const watchText = (lines) => [OPENINGS.watch, ...lines].join("\n");

/** Claude Code acts on some words of a prompt: @path reads a file, a few keywords change how it works. */
export function disarmed(text) {
  return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replaceAll("@", "＠").replace(/ultra(?=think|code|review)/gi, (word) => `${word}-`);
}

const AGENT_HEADING = / Thread « [^\n]* » \([^\n]*\)\.\n\n/;

/** What a thread says to another: its ThreadSummary, then the words. Disarmed, or a thread would read through another the files it may not read itself. */
export const agentText = ({ id, title }, text) => `${OPENINGS.agent} Thread « ${disarmed(title).replace(/\s+/g, " ").trim()} » (${id}).\n\n${disarmed(text)}`;

/** The same without its heading; any other text as it is. */
export const withoutAgentHeading = (text) => (text.startsWith(OPENINGS.agent) ? text.slice(OPENINGS.agent.length).replace(AGENT_HEADING, "") : text);

/** "watch", "resume", "agent", or null for the person's own words. */
export const automaticOf = (text) => Object.keys(OPENINGS).find((kind) => text.startsWith(OPENINGS[kind])) ?? null;
