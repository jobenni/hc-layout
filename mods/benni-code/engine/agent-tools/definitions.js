// The tools a thread's Claude is given (agent-tools.js runs them). Reading and writing are never in one tool:
// those that write have `writes`, and Claude asks the person before each of them as its mode says.

import { RUNTIME_MODES } from "../checked.js";

export const SERVER_NAME = "benni";
export const toolName = (name) => `mcp__${SERVER_NAME}__${name}`;

const text = (description) => ({ type: "string", description });
const thread = text("Thread id, from list_threads or start_thread.");
const project = text("Project id, from list_projects. This thread's own project unless said.");
const number = { type: "integer", minimum: 1, description: "Its number." };
const permissions = { type: "string", enum: RUNTIME_MODES, description: "Permission mode, never wider than this thread's own. Without it: the project's usual one, or this thread's when that is narrower." };
/** A name git or Claude takes on its command line: never one of their options. */
const name = (description) => ({ type: "string", pattern: "^[A-Za-z0-9][^\\s\\0]*$", description });
const model = name("Model id, from list_projects. The project's usual one unless said.");

const reads = (name, description, properties = {}, required = []) => ({ name, writes: false, description, properties, required });
const writes = (name, description, properties, required) => ({ name, writes: true, description, properties, required });

export const definitions = [
  reads("list_projects", "Projects whose threads you can reach, with their models."),
  reads("list_threads", "Threads you can reach, newest first: title, state, model, branch.", {
    project, text: text("Only those whose title or branch holds these words."),
    settled: { type: "boolean", description: "Also those put away." }, limit: { type: "integer", minimum: 1, maximum: 100, description: "30 unless said." },
  }),
  reads("read_thread", "What was said last in a thread, and its state.", { thread, messages: { type: "integer", minimum: 1, maximum: 100, description: "How many of the last messages, 20 unless said." } }, ["thread"]),
  reads("wait_for_thread", "Waits until a thread stops working, then gives its last answer. Use it after start_thread or send_to_thread instead of asking again and again.", {
    thread, timeoutSeconds: { type: "integer", minimum: 1, maximum: 1500, description: "300 unless said." },
  }, ["thread"]),
  writes("start_thread", "Starts another thread with its own Claude. It sees only `prompt`: say everything it needs. It counts against the number of threads you may start.", {
    prompt: text("The task, in full."), project, model, permissions, title: text("Short name shown to the person."),
    workspace: { type: "string", enum: ["same", "checkout", "worktree", "pull-request"], description: "same: this thread's folder (its own project only). checkout: the project's main folder. worktree: a new branch in a folder of its own, for work that changes files. pull-request: the branch of pull request `number`. Without it: same, or in another project its usual place." },
    branch: name("worktree: the new branch."), base: name("worktree: what the branch starts from."), number: { ...number, description: "pull-request: its number." },
  }, ["prompt"]),
  writes("send_to_thread", "Sends a message to another thread. It waits its turn while that thread works.", { thread, message: text("What to say.") }, ["thread", "message"]),
  writes("settle_thread", "Puts away a thread whose work is over. The person can bring it back.", { thread }, ["thread"]),
  reads("list_pull_requests", "Open pull requests of a project.", { project }),
  reads("read_pull_request", "A pull request: description, checks, comments and reviews.", { project, number, diff: { type: "boolean", description: "Also what it changes." } }, ["number"]),
  writes("open_pull_request", "Pushes this thread's branch and opens its pull request.", { title: text("Its title."), body: text("Its description, in Markdown."), draft: { type: "boolean", description: "Opened as a draft." }, base: name("The branch to merge into, the default one unless said.") }, ["title", "body"]),
  writes("comment_pull_request", "Writes a comment on a pull request, under the person's name.", { project, number, body: text("The comment, in Markdown.") }, ["number", "body"]),
  reads("list_issues", "Open issues of a project.", { project }),
  reads("read_issue", "An issue: description and comments.", { project, number }, ["number"]),
  writes("create_issue", "Creates an issue, under the person's name.", { project, title: text("Its title."), body: text("Its description, in Markdown.") }, ["title"]),
  writes("schedule_task", "Starts a new thread with this prompt at set times. The person sees the task and can stop it.", {
    title: text("Its name."), prompt: text("The task, in full: the thread sees nothing else."), project, model, permissions,
    timing: { type: "object", description: "{ kind: \"once\", at: ISO date } or { kind: \"interval\", everyMinutes } or { kind: \"cron\", expressions: [\"0 9 * * 1-5\"] }, in this Mac's time." },
    workspace: { type: "string", enum: ["checkout", "worktree"], description: "checkout unless said." },
  }, ["title", "prompt", "timing"]),
];

const byName = new Map(definitions.map((definition) => [definition.name, definition]));

export const readingTools = definitions.filter(({ writes }) => !writes).map(({ name }) => toolName(name));

const TYPES = {
  string: (value) => typeof value === "string" && value.trim() !== "", boolean: (value) => typeof value === "boolean",
  integer: Number.isInteger, object: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
};

function fits(value, { type, enum: allowed, minimum = -Infinity, maximum = Infinity, pattern }) {
  return TYPES[type](value) && (!allowed || allowed.includes(value)) && (type !== "integer" || (value >= minimum && value <= maximum)) && (!pattern || new RegExp(pattern).test(value));
}

/** The definition of a tool whose input is as it says; throws with the field that is not. */
export function checkedCall(name, input) {
  const definition = byName.get(name);
  if (!definition) throw new Error(`Outil inconnu : ${name}`);
  if (!TYPES.object(input)) throw new Error("Paramètres illisibles");
  for (const field of definition.required) if (input[field] === undefined) throw new Error(`Il manque ${field}`);
  for (const [field, value] of Object.entries(input)) {
    const expected = Object.hasOwn(definition.properties, field) ? definition.properties[field] : null;
    if (!expected) throw new Error(`Paramètre inconnu : ${field}`);
    if (!fits(value, expected)) throw new Error(`Valeur refusée pour ${field}`);
  }
  return definition;
}
