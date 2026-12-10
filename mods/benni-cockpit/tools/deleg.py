"""deleg: an agent's way to run a build or test command on another Herdr machine through the benni
Cockpit, run as `python3 -I <this file> <command>`.

  create --on <machine> [--] <command...>   queue the command for <machine>; prints the id
  status [<id>]                              one delegation, or every delegation of this terminal
  result <id>                                the end of its output (exit 3 while it has not ended)
  cancel <id>                                ask the Cockpit to stop it

It never writes benni/delegations.json: `create` drops <appdir>/benni/cockpit/deleg/requests/<id>.json
and `cancel` drops <appdir>/benni/cockpit/deleg/cancel/<id>; the Cockpit's worker alone keeps the
file. The command runs from the same branch, pushed, in a worktree on the target. Standard library only.
"""

import datetime
import json
import os
import re
import secrets
import shlex
import subprocess
import sys

SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
DELEGATION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
GIT_TIMEOUT_SECONDS = 10
WRAPPERS = {"env", "exec", "command", "nohup", "time", "nice", "sudo", "xargs", "timeout", "npx", "pnpx", "bunx"}
SHELLS = {"sh", "bash", "zsh", "fish", "dash", "ksh"}
OPERATOR_CHARS = set("();&|<>")
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
STATUS_WORDS = {"queued": "en file", "running": "en cours", "cancelled": "annulée"}

NOT_PUSHED = "Pousse la branche avant de déléguer."
CHAIN = "Refusé : une délégation ne peut pas en demander une autre."
CLAUDE = "Refusé : une délégation lance une commande de build ou de test, jamais un agent Claude."


class Refused(Exception):
    pass


def app_folder():
    app_dir = os.environ.get("HERDR_APP_HOME") or os.path.join(os.path.expanduser("~"), ".config", "herdr-app")
    return os.path.abspath(app_dir)


def deleg_folder(name):
    return os.path.join(app_folder(), "benni", "cockpit", "deleg", name)


def write_atomically(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as file:
        file.write(text)
    os.replace(temporary, path)


def is_operator(token):
    return token != "" and all(char in OPERATOR_CHARS for char in token)


def is_claude(program):
    name = os.path.basename(program)
    return name == "claude" or "@anthropic-ai/claude-code" in program


def runs_claude(line, depth=0):
    """Whether any simple command of the shell line `line` starts Claude, through wrappers and sh -c."""
    lexer = shlex.shlex(line, posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    try:
        tokens = list(lexer)
    except ValueError as error:
        raise Refused(f"Commande illisible : {error}.")
    at_start = True
    index = 0
    while index < len(tokens):
        token = tokens[index]
        index += 1
        if is_operator(token):
            at_start = True
            continue
        if not at_start:
            continue
        if ASSIGNMENT.match(token) or token.startswith("-"):
            continue
        name = os.path.basename(token)
        if is_claude(token):
            return True
        if name in WRAPPERS:
            if name == "timeout" and index < len(tokens) and re.fullmatch(r"[0-9.]+[smhd]?", tokens[index]):
                index += 1
            continue
        if name in SHELLS and depth < 3:
            for position in range(index, len(tokens) - 1):
                if is_operator(tokens[position]):
                    break
                if re.fullmatch(r"-[a-z]*c[a-z]*", tokens[position]):
                    if runs_claude(tokens[position + 1], depth + 1):
                        return True
                    break
        at_start = False
    return False


def git(*args):
    result = subprocess.run(
        ["git", *args],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=GIT_TIMEOUT_SECONDS,
        check=False,
    )
    return result.returncode, result.stdout.strip()


def checkout_facts():
    """{repo, branch, upstream, prefix} of the checkout here; Refused when it can't be delegated."""
    code, top = git("rev-parse", "--show-toplevel")
    if code != 0:
        raise Refused("Pas de dépôt git ici : deleg se lance depuis le dossier de travail de la branche.")
    code, branch = git("symbolic-ref", "--short", "-q", "HEAD")
    if code != 0 or not branch:
        raise Refused("HEAD détaché : place-toi sur une branche poussée.")
    code, upstream = git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    if code != 0 or not upstream:
        raise Refused(NOT_PUSHED)
    code, ahead = git("rev-list", "--count", "@{u}..HEAD")
    if code != 0 or ahead != "0":
        raise Refused(NOT_PUSHED)
    _, remote = git("config", f"branch.{branch}.remote")
    remote = remote or upstream.split("/", 1)[0]
    _, common = git("rev-parse", "--path-format=absolute", "--git-common-dir")
    repo = os.path.dirname(common) if os.path.basename(common) == ".git" else common
    _, prefix = git("rev-parse", "--show-prefix")
    _, changes = git("status", "--porcelain")
    if changes:
        print("Attention : les changements non commités ne partent pas, seule la branche poussée est utilisée.", file=sys.stderr)
    return {
        "repo": repo or top,
        "branch": branch,
        "upstream": {"remote": remote, "branch": upstream[len(remote) + 1:] if upstream.startswith(f"{remote}/") else branch},
        "prefix": prefix,
    }


def session_of(terminal):
    try:
        with open(os.path.join(app_folder(), "benni", "cockpit", "terminals", f"{terminal}.json"), encoding="utf-8") as file:
            session = json.load(file).get("sessionId")
    except (OSError, ValueError, AttributeError):
        return None
    return session if isinstance(session, str) else None


def create(args):
    if os.environ.get("COCKPIT_DELEGATION"):
        raise Refused(CHAIN)
    terminal = os.environ.get("HC_TERMINAL_ID", "")
    if not SAFE_ID.fullmatch(terminal):
        raise Refused("deleg se lance depuis un terminal Herdr (HC_TERMINAL_ID manque).")
    if len(args) < 2 or args[0] != "--on" or not args[1].strip():
        raise Refused("Usage : deleg create --on <machine> -- <commande>")
    machine = args[1].strip()
    words = args[2:]
    if words[:1] == ["--"]:
        words = words[1:]
    command = words[0] if len(words) == 1 else shlex.join(words)
    if not command.strip():
        raise Refused("Il manque la commande à lancer : deleg create --on <machine> -- <commande>")
    if runs_claude(command):
        raise Refused(CLAUDE)
    facts = checkout_facts()
    delegation_id = secrets.token_hex(4)
    request = {
        "id": delegation_id,
        "from": {"session": session_of(terminal), "terminal": terminal},
        "machine": machine,
        "folder": os.getcwd(),
        "command": command,
        "createdAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        **facts,
    }
    write_atomically(os.path.join(deleg_folder("requests"), f"{delegation_id}.json"), json.dumps(request, ensure_ascii=False, indent=2) + "\n")
    print(delegation_id)
    print(f"Délégation {delegation_id} en file pour {machine}. Le résultat sera tapé dans ce terminal.", file=sys.stderr)


def delegations():
    try:
        with open(os.path.join(app_folder(), "benni", "delegations.json"), encoding="utf-8") as file:
            listed = json.load(file).get("delegations")
    except (OSError, ValueError, AttributeError):
        return []
    return [entry for entry in listed if isinstance(entry, dict)] if isinstance(listed, list) else []


def pending_request(delegation_id):
    folder = deleg_folder("requests")
    try:
        names = os.listdir(folder)
    except OSError:
        return None
    for name in names:
        if name == f"{delegation_id}.json" or name.startswith(f"{delegation_id}.json.taking-"):
            try:
                with open(os.path.join(folder, name), encoding="utf-8") as file:
                    request = json.load(file)
            except (OSError, ValueError):
                request = {}
            return {**request, "id": delegation_id, "status": "queued"}
    return None


def find(delegation_id):
    if not DELEGATION_ID.fullmatch(delegation_id or ""):
        return None
    for entry in delegations():
        if entry.get("id") == delegation_id:
            return entry
    return pending_request(delegation_id)


def status_word(entry):
    status = entry.get("status")
    if status == "done":
        return "réussie (code 0)"
    if status == "failed":
        code = entry.get("exitCode")
        return f"échouée (code {code})" if isinstance(code, int) else f"échouée : {entry.get('error') or 'raison inconnue'}"
    if status == "refused":
        return f"refusée : {entry.get('error') or 'raison inconnue'}"
    return STATUS_WORDS.get(status, str(status))


def status_line(entry):
    command = " ".join(str(entry.get("command", "")).split())
    return f"{entry.get('id')} · {status_word(entry)} · {entry.get('machine', '?')} · {command}"


def unknown(delegation_id):
    print(f"Délégation {delegation_id} inconnue.", file=sys.stderr)
    return 1


def status(args):
    if args:
        entry = find(args[0])
        if entry is None:
            return unknown(args[0])
        print(status_line(entry))
        return 0
    terminal = os.environ.get("HC_TERMINAL_ID")
    for entry in delegations():
        if terminal is None or (entry.get("from") or {}).get("terminal") == terminal:
            print(status_line(entry))
    return 0


def result(args):
    entry = find(args[0]) if args else None
    if entry is None:
        return unknown(args[0] if args else "")
    print(status_line(entry), file=sys.stderr)
    if entry.get("status") in ("queued", "running"):
        return 3
    sys.stdout.write(entry.get("output") or "")
    return 0


def cancel(args):
    entry = find(args[0]) if args else None
    if entry is None:
        return unknown(args[0] if args else "")
    if entry.get("status") not in ("queued", "running"):
        print(f"Délégation {entry['id']} déjà terminée : {status_word(entry)}.")
        return 0
    write_atomically(os.path.join(deleg_folder("cancel"), entry["id"]), "")
    print(f"Annulation demandée pour {entry['id']}.")
    return 0


def main(argv):
    if not argv:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    command, args = argv[0], argv[1:]
    try:
        if command == "create":
            create(args)
            return 0
        if command == "status":
            return status(args)
        if command == "result":
            return result(args)
        if command == "cancel":
            return cancel(args)
    except Refused as refusal:
        print(str(refusal), file=sys.stderr)
        return 2
    print(f"Commande inconnue : {command}. Commandes : create, status, result, cancel.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
