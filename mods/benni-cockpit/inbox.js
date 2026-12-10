// What an agent proposes in its inbox (<appdir>/benni/cockpit/inbox/<sessionId>.md): one line per
// proposal, « idée : <titre> » or « à faire : <titre> ». The worker imports them into tasks.json;
// agents never write that file. Text in, values out.

import { readTitle, isSafeId } from "./contract.js";

const PROPOSAL = /^\s*(?:[-*]\s+)?(idee|a faire)\s*:\s*(.*)$/;
const STATUS_OF = { idee: "idea", "a faire": "todo" };

// Lower case without accents, non-breaking spaces as spaces: « À FAIRE » and « à faire » match alike.
const plain = (line) => line.normalize("NFD").replace(/\p{M}/gu, "").replace(/[  ]/g, " ").toLowerCase();

/** The proposals of an inbox file: [{ status: "idea" | "todo", title }], other lines ignored. */
export function parseInbox(text) {
  const proposals = [];
  for (const line of (text ?? "").split(/\r?\n/)) {
    const match = PROPOSAL.exec(plain(line));
    if (!match) continue;
    const original = line.normalize("NFC");
    const title = readTitle(original.slice(original.indexOf(":") + 1));
    if (title) proposals.push({ status: STATUS_OF[match[1]], title });
  }
  return proposals;
}

/** The session an inbox file belongs to, from its name (`<id>.md`, or `<id>.md.taking-<s>` once claimed). */
export function sessionOfInboxFile(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const match = /^(.+)\.md(?:\.taking-\d+)?$/.exec(name);
  return match && isSafeId(match[1]) ? match[1] : null;
}
