#!/usr/bin/env bash
# Installe les layouts Benni et T3 Code et leurs mods dans Herdr, et montre Benni si aucun des deux n'est affiché.
#   ./install.sh                 depuis un clone du dépôt
#   HERDR_APP_HOME=... ./install.sh   pour viser un autre dossier Herdr
set -euo pipefail

REPO_URL="https://github.com/jobenni/hc-layout.git"
DEFAULT_LAYOUT="benni"
LAYOUTS=(benni t3-code)
THEMES=(t3-code t3-code-light)
T3_KEYS_SECTION="layout:t3-code"
MODS=(benni-pane benni-spaces benni-settings benni-toast tabs-graph gh-issues git-graph claude-workflow benni-routines benni-wsl benni-cockpit benni-code)

APP_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
BACKUP_DIR="$APP_HOME/backups/hc-layout-$(date +%Y%m%d-%H%M%S)"

say()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m  %s\n' "$*" >&2; }
die()  { printf '\033[1;31mxx\033[0m  %s\n' "$*" >&2; exit 1; }

find_source_dir() {
  local script_dir
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
  if [[ -n "$script_dir" && -f "$script_dir/layouts/$DEFAULT_LAYOUT.json" ]]; then
    echo "$script_dir"
    return
  fi
  command -v git >/dev/null || die "git est requis pour récupérer le dépôt"
  local clone_dir
  clone_dir="$(mktemp -d)"
  say "Clonage de $REPO_URL" >&2
  git clone --depth 1 --quiet "$REPO_URL" "$clone_dir" || die "clonage impossible"
  echo "$clone_dir"
}

check_prerequisites() {
  command -v herdr-app >/dev/null || warn "herdr-app introuvable dans le PATH : installe Herdr d'abord"
  command -v gh >/dev/null || warn "gh introuvable : les panneaux Issues et les cartes PR ne marcheront pas"
  if command -v gh >/dev/null && ! gh auth status >/dev/null 2>&1; then
    warn "gh n'est pas connecté : lance 'gh auth login'"
  fi
}

backup_if_different() {
  local source="$1" target="$2" relative="$3"
  [[ -e "$target" ]] || return 0
  diff -rq -x 'gpui-kit.d.ts' -x 'types' -x '.images' "$source" "$target" >/dev/null 2>&1 && return 0
  mkdir -p "$BACKUP_DIR/$(dirname "$relative")"
  cp -R "$target" "$BACKUP_DIR/$relative"
  say "Sauvegarde de $relative dans $BACKUP_DIR"
}

install_mod() {
  local source_dir="$1" mod="$2"
  local source="$source_dir/mods/$mod" target="$APP_HOME/mods/$mod"
  [[ -d "$source" ]] || die "mod absent du dépôt : $mod"
  backup_if_different "$source" "$target" "mods/$mod"
  rm -rf "$target"
  mkdir -p "$APP_HOME/mods"
  cp -R "$source" "$target"
  rm -f "$target/gpui-kit.d.ts"
  if command -v herdr-app >/dev/null; then
    herdr-app check "$target" >/dev/null 2>&1 || warn "herdr-app check signale un problème sur $mod"
  fi
  say "Mod $mod installé"
}

install_file() {
  local source="$1/$2" target="$APP_HOME/$2"
  backup_if_different "$source" "$target" "$2"
  mkdir -p "$(dirname "$target")"
  cp "$source" "$target"
  say "$2 installé"
}

merged_keys() {
  local theirs="$1" ours="$2"
  if command -v jq >/dev/null; then
    jq --slurpfile ours "$ours" '. + $ours[0]' "$theirs"
  else
    python3 -I - "$theirs" "$ours" <<'PY'
import json, sys
with open(sys.argv[1]) as theirs, open(sys.argv[2]) as ours:
    print(json.dumps({**json.load(theirs), **json.load(ours)}, indent=2))
PY
  fi
}

# Une section déjà là appartient à la personne, qui a pu y changer ou couper des touches : elle reste telle quelle.
install_t3_keys() {
  local ours="$1/keys-t3-code.json" target="$APP_HOME/keys.json" merged
  if [[ ! -f "$target" ]]; then
    warn "pas de keys.json : lance Herdr, puis relance l'installation pour avoir les raccourcis de T3 Code"
    return
  fi
  grep -qF "\"$T3_KEYS_SECTION\"" "$target" && return
  if ! merged="$(merged_keys "$target" "$ours" 2>/dev/null)" || [[ -z "$merged" ]]; then
    warn "raccourcis de T3 Code non ajoutés : keys.json est illisible, ou ni jq ni python3 ne sont installés"
    return
  fi
  mkdir -p "$BACKUP_DIR"
  cp "$target" "$BACKUP_DIR/keys.json"
  printf '%s\n' "$merged" >"$target.new"
  mv "$target.new" "$target"
  say "Raccourcis de T3 Code ajoutés à keys.json"
}

set_layout_in_shared_json() {
  local shared="$APP_HOME/shared.json"
  [[ -f "$shared" ]] || echo '{}' >"$shared"
  if command -v jq >/dev/null; then
    local tmp
    tmp="$(mktemp)"
    jq --arg name "$DEFAULT_LAYOUT" '.layout = $name' "$shared" >"$tmp" && mv "$tmp" "$shared"
  elif command -v python3 >/dev/null; then
    python3 -I - "$shared" "$DEFAULT_LAYOUT" <<'PY'
import json, sys
path, name = sys.argv[1], sys.argv[2]
with open(path) as f:
    data = json.load(f)
data["layout"] = name
with open(path, "w") as f:
    json.dump(data, f)
PY
  else
    warn "ni jq ni python3 : choisis le layout « $DEFAULT_LAYOUT » à la main dans Herdr"
    return
  fi
  say "Layout $DEFAULT_LAYOUT choisi pour le prochain lancement de Herdr"
}

record_installed_commit() {
  local source_dir="$1" commit
  commit="$(git -C "$source_dir" rev-parse HEAD 2>/dev/null || true)"
  printf '{"repo":"%s","commit":"%s","installed_at":"%s"}\n' "$REPO_URL" "$commit" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$APP_HOME/hc-layout.json"
}

shown_layout() {
  local shared="$APP_HOME/shared.json"
  [[ -f "$shared" ]] || return 0
  if command -v jq >/dev/null; then
    jq -r '.layout // empty' "$shared" 2>/dev/null || true
  elif command -v python3 >/dev/null; then
    python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get("layout") or "")' "$shared" 2>/dev/null || true
  fi
}

# Une mise à jour lancée depuis T3 Code doit y rester.
activate_layout() {
  local shown layout
  shown="$(shown_layout)"
  for layout in "${LAYOUTS[@]}"; do
    if [[ "$layout" == "$shown" ]]; then
      say "Layout $shown gardé"
      return
    fi
  done
  if command -v herdr-app >/dev/null && herdr-app do layout.switch --name "$DEFAULT_LAYOUT" >/dev/null 2>&1; then
    say "Layout $DEFAULT_LAYOUT affiché dans la fenêtre ouverte"
  else
    set_layout_in_shared_json
  fi
}

main() {
  check_prerequisites
  local source_dir
  source_dir="$(find_source_dir)"
  say "Installation depuis $source_dir vers $APP_HOME"
  for mod in "${MODS[@]}"; do
    install_mod "$source_dir" "$mod"
  done
  local name
  for name in "${THEMES[@]}"; do install_file "$source_dir" "themes/$name.json"; done
  for name in "${LAYOUTS[@]}"; do install_file "$source_dir" "layouts/$name.json"; done
  install_t3_keys "$source_dir"
  record_installed_commit "$source_dir"
  activate_layout
  say "Terminé."
}

main "$@"
