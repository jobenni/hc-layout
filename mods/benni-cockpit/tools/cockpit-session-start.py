"""Claude Code SessionStart hook of the benni Cockpit (Herdr), run as `python3 -I <this file>`.

In a Herdr terminal (HC_TERMINAL_ID set) it binds the terminal to the Claude session in
<appdir>/benni/cockpit/terminals/<terminal>.json, labels the terminal `session=<id>` through `hc`
when it can, and prints the contract with this session's absolute paths (deleg included): Claude Code adds a
hook's plain stdout to the conversation. Anywhere else, or on any doubt, it prints nothing.
It always exits 0, so it never keeps a session from starting. Standard library only.
"""

import datetime
import json
import os
import re
import subprocess
import sys

SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
CONTRACT_FOLDERS = ("titles", "steps", "reports", "asks", "inbox", "terminals")
HC_TIMEOUT_SECONDS = 2


def is_safe_id(value):
    return isinstance(value, str) and SAFE_ID.fullmatch(value) is not None


def contract_text(folder, session):
    return (
        "[Cockpit benni] Ce terminal Herdr est suivi par le Cockpit de Johan. "
        "Tiens ces fichiers à jour, avec tes outils d'écriture habituels :\n"
        f"- Titre : {folder}/titles/{session}.md : une ligne de 70 caractères au plus, "
        "écrite avant tout le reste, réécrite si le sujet change.\n"
        f"- Étapes : {folder}/steps/{session}.md : une checklist « - [ ] étape » et « - [x] étape », "
        "cochée au fil du travail.\n"
        f"- Compte rendu : {folder}/reports/{session}.md : cinq lignes au plus, "
        "réécrit à chaque fin de tour ou quand tu es bloqué.\n"
        f"- Question : {folder}/asks/{session}.md : quand tu as besoin de Johan, "
        "écris-y ta question puis termine ton tour. Efface ce fichier dès qu'il a répondu.\n"
        "- Tâches : pour proposer une idée ou une tâche sans interrompre Johan, ajoute une ligne "
        f"« idée : <titre> » ou « à faire : <titre> » à {folder}/inbox/{session}.md.\n"
        "- Délégation : pour lancer une commande de build ou de test sur une autre machine Herdr, pousse ta branche "
        f"puis lance « python3 -I {os.path.join(os.path.dirname(folder), 'bin', 'deleg.py')} create --on <machine> -- <commande> », "
        "qui affiche l'identifiant de la délégation. Le résultat sera tapé dans ce terminal une fois la commande finie ; "
        "« status <id> », « result <id> » et « cancel <id> » avec le même outil. Deux délégations tournent au plus à la fois ; "
        "jamais Claude sur l'autre machine, jamais de délégation depuis une délégation.\n"
        "Ne parle pas de ces fichiers dans tes réponses.\n"
    )


def read_hook_input():
    try:
        hook_input = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    return hook_input if isinstance(hook_input, dict) else None


def write_binding(folder, terminal, binding):
    path = os.path.join(folder, "terminals", f"{terminal}.json")
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as file:
        json.dump(binding, file, ensure_ascii=False)
    os.replace(temporary, path)


def label_terminal(terminal, session):
    try:
        subprocess.run(
            ["hc", "label", terminal, f"session={session}"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=HC_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        pass


def main():
    terminal = os.environ.get("HC_TERMINAL_ID", "")
    if not is_safe_id(terminal):
        return
    hook_input = read_hook_input()
    if hook_input is None or "agent_id" in hook_input:
        return
    session = hook_input.get("session_id")
    if not is_safe_id(session):
        return

    app_dir = os.environ.get("HERDR_APP_HOME") or os.path.join(os.path.expanduser("~"), ".config", "herdr-app")
    folder = os.path.join(os.path.abspath(app_dir), "benni", "cockpit")
    source = hook_input.get("source")
    cwd = hook_input.get("cwd")
    binding = {
        "sessionId": session,
        "source": source if isinstance(source, str) else None,
        "cwd": cwd if isinstance(cwd, str) else os.getcwd(),
        "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    try:
        for name in CONTRACT_FOLDERS:
            os.makedirs(os.path.join(folder, name), exist_ok=True)
        write_binding(folder, terminal, binding)
    except OSError:
        pass
    label_terminal(terminal, session)
    sys.stdout.buffer.write(contract_text(folder, session).encode("utf-8"))
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
    sys.exit(0)
