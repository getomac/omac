# #1131 — Leçons partagées par les agents d'un projet

## Contexte
Le besoin et le modèle de données sont fixés par l'issue. Ce plan ne tranche que les inconnues et l'ordre de travail.

## Inconnues tranchées

1. **Format et place de l'injection pour Claude.** `issue_prompt` (`lib/github.sh:310`) écrit le fichier du brief, et `issue_start_agent` le donne tel quel à Claude (`PROJECT_AGENT_PROMPT`). Il suffit donc d'un seul point d'injection : juste après le texte de l'issue, sur le modèle de `issue-contract`, on ajoute `prompt_render lessons "lessons=…"`. Le prompt `prompts/lessons.md` (registre `lessons|prompts/lessons.md|{lessons}||0`) contient l'en-tête « Lessons this project's agents learned, approved by the user », la liste à puces et la règle « no client names or figures from another client ». Les leçons sont aussi ajoutées à la fin du dossier de relecture (`loop_review_dossier`) et du prompt QA (`lib/qa.sh:107`), sans placeholder nouveau dans `loop-review` ni `qa`, pour ne pas casser les surcharges existantes. Sans leçon active, rien n'est ajouté.
   Le rendu passe par `core_node core/lessons.ts STATE inject ROOT MAX_BYTES`, sur le modèle de `qa_calibration` : la commande choisit les leçons actives de ce ROOT seul, s'arrête au budget et enregistre `last_injected_at` et `injections`. Elle reste donc le seul écrivain.
2. **« Relecture renvoyée puis passée ».** Pas besoin de toucher à `core/loop.ts` : `{fixes}` du dossier de relecture compte déjà les renvois (`REVIEW_FEEDBACK` passe par `omac loop feedback`, que la boucle compte comme fix). `prompts/loop-review.md` dira : « si fixes > 0 et que tu approuves, appelle d'abord `lesson_propose` avec une phrase, ou rien ». Pour cela, le rôle `review` reçoit `lesson_propose`, et la règle « exactly one call » est assouplie pour ce seul outil.
   CI rouge corrigée : `prompts/pr-ci-failed.md` invite à `omac report --lesson "…"` une fois la correction faite, si la cause apprend quelque chose de durable.
3. **Autopilote** : je retiens le défaut de l'issue. Aucune leçon ne devient active sans l'utilisateur, même en autopilote.

## Hypothèses à corriger
- Les « routines proposées par défaut » ne sont pas créées toutes seules : `prompts/routines/*.md` est la liste que propose le sélecteur de routines. `lessons-review.md` y apparaît donc comme un modèle à choisir, comme `weekly-audit.md`. Pour que la routine puisse lire les leçons, j'ajoute `omac lessons list [--json]` (lecture seule).
- Il n'existe aucun motif de secret côté TS : ils sont en bash (`redact_secrets`, `lib/anomaly.sh`). Je les recopie dans `core/lessons.ts` sous forme de regex (`github_pat_`, `sk-`, `AKIA`, `gh[pousr]_`, `Bearer`, `NAME=valeur` dont le nom contient un mot de secret).

## Étapes
1. **Migration `core/migrations/051.sql`** : la table `lessons` (id, root, text, source, path, number, state, at, decided_at, last_injected_at, injections), un index (root, state), et `ALTER TABLE inbox_messages ADD COLUMN lesson_id INTEGER`.
2. **`core/lessons.ts`**, seul écrivain, sur le modèle de `core/inbox.ts` :
   - `proposeLesson` : texte nettoyé, une phrase de 300 caractères au plus, source dans `review|ci|user|agent`. Les doublons du même root (`proposed`/`active`) sont écartés : texte normalisé (minuscules, sans accents ni ponctuation), puis Jaccard sur les mots ≥ 0,8. Une proposition gardée crée une carte d'inbox par `postMessage` (avec `lessonId`).
   - `acceptLesson(id, text?)` sert à accepter et à modifier. Il refuse un secret et un dépassement de budget (« merge or archive first »).
   - `refuseLesson`, `archiveLesson`, `restoreLesson`, `listLessons(root)`, `injectLessons(root, maxBytes)`.
   - Une décision marque la carte d'inbox comme lue et l'archive.
   - Le CLI fournit `propose JSON_FILE`, `inject ROOT MAX` et `list ROOT [--json]`.
   - `core/inbox.ts` : `postMessage` accepte `lessonId` ; `listMessages` ajoute `lesson {id, state, text}` par LEFT JOIN.
3. **Propositions** : `--lesson TEXT` dans `omac report` (`lib/proof.sh`, source `agent`, ou `ci` quand on est sur une PR en CI rouge si c'est lisible facilement, sinon `agent`). Outil MCP `lesson_propose` (`core/mcp.ts`, rôles orchestrateur et review ; source `review` pour la review). `cmd_lessons` dans `lib/lessons.sh` avec `list`, routé dans `bin/omac` et ajouté à `cmd_help`.
4. **Rappel** : `prompts/lessons.md` et son entrée de registre, `lessons_block ROOT` en bash, branché dans `issue_prompt`, `loop_review_dossier` et le prompt QA. Ajout de `OMAC_LESSONS_MAX_BYTES` (2000) dans `config.sh.example` et `core/settings.ts`.
5. **Prompts déclencheurs** : `loop-review.md`, `pr-ci-failed.md`, `report.md` (mention de `--lesson`) et la nouvelle routine `prompts/routines/lessons-review.md`, qui ne fait que proposer : fusionner, archiver ce qui n'a pas servi depuis 30 jours, faire passer dans AGENTS.md par une PR.
6. **Serveur** : `GET /api/lessons?root=` et `POST /api/lessons/decide {id, action: accept|refuse|archive|restore, text?}` dans `core/server.ts`, avec leurs cas dans `tests/serve_test.py`.
7. **Cockpit** :
   - Dans `Messages.tsx`, une carte qui porte une leçon `proposed` affiche le texte modifiable (textarea) et les boutons Accepter, Modifier et Refuser (`Button`, `Pill`).
   - Une section « Leçons » dans la fiche d'un projet (`Projects.tsx`) liste les leçons actives et archivées, avec archiver et restaurer, plus sa démo `Lessons.demo.tsx`.
   - Les clés vont dans `i18n/en.tsv` et `fr.tsv`.
8. **Docs** : `docs/ARCHITECTURE.md`, `docs/TRANSITIONS.md` (états proposed→active/archived, refus = suppression ou état `refused` à garder pour l'anti-doublon : je garde `refused` comme 4ᵉ état interne non injecté), `CONTRIBUTING.md`, les deux README, et la ligne « Leçons » de la carte des sous-systèmes d'`AGENTS.md`.

## Vérification
- `cd core && npm run check && node --test lessons.test.ts mcp.test.ts inbox.test.ts` :
  - `lessons.test.ts` couvre proposer, doublon, accepter, modifier, refuser, archiver, plafond, secret ;
  - il vérifie aussi que l'injection ne rend que le root demandé, plafonnée en octets, et compte les injections (c'est le test du rendu du brief) ;
  - `lesson_propose` a son cas dans `mcp.test.ts`.
- `python3 tests/serve_test.py` pour les routes.
- `tests/run.sh i18n locals` et `--changed`, la syntaxe bash et ShellCheck.
- `cd web && npm run check`, sans build complet (mémoire limitée).
