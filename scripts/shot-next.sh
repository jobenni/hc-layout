#!/usr/bin/env bash
# Copie benni-code dans le Herdr ouvert, y montre t3-code le temps d'une ou plusieurs captures, puis remet le layout d'avant.
#   scripts/shot-next.sh <capture.png> [vue…]
# Une vue est une suite d'étapes jointes par « + » ; plusieurs vues donnent capture-1.png, capture-2.png…
#   page:<id>   panel:<id>   hide:<nœud>   show:<nœud>   size:<nœud>=<px>
#   thread:<id>   cmd:<commande de benni-code>   do:<commande Herdr>=<arguments JSON>   wait:<secondes>
#   frame:<secondes>   dessine une image puis attend : une fenêtre couverte ne dessine rien d'elle-même, ni tailles ni défilement
#   rpc:<méthode>=<paramètres JSON>   (moteur d'essai seulement)
# BENNI_ENGINE_HOME=<dossier> : montre un moteur d'essai dans un layout à part, t3-code-essai, effacé à la fin.
# APPEARANCE=light|dark : impose cette apparence (essai seulement).   SPARE=<px> : un bloc vide prend cette largeur à droite, comme si la fenêtre était plus étroite (essai seulement).
#   SETTLE_SECONDS : pause avant chaque capture.   LOCK_SECONDS : attente au plus quand un autre essai tient la fenêtre.
set -euo pipefail

OUTPUT="${1:?chemin de la capture}"
shift
[[ $# -eq 0 ]] && set -- ""
REPO="$(cd "$(dirname "$0")/.." && pwd)"
APP_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
LOCK="${TMPDIR:-/tmp}/t3-code-shot.lock"
SETTLE_SECONDS="${SETTLE_SECONDS:-3}"
LOCK_SECONDS="${LOCK_SECONDS:-50}"
TRIAL="${BENNI_ENGINE_HOME:-}"
LAYOUT="t3-code${TRIAL:+-essai}"

SHOWN=""
PREVIOUS=""
for attempt in $(seq 1 "$LOCK_SECONDS"); do
  mkdir "$LOCK" 2>/dev/null && break
  [[ "$attempt" == "$LOCK_SECONDS" ]] && { echo "la fenêtre est prise par un autre essai ($LOCK)" >&2; exit 1; }
  sleep 1
done
restore() {
  # Une palette ou un dialogue ouvert pour une capture survivrait au changement de layout, au-dessus de celui de Johan.
  [[ -n "$SHOWN" ]] && for overlay in 1 2 3; do herdr-app do overlay.close >/dev/null 2>&1 || break; done
  [[ -n "$PREVIOUS" ]] && { herdr-app do layout.switch --name "$PREVIOUS" >/dev/null 2>&1 || true; }
  [[ -n "$TRIAL" ]] && rm -f "$APP_HOME/layouts/$LAYOUT.json" "$APP_HOME/layouts/.state/$LAYOUT.json"
  rm -f "${TMPDIR:-/tmp}/t3-code-frame.png"
  rmdir "$LOCK"
}
trap restore EXIT
PREVIOUS="$(herdr-app status | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["layout"])')"
[[ "$PREVIOUS" == t3-code* ]] && PREVIOUS=benni

herdr-app check "$REPO/mods/benni-code" >/dev/null 2>&1 || herdr-app check "$REPO/mods/benni-code"
rsync -a --delete --exclude gpui-kit.d.ts --exclude .images "$REPO/mods/benni-code/" "$APP_HOME/mods/benni-code/"
cp "$REPO/themes/t3-code.json" "$REPO/themes/t3-code-light.json" "$APP_HOME/themes/"
python3 -I - "$REPO/layouts/t3-code.json" "$APP_HOME/layouts/$LAYOUT.json" "$TRIAL" "${APPEARANCE:-}" "${SPARE:-0}" <<'PY'
import json, shutil, sys
source, target, trial, appearance, spare = sys.argv[1:]
if not trial:
    shutil.copyfile(source, target)
    sys.exit()
layout = json.load(open(source))
if appearance:
    layout["theme"] = layout["theme"][appearance]
def aim(node):
    content = node.get("content", {})
    if content.get("mod") == "benni-code":
        content["props"]["engine"] = trial
    for child in node.get("children", []):
        aim(child)
if int(spare):
    layout["children"].append({"id": "vide", "type": "block", "size": {"px": int(spare)}, "content": {"mod": "benni-code", "props": {"role": "panel"}}})
aim(layout)
json.dump(layout, open(target, "w"))
PY
# Un essai laisse son thread dans les modules partagés du mod : un fichier touché les recharge.
touch "$APP_HOME/mods/benni-code/main.js"
# Herdr met un instant à voir un layout qui vient d'être écrit.
for try in $(seq 1 10); do
  answer="$(herdr-app do layout.switch --name "$LAYOUT")" && break
  [[ "$try" == 10 ]] && { echo "le layout $LAYOUT ne s'affiche pas : $answer" >&2; exit 1; }
  sleep 0.5
done
SHOWN=yes

# Sur une machine chargée, les écrans du mod mettent quelques secondes à écouter : une commande refusée est redemandée.
act() {
  local answer
  for try in $(seq 1 12); do
    answer="$(herdr-app do "$1" "${2:-{\}}" 2>&1)" && return
    sleep 1
  done
  echo "$1 : $answer" >&2
  return 1
}
step() {
  local kind="${1%%:*}" value="${1#*:}"
  case "$kind" in
    "") ;;
    page) act layout.select "{\"stack\":\"main-stack\",\"child\":\"$value\"}" ;;
    panel)
      act layout.select '{"stack":"main-stack","child":"threads"}'
      act layout.select "{\"stack\":\"panel-body\",\"child\":\"$value\"}"
      act layout.show '{"id":"panel"}' ;;
    hide|show) act "layout.$kind" "{\"id\":\"$value\"}" ;;
    size) act layout.resize "{\"id\":\"${value%%=*}\",\"px\":${value#*=}}" ;;
    thread) act "benni-code.open-thread-$value" ;;
    cmd) act "benni-code.$value" ;;
    do) act "${value%%=*}" "${value#*=}" ;;
    wait) sleep "$value" ;;
    frame) herdr-app shot "${TMPDIR:-/tmp}/t3-code-frame.png" >/dev/null; sleep "$value" ;;
    rpc)
      local key=()
      [[ -r "$TRIAL/engine-key" ]] && key=(-H "@$TRIAL/engine-key")
      [[ -n "$TRIAL" ]] && curl -sS --max-time 20 ${key[@]+"${key[@]}"} --unix-socket "$TRIAL/engine.sock" --data-binary "${value#*=}" "http://engine/rpc/${value%%=*}" ;;
    *) echo "étape inconnue : $1" >&2; return 1 ;;
  esac
}

count=0
sleep 1
for view in "$@"; do
  count=$((count + 1))
  IFS='+' read -ra steps <<< "$view"
  for one in "${steps[@]:-}"; do step "$one"; done
  sleep "$SETTLE_SECONDS"
  if [[ $# -gt 1 ]]; then herdr-app shot "${OUTPUT%.png}-$count.png"; else herdr-app shot "$OUTPUT"; fi
done
herdr-app status | python3 -I -c 'import json,sys; print("erreurs:", json.load(sys.stdin)["errors"])'
