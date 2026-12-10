import { test } from "node:test";
import assert from "node:assert/strict";
import { parseInbox, sessionOfInboxFile } from "../../mods/benni-cockpit/inbox.js";

test("« idée : x » and « à faire : y » lines give two proposals; other lines are ignored", () => {
  const text = "Voici mes idées\nidée : Badge Dock pour les questions\n\nà faire : Lire le mergeStatus ADO\nfait : rien\n";
  assert.deepEqual(parseInbox(text), [
    { status: "idea", title: "Badge Dock pour les questions" },
    { status: "todo", title: "Lire le mergeStatus ADO" },
  ]);
});

test("a list dash, capitals, a space missing or a non-breaking one, and decomposed accents are read alike", () => {
  const text = ["- Idée: Mode sombre", "* À FAIRE : Corriger le cast", "à faire : Nettoyer les routines", "idee : sans accent"].join("\r\n");
  assert.deepEqual(parseInbox(text).map((p) => p.status), ["idea", "todo", "todo", "idea"]);
  assert.equal(parseInbox(text)[0].title, "Mode sombre");
});

test("an empty title is no proposal and a long one is cut to 70 characters", () => {
  assert.deepEqual(parseInbox("idée :   \nà faire :"), []);
  const [proposal] = parseInbox(`idée : ${"x".repeat(100)}`);
  assert.equal([...proposal.title].length, 70);
  assert.ok(proposal.title.endsWith("…"));
});

test("an inbox file's session is its name before .md, also once claimed", () => {
  assert.equal(sessionOfInboxFile("/a/benni/cockpit/inbox/c3debd8a-59fb.md.taking-1765375200"), "c3debd8a-59fb");
  assert.equal(sessionOfInboxFile("/a/benni/cockpit/inbox/s1.md"), "s1");
  assert.equal(sessionOfInboxFile("/a/inbox/.cache.md"), null);
});
