# Architecture d'omac

Comment omac est construit. Lis la vue d'ensemble, puis la seule section que ta tâche touche.
Un changement d'architecture se décrit ici ; la vue d'ensemble est reprise en
anglais dans [CONTRIBUTING.md](../CONTRIBUTING.md#architecture). Une fonction retirée du dépôt sort de ce
fichier (sa section est dans `docs/LEGACY.md`, hors du dépôt public). Le cockpit vu de
l'utilisateur et ses décisions : [docs/COCKPIT.md](COCKPIT.md) ; le design
system : [docs/DESIGN.md](DESIGN.md).

## Vue d'ensemble

### Les couches

- **Le bash, `omac`** (`bin/omac`, `packages/*/lib/*.sh`, et à la racine `doctor.sh`, `update.sh`, `uninstall.sh`) exécute : tmux, git, les worktrees,
  les agents et leurs hooks, Docker, `gh` pour les écritures sur GitHub. Il ne
  décide pas : le Core l'appelle par `omac prim NOM` (une primitive, une ligne
  JSON, [PRIMITIVES.md](PRIMITIVES.md)), par `omac dashboard --act board` (les
  verbes que le Core ne décide pas encore lui-même) et par `omac tick` (la
  collecte des faits de la passe). `bin/omac` ne fait que router vers `cmd_*`.
- **OMAC Core** (`packages/*/core/`, Node ≥ 24, TypeScript sans build) est un seul processus,
  lancé par `omac serve` : le serveur HTTP, le bus des événements, les jobs, les
  flows (les verbes décidés), le scheduler (la passe), la boucle, la synchro
  GitHub, les réglages. Il possède l'état et les décisions ; il ne connaît ni
  git ni les règles des agents. `omac mcp` (`packages/conversation/core/mcp.ts`) est un processus à
  part, lancé par Claude Code pour les agents qui pilotent.
- **`omac.db`** (SQLite, mode WAL, dans le dossier d'état
  `~/.local/state/omac`) est la seule source de l'état sur lequel omac décide.
  C'en est la seule copie (#1378) : le bash lit un domaine avec `state_rows DOMAIN`
  (`sqlite3` en lecture seule) ; aucun fichier TSV n'en est réécrit.
- **Le cockpit** (`packages/cockpit/web/`, `packages/code/web/`, construit par `web/`, React) est la seule interface. Le Core le sert depuis
  `web/dist/` ; il lit `/api/state` puis le flux `/api/events`, agit par
  `POST /api/act`, `/api/settings` et les autres routes de `packages/cockpit/core/api.ts`.
- **Les agents** : Claude Code tourne en `claude -p` stream-json derrière le pont
  `packages/agents/lib/stream.ts`, dans la session tmux de sa tâche (#1377 : il n'y a pas d'autre
  mode). Le pont écrit le statut, l'activité et les demandes de l'agent dans le
  dossier d'état et prend les messages du cockpit dans son inbox ; les hooks de
  Claude Code (fichier `--settings` de `sess_claude_hooks`) appellent
  `omac agent-hook` et `omac supervise`.
  Codex utilise le même pont avec `codex app-server` en JSON-RPC sur stdio.
  `packages/agents/core/codex.ts` ouvre ou reprend un fil par dossier de travail et compte,
  relaie le texte et les outils et présente les demandes de permission de commande et
  de modification de fichiers au cockpit (sandbox `workspace-write`, approbation sur demande).
  Le pont écrit les échanges au format du lecteur de chat dans `codex/<empreinte>/<fil>.codex.jsonl`.
  À l’ouverture et à la reprise, le pont vérifie les hooks, signale la session à OMAC
  et passe à Codex le répertoire de mémoire du projet. Chaque envoi déclenche le checkpoint.
  Le pont relaie la fin des commandes au journal, avec leur durée et leur statut.
  En mode plan, il expose les questions et le plan natifs au cockpit, conserve le plan en
  attente à la reprise et envoie la version validée en mode code. Les règles d’approbation
  et le délai OMAC s’appliquent aussi à Codex. Seul un tour de code terminé déclenche la livraison.
  Sur un worker, le bail conserve l’agent et le relais identifie le transcript Codex
  à partir du fichier épinglé, même si le premier envoi précède la réponse du worker.
- **Les workers** (facultatifs, `OMAC_WORKERS=on`) : une machine du tailnet fait
  tourner le worktree et l'agent d'une tâche, le VPS décide ([WORKERS.md](WORKERS.md)).

### Qui possède quoi

| Donnée ou décision | Décidée par | Seul écrivain |
| --- | --- | --- |
| Tâches, backlog, reviews, file, boucle, et leurs `transitions` | Core | `packages/base/core/put.ts` pour les lignes que collecte le bash (`state_put`) ; `packages/code/core/observe.ts` pour `tasks`, `task-facts`, `checkouts`, `queue` ; `transition()` de `packages/base/core/store.ts` |
| Dépôts, PR, checks, issues lus sur GitHub | `packages/code/core/sync.ts` (cadence) | `packages/code/core/github.ts` |
| Fusion d'une PR | `canMerge` (`packages/code/core/merge.ts`) | primitive `pr-merge` |
| Étapes de la boucle (`loop.tsv`) | `decide` (`packages/code/core/loop.ts`) | `packages/code/core/loopPass.ts`, par le store |
| Jobs, étapes d'un flow | `packages/base/core/jobs.ts`, `packages/code/core/flows.ts` | `packages/base/core/jobs.ts` (table `jobs`) |
| Livraison d'une tâche | verbe `deliver` (`packages/code/core/flows.ts`, `packages/code/core/deliver.ts`) | primitive `deliver-record` |
| Réglages de la machine (`config.sh`) | registre `packages/base/core/settings.ts` | `omac config` (`packages/base/lib/prefs.sh`) |
| Réglages d'un projet | `packages/base/core/projectSettings.ts` | `packages/base/core/projectSettings.ts` |
| Workers, baux, ordres ; faits d'un worker | `packages/workers/core/workers.ts` ; `packages/workers/core/relay.ts` | les mêmes |
| Boîte, décisions, événements, artefacts, leçons, routines, commandes | leur module du Core (le fichier qui écrit la table) | le même module |
| Permissions des agents (`supervise.tsv`) | `packages/agents/lib/supervise.sh` | `packages/agents/lib/supervise.sh` |
| Worktrees, branches, tmux, fichiers des agents | bash | `packages/code/lib/`, `packages/agents/lib/` |

### Les flux principaux

- **Une action du cockpit.** `POST /api/act {verb, args, key}` (`act`,
  `packages/cockpit/core/api.ts`) vérifie les arguments contre l'état (`boardValue`,
  `packages/base/core/actions.ts`) ; une même `key` n'agit qu'une fois. Une lecture
  (`READ_VERBS`) répond tout de suite. Un verbe de job (`jobVerb`) devient un
  job (`JOBS.start`) : s'il est dans `FLOWS` (`packages/code/core/flows.ts`), le Core le
  décide étape par étape, chaque étape une primitive (`prim()`, `packages/base/core/prim.ts`
  → `omac prim NOM`, `packages/code/lib/prim.sh`, ou l'ordre du worker du bail) ; sinon il
  lance `omac dashboard --act board`. Les autres verbes courts passent par le
  pont stream (`reply`), `packages/agents/core/agentActs.ts` (`seen`, `stop`),
  `packages/code/core/coreActs.ts` (lectures git, `edit`, `loop-*` : une primitive chacun) ou le bash.
- **Démarrer une tâche.** Le champ du Dashboard envoie `start` : le flow `start`
  choisit la machine (`startMachine`) ; ici, la primitive `issue-start` lance
  l'action `start` d'un seul tenant (`prim_whole`) : `issue_start`
  (`packages/code/lib/github.sh`) crée branche et worktree, écrit le brief, puis
  `issue_start_agent` et `tmux_agent_start` (`packages/agents/lib/sess.sh`) ouvrent la session
  tmux et lancent l'agent derrière `packages/agents/lib/stream.ts`. Sur un worker : `issue-branch`
  ici, `task-start` là-bas.
- **Un tour d'agent jusqu'à la PR.** Le pont écrit `agents/<s>` (statut),
  `activity/<s>` et `stream/<s>/ask` ; le scheduler voit le changement et
  relance `agents` → `observe` → `loop`. Quand l'agent s'arrête avec du travail,
  `sess_stream_finished` (ou le hook `Stop`) dépose une demande dans `deliver/`
  (`proof_deliver_request`) ; le Core la prend (`startDeliveries`,
  `packages/code/core/routes.ts`) et lance le flow `deliver` : `deliver-prepare` (question en
  attente, gardes, commit, contrôles rapides), `ship` (push et PR), puis
  `deliver-record` ; la suite demande une synchro GitHub.
- **La passe.** `packages/base/core/scheduler.ts` lance ses workers (`agents`, `observe`,
  `loop`, `quotas`, `updates`, `maintenance`, `health`, `ports`, `net`, `relay`)
  sur événement et sur un filet `croner`. `omac tick observe` ne fait que
  collecter des faits ; le Core en calcule les tâches (`packages/code/core/observe.ts`) et
  les écrit. Le worker `loop` exécute `loopPass` dans le processus du Core :
  `decide` donne les opérations, la passe écrit `loop.tsv` et ne demande au bash,
  par la primitive `loop-do`, que les actions qu'il fait encore ; il fusionne,
  nettoie, tire et renvoie le travail à l'agent lui-même, par les flows du cockpit.
- **La synchro GitHub.** `packages/code/core/sync.ts` envoie une requête GraphQL par compte
  pour tous ses dépôts (`omac github targets`), `packages/code/core/github.ts` range la réponse
  dans `omac.db` et écrit les TSV que lit le bash ; le fichier `github.request`
  (⌘R, le bash) ou `GITHUB.request()` (un flow) la relance aussitôt.
- **Ce que voit le cockpit.** `packages/base/core/bus.ts` regarde l'état chaque seconde et
  pousse sur `/api/events` les seuls domaines qui ont changé (`patch`) ; le chat
  ouvert a son flux, `/api/chat`.

## Les briques

omac se découpe en briques, chacune un futur paquet d'un monorepo npm (#1398),
dans cet ordre : cœur, agents, conversation, workers, cockpit, code, et omac qui
les assemble (`bin/omac`, `install.sh`). Une brique ne dépend que de celles qui
la précèdent ; une dépendance qui remonte se coupe par un registre de la brique
basse que la brique haute remplit au démarrage ; en bash, par un crochet
(`OMAC_HOOKS_*` : une liste de noms de fonctions que le fichier de la brique
haute complète quand `bin/omac` le source, appelée par `hooks_run`, `hooks_all`
ou `hooks_first` de `packages/base/lib/core.sh`). Sont sortis le cœur
(`packages/base`) et agents (`packages/agents` : sessions, pont stream-json,
Supervisor, mémoire, comptes, pool, usage, budget). [docs/BRICKS.md](BRICKS.md)
range chaque fichier dans sa brique, donne les cycles à couper et la liste des
crochets.

## OMAC Core et les jobs

`omac serve` (`packages/cockpit/lib/serve.sh`) lance `packages/cockpit/core/server.ts` ; il refuse de démarrer sans
Node 24 ni front construit. `omac serve`, `install.sh` et `omac update`
installent les paquets du monorepo (`core_deps`, `packages/base/lib/core.sh` :
`npm ci` à la racine quand `package-lock.json` a changé, dans `.deps.next`, qui ne
remplace `node_modules` qu'une fois réussi ; copie dans `node_modules/.omac-lock`).
Le dépôt est un monorepo npm (`workspaces` : `packages/*`, `examples/*` et `web`,
le build du front du produit) ; chaque brique, `packages/base` (`@omac/base`), agents
(`@omac/agents`), conversation (`@omac/conversation`), workers (`@omac/workers`), cockpit
(`@omac/cockpit`) et code (`@omac/code`), est importée par son nom, et code remplit les
registres des autres au démarrage (`packages/code/core/register.ts`, importé par `routes.ts`,
`mcpTools.ts` et `loopPass.ts` lancé seul). `core/` ne garde que deux renvois pour un omac
d'avant la brique code (`core/server.ts`, `core/routes.ts`).
`omac update` ne redémarre que le serveur, jamais tmux. Le TypeScript s'écrit en
syntaxe effaçable (pas d'`enum`, pas de propriété de paramètre, imports en
`.ts`) ; `typescript` et `@types/node` ne servent qu'à `tsc --noEmit`. Le rôle
de chaque fichier est dit dans son en-tête ; sa brique, dans [BRICKS.md](BRICKS.md).

**SQLite.** Le schéma est `packages/base/migrations/NNN.sql`, appliqué dans l'ordre au
démarrage, chacun dans une transaction (`PRAGMA user_version`). Une migration
s'ajoute par un fichier neuf, jamais en modifiant un fichier publié ;
`packages/base/core/db.test.ts` vérifie qu'une base vide et une base à chaque version arrivent
au même schéma. Copies (`packages/base/core/backup.ts`, #1390) : `omac.db.before-NNN` avant
chaque migration, une par jour dans `backups/` (7 gardées), et le
`PRAGMA quick_check` du démarrage dans `backups/quick-check` ; `omac doctor` dit
la dernière copie et comment repartir d'elle. Rien n'est restauré tout seul.

**Purges.** Ce qui grossirait sans fin est purgé une fois par jour, juste après la
copie du jour (`packages/base/core/purge.ts`, #1846) : chaque règle appartient au
module écrivain et s'inscrit par `registerPurge` (`packages/code/core/register.ts`).
Les copies `backups/omac-move-*.db` au-delà de 7 jours ; `task_commands`,
`worker_orders` (`done`, hors époque courante d'un bail en cours) et `follows`
(`done`/`failed`) au-delà de 30 jours ; un message de `held_messages` en file depuis
plus d'un jour vers un chemin qui n'est ni une tâche ni un dossier ; `remote/<worker>`
d'un worker qui n'est plus un appareil de `serve.devices` et ne tient aucun bail. Le
journal du serveur dit chaque purge ; une règle en échec n'arrête pas les autres.

**Le flux.** À la connexion, `/api/events` envoie `state` (l'état entier), `jobs`
et `usage` ; ensuite `patch` (`{domaine: valeur}` des seuls domaines changés),
`jobs`, `usage`, `view` et `beat`. Une seule boucle (`packages/base/core/bus.ts`, chaque
seconde) relit le domaine qui a changé et l'envoie à tous ; elle ferme aussi le
flux d'un appareil révoqué. Le flux est en gzip quand le navigateur l'accepte.

**Les jobs.** Une action de fond vit dans le serveur, pas dans la page : un iPad
en veille ou une page rechargée ne la perd pas. Un job tient une carte (le
worktree, ou `racine#numéro`) et finit `done` ou `failed` avec sa raison. Un seul job par carte : une seconde action est refusée (409), sauf une
action de carte (`QUEUED_VERBS`, #1041) qui attend la dernière demandée ; un
texte du chat pendant un `commit`, un `test` ou un `deliver` y attend aussi
(`act` répond `waiting`). `GET /api/jobs`, `/api/jobs/<id>/dismiss`, `/retry`
(arguments revérifiés), `/cancel` (une capture seulement, son groupe de
processus entier) et `/api/jobs/clear`. Les jobs finis restent une heure, 50 au
plus ; un job est tué après 10 min (`JOB_TIMEOUT`). Un job d'un verbe décidé
garde l'état de sa machine (`jobs.snapshot`) : un redémarrage le reprend à son
étape (`resumeFlows`) si la `version` de sa machine n'a pas changé ; les autres
(action du board, brouillon, mise à jour, workflow) sont perdus avec le serveur.
À l'arrêt demandé (`SIGTERM` de systemd, `omac serve --stop`), le serveur ne prend
plus d'action (409), laisse finir celles en cours, leurs suites et l'envoi d'un
message, 30 s au plus (`JOBS.stop`, #1950), puis sort ; il n'attend ni une mise à
jour, qui le redémarre, ni un workflow, ni une action en file. Rien en cours : il
sort aussitôt. Un second `SIGTERM` l'arrête net. L'exécution d'une carte acceptée
(`JOBS.card`, #1988) est attendue de même, et inscrite dans `flows-unsafe` :
`omac update --restart` retient son redémarrage jusqu'à sa fin (300 s au plus). Ce
qu'un arrêt a coupé quand même est réglé au démarrage (`settleCards`, « Une carte
coupée par un redémarrage » de [COCKPIT.md](COCKPIT.md)).
La mise à jour d'omac (`POST /api/update`) est un job sans carte, suivi par la
vue Machines. Demandée pendant une autre, ou pendant l'arrêt, elle attend (`after`,
#1988) : une seule attend, les demandes suivantes s'y joignent, avec redémarrage dès
que l'une le voulait. Elle part à la fin de la première, ou au démarrage du serveur
suivant quand celle-ci redémarre omac (6 min plus tard si le redémarrage n'est pas
venu). Un retour arrière, lui, est refusé (409) pendant une mise à jour, et inversement ; le contrat des verbes : [VERBS.md](VERBS.md).

## Le serveur HTTP

`packages/cockpit/core/server.ts` écoute (HTTP, ou HTTPS et la redirection du HTTP quand le
certificat est là, le tri TLS au premier octet) et lance ce qui tourne à côté
des requêtes (scheduler, livraisons, synchro). Les routes sont une application
[Hono](https://hono.dev) dans `packages/cockpit/core/api.ts` (`@hono/node-server`, sans build).
Hono route, passe les middlewares et rattrape les erreurs (`onError` : `Busy` →
409, `Refused` → 400, le reste → 500) ; une route écrit sa réponse elle-même avec
`send` ou en flux (`/api/events`, `/api/chat`, fichiers, page), pour garder la
compression, les en-têtes de cache et `Connection: close`. Le routage se fait sur
le chemin tel que la requête l'écrit, jamais normalisé.

L'authentification est un seul middleware (`API.use`) : l'identité Tailscale
d'abord (`identityAllowed`), puis le jeton d'un appareil pour tout `/api/*` et
tout ce qui n'est pas une lecture, sauf `/api/preview/CLÉ/…` (ouverte par sa clé)
et `GET /api/session` (qui vérifie le cookie elle-même). Un jeton de worker
n'ouvre que `/api/worker/*`, un jeton d'appareil jamais. `packages/code/core/api.test.ts`
demande chaque route enregistrée sans jeton et attend 401.

**Ajouter une route** : celle du cockpit ou d'une brique au-dessus de lui (état, jobs, agents,
conversation, workers, santé, réglages) dans `packages/cockpit/core/api.ts`, `API.get('/api/chose', route(async
(req, res, call) => send(req, res, 200, …)))` dans « Reads », ou `API.post(…)`
dans « Actions » ; celle d'omac (une tâche, une issue, une PR, un environnement, un aperçu…) dans
`packages/code/core/routes.ts`, dans le `mountRoutes((app, ctx) => …)` qui reçoit `route`, `send`, `checked`,
`act`… (docs/BRICKS.md § 3) ; ce qu'aucune route ne prend (la page, 404, 501) est le `notFound`
de Hono, toujours après ; rien à faire pour le jeton (une lecture sans jeton : `ctx.openRead`). Le corps JSON d'un POST est déjà lu (`call.get('body')`) : il se
valide par un schéma `zod` de `BODIES` avec `checked(call, BODIES.chose, 'ce qui
est attendu')`, ou par le schéma de la fonction du domaine à qui il est passé.
Un paramètre de chemin s'écrit `:id{regex}` ; lève `Refused` pour un 400. Une
route nouvelle a son contrat dans `tests/serve_test.py`. Le front appelle
`api()` (`packages/cockpit/web/src/api.ts`), sans client typé.

**Routes d'un worker** (`/api/worker/*`, #1158) : le worker rapporte des **faits
observés** (processus, commande et son code, fichier, test, commit, push,
horodatés avec l'époque du bail) et des **déclarations de l'agent** (plan,
question, résumé, leçon, demande de secret), jamais une décision : un lot qui en
porte une est refusé (400). Seul le Core écrit les décisions, chacune avec la
référence de ce sur quoi elle repose. Les schémas et le protocole :
[WORKERS.md](WORKERS.md). La vue Machines lit `GET /api/workers` et met à jour par
`POST /api/workers/update` et `POST /api/update`.

## Sécurité du serveur

`omac serve` envoie du texte aux agents, qui exécutent du code : qui l'atteint
agit sur la machine. Le côté utilisateur (appairer, révoquer) est dans
[SERVER.md](SERVER.md#security) ; le rapport d'une faille, dans `SECURITY.md`.

- Il écoute sur `127.0.0.1` ou sur l'adresse Tailscale (`OMAC_SERVE_HOST`),
  jamais sur `0.0.0.0` : le serveur refuse de démarrer ainsi et les Réglages
  refusent la valeur.
- Le jeton d'un appareil (`Authorization: Bearer`, ou `?token=` pour un flux ou
  une `<img>`) : un par appareil (`omac serve --pair NOM`), montré une fois ; seul
  son SHA-256 reste dans `serve.devices` (0600), sauf celui de la machine
  (`default`, aussi dans `serve.token`). La page le lit dans le fragment
  `#token=`, jamais envoyé au serveur. Un appareil révoqué est refusé dès sa
  requête suivante, ses flux et ses abonnements Web Push et son app iOS (APNs) partent avec lui. Le
  serveur n'écrit que `serve.used` (dernière utilisation, une fois par minute).
- `GET /api/session` rend son jeton à une app d'écran d'accueil qui l'a perdu,
  par le cookie de `/api/login` (`HttpOnly; SameSite=Strict`), en GET seulement,
  avec l'en-tête `X-OMAC: session` et `Sec-Fetch-Site: same-origin` quand le
  navigateur l'envoie. Aucun POST n'accepte le cookie, aucun en-tête CORS
  n'ouvre une autre origine, le jeton n'est jamais mis en cache (`no-store`).
- Derrière `tailscale serve`, `OMAC_SERVE_HOST=127.0.0.1` ferme la double porte
  (`serve_double_door`, signalée par `omac doctor`) ;
  `OMAC_SERVE_TAILSCALE_USERS` (`config.sh`) exige en plus un
  `Tailscale-User-Login` de la liste, sauf une requête directe du loopback sans
  en-tête de relais. Une requête relayée ne compte jamais comme la fenêtre de
  la machine (`here`, `fromThisMac`).
- Chaque argument d'action est vérifié contre l'état : un chemin est une tâche
  connue, une cible un de ses agents, une racine un projet connu ; pas de verbe
  libre.

## Tailscale

Le cockpit s'ouvre d'un téléphone par le tailnet : `omac serve` écoute sur
l'adresse Tailscale (`--tailscale`, `OMAC_SERVE_HOST`) et l'appareil l'ouvre par
son nom MagicDNS, en HTTPS quand le tailnet donne des certificats. La politique
du tailnet décide qui atteint le port (exemple dans
[SERVER.md](SERVER.md#the-tailnets-policy)) ; le jeton décide qui agit.

- **HTTPS.** Au démarrage sur l'adresse Tailscale, `packages/cockpit/lib/serve.sh` demande à
  `tailscale cert` le certificat du nom MagicDNS, rangé avec sa clé dans
  `serve.pem` (0600) ; `omac serve --cert` le redemande chaque jour. Sans
  MagicDNS, certificats HTTPS ou opérateur, le serveur reste en HTTP et dit
  pourquoi dans `serve.tls`, que lit `omac doctor`. Une connexion en clair sur le
  port HTTPS reçoit un 301 vers `https://`.
- **Derrière `tailscale serve`** (un VPS partagé, où `--operator` donnerait aux
  agents tout tailscaled) : un admin lance `tailscale serve --bg --https=443|8443
  http://<ip>:7685`. omac le détecte (`tailscale serve status --json`) ou lit
  `OMAC_SERVE_PUBLIC_URL`, et annonce cette adresse (`--url`, QR, notifications).
  Le HTTP qui vient du relais est servi, pas redirigé.
- **Depuis le cockpit** (#2096, `omac serve --phone-address`) : sur un poste personnel, omac lance lui-même ce
  `tailscale serve` vers `127.0.0.1`, après le clic de l'utilisateur, sur un port libre et sans toucher à un relais
  existant. Le programme de l'app Mac est appelé avec `TAILSCALE_BE_CLI=1`, sans quoi, lancé par un service, il ouvre sa
  fenêtre au lieu de répondre. Détail : [Relier un téléphone](COCKPIT.md#relier-un-téléphone).
- **Hors ligne** (`packages/cockpit/serve/web/sw.js`), en HTTPS ou sur 127.0.0.1 : les fichiers de
  la page sont demandés au serveur d'abord (`no-cache`, 304 par l'ETag) ; la
  copie gardée ne sert que s'il ne répond pas en 4 s. L'API, le flux et le
  manifeste (qui porte le jeton) ne passent jamais par lui.
- **Le front d'une tâche** reste sur `localhost`. Avec
  `OMAC_FRONT_HOST=tailscale`, `packages/code/lib/front.sh` le sert sur le tailnet par
  `tailscale serve` au port local + 10000 (`FRONT_TAILNET_OFFSET`), en HTTPS
  quand le tailnet a des certificats (`CertDomains`), dès le lancement du front
  (`front_expose`), jamais pour le port d'`omac serve` ni sur l'adresse publique
  d'un VPS. Sur un VPS partagé, par l'aide de l'admin (« VPS partagé »).
  `tailscale serve` va **toujours** au relais du front (port + 20000,
  `packages/code/core/frontRelay.ts`, tenu par `omac serve` sur le VPS et par le démon sur un worker),
  jamais directement au serveur de dev : sa cible ne change pas quand le relais ou le serveur de dev
  tombent et reviennent (une mise à jour, un front relancé), et tant que le serveur de dev ne répond
  pas le relais rend une page qui se recharge seule (503) au lieu d'une 502. Ce qu'omac garde dans
  `front-served.txt` est confronté une fois par minute à `tailscale serve status --json`
  (`front_reconciled`) : un front que Tailscale a perdu (tailscaled relancé, reboot) est resservi, une
  cible ancienne coupée. Chaque appel à Tailscale est borné (`front_ts`, 10 s). `front_hops` dit, maillon
  par maillon (serveur de dev, relais et son `/__omac/health`, `tailscale serve status`, l'adresse du
  cockpit de bout en bout), le premier qui ne répond pas : c'est la ligne `tailnet` d'`omac check`,
  l'anomalie `front-tailnet` et, sur un worker, la raison d'un front non publié. `GET /api/front` la rend
  (`why`, verbe `front-hops`) quand l'adresse montrée ne répond pas : l'onglet Navigateur la dit au bout de
  deux minutes d'attente.
- **Le lien de test vient d'omac** (#1808). `omac report` passe le résumé de l'agent à
  `packages/code/core/testLink.ts`, sur la machine de la tâche, avant d'écrire `report.json` : une adresse
  `localhost`, `127.0.0.1` ou `*.ts.net` au port de la tâche (ou port + 10000) prend l'origine du Front de la
  tâche, une autre est marquée « adresse non publiée par omac », et `report.json` garde le lien (`test.url`) ou
  la raison (`test.reason` : `unpublished`, `undeclared`). Carte, notification, digest, commit et PR lisent ce
  même résumé ; le résumé d'une ligne (160 caractères) garde le lien. Un projet sans front déclaré
  (`project_front_declared` : aucune commande dev, aucun processus `.omac.yml`, aucun `package.json`) donne
  `front_env=undeclared` à ses tâches : le bouton Front et l'onglet Navigateur proposent la détection
  (`omac env detect`, le panneau Environnement du projet) au lieu d'un Lancer qui ne peut pas marcher.

### Pourquoi Tailscale et pas un relais public

Un relais (Cloudflare Tunnel, ngrok) éviterait l'app Tailscale sur le téléphone,
mais retire une couche de sécurité (#288) :

- **Le jeton seul.** Sur le tailnet, il faut une clé WireGuard de la machine et le
  jeton. Derrière un relais, seul le jeton protège `omac serve`, qui fait
  exécuter du code : un lien `#token=` qui fuit donne la machine.
- **Tout ce qui répond sans jeton devient joignable** (la page, le manifeste,
  `/i18n.json`, `/api/session`) : un bug d'authentification ne serait plus
  limité au tailnet.
- **Le relais voit tout** : un tunnel qui termine le TLS chez lui voit jetons,
  transcripts et code en clair.
- **Aucune limite d'essais de jeton** : sans conséquence sur un tailnet.

Un relais demanderait un tunnel nommé (une adresse fixe, donc un domaine), une
couche d'identité obligatoire devant lui (Cloudflare Access), un freinage des
jetons refusés par adresse du client, et de revoir `here`, puisque le relais se
connecte depuis 127.0.0.1.

## Les réglages

- **Ceux de la machine** sont dans `config.sh` (`omac config get|set|unset|list`,
  `packages/base/lib/prefs.sh`) : utilise une variable `OMAC_*` existante
  (`config.sh.example`) plutôt qu'une valeur en dur. Un réglage documenté dans
  `config.sh.example` est aussi dans le registre de `packages/base/core/settings.ts` (sa forme,
  validée avant d'écrire, et son défaut) et a sa ligne dans les Réglages
  (`packages/cockpit/web/src/settingsTables.ts`, libellé et aide dans `i18n/`), ou figure dans
  `NOT_IN_SETTINGS` avec sa raison (secret, commande lancée sans toi,
  installeur) : `packages/base/core/settings.test.ts` le vérifie.
- **Ceux d'un projet** sont dans `omac.db` (« Les réglages des projets »).
- `POST /api/settings` prend un verbe et ses arguments comme `/api/act` :
  `SETTING_VERBS` (`packages/base/core/actions.ts`) dit quelle commande il lance et ce que
  chaque argument doit être. Un texte de `.env` (`agents-env-write`,
  `project-env-write`) passe par stdin, jamais par argv. Un verbe long (`SETTING_JOBS`,
  `packages/base/core/settingJobs.ts` : nouveau projet, clonage, création sur GitHub, compagnon)
  passe aussi par `POST /api/settings/job`, qui répond aussitôt par un job suivi (#1663). Le thème et les polices
  sont dans `omac.db` (table `look`), les mêmes sur tous les appareils.

## La langue

OMAC parle français ou anglais selon un réglage, `OMAC_LANG` : `auto` par défaut
(`AppleLanguages` sur macOS, `LANG` sous Linux, l'anglais quand il n'a pas la
langue), `en` ou `fr`.

- **Un catalogue par langue** : `i18n/en.tsv`, la référence, et `i18n/fr.tsv`.
  Une ligne `clé<TAB>texte`, `{nom}` pour une valeur, `\n` pour un retour à la
  ligne ; une clé absente se dit en anglais. C'est la seule source des mots, pour
  le cockpit (`t("clé", {nom})`, `tn("clé", n)` qui choisit `clé.one` ou
  `clé.other`) et pour le shell (`omac_text CLÉ nom=valeur…`, `packages/base/lib/core.sh`).
- **La page** charge `/i18n.json` (servi sans jeton : l'écran de connexion est
  traduit) et le garde pour une ouverture sans réseau. L'état porte `lang` : une
  autre langue recharge le catalogue sans recharger la page.
- **Jamais traduit** : ce qu'écrivent les agents, les PR, les commits, les
  journaux, la sortie des commandes affichée telle quelle.
- **Les agents** reçoivent tout en anglais (prompts, brief, relances, retours de
  CI) ; `OMAC_LANG` n'ajoute qu'une ligne (`proof_language_ask`) qui leur dit de
  parler la langue de l'utilisateur.
- **Ajouter un texte** : la clé dans `en.tsv` et `fr.tsv`, écrite en toutes
  lettres dans le code (`t("stage." + id)` échoue) ; `tests/run.sh i18n` vérifie
  les deux catalogues contre le code ; une clé que rien ne lit y est signalée (`warn i18n`) sans échec. **Ajouter une langue** : `i18n/<code>.tsv`,
  et les métiers livrés dans `metiers/<code>/`.
- **Les métiers livrés** (#2120) sont en anglais dans `metiers/`, traduits dans `metiers/<code>/` : omac lit ceux de sa
  langue, sinon l'anglais ([FREE-SESSION.md](FREE-SESSION.md)).
- **Dans le Core**, `packages/base/core/catalog.ts` lit les catalogues ; `spokenLang()` y dit la langue résolue par
  `lang()` (`state.ts`), ou celle que `core_node` donne à une commande (`OMAC_SPOKEN_LANG`, interne, pas un réglage).

## Les secrets

Une clé d'API ou une valeur de `.env` se demande dans la boîte du cockpit
(`packages/cockpit/web/src/Secret.tsx`), jamais dans le chat d'un agent (le transcript la
garderait et le modèle la lirait).

- `POST /api/secret` la reçoit dans le corps (jamais journalisé) et la donne à
  `omac` sur stdin seulement, jamais par argv ni l'environnement. Seuls
  `provider-key`, `pool-token`, `env-set` et `apns-key` en prennent une (`secretCommand`,
  `packages/base/core/actions.ts`).
- L'agent la demande par `omac report --secret CLÉ [--secret-file .env]` : le
  chat montre un bouton par secret et l'agent ne reçoit que « CLÉ set in .env ».
  Le fichier doit être ignoré par git, et la livraison refuse de commiter un
  `.env*` (sauf `.example`, `.sample`, `.template`, `.dist`).
- Où ils sont gardés (`secret_get`, `secret_set`, `secret_delete`,
  `packages/base/lib/platform.sh`) : le trousseau sur macOS (par stdin, `security -i`), le
  Secret Service sous Linux, et sans Secret Service sur le bus
  (`secret_service_up`) `~/.local/state/omac/secrets` (mode 600). `omac doctor`
  dit lequel sert ; `tests/fixtures/secret/` le rejoue.
- Sur macOS, `omac serve` et `omac watch` lancés depuis SSH passent par le
  serveur `tmux -L omac` existant pour garder l'accès au trousseau de la session
  graphique (`service_start_graphical`), sinon refusent de démarrer.

## Dans un worktree

Le dépôt d'omac est aussi un projet d'omac : chaque worktree a son aperçu du
cockpit. `omac serve --dev` (le `PROJECT_DEV` du projet) lance le `packages/cockpit/core/server.ts`
et le front du checkout, sur 127.0.0.1 au port qu'omac garde pour le front du worktree
(`PORT`, tenu strictement : jamais celui du checkout principal ni d'un autre worktree ; lancé à la main sans
`PORT`, au premier port libre depuis 3000), contre l'omac installé, son état et son jeton. Avec `OMAC_SERVE_DEV`, il ne touche ni au
port ni aux fichiers `serve.*` du vrai serveur : il lit `omac.db` sans migrer,
garde ses jobs en mémoire, et ne lance ni synchro GitHub, ni usage, ni
scheduler. Le bash reste celui d'`OMAC_HOME` : un changement de `packages/*/lib/` ne tourne
qu'une fois mergé dans le checkout installé.

Le front y est en direct : Vite en middleware sur le serveur du Core
(`packages/cockpit/core/devFront.ts`, seulement avec `OMAC_SERVE_DEV`) sert `/`, `/src/*` et le HMR,
le Core garde `/api/*` ; pas de service worker, et le Core tourne sous
`node --watch-path=packages`. Sans `node_modules`, l'aperçu sert `web/dist`.

Sur un worker, cet état est presque vide : une issue d'omac qui change le cockpit
porte le label `vps` (`OMAC_VPS_LABEL`), et sa tâche démarre sur le VPS quel que
soit le `PROJECT_WORKER` du projet ([WORKERS.md](WORKERS.md)).

## Le front React

Le front (React, Vite, TypeScript) est celui du cockpit (`packages/cockpit/web/src/`) et les
vues de code (`packages/code/web/src/`), en un seul build, celui du produit : `web/`, dont
l'entrée `web/src/main.tsx` importe les deux. `web/build.sh` le construit
dans `web/dist/` (jamais commité) quand l'empreinte de ce qui y entre
(`web/dist/.build-hash`) a changé ; `omac update` (`web_build`) le relance,
`install.sh` le force, `omac serve` le fait au démarrage s'il manque. Le Core
sert `web/dist/` puis `packages/cockpit/serve/web/` (`app.css`, polices, icônes). Le build vise
Safari 15 (`target: 'safari15'`) ; `vite.config.ts` écrit aussi `dist/sw.js`.

- **Données** (`packages/cockpit/web/src/data.ts`, `store.ts`) : un store par domaine, que le flux
  ne remplace que pour les domaines changés, en gardant l'objet d'une ligne
  inchangée. Les lectures à la demande passent par TanStack Query
  (`packages/cockpit/web/src/query.ts`, `queryKeys`) ; les écritures restent `act` (clé
  d'idempotence), optimistes quand une carte doit bouger (`packages/code/web/src/optimistic.ts`).
  L'app, chaque vue et le détail ont leur `ErrorBoundary`.

### Adresses

Le cockpit suit son adresse avec TanStack Router (`route.ts`, `router.tsx`,
`createBrowserHistory`) : `/VUE` (`ROUTED_VIEWS`), et dans la recherche `task=`
(le worktree ouvert), `item=` (`KIND:ID`), `source=` et `mail=` pour la boîte de
réception. `/` mène à la vue gardée ; une ancienne vue (`inbox`, `reviews`,
`loops`…) ou une vue inconnue est remplacée par celle qui l'a reprise : aucune
adresse ne laisse l'écran vide. `omac serve` sert la page pour chacun de ces
chemins (`PAGES` de `packages/cockpit/core/api.ts`, et ceux qu'un produit ajoute par `page`), le service worker aussi hors ligne. Le
fragment ne garde que le jeton (`#token=`) et les anciennes demandes (`#view=`,
`#card=`), traduites en adresse. L'adresse est la seule source de la vue, de la
tâche et de l'élément ouverts : les composants la lisent par `useShown()`
(`address.ts`), le code hors React par `shown()`, et tout passe par `go()`, qui
regroupe les changements d'un même clic en une entrée d'historique. Restent dans
les stores : les brouillons, les replis, les
panneaux.

### Ce qu'une route affiche

`panesOf` (`route.ts`) donne, avec la largeur, le rôle de `#list` et de
`#detail` ; `App.tsx` le pose en `hidden` et `data-pane` sur les deux sections,
qui restent montées. Aucune classe de `<body>` ne cache ni ne montre une section :
un écran vide ne peut venir que de `panesOf`, que `route.test.ts` vérifie pour
chaque vue, large et étroit.

| Route | Grand écran | Téléphone |
| --- | --- | --- |
| toute vue `?task=…` | la tâche à la place de la liste (`full`) | détail seul |
| `/backlog` | colonnes (`columns`), un `?item=` par-dessus (`over`) | liste seule, ou détail seul |
| `/dashboard`, `/home` | pleine largeur (`fill`), un `?item=` par-dessus | liste seule, ou détail seul |
| `/agents` | pleine largeur (`fill`), et ses pages `?tab=history`, `?tab=loops` ; un `?item=` à sa place (`full`) | liste seule, ou détail seul |
| `/board`, `/canvas`, `/loops`, `/inbox`, `/reviews`, `/done` | d'anciennes adresses : la place qui a repris chacune (`MOVED_VIEWS`, #2045) | de même |
| `/journal`, `/machines` | pleine largeur (`fill`) | liste seule |
| `/messages`, `/project` | pleine largeur, ou liste et élément côte à côte (`side`) | liste seule, ou détail seul |
| `/project/<label>` | mène à `/agents?item=home:<label>`, la page d'accueil du projet dans le détail de la vue Agents (#1691, #1696) ; `?tab=…`, l'ancienne adresse de ses réglages, à leur section dans cette page (`&tab=<section>`, #1752) | page seule |
| `/settings` | la page des réglages (`full`) ; l'ajout d'un projet à côté de la liste | liste seule, ou réglage seul |
| `/chats` | liste et conversation côte à côte | liste seule, ou fil seul |

Les classes de `<body>` qui restent ne sont que d'habillage (`kanban`,
`with-tabs`, `nav-open`, `keyboard`, `sheet`, `swiped`, `panel-resizing`) ;
l'habillage propre à une vue passe par `#list[data-view=…]`.

## Le poids sur le réseau

Le cockpit sert souvent un téléphone en 4G : `omac serve` n'envoie que ce qui a
changé.

- Les fichiers de la page ont un ETag et `Cache-Control: no-cache` : un 304 vide
  tant qu'ils n'ont pas changé, et une mise à jour se voit à l'ouverture suivante.
  Compressés une fois, gardés en mémoire jusqu'à leur modification.
- Les morceaux du build nommés par leur empreinte (`web/dist/assets/*-HASH.js|css`) sont
  `immutable` pour un an : les dépendances y forment deux morceaux à part (`react`,
  `vendor`, `manualChunks` de `web/vite.config.ts`) dont le nom ne change qu'avec
  leurs versions, gardés d'un déploiement à l'autre. Les Réglages se
  chargent à leur première ouverture ; un onglet ouvert avant une mise à jour qui
  demande un morceau disparu recharge la page une fois (`vite:preloadError`,
  `packages/cockpit/web/src/staleChunks.ts`).
- Gzip pour le texte et le JSON de plus de 1 ko quand le navigateur l'accepte.
- Le flux n'envoie que les domaines changés (`patch`).
- Le transcript relu sans flux porte son empreinte : la page la renvoie
  (`since=`) et le serveur répond `{"unchanged": true}` tant que rien n'a bougé.
- Le reste de l'API n'est jamais gardé (`no-store`).
- La voix de « Lecture à voix haute » (`phonon-tts`, ses `.wasm` d'environ 5 Mo et son worker) se charge à la première
  écoute seulement : hors du morceau `vendor` et de la pré-mise en cache du service worker.

## La lecture à voix haute

Les réponses du compagnon s'écoutent (#1889) : un bouton « Écouter » à côté de Copier sous chaque réponse finie, un
lecteur au-dessus du champ, « Lire à voix haute » en icône dans la barre d'un fil (`ThreadBar.tsx`) et près des réponses rapides du compagnon,
Réglages › Lecture à voix haute. Le texte lu ne part chez personne.

- **Ce qui est lu** : `conversation/speech.ts` coupe le Markdown en phrases `{ raw, say }` ; le code, les liens et les
  chemins sont résumés, les numéros de tâche lus, les commits sautés. Les mots dits viennent d'`i18n` (`listen.say.*`).
- **La file** : `conversation/listenQueue.ts`, pure : un seul message à la fois, suivant, arrêt. La lecture auto ne
  prend que les fins de réponse de `replyEnds`, qui n'en donne aucune à une réponse en cours ; elle suit la
  conversation (le chemin de la tâche du compagnon) où on l'a allumée, désactivée par défaut, tous fils compris.
- **Le lecteur** : `listen/player.ts`, un seul pour le cockpit. Une interface mince (`listen/engine.ts`) entre lui et
  deux voix : Phonon (`listen/phonon.ts`), qui fabrique chaque phrase d'avance en WAV joué par un seul `<audio>`
  (écran verrouillé, Media Session), et la voix de l'appareil (`listen/deviceVoice.ts`), **locale seulement**
  (`listen/voices.ts`) : une voix en ligne enverrait le texte à son éditeur. La phrase lue est surlignée par la CSS
  Custom Highlight API, sans toucher au rendu du Markdown. Un seul `ListenBar` s'affiche, celui de la conversation lue.
- **Le modèle** : français, sous CC BY-NC 4.0 et à accès restreint sur Hugging Face. Rien dans le dépôt ni l'app :
  chaque utilisateur accepte ses conditions ; son jeton est le secret `HF_TOKEN` du coffre (celui de tous les projets, sinon
  celui d'un projet : `hfSecretOf`), demandé dans le réglage seulement s'il manque ou s'il est refusé.
  `packages/cockpit/core/listen.ts` télécharge une fois le modèle (épinglé à un commit, `OMAC_LISTEN_MODEL`) et les voix
  françaises (`gradium/phonon-voices`, public, Apache-2.0) sous `STATE/listen/`, puis les sert aux seuls appareils
  connectés (`GET /api/listen`, `/api/listen/file/NOM`, `POST /api/listen/token`, `/api/listen/install`). La page les
  garde dans le Cache API (`omac-voice-v1`), sous une clé sans jeton, et les remet à Phonon en URL `blob:`.
- **Pas de COOP/COEP** : ces en-têtes casseraient les artefacts, les aperçus et les images distantes ; Phonon tourne
  donc sur un fil, ou sur WebGPU quand l'appareil l'a (`device: 'auto'`). « Tester » affiche le délai avant le son et
  la vitesse par rapport au temps réel.
- **iPhone** : `UIBackgroundModes` `audio` et une session audio de lecture (`apps/ios`), pour que la lecture continue
  écran verrouillé ; essai à faire sur l'appareil (`apps/ios/README.md`).

## OMAC sur un VPS

omac tourne sur un serveur Linux sans bureau, dans le tailnet, et se pilote d'un
téléphone. `install.sh` reconnaît un serveur (ni `WAYLAND_DISPLAY` ni `DISPLAY`)
et installe Node 24 (binaire officiel, somme vérifiée, dans `~/.local`) et Claude
Code (son installateur natif), active `loginctl enable-linger` pour que
`omac-watch` et `omac-serve` démarrent au boot, et règle `OMAC_SERVE_HOST` sur
l'adresse Tailscale. Sans Secret Service, les secrets vont dans
`~/.local/state/omac/secrets` (« Les secrets »). `omac doctor` (section
« Server ») ne laisse en rouge que ce qu'une personne doit faire elle-même (se
connecter) et avertit sous 10 Go de disque ou 2 Go de mémoire.
`tests/install.sh` couvre l'installation de Node et sa somme de contrôle.

**L'écran de l'installation** (#2111) est dans `install.sh`, seul fichier présent avant le clone avec `curl | bash`, ses
mots compris (en, fr) : `screen_open` choisit la barre, de simples lignes, ou rien ; `step` ne parle qu'à un terminal ;
`say` écrit les lignes `==> `, dans `~/.local/state/omac-install.log` quand il y a un écran, sur la sortie sinon : c'est
ce que lit l'app Mac. Le script du pipe passe la main à celui du clone avec la réponse et les avertissements
(`OMAC_INSTALL_HANDED`, `OMAC_INSTALL_NOTES`). La fin est celle d'`omac start --no-open`.

**`omac start`** (`packages/cockpit/lib/start.sh`) est pour la personne : `cmd_startup` (ce que lance l'ouverture de
session, par les services systemd quand ils sont activés, sinon `omac serve --start`), puis l'attente d'une vraie réponse
d'`/api/state`, puis le navigateur. Sans écran ou en SSH, il n'ouvre rien de nouveau sur le réseau : l'adresse si un autre
appareil l'atteint déjà (`serve_reachable`), sinon `ssh -L`, sur le même port des deux côtés car Google revient toujours
sur `127.0.0.1:7685`. Les
étapes côté utilisateur : [SERVER.md](SERVER.md#on-a-headless-server).

## VPS partagé

Sur un VPS qui porte d'autres services (#881), omac et les piles Docker de ses
projets tournent sous **un utilisateur Unix dédié**, sans sudo, avec **Docker
rootless** ; tout son cgroup (`user-<uid>.slice`) est plafonné par systemd. Le
code Docker d'omac ne change pas : ports sur `127.0.0.1`, compose de chaque projet
respecté. `sudo install.sh --shared-vps` (#889, relançable) pose les paquets
manquants (`docker-ce-rootless-extras` à la version exacte de `docker-ce` ; le
Docker du système n'est ni arrêté ni remplacé), l'utilisateur (jamais dans
`sudo` ni `docker`), le linger, la délégation `memory cpu pids` du cgroup v2, les
plafonds (`MemoryMax`, `MemoryHigh` à 90 %, `CPUQuota` ; une relance garde ceux
qui sont posés), Docker rootless, Chrome pour la QA, Tailscale sans `--operator`
ni `--ssh`, puis `install.sh --yes` en tant qu'utilisateur. `--uninstall` fait le
chemin inverse.

Les fronts des tâches sur le tailnet (#914) passent par
`/usr/local/sbin/omac-tailscale-serve`, écrite par l'installeur (jamais copiée du
clone, que les agents modifient), et une règle sudoers d'une ligne sans joker.
L'aide n'accepte que `on`, `on-https`, `off`, `off-https` avec des nombres, un
port tailnet ≥ 10000 et un port local ≥ 1024. `omac` essaie `tailscale serve`,
sinon l'aide par `sudo -n`, sans jamais demander de mot de passe. Sur un worker
Linux, l'aide seule : `install.sh --front-helper --user NOM`. Le HTTPS du cockpit
passe par `tailscale serve` (« Tailscale »).

`omac doctor` (sections Docker et Server) vérifie Docker rootless, `DOCKER_HOST`
dans l'environnement des services, les plafonds et la délégation ;
`tests/install.sh` couvre les plafonds, la relance et le refus de toucher au
Docker du système. Quand la mémoire manque, une pile de worktree n'est pas montée
(`stack_machine_full`, « Environnement Docker »).

## OMAC dans Docker

Pour essayer omac sur un VPS partagé sans toucher à ses services : omac et ses
agents vivent dans un conteneur (`Dockerfile`, `compose.yaml`, `docker/`, s6)
plafonné, sous un utilisateur non root, sans port publié ni socket Docker monté.
Tailscale tourne dans le conteneur et sert le cockpit sur son nom MagicDNS ; le
volume `omac-home` (le `$HOME`) survit à un rebuild. Limites : aucun projet à pile
Docker, pas de navigateur de QA, `omac update` ne tire rien (la mise à jour passe
par l'image). `tests/docker.sh` le teste (job `docker` de la CI). Installer :
[SERVER.md](SERVER.md#omac-in-docker).

## Sous-systèmes

### État, `omac.db` et transitions

- `omac.db` est la seule source de l'état sur lequel omac décide (#542, #577,
  `packages/base/core/store.ts`) : tâches, backlog, reviews, file, boucle, agents vus
  (`agent-since`, `agent-seen`), besoins des PR (`pr-needs`, `ci-fixes`), listes
  Next, anomalies, Start retenus, une ligne de `state_rows` par ligne, et chaque
  changement d'un champ d'état dans `transitions`. Le bash ne les écrit jamais
  (#544) : `state_put DOMAIN` (`packages/code/lib/state.sh`) passe ses lignes à
  `node packages/base/core/put.ts`, qui les met dans `omac.db` en une transaction ; il les lit par
  `state_rows DOMAIN` (`sqlite3` en lecture seule, la table TSV d'avant, en-tête compris,
  dans l'ordre de `state_puts.header`). Un test sème l'état par `put.ts`, ou écrit les
  fichiers d'avant que `tests/seed.ts` (`fixture_seed`) verse dans la base ; `omac serve`
  supprime au démarrage les anciens fichiers projetés.
- **Après la fusion, une tâche se nettoie seule** (#2046). `after_merge` (`afterMerge`, `packages/code/core/observe.ts`) dit
  ce que garde la branche d'une PR que GitHub a fusionnée : `dirty`, `commits` (la tête n'est pas celle de la PR et la base ne
  les a pas), `resumed` (`resumedAfter`), sinon `clean` ; `-` pour une PR fermée, ouverte ou absente. `cleanVerdict`
  (`packages/code/core/mergedClean.ts`, pure) décide : attendre (agent au travail ou bloqué, message en file, boucle qui
  tient la ligne, worker absent), garder avec sa raison, ou nettoyer. `mergedCleanPass`
  (`packages/code/core/mergedCleanPass.ts`) passe à chaque changement des tâches, après `passEvents` pour que les watches
  aient lu la fusion, et une minute après quand une attente se lève sans changer les tâches. `cleanMerged` est la seule
  entrée, pour la passe et pour la boucle : le flow `clean` par `runBare`, muet, sans `force`, sous la réservation des jobs
  et sous `JOBS.during`. Un échec est noté dans `merged_cleanups` (migration 136) pour cette fusion et cette tête, et n'est
  pas retenté.
- `tasks`, `task-facts`, `checkouts` et `queue` sont calculés par le Core
  (#1378) : `omac tick observe` ne lit que tmux, git et les caches dans un
  fichier de faits (`state_observe_facts`), `packages/code/core/observe.ts` (`turnRead`,
  `taskStage`, `taskAttention`) en fait les lignes.
- **L'aspect d'une tâche, une règle en un seul endroit** (#1708) : `taskLook`
  (`packages/code/core/taskLook.ts`, fonction pure, un seul test en table `taskLook.test.ts`) calcule
  pour chaque tâche, à chaque lecture, toutes les notions que les vues montrent : `waits_on_you` et
  `wait_kind` (attend ton geste et pourquoi), `lane` (son couloir), `bot` (son visage : `paused`,
  `waiting`, `working`, `available`), `working`, `available`, `idle` (au repos : en pause ou rien depuis
  `IDLE_SECONDS`), `asleep_since` (endormi, `held asleep:SINCE` ; un compagnon seulement en pause),
  `starting` (`held` `starting`/`started`), `companion` et `threads_working` (un de ses fils à part travaille : son visage est
  `working`, `working` restant celui de sa conversation principale), `kept` (pourquoi le worktree d'une tâche fusionnée est
  encore là : `dirty`, `commits`, `resumed`, `offline`, `failed:RAISON`). Elle part de `attention`/`attention_actor`
  (`taskAttention`, `loopActor`) et y ajoute ce qui tourne encore : un job d'omac (`STATE/jobs-running`),
  la CI, la boucle (`loop`), et qui est la tâche : un compagnon n'attend que s'il
  demande (`ASKING`, #1702). Le domaine `tasks` de `/api/state` porte cet aspect sur chaque ligne
  (`registerDomain('tasks')`, `packages/code/core/register.ts`) ; `omac state looks` l'imprime ; la barre de
  menus (`watch_needs_you_count`), le digest (`stateSaid`) et les veilles (`taskHolds`) le lisent. Aucune
  autre copie de ces règles : le cockpit ne fait que le composer (voir [COCKPIT.md](COCKPIT.md)).
- Les autres fichiers du dossier d'état sont des caches, des verrous, des
  journaux ou l'état propre d'une primitive : [TRANSITIONS.md](TRANSITIONS.md)
  les classe et dit qui décide de chaque transition. Mets-le à jour quand une
  transition ou un fichier change.
- Traçabilité (#1012) : chaque transition porte sa cause (événement, tâche,
  session et tour, PR, head, run) ; `omac journal --trace CLÉ` (`packages/base/core/trace.ts`)
  en fait une chronologie. Une tâche, sa PR et son worktree ont un seul réservé à
  la fois (`packages/code/core/reserve.ts`, `packages/code/lib/reserve.sh`). Un flow a une deadline globale,
  ses suites sont durables (table `follows`, `resumeFollows`). Un message gardé
  passe `queued`, `sending`, `delivered`, `failed` (`packages/agents/core/held.ts`).
- Les domaines écrits par le Core seul : `parked` (#911, `packages/code/core/parked.ts`, verbes
  `park`/`unpark`) et `asleep` (`packages/code/core/asleep.ts`). `agent-starting` (#681) donne
  `held=starting`, puis `held=start-stalled:CAUSE` après 300 s sans statut.

### Primitives et flows

- Le Core décide, le bash exécute (#545) : `omac prim NOM ARGS…` (`packages/code/lib/prim.sh`,
  `packages/base/core/prim.ts`) rend une ligne JSON et un code de sortie (0 fait, 1 échoué,
  2 refusé, 3 occupé), sans décision métier. Le contrat et la liste :
  [PRIMITIVES.md](PRIMITIVES.md). Une primitive de plus va avec ses cas dans
  `tests/fixtures/prim/`, un par code de sortie (`tests/run.sh prims`).
- Les verbes décidés (#546) sont des machines XState de `packages/code/core/flows.ts` : une
  étape par primitive, relancée par `p-retry` si elle est idempotente, jamais si
  elle est refusée. Ceux qui ne sont qu'une action du board d'un seul tenant
  passent par une primitive `prim_whole`. `omac update` attend la fin des étapes
  non rejouables (`flows-unsafe`). Un verbe de plus va avec ses primitives, son
  cas dans `DECIDED` de `tests/serve_test.py` et `packages/code/core/flows.test.ts`.
- `packages/base/core/prim.ts` envoie au worker du bail les primitives de la liste fermée
  `ORDERS` ([WORKERS.md](WORKERS.md)) ; les autres tournent ici.
- Les workflows lançables à la main (#955, `packages/code/core/workflows.ts`) : ceux de
  `.github/workflows` qui ont `workflow_dispatch` (`GET /api/workflows`), un
  lancement vérifié contre leurs `inputs` puis la primitive `workflow-run`, suivi
  par un job `workflow`. `OMAC_GITHUB_API_URL` change l'URL de l'API (les tests).

### Le scheduler

`packages/base/core/scheduler.ts` (#548, toujours lancé par `omac serve` ; `OMAC_SCHEDULER=off`
le coupe, pour les captures) découpe la passe en workers métier : `agents`,
`observe`, `loop`, `quotas`, `updates`, `maintenance`, `health`, `ports`, `net`,
`relay`. Un worker est un module planifiable du même processus. Il part sur
événement (hook d'agent, `github.synced`, fin du worker dont il dépend :
`agents` → `observe` → `loop`) et sur un filet `croner` (cadence dans
`scheduler_tasks`), jamais deux fois à la fois (`p-queue`).

- `observe` a un `cooldown` de 15 s, sauf sur un hook qui dit du neuf (statut,
  question) : alors il part aussitôt (#1034). Une branche de tâche qui bouge
  (`branchRefStamps`) le relance aussi, et écrit `github.request` quand elle
  bouge sur le remote.
- `agents` et `observe` ont leur file, `loop` la sienne : un merge bloqué ne
  retarde pas l'état (#1011). La voie rapide (`packages/agents/core/lane.ts`) écrit la ligne
  d'une tâche dès qu'un hook ou `omac report` écrit, sans attendre `observe`.
- `agents`, `observe` et `loop` portent une `input` (empreinte de fichiers,
  `packages/base/core/tickInput.ts`) et un `maxAge` : une passe dont l'empreinte n'a pas changé
  est sautée (`skips`). Un hook, `github.synced` et un `again` forcent la passe.
  Les workers à entrée externe ont un filet de 5 min.
- Chaque passe est mesurée dans `scheduler_tasks` (`omac doctor`). Une tâche de
  plus va dans le worker qui la possède ([TRANSITIONS.md](TRANSITIONS.md) §5),
  son entrée dans `packages/base/core/tickInput.ts`, jamais un `sleep`. Dans une boucle sur les
  projets ou les tâches, un `$(…)` est un processus : lire avec `state_slurp`.
- `omac watch` n'est qu'une façade (pidfile, restauration, alerte quand
  `scheduler.beat` a plus d'une minute).

### La boucle

La passe est celle du Core (#1379, `packages/code/core/loopPass.ts`, lancée par le worker
`loop`, ou par `loop_tick` quand le scheduler ne tourne pas). `decide`
(`packages/code/core/loop.ts`) lit `loop.tsv` et `tasks.tsv` et donne les opérations de chaque
ligne, les lignes en cours puis les `queued` (`decideAll`) ; la passe prend
`loop.lock` (le protocole de `lock_take`, porté tel quel dans `packages/base/core/lock.ts`), écrit `loop.tsv` par le store et ne demande au bash, par `loop-do`,
que les actions qu'il fait encore (`loop_do_*` : livrer, relire, QA,
contrôler, prévenir), chacune suivie des opérations de son code de sortie. Le
démarrage, la fusion, le nettoyage et le travail renvoyé à l'agent sont les flows
du cockpit (`start`, `merge`, `clean`, `feedback` de `packages/code/core/flows.ts`, lancés par
`runBare` sans
carte), le pull du checkout principal la primitive `pull` : le Core les exécute
lui-même (`CORE_ACTIONS` ; le nettoyage par `cleanMerged`), sous la même réservation que les jobs, avec les codes
que `decide` attend (6 fusion seulement demandée, 7 head bougé, 3 pull à
réessayer). Un démarrage, un nettoyage ou un pull plus long que 5 s continue dans
le Core et la ligne attend sa fin. La colonne `wait` dit ce qu'attend une ligne qui ne bouge
pas. Une règle change dans `decide` et se teste dans `packages/code/core/loop.test.ts` ;
`tests/fixtures/loop/` ne rejoue que le câblage (un scénario par fixture, un par
verbe `loop-do` et par commande, `row N k=v…` pour partir de l'étape testée).

- Une tâche passe par la relecture puis, si la colonne `qa` dit `on`
  (`PROJECT_QA`), par l'étape `qa` avant `ship`.
- Une ligne arrêtée en `needs` repart quand sa raison disparaît (#970) :
  `needs/ci` quand les checks sont verts ou que le `head` change
  (`back = head:<sha>`). `omac loop start N` sur une issue en `needs` la reprend.
- La relecture : `loop_do_review` lance un `claude -p` éphémère
  (`OMAC_REVIEW_CMD`) avec le dossier du prompt `loop-review`, qui finit par les
  outils MCP `approve` ou `feedback` (rôle `review`, plus `hold` en autopilote).

### QA, contrat d'acceptation et calibration

- `omac qa verdict PATH 'JSON'` (`packages/code/lib/qa.sh`) n'est que le transport : `packages/code/core/qa.ts`
  valide le verdict (zod `.strict()`), le route sans modèle (`decideQa`) et le
  garde dans `qa_verdicts` ; la boucle agit dessus. Le JSON passe en argument sur
  une ligne (en `dontAsk`, un heredoc ne correspond jamais à `--allowedTools`).
- `omac qa run PATH` lance un `claude -p` éphémère en lecture seule
  (`OMAC_QA_CMD`, `dontAsk`, 1800 s au plus) avec le dossier du prompt `qa` ;
  `OMAC_QA=1` active les règles `qa` du Supervisor (écritures et `.env*`
  refusés). Le compte de test vient de `test_account` (`packages/code/lib/qa.sh`) ; l'agent n'en voit que les
  noms, et rend `unclear` avec `needs_account` quand il lui manque.
- Le contrat d'acceptation (#810, `packages/code/core/contract.ts`, `PROJECT_QA_CONTRACT`) :
  l'agent écrit `acceptance.json` avant le code (`omac report --status contract`),
  `omac qa contract` le fait relire (`agree` ou `amend` par `omac qa answer`) ;
  agréé, il est gelé dans `qa_contracts` et remis par tout `omac report`. Seul
  `omac qa verdict` écrit `passes`. Rouvrir : `omac qa reopen PATH`. Ce que
  l'agent en lit : [`skills/omac/contract.md`](../skills/omac/contract.md).
- La calibration (#811, `packages/code/core/calibration.ts`, `qa_outcomes`) garde ta première
  décision sur un verdict (`approved`, `sent_back`, `merged`) ; les 3 derniers
  verdicts que tu as contredits vont dans le prompt `qa` (jamais ceux d'un autre
  projet) ; `GET /api/qa/stats?root=` donne l'accord sur 30 jours.

### La livraison et la reprise

- **La livraison à l'arrêt** (#1048, `packages/code/core/deliver.ts`, verbe `deliver`) : quand
  l'agent s'arrête avec du travail, une demande par worktree va dans `deliver/`
  (`proof_deliver_request` ; la passe de la boucle aussi, `askDelivery` de
  `packages/code/core/deliver.ts`, pour un projet GitHub dont le dépôt est dans `repos`). Le Core la prend
  (`startDeliveries`, un job par worktree, en file avec `commit`/`push`/`ship`) :
  `deliver-prepare` (`proof_deliver_prepare`) dit d'abord si l'agent attend une
  réponse (la question va sur la carte, rien n'est livré), puis applique les
  gardes (contrat `proof_contract_guard`, liste de travail inachevée
  `proof_unfinished_gate` ; `OMAC_REPORT_GATE=off` les coupe), commite
  (`proof_commit_all` : identité git, aucun `.env*`, hook ; le verbe `commit` y
  passe aussi) et lance `PROJECT_PRECHECK` (`proof_precheck`, 120 s au plus) : en
  échec, rien n'est poussé. Puis `ship`, sans lancer les tests : des tests en
  échec ou périmés ne font que passer la livraison en `needs_review`.
  `deliver-record` écrit le résultat (`delivery.json`, ou « Non livré : … » en
  rapport `dismissed` qui ne bloque rien). Rejoué par `tests/fixtures/deliver/`,
  `tests/fixtures/loop/deliver-on-stop.txt` et `packages/code/core/deliver.test.ts`. Ce que l'agent en lit :
  [`skills/omac/deliver.md`](../skills/omac/deliver.md). `omac report` ne livre
  pas : il dit bloqué, une question, un secret, un résumé ou le message du commit.
- **La reprise** (#812, `resume_text`, `packages/code/lib/proof.sh`, prompt `resume`) : un texte
  envoyé à l'agent d'un worktree déjà entamé, quand l'agent était parti (aucun ne
  tourne, ou son transcript n'a pas bougé depuis 900 s), porte un bloc `[omac]`
  qui lui fait relire `git log` et son dernier rapport, lancer `omac check` et
  vérifier le front avant tout code, puis la ligne des ressources (`task_resources_ask`). `feedback_compose` est le seul appelant ;
  `tests/fixtures/resume/` le rejoue.
- **Ce que l'agent a fait** (#1047, `packages/conversation/core/activity.ts`) : rebâti sans modèle
  depuis le transcript, le git de la branche, `tasks.tsv` et les runs du bouton
  Tester ; `packages/conversation/core/proofPatterns.json` est l'unique définition d'un test, d'un lint
  ou d'une modification, que `board_proof_summary` lit aussi. `GET /api/activity`
  rend aussi le fil de l'agent (`packages/conversation/core/trail.ts`) ; le front d'une tâche passe par
  le relais `packages/code/core/frontRelay.ts` (l'adresse de la page, son historique et le mode Désigner,
  `packages/code/serve/relay/`).

### Agents, sessions et pont stream

- `packages/agents/lib/stream.ts` est le pont derrière lequel tourne tout agent Claude,
  compagnons compris. Il écrit `agents/<s>`, `activity/<s>`, `stream/<s>/ask`,
  `stream/<s>/pid` et prend les messages dans `stream/<s>/inbox/` ; une réponse du
  chat à un agent dont le pont tourne ici y est déposée par le Core lui-même
  (`packages/agents/core/streamBridge.ts`). Son inbox prend aussi `{kind:"plan"}` (verbe `plan`,
  #1057). Quand le Claude du pont meurt ou demande `/login`, le pont écrit
  `stream/<s>/fallen`, notifié une fois. Sans Node 24 ni le Claude Code
  d'`OMAC_MIN_CLAUDE`, `tmux_agent_start` refuse de démarrer l'agent.
- Les hooks des agents sont dans le fichier `--settings` que `sess_claude_hooks`
  écrit par projet et par rôle : épinglage du transcript (`SessionStart`),
  journal des commandes, Supervisor, `Stop` ; chacun lance `omac agent-hook` ou
  `omac supervise`. `AskUserQuestion` est lu dans le payload (`sess_ask_lines`).
  Un `Stop`, ou le `finished` du pont (`sess_stream_finished`), qui laisse du
  travail dépose une demande de livraison ; un Stop n'est jamais refusé.
  `tests/fixtures/hook/claude-*.env` rejoue les payloads.
- Chaque agent sur un checkout a son propre `TMPDIR` (#1113, `agent_tmpdir_make`),
  `~/.omac/tmp/<project_id>/<worktree>`, hors du checkout, supprimé avec lui ;
  `/tmp` n'est jamais vidé ([`skills/omac/files.md`](../skills/omac/files.md)).
  Un agent relancé dans une session tmux déjà ouverte reçoit l'environnement d'une session neuve (`TMPDIR`, compte
  GitHub, clés, `agents.env`) : `tmux_session_env_renew` le repose et rouvre le shell du volet (#1989,
  `tests/fixtures/sess/env-restart.env`).
- Un agent ne lance jamais de navigateur lui-même (#1511) : un agent de tâche et une
  session libre reçoivent le serveur MCP `omac-browser` de la QA (`project_claude_mcp`,
  `qa_browser_config`, ses captures dans le dossier de preuve, le compte de test du projet
  par `--secrets`, [PROJECTS.md](PROJECTS.md)), que la session lance et
  qui meurt avec elle, dans un `TMPDIR` court à lui (`/tmp/omac-browser.…`, `agent_browser_tmpdir`, `packages/agents/lib/browser.sh`, supprimé à
  son arrêt : sous celui de l'agent, les sockets de Playwright et de Chrome dépassent la longueur permise, #2055),
  et `omac shot URL` (`packages/code/lib/proof.sh`, `proof_capture` :
  un Chrome à usage unique, dans un dossier court fait par la même fonction, chef de son groupe de processus, tué
  avec ses aides à la fin ou à son délai). La maintenance arrête un `chrome --headless`
  resté orphelin (parent mort : init, `systemd --user`, launchd) dont le profil est sous
  `~/.omac/tmp/` ou `/tmp/omac-browser.…` (`agent_browser_sweep`, `packages/agents/lib/sess.sh`), puis les dossiers
  `/tmp/omac-browser.…` dont le navigateur a été tué (le numéro de son processus est noté dedans, `agent_browser_tmp_sweep`).
- Le navigateur d'un agent de tâche ou d'une session libre se voit en direct dans le cockpit, et l'utilisateur peut y prendre
  la main (#2071, #2081, maquette `docs/mockups/navigateur-unique.html`). Le run QA garde le sien, sans rien de cela.
  - *L'onglet* (`BrowserTab.tsx`) montre deux pages, jamais mêlées : celle de l'utilisateur, le site dans une iframe
    (`SitePage.tsx`), et celle de l'agent, une image. Ce sont deux sessions : connexion et panier peuvent différer.
    `browserMode.ts` décide laquelle, sans rien dessiner. L'iframe reste montée, cachée et inerte, pendant le suivi ; le flux
    de l'agent n'est ouvert que pendant le suivi. Un geste sur sa page fait revenir, sauf avec la main : un calque le retient
    jusqu'à sa fin (`LeavingGesture`), il n'atteint aucune des deux pages.
  - *L'adresse de la page de l'utilisateur* vient de l'écouteur du relais (`listener.js`) : l'iframe est d'une autre origine.
    Sur un message qui porte la clé, il dit chaque changement d'adresse, même sans rechargement, et obéit à `go` (même
    origine seulement), `back`, `forward` et `reload`, par l'API Navigation de la page : `history.back()` ferait reculer le
    cockpit. La clé et le port du relais d'un worker se lisent par l'adresse publiée (`farRelay`, `GET /api/front`).
  - *Le gardien* (`packages/code/core/browserGate.ts`, `browser-server --view DIR`) tourne dans le processus du serveur MCP
    de Playwright, entre lui et l'agent : aucun processus de plus, aucun port de débogage. `--init-page` lui donne chaque
    onglet (`browserPage.ts`) : l'image et le curseur viennent d'une session DevTools sur le tube de Playwright, ouverte
    tant que quelqu'un regarde. Il écoute sur `view.sock`, dans le dossier court du navigateur, et le dit dans
    `proof/<worktree>/.browser/gate.json` ; à côté, `last.jpg` et `last.json` (la dernière page, l'historique sans valeur).
  - *Le trajet* : le Core tient une pièce par tâche (`browserView.ts`), sur le socket de cette machine ou par le démon du
    worker ([WORKERS.md](WORKERS.md) § 5). L'écran reçoit une réponse HTTP continue et envoie ses gestes par
    `/api/task-browser/act` (`browserRoutes.ts`). Une image en retard est remplacée, jamais mise en file. La pièce garde la
    dernière en mémoire pour l'écran qui arrive (une page immobile n'en donne pas d'autre) ; un écran qui n'entend rien
    pendant 25 s dit la liaison coupée et la rouvre.
  - *L'image nette* (#2079, `browserSharp.ts`) : le direct de Chrome a un pixel par point. Après 300 ms sans mouvement, le
    gardien prend une capture (`Page.captureScreenshot`, `clip.scale`) à la taille du panneau et à la densité de l'écran, 2 au
    plus ; la page n'en voit rien (`devicePixelRatio`, largeur, captures de l'agent). Jamais pendant un appel de l'agent. Un
    changement isolé (curseur qui clignote) attend la capture suivante, une par seconde au plus, au lieu de repasser au flou.
    Avec deux écrans, la taille est celle du dernier arrivé.
  - *Le repos* (#2079, `browserRest.ts`) : Chrome (environ 400 Mo) se ferme quand personne ne regarde ni n'a la main, 10 min
    après la fin du tour (`agents/<session>`) ou après 60 min sans appel ; jamais sur un appel à l'aide (`omac report --browser`)
    ni si la session ne se lit pas. Le gardien garde les cookies, `localStorage` et IndexedDB dans sa mémoire, jamais sur le
    disque, et les remet au prochain appel de l'agent, sur la dernière adresse. `sessionStorage`, les formulaires et les autres
    onglets sont perdus : l'agent en est prévenu (`prompts/browser-rest-*.md`). `--idle-timeout 0` coupe la minuterie de Playwright.
  - *La main* (`browserHand.ts`) : un seul agit à la fois. Prise pendant un geste de l'agent, elle attend sa fin ; ses
    appels suivants sont retenus dans le gardien, avec une progression toutes les 20 s (Claude Code abandonne un appel muet
    au bout de 30 min), et répondus sans erreur au bout de 25 min. Au retour, l'agent est prévenu ; un clic ou une saisie qui
    visait la page d'avant n'est pas joué. Oubliée, elle revient seule : 2 min sans liaison, 10 min sans geste.
  - *Ce que l'utilisateur tape* reste en mémoire et n'est écrit nulle part (`browserMask.ts`) : tout texte que Playwright
    répond ou écrit passe par `Context.redactSecrets`, que le gardien enveloppe. Pendant la main, une ligne de console est
    écrite sans son contenu ; au retour, la console et les requêtes de cette période sont oubliées et les champs passent en
    points. Si une version de Playwright n'a plus ces points d'accroche, la main est refusée et le direct reste.
  - *La taille* : la largeur choisie par l'agent ne change jamais en direct ; la hauteur suit le panneau entre deux gestes,
    jusqu'à son premier `browser_resize`. Sur un téléphone, la page prend sa largeur le temps de la main.
- Chaque agent qu'omac lance (`tmux_agent_start` : tâche, compagnon, revue, tâche d'un worker) tourne
  sous Linux dans un scope à lui de la tranche systemd utilisateur `omac-agents.slice` (#1790,
  `agents_slice_wrap`, `packages/agents/lib/sess.sh`), avec tout ce qu'il lance (tests, builds,
  navigateurs, serveurs de démo). Chaque scope a son plafond (`MemoryMax`, `OMAC_AGENT_MEMORY_MAX`, 25 % de la
  RAM, #1870) : une session qui le passe a un de ses processus tué, les autres continuent. La tranche les borne
  ensemble : `MemoryMax` (50 %), `MemorySwapMax` (1 Go), `CPUWeight` (20), réglables par `OMAC_AGENTS_*`
  (`config.sh.example`), jamais de `MemoryHigh` : au-delà, le noyau ralentissait tous les agents à la fois, le
  fautif comme celui à qui l'on demandait d'arrêter, sans en tuer aucun (le gel du 16/12, #1870). omac écrit son
  unité dans `~/.config/systemd/user/` quand ses réglages changent. Le scope a `OOMPolicy=continue` (systemd 253+) :
  un test tué par l'OOM ne tue pas l'agent ; un Claude tué par l'OOM de la tranche tombe avec cette raison
  (`stopReason`, `packages/agents/core/agentsSlice.ts`).
  Dans son scope, le noyau tue d'abord les commandes de l'agent : Claude lance chaque commande Bash dans une session
  à elle (`setsid`), et le pont (`packages/agents/lib/stream.ts`, `scopeGuard`) met toutes les 5 s
  `oom_score_adj` à 1000 aux processus du scope hors de sa session, jamais au pont, à Claude ni à ses serveurs MCP ;
  une commande tuée est dite dans le volet et à l'agent (`prompts/memory-killed.md`). Stop (échap sans question
  posée) tue ces commandes avec le tour (`agentInterrupt`, `packages/agents/core/agentActs.ts`, et le pont pour un
  worker) ; Quitter envoie TERM au pont puis tue tout le scope par le noyau (`cgroup.kill` : `agentQuitScope` côté
  Core, sans bash ni tmux ; `agent_stop`, `packages/agents/lib/sess.sh`, côté worker) — le `kill` du groupe du volet
  ne touchait pas les commandes, chacune dans sa session. Ces lectures et écritures passent par les fichiers du noyau
  seuls (`packages/agents/core/agentScope.ts`), pour marcher sur une machine sans mémoire libre. Une saturation qui
  dure (`memory.pressure` full de la tranche ≥ 20 % pendant 3 min) donne un message important de la boîte sur la
  tâche de la session la plus lourde et une notification, une fois par épisode, pour ce serveur comme pour chaque
  worker (`packages/agents/core/agentsPressure.ts`, `packages/cockpit/core/saturation.ts`).
  Sans systemd utilisateur (macOS), la commande d'avant, et la vue Machines dit pourquoi.
- `prompts/` tient les prompts (avec `modes/`), `packages/base/lib/prompts.sh` en est le
  registre, `prompts.local/` les surcharges de la machine (`omac prompts`). Un
  prompt se lit par `prompt_text`/`prompt_render`, jamais depuis un heredoc ; en
  ajouter un : le fichier, sa ligne dans `prompts_registry` et ses libellés dans
  `i18n/` (`tests/run.sh prompts`). Le préfixe `[omac] ` reste dans le code.
- `skills/omac/` est le skill des agents de tâche (#1260), lié dans le dossier `skills/` du compte Claude
  (`skill_install`, `packages/agents/lib/agents.sh`). `SKILL.md` est un index qui dit, par sujet,
  quelle page lire ; chaque page dit quoi faire et nomme sa source en tête.
  `tests/skills.test.mjs` vérifie l'index, les tailles et les drapeaux cités. Le
  compagnon a le sien, `skills/omac-companion/`.
- La mise en veille (#924, `packages/code/lib/idle.sh`) : `idle_tick` mesure l'activité,
  `packages/code/core/asleep.ts` décide (`taskDue`) ; une tâche inactive depuis un jour a son
  agent et son front arrêtés (`held=asleep:SINCE`), et tout ce qui rend la main à
  l'agent la réveille (`idle_wake`). `tests/fixtures/sleep/` le rejoue.
- Passer une tâche à un autre agent avec la conversation : `agent_switch`
  (`packages/agents/lib/sess.sh`), `packages/agents/core/handoff.ts`, prompt `agent-switch`.
  Sur une tâche locale, le menu propose les agents de `pool-options`. Le choix confirmé
  pendant un tour transmet `interrupt` pour autoriser son arrêt après préparation du relais.
  Le nouvel agent reçoit un extrait de 20 000 caractères, sans reprendre le fil natif de l’autre.

### Comptes, pool et mémoire

- Un compte Claude par projet (#438) : `PROJECT_CLAUDE_CONFIG_DIR` devient
  `CLAUDE_CONFIG_DIR` dans `project_agent_args` ; `tmux_agent_start` refuse un
  dossier absent ou sans compte connecté, jamais de repli sur `~/.claude`.
  Connecté veut dire que la connexion marche (#1591, `claude_signin_state`, lu
  sans requête comme `claude auth status`) : un jeton d'accès expiré sans
  refresh token ne l'est pas, ni un compte dont Anthropic a refusé le jeton à
  la dernière lecture des limites (401 ou 403, `signinRefused` de sa fiche
  d'usage, #1605 ; le compte par défaut, qui peut tourner sur
  `CLAUDE_CODE_OAUTH_TOKEN`, n'est jugé que sur `pool_ready`). Le pool n'en
  fait jamais une destination, ni d'une bascule ni d'un Start (`pool_ready`,
  `signinProblem` de `pool.ts`) ; sans autre destination, l'agent reste où il
  est et `pool.tsv` dit une fois pourquoi (une ligne dont `to` vaut `from`,
  « compte X écarté : pas de connexion », que `pool-burst` ne compte pas) ; un agent refusé le dit une fois par compte
  (`claude_signed_out_tell`, un message important dans la boîte par le crochet
  `OMAC_HOOKS_CLAUDE_SIGNED_OUT`, à nouveau seulement après une reconnexion),
  l'anomalie `account-signed-out` le relève, et Réglages › Comptes montre
  « Connecté » ou « Plus connecté » avec la commande.
  `packages/agents/lib/usage.sh` écrit une fiche d'usage par compte ; `usage_blocked ROOT` ne
  regarde que celle du projet. La file (`state_queue_facts`) le demande pour tous les projets
  en une passe, `usage_blocked_roots` : deux appels au Core (`resolveAll`, `pickAll`) quel que
  soit leur nombre (#1655).
- Le pool d'abonnements (#974) : `OMAC_AGENT_POOL` ou `PROJECT_AGENT_POOL`, une
  entrée `agent:dossier` par ligne. La décision est dans `packages/agents/core/pool.ts`
  (`resolvePool`, `pick`, `next`) ; `packages/agents/lib/pool.sh` exécute (`pool_pick` au Start,
  `pool_watch` dans `quotas`, `pool_switch` par `agent_switch`). Le compte d'une
  tâche est la mémoire `project-account` ; entre deux comptes Claude,
  `claude_conversation_carry` copie le transcript et l'agent repart en
  `--resume`. Les bascules vont dans `pool.tsv`. Une seule bascule par passe
  `quotas` (toutes les 5 min, #1584), les agents dont l'écran montre la limite
  d'abord ; un compte dont une fenêtre est à `OMAC_USAGE_STOP` n'est jamais une
  destination ; un compagnon au repos ne repart sur une nouvelle conversation
  que quand son écran montre la limite. Plus de 3 bascules dans la même minute
  lèvent l'anomalie `pool-burst`.
- Connecter un compte depuis le cockpit (#976, `omac pool connect…`) : une
  session tmux cachée lance `claude auth login`, `pool_connect_screen` lit son
  écran (`tests/fixtures/poolconnect/`), le code collé passe par `/api/secret`.
  Pour Codex, `codex login --device-auth` affiche un code à saisir chez OpenAI.
  `CODEX_HOME` isole les comptes. Le pool réagit aux limites signalées par Codex
  sans mesurer ses fenêtres de consommation en avance.
- Le dossier partagé entre comptes (#994, `OMAC_CLAUDE_SHARED_DIR`) :
  `packages/agents/core/claudeShared.ts` décide et écrit ; `omac pool share [--dry-run]` y
  fusionne `settings.json`, `CLAUDE.md` et les skills, sans jamais toucher
  `.credentials.json`, `.claude.json`, `projects/` ni `plugins/`.
- Une mémoire par projet (#1129, `packages/agents/lib/memory.sh`) : chaque agent Claude d'un
  projet, quel que soit son compte, reçoit `autoMemoryDirectory` =
  `~/.local/state/omac/memory/<slug>/` dans son fichier `--settings` ; avant le
  premier agent, `project_memory_ready` y fusionne une fois la mémoire de chaque
  compte (rien supprimé, un conflit gardé sous deux noms et signalé dans
  `MEMORY.md`). `doctor_claude_memory` avertit d'une mémoire encore répartie ;
  `tests/fixtures/memory/` le vérifie. Sur un worker, un cache de celle du VPS
  (`packages/agents/core/memory.ts`, [WORKERS.md](WORKERS.md)).
- Les connecteurs claude.ai par rôle (#1139, #1490, #1517) : **le métier décide**, commun à tous les projets,
  et chaque projet en ajoute ou en retire pour ses agents (`PROJECT_METIER_CONNECTORS`).
  L'agent d'une tâche (code, plan-code, lot, boucle) n'a que ceux du métier
  `code` (sa copie commune `STATE/metiers/code.md`, sinon celui d'omac, avec le changement du projet),
  donnés par le crochet `OMAC_HOOKS_AGENT_CONNECTORS` (`metier_task_connectors`,
  `packages/code/lib/bot.sh`) à `project_connector_settings` ; une session libre
  ou un spécialiste, ceux de son métier (kv `agent-connectors`) ; un bot et ses
  routines, ceux du sien (`OMAC_HOOKS_COMPANION_CONNECTORS`, `ROUTINE_CONNECTORS`) ;
  une routine d'un projet sans bot, aucun (`--strict-mcp-config`).
  `disableClaudeAiConnectors` sans liste, sinon les autres refusés par leur nom
  (`deniedMcpServers`). Un compte Claude tout neuf, dont omac ne connaît encore aucun connecteur (`claude mcp list`
  lancé en arrière-plan, aucun jamais connecté), n'en coupe aucun : la session les garde tous plutôt qu'aucun, et une
  routine autorise les outils des noms listés (#1915 ; avant, la première session d'un omac neuf se disait sans
  accès et la suivante les voyait). Le compagnon sans métier les garde tous. Sur un worker,
  le VPS envoie ceux du métier `code` (`PROJECT_TASK_CONNECTORS`,
  `worker_project_settings`). Ils se règlent dans Réglages › Métiers
  (`MetiersSettings.tsx`, `GET /api/metiers`, `POST /api/metier/save|revert`,
  `saveMetier`, `revertMetier`) : un interrupteur par connecteur du compte
  (`omac project connectors ROOT` ; `--check NOM…` demande à Claude maintenant, en un appel pour plusieurs noms, et relit la liste gardée, #1896, #2102). L'ancien réglage par projet est passé une
  fois dans les métiers du projet au démarrage d'`omac serve`
  (`migrateConnectors`, `metiers.ts migrate`). Les connecteurs que des métiers livrés nommaient avant #2126 restent à
  l'installation qui les a ([FREE-SESSION.md](FREE-SESSION.md), `metiers-kept.json`). `tests/fixtures/memory/connectors.env`
  et `metiers.test.ts` le vérifient.
- Un compte GitHub par projet : `PROJECT_GH_USER` passe par `gh()` et `GH_TOKEN`
  (`sess_env_args`), et `git()` donne le jeton de ce compte aux appels git qui
  parlent au remote. `tests/fixtures/gituser/` le rejoue.

### Le serveur MCP

Les agents qui pilotent omac (le compagnon, la relecture) n'ont pas Bash pour
piloter, mais des outils typés (validés par zod) d'un serveur stdio,
`packages/conversation/core/mcp.ts` (`@modelcontextprotocol/sdk`), que Claude Code lance par
`--mcp-config` (`mcp_config`, `packages/conversation/lib/mcp.sh` ; `omac mcp --config ROLE [--task
PATH]` l'imprime). Codex le lance par `mcp_servers.omac` pour la durée du processus.
Les deux ponts utilisent `project_agent_mcp` pour choisir le rôle et la tâche.
L’orchestrateur peut choisir l’agent dans `start` ou demander `agent_switch` avec le
chemin de la tâche. Le worker compose alors le transfert sur place. Les lectures sont les tables d'`omac state` plus
`transcript`, `usage`, `anomalies` et `task_summary` ; les actions passent par
`boardValue` (la vérification du cockpit) puis `omac dashboard --act board`, ou,
pour `reply`, `keys` et `plan` relayés par `relay_decision`, par
`omac dashboard --act core`, qui les poste au Core (routés vers le worker de la
tâche, #1336). Le rôle est la liste d'outils de `ROLES` (`packages/conversation/core/mcp.ts`), remplie par
`registerTool(nom, rôles, outil)` : la conversation y met les siens (boîte, artefacts, routines, leçons, décisions,
`cockpit_action`, `propose`, `proposal_report`, `transcript`, `usage`, `anomalies`, `note_orchestrator`), omac les siens dans `packages/code/core/mcpTools.ts`
(tâches, issues, boucle, lots, rapport, carnet, relecture), que le serveur importe par `OMAC_MCP_TOOLS` (`packages/code/lib/project.sh`) :
`orchestrator` (les lectures, Start, Next, issues, boucle, lots, rapport, boîte,
artefacts, routines, leçons, carnet, décisions, `cockpit_action` ; aucun outil de
merge, de `reply`, de `keys` ni de réponse à une permission), `review` (`task`,
`diff`, `approve`, `feedback`, `hold` sur la seule tâche de `--task`),
`supervisor` (aucun), `read` (les lectures), `task` (`note_orchestrator`, `propose`, `proposal_report`,
`artifact` sous son worktree), `specialist` (une session libre, `project_agent_mcp` : `artifact` dans sa propre session, et `line_report` pour une ligne « À faire »). `cockpit_action` (#1421, `packages/conversation/core/cockpitActions.ts`)
lit un `GET` du cockpit tout de suite ; un `POST` est une proposition du type `cockpit` : `propose`
(#1469, `packages/conversation/core/agentProposals.ts`, son registre `registerProposalKind`) garde une écriture
externe jusqu'à la réponse de l'utilisateur à sa carte, une action qu'il fait à la main (type `manual`, qu'il peut confier à l'agent, qui rend compte par `proposal_report`, #1857) et la question
à trancher d'abord avec sa réponse (`question`, `reply`, #1504) comprises (« Les propositions d'un agent » dans `docs/COCKPIT.md`). Un type peut agir sur un refus avec texte (crochet `refused`, son retour gardé comme résultat) : la carte `merge` (#1734, `packages/code/core/mergeProposal.ts`) y renvoie le texte à l'agent de la tâche de la PR. Un type peut aussi dire qu'une carte en attente n'attend plus (crochet `outdated`, #1802) : `closeOutdated` la ferme en `replaced` avec sa raison, à chaque passe des décisions et après chaque carte faite ; une carte `merge` dont la PR est fusionnée, ou refaite par une carte plus récente faite pour la même PR du même projet, ne laisse plus son fil « T'attend ». **Un outil de plus** : un `registerTool` dans le
fichier de sa brique, avec les rôles qui l'ont, un cas dans `packages/code/core/mcp.test.ts`.

Les canaux entre le compagnon et ses tâches (#1140) sont tous dans `omac.db` : le
digest de ce qui a bougé, joint au texte suivant de l'utilisateur
(`packages/code/core/digest.ts`) ; les événements (PR ouverte, conflit, CI rouge, arrêt sans
livrer) dits une fois (`packages/code/core/events.ts`, `passEvents`) ; `feedback`, gardé dans
`held_messages` jusqu'à la fin du tour (`sendHeld`) ; `note_orchestrator`
(`packages/conversation/core/facts.ts`), des faits seulement ; les tâches qui changent les mêmes
fichiers (`packages/code/core/overlap.ts`). La messagerie entre sessions de Claude Code
(`crossSessionInbound: refuse`) et l'*agent view* (`disableAgentView`) sont
coupées : aucun canal n'échappe à omac.

Le carnet du compagnon (#1141, `packages/code/lib/orchestrator.sh`) :
`orchestrator-notes-<slug du chemin du projet>.md`, écrit par `orchestrator_notes_set` seul. Les
sections du compagnon ont 5000 octets au plus, le carnet entier 7000 : les fils ont donc toujours 2000 octets au moins
(#2086). Dès 4000 octets, la réponse de `notes_write` demande au compagnon de raccourcir et nomme sa section la plus longue ;
un refus dit quelle part est en cause. Ce qui sort du `notes.md` d'un dossier de projet reste dans son git. Après une
compaction, le hook `SessionStart` lui renvoie le prompt `orchestrator-reinject`, le carnet et l'état, ceux du projet de la
session (`@omac_path`), jamais de son dossier courant. `omac orchestrator --fresh`
le relance sur son brief suivi du carnet (`orchestrator-handoff-<projet>.md`), ou
sur la même conversation copiée dans un autre compte quand le sien est à sa limite.

**Les fils à part** (#1801, `PROJECT_COMPANION_THREADS=fork` par projet, sinon `OMAC_COMPANION_THREADS`, `one` par
défaut) : chaque fil du chat vit dans sa propre session Claude, un fork de la conversation du compagnon.

- **Le fil** : table `companion_threads` (migration `114`), écrite par `packages/code/core/companionThreads.ts` seul :
  son titre (la première ligne du message qui l'ouvre, que cite une réponse), sa session tmux, sa conversation (lue de
  son épingle), son état `opening` → `live` → (`closing`, clôturé à la main) → `resting` → `closed`.
- **Son nom** (#2034) : `POST /api/thread/rename` `{path, thread, name}` (`threadNamed`) écrit la colonne `name`
  (migration `134`, vide par défaut), nettoyée au Core (une ligne, `THREAD_NAME_CHARS` caractères) ; `title` ne change
  jamais, une réponse le cite. `/api/launched` le rend (`Exchange.name`) et les avis d'omac le disent (`threadName`).
  Refusée (409) pour ce qui n'est pas un fil à part de ce compagnon. Aucun message n'est envoyé.
- **L'envoi** : un texte du chat au compagnon (`feedback`, `reply` sauf la réponse à sa question qui ne cite aucun fil)
  est pris par `routeChat` (`packages/code/core/threadsPass.ts`, registre `registerChatRouter` de `api.ts`) : gardé dans
  `held_messages` avec son `thread`, compté comme les mots de l'utilisateur (`companionSaid`). Le fork tourne et a eu son
  premier message : le texte lui est donné aussitôt, au travail ou non, comme au compagnon dans sa conversation (à son
  prochain pas, ou en réponse à sa question). Sinon il l'attend, et l'envoi répond `opening` (« Démarre… ») ou `full`
  (« Attend une place » : `OMAC_COMPANION_FORKS_MAX` autres tournent). Ce qui reste gardé (le premier message, les avis
  d'omac) part par `heldDue`, un par fork et par tour, à tous les forks en même temps (`sendHeld`, `setThreadForks`,
  `agentReply`), le premier avec le prompt `companion-thread`, lu pendant que le fork démarre. Un fork qui n'attend que
  son travail en arrière-plan a fini son tour (`turnOver`), comme le compagnon.
- **Le fil d'une réponse** (#2001) : le cockpit joint à l'envoi l'identifiant du fil où elle est écrite (`thread` de
  `POST /api/act`, que `routeChat` reçoit en `to`), gardé sur le message en attente ; deux fils au même début, ou au même
  premier message, ne se confondent plus. La citation reste dans le texte : seule, elle rattache les réponses de la
  conversation principale (`one`), les anciennes, et celles rendues par `heldToMain`. La règle, citation comprise, est
  dans `packages/code/core/threadReplies.ts` seul (sans import : le cockpit l'embarque), avec celle du dernier fil
  (`latestThread` : le plus récent qui n'est pas clôturé à la main).
- **Le réveil** : le pont d'un fork écrit son statut dans `agents/` quand il est prêt et à la fin de chaque tour ; aucune
  tâche ne change alors, donc `startThreads` suit ce dossier (`forkMoved`) : message suivant donné, passe des fils.
- **Les forks** : la passe des fils (`passThreads`, à chaque envoi, changement des tâches ou statut d'un fork, et toutes les 30 s ; décisions pures
  `threadsPlan`) lance le fork d'un fil qu'un message attend (`omac prim companion-fork`, `orchestrator_fork_start` :
  `claude --resume PRINCIPALE --fork-session`, ou `--resume` de sa propre conversation après un repos), au plus
  `OMAC_COMPANION_FORKS_MAX` (3) à la fois ; au-delà, le fork inactif depuis le plus longtemps est mis au repos d'abord.
  Les forks démarrent en parallèle, sans que la passe ni les autres fils les attendent (`startFork`).
  Un fork inactif `OMAC_COMPANION_FORK_IDLE_MINUTES` (20) reçoit `companion-thread-rest` (écrire sa section du carnet),
  puis est arrêté et sa session fermée (`agent-stop`) une fois son tour fini ; un fork disparu ou abandonné l'est aussi. Un fork qui ne démarre pas
  (`companion-fork` en échec, ou sans pont `FORK_START_SECONDS` après, son message toujours en attente) `FORK_TRIES` (3)
  fois de suite : le fil est fermé, ses messages reviennent à la conversation principale (`heldToMain`), le premier avec
  le prompt `companion-thread-failed`, la conversation principale réveillée si elle dort ; le message suivant du fil retente un fork. Son chemin omac est
  `RACINE/.omac/threads/ID` (dossier vide, hors git) : il tourne dans la racine sans devenir l'agent du checkout
  (`sess_agent_at`, `observe.ts`), n'a pas la marque `@omac_orchestrator` et n'est jamais pris pour le compagnon, même marqué
  à tort ou ouvert par le même brief (`orchestrator_marked`, #1980 : un seul compagnon par checkout), mais en a le
  brief et les outils, et reçoit `OMAC_AGENT_FORK`.
- **La clôture à la main** (#1977) : `POST /api/thread/close` `{path, thread}` (`closeThread`) passe un fil `live` à
  `closing`, et la même passe fait le même repos, sans attendre le temps d'inactivité : aussitôt si le fork est inactif,
  à la fin de son tour s'il travaille, travail en arrière-plan compris (rien n'est coupé) ; s'il attend une réponse, la
  demande de repos lui est donnée comme réponse. Un message de l'utilisateur annule la clôture (`threadTouched`), ou
  rouvre le fil une fois `closed`. La place libérée va au fil qui attend, dans la même passe. Refusée (409) pour un fil
  pas encore démarré ou un projet dont les fils ne tournent pas à part.
- **Le fil rangé** (#1986) : la clôture à la main note son heure (`ended_at`, migration `126`), ce que ne fait pas un repos
  tout seul ; un fil déjà au repos se clôture aussi, sans autre arrêt. `threadStanding` (`companionThreads.ts`), seule
  règle, servie en `archived` par `/api/launched`, dit qu'il quitte la liste une fois fini le tour où il était. Il y
  revient si quelque chose y attend l'utilisateur (carte, question, agent en échec depuis son dernier message dans le
  fil), si l'utilisateur y écrit (`threadTouched` efface `ended_at`), ou si un tour du compagnon sur un avis d'omac donné
  après la clôture s'achève sur un texte visible. L'avis lui-même, un tour achevé par `[rien]` (`isSilent`), la fin du tour
  en cours à la clôture et le tour de mise au repos (reconnu à `rest_text`, migration `127`) ne le ramènent pas. Le front
  ne fait que lire `archived`.
- **Un fil de la conversation principale** se clôture par la même route, `thread` étant l'id du message qui l'a ouvert (il n'a
  pas de ligne dans `companion_threads`) : aucune session à arrêter, il quitte seulement la liste, que les fils du projet
  tournent à part ou non. Son heure est dans `main_threads_closed` (migration `142`, écrite par
  `packages/code/core/threadPlaces.ts` seul), sa règle est `mainStanding` (`threadView.ts`) : pas de clôture tant que quelque
  chose y travaille ou t'y attend (409) ; il revient si quelque chose t'y attend, si tu y écris ou si le compagnon y écrit du
  nouveau. Un échec déjà vu ne le retient pas.
- **La clôture annulée** : `POST /api/thread/reopen` `{path, thread}` (`reopenThread`) efface `ended_at` et un repos en cours, ou la
  ligne de `main_threads_closed`, sans toucher à `last_at` ; 409 si le fil n'est pas clôturé.
- **La réponse à une question posée par `report`** : l'outil note le fil qui demande (`thread` de `report.json`) ; une réponse sans fil
  (carte, téléphone) y retourne (`routeChat`), et la question est levée (`report-dismiss`). Sans fil noté, elle va à la principale.
- **La réponse suggérée** : `threadSuggested` (`companionThreads.ts`) la rend dans `suggestion` de `/api/launched` : celle que le
  fork a écrite (`stream/<agent>/suggestion`), ou celle gardée à sa mise au repos (`suggestion`, `suggested_at`, migration
  `144`), que le tour de repos effacerait. Vide dès qu'autre chose est dit dans le fil, ou pendant qu'il travaille.
- **Au travail** (#1992) : une seule règle, `atWork` (`companionThreads.ts`) : le tour du fork est en cours (fini sur du
  travail en arrière-plan, il ne l'est plus), ou un message l'attend et son fork démarre ou va le prendre ; jamais un fork
  qui te demande quelque chose. `packages/code/core/threadWork.ts` lit les fichiers du pont et la sert à trois lecteurs : le
  flux du chat (`threads`, `thread-now`, `ThreadsStream`), `/api/launched` et l'aspect du compagnon (`threads_working`,
  `taskLook`). Ce que le cockpit montre d'un fil est `shows` (`threadShows`, `threadView.ts`), dans l'ordre : le travail en
  cours, puis ce qui t'attend, les deux quand les deux sont vrais ; le front le traduit, sans rien recalculer. Il relit
  `/api/launched` quand la liste `threads` du flux change.
- **Le carnet** : dans un fork, `notes_write` n'écrit que la section `## Thread ID` du fil (ses parties `###`), jamais
  celles du compagnon ni d'un autre fil ; quand la part des fils est pleine, elle perd d'abord les sections écrites il y a
  le plus longtemps. Le compagnon et les forks suivants en héritent par le carnet.
- **Les avis** (#1799, #2073) : une tâche a un seul fil, celui où elle a été lancée, sauf don à la main. `task_launches`
  (migration `140`, écrite par `taskPilots.ts`) le retient au moment du lancement (`taskLaunching`), avant le départ : à
  l'exécution d'une carte `task` (`runTask`, le fil de la carte), à l'appel de l'outil `start`. Une tâche qui vit ou démarre
  déjà garde le sien ; relancée après sa fin, elle va au fil qui la relance. `launchesRead` y ajoute, à chaque passe des
  fils, les lancements lus dans les conversations (tâches d'avant, outils plus anciens), sans rien écraser. Consulter ou
  surveiller une tâche ne la déplace pas ; une boucle, un lot ou le Backlog ne lui donnent aucun fil.
  `taskThreads` dit le fil d'une tâche par son chemin : décisions, événements, fins et réveils font un message par fil,
  chacun avec ses lignes, et `holdNotice` le garde pour ce fil, `''` pour la conversation principale, seule réveillée si elle dort.
- **Les cartes et les veilles d'un fil** (#2073) : le serveur MCP d'un fork est lancé avec `--thread ID`
  (`project_agent_mcp`) ; `agent_proposals.thread` et `watches.thread` gardent le fil qui les a posées (`''` la
  conversation principale, `NULL` inconnu). Le résultat de la carte (`tellProposals`) et le réveil de la veille y
  reviennent, même au repos : il rouvre. Le réveil d'une tâche donnée à la main suit la tâche. `threadTaking` renvoie à la
  conversation principale ce qui vise un fil disparu, ou un projet repassé en `one` ; un fil sans place attend. La suite
  appartient au fil qui reçoit le résultat, le carnet n'en confie rien aux autres (prompts `companion-thread`,
  `companion-thread-rest`, `orchestrator-handoff`, `orchestrator-reinject`).
- **Son identité** (#2073) : une conversation est lue sur ses 400 derniers messages (`MESSAGE_LIMIT`). `head` (migration
  `140`, `threadHeaded`) garde l'id du message qui a ouvert le fil ; `forksOf` le remet en tête, avec `title`, quand la
  lecture ne l'a plus : la clé du fil dans `/api/launched`, sa ligne et son titre ne changent pas.
- **L'ordre** (#2073) : `thread_places` (migration `140`, écrite par `packages/code/core/threadPlaces.ts` seul) garde la
  place de chaque fil, par son id ou, dans la conversation principale, par son premier message. La règle est dans
  `packages/code/core/threadOrder.ts` (sans import, embarquée par le cockpit) : les fils jamais placés d'abord, le dernier
  né en tête, puis les autres à leur rang. La première lecture écrit l'ordre d'avant (ce qui t'attend, puis le dernier à
  bouger) ; ensuite seul `POST /api/thread/move` `{path, thread, before}` (`moveThread` ; `before` vide : en dernier)
  l'écrit. Refusée (409) si l'un des deux fils n'est pas connu.
- **Le pilote d'une tâche** (#2040) : une tâche donnée à la main à un fil l'emporte sur ce que les fils ont lancé. Table
  `task_pilots` (migration `137`), écrite par `packages/code/core/taskPilots.ts` seul : une ligne par geste, la dernière
  non annulée d'une tâche est son choix (`thread` vide : détachée). Clé : `RACINE#issue`, ou le chemin d'une session libre ;
  une relance de la même issue garde donc son pilote. La règle est dans `packages/code/core/pilotRule.ts` seul (sans import,
  embarquée par le cockpit) : `threadExchanges` l'applique, don et lancement compris (`taskSeats`), donc `Exchange.items` est déjà juste pour le
  panneau et l'onglet Tâches. `Exchange.passed` : les tâches lancées ici et pilotées ailleurs, pour leur seule carte.
  - `POST /api/thread/give` `{path, task, thread}` (`giveTask` ; `thread` : un fil, `new`, ou vide pour détacher) rend
    `{given, thread, head}`. Refusée (409) : tâche d'un autre projet, fil clôturé ou d'un autre compagnon, fils pas à part,
    tâche déjà là. Le pilote reçoit `companion-thread-given` par `held_messages` (un fil au repos rouvre) ; l'ancien reçoit
    `companion-thread-taken` en silence (`quiet`, joint à son prochain texte par `sendToFork`) ; l'agent de la tâche, rien.
  - `POST /api/thread/give/undo` `{path, given}` (`undoGive`), pour le dernier geste de la tâche : l'avis pas encore parti est
    retiré et la ligne oubliée ; parti, le fil apprend qu'il perd la tâche, et l'ancien la retrouve (`companion-thread-back`).
  - « Nouveau fil » est un fil né d'une tâche : sa tête est la ligne `given-ID`, visible avant que son fork ait écrit.
    Annulé avant que ce fork ait lu son message, il disparaît (`threadDropped`) et son fork est arrêté.
  - Les lignes discrètes (« Tu as confié… », « … est passée au fil… ») viennent de la table (`pilotLines`), ajoutées par
    `forksOf` aux messages du fil (`role: note`) ; le cockpit les dit (`PilotLine.tsx`).
  - Un fil clôturé garde ses tâches : elles s'affichent dans « Hors fil » et reviennent sous lui s'il rouvre.
  - Un avis groupé (décisions, événements, alertes, fins) est séparé par fil (`taskThreads`) : chacun reçoit ses lignes.
- **La lecture** : `TRANSCRIPTS.read` du compagnon ajoute après sa conversation celles des forks, par heure, sans la
  copie de la principale qu'y fait Claude (`setTranscriptsExtra`, `mergeThreads`, `packages/code/core/threadView.ts`) ;
  `GET /api/launched` y rend un fil par fork (`threadExchanges` : ses spans dans la conversation fusionnée, `thread`,
  `fork`, `working`, `shows`, `title`, `closable` : ce fil peut être clôturé à la main, `archived` : il a quitté la liste),
  sa place `place` et sa naissance `born`, et `apart` : si les fils du projet ont leur session à part. `threads` (tous les
  fils que le Core connaît, lus ou non) et `partial` (la conversation principale n'a pas pu être lue) disent à la page si un
  fil absent est à attendre ou a disparu (`threadGone`, `threadTree.ts`). Chaque
  message d'un fork porte son fil (`thread`). « Nouveau
  départ » ne renouvelle que la conversation principale ; comme une pause, il arrête aussi les forks
  (`orchestrator_forks`), repris chacun par le message suivant de son fil.

L'essai réel de `--fork-session` n'a pas pu tourner dans la tâche (pas de compte Claude pour une session imbriquée) :
omac ne dépend ni du choix de l'id du fork (lu de son épingle) ni de la copie de l'historique dans le fork (ses messages
sont pris après l'heure du fork, sans ceux que la principale a déjà).

### Supervisor

`packages/agents/lib/supervise.sh` (#400, `OMAC_SUPERVISOR=on`) : le hook `PermissionRequest` de
`sess_claude_hooks` lance `omac supervise permission`, qui répond par des règles
(`supervise/rules.default`, puis `supervise.local`) et journalise dans
`supervise.tsv` ; son hook `PreToolUse` ne fait que refuser, sur les outils qui
écrivent ou exécutent (`SUPERVISE_TOOL_MATCHER`), et les refus de lecture passent
en `permissions.deny` de Claude Code. Une commande Bash est lue en arbre
(`packages/agents/core/bashTree.ts`, #1112) : les règles s'appliquent aux commandes réellement
exécutées. La règle `outside-worktree` (#737) refuse à l'agent d'un worktree
d'écrire dans un autre checkout du dépôt, sauf une ligne qui ne fait qu'y lire. La
garde des tâches (#1262, `supervise/task-guard`) avertit sans refuser. Le détail :
[SUPERVISOR.md](SUPERVISOR.md). `omac supervise status|log|take|release|act` est
le contrat que lit le compagnon (#402) : ajoute des valeurs, n'en renomme aucune.
Sur un worker, le Core décide avec les règles du VPS (primitive
`supervise-decide`) ; sans réponse, rien n'est autorisé.

### La conversation

La conversation avec un agent est un module autonome (#862), fait pour être copié
dans une autre application : `packages/conversation/core/conversation/` (lecteur de transcript,
`chatDelta`, `fileStamp`) et `packages/cockpit/web/src/conversation/` (fil, champ, Markdown). Un
fichier n'y importe que son dossier, `node:` et `react`
(`packages/conversation/core/conversation/isolation.test.ts`) ; ce qui est à omac entre par paramètres
et props. `packages/conversation/core/transcript.ts` (que `omac transcript` appelle aussi) et
`Chat.tsx` sont le branchement d'omac ; `packages/conversation/core/subagents.ts` lit les sous-agents.
Un README par dossier décrit l'interface. Le chat vu de l'utilisateur :
[COCKPIT.md](COCKPIT.md).
Ce que le compagnon a lancé sous chaque message de l'utilisateur (#1745) est déduit par la brique code
(`packages/code/core/launched.ts`, `GET /api/launched`) et entre dans `Conversation` par sa prop `exchanges`, qui
replie aussi chaque échange.

### Synchro GitHub

`packages/code/core/sync.ts` (#354) envoie une requête GraphQL par compte pour tous ses dépôts
(`omac github targets` donne dépôts et jetons ; le Core ne lance que `omac`) ;
`packages/code/core/github.ts` range la réponse dans `omac.db` (`repos`, `prs`, `checks`,
`issues`) et écrit les TSV du bash (`prs-full`, `prs`, `reviews-*`, `issues-*`,
`prs-merged`, `prs-closed`) et `github.tsv` (le dernier état et la dernière
erreur de chaque dépôt). La passe complète tourne toutes les 2 min et tout de
suite sur `github.request` ; quand une CI tourne ou qu'une PR attend, une passe
courte toutes les 30 s ne demande que ces PR (#763). Le `rateLimit` de chaque
réponse freine les passes avant la fin du quota.

- La CI d'une PR est `pass`, `fail`, `pending`, `unknown` (jamais vert),
  `not_observed` (aucun check vu) ou `not_required` (aucun check, `CLEAN`, et
  aucun workflow du checkout ne réagit à `pull_request`). `canMerge`
  (`packages/code/core/merge.ts`) est le prédicat unique de la fusion, lu par `decide`, par la
  colonne `merge` de `prs-full` et par `pr-merge` juste avant d'agir (#1009).
- Une liste lue en partie ne supprime rien : seul un inventaire complet
  (`repos.issues_at`) permet de conclure qu'une issue est fermée.
- Aucune autre passe ne lit GitHub (`issue_list --fresh` et `review_list --fresh`
  relisent un dépôt à la demande). Quand `github.beat` a plus de 10 min, l'anomalie
  `github-gap` s'ouvre. Les écritures restent sur `gh`.

### Anomalies, masquage et journal

- `packages/code/lib/anomaly.sh` (#415) : `anomaly_tick`, lancé par le worker `health`, relève
  sans LLM les anomalies d'omac (`agentless`, `watch-gap`, `worker-timeout`, `pool-burst`, `account-signed-out`,
  `agent-error`, `base-ci`…) dans `anomalies.tsv` (`omac anomalies`). Seul le
  relais (`anomaly_relay`) en écrit une au compagnon du projet, ouverte depuis
  600 s ou vue 3 fois ; un défaut d'omac (`anomaly_home`) a son issue dans
  le dépôt d'où vient cet omac (`omac_repo`). Une règle de plus : une fonction `anomaly_*` qui écrit
  `key<TAB>project<TAB>evidence` vers `anomaly_settle KIND`, et une ligne dans
  `anomaly_tick`.
- `redact` et `redact_secrets` masquent ce qui sort d'omac : `$HOME` devient `~`,
  les noms Tailscale sont neutralisés, `NAME=valeur`, `Bearer …` et les jetons
  connus masqués.
- `packages/base/lib/journal.sh` (#431) : `omac journal` est la chronologie de ce qui s'est fait
  sans toi (`supervise.tsv`, anomalies, `sent.tsv`, `actions.tsv`, `notify.log`).
  `sent.tsv` est écrit par `sess_prompt` (`journal_sent_add`), le seul point par
  lequel omac envoie du texte à un agent. Chaque `POST /api/act` a un identifiant
  (`packages/base/core/timings.ts`, `OMAC_ACTION_ID`). Une source de plus : une fonction
  `journal_*` et une ligne dans `journal_rows`.
- `packages/code/lib/interventions.sh` (#472) compte ce que coûte le compagnon ;
  `packages/base/core/healthSampler.ts` (#1033) garde un échantillon de la machine par minute.

### Environnement Docker

- Conception : [ENVIRONMENTS.md](ENVIRONMENTS.md) (#1209) : un `.omac.yml`
  versionné, un port par process, une pile par worktree.
- `packages/code/lib/stack.sh` (#676) remet l'environnement en route dans l'ordre (Docker, pile
  du checkout principal, base, services du worktree `envstack_up`, front
  `stack_front_up`), chaque étape bornée à 180 s. L'agent n'attend jamais son
  environnement (#1320) : il monte en tâche de fond et seul `omac check --wait`
  attend. Un échec laisse sa cause dans `stack/<chemin>.down`, un avertissement
  sur la carte, jamais Needs you. `stack_room` (#759) ne monte rien quand la
  machine est pleine (`stack_machine_full` : pression mémoire de macOS, ou PSI à
  10 %, marge du cgroup ou `MemAvailable` sous 1024 Mo) ou au-delà
  d'`OMAC_MAX_STACKS`. `stack_idle_tick` arrête les services d'un worktree hors
  travail, `stack_wake` les relance. Ce que l'agent en lit :
  [`skills/omac/environment.md`](../skills/omac/environment.md).

### Budget, leçons, routines et workers

- `packages/agents/lib/budget.sh` (#491) : « attendre un budget suffisant », par tâche et jamais
  par défaut ; `budget_gate` lit des fichiers (estimation, fiche d'usage du compte,
  autres tâches), jamais un modèle, et `budget_tick` lance un Start retenu quand
  le contrôle passe. `tests/fixtures/budget/` le rejoue.
- Les leçons (#1131, `packages/conversation/core/lessons.ts`) : une phrase qu'un agent propose entre en
  `proposed` et dépose une carte dans la boîte et dans À traiter (`GET /api/lessons/proposed`) ; rien n'est actif sans
  l'utilisateur. `lessons_block ROOT` ajoute les leçons actives du seul projet au
  brief, à la relecture et à la QA ([`skills/omac/lesson.md`](../skills/omac/lesson.md)).
  Une règle unique dit où une leçon s'applique (`lessonRoots`, #1906) : gardée au checkout d'un dépôt (`omac report
  --lesson` propose à `$PROJECT_ROOT`), elle est à ce dépôt ; gardée à la racine d'un projet, à tout le projet. Le
  brief d'un dépôt reçoit les siennes et celles de son projet ; l'onglet Leçons d'un projet (`projectLessons`) montre
  les siennes et celles de chacun de ses dépôts (nommé par son rôle), les proposées en tête ; le doublon se cherche sur
  les mêmes racines. Sur un worker, la leçon part dans `report.json` (`lessons`) et le Core la propose en appliquant le
  rapport relayé, au checkout du bail (`proposeReportLessons`) ; celles proposées sur un worker avant #1906 lui sont
  envoyées une fois au démarrage du démon (`POST /api/worker/lessons`, `takeStrandedLessons`).
  Une leçon a une portée (`lessons.scope`, #1508) : `''` pour tous les agents du projet, `triage` pour le seul tri
  entrant (sa source est alors `triage` : une préférence semée par le métier, ou proposée par la préparation) ;
  `injectLessons(…, scope)` ne donne que celles de sa portée, chacune avec son budget d'octets : `lessons_block`
  (portée `''`) n'en donne jamais une du tri, `triageBrief` et `prepareBrief` ne donnent que celles du tri.
  Le budget (8000 octets par brief, #2086) a une seule règle, `withinBudget` : les leçons acceptées en dernier passent
  d'abord, les autres restent actives sans entrer dans le brief. Accepter ou restaurer n'est donc jamais refusé pour la
  place. `lessonsBudget` donne à l'onglet Leçons et au ménage le brief le plus rempli du projet et les leçons laissées dehors.
- **Le ménage des leçons** (#2086, type `lessons`, `packages/conversation/core/lessonsProposal.ts`) : dès 80 % du budget, la
  passe `lessons` du serveur (`packages/code/core/lessonsTidy.ts`, toutes les 5 minutes) envoie une fois les leçons actives à
  la conversation principale du compagnon (prompt `lessons-tidy`), sans le réveiller s'il dort. Elle ne redemande qu'après une
  autre leçon acceptée (`lesson_tidies`, migration `141.sql`), et jamais tant qu'une carte attend. La carte porte `items` (une
  ligne par archivage ou fusion, avec sa raison ; les phrases sont relues dans `omac.db`) et `skip`, les lignes décochées. Une
  carte plus récente, ou des leçons déjà archivées à la main, ferment l'ancienne.
- Les routines (#1086, `packages/conversation/core/routines.ts`, `packages/conversation/core/routineRunner.ts`) : un agent à
  heure fixe, sans issue ni PR, dont le résultat est un message de la boîte ; une
  seule à la fois sur la machine, un `claude -p` éphémère en lecture seule
  (`omac routine run`, 1800 s au plus). Celles d'un bot prennent son métier et leur
  rapport lui est tenu (« Bots »). Dans un dossier de projet, chacune est un fichier `routines/<nom>.md` qui fait
  foi, relu par le battement (#1524).
  Une routine peut nommer un **handler** (`routines.handler`, #1501) qu'un produit enregistre par
  `registerRoutineHandler(nom, { brief?, finish, after?, timeoutSeconds? })` : `finishRun` lui passe le résultat au lieu
  de poser un message (il pose ce qu'il veut ; sans message, ses phrases `said` disent ce que le passage a fait ; un handler absent ou en échec laisse une erreur dans la boîte), son
  `brief` (`routines.ts STATE_DIR brief ID`) s'ajoute au prompt, son `after` nomme les routines que le runner lance
  aussitôt après, son `timeoutSeconds` remplace les 1800 s. Le CLI `routines.ts` importe d'abord les modules de
  `OMAC_ROUTINE_HANDLERS` (séparés par des espaces), le serveur ceux d'`OMAC_SERVER_MODULES`. Le rôle MCP d'omac de l'agent
  (`omac mcp --role ROLE`) ne vient que du `mcpRole` du handler, que seul le produit accorde (ni la ligne, ni le fichier,
  ni l'API d'une routine) ; une routine sans handler qui n'est pas une chaîne a le rôle `routine` (#1933, `routineLaunch`) :
  `propose` (une carte « À traiter » du projet, groupée à l'heure à part du tour du compagnon, liée au rapport du passage par
  `linkProposals` ; la même action en attente ou refusée est refusée, d'un passage à l'autre aussi) et `proposals` (les
  propositions du projet en attente et celles refusées depuis 30 jours, `projectProposals`) ; une chaîne n'a aucun rôle ; `ROUTINE_TOOLS`, posé par `OMAC_HOOKS_ROUTINE_AGENT`, est
  alors la seule liste d'outils permis (`--allowedTools`), à la place des outils de lecture et des connecteurs entiers.
  Le fichier d'une routine de dossier dit aussi son `handler`.
  Une routine peut avoir un **script** (`routines.script`, migration `109.sql`, #1721) : une ligne de commande que
  `omac routine run` lance lui-même (`routine_script`, `packages/conversation/lib/routine.sh`) dans la racine du projet,
  avant l'agent et hors de `claude`, sans entrée, `OMAC_ROUTINE_SCRIPT_SECONDS` (120 s) au plus. Seule sa sortie standard,
  coupée à `OMAC_ROUTINE_SCRIPT_MAX_BYTES`, va dans le prompt après la consigne (prompt `routine-script`) : l'agent reste
  en lecture seule, sans outil de plus, et ne voit ni la commande lancée ni les secrets qu'elle lit. Un script qui sort
  en erreur ou dépasse le délai finit la passe en échec (`script: true` du résultat ; le message de la boîte dit en une
  phrase « The routine's script failed (code N): » et les dernières lignes de sa sortie d'erreur) sans appeler l'agent.
  Seul l'utilisateur le règle : Réglages › Routines et la clé `script:` du fichier d'une routine de dossier ; l'outil MCP
  `routine` ne le pose pas et le garde en modifiant une routine. Une chaîne n'en a pas.
  Son script peut recevoir des **secrets** du coffre (#1878, « Le coffre de credentials ») : `routines.secrets`
  (`[{credential, env}]`) et `routines.secrets_script` (migration `115.sql`), écrits par `setRoutineSecrets` seul, que
  n'appelle que `POST /api/routines/secrets` (la fiche de la routine). `routine_script` les lit par `routines.ts secrets ID
  SCRIPT` (paires `ENV=valeur` terminées par NUL, puis un élément vide), les exporte dans le seul sous-shell du script
  (un `export`, jamais un argument ; l'agent tourne dans un autre et ne les a pas), puis remplace chaque valeur par
  `[secret ENV]` dans sa sortie et son erreur avant de les lire. Un script changé depuis que l'utilisateur les a donnés
  (par l'outil MCP via `cockpit_action`, le fichier de la routine) n'en reçoit aucun : la passe échoue sans le lancer,
  « The routine's script was not run: its script changed… », jusqu'à ce que la fiche soit enregistrée de nouveau.
  La conversation a le sien, `rhythm` (#1541, #2062, `packages/conversation/core/rhythm.ts`, importé par le CLI
  `routines.ts` et le serveur) : une demande répétée devient une proposition, de routine à heure fixe, de skill sinon. Le
  battement du runner crée une fois, pour chaque projet dont l'utilisateur a écrit trois fois à son compagnon en six
  semaines, la routine « Repeated requests » (Haiku, dimanche 20 h 30, prompt `rhythm-watch.md` ; `rhythm_watch` :
  supprimée, elle n'est pas remise). Son **brief** (`briefedSaid`) porte les six semaines entières, dans `BRIEF_MAX`
  caractères (100 000, soit moins des 100 000 jetons au-delà desquels Haiku coûte cinq fois plus) : sans les messages
  d'accord ou de décision (« ok fusionne la 12 ») ni ceux de moins de trois mots, sauf s'ils reviennent sur trois jours ;
  trop long, les textes raccourcissent tous (600 à 120 caractères), puis chaque jour garde une part égale de la place :
  les plus anciens ne sont jamais ceux qu'on laisse. Il liste aussi les skills, routines et leçons en place et les
  demandes déjà proposées ; les secrets y sont masqués (`maskSecrets`). L'agent groupe par le sens et écrit un seul texte,
  prompt de la routine ou corps du skill. Le **finish** décide (`proposeRepeated`) : trois jours différents au moins ; un
  rythme (`rhythmOf` : le même moment à 45 min près, des jours qui se suivent, ou le même jour de semaine à deux semaines
  au plus d'écart) sur plus de la moitié de ces jours fait une carte `routine`, sinon une carte `skill` ; deux cartes au
  plus par passage, les plus fréquentes. Une demande déjà proposée (en attente, acceptée ou refusée) ne l'est plus : deux
  de ses messages sont sur l'ancienne carte (sa `source`), ou elle se lit pareil (`similarity`), ou l'agent la reconnaît.
  Le passage ne laisse pas de message : `finish` rend `{ messageId: null, said }`, des phrases à traduire
  (`routine_runs.said`, migration `138.sql`) que Réglages › Routines montre (« 84 messages lus, aucune demande répétée »),
  avec la date de départ quand il a lu moins de cinq semaines, et « lus sur N » quand il a fallu répartir.
  `GET /api/routines` donne le texte des fichiers de prompt (`prompts`, `prompts.local/routines` d'abord).
- **Le type `skill`** (#2062, `packages/conversation/core/skillProposal.ts`) : `name`, `description`, `body`, modifiables,
  et `request`. Accepté, il écrit `.claude/skills/<nom>/SKILL.md` à la racine du projet, que lit son compagnon ; dans un
  dossier de projet, omac le commite ; à la racine d'un dépôt, le fichier reste non suivi, et les agents des tâches, dans
  leurs worktrees, ne le voient pas : un skill destiné au dépôt passe par une tâche. Un nom déjà pris, dans le projet ou
  sur son compte Claude (qui l'emporterait), est refusé par `check` à l'acceptation (`checkAgain` ; `check` reçoit la
  racine et la base), la carte restant ouverte ; `run` crée le dossier de façon exclusive et n'écrase rien.
- Les workers de tâches (#1155) : un jeton qui n'ouvre que `/api/worker/*`, un
  démon (`packages/workers/core/worker.ts`) sans port dont le long-poll est le heartbeat, un bail
  `live` → `silent` (60 s) → `lost` (600 s) ; la livraison pousse depuis le worker
  et ouvre la PR ici. Tout le reste : [WORKERS.md](WORKERS.md).

Les tables `missions` et `mission_*` restent en base, inutilisées depuis #1838.

### Computer use sur un Mac (#1890)

- Un Mac, worker ou celui où tourne omac (#2038), fait tourner Cua Driver en mode `bounded` : le Core décide (`packages/workers/core/computerUse.ts` :
  manifeste, règle d'arrière-plan, états, journal), le bash l'exécute (`packages/workers/lib/computeruse.sh` : ordres
  `computer-use-*`, LaunchAgent, inventaire). Son état est la table `computer_use` (migration `119.sql`) et, pour le Stop
  d'une seule session, `computer_use_session_events` (`122.sql`), écrites par `computerUse.ts` seul ; le crochet PreToolUse
  de l'agent refuse les gestes d'une session arrêtée (`OMAC_HOOKS_TOOL_GATE`). Détail : [WORKERS.md § 10](WORKERS.md).
- Le Mac d'omac (`HERE`, « Ce Mac » dans la page) n'est pas un worker : il suit les mêmes règles et la même file d'ordres,
  que `packages/workers/core/computerUseHere.ts` exécute sur place par `omac prim` au lieu d'un poll. Ce que dit son
  pilote est la table `computer_use_here` (`135.sql`, une ligne, écrite par `computerUse.ts`), relue en arrière-plan. Sous
  Linux, rien ne démarre. Ses agents reçoivent le pilote au lancement (`cu_offered` demande la règle du Core) et la consigne
  dans leur prompt système (`OMAC_HOOKS_AGENT_SYSTEM`, un crochet de la brique agents).
- La liste des applications n'est connue que du Core et du service du pilote ; l'agent reçoit le serveur MCP `cua` et
  des interdictions (`cua-driver`, `launchctl`, les fichiers du manifeste). **Risque qui reste** : l'agent tourne sous le
  même utilisateur Unix que le service ; un script pourrait contourner ces interdictions. Pas d'autre garde : seul
  l'irréversible (envoyer, supprimer, acheter, publier) passe par une carte.

### Veilles

Le compagnon n'existe qu'entre deux messages : ce qu'il promet de suivre (« je t'alerte quand #12 a son plan »,
« relire la PR de #14 ») est une veille qu'omac tient pour lui (#1638), comme celles que l'utilisateur pose depuis le
cockpit (« Me prévenir »).

- **État** : `watches` (migration 106), écrit par `packages/code/core/watches.ts` seul : la cible (`task` par son
  chemin, `pr`, `issue` par leur numéro dans le projet), l'événement (`plan`, `question`, `pr`,
  `ready`, `conflict`, `done`, `blocked`, `failed`), l'action (`alert` et ses
  canaux `cockpit`, `phone`, `slack` ; `wake` et sa consigne), l'auteur (`companion`, `user`), `active` → `fired` ou
  `removed`. Domaine `watches` (`register.ts`).
- **Appariement** : sur l'**état**, pas sur `task_events` (qui ne connaît ni un plan ni une PR prête) :
  `taskHolds`, `watchHit` (purs) à chaque `passEvents` (`packages/code/core/passes.ts`) ; une veille
  posée sur un événement déjà là se déclenche à la passe suivante, sauf `done` et `ready` qu'un message à l'agent
  retient (`heldBack`, #1710) : rien tant qu'un message (`held_messages`, hors notices `quiet`) est `queued` ou
  `sending`, puis la fin du tour qui suit sa livraison (`since` > `sent_at`) ; un rapport `done` ne compte que pour un
  tour fini après la pose du watch. Une fusion ou un `cleanup` déclenchent `done` aussitôt. `covers` retire de la notice générique les
  événements de `task_events` qu'une veille du même projet couvre sur la même tâche (`eventsPass`, option `covered`).
- **Alerte** (d'un événement ; un rappel est une carte, plus bas) : `alert` dans `passes.ts` : `postMessage` (À lire), `omac notify --phone`, `slackSay`
  (`packages/conversation/core/slackBot.ts`, le bot du compagnon du projet en message privé, un bouton lien) ; le
  texte vient du catalogue (`watch.alert.*`), le lien de la PR ou du cockpit (`serve.url`).
- **Réveil** : un message `[omac]` par projet (`prompts/watch-wake.md`, ses seules veilles), puis `--wake-asleep`.
  La fin d'une tâche du projet n'a plus besoin de veille : elle réveille le compagnon seule (« Fins de tâche »).
  La notice générique ne réveille plus un compagnon endormi.
- **Le fil d'un réveil** (#2073) : `threadOf` (`taskThreads`) groupe les réveils par fil, celui qui a posé la veille. Un
  événement n'est couvert par un `wake` que si les deux vont au même fil : sinon le fil de la tâche ne saurait rien.
- **Les deux portes** : l'outil MCP `watch` (rôle `orchestrator`, `mcpTools.ts`) ; `POST /api/watch` et
  `POST /api/watch/remove` (`packages/code/core/routes.ts`), le bouton et Réglages › Veilles
  (`packages/code/web/src/Watches.tsx`). Le carnet n'a plus de section `watches` : `orchestrator_takeover` imprime
  la liste (`node packages/code/core/watches.ts STATE list ROOT`).
- **Rappels** (#1740, migration 110) : une veille d'événement `time` porte `due_at` ; elle se déclenche à la première
  passe à ou après sa date, quelle que soit sa cible (`none` pour aucune ; une cible ne sert qu'au titre et au lien),
  en retard une seule fois si omac était éteint. `parseWhen` lit `at` (date ISO seule = 9 h dans le fuseau du serveur,
  date-heure locale ou avec son décalage ; le cockpit envoie une heure absolue calculée dans le fuseau du navigateur)
  et `in` (`30m`, `3h`, `2d`, `1w`). `after` met un `delay` sur une veille d'événement : déclenchée, elle ne prévient
  pas mais pose la veille `time` à `at + delay`. `watchesPass` rend `next`, la prochaine date, que `passEvents` ajoute
  à son minuteur (réarmé au plus un jour devant). Un rappel `wake` ne garde pas le compagnon éveillé
  (`companionKept`) : son réveil passe par `--wake-asleep`. Une proposition en attente reçoit le bouton par
  `registerProposalExtra` (`ProposalCard.tsx`), rempli par `omac.tsx`.
- **Un rappel déclenché = une carte** (#1923) : `watchesPass` rend les veilles `time` déclenchées dans `reminders`, jamais
  dans `alerts`, et appelle pour chacune `card` (injecté par `passEvents` : `reminderCard`,
  `packages/code/core/reminderProposal.ts`), qu'elle soit `alert` ou `wake`, posée par le compagnon ou l'utilisateur.
  La carte de sorte `reminder` (source `omac`, importance 2, échéance la date du rappel) attend dans À traiter : son
  texte (`reminderText`, sans « Rappel : » en tête), sa date, sa cible ; Fait (`choice=done`), Plus tard…
  (`choice=later`, `later` : la même veille reposée à cette date par `addWatch`) ou Ignorer (refus). Le téléphone en
  est prévenu comme d'une carte (`omac notify --phone proposal`), Slack si la veille l'a choisi et que `disturb.ts`
  laisse passer une carte ; rien dans À lire. Un rappel `wake` réveille toujours le compagnon, sa ligne nomme la
  carte : il la ferme avec `proposal_report` (le drapeau `agentReports` d'une sorte de carte), ou y laisse son texte.
  La carte a son propre Plus tard (`ownLater` sur `registerProposalBody`) : À traiter retire le sien.
- **Étendre** : un événement = son cas dans `taskHolds`, sa clé `watch.event.*` et
  `watch.alert.*`, sa ligne dans `EVENT_WORDS`, son cas dans `watches.test.ts`.

### La liste « À faire »

Ce que la personne a à faire dans un projet (#2108), une ligne par chose ; tous projets réunis, « Mes tâches » (plus bas). « À traiter » est ce qui attend une réponse de
la personne, partout ; « À faire » (« Checklist » en anglais), son travail à venir, dans un projet.

- **État** : `checklist_lines` et `checklist_sessions` (migration 147), écrits par `packages/code/core/checklist.ts` seul.
  Trois états, `todo` → `running` → `done`. Chaque marque d'un passage porte sur le passage lu (`handed_at`) : une ligne
  reprise ou confiée de nouveau ne bouge plus par l'ancien. Une ligne supprimée reste une semaine, pour Annuler.
  Domaine `checklist` (`checklistView` : lignes ouvertes, les vingt dernières faites ; le reste par `GET /api/checklist/done`).
- **Quels projets** : tout projet déclaré peut avoir des lignes (`isProject`). Sa page « À faire », elle, ne se montre
  (`checklistRoots`, la seule règle) que sans dépôt, ou tant qu'il a des lignes ou une tâche d'Asana en cours. La liste suit `omac project move` et part avec son projet.
- **Le rappel** : `watches.line`, une veille `time` au plus par ligne (`setLineReminder`), reposée à chaque écriture : à 9 h
  du jour dit, heure du serveur ; aucune si l'heure est passée, ou une fois la ligne faite, supprimée ou confiée. Sa carte
  coche la ligne (Fait), change sa date (Plus tard), et se ferme seule quand la ligne n'attend plus (`reminderOutdated`).
  `BUS.follow('watches')` réarme le minuteur de `passEvents` : un rappel posé sonne à l'heure même si rien d'autre ne bouge.
- **Confier** : le clic (`POST /api/checklist/hand`) ou l'outil écrit `step=asked` ; `passLines`
  (`packages/code/core/checklistRuns.ts`) lance. À un agent : `starting`, puis la primitive `free-start` (prompt
  `checklist-agent`), une à la fois. Un arrêt d'omac pendant ce temps : la session apparue depuis est reprise
  (`cutStart`), sinon la ligne revient ; jamais un second lancement. Au compagnon : un fil à elle (`openThread`), ou la
  conversation principale, le message et la ligne écrits ensemble (prompt `checklist-companion`).
- **La fin** : jamais la fin d'un tour, mais un mot de qui a la ligne. `line_report` (rôle `specialist`, la ligne trouvée par
  la session) refuse `done` sans artefact publié depuis qu'elle est confiée ; le compagnon a `checklist` (`done`, `failed`).
- **Sans ce mot** : `decide` (pure, `checklistRuns.test.ts`) lit les faits (`sessionFacts`, `companionFacts`) : une question
  ou une carte attend (`waits`, jamais copiée : « Répondre » ouvre celle d'À traiter), un tour fini depuis 30 s est relancé
  une fois (prompt `checklist-nudge`), puis la ligne revient à faire avec sa raison (`back`) ; un agent absent, après 20 s.
- **Reprendre la main** : `takeBack` remet la ligne à faire, puis arrête la session ou le fil ; dans la conversation
  principale, le compagnon est prévenu et son tour n'est pas coupé.
- **Les sessions d'une ligne** ne passent ni par « Fins de tâche » (`passEvents` les retire d'`endingsPass`), ni par
  « t'attend » quand leur tour finit (`lines` de `taskLook`) : seule une question le fait.
- **Le cockpit** : `Checklist.tsx` (la page, sa partie à côté du chat, la ligne écrite par le compagnon dans le chat, par
  l'emplacement `line` d'`extend.tsx`), `checklistLines.ts` (pur), `checklistDay.ts` : le jour dit dans une phrase, lu par
  `chrono-node` dans la langue du cockpit, chargé avec la page seule.

### Mes tâches

La vue `mytasks` (#2109, `docs/mockups/mes-taches.html`) : tout ce que la personne a à faire, les lignes d'omac de chaque
projet et ses tâches d'Asana. Asana reste la référence : omac le lit en direct et n'en garde aucune copie.

- **La lecture** : `packages/conversation/core/asanaTasks.ts` (`ASANA_TASKS.read`), avec toutes les clés Asana du coffre, une
  tâche vue par deux clés n'étant montrée qu'une fois : les tâches assignées à la personne, datées ou non, et celles faites
  depuis 7 jours (`readMyTasks`), qui font le groupe Fait. Au plus toutes les 5 min, 1 min après une erreur, 10 s pour
  « Réessayer », et seulement sur demande : rien quand personne ne regarde, aucun modèle. Un échec garde la dernière bonne
  lecture et son heure, en mémoire seulement ; après 7 s d'attente, elle est rendue sans attendre la suite.
- **La frontière** : `packages/code/core/taskSources.ts`. Une source lit des tâches et en ferme une (`TaskSource`) ; la page,
  les routes et la base ne connaissent qu'une `source` et un identifiant. Asana est la seule ; une autre s'ajoute à `SOURCES`.
  Son nom est aussi le genre de la ressource qui relie un de ses projets à un projet d'omac.
- **Clôturer** : `POST /api/mytasks/close`, le clic de la personne, et rien d'autre. `closeTask` ferme dans Asana
  (`setAsanaDone`, réussi seulement si la réponse le confirme), puis écrit la ligne. Une écriture l'emporte sur une lecture
  commencée avant elle ; celles d'une même tâche vont à la file. Aucun outil d'agent n'y mène : `checklist` et `line_report`
  n'écrivent que la ligne. La carte `asana` d'action `complete`, sans commentaire, ferme par le même appel quand le coffre a
  une clé ; sinon par le connecteur.
- **Confier** : `POST /api/mytasks/hand` crée une ligne (`source`, `outside_id`, migration 148), le seul lien gardé, son titre
  et sa note copiés pour le brief ; elle est ensuite lancée et suivie comme les autres. Une tâche a une ligne à la fois
  (`handOutside`). Sans projet relié, l'agent travaille dans celui choisi au moment de confier, sans rien relier. Finie, elle
  est `done` avec `closed_at` vide : la page demande s'il faut la fermer aussi dans Asana ; `POST /api/mytasks/leave` la
  remet à faire, son document gardé. Une tâche fermée dans Asana ou qui n'est plus à la personne ne demande plus rien (`settle`).
- **Le cockpit** : `myTasks.ts` (pur) joint les lignes du domaine `checklist` à la lecture et fait les groupes ; `MyTasks.tsx`
  dessine la page et le bloc de l'accueil (emplacement `homeTasks` d'`extend.tsx`) avec les lignes de `Checklist.tsx`. Une
  case d'Asana bouge au clic et revient avec sa raison si Asana refuse (`closeOutside`).

### Fins de tâche

Chaque fin de tâche donne une carte dans À traiter, sans veille posée à la main (#1852).

- **La règle** : `packages/code/core/endings.ts`, seul écrivain de `task_endings` (migration 113). `taskEnding` (pure)
  lit la ligne de la tâche : **livrée** (PR prête, `taskHolds('ready')`), **bloquée** (une question qui t'attend, hors
  plan et permission ; un conflit ; une CI rouge une seconde fois, sur un head plus récent : `ci_reds`, `ci_head`),
  **échec** (l'agent parti sans livrer, une livraison refusée lue dans `report.json`) ou **finie sans PR**. Pas d'échec tant
  que l'agent est à venir : il démarre (`starting`, `started`) ou attend son environnement (`stack:RAISON`) ; un démarrage
  raté (`start-stalled`, `stack-failed`) en reste un (`undelivered`, `settled.ts`, la règle aussi de la veille `failed` et de
  l'événement `stopped`, #1944). Un démarrage que son worker n'a pas pu faire, dit après coup, en est un aussi, sans ligne de
  tâche : `failedStartRows` (`workerStarts.ts`, #2119) lui en donne une, dont le chemin est `ROOT#N`. Rien pour un
  compagnon, une tâche fusionnée ou en `cleanup`, un agent au travail, ni pour une tâche que sa boucle fusionne seule
  (`merge` `1` ou `auto`, hors question et échec). Une `ready`/`done` qui suit un message à l'agent attend son tour
  (`heldBack`) ; un job `feedback` ou `unpark` en cours compte comme un message en route (#1868). Pas de **finie sans
  PR** tant qu'une livraison est demandée (fichier de `deliver/`, ou job en démarrage), qu'un job `deliver` tourne, ou
  qu'omac n'a pas relu les PR du dépôt (`sync_resources`) depuis sa fin, puis collecté des lignes de tâches commencées
  après cette lecture (#1872) ; tant qu'une fin l'attend, la passe tourne sur chaque collecte écrite, lue comme le bus
  la lit (`passAfterCollect`). La clé (genre, cause, head ou `since`) fait qu'une même fin ne réveille qu'une fois ; celle d'une
  question est son texte et le dernier message remis à l'agent, pas `since` : la même question ne réveille qu'une fois,
  reposée après une réponse elle réveille de nouveau.
- **La passe** : `endingsPass` dans `passEvents` (`passes.ts`). Une fin nouvelle réveille le compagnon du projet
  (`prompts/task-ending.md`, consigne fixe, puis `--wake-asleep`) et sort de la notice générique (`covers`). `cardOf`
  dit si la carte est venue : une carte `merge` de la PR, une carte `ending` de la tâche, ou l'avis du compagnon sur le
  point de la question (`decision_asked.path`, `opined_at`) ; l'état passe `waiting` → `carded` → `decided`. Sans carte
  après `FALLBACK_SECONDS` (15 min), omac pose la sienne (`ending`, `end: silent`, « Relancer l'avis »), avec une
  notification. Une nouvelle fin rend la carte de l'ancienne dépassée (`outdated`, #1802) : remplacée, pas empilée.
- **Les cartes** : `merge` (`mergeProposal.ts`) et `ending` (`endingProposal.ts`) portent les champs courts, vérifiés
  par `checkShort` : `verdict` (une ligne, 160 caractères au plus), `changes` (3 au plus), `risk` (un). `merge` ajoute
  `recommend` (`merge` | `fix`, avec `feedback` prêt à renvoyer) ; une PR qui reçoit un commit depuis sa relecture rend
  la carte dépassée, pas une tête connue d'omac en retard sur la relecture (`known`, la tête qu'omac connaissait quand
  la carte est venue, #1868). Une carte `merge` retirée par omac est dite au compagnon avec la fin suivante de sa tâche.
  Une carte `ending` acceptée après que la fin de sa tâche a changé n'agit pas et dit la nouvelle fin. `ending` agit par les verbes existants : `feedback` (Relancer, il démarre l'agent), `clean`,
  `discard` (Abandonner). Les deux se relancent après un échec (`retry`) et sonnent le téléphone avec le verdict
  (`push`, lu par `proposeFor`).

### Bots

Un **bot** (#1468) est l'agent permanent d'un projet : **son compagnon doté d'un métier**, pas un type d'agent à
part. Le compagnon a déjà tout ce qu'un bot demande (une conversation qui dure et se reprend, son sommeil et son
réveil, son carnet, la mémoire du projet, son avatar dans la vue Agents, les outils `propose`, `inbox_post`,
`artifact` et `routine`) ; un bot par projet, donc. Premier bot : le chef de projet d'OMAP (`metiers/chef-de-projet.md`),
le compagnon du projet-dossier OMAP. Un bot de l'utilisateur sans projet est un projet-dossier personnel.

- **Le réglage** : `PROJECT_BOT_METIER` (`omac project set LABEL PROJECT_BOT_METIER chef-de-projet`), le nom d'un
  métier du registre (`packages/code/core/metiers.ts` : les communs, `metiers/` et `STATE/metiers/`, ou un propre au
  projet dans `.omami/metiers/`).
- **Son brief** : `orchestrator_brief` ajoute `bot_companion_brief` (`packages/code/lib/bot.sh`, prompt `bot`) :
  le prompt du métier, ses connecteurs, la règle des
  écritures. Le brief est le prompt système du compagnon : un métier changé vaut au prochain démarrage ou réveil.
- **Ses routines** : l'en-tête du métier en déclare (`routines: [{name, cron, prompt}]`) ; la première fois que le
  compagnon est briefé sur ce métier, celles que le projet n'a pas (par nom) sont ajoutées (`metiers.ts seed`,
  `seedRoutines`), marqué par le kv `bot-routines` : une routine que l'utilisateur retire n'est pas remise. Une routine
  gardée dans une autre langue d'omac est la même (`routineNames`, #2120) : ni ajoutée de nouveau, ni traduite. Elles
  tournent comme toute routine (un `claude -p` en lecture seule) ; dans le projet d'un bot, le crochet
  `OMAC_HOOKS_ROUTINE_AGENT` (`bot_routine_agent`) met le bloc du métier avant leur prompt, leur donne le modèle du
  métier quand elles n'en ont pas et leur donne ses connecteurs (`ROUTINE_CONNECTORS`).
- **Son tri entrant** (#1503, [TRIAGE.md](TRIAGE.md)) : l'en-tête du métier peut porter un bloc `triage` (`cron`,
  `cron_quiet`, `model`, `prepare_model`, `prepare_cron`, `sources: [{name, connector, query?, tools}]`,
  `preferences`), validé par zod comme le reste de l'en-tête (un bloc invalide refuse le métier, sa raison dite). La
  première fois que le compagnon est briefé sur un métier qui en a un (kv `bot-triage`, à part de `bot-routines` pour
  qu'un bot semé avant le bloc le reçoive), `metiers.ts seed-triage` (`seedTriage`) ajoute « Tri entrant »
  (`handler triage`, `triage-poll.md`, `cron`), « Tri entrant (calme) » (`cron_quiet`) et « Préparer les décisions »
  (`handler triage-prepare`, son rôle MCP donné par son handler, `prepare_cron`), nommées dans la langue d'omac (`triage.routine.*`) ;
  une retirée n'est pas remise. Le
  crochet reçoit le handler de la routine (`OMAC_HOOKS_ROUTINE_AGENT ROOT HANDLER`) : une routine du tri n'a que les
  `tools` des sources (`ROUTINE_TOOLS`), le `model` du bloc (le sondage) ou `prepare_model` (la préparation), et les
  sources et leurs requêtes dans son brief (`metiers.ts triage-agent`, `triageAgent`) ; une autre routine du bot
  reçoit les éléments gardés par le tri ces dernières 24 h (`triageDigest`) : le « Point du matin » s'appuie dessus
  au lieu de relire Gmail. Le bloc se lit et s'édite en YAML dans Réglages › Métiers. Ses `preferences`, et celles
  de la copie du métier dans le projet (`.omami/metiers/<nom>.md`, lue pour ses seules `triage.preferences`), sont
  proposées en leçons du tri (`metiers.ts seed-preferences`, `seedTriagePreferences`, #1508) au premier brief et
  chaque fois qu'elles changent (empreinte dans le kv `bot-triage-preferences`, `preferencesSince`) ; une déjà proposée,
  refusée ou active ne revient pas, pas même traduite après un changement de langue.
- **Son rapport** va dans la boîte (inchangé) et, par `OMAC_HOOKS_ROUTINE_REPORTED` (`bot_routine_reported`), est
  tenu pour le compagnon (prompt `bot-routine-report`, `held.ts hold`, livré à la fin de son tour), réveillé s'il
  dormait (`orchestrator_wake_asleep`) : il le garde dans sa conversation, met l'ouvert dans son carnet et propose.
- **Son silence** (#1613) : les avis d'omac (cartes répondues, rapports de routine, événements des tâches) lui disent
  de répondre exactement `[rien]` quand il n'a rien à dire à l'utilisateur (`SILENT_HINT`,
  `packages/agents/core/silent.ts`, et la règle 6 de `modes/orchestrator.md`). Un tour fini sur `[rien]` n'est montré
  nulle part : le pont stream le termine `idle` et non `done` (pas de `toi`, donc ni notification ni « À toi »), la
  transcription lue par le chat l'omet, Slack (`turnAnswer`) ne poste rien ; il reste dans le fichier de transcription.
  Une carte faite sans lui (mail, Asana, Slack fait par omac ou par l'utilisateur, action manuelle faite, sans champ
  changé ni réponse : `quietAnswer`) n'ouvre pas de tour : avis discret de `held_messages`, il part groupé avec le
  prochain texte qu'il reçoit (`withDigest`). Un refus, un échec, un changement, une réponse restent immédiats.
- **Ses écritures hors d'omac** passent par une proposition. Un mail, une tâche Asana (changée, créée, fermée), un
  message Slack ou un événement Google Agenda (créé, modifié, répondu, supprimé, #1678) : types `mail`, `asana`, `slack`,
  `event` (`packages/conversation/core/agentProposals.ts`), qu'omac fait lui-même
  au clic (#1572 : `omac routine act`, un `claude -p` limité aux outils du connecteur, `DIRECT` ; un mail en brouillon
  Gmail seulement), le compagnon informé après coup. Le reste (un transfert, un autre outil) : type `external` (`action`, `target`,
  `content` modifiable) : omac n'exécute rien ; à l'acceptation, `tellAgent` lui dit de le faire, tel qu'accepté, avec
  son connecteur. La garde
  est la règle du brief : le compagnon reçoit les connecteurs claude.ai de son métier (`sess_claude_hooks`). Pour Gmail et
  Google Agenda, elle est aussi dans la configuration (#2130, `claude_google_ask_rules`, `packages/agents/lib/accounts.sh`) :
  Claude Code demande avant d'envoyer, répondre, transférer, jeter, mettre en spam, créer un filtre ou écrire dans l'agenda,
  même en mode auto, pour le compagnon, les sessions et les tâches. Ranger (libellés, archive, brouillons, sortie de la
  corbeille) reste libre ; `label_thread` et `label_message` demandent s'ils posent `TRASH` ou `SPAM` (`supervise_permission`).
  Une routine n'a de ces deux connecteurs que les outils de lecture (`claude_connector_tools`), et le tri de même, quoi que
  nomme une copie du métier (`onlyReads`, `metiers.ts`). `tests/fixtures/memory/google.env` classe chacun des 39 outils.
- **Les connecteurs** : ceux du métier, seuls, pour le compagnon et ses routines (`Asana Gmail Google_Calendar` pour
  le chef de projet) ; ils se changent dans Réglages › Métiers. La routine d'un projet sans bot reçoit ceux des
  tâches du projet (`metier_task_connectors` : le métier code et ce que le projet y ajoute).
- **Testé** : `metiers.test.ts` (l'en-tête, son bloc `triage`, `seedRoutines`, `seedTriage`, `triageAgent`),
  `agentProposals.test.ts` (le type `external`), `tests/fixtures/prim/free-folder.env` (un projet-dossier, le chef de
  projet en bot, sa routine en stub : son rapport dans la boîte et tenu pour le compagnon ; sa routine de tri en stub,
  `ROUTINE_TOOLS` limité aux outils du métier).

### Le coffre de credentials

Les comptes qu'omac garde lui-même pour les services que lisent ses routines (#1580), comme les « Credentials » de n8n,
limités à six types : `google` (Gmail et Agenda, en lecture, OAuth avec refresh token ; facultatif depuis #2130), `slack` (un token de bot ou
d'utilisateur d'une app Slack à nous), `asana` (un Personal Access Token), `slack-bot` (le bot Slack d'un compagnon, #1588,
« Le bot Slack d'un compagnon »), `telegram-bot` (le bot Telegram d'un compagnon, #1925, « Le bot Telegram d'un
compagnon ») et `secret` (#1878, ci-dessous). Rien d'autre tant qu'on n'en a pas besoin ;
les connecteurs claude.ai ne bougent pas (le compagnon s'en sert pour agir).

- **État** : table `credentials` (migration 096), écrite par `packages/conversation/core/credentials.ts` seul : nom,
  type, projet (`root`, `''` = commun), secret scellé, compte (ce que le service dit être : une adresse, une équipe),
  état (`untested`, `ok`, `error`, `expired`), dernière erreur, dernier test, dernier usage, routines qui l'ont demandé
  (`used_by`).
- **Chiffrement** : AES-256-GCM (`node:crypto`), une clé de 32 octets dans `STATE/credentials.key` (mode 600, créée à
  la première écriture, hors de la base). Le secret est un JSON (`{token}`, ou `{access, refresh, expiresAt}` pour
  Google). `listCredentials` ne sélectionne jamais la colonne : le cockpit ne reçoit ni le secret ni son chiffré.
- **Google** : le flux d'OMAP (`oma-suite/omap`, `core/google-oauth.ts`) : code d'autorisation et PKCE, un `state` à
  usage unique pendant dix minutes, le client OAuth *de bureau* de l'agence (`GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET` du fichier de secrets d'omac, `STATE/secrets`, à défaut de celui d'OMAP sur la même
  machine ; absents, Réglages › Credentials les demande). Le retour est `http://127.0.0.1:PORT/api/credentials/google/callback`
  (ouvert sans jeton, le `state` le garde) : le cockpit étant souvent ouvert depuis une autre machine, cette page ne
  s'affiche pas, et l'utilisateur colle son adresse (`POST /api/credentials/google/finish`). Le jeton d'accès est
  renouvelé deux minutes avant son expiration, un renouvellement à la fois ; `invalid_grant` passe le credential en
  `expired` avec la raison.
- **Test** : une lecture qui dit OK ou l'erreur exacte du service (Gmail `users/me/profile` et la liste des agendas,
  Slack `auth.test`, Asana `users/me`) ; un refus d'authentification donne `expired`, tout autre échec `error`.
- **Pour les briques suivantes** : `credential(root, type, { db, stateDir, by })` rend un jeton d'accès valide, celui du
  projet d'abord, sinon un commun ; `by` (l'id d'une routine) est gardé pour que la suppression nomme les routines qui
  s'en servent.
- **Écrire sur Slack** (#1587) : le coffre sert aussi à écrire. Une proposition `slack` acceptée (telle quelle ou après
  *Modifier*) part d'omac lui-même avec le token d'utilisateur (`xoxp-`) du projet, sinon le commun : `chat.postMessage`
  (`channel`, `text`, `thread_ts` tiré du lien du fil, `slackThreadOf`), au nom de l'utilisateur, sans agent ni modèle ;
  le lien du message (`chat.getPermalink`) ou l'erreur exacte de Slack (`missing_scope`, `channel_not_found`…) revient
  à la carte et à l'agent. Sans credential Slack, le connecteur claude.ai le fait comme avant ; un token de bot
  (`xoxb-`) n'est pas pris (il publierait au nom du bot) : le connecteur le fait et la carte dit pourquoi
  (`runSlack`, `packages/conversation/core/agentProposals.ts`, le `stateDir` passé par les routes des propositions).
- **Cockpit** : `GET /api/credentials`, `POST /api/credentials` (un token), `/token` (le remplacer), `/test`,
  `/delete`, `/google/client`, `/google/start`, `/google/finish`, `/claude` (Gmail et l'agenda par Claude, vérifiés à la demande,
  #2130) ; Réglages › Credentials
  (`packages/cockpit/web/src/Credentials.tsx`, les logos des services dans `ServiceLogo.tsx`).
- **Secrets** (#1878) : une valeur opaque (`{value}` scellé, une `note`, migration 115) qu'omac ne teste pas, ne
  donne à aucun service et ne réaffiche jamais : seul le script d'une routine la reçoit, en variable d'environnement
  (« Budget, leçons, routines et workers »). Elle entre collée, ou générée par le navigateur (32 octets en hexadécimal,
  Web Crypto) : elle ne repasse donc jamais par l'API, même à la création. `POST /api/secrets` (avec `routine` et `env`,
  la donne aussitôt à une routine ; avec `proposal`, accepte la carte qui la demandait), `POST /api/secrets/value` (la
  remplacer), `/api/credentials/delete` ; `listCredentials` en dit les routines et leurs variables (`usedBy`, lu dans
  `routines.secrets`). Réglages › Comptes et accès › Secrets (`Secrets.tsx`), à part de Services : une ligne dit
  Utilisé / Jamais utilisé, ses routines, son dernier usage ; une routine qui attend un secret supprimé est Manquant.
  Un agent la demande par `propose` (type `secret` : nom, usage, où la coller, routine, variable ; `SecretProposal.tsx`) :
  « Créer » ouvre le formulaire prérempli, la carte n'est jamais acceptée avec le reste de son tour (`alone`), et l'agent
  apprend seulement qu'elle existe. `cockpit_action` refuse `/api/secrets*` et `/api/routines/secrets`.
- **Ce que le coffre protège** : la valeur n'est jamais dans une réponse de l'API, un transcript, le prompt ou
  l'environnement d'un agent, une sortie gardée (masquée), git, ni un argument visible par `ps`. Il ne protège pas d'un
  agent qui tourne sous le même utilisateur système et la cherche : il peut lire `credentials.key` et `omac.db`, ou
  changer le fichier que lance le script. Ce qui réduit ce risque : les agents de routine n'ont que des outils de
  lecture, le Supervisor refuse la lecture de `*.key`, et un script changé hors de sa fiche ne reçoit plus ses secrets.
- **Tests** : `packages/conversation/core/credentials.test.ts` (aller-retour du chiffrement, refresh et révocation
  sur un `fetch` simulé, un secret), `routines.test.ts` (les secrets d'un script), `agentProposals.test.ts` (la carte),
  `packages/code/core/mcp.test.ts` (ni l'outil `routine` ni `cockpit_action`), la fixture `memory/routine` (le script
  les reçoit, l'agent non, sortie masquée), `test_a_credential_s_secret_never_leaves_the_vault` de `tests/serve_test.py`.

### Les canaux de messagerie d'un compagnon

Parler au compagnon d'un projet depuis une messagerie (Slack #1588, Telegram #1925), sur une seule brique :
`packages/conversation/core/companionChannel.ts` fait ce qui ne dépend pas de l'app, un transport (`slackBot.ts`,
`telegramBot.ts`) ne donne que ses appels. Un futur pont (WhatsApp, iMessage) n'aura qu'à fournir le sien.

- **Le relais** : le texte de l'utilisateur, préfixé de la marque de l'app (`[Slack] `, `[Telegram] `), part au
  compagnon (`Companion.send`, donné par `packages/code/core/companionChannels.ts` : le verbe `feedback`, le compagnon
  réveillé s'il dort) ; `awaitAnswer` relit toutes les 3 s, 30 min au plus, la réponse du tour (`turnAnswer`, la marque
  retirée), en appelant à chaque lecture l'attente de l'app (le statut Slack, « en train d'écrire » de Telegram). Le
  parseur des transcripts marque le message `via: 'slack'` ou `via: 'telegram'`. Seul le dernier texte du tour part, pas
  les phrases écrites entre deux outils (#1981) ; un tour finit au texte que suit un autre message, et de deux messages de
  la même app lus dans un même tour, seul le dernier reçoit la réponse (une fois). `[rien]` n'envoie rien.
- **Le fil** (#1981, compagnon aux fils à part) : la réponse se lit dans le fork du fil qui a pris le message, avec son seul
  statut (`threadTalk` de `threadsPass.ts`), ou dans la conversation principale si le message y est revenu
  (`heldToMain`) ou sans fils à part. Le choix du fil est à un seul endroit, `ChannelThreads` (`companionChannel.ts`) : un
  nouveau fil s'il est demandé, sinon celui du message auquel on répond, sinon le dernier où l'utilisateur a écrit depuis
  ce bot, sinon un nouveau ; `routeChat` le reçoit (`to`). `companion_channel_messages` (migration 125, seul écrivain
  `companionChannel.ts`) garde le fil de chaque message, de l'utilisateur ou du bot ; un message à la fois par bot, pour
  que le suivant connaisse le fil que le précédent ouvre. Un message fait de fichiers seuls commence par « Photo » ou le
  nom du fichier (`wordlessFile`) : c'est le titre du fil, sans la marque de l'app.
- **Les cartes** : `CompanionCards` poste chaque nouvelle proposition du côté compagnon du projet et met à jour une fois
  celle dont l'état change, où qu'elle ait été traitée. `companion_cards` (migration 123, l'ancienne `slack_cards` de la
  migration 100 renommée, seul écrivain `companionChannel.ts`) garde le message (`channel` : canal Slack ou chat Telegram,
  `ts` : `ts` Slack ou id du message Telegram) et `shown`. Le contenu commun (titre, champs visibles, ligne d'état) vient
  de `partsOf`, `labelOf`, `statusLine` ; un type dit son emoji, ses champs cachés et à choix par `registerCardView`.
  `settleCard` répond à un clic comme le cockpit (`answerCard` de `companionChannels.ts` : `answerProposal` par `user`
  puis `tellProposals`), dit une carte déjà traitée ou un refus, et resynchronise.
- **Les bots en service** : `ChannelBots` (un bot par credential, `sync()` après chaque écriture du coffre :
  `syncChannels` des routes `/api/credentials*`), rangés par canal (`runChannel`) ; `GET /api/credentials` donne
  `slackBots` et `telegramBots` (`channelStates`). Une veille ou un rappel qui a choisi `slack` ou `telegram`
  (`WATCH_CHANNELS`, `BOT_CHANNELS` de `watches.ts`) passe par `channelSay` dans `passes.ts`, sous la règle de
  `disturb.ts`.

#### Le bot Telegram d'un compagnon

Un **bot Telegram par compagnon**, créé avec @BotFather : le credential `telegram-bot` (migration 123, `root`
obligatoire) garde son jeton (`telegramBotToken`) ; `getMe` le teste (401 : `expired`, autre refus : `error` avec la
`description` de Telegram, sinon `ok` et le compte `@nom`).

- **Réception** : `getUpdates` en long polling (50 s), aucune adresse publique ; hors ligne, `getMe` puis reprise après
  1 s, puis le double jusqu'à 60 s ; un `getUpdates` au délai dépassé n'est une erreur que si `getMe` échoue ensuite.
  `telegram_bots` (migration 123, seul écrivain `telegramBot.ts`) garde le bot vu
  (`bot_id` : un autre bot remet l'appairage à zéro), `next_update` (écrit après chaque update traitée : rien deux fois,
  rien perdu au redémarrage), l'utilisateur appairé et son chat, et tant que personne ne l'est, le code d'appairage.
- **Appairage** : un code de 8 caractères, montré au cockpit avec le lien `t.me/<bot>?start=CODE` ; le premier
  `/start CODE` (ou le code seul) en message privé appaire son expéditeur. Avant, tout message est ignoré ; après, seul
  l'utilisateur appairé est lu (messages et clics), tout autre noté au journal. Aucun autre garde-fou.
- **Réponses** : le Markdown du compagnon est lu par le lexer de `marked` et écrit dans le HTML de Telegram
  (`telegramText.ts` : `b i s code pre a blockquote`, titres en gras, listes « • », tableaux en `pre`, le reste échappé),
  coupé entre blocs sous 4096 caractères avant d'être écrit (aucune balise coupée) ; un morceau refusé (« can't parse
  entities ») repart en texte brut. `sendChatAction typing` à chaque lecture de la réponse. Un vocal : « je ne lis pas
  encore… » (pas de transcription dans omac).
- **Fils** (#1981) : répondre (glisser) à un message, le sien ou celui du bot, va dans son fil ; un message simple
  continue le dernier ; `/nouveau TEXTE` en ouvre un (`/nouveau` seul : le bot dit d'écrire le texte après). Le message
  d'accueil le dit.
- **Fichiers** (#1927) : une photo (sa plus grande taille), un document PNG, JPEG, WebP, GIF ou PDF est lu par `getFile`
  puis `/file/bot…/CHEMIN`, gardé dans `STATE/uploads` (`keepUpload` de `companionChannel.ts`, partagé avec Slack) et
  donné au compagnon en ligne `Image: CHEMIN` ou `File: CHEMIN` sous la légende, comme le chat du cockpit. Les messages
  d'un même `media_group_id` (un album) sont réunis en un seul, donné quand aucun autre n'est venu depuis 1,5 s (en
  mémoire : un redémarrage dans ce délai perd l'album). Au-delà de 20 Mo (limite de `getFile`), un autre type (vidéo,
  sticker, archive…) ou un téléchargement raté : la raison est dite à l'utilisateur, et au compagnon entre parenthèses
  quand le reste du message part.
- **Cartes** : `telegramCard` (titre, pourquoi, question, champs, importance, échéance, état) avec Accepter (`a:ID`),
  Refuser (`r:ID`), Plus tard (`l:ID`, puis `l:ID:hour|tonight|tomorrow` : `markCard('proposal:ID', { later })` de
  `feed.ts`, la carte reportée dans À traiter) et, quand le cockpit est joignable (`cockpitLink` de `passes.ts`),
  « Modifier dans le cockpit ». Une carte qui change est réécrite (`editMessageText`), boutons retirés.
- **Cockpit** : Réglages › Credentials, « Bot Telegram d'un compagnon » (Connecté avec l'utilisateur, En attente
  d'appairage avec le code et le lien, Erreur avec le message de Telegram, Déconnecté) ; le contexte du compagnon dit
  « Joignable sur Telegram : @… ».
- **Tests** : `packages/conversation/core/telegramBot.test.ts` (`fetch` de la Bot API simulé : appairage, relais et
  réponse, expéditeur inconnu, `offset` repris, découpage, Markdown, carte postée puis réécrite, Accepter, Plus tard,
  `getMe` 401, ligne d'une veille), le cas `telegram-bot` de `credentials.test.ts`, le message marqué de
  `conversation/transcript.test.ts`, le canal `telegram` de `watches.test.ts`.

#### Le bot Slack d'un compagnon

Parler au compagnon d'un projet depuis Slack, en message privé (#1588). Un **bot Slack par compagnon** : une app Slack à
nous par projet, dont le credential `slack-bot` (migration 099, `root` obligatoire) garde la paire token de bot (`xoxb-`)
et token d'app (`xapp-`, scope `connections:write`), et à défaut l'identifiant du seul membre Slack auquel il répond.

- **Connexion** : Socket Mode, sortante (`apps.connections.open` avec le `xapp-`, puis un `WebSocket` de Node) : aucune
  adresse publique. `packages/conversation/core/slackBot.ts` (`SlackBots`, une `SlackBot` par credential) accuse chaque
  enveloppe par son `envelope_id` dès réception, se reconnecte après une coupure ou un `disconnect` (attente doublée de
  1 s à 60 s) et écarte un événement déjà vu par son `event_id` (Slack renvoie ce qui n'a pas été accusé). `hello` passe
  le credential en `ok` ; un refus de Slack, en `error`/`expired` avec son message. `syncChannels` après chaque écriture
  du coffre (routes `/api/credentials*`) démarre les nouveaux et arrête les retirés ; `GET /api/credentials` donne leur
  état (`slackBots` : connecté, erreur).
- **Qui** : le membre réglé, sinon celui du token Slack d'utilisateur du projet (ou commun) du coffre, lu par `auth.test`
  (un token de bot n'est pas pris). Tout autre auteur, ses propres messages et les sous-types sont ignorés, une ligne
  au journal ; rien n'est transmis.
- **Au compagnon** : le texte, préfixé `[Slack] ` (`SLACK_MARK`), part comme un message du chat du cockpit (le verbe
  `feedback` depuis l'utilisateur, son digest ajouté, `companion_said` noté), par `packages/code/core/companionChannels.ts`
  qui trouve le compagnon du projet (`companionOf`) et le réveille s'il dort. Le parseur des transcripts en fait un
  message de l'utilisateur marqué `via: 'slack'`, que le chat montre avec la marque Slack.
- **Sa réponse** : `turnAnswer` lit la conversation du compagnon (`TRANSCRIPTS.read`), ou celle du fil qui a pris le
  message (« Le fil » plus haut ; un fil Slack, connu par le `ts` de sa racine, reste sur son fil omac), et son statut : une
  fois le tour fini, son dernier texte ; il part par `chat.postMessage` dans la même conversation (le
  fil quand le message était dans un fil). Interrogé toutes les 3 s, 30 min au plus.
- **Cockpit** : Réglages › Credentials, « Bot Slack d'un compagnon » (Connecté, Erreur avec le message de Slack,
  Déconnecté) ; le contexte du compagnon dit « Joignable sur Slack : … » (`ProjectContext.tsx`).
- **Les cartes du compagnon** (#1601) : chaque bot relit `agent_proposals` toutes les 3 s (`syncCards`, le compagnon
  propose depuis un autre processus, celui de l'outil MCP) et poste dans sa conversation avec l'utilisateur
  (`chat.postMessage` vers le membre) chaque nouvelle proposition du côté compagnon de son projet (`path` vide, sans
  `item_id` : le Tri entrant reste hors périmètre), en Block Kit (`cardBlocks`, pur) : emoji et type, pourquoi, question,
  champs courts en deux colonnes, longs cités, importance et échéance, puis Accepter / Modifier / Refuser. Au premier
  passage d'un bot, rien de ce qui attendait déjà n'est posté. `companion_cards` (ex-`slack_cards`, seul écrivain `companionChannel.ts`)
  garde le message (`channel`, `ts`) et l'état montré (`shown` = état|résultat) : une carte dont l'état change, où qu'elle
  ait été traitée, est mise à jour une fois (`chat.update`), boutons retirés, issue dite (en cours, fait et son lien, fait
  par vous, refusée, échec et sa raison, remplacée). Les enveloppes `interactive` (`interactionOf`, pur) : un
  `block_actions` de l'utilisateur seul répond par `answerCard`, que donne `companionChannels.ts` (`answerProposal` par
  `user` puis `tellProposals` d'`api.ts` : mêmes contrôles et même message à l'agent qu'au cockpit) ; une carte déjà
  traitée ou un refus de contrôle est dit à l'utilisateur seul (`response_url`, sinon dans le fil de la carte). Modifier
  ouvre `views.open` (`editView`) avec les champs `editable` de son type ; sa validation (`view_submission`) accepte la
  carte avec ces valeurs. Un type dit son emoji, ses champs cachés et ses champs à choix par `registerCardView` : la
  carte `task` (`taskProposal.ts`) cache la racine et les dépôts, montre le nom du projet, choisit mode et dépôt (plusieurs
  dépôts) dans des listes, lus à Accepter dans `state.values`. L'app Slack doit avoir l'interactivité activée
  (`interactivity.is_enabled`, sans URL en Socket Mode). Libellés : l'i18n (`slack.card.*`, `proposal.*`).
- **Hors périmètre** : les questions « Needs you » avec boutons, les cartes du Tri entrant, l'ouverture à l'équipe, le
  mode « Agents & AI Apps ».
- **Tests** : `packages/conversation/core/slackBot.test.ts` (`fetch` et `WebSocket` simulés : relais et réponse, autre
  auteur, accusé, reconnexion sans doublon, deux projets ; rendu Block Kit, cartes postées, Accepter, Modifier, carte
  traitée au cockpit puis cliquée, clic d'un autre), la carte de tâche de `packages/code/core/taskProposal.test.ts`, le
  cas `slack-bot` de `credentials.test.ts`, le message marqué de `conversation/transcript.test.ts`.

### Les sources

Les **cartes sources** (#1581) lisent Gmail, l'Agenda, Asana et Slack **sans modèle**, avec un credential du coffre, depuis
un vrai curseur, et rendent des éléments normalisés à la forme d'un `Item` du tri (source, `externalId`, `lastId`, lien,
sujet, dernier auteur, `addressed`, instant, extrait du texte). Un **webhook** entrant prend ce qu'un n8n ou un autre outil
pousse. C'est la couche que consomme la chaîne source → agent → sortie (#1582, « Les chaînes »).

- **Cartes** (`packages/conversation/core/sourceCards.ts`) : une normalisation pure par service (`normalizeGmail`,
  `normalizeCalendar`, `normalizeAsana`, `normalizeSlack`) et une lecture qui fait les appels. Curseurs : Gmail un
  `historyId` (pris par `users/me/profile` avant de lister ; le premier passage, ou un `historyId` périmé (404), liste la
  requête du métier depuis un jour) ; Agenda le `nextSyncToken` de chaque agenda (410 : resynchro, seuls les événements
  modifiés depuis un jour gardés) ; Asana et Slack l'instant où la lecture a commencé moins une minute (`modified_since`,
  `oldest`). Une erreur dit quoi faire : 401/403 → credential refusé, 429 → quota.
- **Orchestration** (`packages/conversation/core/sources.ts`, seul écrivain de `source_reads`, `source_items`,
  `source_webhooks`, migration 097) : `readSources(root, vault)` lit chaque source de son côté (une en erreur garde son
  curseur, dit son erreur et n'arrête pas les autres), garde les éléments neufs dans le tampon `source_items` une fois par
  dernier message (`INSERT OR IGNORE` sur root, source, `external_id`, `last_id`), et avance le curseur. `taken_at`
  marque ce qu'une chaîne a passé à son agent (une fois son run et sa sortie réussis). Depuis #1582 le tri lit par ces
  curseurs-ci ; ceux de `triage_sources` ne servent plus qu'à une routine de tri qui ne serait pas une chaîne.
- **Lectures directes de l'Accueil** (#1866) : `readDayEvents` (une fenêtre d'agenda, événements récurrents dépliés,
  sans curseur) relit tout à chaque appel, en GET seul. `packages/cockpit/core/home.ts` l'appelle (cache 5 min), avec les
  tâches d'Asana de « Mes tâches » (le champ `asana`, que la page ne lit plus depuis #2109), pour `GET /api/home?tz=FUSEAU` ; c'est là aussi que se décide, une seule fois, la partie du jour
  (`dayMode` : avant 17 h dans le fuseau du navigateur « Bonjour » et la journée, ensuite « Bonsoir » et demain), et que se
  font les regroupements (mails du jour par verdict du tri, agenda, Asana par échéance), testés dans `home.test.ts`. Sans
  credential, la carte dit `absent` (l'Accueil renvoie vers Réglages › Comptes), jamais une erreur.
- **Quelles sources** : celles que le produit enregistre (`registerSourceSpecs`) ; pour omac,
  `packages/code/core/sourceSpecs.ts` : le bloc `triage:` du métier du bot de chaque projet déclaré (`PROJECT_BOT_METIER`),
  ses filtres `query` (Gmail), `channels` (Slack : les messages directs et, en plus, les canaux choisis, un canal
  illisible nommé dans l'erreur de la source ; plus les messages des canaux qui me mentionnent, `search.messages`, et
  les réponses neuves des fils où j'ai été mentionné ou ai écrit depuis 7 jours,
  `conversations.replies` ; sans `search:read`, les messages directs, le curseur avancé et l'erreur de la source qui dit
  le scope à ajouter), `projects` (Asana, sinon les tâches qui me sont assignées), `calendars` (sinon `primary`). Essai
  sur un compte réel :
  `node packages/code/core/sourceSpecs.ts read ROOT [SOURCE]`.
- **Gmail et l'agenda par Claude** (#2130) : sans compte Google dans le coffre, une source que Claude a confirmée se lit par ses
  connecteurs (`connectorOf`, `packages/conversation/core/connectorCards.ts`) et rend les mêmes éléments, dans le même tampon.
  Un compte du coffre, même expiré, passe toujours d'abord ; rien n'est lu qui ne soit confirmé (`checkConnectors`).
  `omac routine read ROOT` lance un Haiku qui n'a que `search_threads`, `list_labels` et `list_events`, arrêté avant de
  répondre (`--max-turns 1`) : omac prend la réponse des outils dans son flux, aucun modèle ne lit un mail à cette étape.
  Une passe coûte donc le même nombre de tokens quel que soit le nombre de mails (environ 4 000, estimés ; ceux de la dernière
  lecture sont dans Réglages › Sources), une page de plus (25 fils, 8 pages) une autre passe.
  « Rien de neuf » ne vient que d'une réponse vide de Google ; tout le reste est une panne, avec sa cause : `claude_refused`
  (accès retiré ou à refaire ; plus aucun modèle n'est lancé tant que Claude ne le dit pas revenu), `claude_limit`,
  `claude_silent`. Le curseur ne bouge pas, et la boîte le dit une fois par panne (`tellFailures`) : aussitôt pour un accès
  retiré, après 3 h pour le reste. État : table `source_connectors` (migration 150), avec les libellés et les 30 jours d'agenda
  de la dernière lecture, que lisent l'Accueil (qui en dit l'heure), le contexte du tri et le choix d'un libellé.
  Ce qui manque sans application Google : l'agenda en direct, un rendez-vous supprimé signalé au tri, le nombre de mails d'un
  libellé, et plusieurs comptes Google (c'est celui du compte Claude du projet).
- **Webhook** : une source nommée par projet (`webhook:NOM`), son jeton scellé par la clé du coffre (montré à la demande,
  régénérable). `POST /api/hooks/source/ID` avec `Authorization: Bearer JETON`, un élément ou `{items: […]}` (100 au plus) ;
  la route passe le portail sans jeton d'appareil, mais `receiveHook` refuse (401) sans son jeton ; le contrôle
  d'identité Tailscale (`OMAC_SERVE_TAILSCALE_USERS`) reste.
- **Cockpit** : `GET /api/sources`, `POST /api/sources/read`, `/api/sources/webhook` (`/reveal`, `/regenerate`,
  `/delete`) ; Réglages › Sources (`packages/cockpit/web/src/Sources.tsx`).
- **Tests** : `sourceCards.test.ts` (normalisation sur les échantillons de `packages/conversation/core/fixtures/sources/`,
  historyId périmé, 410), `sources.test.ts` (avance du curseur, isolement des erreurs, webhook), et
  `test_a_source_webhook_lets_in_its_own_token_alone` de `tests/serve_test.py`.

### Les chaînes

Une **chaîne** (#1582) est une routine figée en trois cartes : **sources** (celles de « Les sources ») → **agent** (un
modèle, un prompt, sans outils par défaut) → **sortie** d'omac (un handler existant). Pas de graphe, de branche ni de
nœud de transformation.

- **Modèle** : des colonnes de `routines` (migration `098.sql`) : `chain`, `sources` (JSON, chaque entrée un nom :
  `gmail`, `calendar`, `asana`, `slack`, `webhook:NOM`, avec ses filtres éventuels ; `[]` = toutes les cartes du projet,
  sans les webhooks), `tools` (outils de lecture, coupés par défaut), `last_pass`/`last_pass_at` (l'état de chaque carte au
  dernier passage) ; `routine_runs.items` (les ids de `source_items` passés à l'agent) et `trace`. La sortie est
  `routines.handler` : `''` (la boîte), `triage` (À traiter et décisions), `proposals` (`{proposals: […]}`, chaque entrée
  passée à `propose()`). Le cron, `next_at`, le budget (`usage_blocked`), `routine_runs` et `after` sont ceux de toute
  routine ; une chaîne d'un dossier de projet porte `chain`, `sources` et `tools` dans l'en-tête de son fichier.
- **Une passe** (`packages/conversation/core/chain.ts`, `passChain`, appelée par `RoutineRunner.run` avant tout
  lancement) : lit les cartes de la chaîne (`readSources`, chacune de son curseur, son credential marqué utilisé par la
  routine), puis prend les éléments du tampon non encore pris (50 au plus, les plus anciens d'abord). **Sans élément
  neuf : ni run ni agent** (zéro token), seul `last_pass` est écrit et l'échéance avance. Avec : le run démarre, ses
  `items` notés ; `omac routine run` met les éléments dans le prompt (`routineBrief` → `itemsBrief`), lance `claude -p`
  avec `--tools ""`, sans connecteur ni MCP (`ROUTINE_NO_TOOLS`, `packages/conversation/lib/routine.sh`) ; le crochet
  `OMAC_HOOKS_ROUTINE_AGENT` reçoit un troisième argument `chain` (le bot n'y donne que le modèle du tri). `finishRun`
  prend les éléments (`takeItems`) **seulement** si le run et sa sortie ont réussi, sinon la passe suivante les redonne ;
  la trace dit ce que chaque carte a reçu et rendu (l'erreur sur la carte fautive).
- **Le tampon est celui du projet** : deux chaînes d'un projet sur la même source s'en partagent les éléments (le
  sondage et sa variante calme). Une carte qu'aucun métier ne déclare pour le projet, une chaîne la déclare elle-même
  (`registerSourceSpecs(…, { fallback: true })`, les filtres du produit gagnent).
- **Le tri sur la chaîne** : le sondage et sa variante calme sont des chaînes de toutes les cartes du projet, prompt
  `triage-chain.md` (les règles de verdict de `triage-poll.md`, sans la lecture), handler `triage` ; la migration convertit
  les routines `triage-poll.md`, `triageRoutines` sème des chaînes. L'enveloppe peut ne donner que `source`, `id` et le
  verdict : `readEnvelope` complète `last_id`, lien, sujet, auteur, `addressed` et instant depuis l'élément passé. La
  préparation (`triage-prepare`) reste une routine agent, lancée par `after`. Le contexte (échéances Asana, agenda à 7
  jours) n'est plus porté par l'enveloppe : la passe le relit (`refresh`, « Tri entrant »).
- **Cockpit** : Réglages › Routines (`packages/cockpit/web/src/RoutineChain.tsx`) : les trois cartes reliées (logos des
  sources → modèle → sortie), l'état du dernier passage, l'erreur de la carte fautive ; un clic ouvre le réglage de la
  carte dans un panneau latéral ; « Tester la chaîne » la lance et montre la trace ; une routine neuve part d'un modèle
  (Tri, Veille Slack, chaîne vide, agent seul).
- **Tests** : `packages/conversation/core/routineRunner.test.ts` (sources stubées et agent simulé : les décisions
  remplies, les éléments pris ; sans élément neuf, l'agent n'est pas lancé ; un agent en échec garde les éléments),
  `routines.test.ts` (validation, fichier de routine), `db.test.ts` (la migration du tri).

### Tri entrant

Le **tri entrant** (#1502, conception dans [TRIAGE.md](TRIAGE.md)) sonde Gmail, l'agenda, Asana et Slack sur une cadence et
garde chaque fil, événement ou tâche **une fois**, trié sur son **dernier message**. Le moteur est générique (brique
conversation) ; les sources, les outils et la cadence d'un projet viendront de son métier (issue 3 de TRIAGE-issues.md).

- **Le sondage** : une routine à handler `triage` (Haiku, prompt `packages/conversation/prompts/routines/triage-poll.md`,
  délai 300 s), qui ne fait que lire par les connecteurs claude.ai et rend une **enveloppe JSON** : les sources lues (leur
  curseur, leur erreur), les éléments (`id`, `last_id`, qui a écrit le dernier message, l'utilisateur en À ou en Cc, le
  verdict `ignore`/`inform`/`decide` et sa **confiance**, l'importance, l'échéance, un résumé d'une phrase, jamais le
  corps) et l'instantané `context` (échéances Asana à 14 jours, agenda à 7 jours).
- **`packages/conversation/core/triage.ts`**, seul écrivain de `triage_sources`, `triage_items`, `triage_context`
  (migration `089.sql`) : `triageBrief` ajoute au prompt, par source, son curseur, sa dernière erreur et les
  `(external_id, last_id)` déjà vus depuis, puis l'âge du contexte ; `ingest` valide l'enveloppe entière (zod) puis
  l'écrit dans une transaction : un élément neuf est inséré, un élément dont le `last_id` change est retrié (même
  ligne, `state` repasse `new`), un élément au même `last_id` n'est pas touché ; le contexte est remplacé quand
  l'enveloppe le porte ; les `ignore` et `inform` intouchés depuis 30 jours sont purgés.
- **Les curseurs** (aucun connecteur n'a de curseur incrémental) : Gmail, le jour `after:AAAA/MM/JJ`, avancé au jour où
  le sondage a commencé (les jours d'avant sont complets) ; agenda et Asana, le plus grand `updated` / `modified_at`
  vu (le curseur de l'enveloppe ou celui des éléments) ; Slack, le plus grand `ts` vu (un fil est son canal et son
  `thread_ts`, deux messages d'un fil dans une enveloppe font un élément, le dernier) ; jamais en arrière ni au-delà de maintenant. Une source en
  erreur garde son curseur et note son erreur ; les autres avancent.
- **La fin du run** : une enveloppe lisible ne pose aucun message ; un run en échec ou une enveloppe illisible lève
  une erreur que `finishRun` note sur le run et pose dans la boîte, sans rien avancer. `after` lance les routines à
  handler `triage-prepare` du projet quand il reste des éléments à préparer (`decide`, ou une confiance sous
  `OMAC_TRIAGE_CONFIDENCE`, 0,8 par défaut, lu dans `config.sh` à chaque fois, en `new` ou `failed`).
- **La préparation** (#1505) : une routine à handler `triage-prepare` (Sonnet, prompt
  `packages/conversation/prompts/routines/triage-prepare.md`, délai 900 s, rôle MCP `triage` donné par le handler,
  `omac mcp --role triage --root ROOT`). `prepareBrief` lui donne les éléments à préparer (les autres éléments du même
  fil, même objet hors `Re:`/`Fwd:`, et les propositions qui les couvrent), les `inform` neufs depuis son dernier run
  réussi en une ligne, les échéances et l'agenda, et la charge (`overload` : échéances dépassées, jours de plus de
  trois échéances sur quatre jours). Le rôle `triage` n'a que quatre outils : `triage_items`, `triage_settle` (le
  verdict `ignore`/`inform` sans carte), `propose` (le sien : `mail`, `asana`, `slack`, `external`, `manual` ou `task`, avec `item`, `importance`, `due`,
  `question`) et `lesson_propose`. Un élément réglé ou proposé passe `prepared` (une fois par dernier message) ; la
  proposition porte `item_id` (migration `091.sql`), et une nouvelle proposition sur le même élément remplace celle du même
  kind qui attend encore (état `replaced`) : un bug ou une demande de changement sur un projet de code de la liste reçoit
  une carte `task` et, si le client attend un retour, une carte `mail` d'accusé de réception à côté (#1674). Fin du run : réussi, les éléments restants passent `prepared` sans message ; en
  échec, `failed` (repris au run suivant) et l'erreur dans la boîte. Sur sa cadence (`wanted` du handler, nouveau
  crochet de `routines.ts` : `dueRoutines` passe au créneau suivant sans run), elle ne démarre que s'il y a des
  éléments à préparer, des `inform` neufs ou un contexte dont le corps a changé (`triage_context.changed`) depuis son
  dernier run réussi. À l'acceptation d'un `external`, le compagnon du projet l'exécute (`tellAgent`, proposition sans
  `path`). Le brief titre « stale » un contexte de plus d'un jour (`contextAge`), qui n'est alors ni montré ni compté
  dans la charge.
- **Le message d'un client, au compagnon de son projet** (#1885, § 8 bis de TRIAGE.md) : `itemProjects` (seule règle
  du projet d'un élément : ressources `gmail` (le label du client, que `readGmail` lit par `users/me/labels` et garde
  dans `source_items.labels` / `triage_items.labels`), `slack`, `asana` des projets déclarés) ; après chaque sondage,
  `routeItems` passe un élément à décider dont le projet est sûr, autre et avec compagnon, à l'état `handed`
  (`triage_items.handed_to`, `handed_at`, `delivered_at`, migration `117.sql`), ou le règle sur la carte de ce projet
  qui attend déjà sur ce fil, faite après son dernier message (`waitingCard`). La préparation confie un cas clair par `triage_hand` (`handItem`). La
  passe `handoffs` du serveur (`packages/code/core/triageHandoff.ts`, chaque minute) rend d'abord au tri les éléments
  restés sans réponse (`handBack`, `OMAC_TRIAGE_HANDOFF_HOURS`, 4 h depuis la remise, ou depuis le routage s'ils n'ont
  jamais été remis : état `back`, signalés dans À traiter, jamais préparés par le tri ; une réponse tardive du compagnon
  reste acceptée), puis remet à chaque compagnon un message par
  projet (`handoffsDue`, `handoffMessage` : prompt `triage-handoff`, chaque élément dans un bloc `<<<incoming`
  échappé par `packages/conversation/core/outsideText.ts`, que `share.ts` utilise aussi) par `sendFeedback`, puis
  `markDelivered` ; un compagnon qu'on ne peut prévenir est journalisé et sauté, ses éléments restent non remis (signalés
  « Jamais remis » au délai), les autres projets reçoivent les leurs. Le compagnon répond par `propose` avec `item` (`proposeHanded` : la carte à la racine du projet,
  `item_id`) ou `triage_settle` (`settleHanded`), sur ses seuls éléments. À traiter ne montre un élément confié
  (`handedEntry`, `Todo.tsx`) que resté sans réponse, ou réglé sans carte (#1984).
- **Le contexte rafraîchi** (#1885) : le crochet `refresh` d'un handler (`RoutineHandler.refresh`, appelé par
  `passChain` à chaque passage, éléments neufs ou non, son échec n'arrêtant rien) ; celui du tri (`refreshContext`)
  relit l'agenda à 7 jours (`readDayEvents`) et les échéances à 14 jours (`readDueTasks`) avec les credentials du
  projet, une fois que la copie a une heure.
- **Une carte de tâche depuis le tri** (#1602) : une demande de travail sur un dépôt suivi (un client signale un bug sur
  son site) devient une carte `task` (`packages/code/core/taskProposal.ts`), le projet visé dans `project`, la
  proposition restant sous la racine de l'Agence (son élément, son compagnon prévenu du lancement). `prepareBrief`
  liste les projets qu'elle peut nommer, `codeProjects` (projets déclarés ayant au moins un dépôt présent), seulement
  quand une brique a enregistré le type `task` ; `checkTask` refuse un projet sans dépôt.
- **Une demande confiée au compagnon d'un projet** (#1751) : une demande de travail hors code pour un projet qui a un
  compagnon (remplir les meta d'un site, lire une feuille Drive, un réglage) devient une carte `companion`
  (`packages/code/core/companionProposal.ts`) : `project` (sa racine, `label` à côté), `request` (la demande écrite pour
  ce compagnon, modifiable), `source`. La liste unique de ces projets est `companionProjects` (`triage.ts` : projets
  déclarés dont une ligne `tasks` porte `orchestrator = 1`) ; `prepareBrief` l'affiche quand le type est enregistré,
  `companionNamed` refuse tout autre projet. Acceptée, omac transmet la demande (prompt `companion-handoff`) au
  compagnon par `sendFeedback`, le chemin de `companion_tell` (file d'attente, réveil s'il dort), une fois (la réponse
  n'est prise qu'une fois), sous la marque `Request from the companion of X:` écrite par omac quel que soit le prompt.
  Dans le chat du destinataire, cette marque, comme `From the companion of X:` de `companion_tell` qui ne répond à
  aucune demande envoyée, ouvre un fil (#1877, `requestIn` de `launched.ts`, `Exchange.asked`). Le type est `quiet` (`ProposalKind.quiet`, lu par `quietAnswer`) : le compagnon qui l'a
  proposé n'a plus rien à faire. `manual` ne reste que pour ce qu'aucun compagnon ne peut faire.
- **Les préférences apprises** (#1509, § 6 de TRIAGE.md) : à chaque sondage (`finishPoll`), `learnPreferences` lit les
  réponses de l'utilisateur (`answersOf` : les propositions répondues jointes à leur élément, une acceptée puis
  exécutée comptant comme acceptée, et les éléments reclassés par lui) et cherche les signaux (`preferenceSignals`,
  pur) : trois réponses du même genre (`genreKey` : source, type, catégorie, interlocuteur, `counterpart` = le domaine
  de l'expéditeur, son adresse sur un domaine partagé) dans le même sens en 30 jours, sans acceptation telle quelle de
  ce genre entre-temps ; les refus comptent par genre, les modifications par champ, les reclassements par verdict
  donné. Une série de refus ou de reclassements propose aussitôt une leçon de portée `triage` à phrase gabarit
  (`signalLesson`, sans appel de modèle) ; une série de modifications d'un champ met ses trois diffs (`proposed` →
  `fields`) dans le brief de la préparation suivante (`after` et `wanted` la lancent pour ça), qui écrit la leçon par
  `lesson_propose` ; son run réussi les passe `briefed`. `triage_signals` (migration `093.sql`) garde chaque signal
  et les id des réponses qu'il a prises : une série déjà transformée ne repropose rien, et une leçon semblable déjà
  connue, même refusée, n'est pas reproposée (`proposeLesson`).
- **Chargé** par `routines.ts` (ses commandes) et `packages/cockpit/core/api.ts`, comme `rhythm.ts`.
- **Testé** : `triage.test.ts` (base en mémoire migrée, enveloppes anonymisées sous
  `packages/conversation/core/fixtures/triage/`, dont un fil clos à l'objet « Urgent » et un fil où l'utilisateur est
  en copie).

### Les réglages des projets

Un projet déclaré (nom, chemin du checkout principal, `{PROJECT_X ou OMAC_X:
valeur}`) est dans `omac.db` (`project_settings`, #1380), écrit par
`packages/base/core/projectSettings.ts` seul (CLI `node packages/base/core/projectSettings.ts STATE
save|set|remove|import|project`, appelée par `project_settings_call`) et projeté
dans `project-settings.tsv`, le seul fichier que le bash en lit
(`project_declared`, `project_setting`, `project_settings_apply` dans
`project_load`). La vue Projets est construite par `packages/base/core/projects.ts`. Un projet est un
dossier, avec ou sans dépôt (`omac project add`, colonne `repo`, `project_has_repo`) : sans dépôt, ses
sessions tournent dans `ROOT/.omac/sessions/<nom>/`, sans git ni brique `code` (« Un projet sans dépôt » de
PROJECTS.md, #1466). Ses ressources (dépôts, projet Asana, client, fichiers : `project_resources`, écrites
par `packages/base/core/projectResources.ts` seul) sont dites à ses agents (`project_resources_block`, prompt
`project-resources`) ; « Les ressources d'un projet » de PROJECTS.md, #1467. Réglages › Projets lit en direct, avec
les comptes connectés dans omac, les projets Asana et les labels Gmail à rattacher (#1915,
`packages/conversation/core/projectLookups.ts`, verbes `project-asana-search` et `project-gmail-labels` enregistrés
par la brique `code`) ; OMAP n'y est qu'une source en plus. Chacun de ses dépôts tourne (#1526) :
la projection donne ses lignes `@repo` (`project_repos`), `project_paths` liste chaque dépôt (genre `repo`) pour la
synchro, le tableau, les worktrees et la boucle, sous le libellé du projet, et `project_load` y applique les réglages
du projet puis ceux du dépôt ; « Plusieurs dépôts dans un projet » de PROJECTS.md. Dans un dossier de projet sans
dépôt, `ROOT/project.yml` fait foi pour les réglages et les ressources, la base sert d'index relu sur son empreinte
(`packages/base/core/projectFile.ts`, `project_files`, passe `projects` ; « Le `project.yml` d'un dossier de
projet » de PROJECTS.md, #1523). Le même dossier garde ses routines (`routines/<nom>.md`, qui font foi), ses
leçons acceptées (`lessons.md`), le carnet du compagnon (`notes.md`), son `AGENTS.md` (ajouté au brief de ses agents)
et la mémoire de ses agents (`memory/`) ; « Ce que garde encore un dossier de projet » de PROJECTS.md, #1524. Ce
dossier est un git qu'omac committe seul après chacune de ses écritures, jamais poussé, marqué `.git/omac-folder` pour
que `project_has_repo`/`hasRepo` restent faux (`packages/base/lib/projectgit.sh`, primitive `folder-commit`,
`packages/base/core/folderGit.ts` ; « Le git d'un dossier de projet » de PROJECTS.md, #1525). La clé d'un projet
reste son chemin : `omac project move OLD NEW [--repo RÔLE]` déplace le dossier et réécrit chaque ligne qui le nomme,
en une transaction après une copie de `omac.db` (`packages/base/core/projectMove.ts` pour les tables génériques et
les lignes d'état, `packages/code/core/repoMove.ts` pour celles du code et des workers, donné par
`OMAC_PROJECT_MOVE_MODULES`), puis les briques suivent par `OMAC_HOOKS_PROJECT_MOVE` ; « Déplacer un projet » de
PROJECTS.md, #1528. Un projet appartient à un workspace (`PROJECT_WORKSPACE`, table `workspaces` écrite par
`packages/base/core/workspaces.ts`) dont il hérite le compte Claude, le compte GitHub et la machine qu'il ne règle pas
lui-même, par la projection ; le cockpit ne montre que les projets du workspace choisi ([WORKSPACES.md](WORKSPACES.md),
#1679). Les anciens
`projects/*.sh` sont importés une fois (`project_settings_migrate`) puis rangés
dans `projects.migrated-DATE/`. Détail et liste des clés :
[PROJECTS.md](PROJECTS.md).

### Divers

- `keys/omac.keys` liste les touches d'omac pour un gestionnaire de fenêtres
  (`omac keys --bindings`) ; `keys/board.keys` celles du cockpit. Rien dans le
  dépôt ne dépend d'un gestionnaire de fenêtres.
- Lot de tâches : [BATCH.md](BATCH.md) ; session libre :
  [FREE-SESSION.md](FREE-SESSION.md) ; photos des fichiers et retour en arrière :
  `packages/code/lib/checkpoint.sh`, primitive `checkpoint-restore`.

## Tests et CI

On ne teste que ce qui est sensible (« Écrire un test » dans
[TESTING.md](TESTING.md)) : un bug sensible = un cas, ajouté de préférence à une
fixture existante. `tests/serve_test.py` vérifie, contre `node packages/cockpit/core/server.ts`,
l'authentification, le schéma de `/api/state` et des événements, et chaque verbe
HTTP du board ([VERBS.md](VERBS.md), « Contrats figés » dans TESTING.md).
`tests/run.sh` source le bash (`packages/*/lib/*.sh` dans l'ordre des briques, puis `doctor.sh`, `update.sh`, `uninstall.sh`) et `tests/run/*.sh` (le runner de chaque dossier
de fixtures) et passe chaque échantillon réel de `tests/fixtures/` (écrans,
transcripts, réponses de `gh`, tours d'agent) dans son parseur, puis compare au
`.expected` voisin ; `tests/run.sh FILTRE…` n'en lance qu'une partie. Un bug de lecture se corrige
avec son échantillon anonymisé, dont le `.expected` échoue sans le correctif
([tests/fixtures/README.md](../tests/fixtures/README.md)). La boucle se rejoue par
`tests/fixtures/loop/`, avec git, gh et les agents simulés.

Il n'y a plus de CI sur les PR (#1496 ; `release.yml` reste, l'ancienne CI est
rangée dans `.github/ci-full/`) : une PR sans workflow est fusionnée sans
attendre de check (`noCiWorkflow`, `packages/code/core/loop.ts`). Pendant une
tâche, l'agent ne lance que le test de son changement, et omac
`node tests/precheck.ts` avant de pousser. La suite entière tourne la nuit :
la passe `night` du scheduler (`packages/code/core/nightTests.ts`, toutes les
5 min) décide, à l'heure `OMAC_NIGHT_TESTS` (HH:MM, vide : jamais, fenêtre de
3 h), de lancer une fois par nuit la primitive `night-tests start`
(`packages/code/lib/nighttests.sh`) : `tests/night.sh` (`tests/run.sh --all`,
`node --test`, `tests/serve_test.py`) sur le `main`
d'origin, dans une copie à part (`night-tests/checkout` de l'état, `npm ci`
compris), en arrière-plan ; sa sortie dans `night-tests/NUIT.log`, son code
dans `NUIT.code`, ses durées dans `test-durations.tsv`. Une ligne par nuit dans
`night_tests` (`omac.db`, seul écrivain `nightTests.ts`). Rouge (ni 0, ni 125 :
la copie n'a pas pu se faire, ni perdue après 8 h sans code), `night-tests
report` ouvre une issue « Réparer les tests du JJ/MM » avec chaque échec et sa
sortie, ou réécrit celle de la nuit rouge précédente tant qu'elle est ouverte,
et la met en tête de la boucle du projet (`loop_put_first`) ; trois essais au
plus si GitHub refuse. Le panneau de ce serveur, dans Machines, dit une nuit
rouge (domaine `nightTests`, emplacement `serverNotes` d'`extend.tsx`). La recette
manuelle : « Recette manuelle » dans [TESTING.md](TESTING.md).
