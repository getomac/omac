# Environnements : omac s'adapte au projet, pas l'inverse

omac lit un projet tel qu'il est : ses process de dev, son compose, ses `.env`. Il attribue lui-même les
ports, isole la pile de chaque worktree et décrit tout cela dans un fichier versionné du dépôt,
`.omac.yml`, que l'utilisateur valide ; la détection propose ce fichier, une IA ne complète que ce
qu'elle n'a pas trouvé. Les workers : [WORKERS.md](WORKERS.md) ; la vue Projets : [PROJECTS.md](PROJECTS.md).

## 1. Résumé et vocabulaire

| Terme | Sens |
|---|---|
| Description | Le contenu de `.omac.yml` (§ 3), ou, sans fichier, celle qu'omac déduit des réglages du projet (§ 9.1). |
| Process | Une commande de dev qui tourne sur l'hôte depuis le worktree (un front, une API), avec **son** port. |
| Service | Un service du compose du projet, classé *partagé*, *par worktree* ou *données copiées* (§ 6). |
| Pile principale | Le projet compose du checkout principal, lancé une fois pour le projet (`project_docker_up`, `packages/code/lib/docker.sh`). |
| Pile du worktree | Le projet compose `<pile>-<slug>` d'un worktree : ses seuls services *par worktree*. |
| Slug | Le numéro d'issue de la branche, sinon la branche réduite à 24 caractères (`env_slug`, `packages/code/lib/environment.sh`). |

Trois principes :

1. **Rien n'est modifié dans le projet** : ni son code, ni l'intérieur de ses images (§ 7). omac agit
   par variables d'environnement, arguments de ligne de commande, surcharges compose écrites dans son
   dossier d'état, et `.env` **copiés** dans le worktree.
2. **omac attribue tous les ports** : un par process et un par port publié d'un service par worktree,
   tenus d'une exécution à l'autre, jamais « le suivant libre » (§ 5).
3. **Le standard avant le maison** : `devcontainer.json`, le compose (lu par `docker compose config`),
   les lockfiles, les workspaces, les scripts ; une règle maison n'existe que pour ce qu'aucun standard
   ne dit (le classement d'un service).

## 2. Les pièces

| Pièce | Rôle |
|---|---|
| `packages/code/core/environment.ts` | Seul lecteur de `.omac.yml` : schéma `zod`, gabarits, projection TSV pour le bash ; sans fichier, la description des réglages (`legacy`) |
| `packages/code/core/detect.ts` | La détection, pure (§ 4) ; échantillons dans `packages/code/core/fixtures/detect/` |
| `packages/code/core/envstack.ts`, `packages/code/lib/envstack.sh` | La pile d'un worktree : surcharge, refus du § 8.3, `.env` copiés, copie des bases, balayage |
| `packages/code/core/envtrust.ts` | L'empreinte du fichier validé (`env_validations`, projetée dans `env-validated.tsv`) |
| `packages/code/lib/environment.sh` | `env_file` (l'environnement gardé par omac, sinon le `.omac.yml`), `env_tsv` (sa projection, gardée tant que le fichier ne change pas), `omac env show\|detect\|run\|reset-db` |
| `docker_port_claim`, `docker_port_kept` (`packages/code/lib/docker.sh`) | L'unique allocateur de ports de `OMAC_PORT_RANGE`, gardés dans `STATE/ports/` |
| `project_docker_ports`, `compose_files_env`, `project_stack_name` (`packages/code/lib/docker.sh`) | La pile principale : ports publiés sur `127.0.0.1` et déplacés s'ils sont pris, fichiers compose, nom |
| `packages/code/lib/stack.sh` | La pile principale remise en route, sa base qui répond (`stack_ready` : `healthcheck`, puis un ping MySQL/MariaDB), la retenue de l'agent (`stack_gate`), la pression mémoire (`stack_room`), l'arrêt des piles hors travail (`stack_idle_tick`) |
| `project_copy_env` (`packages/code/lib/project.sh`), `worktree_front_env` (`packages/code/lib/worktree.sh`) | La copie des `.env*` non suivis, leur réécriture (§ 6.4) |
| `worktree_front_*` (`packages/code/lib/worktree.sh`), `project_dev_cmd` (`packages/code/lib/project.sh`) | Le port du front d'un worktree sans `.omac.yml` ; la commande de la fenêtre dev |
| `check_processes`, `check_environment` (`packages/code/lib/check.sh`) | `omac check` : une ligne par process, service, variable, binaire (§ 6.8) |
| `packages/code/core/frontRelay.ts`, `front_expose` (`packages/code/lib/front.sh`) | Le relais devant chaque front, son adresse sur le tailnet |
| `project_arrive` (`packages/code/lib/projectconf.sh`), `detectedSettings` (`packages/code/core/detect.ts`) | L'arrivée d'un projet : la détection gardée dans ses réglages, son compagnon qui propose l'audit (§ 4.4) |

## 3. Le fichier de description, `.omac.yml`

### 3.1 Pourquoi un fichier YAML

Le `.omac` (lignes `clé=valeur`, `dotomac_settings`) ne peut pas porter une liste de process ou de
services classés. `.omac.yml`, à la racine du dépôt, est lu par le Core seul (`yaml` et un schéma `zod`),
validé, puis projeté pour le bash en TSV (`omac env show --tsv`). Une clé inconnue est refusée ; une valeur
hors de son motif aussi, et `omac check` le dit : rien n'est lancé à moitié.

### 3.2 Le schéma

```yaml
version: 1                      # obligatoire
base: main                      # branche de base

processes:                      # ce qui tourne sur l'hôte
  <nom>:
    command: <commande>         # lancée depuis cwd, dans le worktree
    cwd: <chemin relatif>       # défaut : la racine
    port:                       # absent : process sans port (un watcher)
      env: PORT                 # la variable qui reçoit le port (défaut PORT)
      arg: "--port {port}"      # ajouté à la commande, si l'outil ne lit pas la variable
      main: 3000                # port du checkout principal, pour réécrire les .env copiés
    url_path: /                 # la page ouverte ; absent : process sans page (une API)
    ready: /health              # chemin HTTP qui répond quand le process est prêt (défaut url_path ou /)
    env: { CLE: valeur }        # variables en plus, avec les gabarits du § 3.4

compose:                        # absent : pas de pile
  files: [compose.yml]          # défaut : ceux de compose (COMPOSE_FILE, puis compose.yaml…)
  services:
    <service>:
      mode: shared | per-worktree | data-copy
      database:                 # data-copy seulement
        engine: mariadb | mysql | postgres
        name: "{env:WORDPRESS_DB_NAME}"   # la base source
        env: [WORDPRESS_DB_NAME]          # les variables qui portent son nom dans les .env copiés
      volumes: { <volume>: shared | own }  # per-worktree : défaut own
      env: { CLE: valeur }      # per-worktree : surcharge environment, gabarits du § 3.4
      memory: 768m              # per-worktree : mem_limit (défaut OMAC_STACK_MEMORY)
      cpus: 1                   # per-worktree : cpus

copy: [".env", ".env.local", "apps/*/.env"]   # non suivis, du checkout principal ; défaut .env*
setup: <commande>               # une fois par worktree, après l'installation
seed: <commande>                # une fois par worktree, quand il n'y a pas de base à copier
test: <commande>                # bouton Tester
precheck: <commande>            # contrôles rapides avant de pousser
system:                         # vérifiés par omac check sur chaque machine
  bins: [php, composer]
  libs: [libatomic.so.1]
  images_login: [ghcr.io]       # registres qui demandent docker login
```

Les commandes (`command`, `setup`, `seed`, `test`, `precheck`) tiennent sur une ligne de 300 caractères
au plus, enchaînées par `&&` seulement, sans `` ` ``, `$`, `;`, `|`, `<`, `>` ni `\` (`commandProblem`). Le § 8.3 dit quelle version du fichier omac
exécute.

### 3.3 Env distant

Pour un env autre que `local` (un script `dev:<env>` du `package.json`), omac lance la commande `dev` de la
description suivie de `:<env>` (`project_dev_cmd`), sans process éclatés et sans pile Docker : le front
tourne contre les données de cet environnement.

### 3.4 Gabarits

Les valeurs de `env` et `arg` acceptent des gabarits, remplacés par omac et rien d'autre :

| Gabarit | Valeur |
|---|---|
| `{port}` | Le port du process ou du service courant. |
| `{port:<nom>}` | Le port d'un autre process, ou le port publié d'un service par worktree. |
| `{url:<nom>}` | `http://127.0.0.1:{port:<nom>}`. |
| `{db:<service>}` | Le nom de la base du worktree sur ce service *données copiées*. |
| `{env:<VAR>}` | La valeur de `VAR` dans le `.env` du checkout principal (lue, jamais écrite). |
| `{slug}` | Le slug du worktree. |

### 3.5 Exemples

**Un front seul (Astro)**, sans compose. La détection remplit tout (§ 4) ; l'utilisateur n'a qu'à valider.

```yaml
version: 1
base: main
processes:
  web:
    command: npm run dev
    port: { env: PORT, arg: "--port {port}", main: 4321 }
    url_path: /
```

**Un monorepo** : turbo, un front Vite (TanStack), un front Astro, un WordPress headless en compose
(`db` MariaDB, `redis`, `wordpress`). Deux process, deux ports.

```yaml
version: 1
base: main
processes:
  webapp:
    command: pnpm --filter @shop/webapp run dev
    port: { env: PORT, arg: "--port {port} --strictPort", main: 3000 }
    url_path: /
    env: { WP_INTERNAL_URL: "{url:wordpress}", WORDPRESS_INTERNAL_URL: "{url:wordpress}" }
  astro:
    command: pnpm --filter @shop/webapp-astro run dev
    port: { env: PORT, arg: "--port {port}", main: 3001 }
    url_path: /
    env: { WP_INTERNAL_URL: "{url:wordpress}" }
compose:
  files: [docker-compose.dev.yml]
  services:
    db:
      mode: data-copy
      database: { engine: mariadb, name: "{env:WORDPRESS_DB_NAME}", env: [WORDPRESS_DB_NAME] }
    redis: { mode: shared }
    wordpress:
      mode: per-worktree
      volumes: { wp_data: shared }
      env:
        WORDPRESS_DB_NAME: "{db:db}"
        WP_HOME: "{url:wordpress}"
        WP_SITEURL: "{url:wordpress}"
        WORDPRESS_CONFIG_EXTRA: "define('WP_REDIS_PREFIX', '{slug}:');"
      memory: 768m
copy: [".env", "apps/*/.env"]
setup: pnpm --filter "./packages/*" run build
system: { images_login: [ghcr.io] }
```

Sans `.omac.yml`, la détection propose ce bloc `compose` (règle WordPress, § 6.5) ; un worktree n'a sa
propre pile qu'une fois le fichier écrit et validé.

**Une API Node avec Postgres et Redis en compose** :

```yaml
version: 1
base: main
processes:
  api:
    command: pnpm run dev
    port: { env: PORT, main: 4000 }
    ready: /health
compose:
  services:
    postgres:
      mode: data-copy
      database: { engine: postgres, name: app, env: [DATABASE_URL] }
    redis: { mode: shared }
    mailpit: { mode: shared }
copy: [".env"]
setup: pnpm run db:migrate
```

`DATABASE_URL=postgres://app:…@127.0.0.1:5432/app` dans le `.env` copié devient `…/app_<slug>` (§ 6.4) ;
le port ne change pas, le serveur est partagé.

**Laravel avec MySQL** :

```yaml
version: 1
base: main
processes:
  app:
    command: php artisan serve --host=127.0.0.1 --port={port}
    port: { env: SERVER_PORT, main: 8000 }
    url_path: /
  vite:
    command: npm run dev
    port: { arg: "--port {port} --strictPort", main: 5173 }
compose:
  services:
    mysql:
      mode: data-copy
      database: { engine: mysql, name: "{env:DB_DATABASE}", env: [DB_DATABASE] }
    redis: { mode: shared }
copy: [".env"]
setup: composer install && php artisan key:generate --force
system: { bins: [php, composer] }
```

Un Django s'écrit de même (`python manage.py runserver 127.0.0.1:{port}`, `port.env` absent,
`database.env: [DATABASE_URL]` ou `POSTGRES_DB`). `packages/code/core/environment.test.ts` vérifie que ces exemples sont
valides.

## 4. La détection

### 4.1 Où et comment

La détection est une **fonction pure du Core**, `packages/code/core/detect.ts`. Elle prend la liste des fichiers suivis
de la racine et d'un niveau de workspaces, le contenu des manifestes et le JSON de
`docker compose config --format json` (avec `--no-interpolate` quand le `.env` manque). Elle rend un
brouillon où chaque champ porte sa **source** (`devcontainer`, `compose`, `package.json`…) et sa
**confiance** (`sure`, `inferred`, `unknown`). Le Core ne lance ni git ni docker : la primitive `env-probe`
(`docs/PRIMITIVES.md`) rassemble ces entrées et les passe sur stdin (`omac env detect`). Sans Docker, la
détection lit le YAML du compose avec `yaml`, sans interpolation, et le dit (`inferred`).

Une tâche d'un projet sans front déclaré (`front_env=undeclared`, #1808) la propose d'elle-même : son bouton Front et
son onglet Navigateur ouvrent le brouillon à valider, et son rapport dit « environnement non déclaré » au lieu d'un
lien inventé par l'agent.

### 4.2 Les sources, dans l'ordre

| Ordre | Source | Ce qu'elle donne |
|---|---|---|
| 1 | `.devcontainer/devcontainer.json` (ou `.devcontainer.json`) | `dockerComposeFile` et `service` (le service de l'app : par worktree), `forwardPorts`, `postCreateCommand` (proposé en `setup`) |
| 2 | Le compose (`docker compose config`) | Les services, images, `build:`, ports, volumes, `depends_on`, `healthcheck`, les variables manquantes |
| 3 | Les lockfiles | Le gestionnaire et son installation : `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock(b)`, `composer.lock`, `uv.lock`, `poetry.lock`, `requirements*.txt`, `Gemfile.lock` |
| 4 | Les workspaces | `pnpm-workspace.yaml`, `workspaces` de `package.json`, `turbo.json`, `nx.json`, `lerna.json` : les paquets qui ont un script `dev` |
| 5 | Les scripts | `dev`, `start`, `serve` de `package.json` ; `artisan`, `manage.py`, `bin/rails`, `Procfile.dev` |
| 6 | Le `Makefile` | Une cible `dev`/`run`/`up`, seulement si rien d'autre n'a été trouvé (`inferred`) |

### 4.3 Le port d'un outil

Le programme lancé par un script se lit après les `VAR=valeur`, `cross-env`, `dotenv` (`worktree_dev_tool`).
Sa façon de recevoir un port :

| Outil | `port.env` | `port.arg` | Défaut (`main`) |
|---|---|---|---|
| Vite (`vite`, `vite dev`), Remix / React Router | — | `--port {port} --strictPort` | 5173 |
| TanStack Start (Vite) | — | `--port {port} --strictPort` | 3000 |
| Astro | — | `--port {port}` | 4321 |
| Next | `PORT` | `-p {port}` si le script a déjà un `-p` | 3000 |
| Nuxt | `PORT` (`NUXT_PORT`) | `--port {port}` | 3000 |
| Node (`node`, `tsx`, `nodemon`, Express, Fastify, Hono…) | `PORT` | — | `PORT` du `.env`, sinon inconnu |
| Laravel `artisan serve` | `SERVER_PORT` | `--port={port}` | 8000 |
| Django `runserver` | — | `127.0.0.1:{port}` | 8000 |
| Rails | `PORT` | `-p {port}` | 3000 |

Un `-p`/`--port` en dur dans le script est contourné : omac lance l'outil avec son propre `--port` (le
dernier l'emporte pour Vite, Next et Astro), sinon le champ est `unknown`. Un outil qui glisse sur un port
pris (Laravel, peut-être Astro et Nuxt) est rattrapé par `omac check`, qui dit KO quand le port écouté
n'est pas le sien.

### 4.4 Ce qu'elle remplit seule, ce qu'elle laisse

- **Seule (`sure`)** : le gestionnaire et l'installation ; les process d'un front seul et d'un monorepo
  dont chaque paquet `dev` lance un outil du tableau ; le classement des services d'images connues
  (§ 6.1) ; la règle WordPress ; `copy` ; `compose.files`.
- **Pour l'utilisateur (vue Projets)** : ce qui est `inferred`, par exemple un service construit
  localement (`build:`) qui n'est ni celui du devcontainer ni monté depuis le code, ou un `setup` repris
  d'un `postCreateCommand`. omac montre le brouillon et la source de chaque ligne.
- **Pour le compagnon, sur l'accord de l'utilisateur** : ce qui reste `unknown` (le port d'un serveur Node maison, la
  variable qui porte le nom de la base, un `seed`). À l'arrivée d'un projet (#1388, `project_arrive`), la détection seule
  tourne, sans modèle ni écriture dans le dépôt : ce qu'elle trouve (`detectedSettings`) va dans les réglages du projet
  qui n'ont pas encore de valeur, et le compagnon du projet démarre aussitôt, son premier message disant ce qu'omac a
  détecté et proposant l'audit. Sur le oui de l'utilisateur, il lit la page `audit.md` de son skill `omac-companion`, lit
  le code **sans rien changer**, et présente dans le chat les réglages qu'il changerait et les **freins réels au
  parallélisme** :
  - un chemin absolu vers le checkout ;
  - un port codé en dur que ni variable ni argument ne change ;
  - un `container_name` fixe dans le compose, qui empêche deux projets compose ;
  - un service partagé qui appelle un service par worktree par son nom (§ 6.3).

  Il n'écrit l'issue ou ne règle les réglages qu'avec l'accord de l'utilisateur.

## 5. Les ports

### 5.1 Attribution

Chaque process qui a un `port`, et chaque port publié d'un service par worktree, reçoit un port de
`OMAC_PORT_RANGE` par `docker_port_claim`. La clé est `front-<chemin>.<process>.dev` pour un process,
`<pile>-<slug>.<service>.<cible>` pour un service. Le port est gardé d'une exécution à l'autre (le
navigateur, les `.env` et les cookies ne bougent pas) et libéré à la suppression du worktree
(`docker_ports_release`). Le checkout principal garde ses propres ports.

Une réservation à la fois sur la machine (le verrou du dossier `ports/`) : deux Start simultanés
n'ont jamais le même port. Un port est pris s'il est gardé pour un autre, publié par un conteneur, ou
écouté sur `127.0.0.1` **ou** `::1` (un Vite sur `::1` seul, sous macOS). Un port neuf n'est jamais le
port du relais (+ 20000) ni de l'adresse tailnet (+ 10000) d'un autre front, celui du checkout
principal compris, et son propre port de relais est libre (`docker_port_fresh`) : sinon le relais
n'écouterait pas, ou Vite refuserait le port (#413), et le tailnet aurait une 502.
`tests/fixtures/ports/` le rejoue.

### 5.2 Un port par process, tenu strictement

Un `turbo run dev` lance plusieurs serveurs avec le même environnement : un seul `PORT` ne peut pas en
servir deux, et l'un glisserait sur « le port suivant », peut-être celui d'un autre service.

- La détection **éclate** les workspaces : un process par paquet qui a un script `dev`, lancé par le
  gestionnaire du dépôt (`pnpm --filter <paquet> run dev`, `npm run dev -w <paquet>`,
  `yarn workspace <paquet> run dev`, `bun --filter`), la même commande que turbo lance. Un
  `dependsOn: ["^build"]` de turbo est proposé en `setup`.
- Les process tournent ensemble dans le volet de la fenêtre dev (`omac env run`, que `project_dev_cmd`
  donne à la session), chaque ligne préfixée par le nom du process, chacun avec son journal
  (`dev-logs/<tâche>.<process>.log`). Le process principal (le premier qui a une page) garde la clé
  `front` : le cockpit, le relais et le tailnet le suivent.
- Chacun reçoit son port par `port.env` **et** `port.arg` quand l'outil en a un ; Vite reçoit
  `--strictPort` et échoue au lieu de glisser, avec ou sans `.omac.yml` (`worktree_front_port_args`).
  L'aperçu d'omac (`omac serve --dev`) écoute sur le port du worktree (`PORT`), strictement, au lieu du
  premier libre depuis 3000, qui pouvait être celui du front du checkout principal.
- `omac check` dit KO quand un process écoute ailleurs que sur son port, ou qu'un autre process tient ce
  port (`check_port_rival`, `check_processes`).

### 5.3 Adresse

L'adresse reste `http://127.0.0.1:<port>` (ou `localhost`), la même pour le navigateur et pour Node, avec
le relais (`packages/code/core/frontRelay.ts`) et le tailnet (`front_expose`) devant les process qui ont un `url_path`.
Le tailnet va toujours au relais, qui rend une page qui se recharge seule tant que le process ne répond
pas ; `omac check` dit le premier maillon qui ne répond pas (`front_hops`, [ARCHITECTURE.md](ARCHITECTURE.md)).
Pas de noms `<branche>.<projet>.localhost` : Node et glibc ne résolvent pas toujours `*.localhost`, et un
nom d'hôte nouveau se heurte aux `allowedHosts` de Vite.

## 6. L'isolation des piles

### 6.1 Classement des services

| Mode | Quand la détection le propose | Ce qu'omac en fait pour un worktree |
|---|---|---|
| `shared` | Images `redis`, `valkey`, `memcached`, `mailpit`, `mailhog`, `minio`, `elasticsearch`, `opensearch`, `meilisearch`, `rabbitmq` ; tout service sans `build:` ni code monté qui n'est pas une base | Rien : le worktree se sert du service de la pile principale (même port sur l'hôte, même nom sur le réseau) |
| `data-copy` | Images `mysql`, `mariadb`, `postgres` (et `postgis/*`, `pgvector/*`) | Le serveur reste celui de la pile principale ; le worktree y a **sa base**, copiée une fois (§ 6.6) |
| `per-worktree` | Le service du devcontainer ; un service avec `build:` ; un service qui monte le code du dépôt (`./…`) ; `wordpress` sur `db` (§ 6.5) | Relancé dans la pile du worktree, sur ses ports, avec ses variables (§ 6.2) |

Un projet sans compose n'a que ses process.

### 6.2 Nommage, réseaux, volumes

- **Projet compose** : `<pile>-<slug>`, en minuscules (`envstack_project`). Les labels compose des
  conteneurs servent au nettoyage (§ 6.7).
- **Surcharge** : `STATE/env/<pile>-<slug>.yml`, écrite par `packages/code/core/envstack.ts` à chaque démarrage. Pour
  chaque service par worktree :
  - `depends_on: !reset {}`, `restart: "no"` ;
  - `ports: !override`, un port attribué par port publié, toujours sur `127.0.0.1` ;
  - `environment` complété par `env` (gabarits résolus) ;
  - `mem_limit` et `cpus` ;
  - ses volumes nommés : `shared` les déclare `external` avec le nom de la pile principale, `own` les
    laisse au projet du worktree (vides au départ, supprimés avec lui).

  Seuls les services par worktree démarrent : `up -d --no-deps <services par worktree>`.
- **Réseau** : le réseau `default` de la pile du worktree est celui de la pile principale, déclaré
  `external`. Un service par worktree joint donc `db` et `redis` par leur nom. Un projet qui définit ses
  propres réseaux est accepté si chacun existe dans la pile principale ; sinon la détection marque le
  service `unknown`.

### 6.3 La limite du réseau partagé

Sur le réseau partagé, le nom d'un service par worktree (`wordpress`) désigne **tous** ses conteneurs, le
principal comme ceux des worktrees, et Docker répond en tourniquet. Un service **partagé** ne doit donc
jamais appeler un service par worktree par son nom. La détection le repère quand une variable d'un service
partagé contient ce nom, et c'est un frein que l'audit signale (§ 4.4). Les process de l'hôte passent par
`127.0.0.1:<port>` et ne sont pas concernés.

### 6.4 Les `.env` copiés

omac ne réécrit que les `.env` **copiés** dans le worktree (ceux de `copy`), jamais ceux du checkout
principal, en une passe sur une table de remplacement :

- `localhost|127.0.0.1:<port principal>` → `<port du worktree>`, pour chaque process (`port.main`) et chaque
  port publié d'un service par worktree ;
- les noms de base listés dans `database.env` : `VAR=<base>` devient `VAR=<base>_<slug>`, et le chemin d'une
  URL (`DATABASE_URL=…/<base>`) devient `…/<base>_<slug>` ;
- `PORT=<port principal>` → le port du process.

La réécriture se refait quand un port change.

### 6.5 La règle WordPress

Quand le compose a `wordpress` (avec `WORDPRESS_DB_NAME`) sur une base, la détection propose la
description du § 3.5 :

- `wordpress` par worktree, avec `wp_data` partagé et `WORDPRESS_DB_NAME`, `WP_HOME`, `WP_SITEURL` et
  `WORDPRESS_CONFIG_EXTRA` (le préfixe Redis) ;
- `db` en données copiées sur `WORDPRESS_DB_NAME` ;
- les autres services partagés ;
- pour chaque process, `WP_INTERNAL_URL` et `WORDPRESS_INTERNAL_URL` à `{url:wordpress}`.

Des worktrees qui partagent le WordPress principal : `wordpress: { mode: shared }`. C'est le seul chemin
d'un WordPress par worktree ; l'ancien code dédié est décrit dans `docs/LEGACY.md`.

### 6.6 La copie des bases

- **Où** : sur le serveur de la pile principale, une base de plus, `<base>_<slug>`, plutôt qu'un conteneur
  de base par worktree (un MariaDB coûte 200 à 400 Mo, une base presque rien).
- **Comment** : par `docker exec` dans le conteneur, avec ses outils et son mot de passe root pris dans son
  environnement. Le script passe sur stdin, jamais en argument (`envstack_clone`, scripts `OMAC_MY_DB_SH` et
  `OMAC_PG_DB_SH` de `packages/code/lib/envstack.sh`) :
  - MySQL/MariaDB : `CREATE DATABASE`, `GRANT` à l'utilisateur de l'app, puis
    `mysqldump --single-transaction --routines --triggers --events | mysql` ;
  - Postgres : `CREATE DATABASE <base>_<slug> TEMPLATE <base> OWNER <utilisateur>`, rapide ; s'il échoue
    (la source a des connexions ouvertes), `pg_dump | psql`.
- **Quand** : une fois, au premier démarrage de la pile du worktree. Une base qui existe est gardée (code
  3). `omac env reset-db` la supprime et la recopie.
- **Taille** : omac mesure la base avant de la copier (`information_schema` ou `pg_database_size`). Au-delà
  de `DB_CLONE_MAX_MB` (2048 Mo), il crée une base vide et lance `seed`.
- **Sans base à copier** (pile principale vide, worker neuf) : `seed` s'il est décrit (`envstack_seed`),
  sinon la base reste vide.

### 6.7 Mémoire et nettoyage

- **Mémoire** : chaque service par worktree a un `mem_limit` (`OMAC_STACK_MEMORY`). `stack_gate` et
  `stack_room` (`packages/code/lib/stack.sh`) retiennent un démarrage sous pression mémoire et comptent les piles des
  autres worktrees allumées (`OMAC_MAX_STACKS`). `stack_idle_tick` arrête une pile de worktree hors
  travail depuis 1800 s.
- **Nettoyage** : à la suppression du worktree, `docker compose -p <pile>-<slug> down -v`, qui ne supprime
  que les volumes du projet du worktree (un volume `external` jamais), puis les bases `<base>_<slug>` et les
  ports. `envstack_sweep` (passe de `omac watch`) retire les projets `<pile>-*` et les bases `<base>_*` dont
  le worktree n'existe plus.

### 6.8 La santé visible

`omac check` (`check_environment`, `check_processes`, `packages/code/lib/check.sh`) donne une ligne par élément, avec sa
cause et sa correction :

- **process** : en écoute sur son port ou non, le port tenu par un autre, la fin de son journal ;
- **service** : en marche ou non, son `healthcheck`, le journal de la pile ;
- **variable manquante** : relevée dans les avertissements de `docker compose config`, avec le `.env` qui
  devrait la porter ;
- **`system`** : binaire absent (`command -v`), librairie absente (`ldconfig -p` sous Linux), registre sans
  `docker login`.

La carte reprend ces lignes. Sur un worker, elles remontent au Core en fait `check` ([WORKERS.md](WORKERS.md)).

## 7. Ce qu'omac change dans une image

**omac ne change rien à l'intérieur d'une image** : il ne monte jamais un fichier ni un dossier par-dessus
un chemin de l'image et ne remplace ni l'entrypoint ni la commande (une image qui réécrit au démarrage un
fichier monté en lecture seule s'arrête). Ce qu'il s'autorise, par la surcharge compose :

| Autorisé | Pour quoi |
|---|---|
| `environment` | URL, nom de base, préfixes (§ 3.4) |
| `ports` (sur 127.0.0.1) | Les ports attribués |
| `mem_limit`, `cpus` | Borner un worktree |
| `restart: "no"`, `depends_on: !reset` | Ne démarrer que le service du worktree |
| `networks` et `volumes` en `external` | Joindre la pile principale |

`mem_limit` borne la mémoire : un Apache à court refuse des connexions au lieu de faire tomber la machine.
Une image qui veut moins de workers les règle elle-même par variable.

## 8. Les risques

### 8.1 Secrets

- `copy` ne prend que des fichiers **non suivis** du checkout principal (`git ls-files`), et jamais
  `.env.production*`, `.env.prod*`, `*.pem` ni `*.key`, même si un glob les attrape. Cette exclusion est en
  dur.
- Les valeurs des `.env` ne passent ni en argument (`ps`), ni dans `omac.db`, ni dans un ordre de worker.
  La copie de base lit le mot de passe root dans l'environnement du conteneur.
- La détection ne lit dans un `.env` que les **noms** de variables et les ports : le brouillon ne contient
  jamais une valeur, et `{env:VAR}` n'est résolu qu'au lancement.

### 8.2 Ports

Tout port qu'omac publie l'est sur `127.0.0.1`. Quand omac lance la pile principale, sa surcharge
(`project_docker_ports`) ajoute `host_ip: 127.0.0.1` aux ports publiés sans adresse : sur un VPS, un
`"3306:3306"` du projet n'est pas exposé sur Internet.

### 8.3 Ce qu'omac lance pour l'utilisateur

- Commandes compose : `config`, `ps`, `up -d --no-deps <services par worktree>` et `down -v` sur
  `<pile>-<slug>`, `up -d` de la pile principale, `exec` dans le conteneur de base pour la copie. Rien
  d'autre.
- Avant `up`, le JSON de `config` est vérifié pour chaque service par worktree (`packages/code/core/envstack.ts`) : omac
  refuse `privileged`, `network_mode: host`, `pid: host`, un montage du socket Docker, et un montage hors
  du worktree et du checkout principal.
- **Les commandes du fichier viennent du dépôt** : une branche ou un pull peut changer `setup`. omac
  n'exécute donc que la version de `.omac.yml` **validée** par l'utilisateur dans la vue Projets : son
  empreinte est gardée dans `omac.db` (`packages/code/core/envtrust.ts`, `env_validated_sha`) et `env_tsv` ne rend
  rien pour un autre fichier. Modifié depuis, le fichier montre son diff et les commandes changées, et
  attend l'accord. L'agent reste soumis au Supervisor.

## 9. Sans fichier, et sur un worker

### 9.1 Les projets sans `.omac.yml`, et l'environnement gardé par omac

- **Gardé par omac** (#1809) : le même schéma que `.omac.yml` (même lecteur, mêmes gabarits), stocké dans
  `omac.db` (`env_kept`, `packages/code/core/envtrust.ts`) et jamais écrit dans le dépôt : rien de visible chez le
  client. Posé par l'utilisateur dans la vue Projets (« Garder dans omac », le brouillon de la détection ou le
  contenu du `.omac.yml` prérempli, vérifié par zod) ; le compagnon le propose par une carte, ne le pose pas.
  Le Core le projette en `env-kept/SHA.yml` et en ligne `omac` de `env-validated.tsv` ; `env_file` le lit à la place
  du `.omac.yml`, que tous les lecteurs (process, pile, `check`, `env run`) suivent.

- **Sans `.omac.yml`**, la description est celle des réglages du projet (`PROJECT_DEV`, `PROJECT_DOCKER`,
  `PROJECT_URL_PATH`, `PROJECT_WORKTREE_SETUP`, `PROJECT_TEST`, `PROJECT_PRECHECK`, puis les clés de
  `.omac`), que `node packages/code/core/environment.ts legacy` met en forme (`omac env show`).
- **Priorité**, décidée par le Core (`effectiveSource`) : environnement gardé par omac > `.omac.yml` validé >
  réglages du projet (`packages/base/core/projectSettings.ts`) > `.omac` > les défauts. `project_load` applique
  l'environnement (`env_apply`) après les réglages, clé par clé : un réglage qu'il ne donne pas reste lu. Un réglage
  qui contredit le fichier (`env_conflicts`) est signalé « à retirer » dans la vue Projets. `omac env show`
  dit d'où vient l'environnement (omac, dépôt, réglages).
- La vue Projets (`packages/code/web/src/ProjectEnvironment.tsx`, `GET /api/environment`) montre le brouillon de la
  détection et le propose en pull request (`env-propose`, branche `omac-env` bâtie depuis la base). omac
  n'écrit jamais dans le dépôt de son propre chef. Détail : [PROJECTS.md](PROJECTS.md).

### 9.2 Ce qui change pour un worker

- Le fichier est **dans le dépôt** : le worker le lit dans son clone ; l'empreinte validée lui vient du VPS
  avec la tâche (`PROJECT_ENV_SHA`). Un environnement **gardé par omac** lui vient en texte (`PROJECT_ENV_KEPT`),
  écrit dans son état pour la tâche seule (`PROJECT_ENV_FILE`), jamais dans le clone. Les réglages d'environnement du projet lui viennent aussi du VPS
  ([WORKERS.md](WORKERS.md) § 5).
- Les ports sont attribués par le worker, dans son `OMAC_PORT_RANGE` : un port n'a de sens que sur sa
  machine. Le relais et le tailnet suivent la liste des ports des process.
- Les `.env` copiés viennent du checkout du VPS, pour la tâche seule, avec les exclusions du § 8.1
  ([WORKERS.md](WORKERS.md) § 5).
- Une base `data-copy` vient de la pile principale **du worker** ; vide, c'est `seed`. Pas de copie depuis
  le VPS.
- `system` et le reste de `omac check` sont vérifiés sur le worker et remontent au Core en fait `check`.

## 10. L'environnement prouvé (#2059)

`omac check` dit si l'environnement d'un worktree répond **maintenant** : « no dev server answers » veut souvent dire
« jamais lancé ». Pour savoir si un projet démarre vraiment pour un agent, omac fait un **essai** : la branche de base,
de zéro, sur la machine des tâches.

### 10.1 L'essai

La primitive `env-prove` (`packages/code/lib/envproof.sh`) pose une copie jetable (`git worktree add --detach`) sous
`STATE/env-proof/`, jamais sous `~/.omac/worktrees/` : ce n'est pas une tâche. Elle y fait ce que fait un démarrage de
tâche : les réglages et les `.env` du Core, la copie des bases `data-copy` et les `.env` pointés dessus **avant**
`omac deps` (qui lance `setup`, donc les migrations), puis `omac check --fix`. Elle demande la page du projet
(`url_path`) en suivant ses redirections, puis la capture (`proof_capture`), arrête et supprime tout, même coupée ; ce
qu'un essai interrompu a laissé part au suivant. La pile principale du clone reste allumée, comme après une tâche.

- **Prêt** : la réponse finale et le contenu décident : 2xx, une page qui n'est ni vide ni l'écran d'erreur de Vite
  (`pageLook.ts`). **Une page lente n'est pas une page en panne** : le premier appel HTTP la fait compiler, la capture a
  ensuite 240 s (ou ce qui reste des 20 minutes) ; ratée ou trop longue, elle laisse « prêt », avec « Capture non
  obtenue » et la raison. Une page de
  connexion compte : la capture le montre. Une erreur affichée avec un code 200 ne se voit que sur la capture.
- **À réparer** : la première chose qui manque, dans l'ordre où elles dépendent l'une de l'autre (registre npm refusé,
  installation, `setup`, Docker, variable, service, front, page), avec une phrase et une action (`envproof.why.*`,
  `envproof.fix.*` d'`i18n/`).
- **Après l'installation, `KO deps` n'est plus une raison** : l'essai ne va plus loin que si elle a réussi ; ce que la commande
  de démarrage fait ensuite aux dépendances ne compte que par le site, qui répond ou non (#2077).
- **Un `.omac.yml` non validé** (ou modifié depuis) est ignoré par l'essai comme par une tâche : la carte d'un échec le dit et mène
  à la validation (`repoFileIgnored`, `packages/code/core/envtrust.ts`), jusqu'à ce qu'il soit validé.
- Un paquet déjà dans le cache du gestionnaire s'installe sans jeton : « prêt » veut dire « démarre sur cette machine »,
  pas « le jeton est valide ».

**Aucune ligne de journal ne quitte la machine.** Le résultat n'a que des champs fermés (`envProof.ts`, vérifiés aussi à
l'arrivée). Un registre qui refuse (401, 403) est lu sur place (`installFailure.ts` : pnpm, npm, yarn, bun) : son hôte, le
code et le paquet, jamais l'URL entière ni les réglages d'authentification que pnpm imprime.

### 10.2 Où et quand

- **Où** : le `PROJECT_WORKER` du projet, sinon les workers qui ont eu une de ses tâches depuis 14 jours, sinon le worker le
  plus libre. Jamais la machine du Core dès qu'il y a un worker ; sans aucun worker, cette machine, à la demande seulement.
- **À la demande** : « Essayer maintenant » (Réglages du projet › Environnement, ou Dépôts › Dev).
- **Tout seul** (passe `env-proof`, toutes les 5 minutes), pour un projet qui a eu une tâche depuis 14 jours : jamais essayé,
  environnement changé, ou en échec depuis plus d'un jour ; une fois par jour au plus, un seul essai à la fois, sur un worker
  qui a de la place.
- **Jamais tout seul quand `setup` peut écrire dans des données partagées** (`sharedData.ts`) : l'essai reste possible à la
  demande, et l'écran dit quelle base. Sans `setup`, rien ne change. Avec, sont vus comme partagés, par le nom du service ou
  de la variable, jamais par une valeur :
  - un service de base du compose (Postgres, MySQL, MariaDB, Mongo…) en mode `shared`, absent de la description, ou `per-worktree`
    sur un volume `shared` ;
  - une adresse de base dans un `.env` (`DATABASE_URL`, `DB_HOST`, une URL `postgres://`…, Supabase, Turso…) hors de la
    machine, ou sur la machine sans être une copie ;
  - une base `data-copy` dont aucune variable n'est réécrite vers la copie (`database.env` absent, autre nom de base, ou
    `.env` suivi par git) ;
  - le doute : une adresse illisible, un service inconnu qui garde des données, un `setup` qui migre (`prisma`, `migrate`,
    `artisan`…, même derrière un script de `package.json`) sans base visible.

  Limite : une base que seul le code désigne, avec un `setup` dont les commandes ne le laissent pas voir, n'est pas vue.
- **Ancienne** : l'environnement a changé depuis (`key` d'`env-prove-brief` : réglages, lockfiles de la base, nom, taille et
  date des `.env`), ou la preuve a plus de 14 jours. Un commit de la base seul ne la périme pas.
- **Coût** : 20 minutes au plus (25 sans réponse : perdu), la mémoire d'un front et d'un Chrome, les `node_modules` d'un
  worktree le temps de l'essai. Une machine à court de mémoire ou hors ligne garde la dernière preuve et le dit.

### 10.3 L'état et ceux qui le lisent

`env_proofs` (`omac.db`) a une ligne par dépôt et par machine, écrite par `packages/code/core/envProof.ts` seul ;
`envProofRun.ts` lance et reçoit. La capture est dans `STATE/env-proof/shots/`. Lisent cet état, qui n'arrête rien :

- la page du projet et ses réglages (`EnvironmentProof.tsx`, `GET /api/environment/proof`) ;
- la consigne de l'agent (`env_proof_block`, `prompts/environment-{ready,broken,unproved}.md`), pour la machine où il démarre :
  ne pas chercher à nouveau une panne connue, ne pas monter son propre serveur de démonstration ;
- la carte de fusion (`unseenPage.ts`) : une ligne quand la tâche a changé l'interface, qu'aucune capture n'existe et que son
  front n'a pas répondu, avec la raison. Rien quand un de ces faits n'est pas connu. Limite : la capture d'un serveur de
  démonstration aux données fictives, monté par l'agent, n'est pas la page du projet, mais omac ne sait pas la distinguer :
  un PNG joint par l'agent ne dit pas de quelle adresse il vient. Elle fait donc taire la ligne.
