# Le tri entrant

Chantier « tri entrant » (projet Agence). But : l'utilisateur ne prompte presque plus les agents ; il voit une liste
**classée** de décisions, souvent avec le travail déjà préparé. Chaque fil de mail, invitation d'agenda, changement
Asana et fil Slack (#1566) passe par un petit modèle (Haiku) qui le trie (**ignorer /
informer / décider**, avec sa confiance) ; un élément à décider ou incertain passe à un second modèle (Sonnet) qui le
reclasse, croise les sources et prépare la décision en **proposition** (Accepter / Modifier / Refuser, ou « à faire
par l'utilisateur ») ; des **préférences** semées au départ puis apprises des réponses rendent le tri juste ; tout
tourne sur les abonnements Claude Code.

Ce document est la conception ; le découpage en issues est dans `docs/TRIAGE-issues.md`. Il tient compte
du prototype réel du chantier (un échantillon anonymisé de trois jours ouvrés, trié à la main et noté, hors de ce
dépôt) : ses mesures sont résumées au § 1 bis. Le prototype des fonctions pures qui fixent les choix (score de
classement, regroupement des réponses) est dans `docs/triage-prototype/`
(`node --test docs/triage-prototype/triage.test.ts`) : à reprendre dans `packages/conversation/core/triage.ts` et
`packages/cockpit/web/src/rank.ts`, pas du code de production.

## 1. Ce qu'on réutilise, et ce qui manque

| Existant | Rôle dans le tri | Ce qui manque |
| --- | --- | --- |
| Routines (`routines.ts`, `routineRunner.ts`, `routine.sh`) : un `claude -p` éphémère à heure fixe, un à la fois, tenu par le budget (`usage_blocked`, code 75), ses tokens gardés dans `routine_runs` | **Le sondage** : une routine Haiku sur une cadence, avec les connecteurs claude.ai (seul moyen de lire Gmail, l'agenda, Asana) ; **la préparation** : une routine Sonnet | Le résultat d'une routine est toujours un message de la boîte : il faut qu'une routine puisse rendre une **enveloppe JSON** traitée par le Core (un *handler*), recevoir un **complément de prompt** calculé (curseurs, déjà vus, contexte, leçons), n'avoir que des **outils de lecture**, et en lancer une autre à sa suite |
| Métier et bot (`metiers.ts`, `seedRoutines`, `bot.sh`, `OMAC_HOOKS_ROUTINE_AGENT`) : le métier décide des connecteurs, du modèle, des routines du projet | **La configuration propre à l'Agence** : quelles sources, quelles requêtes, quels outils de lecture, quels modèles, quelles **préférences de départ** | Un bloc `triage:` dans l'en-tête du métier, semé comme les routines ; la copie du métier dans le projet (`.omami/metiers/`) porte ce qui est propre au projet |
| Propositions (`agentProposals.ts`, outil `propose`, type `external`, `tellAgent`) | **La décision préparée** : un mail de réponse, une échéance Asana déplacée ; à l'acceptation, le compagnon du projet (qui a les connecteurs) l'exécute tel qu'accepté | `importance`, `due_at`, `item_id` ; un type **`manual`** (une action que l'utilisateur fait lui-même : se connecter à un compte avant sa désactivation, ajouter un membre à une équipe) ; une **question à trancher d'abord** sur toute proposition ; le rôle MCP qui permet à une routine de proposer |
| Boîte (`inbox.ts`), Mailbox (`Mailbox.tsx`, dossier `asks`), Dashboard (`DashboardPage.tsx`, « À traiter ») | **La liste** | Un tri par score et non par date ; les éléments « à savoir » et « ignorés » |
| Leçons (`lessons.ts`, `lessons_block`, `lesson_propose`) : proposées, validées par l'utilisateur, injectées dans les briefs | **Les préférences** : celles de départ (proposées au premier passage), puis une leçon proposée d'elle-même après trois réponses du même genre | La source `triage`, une portée (`scope`) pour qu'une leçon de tri n'encombre pas le brief d'un agent de code |
| Usage (`usage.sh`, `usage_blocked`, `OMAC_USAGE_STOP`), `routine_runs.input_tokens/output_tokens/cost_usd` | **Le coût** : mesuré par run sans rien ajouter ; les runs tenus au-delà du seuil | Une somme par jour dans la vue du tri |

Le coffre de credentials (#1580, « Le coffre de credentials » dans `docs/ARCHITECTURE.md`) donne à omac ses propres
accès à Google, Slack et Asana (`credential(root, type)`) : première brique pour que le sondage lise les sources sans
les connecteurs claude.ai (les sources, puis la chaîne du tri, viennent ensuite). Il sert aussi à écrire sur Slack
(#1587) : une réponse Slack acceptée part au nom de l'utilisateur avec son token (`xoxp-`), sans modèle.

Sans application Google, Gmail et l'agenda se lisent par les connecteurs du compte Claude (#2130, « Les sources » dans
`docs/ARCHITECTURE.md`) : la lecture seule change, le tri et la préparation restent les mêmes.

Rien de neuf pour l'exécution : **aucune écriture externe sans proposition acceptée**, et c'est le compagnon, déjà
briefé pour ça (`prompts/bot`, règle des écritures), qui l'exécute. Le tri ne fait que lire et proposer.

## 1 bis. Ce que le prototype réel a appris

- **Volumes** (un jour ouvré) : ~25 fils en boîte, ~20 fils hors boîte (rangés par des filtres), moins d'un événement
  d'agenda neuf, ~5 changements Asana, tous faits par l'utilisateur lui-même. Pas de connecteur Slack.
- **Haiku seul** : ~43 % des éléments justes, ~26 % de bonne classe mais un travail préparé qui demande du contexte,
  ~30 % ambigus ou pièges (plus près de 60 % de facile comptés en fils, dès qu'une règle couvre les notifications et
  les formulaires). Sur les décisions, il manque surtout celles qui **croisent deux sources** (une date de mise en
  ligne annoncée par mail contredit trois échéances Asana ; un point annoncé par mail n'est pas dans l'agenda), les
  consignes implicites (un transfert sans texte) et les relances.
- **Les pièges** : « Urgent » dans l'objet d'un fil clos (il faut trier sur le **dernier message** et savoir qui a parlé
  en dernier) ; l'utilisateur **en copie** d'un fil mené par l'associé (presque toujours `informer`) ; un mail
  automatique au nom d'une vraie personne ; les traces des tests de l'utilisateur (réinitialisations de mot de passe
  pendant une migration), indiscernables d'un signal de sécurité sans le savoir.
- **Asana** n'apporte presque rien de neuf (l'utilisateur pose lui-même ses échéances) : son rôle est **la charge et les
  échéances** ; une décision y naît d'un **conflit** avec une autre source, ou d'une surcharge (une douzaine
  d'échéances sur quatre jours).
- **Les décisions réelles ne sont pas toutes des mails** : se connecter à un compte avant sa désactivation, ajouter un
  membre à une équipe d'hébergement, replanifier ; et plusieurs portent une question à trancher avant d'agir (« faut-il
  s'engager auprès du partenaire avant que le client ait validé l'offre ? »).
- **La taille des fils** : un fil répondu porte toutes ses citations (un fil de 7 messages pèse ~200 Ko, un autre
  dépasse la limite de sortie de l'outil) ; `get_thread` au format `MINIMAL` (un extrait par message) suffit pour
  trier (~6 k tokens pour 25 messages).

D'où les trois changements de la conception : la **confiance** (l'incertain va à Sonnet), le **contexte croisé** donné à
la préparation, et les **préférences de départ** au lieu d'attendre trois refus.

## 2. Architecture par brique

L'ordre des briques est tenu : le moteur du tri est générique (`conversation` : routines, propositions, boîte,
leçons) et ne nomme ni issue, ni PR, ni worktree, ni « Agence » ; ce qui est propre au projet passe par le **métier**
(brique `code`, `metiers.ts`) et sa copie dans le projet.

### conversation (générique)

- **`packages/conversation/core/triage.ts`** (nouveau, seul écrivain de `triage_sources`, `triage_items`,
  `triage_context`) :
  - `triageBrief(db, root, now)` : le complément de prompt d'un sondage : par source, son curseur (§ 3) et les id déjà
    vus depuis ; les leçons actives de portée `triage` du projet ;
  - `ingest(db, root, envelope, now)` : valide l'enveloppe (zod) ; un élément est un **fil** (Gmail), un **événement**
    (agenda) ou une **tâche** (Asana), clé `(root, source, external_id)` ; il est inséré, ou **retrié** quand son
    dernier message (son `updated`, son `modified_at`) a changé ; avance le curseur de chaque source ; remplace l'instantané
    du contexte quand l'enveloppe en porte un ; rend les id à préparer ;
  - `prepareBrief(db, root, now)` : les éléments `decide` et incertains non préparés, les `inform` neufs depuis la
    dernière préparation (leur résumé seul), le contexte croisé (échéances Asana ouvertes à 14 jours, agenda à 7 jours),
    la charge (`overload` : les jours où les échéances s'entassent), les leçons de tri, les séries de modifications à
    transformer en leçon (§ 6) ;
  - `prepared(db, …)` : la préparation rend, par élément, son verdict final (elle peut reclasser), la proposition qui
    le couvre ou rien ; `reclassify(db, itemId, verdict, now)` (la correction de l'utilisateur) ;
  - `overload(deadlines, now)`, `counterpart`, `genreKey`, `preferenceSignals` (purs) ; `answersOf(db, root)` ;
  - `registerRoutineHandler('triage', …)` et `('triage-prepare', …)` (§ 4) ;
  - CLI : `node triage.ts STATE_DIR brief ROUTINE_ID`.
- **`routines.ts`** : colonnes `handler` et `mcp_role` ; `registerRoutineHandler(name, { brief?, finish, after?,
  timeoutSeconds? })` ; `finishRun` passe le résultat au handler quand la routine en a un (le handler décide s'il pose un
  message : un sondage sans décision n'en pose aucun, une enveloppe illisible pose une erreur comme aujourd'hui) ;
  CLI `routines.ts STATE_DIR brief ID`.
- **`routineRunner.ts`** : après un run, `after(db, routine)` du handler rend les routines à lancer aussitôt
  (`runNow`) ; le délai de garde par handler (5 min pour un sondage au lieu de 30).
- **`packages/conversation/lib/routine.sh`** : `ROUTINE_TOOLS`, rempli par le crochet `OMAC_HOOKS_ROUTINE_AGENT`,
  remplace les motifs « tout le connecteur » de `claude_connector_tools` par une liste d'outils nommés (les seuls outils
  de lecture) ; une routine à `mcp_role` reçoit `omac mcp --role ROLE --root ROOT` dans sa config MCP ; le prompt
  reçoit, après la tâche, la sortie de `routines.ts brief ID`.
- **`agentProposals.ts`** :
  - colonnes `importance` (0–3), `due_at`, `item_id`, `question` ;
  - **`question`** : une question à trancher avant d'agir, montrée en tête de la carte ; l'utilisateur y répond par
    un texte qui accompagne son acceptation (ou sa modification) et que l'agent reçoit dans `answerText` ; sans
    réponse, il refuse ou laisse la carte ;
  - un type **`manual`** (`action`, `where`, `steps` modifiable) : une action que l'utilisateur fait lui-même, sans
    aucun outil ; « Accepter » s'y lit « Fait » (le `run` ne fait rien et note la date), « Refuser » s'y lit « Je ne le
    ferai pas » ; l'agent est prévenu comme pour une autre ;
  - le type **`task`** (#1602, enregistré par la brique code) : une demande de travail sur un projet déclaré ayant un
    dépôt devient la carte de lancement d'une tâche (projet, dépôt, issue existante ou titre et corps à créer, mode
    suggéré et sa raison, lien de la source) ; le brief de la préparation liste ces projets (`codeProjects`), et une
    carte vers un projet sans dépôt est refusée ;
  - le type **`companion`** (#1751, enregistré par la brique code) : une demande de travail hors code pour un projet
    déclaré qui a un compagnon (remplir les meta d'un site depuis une feuille Drive, un document, un réglage) est
    confiée à ce compagnon : `project`, `request` (ce qui est demandé, les contraintes citées, les liens), `source` ;
    le brief liste ces projets (`companionProjects`), une carte vers un autre est refusée. Acceptée (« Transmettre au
    compagnon »), omac transmet la demande à ce compagnon comme `companion_tell`, une seule fois ; il la fait et répond
    sur la source par ses propres cartes. Un bug ou un changement de code garde sa carte `task` ;
  - la double proposition reste refusée comme aujourd'hui.
- **`inbox.ts`** : colonnes `importance`, `due_at` (un message `important` vaut 2 quand rien n'est donné).
- **`lessons.ts`** : source `triage` ; colonne `scope` (`''` pour tous les agents, `triage` pour le tri seul) ;
  `injectLessons(db, root, max, at, scope)` ; `lessons_block` (agents de tâche) exclut la portée `triage`.
- **`mcp.ts`** : un rôle `triage` (la routine de préparation) : `triage_items` (les éléments à préparer, les autres
  éléments du même fil et les propositions qui les couvrent déjà), `triage_settle` (le verdict final d'un élément,
  quand elle reclasse sans proposer), `triage_hand` (confier un élément au compagnon d'un projet, § 8 bis), `propose`
  (avec `item`, `importance`, `due`, `question`), `lesson_propose` ; `importance`, `due` et `question` ajoutés à
  `propose` pour tous les rôles. Le compagnon (rôle `orchestrator`) a `propose` avec `item` et `triage_settle` pour
  les seuls éléments qui lui sont confiés.
- **Prompts** : `packages/conversation/prompts/routines/triage-poll.md` (le sondage, § 4),
  `triage-prepare.md` (reclasser l'incertain, croiser les sources, préparer, écrire une leçon d'une série de
  modifications).

### cockpit (générique)

- **Routes** (`packages/cockpit/core/api.ts`) : `GET /api/triage?root=` (les sources : dernier sondage, erreur ; les
  éléments par verdict, les 7 derniers jours ; les tokens des runs de tri du jour), `POST /api/triage/item`
  (`{id, verdict}` : reclasser), `POST /api/triage/handed` (`{id, closing}` : `done` ou `ignore`, fermer un message
  confié resté sans carte). `GET /api/agent-proposals` et les messages de la boîte rendent `importance`, `dueAt`,
  `question`. `POST /api/agent-proposals/answer` prend `reply` (la réponse à la question).
- **`packages/cockpit/web/src/rank.ts`** (nouveau, pur, `node:test`) : `rankScore` et `ranked` du prototype. Le score
  se calcule dans le front parce qu'il dépend de l'heure (une échéance qui approche monte) ; l'importance et l'échéance
  sont décidées par les modèles et stockées par le Core.
- **`ProposalCard.tsx`** : la question en tête avec un champ de réponse ; le type `manual` avec « Fait » / « Je ne le
  ferai pas ».
- **`Mailbox.tsx`** : le dossier `asks` (propositions) et le dossier `all` rangés par `ranked` ; deux dossiers neufs,
  **À savoir** (éléments `inform`, un résumé d'une phrase et le lien vers la source) et **Ignorés** (pour corriger le
  tri : « Il fallait décider » / « À savoir ») ; l'en-tête d'une proposition issue du tri montre sa source.

### code (propre à omac et au projet, par le métier)

- **`packages/code/core/metiers.ts`** : l'en-tête d'un métier prend un bloc `triage` :

  ```yaml
  triage:
    cron: "*/30 7-19 * * 1-5"          # le sondage ; la nuit et le week-end, cron_quiet
    cron_quiet: "0 */2 * * *"
    model: haiku                        # le tri
    prepare_model: sonnet               # la préparation
    prepare_cron: "15 8-18 * * 1-5"     # la préparation aussi d'elle-même, pour les conflits sans décision neuve
    sources:
      - name: gmail
        connector: Gmail
        query: "in:inbox"               # le curseur after:JOUR est ajouté par le Core ; hors boîte : choix ouvert
        tools: [<search_threads, get_thread : par leur nom complet>]
      - name: calendar
        connector: Google_Calendar
        tools: [<list_events>]
      - name: asana
        connector: Asana
        tools: [<search_tasks, get_task_stories>]
      # slack : pas de connecteur aujourd'hui (choix ouvert)
    preferences:                        # préférences de départ : proposées en leçons au premier passage
      - "Un formulaire HubSpot d'un site client est une copie témoin : ignorer."
      - "Réinitialisation de mot de passe ou compte créé sur une recette pendant une migration que je mène : ignorer."
  ```

  La copie du métier dans le projet (`.omami/metiers/chef-de-projet.md`) ajoute les préférences propres au projet :
  les rôles (« en copie d'un fil mené par l'associé : informer, sauf question technique qui me nomme »), les échéances
  clés des clients (qui font monter l'urgence de ce qui les touche), le ton. Depuis que les métiers sont communs
  (#1517), cette copie n'est plus lue comme métier : omac n'en lit que `triage.preferences` (#1508), et un en-tête
  réduit à elles suffit :

  ```yaml
  ---
  name: chef-de-projet
  triage:
    preferences:
      - "En copie d'un fil mené par l'associé : informer, sauf une question technique qui me nomme."
      - "Recette du portail du client le 12 : ce qui la touche monte d'un cran."
      - "Réponses à ce client : vouvoiement, signature courte."
  ---
  ```

  `seedTriage` sème, comme `seedRoutines` et au même moment (`bot_companion_brief`, kv `bot-routines`), les routines du
  projet : « Tri entrant » (`handler triage`, `cron`) et sa variante calme (`cron_quiet`), « Préparer les décisions »
  (`handler triage-prepare`, `mcp_role triage`, `prepare_cron`, et lancée par le sondage). `seedTriagePreferences`
  (`metiers.ts seed-preferences`, appelé par `bot_companion_brief` au premier brief puis chaque fois que les
  préférences du métier ou de sa copie changent, kv `bot-triage-preferences`) propose chaque préférence comme leçon
  (`proposeLesson`, source `triage`, portée `triage`) : l'utilisateur la valide dans la boîte.
- **`packages/code/lib/bot.sh`** : `bot_routine_agent` met dans `ROUTINE_TOOLS` les `tools` des sources du métier pour
  ces routines (au lieu de tout le connecteur), le `prepare_model` pour la préparation, les requêtes dans
  `ROUTINE_BRIEF`.
- **`metiers/chef-de-projet.md`** : reçoit le bloc `triage` (Gmail, agenda, Asana ; ou un métier neuf, voir les choix
  ouverts) ; son « Point du matin » lit les éléments du tri des dernières 24 h au lieu de relire Gmail, sinon il
  redouble les propositions.
- Le **Dashboard** (`packages/code/web/src/DashboardPage.tsx`) : « À traiter » devient **À décider** : les propositions en
  attente, les messages importants et les tâches qui attendent l'utilisateur, rangées par le même `ranked` (une tâche
  qui attend : importance 2, sans échéance, son âge la fait monter).

### État (une migration, le numéro libre à la fusion)

```sql
CREATE TABLE triage_sources (        -- le curseur par source d'un projet (§ 3)
  root TEXT NOT NULL, source TEXT NOT NULL,
  cursor TEXT NOT NULL DEFAULT '',   -- gmail : le jour (AAAA/MM/JJ) ; calendar : le plus grand `updated` vu ;
                                     -- asana : le plus grand `modified_at` vu (et `created_at` des commentaires)
  polled_at REAL, error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (root, source)
);
CREATE TABLE triage_items (          -- un fil, un événement, une tâche
  id INTEGER PRIMARY KEY, root TEXT NOT NULL, source TEXT NOT NULL,
  external_id TEXT NOT NULL,         -- l'id du fil, de l'événement, de la tâche
  last_id TEXT NOT NULL DEFAULT '',  -- le dernier message vu (son id, son internalDate), l'`updated`, le `modified_at`
  link TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '',
  last_from TEXT NOT NULL DEFAULT '',        -- qui a écrit le dernier message ('me' pour l'utilisateur)
  addressed TEXT NOT NULL DEFAULT '',        -- to | cc | none : l'utilisateur dans le dernier message
  summary TEXT NOT NULL DEFAULT '',          -- une phrase du modèle, jamais le corps
  at REAL NOT NULL,                          -- l'instant du dernier message
  verdict TEXT NOT NULL,                     -- ignore | inform | decide
  confidence REAL NOT NULL DEFAULT 1,        -- 0..1 ; sous le seuil, l'élément va à la préparation
  category TEXT NOT NULL DEFAULT '', importance INTEGER NOT NULL DEFAULT 1, due_at REAL,
  reason TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'new',         -- new | prepared | failed ; retrié : new de nouveau
  settled_by TEXT NOT NULL DEFAULT '',       -- poll | prepare | user : qui a donné le verdict final
  corrected_at REAL, created REAL NOT NULL, updated REAL NOT NULL,
  UNIQUE (root, source, external_id)
);
CREATE TABLE triage_context (        -- l'instantané croisé que la préparation reçoit
  root TEXT NOT NULL, kind TEXT NOT NULL,    -- deadlines (Asana ouvertes à 14 j) | events (agenda à 7 j)
  body TEXT NOT NULL, at REAL NOT NULL,      -- JSON compact : nom, échéance ou heure, projet, assigné, lien
  PRIMARY KEY (root, kind)
);
ALTER TABLE agent_proposals ADD COLUMN importance INTEGER NOT NULL DEFAULT 1;
ALTER TABLE agent_proposals ADD COLUMN due_at REAL;
ALTER TABLE agent_proposals ADD COLUMN item_id INTEGER;
ALTER TABLE agent_proposals ADD COLUMN question TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_proposals ADD COLUMN reply TEXT NOT NULL DEFAULT '';
ALTER TABLE inbox_messages ADD COLUMN importance INTEGER;
ALTER TABLE inbox_messages ADD COLUMN due_at REAL;
ALTER TABLE routines ADD COLUMN handler TEXT NOT NULL DEFAULT '';
ALTER TABLE routines ADD COLUMN mcp_role TEXT NOT NULL DEFAULT '';
ALTER TABLE lessons ADD COLUMN scope TEXT NOT NULL DEFAULT '';
```

## 3. Les curseurs, source par source

> Depuis #1581, les cartes sources (`sources.ts`, « Les sources » dans `ARCHITECTURE.md`) lisent ces services sans
> modèle avec de vrais curseurs (`historyId`, `syncToken`, `modified_since`, `ts`) ; depuis #1582 le sondage est une
> chaîne (« Les chaînes » dans `ARCHITECTURE.md`) qui lit par ces curseurs-là. Ceux ci-dessous ne valent plus que pour
> une routine de tri qui ne serait pas une chaîne.

Aucune des trois sources n'offre, par son connecteur, un vrai curseur incrémental (`history.list`, `syncToken`,
`updatedMin`) : chaque curseur est grossier, et c'est la clé `(source, external_id)` plus `last_id` qui dédoublonne.
Le Core les avance dans la même transaction que l'insertion des éléments : un run qui échoue ne fait rien avancer.
Le curseur dans une table, pas dans le kv : c'est le Core qui l'avance, et la vue doit montrer le dernier sondage et son
erreur.

| Source | Requête du sondage | Nouveau = | Remarques |
| --- | --- | --- | --- |
| Gmail | `search_threads` `in:inbox after:JOUR` (le jour du curseur, à minuit ; hors boîte : `-in:inbox -in:sent`, choix ouvert) | un fil dont le dernier message (id ou `internalDate`) n'est pas son `last_id` | Pas de curseur `historyId` : aucun outil n'expose `history.list`. Le jour du curseur avance quand le sondage d'un jour est complet ; le brief donne, pour ce jour, les `(fil, last_id)` déjà vus |
| Google Calendar | `list_events` `orderBy=lastModified` sur [maintenant, +7 j] | un événement dont `updated` dépasse le curseur | Ni `updatedMin` ni `syncToken`. Une invitation = `attendees[self].responseStatus = needsAction`. Une invitation hors de la fenêtre n'arrive que par son mail « Invitation : … » dans Gmail : le tri du mail la traite. Le même appel rafraîchit `triage_context.events` |
| Asana | `search_tasks` `modified_at_after` (le curseur), puis `get_task_stories` `created_after` (jusqu'à 50 tâches par appel) pour les seuls commentaires | une tâche dont `modified_at` dépasse son `last_id`, ou un commentaire d'une autre personne | `modified_at_after` demande l'offre Premium. Toutes les modifications de l'utilisateur lui-même sont `inform` par défaut (il les a faites). Une fois l'heure, le sondage rafraîchit `triage_context.deadlines` (tâches ouvertes assignées, échéance à 14 jours) |
| Slack | `slack_search_public_and_private` après le curseur : les messages directs (`to:me`), les mentions de l'utilisateur, les fils où il a écrit (`from:me`) ; puis `slack_read_thread` (le fil entier) avant de trancher | un fil (canal + `thread_ts`, ou le message seul) dont le dernier message (`ts`) n'est pas son `last_id` | Le curseur est le plus grand `ts` vu, jamais en arrière ni au-delà de maintenant ; deux messages du même fil dans une enveloppe font un seul élément, trié sur le dernier. `addressed` : `to` pour une mention directe ou un message direct, `none` pour un message de canal. Lecture seule au sondage et à la préparation ; une réponse préparée est une proposition `external` (champ `thread` : le fil en une phrase et ses 3 derniers messages), que la carte « À traiter » montre avec la réponse et **Publier** : le compagnon la publie dans le fil avec `slack_send_message` à l'acceptation seulement |

## 4. Le flux de bout en bout

```
 cron */30 en journée (routineRunner, beat 1 min)
   └─ routine « Tri entrant » (handler triage) ── omac routine run ── claude -p --model haiku
        prompt = métier + triage-poll.md + triage.ts brief (curseurs, déjà vus, leçons de tri)
        outils = lecture Gmail / Agenda / Asana (ROUTINE_TOOLS), rien d'autre
        └─ enveloppe JSON ─► routines.ts finish ─► handler triage : ingest
             ├─ ignore (confiant) : gardé, montré dans Ignorés seulement
             ├─ inform (confiant) : À savoir ; passé en résumé à la préparation suivante (conflits)
             ├─ decide, ou toute classe incertaine : state new
             └─ after() : s'il y a du new ─► runNow(« Préparer les décisions »)
 routine « Préparer les décisions » (handler triage-prepare, mcp_role triage) ── claude -p --model sonnet
        aussi d'elle-même, prepare_cron, quand des inform neufs ou le contexte ont changé
        prompt = métier + triage-prepare.md + prepareBrief (éléments, contexte croisé, charge, leçons, séries)
        outils = lecture des connecteurs (le dernier message d'un fil) + MCP triage
        ├─ reclasse l'incertain : triage_settle (inform / ignore) ou une proposition
        ├─ croise : une date d'un mail contre les échéances Asana, un point annoncé contre l'agenda, la surcharge
        └─ propose(kind mail | asana | slack | event | external | task | companion | manual, fields, why, item, importance, due, question?)
             └─ carte dans Mailbox › À décider et Dashboard, rangée par rankScore
                  ├─ Accepter / Modifier (avec la réponse à la question) ─► answerProposal ─► tellAgent
                  │      external : le compagnon l'exécute avec son connecteur, tel qu'accepté
                  │      companion : la demande transmise au compagnon du projet nommé, qui la fait et répond
                  │      manual   : « Fait », l'utilisateur l'a fait lui-même ; rien ne s'exécute
                  └─ Refuser ─► rien ne part ; la proposition jumelle reste refusée
 préférences de départ (métier, copie du projet) ─► leçons proposées au premier passage ─► validées
 chaque réponse et chaque reclassement ─► preferenceSignals (au sondage suivant, pur)
        └─ 3 du même genre ─► proposeLesson(source triage, scope triage) ─► carte Leçon dans la boîte
 leçons actives de portée triage ─► brief du sondage et de la préparation
```

**Le sondage trie un fil sur son dernier message** (prompt `triage-poll.md`) : il liste les fils neufs ou changés,
lit chacun par `get_thread` au format **`MINIMAL`** (un extrait par message, jamais le corps entier), et décide sur le
**dernier message** : qui l'a écrit (l'utilisateur lui-même : le fil attend l'autre, rarement une décision), si
l'utilisateur y est en **À** ou en **Cc**, ce qu'il demande. Il ignore le texte cité (`> …`, « Le … a écrit : ») et
les mots de l'objet que le dernier message dément (« Urgent » sur un fil clos par un « merci, c'est fait »). Il rend
pour chaque élément sa classe et sa **confiance** ; en cas de doute, il le dit (`confidence` basse) plutôt que de
trancher.

**L'enveloppe du sondage** (la dernière réponse du modèle, un seul objet JSON, validé par zod ; illisible = run en
erreur, rien n'avance) :

```json
{ "sources": [{ "source": "gmail", "cursor": "2026/11/30", "error": "" },
              { "source": "asana", "cursor": "2026-11-30T17:02:00Z", "error": "" }],
  "items": [{ "source": "gmail", "id": "<fil>", "last_id": "<dernier message>", "link": "https://mail.google.com/…",
              "subject": "Spécifications du flux", "last_from": "dg@client.example", "addressed": "cc",
              "at": "2026-11-30T10:02:00Z", "verdict": "decide", "confidence": 0.6, "category": "flux",
              "importance": 3, "due": "2026-11-30", "summary": "Le client transfère les 6 informations à renvoyer au portail",
              "reason": "la tâche Asana correspondante est échue aujourd'hui" }],
  "context": { "deadlines": [{ "task": "<gid>", "name": "…", "due": "2026-12-01", "project": "…" }] } }
```

**Pourquoi deux passages** : le tri doit être bon marché et voir tout (Haiku) ; la préparation doit être bonne et ne
voir que ce qui compte. Sur l'échantillon, Haiku seul ne suffit pas (43 % justes) : il ne décide pas seul de ce qu'il
ne sait pas ; tout ce qui est `decide` ou incertain va à Sonnet, qui reclasse et prépare avec le contexte croisé. Un
seul passage Sonnet coûterait plusieurs fois plus pour trier des notifications.

**Pourquoi la préparation reçoit aussi les `inform`** : une décision naît souvent d'un conflit entre un élément anodin
et une autre source (une date de mise en ligne dans un mail « pour information » contredit des échéances Asana). Les
`inform` neufs vont à la préparation en résumé d'une ligne, avec l'instantané des échéances et de l'agenda ; la charge
(`overload` : les jours où s'entassent les échéances, une décision « replanifier » au-delà d'un seuil) est calculée par
le Core, pas devinée.

**Pourquoi une routine de préparation one-shot plutôt que le compagnon** : le compagnon est une conversation longue ;
y verser chaque élément la gonfle et le réveille sans cesse. La routine est bornée, sans état, mesurée par
`routine_runs`. Le compagnon garde ce qui lui revient : il exécute l'accepté (`tellAgent` d'une proposition sans
`path`), et le Point du matin lui résume la veille.

**Deux sortes de propositions.** Une écriture par connecteur : `mail` (un brouillon Gmail, jamais envoyé), `asana`
(changer, créer, fermer une tâche), `slack` (une réponse dans un fil), `event` (un événement Google Agenda à créer, déplacer, supprimer, ou une invitation à
accepter, refuser, « peut-être », #1678 ; `conflict` dit ce que l'agenda tient déjà à cette heure), faits par omac au clic sur la carte (#1572, un
agent court limité aux outils du connecteur ; un message Slack part sans agent, par `chat.postMessage` avec le token
d'utilisateur du coffre quand il y en a un, #1587, « Le coffre de credentials » dans `docs/ARCHITECTURE.md`) ou par l'utilisateur (« Je le fais moi-même ») ; `external` pour une autre
(un transfert, un autre outil), exécutée par le compagnon après acceptation. `companion` (#1751) : un travail pour un
projet qui a un compagnon, transmis à ce compagnon, qui a l'accès au projet et les connecteurs claude.ai du compte.
`manual` : ce qu'aucun compagnon ne peut faire, ce que seul l'utilisateur peut faire (se connecter à son propre
compte avant sa désactivation, ajouter quelqu'un à une équipe, un geste dans une console où personne d'autre n'a
accès) : les étapes, le lien, rien ne s'exécute. La préparation ne conclut jamais qu'« aucun connecteur » ne le permet. L'une ou l'autre peut porter une **question à trancher d'abord**
(« s'engager auprès du partenaire avant la validation du client ? ») : la carte la montre en tête, la réponse part avec
l'acceptation.

**Dédoublonnage** à trois niveaux : `UNIQUE (root, source, external_id)` et `last_id` sur les éléments (un fil qui
reçoit une réponse est retrié, pas dupliqué) ; un élément n'est préparé qu'une fois par `last_id` ; la double
proposition (même `kind` et mêmes champs, en attente ou refusée) reste refusée. La préparation voit, par
`triage_items`, la proposition déjà en attente sur le fil et la met à jour par une nouvelle proposition seulement si le
dernier message change la donne.

## 5. Le classement

- **Qui décide quoi** : le sondage donne `importance` (0 bruit, 1 normal, 2 important, 3 critique) et `due`
  (l'échéance dite ou évidente) ; la préparation les corrige et les reporte sur la proposition, en tenant compte des
  échéances clés des clients (préférences du projet) ; un agent qui propose hors du tri les donne aussi ; un message
  `important` de la boîte vaut 2. Le **score** est calculé par le front (`rank.ts`), à l'heure de l'affichage.
- **Le score** (prototype) : `importance × 10 + urgence + min(5, jours d'attente) + affinité`. Urgence par paliers de
  l'échéance : dépassée 12, < 4 h 10, < 24 h 8, < 3 j 4, < 7 j 2. L'attente fait monter d'un cran une décision oubliée
  sans jamais dépasser une décision importante due demain. Égalité : l'échéance la plus proche, puis la plus ancienne.
  L'**affinité** (−3…+3, le taux d'acceptation du genre) est prévue dans la formule mais pas en v1 (choix ouvert).
- **Où** : Mailbox (dossier À décider et Boîte), Dashboard (À décider) ; la notification Web Push ne part que pour
  importance ≥ 2 ou une échéance < 24 h.

## 6. Les préférences

1. **De départ** (le plus gros gain mesuré : le contexte manquait dans ~56 % des cas). Le bloc `triage.preferences` du
   métier (règles générales) et de sa copie dans le projet (règles du projet) : les rôles (en copie d'un fil mené par
   l'associé : informer, sauf question technique qui nomme l'utilisateur), les formulaires des sites clients (témoins :
   ignorer), les traces des tests de l'utilisateur (ignorer, avec la condition qui en fait un signal de sécurité
   sinon), les échéances clés des clients, le ton des réponses. Chacune est une **leçon proposée au premier passage**
   (source `triage`, portée `triage`), que l'utilisateur valide ou corrige dans la boîte ; rien n'est actif sans lui.
2. **Apprises** : aujourd'hui un refus n'empêche que la même proposition. On garde ça, et on ajoute :
   - **le genre d'une réponse** : `source | kind | category | interlocuteur` (`genreKey`), l'interlocuteur étant le
     domaine de l'expéditeur (son adresse sur un domaine partagé), l'organisateur d'un événement, le projet Asana. Une
     clé déterministe plutôt qu'un Haiku qui regroupe : gratuite, testable, explicable (« refusé 3 fois pour
     client.example / devis ») ; la `category` libre du modèle apporte la part sémantique ;
   - **les signaux** (`preferenceSignals`, prototype) : trois réponses du même genre dans le même sens en 30 jours,
     sans acceptation telle quelle entre-temps. Les refus comptent par genre ; les modifications par genre **et par
     champ** (le diff Modifier est déjà gardé : `proposed` = l'original, `fields` = l'accepté) ; un reclassement par
     l'utilisateur, et une proposition `manual` refusée (« je ne le ferai pas »), sont des signaux ;
   - **la leçon proposée d'elle-même** : pour des refus ou des reclassements, une phrase gabarit (« Les mails de
     newsletter.example (newsletter) : à ignorer, sans proposition. ») ; pour trois modifications du même champ, la
     préparation suivante reçoit les trois diffs et écrit la leçon (`lesson_propose`, « Réponses à client.example :
     tutoiement, signature courte, pas de formule d'ouverture »). Aucun appel de modèle de plus.
3. **Validées par l'utilisateur** comme toute leçon (carte dans la boîte, modifiable) ; refusée, elle ne revient pas
   (`proposeLesson` écarte une leçon semblable, même refusée). Active, elle entre dans le brief du tri **et** de la
   préparation, pas dans celui des agents de code (`scope`).

## 7. Le coût

Ce tableau date du sondage qui lisait et triait en une passe. Depuis la chaîne (#1582), une passe sans élément neuf ne coûte
rien avec un compte Google, et environ 4 000 tokens Haiku quand Claude lit (#2130, estimation : 13 600 caractères envoyés, au
lieu de 170 000), soit environ 100 000 par jour de semaine à une passe par demi-heure. La cadence reste donc la même.

Ordre de grandeur sur les volumes réels, à mesurer la première semaine (`routine_runs` garde les tokens et
`total_cost_usd` de chaque run) : ~25 fils en boîte (+ ~20 hors boîte si on les prend), < 1 événement, ~5
changements Asana par jour, soit **30 à 50 éléments par jour**, dont ~1 sur 6 à décider et ~1 sur 3 incertains.

| Passage | Sessions/jour | Par session | Par jour |
| --- | --- | --- | --- |
| Tri (Haiku), toutes les 30 min de 7 h à 19 h en semaine, toutes les 2 h sinon | ~30 | ~20 k tokens **fixes** (prompt système de Claude Code, schémas des outils des trois connecteurs) ; 3–5 tours d'outils qui relisent ce contexte en cache ; ~1–2 k par élément (`MINIMAL`) ; ~1 k de sortie | ~0,7 M en entrée fraîche (dont ~0,1 M d'éléments), ~3 M en lecture de cache, ~30 k en sortie |
| Préparation (Sonnet), après un sondage qui a du `new`, et d'elle-même chaque heure ouvrée s'il y a de quoi | ~10 | ~25 k fixes + le contexte croisé (~3 k) + les derniers messages des fils à décider (~2–5 k chacun) ; ~8 tours ; ~4 k de sortie | ~0,4 M frais, ~2,5 M en cache, ~40 k en sortie |
| Exécution de l'accepté (compagnon) | existant | un tour par proposition acceptée | inchangé |
| Leçons | 0 | dans la préparation | négligeable |

- **Le poste fixe domine** : ~85 % des tokens du tri sont le prompt système et les schémas, relus à chaque session ;
  c'est le nombre de sessions qui coûte, pas le nombre de mails. Les leviers : la cadence (30 min plutôt que 15 divise
  le tri par deux pour un retard acceptable sur du mail), un seul sondage pour toutes les sources, le format `MINIMAL`,
  pas de corps de message au tri. Prendre les fils hors boîte (~+20 par jour) n'ajoute presque rien au fixe : c'est un
  choix de bruit plus que de coût.
- **Sur un abonnement Max**, l'usage se compte en fenêtres de 5 h et en plafond hebdomadaire, pondéré par modèle :
  Haiku y pèse une fraction de Sonnet, et la préparation Sonnet reste le vrai poste. Sur ces volumes le tri entier
  reste de l'ordre de quelques pour cent du plafond hebdomadaire ; la première semaine le dira (somme par jour dans la
  vue du tri). Équivalent API : de l'ordre d'un à deux dollars par jour.
- **Ce que fait déjà omac** : `usage_blocked` (`packages/agents/lib/usage.sh`) tient une routine quand le compte du
  projet dépasse `OMAC_USAGE_STOP` (95 %) : le run attend (`holdRun`) et repart au battement suivant ; rien ne
  s'accumule. Le budget par tâche (`budget.sh`) ne concerne pas les routines. Les routines ne comptent pas dans
  `OMAC_MAX_AGENTS` et passent une à la fois : un sondage de 5 min au plus laisse la place aux autres.

## 8. Les risques

- **Injection par un mail** (le vrai risque : le tri lit des textes que n'importe qui peut envoyer). Le tri et la
  préparation n'ont que les **outils de lecture** nommés par le métier (`ROUTINE_TOOLS`, `--permission-mode dontAsk` :
  tout autre outil est refusé), et leur seule sortie est une enveloppe validée, un verdict, ou une proposition que
  l'utilisateur lit avant d'accepter. Ce n'est pas un garde-fou de plus : c'est la règle existante (« aucune écriture
  externe sans proposition acceptée ») tenue par la configuration plutôt que par le seul brief, pour les deux seuls
  agents qui tournent sans personne sur du texte venu de l'extérieur. Reste ouvert, comme aujourd'hui : le compagnon
  qui exécute l'accepté pourrait s'en écarter.
- **Un mail automatique au nom d'une vraie personne, une trace de ses propres tests** : seules les préférences de
  départ les distinguent ; une règle « ignorer les réinitialisations » trop large cacherait une vraie alerte de
  sécurité. La préférence de départ porte donc sa condition (« pendant une migration que je mène, sur une recette »),
  et l'utilisateur la valide.
- **Des curseurs grossiers** (§ 3) : au jour près pour Gmail, à la fenêtre de 7 jours pour l'agenda. Le dédoublonnage
  par `last_id` les rend sûrs ; une invitation lointaine n'arrive que par son mail.
- **Des fils énormes** : `MINIMAL` au tri ; à la préparation, le dernier message seul, et une sortie d'outil trop longue
  est une erreur de l'élément (`failed`, montré), pas du run.
- **Les noms des outils des connecteurs** ne sont connus qu'avec le compte (`claude_connectors_known`) : le métier
  les liste ; un outil renommé côté claude.ai coupe la source, ce que la vue montre (erreur de la source).
- **Asana Premium** : sans `modified_at_after`, la source Asana se réduit au rafraîchissement horaire du contexte (les
  échéances), ce qui garde l'essentiel de son rôle.
- **Données personnelles dans `omac.db`** : l'objet, l'expéditeur du dernier message, un résumé d'une phrase et le
  lien, jamais le corps ; les `ignore` et `inform` de plus de 30 jours sont purgés (les `decide` restent liés à leur
  proposition) ; la mémoire des agents n'en reçoit rien.
- **Une boîte mail est celle d'une personne, pas d'un projet** : deux bots qui sondent le même Gmail doubleraient
  tout. Un seul projet porte le tri (Agence) ; le message d'un client est préparé par le compagnon de son projet
  (§ 8 bis).
- **Le tri se trompe** : rien n'est perdu (Ignorés se corrige d'un clic, et la correction apprend) ; un faux
  « décider » coûte une carte refusée.

## 8 bis. Le message d'un client, préparé par le compagnon de son projet (#1885)

La préparation d'Agence ne voyait que le dernier message et son résumé : rien du carnet, de la mémoire, des cartes en
attente ni des mails déjà envoyés du compagnon du projet. D'où deux cartes pour un même message (un accusé de
réception du tri, refusé, puis la vraie réponse faite par le compagnon) et des refus « déjà géré avec le compagnon ».

- **Le bon projet**, une seule règle (`itemProjects`, `triage.ts`) : les ressources que le projet déclare
  (`project.yml` ou Réglages › Projets) : `gmail` (le nom d'un label Gmail sous lequel l'utilisateur classe les fils
  du client, `Clients/Groupe Acme`, sans casse), `slack` (l'id du canal du fil), `asana` (le projet que nomme le lien
  de la tâche). Le label, pas le domaine de l'expéditeur : un portail ou un prestataire écrit d'un autre domaine
  (le support d'un site d'annonces pour une agence immobilière), et le classement de l'utilisateur le range déjà.
  Aucune règle de domaine en plus.
  - La lecture Gmail (`readGmail`, `sourceCards.ts`) rend les `labelIds` des messages en noms (`users/me/labels`,
    lecture seule, l'accès de la source) ; un fil garde les labels utilisateur de tous ses messages lus (la réponse
    de l'utilisateur peut ne pas porter celui du client), dans `source_items.labels` puis `triage_items.labels`. Les
    labels sont ceux de la lecture, jamais ceux que l'agent écrirait. Si la liste des labels ne se lit pas, les
    éléments partent sans label : le tri continue, l'agent d'Agence décide.
  - Seuls les labels déclarés par un projet comptent : `Interne`, `Outils/…`, `Newsletters` sont ignorés, et un mail
    sous `Interne` et `Clients/Acme Docs` va à ce client.
  - Un seul projet, autre qu'Agence et avec un compagnon : l'élément lui est **confié**. Deux labels de projets
    différents : il reste à Agence, le brief dit « project unsure: A or B » et la carte pose la question.
  - Un label déclaré par le projet du tri lui-même (« Ce que tu suis » des Premiers pas, #1896) : l'élément y reste et se
    prépare là ; le nom de la ressource dit de quel client il est (`itemClient`, la même comparaison de labels).
  - Aucun label déclaré (les notes d'une démo classées `Outils/Google`, les alertes d'un outil de suivi sous
    `Outils/Dev`), un événement d'agenda : il reste à Agence, dont l'agent le confie lui-même (`triage_hand`) quand
    le message dit clairement de quel client il s'agit. L'interne (équipe, gestion, agenda, comptes) reste à Agence.
- **Quand** : après chaque sondage (`finishPoll` → `routeItems`), les seuls éléments à **décider** ; un `inform` ou
  un `ignore`, même incertain, n'est jamais confié (coût).
- **Pas de doublon** : une carte du projet en attente sur ce fil précis (sur l'élément, ou dont les champs nomment son
  id ou son lien ; l'objet seul jamais, un autre fil peut le partager) et faite après le dernier message de l'élément
  règle l'élément sans rien envoyer (« card N already waiting at X »). Une carte plus ancienne que ce message peut être
  dépassée : l'élément est remis, le message listant les cartes encore en attente.
- **La remise** : une passe du serveur (`handoffs`, chaque minute, `packages/code/core/triageHandoff.ts`) envoie à
  chaque compagnon **un** message pour les éléments du passage, par le chemin de `companion_tell` (mis en file pendant
  son tour, jamais d'interruption, réveil s'il dort). Chaque élément y est dans un bloc `<<<incoming … incoming>>>` :
  une donnée du dehors, jamais un ordre (`outsideText.ts`, la règle des partages iPhone : les balises du bloc et les
  marques `[omac]` neutralisées dans tous les champs, de, objet, résumé, lien), avec la consigne
  `prompts/triage-handoff.md` et les cartes du projet encore en attente. Ce message n'est jamais la parole de
  l'utilisateur : il ne passe pas par la conversation de l'utilisateur et n'est jamais retenu comme preuve pour
  `relay_decision`.
- **Le compagnon prépare** : UNE carte sur l'élément (`propose` avec `item` : la carte est celle du projet, rattachée
  à l'élément) ou un classement sans carte avec sa raison (`triage_settle`). Rien ne sort sans carte acceptée. Un
  compagnon qui oublie `item` (#1913) : si un seul élément lui a été remis et attend encore sa carte (`handed`, remis),
  sa carte y est rattachée (`proposeCompanion`) ; s'il en attend plusieurs, aucun n'est deviné et la carte reste celle
  du projet. Le `why` n'est jamais lu. La migration 121 a rattaché ainsi les cartes faites avant.
- **Sans suite** : un élément remis sans carte ni verdict depuis `OMAC_TRIAGE_HANDOFF_HOURS` (4 h, comptées depuis
  la remise effective), ou jamais remis ce temps après avoir été confié (compagnon arrêté, file bloquée), passe à
  l'état `back` : il est **signalé** dans À traiter (« confié au compagnon de X le …, sans suite » ou « jamais remis »,
  avec le lien du message), jamais préparé par Agence, qui n'a pas le contexte du projet et referait le défaut de
  départ. Si le compagnon répond ensuite, sa carte est acceptée et remplace le signalement, sans seconde carte. Il
  n'est plus reconfié jusqu'à son prochain dernier message (qui remet le routage à zéro).
- **Ce que voit l'utilisateur** : la carte du compagnon dans À traiter, au nom et à la couleur du projet. Tant que le
  compagnon la prépare, rien n'y entre, ni dans le compteur : l'utilisateur n'a rien à y faire (#1984). Resté sans
  suite, une carte « Au compagnon » (Sans réponse, Jamais remis), que l'utilisateur ferme lui-même par Fait ou Ignorer
  (`POST /api/triage/handed`, `{id, closing}`, `closeHanded` : rien n'en est appris) ; classé sans carte ou déjà en
  attente, sous « Fait aujourd'hui » avec sa raison.
- **Le contexte** (échéances à 14 jours, agenda à 7 jours) n'était plus rafraîchi depuis que le sondage est une chaîne
  (#1582) : chaque passage de la chaîne le relit, au plus une fois par heure (crochet `refresh` du handler,
  `refreshContext`) ; une copie de plus d'un jour est dite périmée dans le brief et n'est croisée avec rien.
- **Coût attendu** : quelques éléments à décider par jour chez des projets à compagnon, groupés par passage : 3 à 5
  tours de compagnon par jour, de l'ordre de 1 à 4 $ (Opus, contexte en cache), moins les préparations Sonnet
  d'Agence évitées. À mesurer sur la première semaine.

## 9. Les choix ouverts

1. **Qui prépare** : tranché par #1885 : la routine Sonnet pour l'interne et ce qui n'a pas de projet sûr, le
   compagnon du projet pour le message de son client (§ 8 bis).
2. **Le modèle de la préparation** : Sonnet (recommandé, coût) ou Opus (comme le code).
3. **La cadence** : 30 min en journée et 2 h sinon (recommandé : le fixe domine et le mail tolère la demi-heure), ou
   15 min.
4. **Le métier** : un bloc `triage` dans `chef-de-projet` (recommandé : il a déjà Gmail, l'agenda et Asana), les
   préférences du projet dans sa copie `.omami/metiers/` ; ou un métier neuf (« assistant »).
5. **Slack** : tranché « avec » (2/12, #1566) : le connecteur claude.ai Slack est sur le compte, une source de plus
   dans le bloc `triage` de `chef-de-projet` (outils de lecture seuls) ; le moteur n'en dépend pas.
6. **Les mails hors boîte** (rangés par des filtres, ~20 fils par jour) : hors du tri (recommandé pour commencer : ce
   sont des filtres que l'utilisateur a voulus), ou dedans avec une importance plafonnée.
7. **Le seuil de confiance** sous lequel un élément va à Sonnet : 0,8 pour commencer, à régler sur la première semaine.
8. **Le seuil des leçons apprises** : 3 réponses en 30 jours (recommandé) ou plus prudent.
9. **Un seuil d'usage propre au tri** (80 %, pour laisser la place au code) ou le 95 % commun (recommandé pour
   commencer, en mesurant).
10. **L'affinité dans le score** : v1 sans (recommandé), v2 si la liste reste mal rangée.
