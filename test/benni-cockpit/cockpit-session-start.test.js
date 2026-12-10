// The SessionStart hook spawned as Claude Code runs it (`python3 -I <script>`, the hook input on
// stdin), with an environment built from scratch: a temp app folder, a temp HOME, a fake terminal
// id and a stub `hc` that only logs its arguments, so no test ever reaches a real terminal.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../../mods/benni-cockpit/tools/cockpit-session-start.py", import.meta.url));
const PYTHON = execFileSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).trim();
const FAKE_TERMINAL = "cockpit-test-0000";
const SESSION = "c3debd8a-59fb-459c-a2a4-e3e2390948cc";

function sandbox({ withHc = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "cockpit-hook-"));
  const appDir = join(root, "herdr-app");
  const home = join(root, "home");
  const bin = join(root, "bin");
  mkdirSync(home);
  mkdirSync(bin);
  const hcLog = join(root, "hc.log");
  if (withHc) {
    writeFileSync(join(bin, "hc"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${hcLog}'\n`);
    chmodSync(join(bin, "hc"), 0o755);
  }
  return { root, appDir, home, bin, hcLog };
}

function runHook(box, { input, terminal = FAKE_TERMINAL, locale } = {}) {
  const env = { PATH: `${box.bin}:/usr/bin:/bin`, HOME: box.home, HERDR_APP_HOME: box.appDir };
  if (terminal !== null) env.HC_TERMINAL_ID = terminal;
  if (locale) env.LC_ALL = locale;
  return spawnSync(PYTHON, ["-I", SCRIPT], { input, env, encoding: "utf8", timeout: 10000 });
}

const startInput = (fields = {}) =>
  JSON.stringify({ hook_event_name: "SessionStart", session_id: SESSION, source: "startup", cwd: "/Users/johan/Code/hc-layout", ...fields });

const contractText = (D, S) =>
  `[Cockpit benni] Ce terminal Herdr est suivi par le Cockpit de Johan. Tiens ces fichiers à jour, avec tes outils d'écriture habituels :
- Titre : ${D}/titles/${S}.md : une ligne de 70 caractères au plus, écrite avant tout le reste, réécrite si le sujet change.
- Étapes : ${D}/steps/${S}.md : une checklist « - [ ] étape » et « - [x] étape », cochée au fil du travail.
- Compte rendu : ${D}/reports/${S}.md : cinq lignes au plus, réécrit à chaque fin de tour ou quand tu es bloqué.
- Question : ${D}/asks/${S}.md : quand tu as besoin de Johan, écris-y ta question puis termine ton tour. Efface ce fichier dès qu'il a répondu.
- Tâches : pour proposer une idée ou une tâche sans interrompre Johan, ajoute une ligne « idée : <titre> » ou « à faire : <titre> » à ${D}/inbox/${S}.md.
- Délégation : pour lancer une commande de build ou de test sur une autre machine Herdr, pousse ta branche puis lance « python3 -I ${dirname(D)}/bin/deleg.py create --on <machine> -- <commande> », qui affiche l'identifiant de la délégation. Le résultat sera tapé dans ce terminal une fois la commande finie ; « status <id> », « result <id> » et « cancel <id> » avec le même outil. Deux délégations tournent au plus à la fois ; jamais Claude sur l'autre machine, jamais de délégation depuis une délégation.
Ne parle pas de ces fichiers dans tes réponses.
`;

function assertSilent(box, result) {
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(existsSync(box.appDir), false, "nothing is written");
  assert.equal(existsSync(box.hcLog), false, "hc is not called");
}

test("without HC_TERMINAL_ID the hook prints nothing and writes nothing", () => {
  const box = sandbox();
  assertSilent(box, runHook(box, { input: startInput(), terminal: null }));
});

test("in a Herdr terminal the hook prints the contract with this session's absolute paths", () => {
  const box = sandbox();
  const result = runHook(box, { input: startInput() });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, contractText(join(box.appDir, "benni", "cockpit"), SESSION));
});

test("in a Herdr terminal the hook binds the terminal to the session and labels it", () => {
  const box = sandbox();
  runHook(box, { input: startInput({ source: "clear" }) });
  const binding = JSON.parse(readFileSync(join(box.appDir, "benni", "cockpit", "terminals", `${FAKE_TERMINAL}.json`), "utf8"));
  assert.equal(binding.sessionId, SESSION);
  assert.equal(binding.source, "clear");
  assert.equal(binding.cwd, "/Users/johan/Code/hc-layout");
  assert.match(binding.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(readFileSync(box.hcLog, "utf8"), `label ${FAKE_TERMINAL} session=${SESSION}\n`);
});

test("in a Herdr terminal the hook makes the inbox folder the agent proposes tasks in", () => {
  const box = sandbox();
  runHook(box, { input: startInput() });
  assert.ok(statSync(join(box.appDir, "benni", "cockpit", "inbox")).isDirectory());
});

test("the contract text is UTF-8 even under the C locale", () => {
  const box = sandbox();
  const result = runHook(box, { input: startInput(), locale: "C" });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Étapes : .*cochée au fil du travail/s);
});

test("invalid input, a missing or unsafe session id, a sub-agent or an unsafe terminal id print nothing", () => {
  const cases = [
    { input: "{not json" },
    { input: "" },
    { input: JSON.stringify(["SessionStart"]) },
    { input: startInput({ session_id: undefined }) },
    { input: startInput({ session_id: "../../../etc/passwd" }) },
    { input: startInput({ session_id: 42 }) },
    { input: startInput({ agent_id: "a1b2" }) },
    { input: startInput(), terminal: "../t1" },
    { input: startInput(), terminal: "" },
  ];
  for (const options of cases) {
    const box = sandbox();
    assertSilent(box, runHook(box, options));
  }
});

test("the hook exits 0 and still prints the contract when hc is not on PATH", () => {
  const box = sandbox({ withHc: false });
  const result = runHook(box, { input: startInput() });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, contractText(join(box.appDir, "benni", "cockpit"), SESSION));
  assert.ok(existsSync(join(box.appDir, "benni", "cockpit", "terminals", `${FAKE_TERMINAL}.json`)));
});

test("the hook exits 0 when hc label fails", () => {
  const box = sandbox({ withHc: false });
  writeFileSync(join(box.bin, "hc"), "#!/bin/sh\necho 'no such terminal' >&2\nexit 3\n");
  chmodSync(join(box.bin, "hc"), 0o755);
  const result = runHook(box, { input: startInput() });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, contractText(join(box.appDir, "benni", "cockpit"), SESSION));
});
