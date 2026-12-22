# Parité avec la référence

Liste de contrôle de la copie. Chaque ligne est un comportement observable de la référence (clone `8dc4afb6` nommé dans [`t3-copy-plan.md`](t3-copy-plan.md)). Une ligne livrée passe à « fait » ; une ligne abandonnée garde sa raison. Aucune ne disparaît.

**Faisable** se juge pour un moteur Claude Code autonome dans Herdr : pas de vue web, pas d'accès direct au micro, pas de serveur de la référence.

- **oui** : le comportement complet est à portée du moteur et des vues natives.
- **partiel** : une version réduite, ou une version dont un point reste à prouver. La colonne suivante dit quoi.
- **non** : rien d'équivalent, avec la raison.

« À vérifier » ou « à prouver » signale un point qui n'a été ni testé ni trouvé dans une documentation.

**Sources** : `C/` = `apps/web/src/components/`, `U/` = `docs/user/`, `R#id` = la ligne `id` de `apps/web/src/components/settings/settingsSearch.ts`. Les autres chemins partent de la racine du clone.

**Lot** : les lots du plan. « Vague 2 » est suivi de la vue concernée.

## Barre latérale

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Liste des threads en sections Épinglés, Actifs, En cours, En veille, Rangés | `U/thread-sidebar.md` | oui | Liste virtuelle native, sections calculées depuis le sujet `shell` | moteur + écrans | fait : `views/sidebar-model.js` |
| Section En cours : les threads qui travaillent s'y replient et remontent en tête d'Actifs une fois finis | `U/thread-sidebar.md` | oui | Tri côté moteur, réglage pour la couper | moteur + écrans | fait : `views/sidebar-model.js` |
| Ligne de thread : icône du projet, nom du projet, heure ou statut, titre | `C/sidebar/SidebarThreadRow.tsx` | oui | `h_flex` et `v_flex`, trois lignes comme l'original | écrans | fait : `views/sidebar-row.js` |
| Statut en couleur : travaille, attend une approbation, attend une réponse, plan prêt, échec, limite atteinte | `C/ThreadStatusIndicators.tsx` | oui | `ThreadStatus` du protocole ; la limite atteinte manque au protocole | moteur + écrans | fait : `views/sidebar-model.js` |
| Point « non lu » quand un tour finit sans avoir été regardé | `C/ThreadStatusIndicators.tsx` | oui | Champ `unread` | moteur + écrans | fait : `views/sidebar-model.js` |
| Pastille de PR sur la ligne, avec état et checks | `C/ThreadStatusIndicators.tsx` | oui | Champ `pullRequest` | forge + écrans | fait : `views/sidebar-row.js` |
| Pastille des issues liées sur la ligne | `C/sidebar/SidebarThreadRow.tsx` | oui | Champ à ajouter au protocole | forge + écrans | fait : `views/sidebar-row.js` |
| Nombre de sous-agents en cours sur la ligne | `C/sidebar/SidebarThreadRow.tsx` | oui | Champ `runningSubagents` | moteur + écrans | fait : `views/sidebar-row.js` |
| Icône des terminaux actifs du thread | `C/sidebar/SidebarThreadRow.tsx` | oui | `terminals()` filtré par dossier ou étiquette `hc` | écrans | fait : `views/sidebar-row.js` (dans un worktree : un checkout est partagé) |
| Branche et worktree sur la ligne (masqués par défaut) | `C/sidebar/sidebarRowLayout.ts` | oui | Champs `branch` et `worktree` | écrans | fait : `views/sidebar-row.js`, au choix dans le menu de la liste |
| Icône du fournisseur sur la ligne | `C/sidebar/SidebarThreadRow.tsx` | partiel | Un seul fournisseur : montrer le modèle ou le compte Claude à la place | écrans | fait : `views/sidebar-row.js` (modèle et compte Claude, au choix) |
| Machine (environnement) sur la ligne | `C/sidebar/SidebarThreadRow.tsx` | partiel | Seulement si le moteur gère d'autres machines ; local sinon | écrans | pas fait : le moteur ne gère que ce Mac |
| Carte de survol d'une ligne avec le détail du thread | `C/ThreadHoverCard.tsx` | oui | `HoverCard` de gpui-base | écrans | fait : `views/sidebar-row.js` |
| Épingler et désépingler, au bouton ou au menu | `C/threadActionMenu.logic.ts` | oui | `thread.mark {pinned}` | moteur + écrans | fait : `views/sidebar-menu.js` |
| Ranger et sortir du rangement | `C/threadActionMenu.logic.ts` | oui | `thread.mark {settled}` | moteur + écrans | fait : `views/sidebar-menu.js` |
| Mettre en veille selon des durées prédéfinies, indéfiniment, ou à une date choisie | `C/CustomSnoozeDialog.tsx` | oui | `thread.mark {snoozedUntil}`, `DatePicker` natif | moteur + écrans | fait : `views/sidebar-menu.js` |
| Réveil anticipé sur approbation, question, erreur ou nouveau message, avec mention « réveillé » | `U/thread-sidebar.md` | oui | Règle du moteur | moteur | fait : `engine/threads.js` et `views/sidebar-row.js` |
| Archiver, avec retrait de la liste et de la recherche | `C/threadActionMenu.logic.ts` | oui | `thread.mark {archived}` | moteur + écrans | fait : `views/sidebar-menu.js` |
| Supprimer un thread après confirmation | `C/Sidebar.tsx` | oui | Méthode à ajouter au protocole ; la transcription est un fichier de Claude, à mettre à la corbeille | moteur + écrans | fait : `views/sidebar-menu.js` |
| Renommer sur place (`F2`) | `C/sidebar/SidebarThreadRow.tsx` | oui | `thread.mark {title}`, champ `Input` | moteur + écrans | fait : `views/sidebar-row.js` |
| Régénérer le titre par un modèle | `C/threadTitleRegenerationToast.ts` | oui | Appel haiku court par le moteur | moteur | fait : `views/sidebar-actions.js` |
| Marquer non lu | `C/threadActionMenu.logic.ts` | oui | `thread.mark {read: false}` | moteur + écrans | fait : `views/sidebar-menu.js` |
| Annuler la dernière action pendant 5 secondes (`mod+z`) | `C/sidebar/SidebarThreadUndoNotice.tsx` | oui | Toast avec action inverse | écrans | fait : `views/sidebar-actions.js` |
| Glisser pour réordonner Actifs et Épinglés, ou changer de section | `C/Sidebar.drag.ts` | oui | `on_window_mouse_move`, ordre gardé par le moteur | moteur + écrans | fait : `views/sidebar.js` |
| Glisser depuis le bouton Ranger pour agir sur une plage de threads | `C/sidebar/SidebarThreadRow.tsx` | oui | Même suivi de souris | écrans | fait : `views/sidebar.js` |
| Sélection multiple et actions groupées (ranger, veille, non lu, supprimer, groupe) | `C/Sidebar.tsx` | oui | État local de la vue | écrans | fait : `views/sidebar.js` |
| Glisser un thread sur le composeur pour le citer | `C/chat/threadContextDrag.ts` | oui | Même suivi de souris, `shared()` entre les deux blocs | écrans | fait : `views/chat.js` |
| Déposer des fichiers sur un thread pour l'ouvrir et les joindre | `U/thread-sidebar.md` | oui | `.on_drop` donne les chemins absolus | écrans | fait : `views/sidebar.js` |
| Recherche de threads par titre, branche, projet et contenu, avec historique de recherche | `C/Sidebar.tsx` | oui | `thread.search` | moteur + écrans | fait : `views/sidebar.js` |
| Filtre par projet (un ou plusieurs), avec projets épinglés en premier | `C/sidebar/SidebarProjectScopeMenu.tsx` | oui | Menu natif, choix gardé | écrans | fait : `views/sidebar.js` |
| Filtre par environnement (machine) | `C/sidebar/SidebarEnvironmentFilter.tsx` | partiel | Peut filtrer par dossier de compte Claude ; par machine seulement avec un moteur distant | écrans | fait : `views/sidebar-model.js` (par compte Claude) |
| Nouveau thread, et `Maj`-clic dans le projet courant | `C/sidebar/SidebarThreadHeader.tsx` | oui | Ouvre l'accueil en brouillon | écrans | fait : `views/sidebar.js` |
| Brouillons non envoyés visibles dans la liste, à reprendre ou jeter | `C/sidebar/SidebarDraftBlock.tsx` | oui | Brouillons gardés par le moteur | moteur + écrans | fait : `views/sidebar.js` |
| Groupes de threads : créer, rejoindre, quitter, renommer, icône, replier | `C/sidebar/SidebarThreadGroup.tsx` | oui | Marque propre au moteur, à ajouter au protocole | moteur + écrans | fait : `views/sidebar-menu.js` |
| Actions sur un groupe entier (épingler, ranger, veille, dissoudre) | `U/thread-sidebar.md` | oui | Boucle sur `thread.mark` | moteur + écrans | fait : `views/sidebar-menu.js` |
| Un thread lancé ou bifurqué par un thread rejoint son groupe | `U/thread-sidebar.md` | oui | Règle du moteur à partir de `parent` | moteur | partiel : `engine/threads.js` ; manque : un thread lancé par un autre |
| Vue groupée par projet, dossiers repliables avec statut agrégé | `C/sidebar/SidebarProjectFolderHeader.tsx` | oui | Deuxième mode de la même liste | écrans | fait : `views/sidebar-model.js` |
| Ordre des projets manuel par glisser | `U/thread-sidebar.md` | oui | Ordre gardé par le moteur | moteur + écrans | fait : `views/sidebar.js` |
| Déplacer un thread vers un autre projet | `C/chat/ThreadWorkspaceDialog.tsx` | oui | `claude --resume` depuis un autre dossier reste à vérifier ; repli par bifurcation | moteur | fait : `views/sidebar-menu.js` |
| Transformer un thread sans projet en projet | `C/threadActionMenu.logic.ts` | oui | `project.add` sur son dossier | moteur + écrans | fait : `views/sidebar-menu.js` |
| Copier le lien, l'identifiant, le chemin ou la branche | `C/threadActionMenu.logic.ts` | oui | `write_to_clipboard` ; le lien est un identifiant local | écrans | fait : `views/sidebar-actions.js` |
| Anciens threads rangés chargés page par page | `C/Sidebar.tsx` | oui | Liste virtuelle | écrans | fait : `views/sidebar.js` |
| Entrées Pull requests, Issues, Usage et Réglages en bas | `C/sidebar/SidebarChrome.tsx` | oui | Boutons qui changent la vue centrale | écrans | fait : `views/sidebar.js` |
| Précédent et suivant dans l'historique des pages | `C/sidebar/SidebarChrome.tsx` | oui | Pile de vues dans `shared()` | écrans | fait : `views/sidebar.js` |
| Redimensionner et masquer la barre, réouverture au bord | `C/AppSidebarLayout.tsx` | oui | Fait par le layout Herdr (`layout.toggle`) | écrans | fait : layouts/t3-code.json et `views/chat.js` |
| Avertissement de machine saturée : processus lourds, arrêt forcé | `C/sidebar/SidebarHostPressureWarning.tsx` | oui | Lecture `ps` et `vm_stat` par le moteur | outils + écrans | partiel : `views/details-blocks.js` ; manque : la liste des processus et leur arrêt |
| Bouton de mise à jour groupée app, serveurs et fournisseurs | `C/sidebar/UpdateEverythingDialog.tsx` | partiel | Herdr met à jour l'app, le dépôt ses canaux, le moteur seulement le CLI Claude | vague 2 réglages | partiel : `views/sidebar.js` ; manque : le CLI Claude et le dépôt : seul Herdr se met à jour d'ici |
| Ranger tout seul après des jours d'inactivité ou quand la PR est fusionnée | `U/thread-sidebar.md` | oui | Règle du moteur, exceptions par thread | moteur + forge | fait : `views/sidebar-model.js` |
| Navigation au clavier dans la liste (flèches, Entrée, `F2`, menu) | `U/keyboard-focus.md` | oui | `on_key_down` sur la liste | écrans | fait : `views/sidebar.js` |
| Retrait et ouverture dans une fenêtre séparée | `C/ThreadPopoutHost.tsx` | partiel | Fenêtre flottante dans Herdr (`openOverlay kind: window`), jamais sur un autre écran | écrans | pas fait |
| Continuer un thread sur une autre machine | `C/chat/ThreadHandoffDialog.tsx` | partiel | Copier la transcription et reprendre par `hc machine` : possible, non prouvé | moteur | pas fait |
| Partager un thread avec un invité par lien | `C/chat/GuestShareControls.tsx` | non | Demande un service public (relais et page web) que le moteur autonome n'a pas | aucun | écarté : hors de portée, voir la raison |

## Conversation

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Messages de l'agent en Markdown, diffusés au fil de l'eau | `C/ChatMarkdown.tsx` | oui | `TextView.markdown`, éléments `assistant` en flux | moteur + écrans | fait : `ui/markdown.js` |
| Message envoyé dans une bulle, pièces jointes, « Afficher tout » pour les longs | `C/chat/TimelineUserMessageRow.tsx` | oui | Élément `user` | écrans | fait : `views/chat-rows.js` |
| Réflexion affichée en direct et repliée ensuite | `C/chat/TimelineWorkGroupRows.tsx` | oui | Élément `thinking` | écrans | fait : `views/chat-rows.js` |
| Groupes d'outils repliés sous « A travaillé pendant… » | `C/chat/TimelineWorkGroupRows.tsx` | oui | Regroupement par `turn` | écrans | fait : `views/chat-rows.js` |
| Ligne d'outil : commande, entrée, statut, durée, sortie en direct | `C/chat/TimelineWorkEntryRow.tsx` | oui | Élément `tool` ; le flux de sortie en direct d'un `Bash` n'est pas prouvé en stream-json | moteur + écrans | partiel : `views/chat-rows.js` ; manque : la sortie en direct |
| Panneau de sortie de commande redimensionnable | `C/chat/CommandOutputPanel.tsx` | oui | `overflow_y_scrollbar` et poignée | écrans | fait : `views/chat-rows.js` |
| Résultat de lecture de fichier avec coloration | `C/chat/FileReadResult.tsx` | oui | `Editor` en lecture seule | écrans | fait : `views/chat-rows.js` |
| Résultats de recherche de fichiers cliquables | `C/chat/FileSearchResults.tsx` | oui | Liste de liens vers la vue Fichiers | écrans | fait : `views/chat-rows.js` |
| Édition de fichier : détail et « Ouvrir le diff » | `C/chat/V2ItemInspector.tsx` | oui | `FileDiff` du protocole | moteur + écrans | fait : `views/chat-rows.js` |
| Visibilité des outils : tout, masquer les réussis, masquer tous, Zen | `U/activity-log.md` | oui | Filtre de la vue | écrans | fait : `views/chat-tools.js` |
| Fin de tour : heure, durée et actions sous la réponse | `C/chat/TimelineAssistantRows.tsx` | oui | Élément `turnEnd`, qui ajoute les fichiers changés | moteur + écrans | fait : `views/chat-rows.js` |
| Séparateurs : nouvelle session, bifurcation, transfert de contexte, tour interrompu | `C/chat/V2LifecycleRow.tsx` | oui | Élément `notice` | moteur + écrans | partiel : `views/chat-rows.js` ; manque : la bifurcation et le transfert de contexte |
| Compactage en cours, avec sa durée | `C/chat/TimelineWorkGroupRows.tsx` | oui | Statut `compacting` | moteur + écrans | fait : `views/chat.js` |
| Copier un message | `C/chat/MessageCopyButton.tsx` | oui | `write_to_clipboard` | écrans | fait : `views/chat-rows.js` |
| Bifurquer depuis une réponse | `C/chat/TimelineAssistantRows.tsx` | oui | `thread.fork` ne prend pas de message : point de coupe à ajouter | moteur + écrans | fait : `views/chat-rows.js` |
| Répondre à une réponse précise | `C/chat/TimelineAssistantRows.tsx` | oui | Citation insérée dans le composeur | écrans | partiel : `views/chat-rows.js` ; manque : le lien vers la réponse : elle est seulement citée |
| Citer un passage sélectionné, avec commentaire et retour à la source | `C/chat/AssistantSelectionToolbar.tsx` | oui | `on_selection_change` et son `position` | écrans | partiel : `views/chat.js` ; manque : le retour à la source |
| Poser la question sélectionnée dans une discussion annexe | `C/chat/AssistantSelectionToolbar.tsx` | oui | `thread.fork` puis panneau droit | moteur + écrans | fait : `views/chat.js` |
| Revenir avant un message et le modifier | `C/chat/useTimelineRewind.ts` | partiel | Reprise de session coupée à un message : méthode absente du protocole, à prouver sur Claude | moteur | fait : `views/chat.js` |
| Revenir en arrière en restaurant aussi les fichiers | `C/chat/useTimelineRewind.ts` | partiel | Instantané git par tour, seulement en worktree non partagé | moteur | fait : `views/chat.js` |
| Approbation dans la conversation : autoriser, toujours, refuser | `C/chat/ComposerPendingApprovalActions.tsx` | oui | `thread.respond` | moteur + écrans | fait : `views/composer-requests.js` |
| Refuser en tapant une consigne | `U/permission-modes.md` | oui | `thread.respond {message}` | moteur + écrans | fait : `views/composer-requests.js` |
| Questions de l'agent à choix, multiples, avec aperçu et réponse libre | `C/chat/ComposerPendingUserInputPanel.tsx` | oui | `PendingRequest` question ; réponse par `answers` à vérifier | moteur + écrans | fait : `views/composer-requests.js` |
| Fichiers joints à une réponse | `U/question-attachments.md` | oui | Chemins ajoutés au texte de la réponse | moteur + écrans | fait : `views/composer-requests.js` |
| Écarter une question sans répondre | `C/chat/ComposerPendingUserInputPanel.tsx` | oui | `thread.respond {decision: deny}` | moteur + écrans | fait : `views/composer-requests.js` |
| Plan proposé : déplier, copier, télécharger, enregistrer dans le projet, accepter | `C/chat/ProposedPlanCard.tsx` | oui | Élément `plan`, écriture par le moteur | moteur + écrans | fait : `views/chat-rows.js` |
| Approbations et questions d'un sous-agent remontées dans le parent | `C/chat/ChildThreadApprovals.tsx` | oui | `can_use_tool` porte l'agent ; à vérifier | moteur | fait : `views/composer-requests.js` |
| Ligne « en ce moment » : ce qui t'attend, travail de fond, objectif | `C/chat/ThreadNow.tsx` | oui | Fin de liste, mêmes données | moteur + écrans | partiel : `views/chat-background.js` ; manque : l'objectif |
| Travail de fond (shells, moniteurs) avec détail et arrêt | `C/chat/BackgroundWorkDetails.tsx` | oui | Suivi des outils de fond de Claude à ajouter au protocole | moteur + écrans | fait : `views/chat-background.js` |
| Bandeau d'erreur du thread | `C/chat/ThreadErrorBanner.tsx` | oui | Statut `failed` | écrans | fait : `views/chat.js` |
| Bandeau de limite atteinte : heure de retour, reprendre, veille jusque-là, reprise auto | `C/chat/UsageLimitRecoveryBanner.tsx` | oui | Moteur avec les fenêtres de `get_usage` | moteur + forge | fait : `views/chat.js` |
| Bandeau d'état du fournisseur : absent, non connecté, version trop vieille | `C/chat/ProviderStatusBanner.tsx` | oui | `claude --version` et état de connexion par compte | moteur | fait : `views/chat.js` |
| Dossier de travail disparu : vérifier, choisir un autre dossier, continuer sans projet | `C/chat/ThreadWorkspaceDialog.tsx` | oui | `pickFolder` | moteur + écrans | partiel : `engine/live-thread.js` ; manque : le choix d'un autre dossier : seul le message d'erreur existe |
| Préparation du worktree affichée étape par étape | `C/chat/WorktreeSetupCard.tsx` | oui | Élément `notice` en flux | moteur + écrans | fait : `views/chat.js` |
| Recherche dans le thread, avec suivant et précédent | `C/chat/ThreadFindBar.tsx` | oui | `highlight_range` et recherche dans le moteur pour les messages non chargés | moteur + écrans | fait : `views/chat-find.js` |
| Mini-carte des messages et saut au tour précédent ou suivant | `C/chat/TimelineMinimap.tsx` | oui | `scroll_to_item` de la liste virtuelle | écrans | fait : `views/chat.js` |
| Suivi automatique du bas et bouton « aller à la fin » | `C/chat/TimelineOverlays.tsx` | oui | `scroll_to_bottom` et `offset()` | écrans | fait : `views/chat.js` |
| Position de lecture retrouvée en revenant sur un thread | `C/chat/useTimelinePositionRestore.ts` | oui | Position gardée par thread | écrans | fait : `views/chat.js` |
| Un thread regardé est marqué lu, son réveil aussi | `C/chat/ThreadVisitWatermark.tsx` | oui | `thread.mark {read: true}` | moteur + écrans | fait : `views/chat.js` |
| Blocs de code : langage, copier, retour à la ligne | `C/chat/MarkdownCodeBlock.tsx` | oui | Bloc rendu à part de `TextView`, `Editor` en lecture seule | écrans | fait : `ui/markdown.js` |
| Lancer un bloc de code dans un terminal | `C/chat/MarkdownCodeBlock.tsx` | oui | `terminal.open` puis envoi du texte | écrans | fait : `views/chat.js` |
| Tableaux Markdown, copie en tableau ou en image | `C/chat/MarkdownTable.tsx` | oui | Tableau natif, copie en texte ; l'image demande un rendu externe | écrans | partiel : `ui/markdown.js` ; manque : la copie en image |
| Diagrammes Mermaid | `C/chat/MermaidDiagram.tsx` | partiel | Image par un rendu externe (`mmdc`, absent de cette machine) ; source sinon | écrans | pas fait |
| Formules LaTeX | `U/appearance.md` | partiel | Aucun rendu natif trouvé dans `gpui-kit.d.ts` ; TeX brut ou image par outil externe | écrans | pas fait |
| Images dans les messages, galerie, zoom | `C/chat/ExpandedImageDialog.tsx` | oui | `image()` et `on_pinch` | écrans | partiel : `views/chat-picture.js` ; manque : la galerie et les images des réponses |
| Dessiner sur une image avant de l'envoyer | `C/chat/ImageAnnotationOverlay.tsx` | partiel | Tracés par `PathBuilder`, fusion par un outil externe à écrire | écrans | pas fait |
| Lire une vidéo dans la conversation | `C/media/MediaVideoPlayer.tsx` | partiel | Vignette `ffmpeg`, lecture dans l'app du système | écrans | pas fait |
| Liens de fichiers : ouvrir, éditeur, copier le chemin, montrer dans le Finder | `C/chat/MarkdownFileLink.tsx` | oui | `on_link_click` et `open -R` | écrans | partiel : `views/chat-rows.js` ; manque : le menu sur un lien dans le texte : il est sur les fichiers cités, modifiés et trouvés |
| Liens de PR et d'issues avec aperçu, ouverts sur place | `C/pullRequest/PullRequestLinkPreview.tsx` | oui | Données de la forge | forge + écrans | fait : `views/chat-links.js` |
| Puces des threads, fichiers, PR et extraits dans un message envoyé | `C/chat/UserMessageContextChips.tsx` | oui | Reconnues dans le texte | écrans | fait : `views/chat-rows.js` |
| Rendus HTML de l'agent (graphiques, maquettes) dans le fil | `C/chat/HtmlRenderFrame.tsx` | partiel | Image d'un Chrome sans fenêtre plus bouton « ouvrir dans le navigateur » ; pas d'interaction | vague 2 fichiers | écarté : limite de Herdr : pas de vue web |
| Applications MCP interactives sous l'appel d'outil | `C/chat/McpAppFrame.tsx` | partiel | Pas de vue web : texte du résultat seulement | écrans | écarté : limite de Herdr : pas de vue web |
| Lecture d'une réponse à voix haute, pause, vitesse | `C/chat/ReadAloudBar.tsx` | partiel | Commande `say` de macOS ; le suivi mot à mot demanderait un autre moteur vocal | outils | pas fait |
| Carte de widget d'écran d'accueil dans la conversation | `C/chat/TimelineAssistantRows.tsx` | non | Seule l'app mobile peut poser le widget | aucun | écarté : hors de portée, voir la raison |
| Carte de secret demandé par l'agent, saisie masquée | `C/chat/SecretRequestCard.tsx` | oui | Serveur MCP du moteur, valeur dans un fichier 0600 | outils + écrans | pas fait |
| Copier un message envoyé comme lien de prompt | `C/promptLinks/copyPromptLink.ts` | oui | Texte copié ; pas d'adresse web publique | écrans | pas fait |
| Copier une capture avec son texte | `C/chat/copySnapshot.ts` | partiel | `write_to_clipboard` ne prend que du texte ; image par `osascript` | outils | pas fait |
| En-tête : projet, titre modifiable, menu d'actions, thread d'origine | `C/chat/ChatHeader.tsx` | oui | Barre en haut du bloc | écrans | fait : `views/chat.js` |
| État en bas de fil pour un thread en veille ou rangé, avec réveil | `C/chat/ThreadStatusLine.tsx` | oui | Marques du thread | écrans | fait : `views/chat.js` |
| Annonces de lecteur d'écran | `C/chat/ThreadActivityAnnouncer.tsx` | partiel | Rôles et libellés d'accessibilité dans gpui ; l'annonce vocale en direct reste à prouver | écrans | pas fait |
| Messages en file visibles en fin de fil : envoyer, modifier, retirer | `C/chat/QueuedRunsControl.tsx` | oui | `thread.queue.steer` et `thread.queue.drop` ; la modification manque au protocole | moteur + écrans | fait : `views/composer-requests.js` |

## Composeur

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Zone de texte multiligne qui grandit, 120 000 caractères | `C/chat/ChatComposer.tsx` | oui | `TextareaState` | écrans | fait : `views/composer.js` |
| Markdown mis en forme pendant la frappe | `C/ComposerPromptEditorTiptap.tsx` | partiel | `EditorState` en langage `markdown` colore sans cacher les marques | écrans | pas fait |
| Listes et blocs de code poursuivis à la ligne suivante | `U/composer.md` | oui | Logique de la vue sur `on_key_down` | écrans | fait : `views/composer-model.js` ; la touche reste à essayer à la main |
| Envoyer, arrêter, file ou orientation pendant un tour | `C/chat/ComposerPrimaryActions.tsx` | oui | `thread.send {steer}`, `thread.interrupt` à vérifier | moteur + écrans | fait : `views/composer.js` |
| Action inverse (file ou orientation) par `mod+Entrée` | `U/composer.md` | oui | Même appel, drapeau inversé | écrans | fait : `views/composer.js` |
| Envoyer en arrière-plan et rouvrir un brouillon | `U/thread-sidebar.md` | oui | `thread.create` sans changer de vue | écrans | fait : `views/composer.js` |
| Envoyer puis passer au thread suivant | `U/thread-sidebar.md` | oui | Ordre de la barre latérale | écrans | fait : `views/composer.js` |
| Choix du modèle avec recherche, favoris et raccourcis | `C/chat/ModelPickerContent.tsx` | oui | `Shell.models`, liste native | moteur + écrans | fait : `views/composer-models.js` |
| Choix du fournisseur (Codex, Grok, OpenCode…) | `C/chat/ModelPickerSidebar.tsx` | partiel | Moteur Claude seul ; la colonne montre les comptes Claude | écrans | écarté : Claude seulement |
| Même prompt sur plusieurs modèles, un worktree chacun | `C/chat/useMultipleModelSend.ts` | oui | Plusieurs `thread.create` | moteur + écrans | fait : `views/chat-new.js` |
| Niveau d'effort, plus et moins au clavier | `C/chat/ComposerModelEffort.tsx` | oui | `thread.configure {effort}`, à vérifier en cours de session | moteur + écrans | fait : `views/composer.js` |
| Mode rapide quand le modèle le permet | `C/chat/TraitsSpeed.tsx` | oui | `supportsFast` existe, le réglage manque au protocole | moteur + écrans | fait : `views/composer.js` |
| Mode de permission (supervisé, éditions, auto, accès total) | `C/chat/runtimeModeConfig.ts` | oui | `thread.configure {runtimeMode}`, à vérifier en cours de session | moteur + écrans | fait : `views/composer.js` |
| Mode plan ou exécution, gardé par thread | `apps/web/src/composerDraftStore.ts` | oui | `thread.configure {interactionMode}` ; aucun bouton trouvé dans le composeur de la référence, à placer librement | moteur + écrans | fait : `views/composer.js` |
| Checkout courant, nouveau worktree ou worktree précédent | `C/BranchToolbarEnvModeSelector.tsx` | oui | `thread.create {workspace}` | moteur + écrans | fait : `views/chat-new.js` |
| Choix de la branche de base et de la branche | `C/BranchToolbarBranchSelector.tsx` | oui | `git.branches`, `git.switch` | moteur + écrans | fait : `views/chat-new.js` |
| Choix des dépôts d'un projet à plusieurs dépôts | `C/WorktreeRepositoriesControl.tsx` | oui | Un worktree par dépôt ; `thread.create` à étendre | moteur + écrans | fait : `views/chat-new.js` |
| Choix de la machine d'exécution | `C/BranchToolbarEnvironmentSelector.tsx` | partiel | Machines `hc` ; le moteur devrait tourner là-bas | moteur | pas fait |
| Joindre par bouton, glisser ou chemin | `C/chat/useComposerAttachmentIntake.ts` | oui | `pickFiles` et `on_drop` | écrans | fait : `views/composer.js` |
| Coller une image | `C/chat/composerAttachmentFiles.ts` | partiel | `read_from_clipboard` ne rend que du texte ; image extraite par `osascript` | écrans | fait : `views/composer.js` |
| Bande de vignettes des images jointes | `C/chat/ComposerAttachmentStrip.tsx` | oui | `image()` | écrans | fait : `views/composer.js` |
| Joindre un dossier par son chemin | `C/chat/folderDrop.ts` | oui | `pickFolder` et `on_drop` | écrans | fait : `views/composer.js` |
| Images réduites et HEIC convertis | `C/chat/preparingComposerImages.ts` | oui | `sips` de macOS | moteur | fait : `views/composer.js` |
| Gros collage transformé en fichier joint | `U/composer.md` | oui | Fichier écrit par le moteur au-delà de 32 Kio | moteur + écrans | fait : `views/composer.js` |
| Menu `/` : commandes et skills | `C/chat/useComposerMenuItems.ts` | oui | `ThreadDetail.commands` | moteur + écrans | fait : `views/composer.js` |
| Menu `$` : skills seules | `C/chat/useComposerMenuItems.ts` | oui | Même liste filtrée | écrans | fait : `views/composer-model.js` |
| `:nom-de-skill` insère le texte de la skill | `U/composer.md` | oui | Lecture du fichier de skill | moteur + écrans | fait : `views/composer.js` |
| `@` cite un fichier, un thread, un projet ou un modèle | `C/chat/useComposerMenuItems.ts` | oui | Recherche de fichiers et liste des threads | moteur + outils + écrans | fait : `views/composer.js` |
| L'agent lit à la demande le thread cité | `U/composer.md` | oui | Outil MCP du moteur, ou chemin de la transcription | moteur | fait : `views/composer-model.js` (chemin de la transcription) |
| `#` cite une PR récente | `C/chat/useComposerMenuItems.ts` | oui | Liste de la forge | forge + écrans | fait : `views/composer.js` |
| Puces dans le texte, ouvrables, conservées au copier-coller | `C/chat/TerminalContextInlineChip.tsx` | oui | Jetons `replace_with_token` d'`InputState` | écrans | partiel : `views/composer.js` ; manque : la copie d'une puce |
| `/model`, `/side`, `/btw`, `/fork`, `/clear`, `/compact` | `C/chat/useComposerMenuItems.ts` | oui | Traduits en méthodes du moteur | moteur + écrans | fait : `views/chat.js` |
| `/usage-limits` sans lancer l'agent | `U/usage.md` | oui | Sujet `shell`, comptes | forge + écrans | fait : `views/chat.js` |
| `/goal` : continuer jusqu'à un critère | `U/composer.md` | partiel | Transmis à Claude ; son effet en `claude -p` reste à vérifier | moteur | pas fait |
| `/secret` : enregistrer un secret pour l'agent | `C/chat/AddSecretDialog.tsx` | oui | Fichier privé 0600, référence dans le texte | outils + écrans | pas fait |
| Clés d'API détectées au collage et mises à l'abri | `C/chat/PastedSecretChips.tsx` | oui | Motifs connus, même fichier privé | outils + écrans | partiel : `views/composer-model.js` ; manque : la mise à l'abri : la clé est retirée et signalée, jamais gardée |
| Historique par flèche haut dans un composeur vide | `C/chat/composerPromptHistory.ts` | oui | Éléments `user` du thread | écrans | fait : `views/composer.js` |
| Modifier le dernier message en file (`alt+haut`) | `C/chat/useQueuedRunEdit.ts` | oui | Retirer puis remettre dans le composeur | écrans | fait : `views/composer.js` |
| Mettre un brouillon de côté et le reprendre (`mod+s`) | `C/chat/ComposerStashMenu.tsx` | oui | Pile gardée par le moteur | moteur + écrans | fait : `views/composer-drafts.js` |
| Brouillon conservé par thread | `apps/web/src/composerDraftStore.ts` | oui | `localStorage` du mod ou moteur | écrans | fait : `views/composer-drafts.js` |
| Suggestion du prochain message, acceptée par Tab | `C/chat/usePromptSuggestion.ts` | oui | Option native `--prompt-suggestions` de Claude : un message par tour | moteur + écrans | fait : `views/composer.js`, à activer dans la palette |
| Vider le contexte en gardant le fil | `C/chat/ComposerFreshSession.tsx` | oui | Nouvelle session rattachée au même fil ; un thread vaut une session dans le protocole actuel | moteur | fait : `views/chat.js` |
| Puce Compacter quand le cache est froid | `U/providers-claude.md` | oui | Âge du dernier tour et `thread.compact` | moteur + écrans | fait : `views/chat.js` |
| Dictée au micro (`mod+maj+d`) | `C/chat/ComposerSpeechButton.tsx` | partiel | `ffmpeg` et `whisper-cli` dans un terminal, chaîne déjà faite dans `mods/benni-cockpit/recorder.js` ; pas de texte en direct prouvé | outils | écarté : décision de Johan |
| Limites d'usage près du composeur | `C/chat/ComposerUsageLimits.tsx` | oui | Comptes du sujet `shell` | forge + écrans | fait : `views/composer.js` |
| Bandeaux au-dessus du composeur (envoi retenu, clonage, mise à jour) | `C/chat/ComposerBannerStack.tsx` | oui | Pile de bandeaux | écrans | fait : `views/chat.js` ; le clonage et la mise à jour sont dans la barre latérale |
| Contrôles repliés quand la place manque | `C/composerFooterLayout.ts` | oui | `on_size_change` | écrans | fait : `views/composer.js` |
| Coller sans mise en forme ni détection (`mod+maj+v`) | `U/composer.md` | oui | Touche traitée par la vue | écrans | fait : `views/composer.js` ; la touche reste à essayer à la main |
| Fichiers et extraits de terminal ajoutés depuis les autres vues | `C/composerContextActions.ts` | oui | `shared()` ou brouillon du moteur | écrans | fait : `views/composer.js` |

## Carte de détails

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Carte « Détails du thread » en haut à droite, repliable | `C/chat/ThreadDetailsCard.tsx` | oui | Bloc flottant ou colonne du layout | écrans | fait : `views/details.js` |
| Choix des lignes par clic droit et réglage | `C/chat/ThreadDetailsItemsMenu.tsx` | oui | `Settings.details.visible` | écrans | fait : `views/details.js` |
| Ordre des blocs changé par glisser | `C/chat/ThreadDetailsBlocks.tsx` | oui | `Settings.details.order` | écrans | fait : `views/details.js` |
| Ligne `environment` : machine du thread | `C/chat/threadDetailsItems.ts` | partiel | « Ce Mac » et compte Claude ; autre machine non gérée | écrans | fait : `views/details-blocks.js` |
| Ligne `workspace` : checkout ou worktree, chemin | `C/chat/threadDetailsItems.ts` | oui | `folder` et `worktree` | écrans | fait : `views/details-blocks.js` |
| Ligne `openIn` : ouvrir dans l'éditeur préféré, choix de l'éditeur | `C/chat/OpenInPicker.tsx` | oui | `exec("open", ["-a", …])` | outils + écrans | fait : `views/details-blocks.js` |
| Ligne `scripts` : lancer les actions du projet, en ajouter | `C/ProjectScriptsControl.tsx` | oui | `Project.scripts` et `terminal.open` | moteur + écrans | fait : `views/details-blocks.js` |
| Ligne `branch` : branche, PR, checks, conflits | `C/chat/ThreadDetailsPrRow.tsx` | oui | `git.status` | forge + écrans | fait : `views/details-blocks.js` |
| Corriger les checks ou les conflits depuis la ligne de PR, ici ou dans un nouveau thread | `C/chat/ThreadDetailsPrRow.tsx` | oui | Prompt préparé dans le composeur | forge + écrans | fait : `views/details-blocks.js` |
| Fusionner la PR depuis la carte | `C/chat/ThreadDetailsPrRow.tsx` | oui | `gh pr merge`, confirmation | forge + écrans | fait : `views/details.js` |
| Surveiller une PR (œil) : l'agent est réveillé par checks, commentaires, conflits | `C/chat/WatchedPullRequests.tsx` | oui | Relevé toutes les 2 minutes par le moteur, puis `thread.send` | moteur + forge | fait : `views/details-blocks.js` |
| Ligne `gitActions` : commit, push, PR (masquée par défaut) | `C/GitActionsControl.tsx` | oui | `git.commit`, `git.push`, `git.createPullRequest` | moteur + écrans | fait : `views/details-blocks.js` |
| Ligne `repositories` : un état par dépôt | `C/chat/ThreadRepositorySections.tsx` | oui | `git.status` par dossier | moteur + écrans | fait : `views/details-blocks.js` |
| Ligne `changes` : lignes ajoutées et retirées, ouvre le diff | `C/chat/DiffStatLabel.tsx` | oui | `git.status` | écrans | fait : `views/details-blocks.js` |
| Ligne `servers` : serveurs de dev du thread, port, ouvrir, arrêter | `C/chat/ThreadServersPanel.tsx` | oui | `lsof` par le moteur, ouverture dans le navigateur du système | outils + écrans | fait : `views/details-blocks.js` |
| Ligne `automations` : tâches planifiées du thread | `C/chat/ThreadAutomationsPanel.tsx` | oui | Planificateur du moteur | outils + écrans | fait : `views/details-model.js` |
| Ligne `lineage` : parent, bifurcations, sous-agents, arrêt | `C/chat/ThreadRelationshipsControl.tsx` | oui | `parent` et `subagents` | moteur + écrans | fait : `views/details-blocks.js` |
| Ligne `sideChats` : discussions annexes | `C/chat/ThreadRelationshipsControl.tsx` | oui | Bifurcations marquées annexes | moteur + écrans | fait : `views/details-blocks.js` |
| Ligne `tasks` : liste de tâches de l'agent | `C/chat/ThreadDetailsTasks.tsx` | oui | `ThreadDetail.tasks` | moteur + écrans | fait : `views/details-blocks.js` |
| Ligne `usage` : fenêtres 5 h et semaine, reste, rythme, remise à zéro | `C/chat/ThreadDetailsUsage.tsx` | oui | `AccountUsage.windows` | forge + écrans | fait : `views/details-blocks.js` |
| Ligne `context` : contexte utilisé, entrée, cache, sortie | `C/chat/ThreadDetailsUsage.tsx` | oui | `ThreadDetail.context` | moteur + écrans | fait : `views/details-blocks.js` |
| Ligne `machineLoad` : CPU, mémoire, disque, alerte disque plein | `C/chat/ThreadDetailsMachineLoad.tsx` | oui | Relevé du moteur | outils + écrans | fait : `views/details-blocks.js` |
| Issues liées dans la carte | `C/chat/ThreadDetailsIssueRows.tsx` | oui | Liens gardés par le moteur | forge + écrans | fait : `views/details-blocks.js` |

## Panneau droit

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Onglets : ouvrir, fermer, renommer, dupliquer, réordonner, épingler l'aperçu | `C/RightPanelTabs.tsx` | oui | Barre d'onglets du mod, état par thread | écrans | partiel : `views/diff-tabs.js`, `views/side-tabs-model.js` ; manque : dupliquer un onglet |
| Fermer les autres, ceux de droite, tous, une plage | `C/RightPanelTabs.tsx` | oui | Menu natif | écrans | fait : `views/diff-tabs.js` |
| Rouvrir le dernier onglet fermé | `C/ReopenClosedViewShortcut.tsx` | oui | Pile d'onglets fermés | écrans | fait : `views/diff-tabs.js` |
| Agrandir le panneau, le redimensionner, le masquer | `C/chat/PanelLayoutControls.tsx` | oui | `layout.resize`, `layout.toggle` | écrans | fait : `views/diff-tabs.js` |
| Ouverture automatique sur nouveau diff, sous-agent ou PR | `apps/web/src/rightPanelStore.ts` | oui | Règle de la vue, réglable | écrans | fait : `views/settings-preferences-model.js`, lu par `views/side-auto-open.js` |
| Onglet `diff` | `apps/web/src/rightPanelStore.ts` | oui | Voir la section Diff | vague 2 diff | fait : `views/diff.js` |
| Onglet `files` : arborescence du projet | `C/files/FileBrowserPanel.tsx` | oui | Voir la section Fichiers | vague 2 fichiers | fait : `views/files.js` |
| Onglet `file` : un fichier, avec ligne révélée | `C/files/FilePreviewPanel.tsx` | oui | Voir la section Fichiers | vague 2 fichiers | fait : `views/files-document.js` |
| Onglet `preview` : navigateur intégré à côté du fil | `C/preview/PreviewPanel.tsx` | partiel | Pas de vue web : navigateur du système, ou image rafraîchie d'un Chrome sans fenêtre | outils | écarté : limite de Herdr : pas de vue web |
| Onglet `preview` : choisir un élément, annoter, joindre au composeur | `C/preview/PreviewChromeRow.tsx` | partiel | Sur capture d'écran seulement, sans arbre de page fiable | outils | écarté : limite de Herdr : pas de vue web |
| Onglet `preview` : enregistrer une vidéo de la page | `C/preview/PreviewView.tsx` | partiel | Fait par un Chrome piloté, lu hors de Herdr | outils | écarté : limite de Herdr : pas de vue web |
| Onglet `preview` : taille d'écran, zoom, clair ou sombre | `C/preview/PreviewMoreMenu.tsx` | partiel | Paramètres de la capture | outils | écarté : limite de Herdr : pas de vue web |
| Onglet `preview` : serveurs locaux détectés et adresses récentes | `C/preview/PreviewEmptyState.tsx` | oui | Liste native, ouverture dans le navigateur du système | outils | fait : `views/side-lists.js` |
| Aperçu flottant au-dessus du fil | `C/preview/ThreadPreviewMiniPlayer.tsx` | partiel | Fenêtre flottante avec image, non interactive | outils | écarté : limite de Herdr : pas de vue web |
| Onglet `device` : simulateur iOS | `C/device/DevicePanel.tsx` | partiel | Image par `xcrun simctl io screenshot` et app Simulator ; ni flux fluide ni toucher direct | outils | écarté : limite de Herdr : pas de simulateur |
| Onglet `device` : émulateur ou téléphone Android | `C/device/DeviceStreamView.tsx` | partiel | `adb screencap` et `adb input` si le SDK est installé ; image par image | outils | écarté : limite de Herdr : pas de simulateur |
| Outils d'appareil : thème, taille du texte, position, permissions | `C/device/DeviceToolsPanel.tsx` | partiel | Commandes `simctl` et `adb`, une partie seulement | outils | écarté : limite de Herdr : pas de simulateur |
| Onglet `terminal` : terminaux du thread, groupés et divisés | `C/ThreadTerminalDrawer.tsx` | oui | Vrais terminaux Herdr dans un bloc du layout | vague 2 terminaux | fait : `views/terminals.js` |
| Onglet `pull-request` : détail d'une PR | `C/pullRequest/PullRequestDetailPanel.tsx` | oui | Voir la section Pull requests | vague 2 PR | fait : `views/side.js` |
| Onglet `pull-requests` : éléments liés au thread (PR et issues) | `C/pullRequest/ThreadPullRequestsPanel.tsx` | oui | Liens gardés par le moteur | vague 2 PR | fait : `views/side-lists.js` |
| Onglet `subagents` : liste, durée, état, ouvrir, arrêter | `C/chat/ThreadSubagentsPanel.tsx` | oui | `ThreadDetail.subagents` ; l'arrêt d'un seul manque au protocole | moteur + écrans | fait : `views/subagents.js` |
| Fil d'un sous-agent, en lecture seule | `C/chat/ReadOnlyThreadTimeline.tsx` | oui | Transcription du sous-agent sur disque | moteur + écrans | fait : `views/subagents.js` |
| Onglet `issue` : détail d'une issue | `C/issue/IssueDetailPanel.tsx` | oui | Voir la section Issues | vague 2 issues | fait : `views/side.js`, `views/issues-open.js` |
| Onglet `thread` : discussion annexe ou sous-agent à côté du fil | `C/chat/SideThreadPane.tsx` | oui | Même vue de conversation avec un autre `role` | écrans | fait : `views/side-thread.js` |
| Onglet `linked-thread` : thread d'une machine liée | `C/chat/LinkedThreadPane.tsx` | partiel | Lecture par `hc exec --on`, sans moteur distant prouvé | moteur | pas fait |
| Onglet `workflow-run` : suivi d'une exécution | `C/workflows/WorkflowRunFeed.tsx` | oui | Voir la section Workflows | vague 2 workflows | fait : `views/workflows.js` |
| « Ajouter au fil » depuis une discussion annexe | `U/thread-sidebar.md` | oui | Citation dans le composeur parent | écrans | fait : `views/side-thread.js` |
| « Ouvrir dans la vue principale » depuis un onglet | `C/RightPanelTabs.tsx` | oui | Change le thread affiché | écrans | fait : `views/side-thread.js` |

## Terminaux

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Ouvrir un terminal dans le dossier du thread | `C/terminal/useThreadTerminalActions.ts` | oui | `terminal.open` | vague 2 terminaux | fait : `views/terminals.js` |
| Tiroir de terminaux sous le fil (`mod+j`) | `C/PersistentThreadTerminals.tsx` | oui | Bloc du layout avec `{ "tab": "active" }` ou terminal choisi | vague 2 terminaux | fait : layouts/t3-code.json |
| Diviser à droite ou en bas | `C/ThreadTerminalDrawer.tsx` | oui | `pane.split` | vague 2 terminaux | fait : `views/terminals.js` |
| Fermer, avec confirmation s'il tourne | `C/ThreadTerminalDrawer.tsx` | oui | `terminal.kill` et dialogue | vague 2 terminaux | fait : `views/terminals.js` |
| Terminal précédent et suivant | `C/ThreadTerminalDrawer.tsx` | oui | `tab.next` ou `pane.go` | vague 2 terminaux | fait : `client-commands.js` |
| Historique conservé après fermeture de la fenêtre | `U/terminal.md` | oui | herdr-core garde les terminaux | vague 2 terminaux | partiel : `engine/tools/terminals.js` ; manque : rien côté app ; non essayé après une fermeture |
| Chercher dans un terminal | `C/ThreadTerminalDrawer.tsx` | oui | Recherche native de Herdr (`cmd-f`) | vague 2 terminaux | fait : `client-commands.js` |
| Ajouter la sélection du terminal au composeur | `C/ThreadTerminalDrawer.tsx` | oui | `terminalRows` et `selection`, entrée du menu du terminal | vague 2 terminaux | fait : `views/terminals.js` |
| Copier, coller, tout sélectionner, aller à la fin | `C/ThreadTerminalDrawer.tsx` | oui | Commandes `terminal.*` de Herdr | vague 2 terminaux | fait : `views/terminals.js` |
| Liens cliquables : fichiers et URL | `C/preview/openTerminalLinkInPreview.ts` | oui | `link_handlers` de Herdr | vague 2 terminaux | partiel : mods de Herdr ; manque : un essai dans le panneau |
| Terminaux d'un thread fermés quand il est rangé | `U/thread-sidebar.md` | oui | Étiquettes `hc` et arrêt par le moteur | moteur | fait : `views/terminals.js` |
| Choix du shell | `U/terminal.md` | oui | Shell par défaut de `hc`, ou `argv` | vague 2 terminaux | fait : `views/terminals.js`, réglage dans `views/settings-rows.js` |
| Police et taille propres au terminal | `C/settings/TypographySettings.tsx` | oui | Réglages de Herdr | vague 2 réglages | fait : `views/settings-panels.js` |

## Diff

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Source : dernier tour | `C/DiffPanel.tsx` | oui | Éléments `tool.diff` du tour ; plus sûr avec un instantané git par tour | moteur + vague 2 diff | fait : `views/diff.js` |
| Source : non commité | `C/DiffPanel.tsx` | oui | `git.diff {scope: working}` | vague 2 diff | fait : `views/diff.js` |
| Source : toute la branche contre sa base, base modifiable | `C/DiffPanel.tsx` | oui | `git.diff {scope: branch}` ; la base choisie manque au protocole | moteur + vague 2 diff | fait : `views/diff.js` |
| Source : commits, les 100 derniers un par un | `C/DiffPanel.tsx` | oui | Méthode à ajouter (`git log`, `git show`) | moteur + vague 2 diff | fait : `views/diff.js` |
| Choix du dépôt dans un projet à plusieurs dépôts | `C/DiffPanel.tsx` | oui | Paramètre `folder` | vague 2 diff | fait : `views/diff.js` |
| Affichage empilé ou côte à côte | `C/DiffPanel.tsx` | oui | Liste virtuelle de lignes, deux colonnes | vague 2 diff | fait : `views/diff.js` |
| Coloration syntaxique dans le diff | `C/diffs/StyledDiffCodeView.tsx` | partiel | `Editor` colore un fichier entier, pas un diff ligne à ligne : à prouver ou à colorer par le moteur | vague 2 diff | fait : `views/diff-syntax.js` |
| Arborescence des fichiers changés, repliable | `C/diffs/DiffFileTree.tsx` | oui | Liste native | vague 2 diff | fait : `views/diff.js` |
| Replier et déplier un fichier ou tous | `C/DiffPanel.tsx` | oui | État de la vue | vague 2 diff | fait : `views/diff.js` |
| Ignorer les espaces, retour à la ligne, masquer les tests | `C/DiffPanel.tsx` | oui | `ignoreSpace` et filtres | vague 2 diff | fait : `views/diff.js` |
| Rechercher dans le diff | `U/diffs.md` | oui | Recherche sur le patch | vague 2 diff | fait : `views/diff.js` |
| Commenter une ou plusieurs lignes, ajouté au composeur | `C/diffs/DiffCommentAnnotation.tsx` | oui | Sélection de lignes, puce de commentaire | vague 2 diff | fait : `views/diff-comments.js` |
| Lignes de contexte dépliables | `C/diffs/AnnotatableCodeView.tsx` | oui | Lecture du fichier complet | vague 2 diff | fait : `views/diff.js` |
| Gros fichier coupé, avec relance | `C/diffs/DiffFileStatus.tsx` | oui | Seuil côté moteur | vague 2 diff | fait : `views/diff-rows.js` |
| Copier le chemin, ouvrir le fichier, ouvrir dans l'éditeur | `C/DiffFilePathCopyButton.tsx` | oui | Menu natif | vague 2 diff | fait : `views/diff.js` |
| Couleurs standard ou pour daltoniens | `C/settings/SettingsPanels.tsx` | oui | Choix parmi les couleurs `ansi` du thème | vague 2 diff | fait : `views/diff-view.js` |

## Fichiers

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Arborescence du projet, tout replier, rafraîchir | `C/files/FileBrowserPanel.tsx` | oui | `git ls-files` et `watchFolder` | outils + vague 2 fichiers | fait : `views/files.js` |
| Recherche floue de fichier (`mod+p`) | `C/files/ProjectFilePicker.tsx` | oui | Index du moteur | outils + vague 2 fichiers | fait : `views/files.js` |
| Recherche dans le contenu : casse, mot entier, expression régulière | `C/search/ProjectContentSearchDialog.tsx` | oui | `rg` par le moteur | outils + vague 2 fichiers | fait : `views/files.js` |
| Code coloré avec numéros de ligne et saut à la ligne | `C/files/FilePreviewPanel.tsx` | oui | `EditorState` et `Editor` | vague 2 fichiers | fait : `views/files-document.js` |
| Modifier et enregistrer tout seul | `C/files/fileSaveCoordinator.ts` | oui | `Editor` modifiable, écriture par le moteur | outils + vague 2 fichiers | fait : `views/files-document.js` |
| Conflit quand l'agent modifie le même fichier : choisir une version | `C/files/FilePreviewPanel.tsx` | oui | Empreinte lue avant l'écriture | outils + vague 2 fichiers | fait : `views/files.js` |
| Markdown rendu ou source | `C/files/FileMarkdownPreview.tsx` | oui | `TextView.markdown` | vague 2 fichiers | fait : `views/files-viewer.js` |
| Page HTML rendue | `C/files/BrowserDocumentFrame.tsx` | partiel | Navigateur du système, ou image par Chrome sans fenêtre | outils + vague 2 fichiers | écarté : limite de Herdr : pas de vue web |
| CSV et TSV en tableau | `C/files/DelimitedTablePreview.tsx` | oui | `v_virtual_list` | vague 2 fichiers | fait : `views/files-viewer.js` |
| PDF : pages, zoom, recherche | `C/files/PdfViewer.tsx` | partiel | Pages en images par `pdftoppm` (installé), recherche par `pdftotext` ; pas de sélection | outils + vague 2 fichiers | partiel : `views/files-readers.js` ; manque : la sélection du texte |
| Word, Excel, PowerPoint, OpenDocument | `C/files/OfficeViewer.tsx` | partiel | Texte par `textutil` (Word) ou vignette `qlmanage`, sinon app du système | outils + vague 2 fichiers | écarté : limite de Herdr : pas de vue Office |
| Livres EPUB | `C/files/EpubViewer.tsx` | partiel | Texte extrait de l'archive ou app du système | vague 2 fichiers | fait : `views/files-readers.js` |
| Images | `C/files/PreviewImage.tsx` | oui | `image()` | vague 2 fichiers | fait : `views/files-viewer.js` |
| Son : lecture et forme d'onde | `C/files/AudioPreview.tsx` | partiel | `afplay` sans barre de position native ; onde calculée par `ffmpeg` | outils + vague 2 fichiers | fait : `views/files-readers.js` |
| Polices de caractères | `C/files/FontViewer.tsx` | partiel | Vignette `qlmanage` | vague 2 fichiers | fait : `views/files-pictures.js` |
| Archives ZIP : parcourir le contenu | `C/files/BinaryFilePreview.tsx` | oui | `unzip -l` et extraction d'une entrée | outils + vague 2 fichiers | fait : `views/files-readers.js` |
| Notebooks Jupyter | `C/files/NotebookPreview.tsx` | oui | Cellules en Markdown et code, sorties image | vague 2 fichiers | fait : `views/files-notebook.js` |
| Diagrammes Mermaid en fichier | `C/files/MermaidViewer.tsx` | partiel | Rendu externe absent ; source sinon | vague 2 fichiers | partiel : `views/files-viewer.js` ; manque : le dessin, seule la source s'affiche |
| Fichier protégé par mot de passe | `C/files/FilePasswordPrompt.tsx` | oui | PDF par `pdftoppm -upw`, ZIP par `unzip -P` | outils + vague 2 fichiers | partiel : `views/files-readers.js` ; manque : la saisie du mot de passe, le fichier est refusé avec sa raison |
| Très gros fichier ouvert par morceaux | `C/files/LargeTextViewer.tsx` | oui | Lecture par tranche dans le moteur | outils + vague 2 fichiers | fait : `views/files-parts.js` |
| Commenter ou citer des lignes vers le composeur | `C/files/FileSelectionToolbar.tsx` | oui | Sélection de l'éditeur | vague 2 fichiers | fait : `views/files.js` |
| Fil d'Ariane du chemin, navigation par dossier | `C/files/FileBreadcrumbs.tsx` | oui | Boutons natifs | vague 2 fichiers | fait : `views/files.js` |
| Menu d'un fichier : ouvrir avec, montrer dans le Finder, copier le chemin, citer | `apps/web/src/fileContextMenu.ts` | oui | `open`, `open -R` | vague 2 fichiers | fait : `views/files.js` |
| Fichier hors du projet en lecture seule | `U/diffs.md` | oui | Règle du moteur | outils | fait : `views/files.js` |

## Pull requests

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Page des PR de tous les projets, par groupes | `C/pullRequest/PullRequestsPage.tsx` | oui | `gh`, `az` ou `glab` par le moteur | forge + vague 2 PR | fait : `views/pull-requests-pages.js` |
| Filtres : état, auteur, moi, à revoir, relecture, checks, étiquettes, brouillons | `C/pullRequest/PullRequestListFilters.tsx` | oui | Paramètres de requête | forge + vague 2 PR | fait : `views/pull-requests-pages.js` |
| Tri : récentes, anciennes, taille, prêtes à fusionner | `C/pullRequest/pullRequestListOptions.ts` | oui | Tri local | vague 2 PR | fait : `views/pull-requests-model.js` |
| Vues enregistrées : créer, renommer, mettre à jour, supprimer | `C/SavedViewsMenu.tsx` | oui | Gardées par le moteur | vague 2 PR | fait : `views/pull-requests-saved-views.js` |
| Recherche et chargement de la suite | `C/pullRequest/PullRequestsPage.tsx` | oui | Pagination de la forge | forge + vague 2 PR | fait : `views/pull-requests-pages.js` |
| Résumé : description, étiquettes, relecteurs, commentaires | `C/pullRequest/PullRequestSummaryTab.tsx` | oui | `TextView.markdown` | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Modifier titre, description et étiquettes | `C/pullRequest/PullRequestTitleEditor.tsx` | oui | `gh pr edit` | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Mettre la branche à jour avec sa base, par fusion ou rebase | `C/pullRequest/PullRequestBaseBranch.tsx` | oui | `gh pr update-branch` | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Chronologie : commits, commentaires, revues | `C/pullRequest/PullRequestTimelineTab.tsx` | oui | API de la forge | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Onglet Code : diff complet, par commit, arborescence | `C/pullRequest/PullRequestCodeTab.tsx` | oui | Même composant que la vue Diff | forge + vague 2 PR | fait : `views/pull-requests-code.js` |
| Commentaires de ligne en brouillon puis revue envoyée (approuver, commenter, demander des changements) | `C/pullRequest/PullRequestReviewForm.tsx` | oui | Brouillon local, envoi en une fois | forge + vague 2 PR | fait : `views/pull-requests-compose.js` |
| Répondre, résoudre une conversation, réagir | `C/pullRequest/PullRequestResolveThreadButton.tsx` | oui | API de la forge | forge + vague 2 PR | fait : `views/pull-requests-reactions.js` |
| Marquer un fichier vu, « changé » après un push | `C/pullRequest/filesViewedStore.ts` | oui | API GraphQL de GitHub, moteur pour les autres | forge + vague 2 PR | fait : `views/pull-requests-review.js` |
| Checks : état, détail, liens | `C/pullRequest/PullRequestChecksPopover.tsx` | oui | `gh pr checks` | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Artefacts HTML de la révision, rendus ou en source | `C/pullRequest/PullRequestArtifactsTab.tsx` | partiel | Source dans Herdr, rendu dans le navigateur du système | forge + vague 2 PR | écarté : limite de Herdr : pas de vue web |
| Fusionner, fusion auto, file de fusion, choix de la méthode | `C/pullRequest/PullRequestDetailActions.tsx` | oui | `gh pr merge`, avec confirmation | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Fermer, rouvrir, brouillon, prête, annuler par une PR inverse | `C/pullRequest/PullRequestActionsMenu.tsx` | oui | `gh pr` et API | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Supprimer la branche, autoriser les modifications des mainteneurs | `C/pullRequest/PullRequestActionsMenu.tsx` | oui | API de la forge | forge + vague 2 PR | partiel : `views/pull-requests-detail.js` ; manque : autoriser les modifications des mainteneurs |
| Approuver les workflows d'un fork | `C/pullRequest/PullRequestDetailActions.tsx` | oui | API GitHub Actions | forge + vague 2 PR | pas fait |
| Demander une relecture | `C/pullRequest/PullRequestReviewerPicker.tsx` | oui | `gh pr edit --add-reviewer` | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Récupérer la branche dans ce dépôt ou dans un worktree | `C/pullRequest/PullRequestDetailActions.tsx` | oui | `thread.create {worktree, branch}` | forge + moteur | fait : `views/chat-new.js` |
| Corriger dans un thread : checks, conflits, commentaire | `C/pullRequest/PullRequestSummaryTab.tsx` | oui | Prompt préparé | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Poser une question sur la PR à un agent | `C/pullRequest/PullRequestActionsMenu.tsx` | oui | Nouveau thread avec la PR citée | vague 2 PR | fait : `views/pull-requests-detail.js` |
| Nouveaux commits signalés avant fusion ou revue | `C/pullRequest/PullRequestDetailPanel.tsx` | oui | Comparaison du commit de tête | forge + vague 2 PR | fait : `views/pull-requests-detail.js` |
| Piles de PR : couches, fusionner ou rebaser la pile | `C/pullRequest/PullRequestStackMenu.tsx` | oui | Fusion et rebase enchaînés par le moteur ; l'API de pile de GitHub reste à vérifier | forge + vague 2 PR | partiel : `views/pull-requests-detail.js` ; manque : fusionner ou rebaser la pile |
| Guide de lecture écrit par un agent | `C/pullRequest/PullRequestGuideTab.tsx` | oui | `claude -p` en lecture seule | forge + vague 2 PR | pas fait |
| Fermer plusieurs PR en glissant avec `Maj` | `C/pullRequest/PullRequestSpeedActions.tsx` | oui | Suivi de souris, confirmation | vague 2 PR | fait : `views/pull-requests-pages.js` |
| Lier une PR à un thread, voir les threads liés | `C/pullRequest/LinkPullRequestDialog.tsx` | oui | Liens gardés par le moteur | forge + moteur | fait : `views/pull-requests-detail.js` |
| Lien automatique de la PR de la branche | `U/thread-sidebar.md` | oui | `gh pr list --head` | forge | fait : `engine/pull-rounds.js` |
| Créer une PR depuis la branche, texte rédigé par un modèle | `C/GitActionsControl.logic.ts` | oui | `git.createPullRequest`, texte par haiku | moteur + forge | fait : `views/git-dialogs.js` |
| Commit avec choix des fichiers et message rédigé | `C/GitActionsControl.tsx` | oui | `git.commit` ; le choix des fichiers manque au protocole | moteur + écrans | fait : `views/git-dialogs.js` |
| Tirer, pousser, publier un dépôt, initialiser git | `C/GitActionsControl.tsx` | oui | `gh repo create`, `git init` | moteur + forge | partiel : `views/details.js` ; manque : tirer, publier un dépôt, initialiser git |
| Hôtes GitLab, Forgejo, Bitbucket, GitCafe, Origin… | `U/source-control.md` | partiel | GitHub et Azure DevOps d'abord (Johan a `gh`, `az`, `glab`) ; les autres selon besoin | forge | partiel : `engine/forge/` ; manque : tout sauf GitHub et Azure DevOps |

## Issues

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Page des issues de tous les projets | `C/issue/IssuesPage.tsx` | oui | `gh issue list`, `az boards` | forge + vague 2 issues | fait : `views/issues.js` |
| Filtres : ouvertes, à moi, créées par moi, me citant, étiquettes, personnes | `C/issue/IssueListFilterPickers.tsx` | oui | Paramètres de requête | forge + vague 2 issues | fait : `views/issues.js` |
| Recherche, tri, vues enregistrées | `C/issue/issueSavedViews.ts` | oui | Comme les PR | vague 2 issues | fait : `views/issues-model.js` |
| Détail : description, activité, étiquettes, personnes, PR liées | `C/issue/IssueDetailPanel.tsx` | oui | API de la forge | forge + vague 2 issues | fait : `views/issues-detail.js` |
| Commenter, modifier, changer l'état | `C/issue/IssueCommentComposer.tsx` | oui | `gh issue` | forge + vague 2 issues | fait : `views/issues-detail.js` |
| Lier une issue à un thread | `C/issue/IssueThreadLinks.tsx` | oui | Liens gardés par le moteur | forge + moteur | fait : `views/sidebar-menu.js` |
| Commencer un thread depuis une issue | `C/issue/IssueThreadLinks.tsx` | oui | Brouillon avec l'issue citée | vague 2 issues | fait : `views/issues-detail.js` |
| Linear et Jira Cloud | `C/settings/IssueTrackerSettings.tsx` | partiel | API avec clé à saisir ; rien n'est prévu dans le lot forge | forge | pas fait |

## Usage

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Page Usage : coût, tokens ou limites | `C/usage/UsagePage.tsx` | oui | Lecture des transcriptions par le moteur | forge + vague 2 usage | fait : `views/usage.js` |
| Périodes 24 h, 7, 30 et 90 jours | `C/usage/usageShortcuts.ts` | oui | Agrégats par jour et par heure | forge + vague 2 usage | fait : `views/usage.js` |
| Graphique par jour ou par heure, par modèle | `C/usage/UsageProviderChart.tsx` | oui | Barres natives en `div` | vague 2 usage | fait : `views/usage.js` |
| Répartition entrée, cache, sortie et économies du cache | `C/usage/usageBreakdown.ts` | oui | Champs `usage` des transcriptions | forge + vague 2 usage | fait : `views/usage.js` |
| Tableau par modèle, part et coût estimé au tarif API | `C/usage/UsageModelDialog.tsx` | oui | Table de prix dans le moteur | forge + vague 2 usage | fait : `views/usage.js` |
| Prix personnalisés et regroupement de modèles | `C/usage/UsagePriceOverrides.tsx` | oui | Réglages du moteur | forge + vague 2 usage | fait : `views/usage.js`, `views/usage-model.js` |
| Limites par compte : fenêtres, reste, rythme, remise à zéro | `C/usage/UsageLimitsPooled.tsx` | oui | `get_usage` pour chacun des quatre dossiers de compte | forge + vague 2 usage | fait : `views/usage-limits.js` |
| Utiliser un crédit de remise à zéro | `C/usage/UsageLimits.tsx` | partiel | La référence l'exclut pour Claude avec le trousseau macOS | forge | pas fait |
| Adresse du compte masquée, révélée au clic | `C/usage/UsageLimitsPooled.tsx` | oui | État de la vue | vague 2 usage | fait : `views/usage-limits.js` |
| Historique gardé au-delà du nettoyage de Claude | `U/usage.md` | oui | Totaux par jour gardés par le moteur | forge | fait : `engine/usage/store.js` |
| Filtre par fournisseur | `C/usage/UsagePage.tsx` | partiel | Claude seul : filtre par compte et par modèle | vague 2 usage | partiel : `views/usage.js` ; manque : d'autres fournisseurs : par compte et par modèle seulement |
| Accès à l'usage accordé agent par agent | `C/usage/UsageAccessDialog.tsx` | partiel | Sans objet pour un seul agent ; choix des dossiers de compte lus | forge | pas fait |
| Sources de quota externes (hub, HTTP) | `C/settings/UsageProviderSettings.tsx` | partiel | Requête HTTP du moteur, sans besoin connu | forge | pas fait |

## Workflows

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Page : questions en attente, puis toutes les exécutions | `C/workflows/WorkflowInbox.tsx` | oui | Liste native | outils + vague 2 workflows | fait : `views/workflows.js` |
| Répondre à une question au clavier (chiffre puis Entrée), avec motif | `C/workflows/WorkflowInbox.tsx` | oui | `on_key_down` | vague 2 workflows | pas fait |
| Suivi d'une exécution : étapes, agents, durées, parallèles | `C/workflows/WorkflowRunFeed.tsx` | oui | État du moteur ; base existante dans `mods/claude-workflow` | outils + vague 2 workflows | fait : `views/workflows.js` |
| Reprendre, annuler, arrêter | `C/workflows/WorkflowRunFeed.tsx` | oui | Méthodes du lot outils | outils | partiel : `views/workflows.js` ; manque : arrêter un seul workflow : c'est la session du thread qui s'arrête |
| Ouvrir le thread d'une étape en direct | `C/workflows/WorkflowThreadPane.tsx` | oui | Vue de conversation | vague 2 workflows | fait : `views/workflows.js` |
| Filtres par workflow, genre, ordre, exécutions passées sous silence | `C/workflows/WorkflowInbox.tsx` | oui | État de la vue | vague 2 workflows | fait : `views/workflows-model.js` |
| Modifier les définitions dans l'app, erreurs de chargement | `C/workflows/WorkflowDefinitionEditor.tsx` | oui | `Editor` et rechargement par le moteur | outils + vague 2 workflows | pas fait |
| Scripts TypeScript durables avec Effect et reprise par étape | `U/workflows.md` | partiel | Moteur sans dépendance : même idée en JavaScript, scripts de la référence non compatibles tels quels | outils | pas fait |
| Limites de parallélisme et verrous | `U/workflows.md` | oui | File du moteur | outils | pas fait |
| Déclencheurs : intervalle, heure du jour, nouvelle issue ou PR | `U/workflows.md` | oui | Planificateur et relevé de la forge | outils + forge | pas fait |
| Déclencheur par webhook | `U/workflows.md` | partiel | Port local seulement ; une adresse publique demande un tunnel que Johan devrait fournir | outils | pas fait |
| Exécutions qui avancent fenêtre fermée | `U/workflows.md` | partiel | Oui tant que le terminal `hc` du moteur vit ; pas après un redémarrage du Mac sans lancement auto | outils | partiel : `engine/server.js` ; manque : un essai fenêtre fermée |

## Tâches planifiées

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Liste : prochaine exécution, dernière, état, activer | `C/settings/ScheduledTasksSettings.tsx` | oui | Planificateur du moteur | outils + vague 2 tâches | fait : `views/schedule.js` |
| Créer et modifier : titre, prompt, projet, modèle | `C/settings/ScheduledTasksSettings.tsx` | oui | Formulaire natif ; la référence part en accès total sans l'afficher, la copie devrait montrer le mode | outils + vague 2 tâches | fait : `views/schedule-form.js` |
| Horaires : intervalle, heure et jours, une fois | `C/settings/ScheduledTasksSettings.tsx` | oui | Planificateur du moteur | outils | fait : `views/schedule-form.js` |
| Destination : nouveau thread, même thread, session fraîche | `C/settings/ScheduledTasksSettings.tsx` | oui | `thread.create` ou `thread.send` | outils + moteur | partiel : `views/schedule-form.js` ; manque : la session fraîche |
| Dossier : checkout, worktree neuf, chemin précis | `C/settings/ScheduledTasksSettings.tsx` | oui | `workspace` | outils | fait : `views/schedule-form.js` |
| File d'attente ou orientation d'un tour en cours | `U/project-settings.md` | oui | `thread.send {steer}` | outils | partiel : `views/schedule-form.js` ; manque : l'orientation : le message attend toujours la fin du tour |
| Commande préalable : l'agent ne part que si elle sort à 0 | `C/settings/ScheduledTasksSettings.tsx` | oui | `spawn` dans le moteur | outils | fait : `views/schedule-form.js` |
| Lancer maintenant, suspendre, supprimer | `C/settings/ScheduledTasksSettings.tsx` | oui | Méthodes du lot outils | outils + vague 2 tâches | fait : `views/schedule.js` |
| Exécution silencieuse rangée sans alerte | `U/project-settings.md` | oui | Règle du moteur | moteur + outils | pas fait |
| Tâche par webhook : filtres, signature, doublons, livraisons | `C/settings/ScheduledTasksSettings.tsx` | partiel | Logique faisable, mais pas d'adresse publique sans tunnel | outils | pas fait |
| Passage manqué quand le Mac dort | `U/project-settings.md` | partiel | Rattrapage au réveil ; rien ne tourne pendant la veille | outils | fait : `engine/tools/schedule.js` |

## Palette de commandes

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Palette (`mod+k`) : actions, threads récents, projets, réglages | `C/CommandPalette.tsx` | oui | Dialogue `openOverlay`, liste filtrée | vague 2 palette | fait : `views/palette-model.js` |
| Préfixe `>` pour les actions seules | `C/CommandPalette.logic.ts` | oui | Règle de filtre | vague 2 palette | fait : `views/palette-model.js` |
| Recherche dans le contenu des messages | `C/CommandPalette.logic.ts` | oui | `thread.search` | moteur + vague 2 palette | fait : `views/palette.js` |
| Nouveau thread dans… (choix du projet), sans projet | `C/CommandPalette.tsx` | oui | Accueil en brouillon | vague 2 palette | fait : `views/palette.js` |
| Ajouter un projet : dossier local, URL git, dépôt de la forge | `C/CommandPaletteAddProject.tsx` | oui | `pickFolder`, `git clone` | moteur + vague 2 palette | partiel : `views/palette.js` ; manque : la liste des dépôts de la forge : un dossier ou une adresse git |
| Créer un projet neuf, avec dépôt privé en option | `C/CommandPaletteAddProject.tsx` | oui | `git init`, `gh repo create` | moteur + forge | partiel : `views/palette.js` ; manque : le dépôt privé en option |
| Actions du thread ouvert (épingler, ranger, copier, renommer…) | `C/CommandPaletteThreadActions.tsx` | oui | Même table que le menu | vague 2 palette | fait : `views/palette-model.js` |
| Lancer une action de projet | `C/CommandPaletteProjectItems.tsx` | oui | `Project.scripts` | vague 2 palette | fait : `views/palette.js` |
| Changer de thème et d'apparence avec aperçu | `C/CommandPaletteThemeItems.tsx` | oui | `app.theme` | vague 2 palette | fait : `views/palette.js` |
| Aller à un réglage précis | `C/CommandPaletteSettingsItems.tsx` | oui | Index des réglages | vague 2 palette | partiel : `views/palette.js` ; manque : la ligne exacte : la palette ouvre sa section |
| Aller à un fichier, chercher dans le projet | `C/CommandPalette.tsx` | oui | Ouvre les vues Fichiers | vague 2 palette | fait : `views/palette.js` |
| Lier une PR, montrer les éléments liés, montrer les sous-agents | `C/CommandPalette.tsx` | oui | Ouvre le panneau droit | vague 2 palette | fait : `views/palette.js` |
| Redémarrer la session de l'agent | `C/CommandPalette.tsx` | oui | `thread.stop` puis reprise au message suivant | moteur + vague 2 palette | fait : `views/palette-model.js` |
| Copier le lien de prompt, avec dépôt et modèle | `C/CommandPalette.tsx` | oui | Texte copié, sans adresse web | vague 2 palette | pas fait |
| Redirection de ports d'une machine distante | `C/CommandPalettePortForwardItems.tsx` | partiel | `ssh -L` dans un terminal ; sans objet en local | outils | pas fait |
| Ouvrir un dossier WSL | `C/CommandPalette.tsx` | non | Propre à Windows, Johan est sur macOS | aucun | écarté : hors de portée, voir la raison |
| Interface personnalisée à la place de l'app | `U/custom-frontends.md` | partiel | Les layouts et mods Herdr jouent déjà ce rôle | aucun | pas fait |
| Brancher une autre app par MCP | `C/mcp/UseInAnotherAppDialog.tsx` | partiel | Serveur MCP local du moteur ; pas d'accès depuis le cloud | outils | pas fait |
| Diagnostiquer un problème de l'app avec un agent | `U/triage.md` | partiel | Thread préparé sur ce dépôt et les journaux du moteur | vague 2 palette | pas fait |

## Notifications

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Alerte quand un thread finit, échoue ou demande quelque chose | `C/ThreadNotificationCoordinator.tsx` | oui | `notify` dans Herdr, `osascript` pour le système | écrans | fait : `views/notifications.js` |
| Son seul, ou alerte et son | `C/settings/NotificationSettings.tsx` | oui | `playSound` | écrans | fait : `views/notifications.js` |
| Clic sur l'alerte : ouvre le thread | `C/ThreadNotificationCoordinator.tsx` | oui | `action` du toast ; une alerte `osascript` n'ouvre pas le thread | écrans | fait : `views/notifications.js` |
| Pastille sur l'icône du Dock | `C/ThreadNotificationCoordinator.tsx` | oui | `setBadge` | écrans | fait : `views/notifications.js` |
| Rien pour un thread en veille, archivé ou une exécution silencieuse | `C/ThreadNotificationCoordinator.logic.ts` | oui | Règle du moteur | moteur + écrans | partiel : `views/notifications-model.js` ; manque : l'exécution silencieuse |
| Toast dans l'app pour un autre thread que celui affiché | `C/ThreadNotificationCoordinator.tsx` | oui | `notify` | écrans | fait : `views/toasts.js` |
| Titre de fenêtre avec l'état du thread | `U/activity-log.md` | oui | `setWindowTitle` | écrans | fait : `views/chat.js` |
| Notifications sur téléphone | `U/mobile-notifications.md` | non | Demande l'app mobile et son relais | aucun | écarté : hors de portée, voir la raison |

## Thèmes et apparence

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Clair, sombre ou système, un thème pour chaque | `C/settings/ThemeSettings.tsx` | oui | Thèmes et `app.theme` de Herdr | vague 2 réglages | fait : `views/settings-panels.js` |
| Galerie de thèmes avec aperçu | `C/settings/ThemePreviewCircles.tsx` | oui | `themes()` donne les couleurs | vague 2 réglages | fait : `views/settings-panels.js` |
| Créer et modifier un thème, choisir une couleur | `C/settings/ThemeEditorPanel.tsx` | oui | Écrit un `themes/*.json` de Herdr | vague 2 réglages | pas fait |
| Importer un thème VS Code, exporter | `C/settings/ThemeImportDialog.tsx` | oui | Conversion des couleurs vers le format Herdr | vague 2 réglages | pas fait |
| CSS personnalisé | `C/settings/ThemeCssEditor.tsx` | non | Herdr n'a pas de CSS ; les layouts règlent bordures, rayons et ombres | aucun | écarté : hors de portée, voir la raison |
| Image de fond | `U/appearance.md` | oui | `background: { image }` d'un layout | vague 2 réglages | pas fait |
| L'agent peut changer le thème ou la barre latérale | `U/appearance.md` | oui | Outil MCP du moteur, ou fichiers de Herdr | outils | pas fait |
| Cibler un élément à l'écran pour changer sa couleur | `C/settings/themeInspector.ts` | partiel | Pas d'inspection des éléments : liste des couleurs nommées | vague 2 réglages | pas fait |
| Animation des panneaux, durée réglable | `C/settings/PanelAnimationsPreview.tsx` | oui | `.transition` natif dans les mods | vague 2 réglages | pas fait |

## Raccourcis

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Zone suivante : `workspace.focusNext`, `f6`, `mod+f6` | `packages/shared/src/keybindings.ts` | oui | Focus par `FocusHandle` entre blocs | écrans | fait : `client-areas.js` et keys-t3-code.json, à fusionner dans `keys.json` |
| Zone précédente : `workspace.focusPrevious`, `shift+f6`, `mod+shift+f6` | `packages/shared/src/keybindings.ts` | oui | Idem | écrans | fait : `client-areas.js` et keys-t3-code.json, à fusionner dans `keys.json` |
| Barre latérale : `sidebar.toggle`, `mod+b` | `packages/shared/src/keybindings.ts` | oui | `layout.toggle:sidebar`, déjà lié | écrans | fait : keys.json de Herdr |
| Page précédente : `navigation.back`, `mod+[` | `packages/shared/src/keybindings.ts` | oui | Pile de vues | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Page suivante : `navigation.forward`, `mod+]` | `packages/shared/src/keybindings.ts` | oui | Pile de vues | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Tiroir de terminaux : `terminal.toggle`, `mod+j` | `packages/shared/src/keybindings.ts` | oui | `layout.toggle` | vague 2 terminaux | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Panneau droit : `rightPanel.toggle`, `mod+alt+b` | `packages/shared/src/keybindings.ts` | oui | `layout.toggle` | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Agrandir le panneau : `rightPanel.toggleMaximized`, `mod+alt+e` | `packages/shared/src/keybindings.ts` | oui | `layout.resize` | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Carte de détails : `threadPanel.toggle`, `mod+shift+b` | `packages/shared/src/keybindings.ts` | oui | `layout.toggle` | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Nouvel onglet du panneau : `rightPanel.new`, `mod+t` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Diviser à droite : `terminal.split`, `mod+d` | `packages/shared/src/keybindings.ts` | oui | `pane.split:right` | vague 2 terminaux | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Diviser en bas : `terminal.splitVertical`, `mod+shift+d` | `packages/shared/src/keybindings.ts` | oui | `pane.split:down` | vague 2 terminaux | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Dicter : `composer.dictation`, `mod+shift+d` | `packages/shared/src/keybindings.ts` | partiel | Par `ffmpeg` et `whisper-cli` | outils | écarté : décision de Johan |
| Nouveau terminal : `terminal.new`, `mod+n` | `packages/shared/src/keybindings.ts` | oui | `terminal.open` | vague 2 terminaux | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Fermer le terminal : `terminal.close`, `mod+w` | `packages/shared/src/keybindings.ts` | oui | `pane.close` | vague 2 terminaux | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Terminal précédent : `terminal.previous`, `cmd+shift+[` | `packages/shared/src/keybindings.ts` | oui | `tab.prev` | vague 2 terminaux | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Terminal suivant : `terminal.next`, `cmd+shift+]` | `packages/shared/src/keybindings.ts` | oui | `tab.next` | vague 2 terminaux | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Fermer l'onglet du panneau : `rightPanel.close`, `mod+w` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | partiel : `client-commands.js` ; manque : les onglets fixes : la touche ferme un onglet du thread, sinon masque le panneau |
| Rouvrir l'onglet fermé : `view.reopenClosed`, `mod+shift+t` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Ouvrir le diff : `diff.toggle`, `mod+d` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 diff | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Ouvrir le navigateur : `preview.toggle`, `mod+shift+j` | `packages/shared/src/keybindings.ts` | partiel | Ouvre l'aperçu en image ou le navigateur du système | outils | écarté : limite de Herdr : pas de vue web |
| Recharger la page : `preview.refresh`, `mod+r` | `packages/shared/src/keybindings.ts` | partiel | Nouvelle capture | outils | écarté : limite de Herdr : pas de vue web |
| Aller à l'adresse : `preview.focusUrl`, `mod+l` | `packages/shared/src/keybindings.ts` | partiel | Champ d'adresse de la capture | outils | écarté : limite de Herdr : pas de vue web |
| Agrandir la page : `preview.zoomIn`, `mod+=`, `mod++` | `packages/shared/src/keybindings.ts` | partiel | Zoom de la capture | outils | écarté : limite de Herdr : pas de vue web |
| Réduire la page : `preview.zoomOut`, `mod+-` | `packages/shared/src/keybindings.ts` | partiel | Zoom de la capture | outils | écarté : limite de Herdr : pas de vue web |
| Zoom normal de la page : `preview.resetZoom`, `mod+0` | `packages/shared/src/keybindings.ts` | partiel | Zoom de la capture | outils | écarté : limite de Herdr : pas de vue web |
| Chercher dans la page ou le PDF : `preview.find`, `mod+f` | `packages/shared/src/keybindings.ts` | partiel | PDF par `pdftotext` ; page web hors de Herdr | outils | écarté : limite de Herdr : pas de vue web |
| Palette : `commandPalette.toggle`, `mod+k` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 palette | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Aller à un fichier : `filePicker.toggle`, `mod+p` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 fichiers | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Chercher dans le projet : `projectSearch.toggle`, `mod+shift+f` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 fichiers | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Ouvrir Usage : `usage.open`, `mod+u` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 usage | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Choisir un thème : `theme.select`, `mod+alt+a` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 réglages | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Clair, sombre, système : `appearance.cycle`, `mod+alt+shift+a` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 réglages | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Éditeur de thème : `themeEditor.toggle`, `mod+alt+shift+t` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 réglages | pas fait |
| Mettre le brouillon de côté : `composer.stash`, `mod+s` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Arrêter le tour : `thread.stop`, `escape` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` du mod, pour respecter les menus ouverts | écrans | fait : `views/composer.js` |
| Envoyer le premier message en file : `thread.steerQueuedMessage`, `mod+shift+enter`, `ctrl+enter` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Modifier le dernier message en file : `thread.editQueuedMessage`, `alt+arrowup` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` du composeur | écrans | fait : `views/composer.js` |
| Action inverse d'envoi : `composer.sendAlternate`, `mod+enter` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` du composeur | écrans | fait : `views/composer.js` |
| Envoyer en arrière-plan : `composer.sendBackground`, `mod+enter`, `mod+alt+enter` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` du composeur | écrans | fait : `views/composer.js` |
| Envoyer et ouvrir un nouveau thread : `composer.sendAndNewThread`, `mod+alt+enter` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` du composeur | écrans | fait : `views/composer.js` |
| Envoyer et passer au suivant : `composer.sendAndNextThread`, `mod+enter` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` du composeur | écrans | fait : `views/composer.js` |
| Nouveau thread : `chat.new`, `mod+n`, `mod+shift+o` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Nouveau thread dans le checkout : `chat.newLocal`, `mod+shift+n` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Nouveau thread sans projet : `chat.newWithoutProject`, `mod+alt+n` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Chercher dans le thread : `chat.find`, `mod+f` | `packages/shared/src/keybindings.ts` | oui | Commande du mod ; dans un terminal, `cmd-f` reste la recherche de Herdr | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Choix du modèle : `modelPicker.toggle`, `mod+shift+m` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Choix de la machine : `composer.host`, `mod+shift+h` | `packages/shared/src/keybindings.ts` | partiel | Sans objet en local | écrans | pas fait |
| Choix de l'effort : `composer.effort`, `mod+shift+e` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Baisser l'effort : `composer.decreaseEffort`, `ctrl+shift+,` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Monter l'effort : `composer.increaseEffort`, `ctrl+shift+.` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Choix des permissions : `composer.mode`, `mod+shift+a` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Choix du dossier de travail : `composer.workspace`, `mod+shift+x` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Choix de la branche : `composer.branch`, `mod+shift+g` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Reprendre le worktree précédent : `composer.previousWorktree`, `mod+shift+l` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` (`cmd-alt-l` ; `cmd-shift-l` reste le retour au layout d'avant) |
| Copier le numéro de PR : `pullRequest.copyNumber`, `mod+shift+k` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | vague 2 PR | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Fournisseur précédent : `modelPicker.previousProvider`, `mod+shift+arrowup` | `packages/shared/src/keybindings.ts` | partiel | Compte Claude précédent | écrans | écarté : Claude seulement |
| Fournisseur suivant : `modelPicker.nextProvider`, `mod+shift+arrowdown` | `packages/shared/src/keybindings.ts` | partiel | Compte Claude suivant | écrans | écarté : Claude seulement |
| Ouvrir dans l'éditeur préféré : `editor.openFavorite`, `mod+o` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Thread précédent : `thread.previous`, `mod+shift+[`, `ctrl+shift+tab` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Thread suivant : `thread.next`, `mod+shift+]`, `ctrl+tab` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Copier la référence : `thread.copyReference`, `mod+shift+c` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Ranger : `thread.settle`, `mod+shift+s` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Épingler : `thread.pin`, `mod+shift+p` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Annuler la dernière action : `thread.undo`, `mod+z` | `packages/shared/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `views/composer.js` |
| Aller au thread 1 à 9 : `thread.jump`, `mod+1 à mod+9` | `packages/shared/src/keybindings.ts` | oui | Commande du mod avec argument | écrans | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Choisir le modèle 1 à 9 : `modelPicker.jump`, `mod+1 à mod+9` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` du sélecteur, une fois `cmd-1` à `cmd-9` libérés | écrans | fait : `client-commands.js` |
| Usage : coût : `usage.cost`, `c` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` de la vue | vague 2 usage | fait : `client-commands.js` |
| Usage : tokens : `usage.tokens`, `t` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` de la vue | vague 2 usage | fait : `client-commands.js` |
| Usage : limites : `usage.limits`, `l` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` de la vue | vague 2 usage | fait : `client-commands.js` |
| Usage : 24 h : `usage.period.day`, `mod+shift+1` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` de la vue | vague 2 usage | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Usage : 7 jours : `usage.period.week`, `mod+shift+2` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` de la vue | vague 2 usage | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Usage : 30 jours : `usage.period.month`, `mod+alt+3` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` de la vue | vague 2 usage | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Usage : 90 jours : `usage.period.quarter`, `mod+alt+4` | `packages/shared/src/keybindings.ts` | oui | `on_key_down` de la vue | vague 2 usage | fait : keys-t3-code.json, à fusionner dans `keys.json` |
| Machine suivante : `composer.cycleHost`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | partiel | Sans objet en local | écrans | pas fait |
| Citer la sélection : `chat.citeSelection`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `views/chat.js` |
| Tour précédent : `thread.previousTurn`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `views/chat.js` |
| Tour suivant : `thread.nextTurn`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `views/chat.js` |
| Thread visité avant : `thread.recent.next`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `client-recent.js` |
| Thread visité après : `thread.recent.previous`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `client-recent.js` |
| Lu ou non lu : `thread.toggleRead`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `client-commands.js` |
| Fenêtre séparée : `thread.popout`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | partiel | Fenêtre flottante interne | écrans | pas fait |
| Régénérer le titre : `thread.regenerateTitle`, sans touche par défaut | `packages/contracts/src/keybindings.ts` | oui | Commande du mod | écrans | fait : `client-commands.js` |

## Réglages : Général

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Regrouper les copies d'un même dépôt | `R#project-grouping` | oui | Règle du moteur sur `repository` | moteur | pas fait |
| Choisir les entrées de la barre latérale | `R#navigation-entries` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/sidebar.js` |
| Ordre des projets | `R#project-order` | oui | Réglage du moteur | moteur | fait : `views/settings-preferences-model.js`, lu par `views/sidebar-model.js` |
| Section En cours | `R#working-shelf` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/sidebar-model.js` |
| Alertes de threads | `R#thread-notifications` | oui | Réglage du mod | écrans | fait : `views/settings-panels.js` |
| Seulement quand un thread a besoin de toi | `R#notifications-only-when-needed` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/notifications.js` |
| Demandes d'ajout de machine | `R#host-request-notifications` | non | Service en ligne de la référence | aucun | écarté : hors de portée, voir la raison |
| Toasts dans l'app | `R#in-app-notifications` | oui | `notify` | écrans | fait : `views/settings-panels.js` |
| Télémétrie | `R#telemetry` | non | Rien n'est envoyé par la copie : pas de réglage à offrir | aucun | écarté : hors de portée, voir la raison |
| Langue de l'interface | `R#language` | partiel | Textes en français par choix ; pas de catalogue de langues | écrans | pas fait |
| Montrer le consommé ou le restant | `R#usage-limits-show-used` | oui | Réglage du mod | écrans | fait : `views/usage-limits.js` |
| Format de l'heure | `R#time-format` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `ui/format.js` |
| Confirmer le retrait d'épingle | `R#unpin-confirmation` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/sidebar-actions.js` |
| Confirmer l'archivage | `R#archive-confirmation` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/sidebar-actions.js` |
| Confirmer la suppression | `R#delete-confirmation` | oui | `confirmDelete` | écrans | fait : `views/settings-panels.js` |
| Confirmer la fermeture d'un terminal | `R#terminal-close-confirmation` | oui | Dialogue du mod | vague 2 terminaux | fait : `views/terminals.js` |
| Raccourci pour quitter | `R#quit-confirmation` | oui | `cmd-q` relié au mod | écrans | pas fait |
| Recherche dans les réglages, qui mène à la bonne ligne | `C/settings/SettingsSidebarNav.tsx` | oui | Index des lignes, champ `Input` | vague 2 réglages | fait : `views/settings-model.js` |
| Portée d'un réglage : machine et projet, héritage visible, remise à zéro | `C/settings/SettingInheritance.tsx` | partiel | Par projet oui, par machine non : une seule machine | moteur + vague 2 réglages | partiel : `views/settings-projects.js` ; manque : la portée par machine |

## Réglages : Apparence

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Clair, sombre ou système | `R#color-scheme` | oui | Réglage de Herdr | écrans | fait : `views/settings-panels.js` |
| Choix du thème | `R#theme` | oui | `app.theme` | écrans | fait : `views/settings-panels.js` |
| Contraste | `R#setting-appearance-contrast` | partiel | Variante de thème calculée, pas de curseur dans Herdr | écrans | partiel : `views/settings-panels.js` ; manque : celui de l'interface, seul celui des terminaux se règle |
| Opacité de verre | `R#setting-glass-opacity` | partiel | Fond translucide du layout, réglé dans le JSON | écrans | pas fait |
| Largeur du fil | `R#chat-width` | oui | Largeur maximale de la colonne | écrans | fait : `views/settings-preferences-model.js`, lu par `views/chat.js` |
| Largeur des rendus HTML | `R#html-preview-width` | partiel | Largeur de l'image capturée | vague 2 fichiers | écarté : limite de Herdr : pas de vue web |
| Lignes de la carte de détails | `R#thread-details-items` | oui | `Settings.details` | écrans | fait : `views/settings-panels.js` |
| Disposition des éléments d'une ligne de thread | `R#sidebar-row-layout` | oui | Trois lignes réglables | écrans | partiel : `views/sidebar-row.js` ; manque : l'ordre : chaque élément se montre ou se cache |
| Affichage de l'effort (texte ou symbole) | `R#effort-display` | oui | Choix d'icône | écrans | fait : `views/settings-preferences-model.js`, lu par `views/composer.js` |
| Rendu des formules | `R#math-rendering` | partiel | Pas de rendu LaTeX natif | écrans | pas fait |
| Durée des animations de panneaux | `R#panel-animations` | oui | `.transition` | écrans | partiel : `ui/controls.js` ; manque : les panneaux : seuls les interrupteurs glissent |
| Repérer la machine par une couleur ou une icône | `R#environment-identification` | partiel | Utile seulement avec plusieurs machines | écrans | pas fait |
| Police de l'interface | `R#interface-font` | oui | Réglage de Herdr, `fonts()` | écrans | fait : `views/settings-panels.js` |
| Police du composeur | `R#prompt-font` | oui | `font_family` de la vue | écrans | fait : `views/settings-preferences-model.js`, lu par `views/composer.js` |
| Police du code | `R#code-font` | oui | `font_family` de `Editor` | écrans | fait : `views/settings-preferences.js` |
| Police du terminal | `R#terminal-font` | oui | Réglage de Herdr | écrans | fait : `views/settings-panels.js` |
| Polices séparées par zone | `R#separate-fonts` | oui | Réglage du mod | écrans | fait : `views/settings-rows.js` et `views/composer.js` |
| Lissage des polices | `R#font-smoothing` | non | Aucun réglage trouvé dans l'API de Herdr : le rendu est celui de l'app | aucun | écarté : hors de portée, voir la raison |
| Retour à la ligne | `R#word-wrap` | oui | `set_soft_wrap` | écrans | fait : `views/files-document.js` |
| Branche et worktree toujours visibles sous le composeur | `R#composer-context` | oui | État de la vue | écrans | fait : `views/settings-preferences-model.js`, lu par `views/chat.js` |
| Même largeur de panneau pour tous les threads | `R#shared-panel-width` | oui | Le layout a une seule largeur | écrans | fait : layouts/t3-code.json |

## Réglages : Conversation

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Ouvrir au dernier message envoyé | `R#open-threads-at-last-user-message` | oui | `scroll_to_item` | écrans | fait : `views/settings-preferences-model.js`, lu par `views/chat.js` |
| Outils visibles dans le fil | `R#tool-call-visibility` | oui | Filtre de la vue | écrans | fait : `views/settings-panels.js` |
| Annonces de lecteur d'écran | `R#screen-reader-announcements` | partiel | À prouver dans gpui | écrans | pas fait |
| État du thread dans le titre de fenêtre | `R#screen-reader-window-title` | oui | `setWindowTitle` | écrans | fait : `views/settings-preferences-model.js`, lu par `views/chat.js` |
| Skills dans le menu `/` | `R#skills-in-slash-menu` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/composer.js` |
| Composeur mis en forme | `R#composer-rich-text` | partiel | Coloration seulement | écrans | pas fait |
| Entrée envoie ou ajoute une ligne | `R#send-shortcut` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/composer.js` |
| Réduire les images jointes | `R#resize-image-attachments` | oui | `sips` | moteur | fait : `views/settings-preferences-model.js`, lu par `views/composer.js` |
| File ou orientation par défaut | `R#follow-up-behavior` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/composer.js` |
| Où ouvrir sous-agents et discussions annexes | `R#side-thread-open-target` | oui | Réglage du mod | écrans | partiel : `views/side-open.js` ; manque : le choix pour les sous-agents, toujours dans le panneau |

## Réglages : Diffs et pull requests

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Couleurs du diff | `R#diff-color-scheme` | oui | Choix de deux couleurs du thème | vague 2 diff | fait : `views/diff.js` |
| Ignorer les espaces | `R#hide-whitespace-changes` | oui | `ignoreSpace` | vague 2 diff | fait : `views/diff.js` |
| Fichiers dépliés ou repliés | `R#default-diff-file-state` | oui | Réglage du mod | vague 2 diff | fait : `views/diff.js` |
| Empilé ou côte à côte | `R#diff-layout` | oui | Réglage du mod | vague 2 diff | fait : `views/diff.js` |
| Ouvrir seuls sous-agents, PR et diff | `R#proactive-panels` | oui | Réglage du mod | écrans | partiel : `views/side-auto-open.js` ; manque : l'appel dans `views/chat.js`, les réglages restent cachés jusque-là |
| Ouvrir les liens de PR dans l'app | `R#pull-request-links-open-in-app` | oui | Réglage du mod | vague 2 PR | fait : `views/side-links.js` |

## Réglages : Raccourcis clavier

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Voir, changer et désactiver les raccourcis, conflits signalés | `R#keybindings` | oui | `keys()` et écriture de `keys.json` ; les conditions `when` libres n'existent pas dans Herdr | vague 2 réglages | fait : `views/settings-keys.js` |

## Réglages : Voix

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Où transcrire : appareil, machine, service | `R#voice-transcription-destination` | partiel | `whisper-cli` local seulement | outils | écarté : décision de Johan |
| Voix et vitesse de lecture | `R#read-aloud` | partiel | Voix de `say` | outils | pas fait |
| Choix du micro | `R#voice-microphone` | partiel | Liste `avfoundation` de `ffmpeg`, déjà faite dans `benni-cockpit` | outils | écarté : décision de Johan |
| Appui bref ou maintenu pour dicter | `R#dictation-shortcut-mode` | oui | `on_key_down` et `on_key_up` | outils | écarté : décision de Johan |
| Langue de transcription | `R#speech-language` | oui | Option de `whisper-cli` | outils | écarté : décision de Johan |
| Dictionnaire de mots | `R#speech-dictionary` | oui | Prompt initial de `whisper-cli` | outils | écarté : décision de Johan |
| Dictionnaire par projet | `R#speech-project-dictionary` | oui | Idem | outils | écarté : décision de Johan |
| Modèle de nettoyage du texte dicté | `R#speech-post-processing-model` | oui | Appel haiku | outils | écarté : décision de Johan |
| Mot de correction | `R#speech-correction-word` | oui | Consigne du nettoyage | outils | écarté : décision de Johan |
| Filtrer les silences | `R#speech-silence-filtering` | oui | Filtre `silenceremove` de `ffmpeg` | outils | écarté : décision de Johan |
| Retirer les hésitations | `R#remove-filler-words` | oui | Consigne du nettoyage | outils | écarté : dictée refusée par Johan |
| Nettoyer la transcription | `R#speech-post-processing` | oui | Appel haiku | outils | écarté : décision de Johan |
| Son brut sans traitement | `R#voice-raw-audio` | oui | `ffmpeg` enregistre sans filtre | outils | écarté : décision de Johan |
| Modèles de transcription installés | `R#speech-models` | oui | Fichiers de modèles `whisper.cpp` | outils | écarté : décision de Johan |
| Matériel et déchargement du modèle | `R#speech-hardware` | partiel | `whisper-cli` charge le modèle à chaque appel | outils | écarté : décision de Johan |
| Texte affiché pendant la dictée | `R#speech-streaming` | partiel | Découpe en tranches, qualité à prouver | outils | écarté : décision de Johan |
| Tester le micro, niveau sonore | `R#microphone-test` | partiel | Court enregistrement et niveau mesuré par `ffmpeg` | outils | écarté : décision de Johan |
| Tester le modèle | `R#transcription-test` | oui | Un court passage transcrit | outils | écarté : dictée refusée par Johan |

## Réglages : Captures

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Captures de fenêtres | `R#snap-shot-enabled` | partiel | `screencapture` et permission macOS | outils | pas fait |
| Inclure le texte de l'app | `R#snap-shot-accessibility` | partiel | Script d'accessibilité, permission à donner, non prouvé | outils | pas fait |
| Raccourci de capture | `R#snap-shot-shortcut` | non | Pas de raccourci hors de l'app dans Herdr | aucun | écarté : hors de portée, voir la raison |
| Son de capture | `R#snap-shot-sound` | oui | `playSound` | outils | pas fait |
| Flash de capture | `R#snap-shot-flash` | non | Un mod ne dessine pas hors de la fenêtre | aucun | écarté : hors de portée, voir la raison |
| Animation de capture | `R#snap-shot-animations` | non | Même raison | aucun | écarté : hors de portée, voir la raison |

## Réglages : Fournisseurs

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Compacter les longs threads au repos | `R#compact-idle-threads` | oui | `thread.compact` et âge du dernier tour | moteur | fait : `engine/idle-compaction.js`, `views/settings-panels.js` |
| Agents installés, comptes, modèles, variables, version | `R#providers` | partiel | Claude seul, un compte par dossier de configuration | vague 2 réglages | partiel : `views/settings-panels.js` ; manque : les variables et l'installation |
| Sources de quota externes | `R#usage-providers` | partiel | HTTP possible, sans besoin connu | forge | pas fait |
| Générateurs de texte par API | `R#text-generators` | partiel | Appel HTTP avec clé ; haiku par `claude -p` suffit | moteur | pas fait |
| Mettre à jour le CLI tout seul | `R#provider-auto-update` | oui | `claude update`, hors tour en cours | moteur | pas fait |
| Fréquence de vérification du CLI | `R#provider-health-check-interval` | oui | Réglage du moteur | moteur | pas fait |
| Plusieurs comptes Claude, un dossier de configuration chacun | `U/providers-claude.md` | oui | Les quatre dossiers de compte déjà relevés dans le plan | moteur + vague 2 réglages | fait : `views/settings-panels.js` |
| Variables d'environnement par compte, valeurs sensibles masquées | `C/settings/ProviderInstanceCard.tsx` | oui | Fichier privé 0600 du moteur | moteur + vague 2 réglages | pas fait |
| Modèles ajoutés à la main | `C/settings/CustomModelEditor.tsx` | oui | Ajout à `Shell.models` | moteur + vague 2 réglages | pas fait |
| Installer et régler Codex, Grok, OpenCode, Antigravity et agents ACP | `C/settings/AddProviderInstanceDialog.tsx` | non | Le moteur décidé ne parle que le flux de Claude Code ; chaque agent demanderait son propre pilote | aucun | écarté : hors de portée, voir la raison |

## Réglages : Outils

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Serveurs MCP : ajouter, modifier, connecter, couper, par projet | `R#mcp-servers` | oui | `claude mcp` et `mcpServers` ; la connexion OAuth se fait dans un terminal | outils | fait : `views/settings-tools.js` |
| Serveurs trouvés dans la configuration de l'agent | `C/settings/ToolsSettingsPanel.tsx` | oui | Lecture des fichiers de Claude | outils + vague 2 réglages | fait : `views/settings-tools.js` |
| Approbations mémorisées, à révoquer | `C/settings/ToolsSettingsPanel.tsx` | oui | Règles d'autorisation de Claude lues et retirées | moteur + vague 2 réglages | fait : `views/settings-grants.js` |
| Masquer une skill aux agents | `U/tools.md` | partiel | Aucun réglage de Claude vérifié pour ça : à prouver | outils | pas fait |

## Réglages : Threads

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Valeurs par défaut et exceptions par projet | `R#project-defaults` | oui | Couche par projet à ajouter à `Settings` | moteur | fait : `views/settings-projects.js` |
| Modèle par défaut | `R#default-model` | oui | `Settings.defaultModel` | moteur | fait : `views/settings-panels.js` |
| Modèle de repli si le premier est indisponible | `R#fallback-model` | oui | Option `--fallback-model` de Claude | moteur | fait : `views/settings-panels.js` |
| Mode de permission par défaut | `R#default-permissions` | oui | `Settings.defaultRuntimeMode` | moteur | fait : `views/settings-panels.js` |
| Durées de veille proposées | `R#snooze-options` | oui | Réglage du moteur | moteur | pas fait |
| Mettre en veille jusqu'au retour des limites | `R#snooze-limited-threads` | oui | Règle du moteur | moteur | fait : `views/settings-panels.js` |
| Reprendre après une limite atteinte | `R#auto-resume-limited-threads` | oui | Règle du moteur, essais espacés | moteur | fait : `views/settings-panels.js` |
| Ranger les threads inactifs | `R#auto-settle-inactive-threads` | oui | `settleAfterDays` | moteur | fait : `views/settings-panels.js` |
| Ranger quand la PR est fusionnée | `R#auto-settle-merged-threads` | oui | Relevé de la forge | moteur + forge | fait : `views/settings-panels.js` |
| Garder les threads qui ont une PR | `R#keep-threads-with-pull-requests` | oui | Règle du moteur | moteur | pas fait |
| Nombre de jours avant rangement | `R#days-before-auto-settle` | oui | `settleAfterDays` | moteur | fait : `views/settings-panels.js` |
| Réponse en flux ou d'un bloc | `R#response-streaming` | oui | `--include-partial-messages` | moteur | pas fait |
| Où démarre un nouveau thread | `R#new-threads` | oui | `newThreadIn` | moteur | fait : `views/settings-panels.js` |
| Dossier de départ pour ajouter un projet | `R#add-project-starts-in` | oui | Réglage du moteur ; `pickFolder` n'accepte pas de dossier initial | moteur | pas fait |
| Cloner en `hôte/propriétaire/dépôt` | `R#ghq-clone-layout` | oui | Chemin calculé | moteur | pas fait |
| Modèle des titres, branches et commits | `R#text-generation-model` | oui | Réglage du moteur, haiku par défaut | moteur | pas fait |
| Suggérer le prochain message | `R#prompt-suggestions` | oui | Option `--prompt-suggestions` | moteur | pas fait |
| Consignes pour les titres | `R#thread-title-instructions` | oui | Réglage du moteur | moteur | pas fait |

## Réglages : Navigateur

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Accès des agents au navigateur | `R#agent-browser-access` | partiel | Interrupteur de l'outil externe | outils | écarté : limite de Herdr : pas de vue web |
| Profils de navigateur | `R#browser-profiles` | partiel | Profils du Chrome piloté | outils | écarté : limite de Herdr : pas de vue web |
| Profil par défaut | `R#browser-default-profile` | partiel | Idem | outils | écarté : limite de Herdr : pas de vue web |
| Taille d'écran par défaut | `R#browser-default-viewport` | partiel | Paramètre de capture | outils | écarté : limite de Herdr : pas de vue web |
| Zoom par défaut | `R#browser-default-zoom` | partiel | Paramètre de capture | outils | écarté : limite de Herdr : pas de vue web |
| Clair ou sombre par défaut | `R#browser-default-appearance` | partiel | Paramètre de capture | outils | écarté : limite de Herdr : pas de vue web |
| Images par seconde des vidéos | `R#browser-recording-frame-rate` | partiel | Paramètre du Chrome piloté | outils | écarté : limite de Herdr : pas de vue web |
| Touches visibles dans les vidéos | `R#browser-recording-key-presses` | partiel | À dessiner dans la page pilotée | outils | écarté : limite de Herdr : pas de vue web |
| Clics visibles dans les vidéos | `R#browser-recording-mouse-presses` | partiel | Idem | outils | écarté : limite de Herdr : pas de vue web |
| Où ouvrir les liens | `R#browser-link-target` | oui | Navigateur du système | écrans | pas fait |
| Moteur de recherche | `R#browser-search-engine` | non | Sans barre d'adresse intégrée, le réglage n'agit sur rien | aucun | écarté : hors de portée, voir la raison |
| Aperçu flottant automatique | `R#browser-auto-show-floating-preview` | partiel | Image flottante | outils | écarté : limite de Herdr : pas de vue web |

## Réglages : Appareils

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Sources d'appareils | `R#device-sources` | partiel | Machine locale seulement | outils | écarté : limite de Herdr : pas de simulateur |
| Les agents peuvent utiliser les appareils | `R#agent-device-access` | partiel | Interrupteur de l'outil | outils | écarté : limite de Herdr : pas de simulateur |
| Activer les appareils | `R#device-hub` | partiel | Relevé `simctl` et `adb` | outils | écarté : limite de Herdr : pas de simulateur |
| Vérifier Xcode et Android | `R#device-platform-support` | partiel | `xcrun` et `adb` cherchés | outils | écarté : limite de Herdr : pas de simulateur |

## Réglages : Tâches planifiées

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Tâches planifiées | `R#scheduled-tasks` | oui | Voir la section Tâches planifiées | outils | fait : `views/settings-model.js` |

## Réglages : Projets

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Fiche d'un projet : nom, icône, dossiers, épingler, archiver, retirer | `R#project-overview` | oui | `project.change` | moteur | partiel : `views/settings-projects.js` ; manque : l'icône du projet, plusieurs dossiers, le retrait |
| Actions du projet : commande, icône, moment | `R#project-actions` | oui | `Project.scripts` à compléter | moteur | fait : `views/settings-actions.js` |
| Dépôts du projet, dossiers ajoutés | `R#project-repositories` | oui | Réglage du moteur | moteur | partiel : `views/settings-projects.js`, `engine/repositories.js` ; manque : ajouter un dossier au projet |
| Épingler, archiver ou retirer un projet | `C/settings/ProjectSettingsPanel.tsx` | oui | `project.change` ; retirer n'efface aucun fichier | moteur + vague 2 réglages | partiel : `views/settings-projects.js` ; manque : l'archivage et le retrait |
| Importer projets et conversations | `C/settings/ProjectsSettings.tsx` | oui | Indexation déjà faite par le moteur | moteur | fait : `engine/sessions.js` |

## Réglages : Contrôle de source et issues

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Mettre à jour la branche par défaut toute seule | `R#automatic-pull` | oui | `git pull --ff-only` sur checkout propre | moteur | pas fait |
| Retirer les mentions d'agent à la fusion | `R#remove-agent-credits-on-merge` | oui | Message de fusion réécrit | forge | pas fait |
| Méthode de fusion par défaut | `R#pull-request-merge-method` | oui | Réglage du moteur | forge | fait : `views/pull-requests-dialogs.js` |
| Suivis d'issues Linear et Jira | `R#issue-trackers` | partiel | Clé d'API requise | forge | pas fait |
| État des comptes de forge et nouvelle vérification | `R#source-control` | oui | `gh auth status`, `az account show` | forge | fait : `views/settings-forges.js` |
| Style des commits et des PR | `R#source-control-writing-style` | oui | Consignes au modèle | moteur | pas fait |
| Suivre le modèle de PR du dépôt | `R#follow-change-request-templates` | oui | Lecture de `.github` | forge | pas fait |
| Modèle rédacteur | `R#source-control-writer-model` | oui | Réglage du moteur | moteur | pas fait |
| Guides de lecture | `R#review-guides` | oui | Réglage du moteur | forge | pas fait |
| Modèle des guides | `R#review-guide-model` | oui | Réglage du moteur | forge | pas fait |
| Consignes des guides | `R#review-guide-instructions` | oui | Réglage du moteur | forge | pas fait |
| Compte GitHub choisi par organisation ou dépôt | `C/settings/SourceControlAccountSettings.tsx` | oui | `gh auth token --user`, passé en `GH_TOKEN` aux agents | forge | pas fait |
| Jeton de forge saisi dans l'app | `C/settings/SourceControlTokenSettings.tsx` | oui | Fichier privé 0600 | forge | pas fait |

## Réglages : Worktrees

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Garder les worktrees qui ont des modifications locales | `R#storage-worktree-keep-when` | oui | `git status --ignored` avant suppression | moteur | fait : `views/settings-worktrees.js` |
| Nettoyage auto des worktrees : inactifs, rangés, fusionnés, inchangés | `R#storage-worktrees` | oui | Règle du moteur, coupée par défaut | moteur | partiel : `views/settings-worktrees.js` ; manque : l'automatisme : c'est à la demande, après confirmation |
| Dossier des worktrees | `R#storage-worktrees-location` | oui | `Settings.worktreesFolder` | moteur | fait : `views/settings-panels.js` |
| Sous-modules des worktrees | `R#worktree-submodules` | oui | `git submodule update` | moteur | pas fait |
| Partir de la branche distante | `R#start-from-origin` | oui | `git fetch` puis base `origin/…` | moteur | partiel : `views/chat-new.js` ; manque : le réglage : la base se choisit à chaque fois |
| Nom des branches : préfixe, sémantique, consignes | `R#worktree-branch-naming` | oui | Réglage du moteur | moteur | pas fait |

## Réglages : Environnements

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Couper l'environnement local | `R#local-environment` | non | Le moteur local est le seul | aucun | écarté : hors de portée, voir la raison |
| Machines liées pour déléguer | `R#linked-environments` | partiel | `hc machine` existe ; moteur distant à concevoir | moteur | pas fait |
| Ajouter et suivre des machines | `R#remote-environments` | partiel | `machines()` et `hc machine ls` | moteur | partiel : `views/settings-panels.js` ; manque : l'ajout se fait dans les réglages de Herdr |
| Répartir les threads entre machines | `R#load-balancing` | partiel | Dépend d'un moteur distant | moteur | pas fait |
| Lire les PR par une autre machine | `R#pull-request-routing` | non | Un seul jeu de comptes de forge, local | aucun | écarté : hors de portée, voir la raison |

## Réglages : Partage et accès

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Icône de la machine | `R#environment-icon` | partiel | Une seule machine | écrans | pas fait |
| Accès depuis le réseau | `R#network-access` | non | Décision « autonome » : socket Unix local en 0600 | aucun | écarté : hors de portée, voir la raison |
| Accès Tailscale | `R#tailscale-https` | non | Même raison | aucun | écarté : hors de portée, voir la raison |
| Serveur WSL | `R#wsl-backend` | partiel | Sous Windows, le moteur tourne dans la distribution que Herdr utilise pour « Cet ordinateur » (Réglages › Machines) ; sans elle, les écrans le disent. Pas essayé sur un PC Windows | moteur | fait : `client.js`, `install.ps1` |
| Tunnel du service en ligne | `R#t3-connect` | non | Service propre à la référence | aucun | écarté : hors de portée, voir la raison |
| Adresse MCP du moteur | `R#mcp-url` | partiel | Serveur MCP local par commande, sans adresse web | outils | pas fait |
| Approuver les nouveaux appareils | `R#connect-device-approval` | non | Pas d'accès distant | aucun | écarté : hors de portée, voir la raison |
| Garder les webhooks hors ligne | `R#hold-webhooks-while-offline` | non | Il faut un relais allumé en permanence | aucun | écarté : hors de portée, voir la raison |
| Publier l'activité vers le téléphone | `R#publish-agent-activity` | non | Relais et app mobile requis | aucun | écarté : hors de portée, voir la raison |
| Tunnel d'aperçu | `R#preview-tunnel` | non | Pas d'accès distant | aucun | écarté : hors de portée, voir la raison |
| Fiche de cette machine, clients autorisés | `R#connections-environment` | partiel | Nom et état du moteur ; aucun client distant | vague 2 réglages | pas fait |

## Réglages : Secrets

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| 1Password comme source de secrets | `R#secret-providers` | partiel | `op read` (installé) à la demande | outils | pas fait |
| Ajouter une source de secrets | `R#secret-providers-add` | partiel | Formulaire natif | outils | pas fait |

## Réglages : Maintenance

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Lancer le nettoyage tout de suite et voir le compte rendu | `R#storage-delete-now` | oui | Méthode du moteur, confirmation | outils | partiel : `views/settings-worktrees.js` ; manque : autre chose que les worktrees |
| Durée de vie des captures et des journaux | `R#storage-artifacts` | oui | Ménage du moteur | outils | pas fait |
| Chercher les mises à jour du CLI | `R#provider-update-checks` | oui | Comparaison de versions de `claude` | moteur | fait : `views/settings.js` |
| Reprendre les threads après un redémarrage | `R#continue-threads-after-server-update` | oui | `claude --resume` | moteur | partiel : `engine/live-thread.js` ; manque : la reprise sans un nouveau message |
| Garder le Mac éveillé | `R#keep-awake-while-agents-work` | oui | `caffeinate` | outils | fait : `engine/keep-awake.js`, `views/settings-panels.js` |
| Rythme des tâches de fond, batterie | `R#background-activity` | oui | `pmset -g batt`, cadence du moteur | moteur | pas fait |
| Journaux, processus enfants, CPU et mémoire, arrêt d'un processus | `R#diagnostics` | oui | Relevé du moteur, `ps` | outils | partiel : `views/settings-panels.js` ; manque : les processus et leur arrêt |
| Retour d'expérience des agents à l'éditeur | `R#agent-feedback` | non | Destinataire propre à la référence | aucun | écarté : hors de portée, voir la raison |
| Fréquence de `git fetch` | `R#git-fetch-interval` | oui | Réglage du moteur | moteur | fait : `engine/fetch-rounds.js`, `views/settings-panels.js` |
| Compacter la base de données | `C/settings/DatabaseStorageNotice.tsx` | partiel | Pas de base : purge de l'index du moteur | moteur | pas fait |

## Réglages : Diagnostics

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Export OpenTelemetry | `R#telemetry-export` | partiel | Claude Code a son propre export ; rien pour le moteur | outils | pas fait |

## Réglages : Labs

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Barre groupée par projet | `R#boring-sidebar` | oui | Réglage du mod | écrans | fait : `views/sidebar.js` |
| Groupes de threads | `R#thread-groups` | oui | Réglage du moteur | moteur | fait : `views/sidebar-menu.js` |
| Fond coloré des groupes | `R#thread-group-tint` | oui | Réglage du mod | écrans | fait : `views/settings-preferences-model.js`, lu par `views/sidebar.js` |
| Dossiers sur deux lignes | `R#boring-sidebar-multiline` | oui | Réglage du mod | écrans | pas fait |
| Mode diffusion : e-mails, IP et clés masqués à l'écran | `R#broadcast-mode` | oui | Masque par motifs dans les vues ; les terminaux ne sont pas couverts | écrans | partiel : `views/usage-limits.js` ; manque : les adresses IP et les clés |
| Fenêtres de thread séparées | `R#thread-popout-windows` | partiel | Fenêtre flottante interne à Herdr | écrans | pas fait |
| Liens d'invité | `R#guest-links` | non | Service public requis | aucun | écarté : hors de portée, voir la raison |
| Activer les workflows | `R#workflows-beta` | oui | Réglage du moteur | outils | pas fait |
| Nombre d'exécutions passées gardées | `R#workflow-skipped-runs` | oui | Réglage du moteur | outils | pas fait |
| Compactage préparé en arrière-plan | `R#background-compaction-beta` | partiel | Réglage propre à Claude, effet en `claude -p` à vérifier | moteur | pas fait |
| Passerelle MCP avec connexion partagée | `R#mcp-gateway-beta` | partiel | Claude charge déjà ses serveurs ; une passerelle OAuth n'apporte rien à un seul agent | outils | pas fait |
| Hôtes d'appareils Simlock | `R#simlock-hosts` | non | Service tiers de téléphones distants, sans compte connu ici | aucun | écarté : hors de portée, voir la raison |
| Worktrees rapides par copie APFS | `R#worktree-fast-checkout` | oui | `cp -c` puis `git worktree`, à mesurer | moteur | pas fait |

## Réglages : À propos

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Version | `R#app-version` | oui | `updates()` et version du dépôt | vague 2 réglages | fait : `views/settings-panels.js` |
| Canal de mise à jour | `R#update-track` | oui | Stable et Canary déjà dans `benni-settings` | vague 2 réglages | fait : `views/settings-update.js` |
| Installer la commande dans le `PATH` | `R#cli-command` | partiel | Script du moteur, à écrire | outils | pas fait |
| App mobile | `R#mobile-app` | non | Pas de client mobile sans serveur | aucun | écarté : hors de portée, voir la raison |
| Rouvrir la page d'accueil | `R#welcome-page` | oui | Vue du mod | vague 2 réglages | pas fait |
| Politique de confidentialité | `R#privacy-policy` | non | Texte propre au service de la référence | aucun | écarté : hors de portée, voir la raison |
| Licences | `R#open-source-licenses` | oui | Notice MIT à garder pour tout code repris | vague 2 réglages | fait : `views/settings-panels.js` |

## Réglages : Archives

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Threads archivés : chercher, restaurer, supprimer | `R#archive` | oui | `thread.archived` | moteur + vague 2 réglages | fait : `views/settings-panels.js` |

## Accueil et première ouverture

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Accueil « Sur quoi travailler ? » avec choix du projet et composeur | `C/chat/DraftHeroHeadline.tsx` | oui | Vue brouillon de la conversation | écrans | fait : `views/chat-new.js` |
| Aucun projet : ajouter un projet ou commencer sans | `C/NoProjectsHero.tsx` | oui | `project.add`, `pickFolder` | écrans | fait : `views/chat-new.js` |
| Thread sans projet dans un dossier provisoire | `U/thread-sidebar.md` | oui | Dossier créé par le moteur, `workspace: folder` | moteur + écrans | fait : `views/chat-new.js` |
| Projets et conversations existants repris | `C/onboarding/WelcomePage.tsx` | oui | Fait d'office : le moteur indexe les transcriptions Claude | moteur | fait : `engine/sessions.js` |
| Installation et connexion des agents | `C/onboarding/WelcomeAgentSetup.tsx` | partiel | Claude seul : `claude auth login` dans un terminal | vague 2 réglages | partiel : `views/chat.js` ; manque : l'installation : le bandeau ouvre la page d'aide |
| Relier un téléphone | `C/onboarding/WelcomePage.tsx` | non | Pas d'app mobile ni de serveur public dans une copie autonome | aucun | écarté : hors de portée, voir la raison |
| Connexion au compte du service en ligne | `C/onboarding/DesktopSignInStep.tsx` | non | Service propre à la référence | aucun | écarté : hors de portée, voir la raison |

## Sous-agents et outils donnés aux agents

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Sous-agents natifs de Claude suivis en direct | `U/subagents.md` | oui | Événements du flux et transcriptions de sous-agents | moteur + écrans | fait : `engine/live-thread.js` |
| Déléguer à un thread enfant interactif, avec modèle et worktree | `apps/server/src/mcp/toolkits/orchestrator/tools.ts` | oui | Serveur MCP du moteur passé par `--mcp-config` | outils + moteur | pas fait |
| Un agent lit, lance, écrit, attend et range d'autres threads | `apps/server/src/mcp/toolkits/thread/tools.ts` | oui | Mêmes méthodes que les vues | outils + moteur | pas fait |
| Un agent ouvre, lit, commente, relit et fusionne des PR, lit la CI | `apps/server/src/mcp/toolkits/pullRequests/tools.ts` | oui | Méthodes de la forge ; `gh` marche déjà dans `Bash` | outils + forge | pas fait |
| Un agent lit et crée des issues | `apps/server/src/mcp/toolkits/issues/tools.ts` | oui | Idem | outils + forge | pas fait |
| Un agent planifie une tâche | `apps/server/src/mcp/toolkits/orchestrator/tools.ts` | oui | Planificateur du moteur | outils | pas fait |
| Un agent change de worktree en cours de thread | `apps/server/src/mcp/toolkits/worktree/tools.ts` | oui | Reprise de la session dans un autre dossier, à prouver | outils + moteur | pas fait |
| Un agent demande un secret | `apps/server/src/mcp/toolkits/orchestrator/tools.ts` | oui | Carte de saisie, fichier 0600 | outils | pas fait |
| Un agent lit et règle projets et serveurs MCP | `apps/server/src/mcp/toolkits/environment/tools.ts` | oui | Méthodes de réglage du moteur | outils | pas fait |
| Un agent pilote le navigateur d'aperçu | `apps/server/src/mcp/toolkits/preview/tools.ts` | partiel | Playwright ou Claude in Chrome, hors de la fenêtre | outils | écarté : limite de Herdr : pas de vue web |
| Un agent pilote un simulateur | `apps/server/src/mcp/toolkits/device/tools.ts` | partiel | `simctl` et `adb` par `Bash`, image dans le fil | outils | écarté : limite de Herdr : pas de simulateur |
| Un agent publie un rendu HTML | `apps/server/src/mcp/toolkits/html/tools.ts` | partiel | Fichier, image et ouverture externe | outils | écarté : limite de Herdr : pas de vue web |
| Un agent crée des widgets de téléphone | `apps/server/src/mcp/toolkits/homeWidgets/tools.ts` | non | App mobile requise | aucun | écarté : hors de portée, voir la raison |

## Projets et dépôts

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Actions de projet au début du worktree, au rangement, arrêtées au rangement | `U/t3-json.md` | oui | Règles du moteur sur `Project.scripts`, champs à ajouter | moteur | pas fait |
| Fichier de projet partagé dans le dépôt | `U/t3-json.md` | oui | Lecture du même format par le moteur, sans écrire dans le dépôt | moteur | pas fait |
| Projet à plusieurs dépôts découverts dans le dossier | `U/multi-repo-projects.md` | oui | Recherche des `.git` à deux niveaux | moteur | pas fait |
| Commandes de création de worktree propres au projet, approuvées une fois | `C/WorktreeLayoutApprovalDialogHost.tsx` | oui | Approbation gardée par le moteur | moteur + écrans | pas fait |
| Clone en arrière-plan avec progression | `C/ProjectCloneToastCoordinator.tsx` | oui | `git clone --progress` | moteur + écrans | pas fait |
| Icône, emoji ou monogramme de projet | `C/ProjectFavicon.tsx` | oui | `image()` ou texte | moteur + écrans | partiel : `views/sidebar-row.js` ; manque : l'icône et l'emoji |
| Lien de prompt qui ouvre un brouillon prérempli | `U/prompt-links.md` | partiel | Pas de schéma d'URL connu pour un mod : commande `herdr-app do` | écrans | pas fait |

## Reste

| Fonction | Source | Faisable | Équivalent ou raison | Lot | État |
|---|---|---|---|---|---|
| Changer de thread par ordre de visite, comme un `alt-tab` | `C/recentThreads/RecentThreadSwitcher.tsx` | oui | Dialogue natif, `on_modifiers_changed` pour le relâchement de Ctrl | écrans | fait : `views/palette-recent.js` (chaque appui avance ; pas d'attente du relâchement de Ctrl) |
| Précédent et suivant au balayage du pavé tactile | `C/HistorySwipeNavigation.tsx` | partiel | `on_scroll_wheel` horizontal, à prouver | écrans | pas fait |
| Quitter par appui long ou double appui | `C/QuitHoldOverlay.tsx` | oui | `cmd-q` lié à un dialogue du mod | écrans | fait : `client-commands.js`, double appui, et keys-t3-code.json, à fusionner dans `keys.json` |
| Discussion annexe : contexte du parent, cachée de la liste | `C/chat/useSideChat.ts` | oui | `thread.fork` marqué annexe | moteur + écrans | fait : `views/sidebar-choices.js` |
| Transfert de contexte lors d'une reprise impossible | `U/portable-handoffs.md` | oui | Résumé borné de la transcription, écrit par le moteur | moteur | pas fait |
| Capture d'une fenêtre jointe au brouillon | `U/snap-shot.md` | partiel | `screencapture`, permission macOS à donner ; pas de texte d'accessibilité | outils | pas fait |
| Raccourci de capture actif hors de l'app | `U/snap-shot.md` | non | `keys.json` n'agit que quand Herdr a le clavier | aucun | écarté : hors de portée, voir la raison |
| Navigateur par défaut du système | `U/default-browser.md` | non | Herdr n'est pas un navigateur | aucun | écarté : hors de portée, voir la raison |
| Version web et app mobile | `U/README.md` | non | Le moteur parle sur un socket Unix local, décision « autonome » | aucun | écarté : hors de portée, voir la raison |
| Politique d'administration de l'entreprise | `U/managed-policy.md` | non | Dépend des serveurs gérés de la référence ; Claude garde ses propres réglages gérés | aucun | écarté : hors de portée, voir la raison |
| Ligne de commande pour threads, usage et workflows | `U/cli.md` | partiel | Petit script sur le socket du moteur | outils | pas fait |
| Reprise des threads après un redémarrage | `U/updating.md` | oui | `claude --resume` au lancement du moteur | moteur | partiel : `engine/live-thread.js` ; manque : la reprise sans un nouveau message |
| Mac gardé éveillé pendant qu'un agent travaille | `C/desktop/RunningThreadKeepAlive.tsx` | oui | `caffeinate` | outils | fait : `engine/keep-awake.js` et `views/palette.js` |

## État le 22/12/2026

Relevé dans le code et les captures. « Fait » nomme le fichier où le lire ; « partiel » dit ce qui manque. Les raccourcis demandent de fusionner `keys-t3-code.json` dans `keys.json`.

| Surface | fait | partiel | pas fait | écarté |
|---|---:|---:|---:|---:|
| Barre latérale | 45 | 3 | 3 | 1 |
| Conversation | 40 | 9 | 9 | 3 |
| Composeur | 41 | 2 | 4 | 2 |
| Carte de détails | 23 | 0 | 0 | 0 |
| Panneau droit | 18 | 1 | 1 | 8 |
| Terminaux | 11 | 2 | 0 | 0 |
| Diff | 16 | 0 | 0 | 0 |
| Fichiers | 19 | 3 | 0 | 2 |
| Pull requests | 26 | 4 | 2 | 1 |
| Issues | 7 | 0 | 1 | 0 |
| Usage | 9 | 1 | 3 | 0 |
| Workflows | 4 | 2 | 6 | 0 |
| Tâches planifiées | 7 | 2 | 2 | 0 |
| Palette de commandes | 10 | 3 | 5 | 1 |
| Notifications | 6 | 1 | 0 | 1 |
| Thèmes et apparence | 2 | 0 | 6 | 1 |
| Raccourcis | 68 | 1 | 4 | 10 |
| Réglages : Général | 13 | 1 | 3 | 2 |
| Réglages : Apparence | 13 | 3 | 3 | 2 |
| Réglages : Conversation | 7 | 1 | 2 | 0 |
| Réglages : Diffs et pull requests | 5 | 1 | 0 | 0 |
| Réglages : Raccourcis clavier | 1 | 0 | 0 | 0 |
| Réglages : Voix | 0 | 0 | 1 | 17 |
| Réglages : Captures | 0 | 0 | 3 | 3 |
| Réglages : Fournisseurs | 2 | 1 | 6 | 1 |
| Réglages : Outils | 3 | 0 | 1 | 0 |
| Réglages : Threads | 10 | 0 | 8 | 0 |
| Réglages : Navigateur | 0 | 0 | 1 | 11 |
| Réglages : Appareils | 0 | 0 | 0 | 4 |
| Réglages : Tâches planifiées | 1 | 0 | 0 | 0 |
| Réglages : Projets | 2 | 3 | 0 | 0 |
| Réglages : Contrôle de source et issues | 2 | 0 | 11 | 0 |
| Réglages : Worktrees | 2 | 2 | 2 | 0 |
| Réglages : Environnements | 0 | 1 | 2 | 2 |
| Réglages : Partage et accès | 0 | 0 | 3 | 8 |
| Réglages : Secrets | 0 | 0 | 2 | 0 |
| Réglages : Maintenance | 3 | 3 | 3 | 1 |
| Réglages : Diagnostics | 0 | 0 | 1 | 0 |
| Réglages : Labs | 3 | 1 | 7 | 2 |
| Réglages : À propos | 3 | 0 | 2 | 2 |
| Réglages : Archives | 1 | 0 | 0 | 0 |
| Accueil et première ouverture | 4 | 1 | 0 | 2 |
| Sous-agents et outils donnés aux agents | 1 | 0 | 8 | 4 |
| Projets et dépôts | 0 | 1 | 6 | 0 |
| Reste | 4 | 1 | 4 | 4 |
| **Total** | **432** | **54** | **125** | **95** |

## Décompte

| Surface | oui | partiel | non | Total |
|---|---:|---:|---:|---:|
| Barre latérale | 45 | 6 | 1 | 52 |
| Conversation | 49 | 11 | 1 | 61 |
| Composeur | 43 | 6 | 0 | 49 |
| Carte de détails | 22 | 1 | 0 | 23 |
| Panneau droit | 19 | 9 | 0 | 28 |
| Terminaux | 13 | 0 | 0 | 13 |
| Diff | 15 | 1 | 0 | 16 |
| Fichiers | 17 | 7 | 0 | 24 |
| Pull requests | 31 | 2 | 0 | 33 |
| Issues | 7 | 1 | 0 | 8 |
| Usage | 9 | 4 | 0 | 13 |
| Workflows | 9 | 3 | 0 | 12 |
| Tâches planifiées | 9 | 2 | 0 | 11 |
| Palette de commandes | 14 | 4 | 1 | 19 |
| Notifications | 7 | 0 | 1 | 8 |
| Thèmes et apparence | 7 | 1 | 1 | 9 |
| Raccourcis | 70 | 13 | 0 | 83 |
| Réglages : Général | 15 | 2 | 2 | 19 |
| Réglages : Apparence | 15 | 5 | 1 | 21 |
| Réglages : Conversation | 8 | 2 | 0 | 10 |
| Réglages : Diffs et pull requests | 6 | 0 | 0 | 6 |
| Réglages : Raccourcis clavier | 1 | 0 | 0 | 1 |
| Réglages : Voix | 12 | 6 | 0 | 18 |
| Réglages : Captures | 1 | 2 | 3 | 6 |
| Réglages : Fournisseurs | 6 | 3 | 1 | 10 |
| Réglages : Outils | 3 | 1 | 0 | 4 |
| Réglages : Threads | 18 | 0 | 0 | 18 |
| Réglages : Navigateur | 1 | 10 | 1 | 12 |
| Réglages : Appareils | 0 | 4 | 0 | 4 |
| Réglages : Tâches planifiées | 1 | 0 | 0 | 1 |
| Réglages : Projets | 5 | 0 | 0 | 5 |
| Réglages : Contrôle de source et issues | 12 | 1 | 0 | 13 |
| Réglages : Worktrees | 6 | 0 | 0 | 6 |
| Réglages : Environnements | 0 | 3 | 2 | 5 |
| Réglages : Partage et accès | 0 | 3 | 8 | 11 |
| Réglages : Secrets | 0 | 2 | 0 | 2 |
| Réglages : Maintenance | 8 | 1 | 1 | 10 |
| Réglages : Diagnostics | 0 | 1 | 0 | 1 |
| Réglages : Labs | 8 | 3 | 2 | 13 |
| Réglages : À propos | 4 | 1 | 2 | 7 |
| Réglages : Archives | 1 | 0 | 0 | 1 |
| Accueil et première ouverture | 4 | 1 | 2 | 7 |
| Sous-agents et outils donnés aux agents | 9 | 3 | 1 | 13 |
| Projets et dépôts | 6 | 1 | 0 | 7 |
| Reste | 6 | 3 | 4 | 13 |
| **Total** | **542** | **129** | **35** | **706** |

## Les dix fonctions qui manqueraient le plus à Johan

Pour quelqu'un qui mène 3 à 6 agents à la fois, dans l'ordre. C'est un jugement, pas une mesure.

1. **La barre latérale qui dit qui a besoin de toi** : sections, statut en direct, non lu. Sans elle, il faut ouvrir chaque thread.
2. **Approuver et répondre sans chercher** : approbations, questions et plans dans le fil, demandes des sous-agents remontées dans le parent.
3. **File d'attente ou orientation pendant un tour**, et « envoyer puis passer au suivant ».
4. **Un worktree par thread**, préparé, nommé et nettoyé tout seul : c'est ce qui permet le parallèle dans un même dépôt.
5. **La surveillance de PR** : l'agent repart seul sur un check rouge, un commentaire ou un conflit.
6. **Le diff du tour et de la branche, avec commentaires de ligne** envoyés au composeur en une fois.
7. **Les limites par compte et la reprise automatique** : plusieurs agents vident une fenêtre de 5 heures d'un coup.
8. **Le panneau des sous-agents** : qui tourne, depuis quand, ouvrir, arrêter.
9. **Les alertes ciblées** : notification, son et pastille du Dock seulement quand un thread finit ou attend.
10. **Ranger et mettre en veille**, avec réveil automatique et annulation, pour garder une liste courte.

Les dix sont faisables. Trois reposent sur un point encore à vérifier : la réponse aux questions par `answers` (2), l'interruption et l'orientation en stream-json (3), l'approbation rattachée au bon sous-agent (2).

## Raccourcis par défaut en conflit avec `keys.json`

Comparaison faite par script entre `packages/shared/src/keybindings.ts` (macOS, `mod` = `cmd`) et les sections `global`, `terminal` et `layout:benni` de `~/.config/herdr-app/keys.json`, lu sans y toucher. **30 touches** sont prises, pour 45 commandes de la référence. La section `terminal` n'a aucun conflit.

Les propositions passent par une section `layout:t3-code` : elle l'emporte sur `global`, et les autres layouts gardent leurs touches. La section `terminal`, elle, vaut pour tous les layouts : y changer `cmd-w` ou `cmd-n` se verrait partout. Les conditions fines (`when`) n'existent pas dans `keys.json` ; le mod les traite avec `on_key_down`.

| Touche | Aujourd'hui dans Herdr | Dans la référence | Proposition |
|---|---|---|---|
| `cmd-t` | `tab.new` | `rightPanel.new` | Dans `layout:t3-code` : nouvel onglet du panneau. Garder `tab.new` dans la section `terminal` |
| `cmd-w` | `tab.close` | `terminal.close`, `rightPanel.close` | Dans `layout:t3-code` : fermer l'onglet du panneau. Section `terminal` : `pane.close` |
| `ctrl-tab` | `tab.next` | `thread.next` | Dans `layout:t3-code` : thread suivant |
| `ctrl-shift-tab` | `tab.prev` | `thread.previous` | Dans `layout:t3-code` : thread précédent |
| `cmd-shift-]` | `tab.next` | `thread.next`, `terminal.next` | Thread suivant ; `tab.next` reste dans la section `terminal` |
| `cmd-shift-[` | `tab.prev` | `thread.previous`, `terminal.previous` | Thread précédent ; `tab.prev` reste dans la section `terminal` |
| `cmd-]` | `agent.next` | `navigation.forward` | Page suivante ; `agent.next` fait double emploi avec thread suivant |
| `cmd-[` | `agent.prev` | `navigation.back` | Page précédente ; même raison |
| `cmd-shift-l` | `layout.switch` | `composer.previousWorktree` | Garder `layout.switch` jusqu'à la bascule (retour de secours), puis donner la touche au worktree précédent |
| `cmd-n` | `space.new` | `terminal.new`, `chat.new` | Nouveau thread ; nouveau terminal dans la section `terminal` |
| `cmd-p` | `mod.open:picker` | `filePicker.toggle` | Aller à un fichier ; l'ancien sélecteur est remplacé par la palette |
| `cmd-shift-p` | `app.palette` | `thread.pin` | Épingler ; la palette de Herdr reste joignable depuis la nouvelle palette (`cmd-k`) |
| `cmd-d` | `pane.split:right` | `terminal.split`, `diff.toggle` | Ouvrir le diff ; `pane.split:right` dans la section `terminal`, où les deux apps font pareil |
| `cmd-shift-d` | `pane.split:down` | `terminal.splitVertical`, `composer.dictation` | Dicter, si la dictée est livrée ; `pane.split:down` dans la section `terminal` |
| `cmd-shift-enter` | `pane.zoom` | `thread.steerQueuedMessage` | Envoyer le premier message en file ; `pane.zoom` dans la section `terminal` |
| `cmd-b` | `layout.toggle:sidebar` | `sidebar.toggle` | Rien à changer : même action |
| `cmd-=` | `app.zoom_in` | `preview.zoomIn` | Garder le zoom de Herdr : la référence ne prend la touche que dans son navigateur |
| `cmd-+` | `app.zoom_in` | `preview.zoomIn` | Idem |
| `cmd--` | `app.zoom_out` | `preview.zoomOut` | Idem |
| `cmd-0` | `app.zoom_reset` | `preview.resetZoom` | Idem |
| `cmd-1` | `tab.select:1` | `thread.jump.1`, `modelPicker.jump.1` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-2` | `tab.select:2` | `thread.jump.2`, `modelPicker.jump.2` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-3` | `tab.select:3` | `thread.jump.3`, `modelPicker.jump.3` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-4` | `tab.select:4` | `thread.jump.4`, `modelPicker.jump.4` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-5` | `tab.select:5` | `thread.jump.5`, `modelPicker.jump.5` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-6` | `tab.select:6` | `thread.jump.6`, `modelPicker.jump.6` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-7` | `tab.select:7` | `thread.jump.7`, `modelPicker.jump.7` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-8` | `tab.select:8` | `thread.jump.8`, `modelPicker.jump.8` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-9` | `tab.select:9` | `thread.jump.9`, `modelPicker.jump.9` | Thread de même rang ; choix du modèle quand son sélecteur est ouvert |
| `cmd-shift-k` (section `layout:benni`) | `layout.toggle:cockpit` | `pullRequest.copyNumber` | Copier le numéro de PR ; pas de conflit si le nouveau layout ne reprend pas le cockpit |

Hors de ces sections : `cmd-shift-m` (choix du modèle) est pris par `layout:jarvis`, seulement quand ce layout est affiché. `cmd-f` n'est pas dans `keys.json`, mais Herdr s'en sert pour chercher dans un terminal ; la référence ne le prend pas dans un terminal, donc pas de conflit.
