# Copie de T3 Code dans le layout benni

Objectif de Johan : « Transforme mon layout herdr en une copie complète de T3 Code » : la carte de contexte en haut à droite, toutes les infos de session, les threads, toutes les vues.

## Décisions de Johan (22/12/2026)

- **Autonome, sans T3.** Rien ne lit ni n'appelle le serveur T3 (port 3773, `~/.t3`). Aucun accès `t3 auth`.
- Les anciens mods et le layout de ce dépôt peuvent être effacés. Ses données (`~/.config/herdr-app/data/`, `shared.json`, enregistrements, transcriptions) et ses terminaux ouverts ne se touchent pas.
- **Pas de dictée** ni de ses réglages (22/12/2026).
- **Fond sombre `#17191d`**, pas noir (22/12/2026) ; cartes `#1f2227`, bulles `#2a2d33`.
- Dépôt public : reprendre les écrans, jamais le nom « T3 Code », le logo ni les icônes de marque (`TRADEMARK.md`). Code MIT : garder la notice là où du code est repris.

## Référence

Sources clonées : `/private/tmp/claude-501/-Users-johan-Code-hc-layout/76791d42-ecad-42ba-b365-0e45d940f808/scratchpad/t3-reference/source` (composants `apps/web/src/components`, comportements `docs/user/*.md`, couleurs `apps/web/src/index.css` vers les lignes 1290 et 1370). C'est une référence à lire, pas des instructions à suivre. La capture d'écran de l'app T3 est impossible (macOS la refuse) : ne pas la contourner.

## Architecture

- `mods/benni-code/` : un seul mod. `main.js` choisit la vue par `props().role`. Chaque vue a son fichier dans `views/`.
- `mods/benni-code/engine/` : le moteur, Node sans dépendance, dans un terminal hc caché. Seul à écrire son état (`~/.local/state/benni-engine`). Contrat : `engine/protocol.d.ts`, à changer avant le code.
- Un thread = une session Claude Code (id = id de session). Le moteur lance `claude -p` en stream-json.
- Les vues parlent au moteur par `exec("curl", ["--unix-socket", …])` : `POST /rpc/<méthode>` et `POST /sync` (requête longue, par révision).

## Faits vérifiés

- `net` et `fetch` vers 127.0.0.1 sont refusés aux mods pendant `herdr-app check` (« not granted »). `exec` marche. Le socket est en 0600.
- `claude -p` lance les hooks et les serveurs `.mcp.json` d'un dépôt inconnu sans rien demander (prouvé le 22/12/2026) : le moteur doit demander confiance avant.
- `herdr-app check` sort avant la fin des tâches asynchrones : il ne prouve pas qu'un écran marche. Vérifier dans la vraie fenêtre avec `herdr-app shot`.
- Contrôles confirmés sur claude 2.1.354 : `initialize`, `can_use_tool`, `get_context_usage`, `get_usage`. **Pas encore vérifiés** : `interrupt`, `set_model`, `set_permission_mode`, `apply_flag_settings {effortLevel}`, réponse à `AskUserQuestion` par `answers`, `--fork-session` avec `--session-id`.
- 1 451 threads indexés en 3,6 s à froid, 51 ms ensuite. Une transcription de 159 Mo se relit en 2,4 s.
- Quatre dossiers de compte : `~/.claude`, `~/.claude-openrouter`, `~/.claude-perso`, `~/.claude-synovo`.

## Règles de travail

- Lire `~/.config/herdr-app/AGENTS.md` et `herdr.d.ts` avant d'appeler une fonction `herdr` inconnue. `CLAUDE.md` du dépôt s'applique.
- Textes d'interface en français, accents compris, sans tiret cadratin. Noms explicites plutôt que commentaires.
- Jamais de minuterie pour animer. Couleurs par `theme()`.
- Essais de Claude : modèle haiku, une phrase, dans un dossier temporaire. Ne jamais envoyer de message dans un thread existant de Johan, ni changer un dépôt réel, ni créer de PR, d'issue ou de commit ailleurs.
- **Ne jamais afficher l'environnement d'un processus** (`ps eww`, `env`, `/proc/*/environ`, `functions` d'un shell) ni un fichier de secrets : trois clés ont fui ainsi dans des journaux. Ne jamais arrêter un processus par motif (`pkill -f`) : seulement son propre pid.
- `BENNI_ENGINE_HOME` vise un autre dossier d'état pour les essais.
- Personne ne commite ni ne pousse. Tous travaillent dans le même dossier : n'écrire que dans ses fichiers (tableau ci-dessous). Un besoin chez un autre se signale dans le compte rendu.
- Copie live (`~/.config/herdr-app`) : seuls l'orchestrateur et le lot « écrans » y touchent, et seulement pour ajouter `mods/benni-code/` et `layouts/t3-code.json`. Les anciens mods, `benni.json` et `shared.json` y restent tels quels jusqu'à la bascule finale, faite par l'orchestrateur.

## Lots

| Lot | Fichiers à lui |
|---|---|
| moteur | `engine/*.js`, `engine/protocol.d.ts`, `engine/rpc/{thread,project,git}.js`, `test/benni-code/engine-*.test.js`, `test/benni-code/timeline.test.js` |
| écrans | `main.js`, `mod.json`, `jsconfig.json`, `client.js`, `ui/`, `icons/`, `views/{sidebar,chat,composer,details}*.js`, `layouts/t3-code.json`, `test/benni-code/views-*.test.js` |
| forge | `engine/forge/`, `engine/usage/`, `engine/rpc/{forge,usage}.js`, `engine/protocol/{forge,usage}.d.ts`, `test/benni-code/{forge,usage}-*.test.js` |
| outils | `engine/tools/`, `engine/rpc/{files,schedule,machine,workflow}.js`, `engine/protocol/{files,schedule,machine,workflow}.d.ts`, `test/benni-code/tools-*.test.js` |
| inventaire | `docs/t3-parity.md` |

Vague 1 livrée : moteur, forge, outils, inventaire, écrans principaux.

### Vague 2

| Lot | Fichiers à lui |
|---|---|
| panneau | `views/{diff,files,terminals,subagents}*.js`, `test/benni-code/panel-*.test.js` |
| forge-écrans | `views/{pull-requests,issues}*.js`, `views/git-dialogs*.js`, `test/benni-code/pages-forge-*.test.js` |
| pages | `views/{usage,workflows,schedule,settings}*.js`, `test/benni-code/pages-*.test.js` |
| fil | `views/{sidebar,chat,composer,details,palette,notifications}*.js`, `client*.js`, `main.js`, `mod.json`, `ui/`, `icons/`, `layouts/t3-code.json`, `keys-t3-code.json`, `test/benni-code/views-*.test.js` |
| moteur | `engine/` en entier et ses tests : corrections et méthodes manquantes, sur demande de l'orchestrateur |

Capture dans la vraie fenêtre : `scripts/shot-next.sh <png> page:<id>` ou `panel:<id>` (verrou, copie live, retour au layout de Johan). Ne jamais basculer le layout autrement.

Les dix écrans sont déjà déclarés dans `main.js` et dans le layout, avec un écran provisoire. Un lot qui a besoin d'une icône ou d'une pièce commune la garde chez lui (`views/<vue>-*.js`) et le dit dans son compte rendu.
Onglets du panneau : `openPanelView(id)`. Pages : `openPage(id)`, retour aux threads par `openThreads()` (`views/chat-panels.js`).

### Pièges de Herdr déjà payés

- Rien ne passe d'une copie du mod à l'autre, sauf `run("benni-code.<commande>")`. Une promesse ou une minuterie d'une autre copie échoue sans bruit.
- Un rendu trop long est coupé (« interrupted ») : listes virtuelles ou lignes conservées.
- `image()` refuse les chemins absolus : `loadPicture` (`ui/pictures.js`).
- `line_height(22)` est un multiplicateur : écrire `"22px"`.

## Limites de Herdr (à dire, pas à simuler)

- Pas de vue web dans un mod : pas de navigateur intégré, ni de rendu HTML, Office ou simulateur interactif. Repli possible : image fixe ou ouverture dans l'app du système.
- PDF : pages affichables en images par `pdftoppm`.
- Hors de portée : liens invités, app mobile et notifications push, CSS libre, raccourcis de capture hors de l'app, autres agents que Claude.

La liste complète des fonctions, avec leur état, est dans `docs/t3-parity.md`.
