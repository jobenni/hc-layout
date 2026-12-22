// How a tool call reads in the conversation: a verb, what it acted on, and the diff it made.

const base = (path) => String(path ?? "").split("/").pop();
const oneLine = (text, max = 200) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const DESCRIBERS = {
  Bash: (input) => ["Commande", input.command],
  Read: (input) => ["Lecture", input.file_path],
  Write: (input) => ["Écriture", input.file_path],
  Edit: (input) => ["Modification", input.file_path],
  MultiEdit: (input) => ["Modification", input.file_path],
  NotebookEdit: (input) => ["Modification", input.notebook_path],
  Grep: (input) => ["Recherche", input.path ? `${input.pattern} dans ${base(input.path)}` : input.pattern],
  Glob: (input) => ["Recherche de fichiers", input.pattern],
  WebSearch: (input) => ["Recherche web", input.query],
  WebFetch: (input) => ["Page web", input.url],
  Agent: (input) => ["Sous-agent", input.description],
  Task: (input) => ["Sous-agent", input.description],
  Skill: (input) => ["Skill", input.skill],
  ToolSearch: (input) => ["Recherche d'outils", input.query],
  AskUserQuestion: (input) => ["Question", input.questions?.[0]?.question],
  TodoWrite: () => ["Tâches", "liste mise à jour"],
  TaskCreate: (input) => ["Nouvelle tâche", input.subject],
  TaskUpdate: (input) => ["Tâche", `n° ${input.taskId} ${input.status ?? ""}`],
};

export function describeTool(tool, input = {}) {
  const describer = DESCRIBERS[tool];
  if (describer) {
    const [title, detail] = describer(input ?? {});
    return { title, detail: oneLine(detail) };
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (mcp) return { title: mcp[2].replaceAll("_", " "), detail: mcp[1].replace(/^claude_ai_/, "").replaceAll("_", " ") };
  return { title: tool, detail: oneLine(Object.values(input ?? {}).find((value) => typeof value === "string")) };
}

export function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((block) => (block.type === "text" ? block.text : block.type === "image" ? "[image]" : "")).filter(Boolean).join("\n");
}

function countSigns(hunks) {
  let added = 0;
  let removed = 0;
  for (const { lines } of hunks) for (const { sign } of lines) {
    if (sign === "+") added += 1;
    if (sign === "-") removed += 1;
  }
  return { added, removed };
}

const signed = (line) => ({ sign: line[0] === "+" || line[0] === "-" ? line[0] : " ", text: line.slice(1) });

export function diffOf(tool, input, result) {
  if (Array.isArray(result?.structuredPatch) && result.structuredPatch.length > 0) {
    const hunks = result.structuredPatch.map((hunk) => ({
      header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      lines: hunk.lines.map(signed),
    }));
    return { path: result.filePath ?? input?.file_path ?? "", ...countSigns(hunks), hunks };
  }
  const lines = (text, sign) => String(text ?? "").split("\n").map((text) => ({ sign, text }));
  if (tool === "Write" && typeof input?.content === "string") {
    const hunks = [{ header: "", lines: lines(input.content.replace(/\n$/, ""), "+") }];
    return { path: input.file_path, ...countSigns(hunks), hunks };
  }
  if (tool === "Edit" && typeof input?.old_string === "string") {
    const hunks = [{ header: "", lines: [...lines(input.old_string, "-"), ...lines(input.new_string, "+")] }];
    return { path: input.file_path, ...countSigns(hunks), hunks };
  }
  return null;
}
