# La session libre

Une **session libre** est un agent lancé dans un projet sur un prompt seul, sans issue : un worktree détaché
sur la base, où l'agent crée lui-même sa branche. omac l'observe (statut, questions, état git) mais ne la
livre pas, ne l'inscrit pas dans la boucle et ne lui renvoie rien ; la carte propose « Ouvrir la PR » ou
« Pousser » sur un clic. C'est une ligne `tasks` comme une autre, de mode `free`. Dans un projet sans dépôt, elle
tourne dans son sous-dossier `ROOT/.omac/sessions/<nom>/`, le dossier du projet donné à l'agent, sans git
(« Un projet sans dépôt » dans [PROJECTS.md](PROJECTS.md)). Elle peut démarrer sur un **métier** : un spécialiste
décrit par un fichier Markdown (ci-dessous).

## Le démarrage

- **Points de départ** : le composer de l'accueil (`HomeComposer`, `packages/code/web/src/Dashboard.tsx`), à côté de
  l'envoi au compagnon et de la création d'une issue, qui appelle le verbe
  `free-start` (`root`, `prompt`, `agent?`, `env?`, `metier?` ; `packages/base/core/actions.ts`, `packages/code/core/flows.ts`) ; la CLI
  `omac free ROOT "prompt" [--agent A] [--env E] [--metier M] [--repo RÔLE]` (`--repo` : l'un des dépôts du projet,
  #1526). Le menu du composer propose le métier quand la
  cible est une session libre (les lignes `metier` de `start-options` sans numéro), aucun par défaut. Le verbe exécute la primitive `free-start`. Le compagnon
  n'en lance pas : une session libre suppose que l'utilisateur pilote.
- **`free_start ROOT PROMPT_FILE [AGENT [ENV [METIER]]]`** (`packages/code/lib/free.sh`) :
  1. refuse un prompt vide, un env, un agent ou un métier inconnu du projet (un métier à l'en-tête invalide est
     refusé avec l'erreur du registre) ;
  2. crée un worktree détaché sur `origin/<base>` (`sess_worktree_create_detached`), rangé sous
     `~/.omac/worktrees/<projet>/free-<slug du prompt>-<4 hex>` ;
  3. `worktree_prepare` (les `.env` copiés, `omac deps`) ;
  4. écrit les kv par chemin `start-mode=free`, `start-at` et `free-title` (la première ligne du prompt,
     titre de la carte) ;
  5. copie le prompt seul dans `$(project_state prompts)/<id>-free-<slug>.md` ; avec un métier, le brief du
     prompt `metier` (`prompts/metier.md`) à la place, et les kv `metier`, `agent-connectors` et `claude-model` ;
  6. lance l'agent (`PROJECT_AGENT_MODE=prompt`, `PROJECT_AGENT_FLOW=free`) sous le nom
     `<label>-free-<slug>` (`PROJECT_AGENT_NAME`), puis l'environnement en arrière-plan (`project_launch`),
     sans retenir l'agent.
  Il n'appelle ni `budget_gate`, ni `stack_gate`, ni `loop_autopilot_enroll`, ni `issue_assign_self`.
- **L'environnement** est celui du projet (`project_env_pick`) ; `env=none` (ou `PROJECT_START_ENV=none`)
  ne monte aucune pile. Sans `--env` et sans terminal (un agent qui lance `omac free`), pas de menu
  (`free_env_pick`) : l'env par défaut du projet (`PROJECT_START_ENV`), sinon son dernier, sinon `local`.
- **La clé de la ligne est le chemin** : elle ne change pas quand l'agent crée sa branche (`git switch -c`).
- **La machine** (#1904) : « Lancer un agent » a un champ *Machine*, absent sans worker. Il est sur ce serveur par
  défaut, même pour un projet à `PROJECT_WORKER`, et propose aussi *Automatique* et chaque worker, avec les mêmes
  libellés que le Start (§ 7 de [WORKERS.md](WORKERS.md)). Un worker hors ligne, pas à jour ou jamais connecté
  reste grisé dans la liste, avec sa raison.
  Le champ `machine` de `free-start` vaut :
  - absent, `-` ou `vps` : ce serveur ;
  - `auto` : `pickMachine`, et ce serveur quand le worker choisi par omac refuse avant tout bail ;
  - le nom d'un worker : la session libre y part par un bail, sans issue ni branche GitHub, en trois temps.
    1. Le VPS écrit le brief avec la primitive `free-brief` (`packages/code/lib/worker.sh`). Ce brief est le
       prompt, ou celui du métier suivi du prompt ; la primitive donne aussi le modèle du métier et le compte du
       pool (`pool_worker_pick`).
    2. Le Core prend le bail `ROOT#free-<slug>-<4 hex>` avec le titre de la session (`task_leases.title`), puis
       envoie au worker `task-start` sans branche.
    3. Le worker crée le worktree `free-<slug>-<4 hex>` détaché sur `origin/<base>` et lance l'agent dans le
       flow `free` (kv `start-mode=free`, `free-title`).

  Le brief du worker porte aussi les ressources, les consignes (`AGENTS.md` d'un dossier) et les fichiers du projet
  (`worker_project_rules`), qu'une session ici reçoit par son prompt système. Un projet dossier sans dépôt (#1917) part
  aussi sur un worker : `free-brief` donne un `repo` vide et le nom du dossier, et le worker ne clone rien. Il lance
  la session dans `~/Projets/<dossier>/.omac/sessions/free-<slug>-<4 hex>` (`project_session_dir`, le dossier
  `~/Projets/<dossier>` créé s'il manque), en env `local` sans pile, comme `free_start` ici. Les fichiers du projet
  restent sur le serveur, demandés par `omac files list|get`.

  La carte de la session libre lit le titre et le mode `free` de la ligne `remote-tasks` (`observe.ts`). Rien
  n'est livré : `proof_deliver_applies` s'arrête sur un worktree sans branche, et `freeSession` côté Core. Le bail
  se termine par Nettoyer ou Abandonner, qui envoient `worktree-remove` au worker. Un worker perdu est attendu ou
  abandonné ; il n'est pas repris ailleurs, faute de branche poussée.

## Session libre, bot

| | Session libre | Bot |
| --- | --- | --- |
| Ce que c'est | un agent sur un prompt, avec ou sans métier | le compagnon d'un projet doté d'un métier (`PROJECT_BOT_METIER`) |
| Durée | s'arrête quand le travail est fait | permanent : dort entre deux routines ou messages, se reprend |
| Ce qu'il rend | ses commits, sa PR qu'il ouvre lui-même | ses rapports de routine dans la boîte, ses documents en artefacts, des propositions |
| Combien | autant qu'on veut | un par projet |

Le bot : « Bots » dans `docs/ARCHITECTURE.md`.

## Les métiers

Un **métier** est un agent spécialisé (OMAMI), décrit par un fichier `metiers/<nom>.md` au format des agents de
Claude Code : un en-tête YAML, puis son prompt.

```markdown
---
name: tracking
description: Audite, corrige et vérifie le tracking d'un client (GTM, GA4, Ads, CRM)
connectors: [Acme_Analytics]
skills: [acme-audit]
model: opus
recipe: tracking
---
Tu es le spécialiste tracking… (méthode, pièges, format du rapport ; sandbox : jamais de publication)
```

- **L'en-tête** : `name` (obligatoire, celui du fichier : minuscules, chiffres, `-`, `_`), `description`
  (obligatoire, une ligne, montrée dans le menu du cockpit), `connectors` (les connecteurs claude.ai que reçoivent
  ses agents, et eux seuls : le nom avec `_` pour ses espaces, comme dans ses outils `mcp__claude_ai_<nom>__…`), `skills` (les compétences Claude
  Code que l'agent doit utiliser), `model` (`opus`, `sonnet`, un nom complet ; absent : celui de Claude),
  `recipe` (la recette du projet, pas encore lue), `routines` (les routines
  par défaut du métier quand il fait un bot, `[{name, cron, prompt}]` ; ignorées par la session libre). Les listes sont en
  YAML (`[a, b]`). Le prompt suit l'en-tête : la méthode, les pièges connus, ce que le spécialiste ne fait
  jamais, le format du rapport.
- **Où** (communs à tous les projets, #1517) : ceux d'omac dans `metiers/` (livrés : `tracking`, `seo`, `code`…),
  les valeurs par défaut, en anglais, et leur traduction dans `metiers/<langue>/` (`metiers/fr/`), lue quand omac parle
  cette langue (#2120 ; sans traduction, l'anglais). Une traduction garde le `name`, les connecteurs, les skills, le
  modèle, les cadences et l'ordre des routines et des préférences : seuls les textes changent (`metiers.test.ts` le
  vérifie) ; un métier que l'utilisateur modifie ou écrit va dans le dossier d'état,
  `STATE/metiers/<nom>.md`, hors du dépôt d'omac, et gagne sur celui d'omac du même nom pour tous les projets, même
  invalide (son erreur est dite, celui d'omac n'est pas pris à sa place), et dans toutes les langues : il n'est jamais traduit. L'écran Nouvel agent en écrit un :
  **+ Écrire un métier** (`POST /api/metier/create`, `writeMetier`), sans jamais remplacer un métier existant.
  Réglages › Métiers modifie le prompt, la description, le modèle et les connecteurs d'un métier (`saveMetier`,
  `POST /api/metier/save`) : le fichier commun en place, celui d'omac devient une copie commune ; « Revenir à celui
  d'omac » supprime la copie (`revertMetier`). Les commandes trouvent le dossier d'état par `OMAC_SERVE_STATE`
  (`metiers_node`, `packages/code/lib/metier.sh`). Compatibilité : un `.omami/metiers/<nom>.md` d'un dépôt reste lu pour
  un métier propre au projet (un nom qu'aucun métier commun n'a) ; une copie d'un métier commun n'est plus lue :
  `migrateProjectMetiers`, au démarrage de `omac serve`, en a fait les connecteurs du projet et dit dans la boîte un
  prompt ou un modèle qui différait, le fichier restant dans le dépôt.
- **Aucun outil d'une installation dans les métiers livrés** (#2126) : omac est public, un métier livré ne nomme donc que des
  connecteurs que tout le monde peut avoir. `seo`, `growth` et `tracking` n'en nomment aucun : leur texte part des outils
  que l'agent a vraiment, et l'utilisateur allume les siens dans Réglages › Métiers. Ils nommaient avant ceux d'une agence :
  une installation qui les a les garde, avec la skill, dans `STATE/metiers-kept.json` (`{métier: {connectors, skills}}`),
  ajouté au métier livré à la lecture (`shared`), sous les réglages du workspace et du projet ; la copie de
  l'utilisateur, elle, ne reçoit rien. `omac metier keep` (`metier_keep`, `keptTools`) l'écrit une seule fois, au démarrage
  d'`omac serve` ou avant la première lecture d'un métier : il compare les connecteurs et les skills des comptes Claude aux
  empreintes gardées dans `metiers.ts`, qui ne publient aucun nom. Sans projet (une installation neuve) : `{}`. Aucun
  connecteur connu sur aucun compte : rien n'est écrit, la lecture suivante redemande.
- **Par workspace** (#1684, [WORKSPACES.md](WORKSPACES.md)) : un métier est commun (ci-dessus) ou propre à un
  workspace, `STATE/metiers/<workspace>/<nom>.md` ; seuls les projets de ce workspace le voient et le prennent
  (`projectScope`, par où passent la tâche, le bot, la session libre, le spécialiste et les sources du tri). Un nom
  commun ou d'omac est refusé pour un métier de workspace, et un nom qu'un workspace garde pour un métier commun.
- **Les connecteurs d'un projet** (#1517) : seuls les connecteurs se règlent par projet, parce qu'un connecteur est
  souvent celui d'un client. Le réglage `PROJECT_METIER_CONNECTORS` (`{"code": {"add": ["Figma"], "remove": []}}`,
  écrit depuis la page du projet, `POST /api/project/metier-connectors`, `setProjectConnectors`) ajoute ou retire des
  connecteurs à un métier pour les seuls agents du projet : les connecteurs d'un agent sont ceux du métier commun,
  plus les ajouts du projet, moins ses retraits (`withChange`, `metiers.ts connectors ROOT NOM`). Entre les deux, son
  workspace (#1684) ajoute ou retire les siens pour tous ses projets (colonne `connectors` de `workspaces`,
  `POST /api/workspace/metier-connectors`) : métier → workspace → projet, le projet a le dernier mot.
- **En quelques mots** (#1491) : **+ Métier** dans Réglages › Métiers, et **+ Écrire un métier** de l'écran Nouvel
  agent, prennent quelques mots ; **Enrichir** fait écrire le métier entier par un agent (`POST /api/metier/draft`, un
  job `draft:metier` du Core, `omac metier draft ROOT IDEA_FILE`, `packages/code/lib/metier.sh`, prompt `metier-draft`,
  `claude -p` comme le brouillon d'une issue, `OMAC_DRAFT_CMD`, outils Read, Grep et Glob seuls). Le prompt reçoit deux
  métiers d'omac en exemple, les ressources du projet, les connecteurs claude.ai de son compte, les skills installées
  (celles du compte Claude du projet et de `.claude/skills/` du checkout) et les noms déjà pris. `draftMetier`
  (`metiers.ts draft`) ne garde que ce que le projet peut donner et dit le reste (connecteur ou skill inconnus, modèle
  ou routine invalides, nom corrigé ou déjà pris) ; une réponse vide ou illisible laisse les mots en description. Le
  brouillon s'ouvre dans l'éditeur, son nom modifiable : **rien n'est écrit avant Enregistrer** (`writeMetier`, qui
  refuse un nom pris, celui d'un métier d'omac compris). **Ré-enrichir** sur un métier ouvert envoie une consigne et le
  métier tel qu'il est dans l'éditeur ; le nouveau brouillon remplace l'éditeur, toujours sans rien écrire.
- **Le lecteur** : `packages/code/core/metiers.ts`, seul à lire ces fichiers (`listMetiers`, `findMetier`,
  `metiersOf` ; `metiers.ts list [ROOT]`, `metiers.ts show ROOT NOM`, `metiers.ts connectors ROOT NOM`), testé par
  `metiers.test.ts`. Un en-tête invalide est refusé avec le fichier et le champ en cause.
- **Ce que reçoit la session** :
  - le brief (prompt `metier`) : le prompt du métier, ses compétences, ses connecteurs, la consigne de rendre son rapport par `omac report`, puis la demande de l'utilisateur ;
  - son modèle (`--model`, kv `claude-model`, gardé pour les reprises) ;
  - ses connecteurs, ceux du métier tels quels : **le métier décide seul** (#1490). La liste est gardée dans le
    kv `agent-connectors` du worktree (`-` : aucun) et relue à chaque lancement (`project_connector_settings`,
    `packages/agents/lib/accounts.sh`). Une session libre sans métier reçoit ceux du métier `code` du projet.

## Ce que la session libre ne reçoit pas

**Le brief est le prompt de l'utilisateur, seul** (précédé de celui du métier s'il y en a un). Aucun des blocs du brief d'une tâche : l'issue
(`prompts/issue.md`, `change.md`), ses pièces jointes, le groupe, le contrat d'acceptation, les leçons, les
mêmes fichiers, le handoff de la boucle, « Work environment », la QA dans la PR, les limites du setup, le
bloc de mode, `report.md`, `tests.md`, `language.md`. Ni `concise-chat.md`, ni
`--permission-mode plan`, ni le serveur MCP du rôle tâche (`project_claude_mcp`) : elle a le rôle `specialist`, qui ne donne que les outils `artifact` et `line_report` (refusé sans ligne « À faire »). Le CLI lit lui-même
`AGENTS.md` / `CLAUDE.md` à la racine du worktree.

**Gardés** : la mémoire du projet (`autoMemoryDirectory`), les hooks (statut, checkpoint, Supervisor,
commandes), `crossSessionInbound: refuse`, la question que pose l'agent, le checkpoint par tour, les
notifications de fin de tour, l'endormissement de l'agent inactif (rouvrir la session reprend sa
conversation, `--resume`).

| Mécanisme | Pour une ligne `mode=free` |
| --- | --- |
| Livraison à l'arrêt (`proof_deliver_applies`, `packages/code/lib/proof.sh`) | refusée (`sess_free`) : ni commit automatique, ni précheck, ni push, ni PR, ni « Non livré » |
| `takeDeliveryRequests` (`packages/code/core/deliver.ts`) | la demande est jetée (`freeSession`), seconde barrière côté Core |
| Question forcée « pas encore sur GitHub » (`packages/code/core/observe.ts`) | jamais posée |
| `watch_prs` : conflit, CI rouge | notés et notifiés, jamais envoyés à l'agent (`watch_free`, `packages/code/lib/watch.sh`) |
| Retours sur une PR (`pr_feedback_text`) | finissent par le prompt `pr-push-free` au lieu de « omac pousse à ton arrêt » |
| Boucle (`decide`, `packages/code/core/loop.ts`) | n'agit jamais sur elle, même sur une branche `12-x` |
| Reprise (`resume_text`) | ne s'applique pas |
| Budget, contrat, leçons | absents : rien n'est appelé sans numéro |
| Anomalies (`packages/code/lib/anomaly.sh`) | s'appliquent |
| Supervisor | s'applique tel quel, garde-fou de worktree compris ; le numéro vaut `-` dans le journal |

L'agent peut pousser et ouvrir sa PR lui-même (la garde des tâches ne règle pas le push, #1321), par
exemple avec `omac ship WORKTREE` une fois sa branche créée.

## La règle des deux propositions

`freeProposals(task)` (`packages/code/web/src/delivery.ts`, pure) lit les colonnes de la ligne `tasks` : `branch` (vide si
détaché), `ahead`, `dirty`, `pr` et ce qui n'est pas poussé (`pendingPush`). Dans l'ordre :

1. Branche vide (worktree détaché) → **aucune proposition** ; le chip dit « pas de branche » si `ahead > 0`.
2. Pas de PR, `ahead > 0` et arbre propre → **« Ouvrir la PR »** (verbe `ship` : il pousse puis ouvre la
   PR) ; « Pousser » en action secondaire s'il reste des commits non poussés.
3. Une PR ouverte et des commits non poussés → **« Pousser »** (verbe `push`), qui met la PR à jour.
4. Pas de PR, des commits non poussés et un arbre modifié → « Pousser » seul, avec le chip
   « modifications non commitées » : `ship` refuse un arbre modifié.
5. Sinon → rien.

Ce sont les verbes `push` et `ship` d'une tâche ; `ship_pr_text` titre la PR d'après le dernier commit, sans
`Closes`. Sur la carte (`packages/cockpit/web/src/List.tsx`), un chip « Libre » remplace le numéro d'issue ; libellés : clés
`free.*` de `i18n/`.

Une ligne « À faire », ou une tâche d'Asana de « Mes tâches » (#2109), confiée à un agent est une session libre sans métier, sur ce serveur (#2108) : elle a en plus l'outil
`line_report`, sa fin est dite par sa ligne (ni carte, ni attente quand son tour finit), et le panneau du projet ne la
liste que si elle attend une réponse. « La liste « À faire » » dans [ARCHITECTURE.md](ARCHITECTURE.md).

## Le cycle de vie

Rien ne disparaît tout seul ; la boucle n'en supprime aucune.

- **PR fusionnée ou fermée** : la ligne passe en `cleanup` ; ✕ Nettoyer (verbe `clean`) retire le worktree
  et ne ferme aucune issue.
- **Abandon** : le verbe `discard` ferme une PR ouverte, supprime la branche locale et distante, et accepte
  un worktree détaché.
- **Session sans commit, agent arrêté** : stage `idle`, retirée par ✕.

**Pas de passage d'un type à l'autre.** Une session libre ne devient pas une tâche (il faudrait inventer
une issue après coup) : l'utilisateur ouvre une tâche et cite la branche ou la PR de la session. Une tâche
qu'on veut mener sans cadre se met en pause (`park`).

L'état : la valeur `free` du kv `start-mode` (`sess_free`, `packages/agents/lib/sess.sh`), projetée dans la colonne `mode`
de `tasks` ; aucune table propre ([TRANSITIONS.md](TRANSITIONS.md)).
