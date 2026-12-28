# Le cockpit d'omac

Le cockpit (`packages/cockpit/web/src/` et les vues de code, `packages/code/web/src/`, servi par `omac serve`) est la seule interface d'omac, sur le bureau, la tablette et le
téléphone. Ce document dit ce qu'il montre, les décisions qu'il prend et pourquoi, et où l'étendre. L'état sur lequel
il décide est dans `omac.db` ([TRANSITIONS.md](TRANSITIONS.md)) ; ses routes sont celles de `packages/cockpit/core/api.ts`
([ARCHITECTURE.md](ARCHITECTURE.md)) ; ses couleurs et composants, [DESIGN.md](DESIGN.md) ; ses touches,
[KEYBINDINGS.md](KEYBINDINGS.md). Une fonction retirée est dans `docs/LEGACY.md`.

## Principes

- **L'unité est la tâche**, dans un pipeline. Le projet n'est qu'un filtre ; tous les projets sont montrés à la fois,
  une puce projet par carte.
- **Déclencher, arbitrer et dialoguer** se font dans le cockpit : la conversation avec l'agent est lue dans son
  transcript, ce qu'on lui envoie passe par son pont stream (« Claude en stream-json »). tmux ne fait que porter
  l'agent, son front et son back.
- **Rien ne démarre tout seul** sans un choix de l'utilisateur : une limite avertit sans bloquer, une file propose,
  la boucle et l'autopilote ne font que ce qu'on leur a demandé.
- **Une règle, un seul endroit** : ce qu'un écran montre d'une tâche vient d'une fonction pure testée
  (`taskState`, `delivery.ts`, `batch.ts`…), qui reprend la décision du Core pour qu'un bouton montré ne soit jamais
  refusé.

## Modèle

- **Tâche = un worktree** hors du checkout principal. L'issue vient de la branche `<n>-…`, l'agent de sa session tmux
  `<projet>-<n>`, la PR de la branche. Un worktree sans issue reste une tâche. La session tmux a la fenêtre `ia`
  (l'agent) et `dev` (le front) quand le projet en a un.
- **Le checkout principal** est une tâche tant qu'un agent y tourne (`main=1`) : c'est le compagnon du projet
  (`orchestrator=1`), étape *Sur main* au repos, jamais livré ni nettoyé, hors `OMAC_MAX_AGENTS`.
- **Étapes** (colonne `stage`, décidée par `taskStage` dans `packages/code/core/observe.ts`, [TRANSITIONS.md](TRANSITIONS.md)) :
  1. **À toi** : un Start retenu (`held`), une question, une permission ou un
     plan (`blocked`), un agent arrêté sans rien qui tourne encore pour lui, ou une PR que toi seul débloques. Un
     conflit ou une CI rouge partent d'abord à l'agent de la tâche (`watch_prs`, `packages/code/lib/watch.sh` ; démarré s'il n'y
     en a pas), deux fois au plus pour la CI, jamais à un agent bloqué ni à une tâche de la boucle ;
     `OMAC_AUTO_FIX_CONFLICTS=0` et `OMAC_AUTO_FIX_CI=0` les gardent à toi.
  2. **En cours** : l'agent travaille, ou la tâche démarre (`held=starting`, puis `started` jusqu'à ce que la passe
     lise l'agent : ses premières commandes ne la mettent jamais *À toi*).
  3. **En review** : une PR ouverte. *Merger* n'y est pas offert, `pr-merge` le refuserait (`canMerge`,
     `packages/code/core/merge.ts`).
  4. **Prêt à merger** : CI verte ou non requise, approuvée, sans conflit.
  5. **À nettoyer** : PR mergée ou fermée, worktree encore là. Une tâche **mergée se nettoie seule** (#2046, « Après la
     fusion » de [ARCHITECTURE.md](ARCHITECTURE.md)) dès que son agent est au repos et qu'aucun message ne l'attend. Un
     worktree qui garde quelque chose reste là : la page de la tâche dit pourquoi en une ligne au-dessus du champ
     (`kept`, `KeptLine.tsx`), avec *Nettoyer* et, pour des changements non commités ou un nettoyage en échec, *Jeter les
     changements* (`clean … force`). Ni carte ni notification. Ouverte pendant son nettoyage, la page passe à son bilan.
  6. **Sur main** : le compagnon au repos.
  7. **De côté** (#911) : *Mettre de côté* (verbe `park`, `packages/code/core/parked.ts`) note la tâche, passe sa PR en brouillon,
     arrête son agent et sort l'issue de *Next* ; worktree, branche et PR restent. Elle n'est ni *À toi*, ni comptée
     dans « N t'attendent » ni dans `OMAC_MAX_AGENTS`, ni relancée par la boucle, la CI ou les conflits
     (`remoteFixes` saute aussi une tâche de worker retenue). C'est la **pause** d'une tâche (#1184) : une demande de
     livraison écrite à l'arrêt de son agent est prise sans être livrée (`takeDeliveryRequests`, `packages/code/core/deliver.ts`).
     *Reprendre* (`unpark`) remet la PR prête et donne à l'agent ce qu'elle demande. Une PR mergée ou fermée la sort
     d'elle-même.
- **Il n'y a pas d'étape « À livrer »** : quand l'agent s'arrête avec du travail, omac livre (« La livraison et la reprise » de
  [ARCHITECTURE.md](ARCHITECTURE.md), verbe `deliver`). Un refus (hook, `.env`, contrat modifié, liste de travail
  inachevée, test échoué, push refusé) laisse la carte « Non livré : … » avec sa raison, sans question ni *Needs you* ;
  son panneau offre *Renvoyer à l'agent*, *Réessayer la livraison* (`deliver`) et *Ignorer* (`dismiss`). *Ship* et
  *Draft* restent en secours dans le menu de la carte.
- **L'état d'une tâche, un seul pour tous les écrans** (#1358, #1708) : le Core décide, pour chaque tâche, si elle
  t'attend et sur quoi, son couloir, son visage, au travail, au repos, endormie, en démarrage (`taskLook`,
  `packages/code/core/taskLook.ts`, champs `waits_on_you`, `wait_kind`, `lane`, `bot`, `working`, `idle`,
  `asleep_since`, `starting`, `companion`, `threads_working`, `kept` de chaque ligne de `tasks`). `taskState`
  (`packages/cockpit/web/src/taskState.ts`) ne refait pas la règle : il traduit cet aspect en ce qu'un écran montre (sa
  colonne, ce qu'elle attend, la couleur de sa pastille : rouge un échec, vert prête, ambre sinon) et le compose avec ce
  que seul le navigateur sait : un déplacement optimiste ou un regard (`shownStage`, `lookedView` : plus rien ne
  t'attend), et, pour la tâche ouverte, le statut en direct de son chat (un `blocked` du flux la met aussitôt devant
  toi, un `working` l'en retire). Le titre, le Dashboard, la vue Agents, les
  compagnons (`botState`, `isOrchestrator`, `companionAsleepSince`), « Working » sous un chat (`chatWorking`) et la
  navigation lisent ces champs ; le compte « Needs you » est unique, `waitingCount` (`packages/cockpit/web/src/waiting.ts`).
  Un compagnon ne t'attend que s'il demande (`ASKING` : question, plan, permission, bloqué,
  setup, rapport, ou un `asks`) ; un compagnon qui a seulement fini son tour est disponible (#1702). La même règle fait
  le compteur **Agents** de la navigation, « N t'attendent » et la barre de menus, qui donnent le
  même nombre sur les mêmes tâches ; les revues demandées comptent dans **À traiter**. Tous ne comptent que l'espace de travail affiché (`domains`, #1679).
- **Le bouton « N t'attendent »** (#905) ouvre la prochaine chose qui t'attend : les compagnons qui demandent, puis le
  couloir *À toi* (par étape, puis la plus ancienne attente), puis les revues demandées (`waitingItems`). L'élément
  ouvert est sauté : le retaper enchaîne jusqu'à ce que le bouton disparaisse.
- **Hors du cockpit, le même compte** (#1359, #1708) : `watch_needs_you_count` (`packages/code/lib/watch.sh`) compte les
  tâches que `omac state looks` dit t'attendre, plus les revues demandées, pour `needs-you.count` (la barre de menus) ;
  l'échantillon `tests/samples/needs-you` donne le même compte au Core (`taskLook.test.ts`) et à la barre de menus. `watch_attention_notify` notifie quand `attention_actor` passe à `you`, une fois par attente (une de
  plus si son type change), jamais quand la boucle agit.
- **Les revues demandées** : la colonne *Revues*, comptée dans *Needs you* ; les autres PR ne sont pas montrées (#723).
- **Le Backlog** : *Next* (épinglées, `next-<projet>.tsv`), *Assignées à moi*, puis le reste, replié. Une épingle
  d'une issue fermée ou démarrée s'efface (`state_next_prune`). La file (`queue`, `packages/code/core/observe.ts`) donne le nombre
  d'agents qui tournent sur le VPS (une tâche d'un worker compte sur lui, #1203), la limite `OMAC_MAX_AGENTS` et l'issue à
  démarrer quand un agent se libère ; le cockpit l'affiche (**Start #N**, `n/m agents` en citron à la limite), jamais ne la
  lance. Le champ *Machine* du Start dit `n/m` ou « Pleine » à côté de chaque machine (`roomNote`, `rooms` de
  `GET /api/workers`) et lance quand même ; avec un worker appairé, il offre *Automatique* (présélectionné sans
  `PROJECT_WORKER`), suivi de la machine que choisirait omac (`placement`), et le Start part alors sans machine :
  omac la place (#1204, [WORKERS.md](WORKERS.md) § 7) ; l'outil `start` du compagnon ajoute la même remarque à sa réponse.
- **Le filtre de projets** (`@projet`, `@!projet`) ne restreint que le Backlog : le reste montre tous les projets.

## La session libre

« Une session libre », sous *Envoyer à* de l'accueil (#1236, #1241), lance `free-start` sans issue, mode, modèle,
autopilote ni machine. Sa carte porte le chip « Libre » et ne propose que ce que l'état git appelle (`freeProposals`,
`packages/code/web/src/delivery.ts`, « La règle des deux propositions » de [FREE-SESSION.md](FREE-SESSION.md)) : ni *Ship*, ni
*Merge*. Une session libre ne devient pas une tâche, ni l'inverse.

## Premiers pas

Une installation neuve, sans aucun projet, s'ouvre sur les **Premiers pas** (#1887, #2100, maquette
`docs/mockups/premier-demarrage-usage.html`, démos `first-start-*`) à la place du cockpit ; une installation qui a déjà un
projet ne les voit jamais. La brique code les donne au cockpit par le registre `takeover` (`extend.tsx`) ; le Core dit s'il
faut les montrer (`GET /api/first-start`, `packages/code/core/firstStart.ts`, seul écrivain de la table `first_start`) :
aucune ligne et aucun projet, ou une ligne pas terminée dont les projets sont le sien et les dépôts choisis ici (un autre
projet ferme l'écran). « Plus tard » rend le cockpit jusqu'à la prochaine ouverture, qui reprend à la même étape.

**L'écran.** L'accueil montre le logo à l'échelle de la page. Ensuite, une double page : à gauche ce que dit l'assistant (textes
fixes, `firstStartSpeech.ts` : une étape ne l'attend jamais) et les étapes, dessinées comme les bandes du logo
(`FirstStartBands.tsx`) ; à droite, ce qu'on fait, sur des lignes. Une étape passée se rouvre d'un clic ou au clavier sur son
nom ; au téléphone, un chevron en tête revient à la précédente. En bas de chaque étape, un champ écrit à l'assistant ;
sa dernière réponse se lit au-dessus (`FirstStartTalk.tsx`). Muet plus de 90 s, il le dit, avec Réessayer ; on continue sans lui.

**Le parcours** suit la réponse à « Qu'est-ce que tu veux me confier ? » (`first_start.usage` : `code`, `projects`, `daily`,
plusieurs possibles ; « Je ne sais pas encore » vaut `daily`). Une seule règle le calcule, `firstStartPath.ts`, lue par
l'écran et par le Core. Elle change l'ordre et les mots, jamais ce qu'omac sait faire :

| Réponse | Après Claude et la question |
| --- | --- |
| Mon code | Ton code · Première tâche · Tes outils · Ton téléphone |
| Mes clients et mes projets | Mails et agenda · Tes outils · Ce que tu suis · Premier tri · Ton téléphone |
| Mon quotidien | Mails et agenda · Ce que tu suis · Premier tri · Ton téléphone |
| Mon code et une autre | Ton code · Première tâche · Mails et agenda · Tes outils · Ce que tu suis · Premier tri · Ton téléphone |

Google laissé pour plus tard, sans Slack ni Asana : rien à trier, « Ce que tu suis » et « Premier tri » quittent le parcours
et l'étape suivante le dit. Connecter Slack ou Asana les ramène. Une ligne d'avant la question reprend sans rien perdre : à
l'étape des comptes, sur la question ; plus loin, là où elle en était. Une installation arrêtée avant que la première tâche suive
le code (#2132) reprend aussi à son étape : la première tâche est parmi les étapes passées, qui se rouvrent.

Une erreur dit ce qui s'est passé et quoi essayer. Quand réessayer peut ne pas suffire (la connexion à Claude qui ne s'ouvre pas ou
s'arrête, une demande à omac qui échoue), « Demander de l'aide » ouvre les issues du dépôt public dans un onglet (`HELP`,
`FirstStartParts.tsx`) : rien n'y est envoyé ni prérempli.

1. **Bienvenue** : la langue d'omac (`OMAC_LANG`, #2120 : English / Français, celle du navigateur déjà choisie tant qu'aucune n'est écrite, sinon celle de la machine ; un clic
   l'écrit et redessine l'écran, le prénom tapé, le focus et l'étape gardés), le prénom (`OMAC_USER_NAME`) et Claude, connecté comme dans Réglages › Comptes Claude
   (`pool-reconnect`, sa page ouverte dans un onglet, le code collé). « Rencontrer ton assistant » crée son projet : un
   dossier sans dépôt sous `OMAC_PROJECTS_DIR` (« Mon assistant »), le métier `chef-de-projet`, puis son arrivée
   (`omac prim project-arrive`) ; son compagnon démarre sur le prompt `orchestrator-arrival-folder` (se présenter,
   rien hors d'omac sans son accord, jamais de clé dans la conversation), pas l'audit des worktrees.
2. **Ce que tu me confies** (`POST /api/first-start/usage`) : la réponse gardée donne l'étape suivante. L'assistant, démarré
   avant elle, la lit avec le premier message qu'on lui écrit (un message discret, `holdMessage`), puis dans son brief et
   celui de ses routines (`usageBlock`) : ce qu'on lui confie passe avant ce que suppose son métier. Pour le code seul et sans
   compte à lire, les rapports du métier (Plan de la semaine, Point du matin, Revue du vendredi) sont mis en pause à la
   sortie (`restReports`) : ils appelleraient Claude pour rien. Au premier compte connecté, ceux
   qu'omac a arrêtés repartent (`wakeReports`, dans la minute), jamais ceux que la personne a arrêtés ; le tri reste actif.
3. **Ton code** (#2096, `FirstStartGithub.tsx`) : la connexion de Réglages › GitHub (code à usage unique,
   `useGithubLogin`), puis les dépôts (`omac github repos` : organisations comprises, archivés exclus, dernier envoi
   d'abord ; dix affichés, une recherche au-delà). Ceux qu'on choisit sont clonés un par un par le Core dans le dossier de
   code (`firstStartRepos.ts`, `first_start.repos`) et deviennent des projets sans fermer l'écran ; un clone refusé dit la
   raison de git avec Réessayer, un clone coupé par un arrêt d'omac est dit échoué. Sans `gh`, la commande du système qui l'installe
   (`pkg_hint`). Entre les deux, **Qui signe tes commits ?** (#2111) quand git n'a pas d'identité globale sur la machine : le
   nom du compte et son adresse masquée `ID+compte@users.noreply.github.com`, modifiables, ou Plus tard (`omac github
   identity`, `identity-set`). Lue dans la configuration de git, jamais par `git var`, qui invente une adresse sur une machine
   au nom complet ; ce qui est déjà réglé n'est jamais remplacé.
4. **Première tâche** (#2102, `FirstStartTask.tsx`, `useFirstTask.ts`, `packages/code/core/firstTask.ts`), juste après le code (#2132) :
   `taskStep` dit où elle en est, l'écran le demande toutes les 2 s (`GET /api/first-start/task`) tant que quelque chose
   bouge.
   - **Le choix.** Les clones finis, omac lit les issues ouvertes de chaque dépôt (`omac github issues ROOT`). Des règles écartent
     celles assignées à quelqu'un d'autre, visées par une PR ouverte, bloquées (dépendance ou étiquette) ou sans description.
     Claude, sans outil et en 60 s au plus (`omac github first-task`, prompt `first-task`), en retient trois avec une raison ; muet,
     les trois premières selon les règles, avec un fait (étiquette, date). Le choix est gardé (`first_start.picks`) : un
     rechargement ne relit rien, un dépôt ajouté relance la lecture.
   - **Le lancement**, au seul clic sur « Confier à un agent » (`POST /api/first-start/task`) : la tâche est écrite dans
     `first_start.task` avant de partir par `runTask` (mode `code`, sans autopilote). Un second clic rend la même ; réessayer
     reprend l'issue déjà créée ; un lancement coupé par un arrêt d'omac est réglé par la passe `first-triage` d'après ce qu'il
     a laissé, et dit incertain plutôt que relancé. L'écran montre ensuite la liste d'étapes de l'agent, puis
     dit que la tâche n'est plus en cours si elle a été fusionnée ou retirée.
   - **Sans issue à proposer**, on écrit ce qu'on veut changer : `/api/issue/draft` le met au propre, on relit, et l'issue n'est
     créée qu'au clic. Dépôts sans issues : une session libre part sur le texte.
   - Aucun dépôt, clone en cours ou refusé, GitHub muet, rédaction ratée : dits, avec quoi faire. « Plus tard » est toujours là.
   - **La suite n'attend pas l'agent.** « Passer à la suite » continue, et l'étape rouverte montre où il en est ; de là, « Passer à la
     suite » ramène à l'étape d'où l'on vient (`onFrom`), sans refaire les comptes ni le tri. « Voir mon accueil maintenant » y quitte
     l'écran comme « Plus tard » : le reste du parcours attend la prochaine ouverture.
5. **Mails et agenda** : sans application Google sur la machine ni compte Google dans omac, **Gmail et Google Agenda par les
   connecteurs de Claude** (#2130, `FirstStartGoogle.tsx`, l'état affiché décidé par `firstStartGoogle.ts`), une ligne chacun.
   `GET /api/first-start/google` demande à Claude ce qu'il a (une dizaine de secondes, sans modèle) à l'ouverture, sur
   « J'ai terminé », au retour sur l'onglet, puis toutes les 15 s pendant 10 min une fois sa page ouverte. États : je vérifie, à
   connecter, en attente, l'un des deux seulement (l'autre à connecter, ou continuer avec un seul), rien trouvé, vérification
   impossible, connecté. « Connecté » n'est jamais que la réponse de Claude, service par service. Ce qu'il confirme est lu
   aussitôt (« Gmail et l'agenda par Claude », `ARCHITECTURE.md`). « Utiliser ma propre application Google » mène à Réglages ›
   Comptes. Avec une application Google, ou un compte déjà connecté : Google s'ouvre dans un onglet (`back: first-start` au démarrage ; le callback y affiche une page « tu
   peux fermer cet onglet ») et l'écran suit la fin du parcours (`GET /api/credentials/google/flow`) : connecté, un accès
   manquant (Réessayer, ou les mails seuls s'il ne manque que l'agenda), refusé. Puis
   **Tes brouillons de réponse** (#1896) : l'accès d'omac est en lecture seule, un brouillon passe par le connecteur Gmail
   du compte Claude, dont la préparation du tri se sert aussi pour lire le message. omac le demande à Claude
   (`GET /api/first-start/drafts`, `omac project connectors ROOT --check Gmail`) : connecté, à autoriser (la page de Claude,
   « J'ai terminé » revérifie), ou impossible à vérifier. Jamais bloquant ; redit à la fin du tri s'il manque.
6. **Tes outils** (`FirstStartAccounts.tsx`) : pour le code, Linear, Jira, Slack, et Google quand il n'a pas
   d'étape à lui (par la même règle : Claude, ou l'application Google) ; pour les clients et projets, Slack, Asana, Notion, Jira ; pour les deux, Slack, Linear, Jira, Asana. Slack et
   Asana : leur clé dans un champ masqué, guidé en trois étapes, testée avant d'être gardée, jamais dans la conversation.
   La règle est `toolsOf` (`firstStartPath.ts`), lue par l'écran et par le Core : un outil que l'étape n'affiche pas n'est ni
   demandé à Claude ni donné à l'assistant.
   **Linear, Jira et Notion** (#2102, `FirstStartTools.tsx`, `packages/code/core/firstStartTools.ts`) passent par les connecteurs du
   compte Claude : omac demande à Claude ceux que l'étape affiche, en un appel (`POST /api/first-start/tools`, une dizaine de secondes), à
   l'ouverture de l'étape puis sur « J'ai terminé ». « Connecté » ne s'affiche que s'il vient de le dire ; sinon à connecter
   (la page de Claude), ou « Je n'ai pas pu vérifier ». Jira s'y appelle Atlassian : les deux noms sont lus, celui que Claude donne
   est gardé. Un outil connecté est ajouté au métier de l'assistant dans son seul projet (`setProjectConnectors`), jamais aux
   agents de code ; sa session suivante l'a, ses routines aussi. Il est lu quand on en parle, **pas trié**, et la ligne le dit.
   « Je me sers d'autre chose » commence la phrase à l'assistant. Une seule action principale : « Passer à la suite » devient
   secondaire tant qu'une ligne est ouverte.
7. **Ce que tu suis** (`FirstStartClients.tsx`) : clients et projets, ou sujets du quotidien, nommés dans un champ ; le Core
   les sépare et propose à chacun un libellé Gmail existant (`POST /api/first-start/propose`, qui n'écrit rien :
   `clientNames`, `proposeLabels`) ; on corrige, renomme, retire, ajoute. La confirmation (`/clients`) garde la liste
   (`first_start.clients`), donne les libellés au projet (ressources `gmail` au nom de chacun) et lance le tri. Sans Google ou
   libellés illisibles, les noms seuls (lus par Claude, les libellés sont proposés sans leur nombre de mails) ; Google connecté ensuite, leurs libellés sont proposés. Le bloc du métier dit la liste
   au tri et au compagnon (`clientsBlock`).
8. **Premier tri** (`FirstStartTriage.tsx`, `packages/code/core/firstTriage.ts`) : les comptes connectés lus une fois sur
   trois jours (100 mails au plus), puis les routines de tri du projet enchaînées jusqu'au bout. `nextMove` décide seul,
   d'après la base : l'écran le demande toutes les 2 s (`GET /api/first-start/triage`) et une passe du serveur chaque
   minute (`first-triage`), donc le tri continue après « Plus tard », un rechargement ou un redémarrage. Les chiffres sont
   ceux de la base ; le tri classe par lots de 50 au plus, l'écran avance par paliers. Boîte vide, rien à décider, accès
   refusé, service muet : dits, avec quoi faire. Un tri arrêté garde ce qui est trié et attend « Reprendre le tri » ; un tri
   retenu par la limite d'usage reprend seul. « Voir mon accueil maintenant » et « Passer à la suite » n'attendent pas sa fin.
9. **Ton téléphone** (#2096), facultatif : [Relier un téléphone](#relier-un-téléphone). « Terminer sans le téléphone » est
   toujours là ; finir ouvre l'Accueil, où le logo rejoint sa place dans le rail, et termine les Premiers pas. Un téléphone
   relié pendant l'étape s'ouvre sur le cockpit, jamais sur les Premiers pas.

## Relier un téléphone

La dernière étape des Premiers pas et **Réglages › Comptes et accès › Ton téléphone** (`PhoneSettings.tsx`, pour un omac déjà
réglé ou un second appareil) dessinent la même boîte (#2096, `PhoneLink.tsx`, `usePhoneLink.ts`, démos `first-start-phone-*`
et `phone-*`). Le Core décide (`packages/cockpit/core/phoneLink.ts`, seul écrivain de `phone_links`, routes
`/api/phone-link/*`) ; rien n'est demandé à Tailscale avant « Commencer ». Trois lignes, chacune ouverte quand la
précédente est finie :

1. **Cet ordinateur** : `omac serve --phone-status`, relu toutes les 2 s. Tailscale absent (sa page), fermé ou sans compte :
   l'écran continue seul dès qu'il est connecté. Puis `--phone-address` met `tailscale serve` devant omac, qui reste sur
   `127.0.0.1` : pas de redémarrage, l'onglet ouvert reste valable. Sans HTTPS sur le réseau, la page d'accord de
   Tailscale, avec le lien à envoyer à qui le gère ; refusé (Linux), la commande d'administrateur ; adresse muette,
   Réessayer. Un omac déjà joignable (relais, adresse Tailscale) garde son adresse. omac démarré avant Tailscale relit
   son adresse chaque minute, sinon les notifications n'auraient pas de lien.
2. **Ton téléphone** : un appareil est appairé (« Mobile ») et son lien dessiné en QR code dans la page (`QrCode.tsx`). La
   ligne passe au vert quand la page ouverte sur le téléphone s'annonce avec son propre jeton
   (`/api/phone-link/hello`), jamais sur un clic. Un code jamais scanné est révoqué par le suivant, en quittant, ou
   10 minutes après son dernier affichage ; son jeton n'est ni dans la base ni dans un journal. « Mon téléphone n'ouvre
   rien » dit quoi vérifier et rend le même code.
3. **Notifications**, facultatives : l'essai part à ce seul téléphone une fois qu'il les a acceptées ; la ligne passe au
   vert quand son service worker rend l'identifiant reçu (`/api/phone-link/received`). Rien après 30 s : quoi vérifier,
   et Renvoyer.

Sur le téléphone (`PhoneWelcome.tsx`), après le scan : « Ton téléphone est relié » et les gestes pour garder omac sur
l'écran d'accueil (Safari ou Chrome), sans quoi un iPhone refuse les notifications. Ouvert depuis l'icône la première
fois : « Activer les notifications », le geste que le navigateur exige. Chacun une fois par téléphone. Le téléphone joint
omac tant que l'ordinateur est allumé et réveillé.

## L'Accueil

L'Accueil (#1866, redessiné en #2022, maquette `docs/mockups/cockpit-iso-vues.html`) est la première entrée du rail et la page où le
cockpit s'ouvre (`/home`, `HomeView` de `packages/cockpit/web/src/Home.tsx`, démos `accueil-matin`, `accueil-soir`,
`accueil-vide`). Il parle de la journée de l'utilisateur : « Bonjour PRÉNOM » (`OMAC_USER_NAME`), la date et quatre
chiffres (à traiter, mails, rendez-vous restants, tâches du jour, retards compris) qui mènent à leur partie. À partir de 17 h (le Core le décide, `packages/cockpit/core/home.ts`, dans le fuseau du
navigateur), « Bonsoir », une phrase aux liens et cap sur demain : rendez-vous et tâches de demain, « Reste à traiter ce soir », l'agenda de
demain avec ce qui reste ce soir en tête ; à minuit, retour au matin. Dessous : **Au travail** (les agents en cours, un
clic ouvre la tâche ; « N t'attend » et Agents → la vue Agents ; toujours sur la page, qui n'a pas de panneau, #2044) ; **À traiter**, ses 4 premières cartes, « Encore N » et « Tout voir » ; **Mails du jour**,
tels que le tri les a classés (« À traiter » en citron, les écartés comptés) → À lire ; **Agenda**, une frise 8 h–23 h avec
la ligne « maintenant », le prochain rendez-vous dans la couleur de son projet (son lien visio), la liste, demain en une
ligne ; **Mes tâches** (#2109), celles d'omac et d'Asana : En retard, replié au-delà de trois, Aujourd'hui, Cette semaine, chacune avec sa
case, son projet et « Tout voir » vers la page ; sans compte Asana, celles d'omac, sans message. L'agenda est lu en direct, en
lecture seule ; sans compte, il affiche un état vide qui mène à Réglages › Comptes, et en panne il dit pourquoi en mots
simples (accès refusé, attente demandée, pas de réponse : `failureCause`) et quoi faire. Une seule colonne sous 720 px.

## Le Dashboard (Activité)

Le Dashboard (#1439, re-dessiné en #1768 ; « Activité » depuis #1866, dans le panneau Système du rail, `/dashboard` inchangé) dit ce qui s'est passé et l'état du système, en une page : la vue `dashboard`,
`DashboardView` dans `packages/code/web/src/DashboardPage.tsx`, dessinée par `FleetDashboard.tsx`, ses calculs purs dans `fleetDashboard.ts`
(testés). Sa barre : « Dashboard », la **période** (1 h, Aujourd'hui, 7 jours, 30 jours ; gardée dans le navigateur),
« en direct » et **Lancer** : **Une tâche** ouvre sous la barre la boîte de départ du Dashboard (`DashboardHome`, « Sur
quoi on travaille ? », × la referme), comme le fait une issue qu'on y envoie (`startInHome`) ; **Un agent** ouvre son écran dans
la vue Agents. Un **bandeau d'alerte** quand quelque chose casse (la pire de `alertsOf`,
`controlCenter.ts` : CI rouge, conflit, fenêtre de 5 h à 90 % ou plus ; Ouvrir ouvre la tâche, ou la vue Quota). Puis
quatre chiffres, ceux de la période : **Fusionné** (les PR fusionnées, la tendance sur la période d'avant :
l'heure d'avant, hier jusqu'à la même heure, les 7 ou 30 jours d'avant), **Tours d'agents** (même tendance), **Au
travail** (les agents qui tournent ; combien de machines, la plus chargée et son CPU),
**T'attend** (le compte d'À traiter, lien vers elle). Les courbes sont les tranches de la période jusqu'à maintenant
(fusions, tours, agents ayant fini un tour). À gauche **Activité** : les tours par tranche (5 min sur 1 h, une heure
sur Aujourd'hui, de minuit à 23 h, celles à venir vides ; un jour sur 7 ou 30 jours), empilés par projet à sa couleur,
le plus actif en bas, la valeur au survol, la légende des projets avec leur total, et en tête « N tours · N livraisons
· N fusions » ; puis **Livré** : les PR fusionnées de la période, la dernière d'abord, 10 puis « N de plus », lien vers
le Journal. À droite **Capacité** : chaque compte Claude en anneau (ce qui reste sur 5 h, et sur la semaine ; l'allure
de la semaine, `weeklyPace` : à l'heure à un point près, en avance ou au-dessus de N points), puis chaque machine, ses
agents et son CPU en barre (citron dès 60 %, rouge dès 85 %, grisée hors ligne) ; puis **En direct** :
les agents au travail (projet, titre, durée, machine ; un clic ouvre la tâche ou l'agent), lien vers Agents.
`GET /api/activity/fleet?period=1h|today|7d|30d` (`packages/code/core/routes.ts`, `fleetActivity.ts`, le découpage pur
dans `bucketActivity`) répond `{ ok, period, buckets: [{ at, turns, deliveries, merges, agents, projects }], previous:
{ turns, deliveries, merges }, merged: [{ root, number, title, at }] }`. Un tour est une transition
`tasks`/`agent_status` → `done`, compté au projet de sa tâche (`projects`, par racine : la tâche connue, sinon le dossier
`~/.omac/worktrees/<project_id>/` de son worktree ; `''` inconnu) ; une livraison une PR ouverte
(`task_events`, `pr`) ; une fusion une PR fusionnée (`prs.merged_at`), la même liste que **Livré** : les
chiffres ne se contredisent pas. Le titre d'une PR fusionnée : le sien, sinon celui de la tâche qui l'a ouverte, sinon
celui de son issue. La page relit l'activité chaque minute et quand l'agent, la PR ou l'étape d'une tâche bouge.
Les décisions de lecture sont pures (`fleetDashboard.ts`, testées) :

- **Charge et quota en couleur** : vert sous 60 %, citron sous 85 %, rouge au-delà, gris hors ligne (`loadTone`). La
  charge d'une machine est la plus forte du processeur et de la mémoire (`/api/health` pour ce serveur, l'inventaire du
  worker par `/api/workers`) ; un quota se lit en utilisé, la fenêtre de 5 h et la semaine de chaque compte (`/api/usage`).
- **Ce qui n'est pas mesuré** ne s'invente pas : la dépense API du mois ne s'affiche pas, la dépense du jour
  seulement quand un compte la donne ; le métier d'une session libre sans métier s'affiche « – ».
- Le chat du compagnon du projet affiché (celui de la boîte) est à droite quand ce projet a un
  compagnon, absent sinon ; replié par défaut, ouvert depuis la barre, replié depuis sa tête (gardé dans le navigateur).

## Carte

- Ligne 1 : puce projet · `#n titre` (ou branche) · état et durée. Ligne 2 : agent (ou compte du pool) · `↑3 commits`
  · `+120 −40` · `● modifié` · puces PR (dont `2 not pushed`) · port du front.
- Étroit : la ligne 1 seule, la ligne 2 sur la carte sélectionnée. Large : colonnes kanban, chacune affichée
  seulement quand une carte y est. Une tâche *En review* dont la CI tourne est montrée dans une colonne *CI*
  (`shownStage`, `packages/cockpit/web/src/model.ts`) ; pour omac son étape reste `review`.

## Compagnon

Un agent par projet, dans son checkout principal (#65, #1237) : on lui parle du projet, il lit le code, corrige sur
demande et pilote les tâches quand on le lui demande. Réglé par `OMAC_ORCHESTRATOR` (activé par défaut) et, projet par
projet, `PROJECT_ORCHESTRATOR` ; `OMAC_ORCHESTRATOR_AGENT` choisit l'agent. Code : `packages/code/lib/orchestrator.sh` ; brief :
`modes/orchestrator.md` ; procédures par sujet : le skill `skills/omac-companion/` ; outils : le rôle `orchestrator`
de `packages/conversation/core/mcp.ts`. Les identifiants internes gardent le mot `orchestrator` ; seuls les libellés disent « compagnon ».

**Il vit sur l'accueil de son projet** (#1736, [PROJECTS.md](PROJECTS.md) § La page d'accueil d'un projet) : son chat
n'a pas d'autre place. Tout ce qui ouvre sa tâche y mène (la vue Agents, À traiter, les notifications, les liens
`?task=`) : `companionHome` (`packages/code/web/src/companionBubble.ts`) donne l'accueil, `Detail` y remplace l'adresse.
Sur grand écran, ses fils sont dans le panneau du projet et celui qui est ouvert, au centre (`&thread=ID`, #2010). Sur
téléphone, l'accueil s'ouvre sur la liste des fils en pleine hauteur ; la page Projet porte le reste, avec le nombre des
décisions qui t'attendent.

- **Toujours là, sauf en pause** : chaque projet a le sien dès qu'omac le connaît (#895), pour aider à le mettre en
  place. `orchestrator_ensure` (passe de `omac watch`) le démarre s'il manque, au plus un essai toutes les 5 minutes
  par projet. Seuls la pause et le réglage éteint le laissent arrêté. Un par projet : chacun n'a la main que sur ses
  lignes de l'état. Un projet atteint par plusieurs chemins n'en a qu'un (#1543, `orchestrator_covered`) : un checkout
  dépôt d'un autre projet déclaré, ou rangé dans le dossier d'un projet (`~/Projets/NOM/dev/DEPOT`), n'a pas le sien,
  celui du dossier le couvre ; une session ouverte sur un lien vers le checkout (`~/Dev/NOM` après `omac project move`)
  compte comme le compagnon, sans qu'un autre démarre.
- **Le brief** est dans le prompt système (`--append-system-prompt-file`, `project_claude_brief`), redonné à chaque
  lancement, reprise comprise : il survit aux `/clear` et aux compactions. `orchestrator-briefed` note l'agent et la
  version du brief (`claude:2`) ; une conversation notée pour un autre agent ou un ancien brief repart à neuf, avec le
  carnet et l'état d'omac.
- **Les limites du brief** : il ne répond jamais seul à un agent (seulement par `relay_decision`, ci-dessous) ; il ne
  démarre, merge, ferme ni relance rien sans le oui de l'utilisateur ; une suppression, un secret, la prod, un
  déploiement ou un git destructif attendent son mot explicite. Une question pour l'utilisateur passe par `report`
  (*Needs you*), un constat par `inbox_post`, un document par `artifact`, une routine par `routine`, le reste du cockpit
  par `cockpit_action`.
- **Le hotfix** : sur demande, il corrige lui-même sur le checkout principal. `omac hotfix --check` (`packages/code/lib/hotfix.sh`,
  lecture seule) refuse un checkout hors de la branche de base, en retard sur son origin, modifié ou au milieu d'une
  opération git. Les worktrees ne reçoivent le commit qu'en fusionnant la base.
- **Le carnet** (#1141) : `orchestrator-notes-<projet>.md`, sections *progress*, *decisions*, *promises*, *watches*,
  *next*, écrit par l'outil `notes_write` ou `omac orchestrator --notes` ; seul `orchestrator_notes_set` l'écrit,
  5000 octets au plus pour le compagnon, 2000 au moins pour les fils (#2086). Après un `/clear` ou une compaction, le hook `SessionStart` (`orchestrator_session_context`)
  rend le prompt `orchestrator-reinject`, le carnet et l'état d'omac.
- **Quelle session** (#408) : le compagnon est la session marquée `@omac_orchestrator` ; une conversation ouverte à la
  main sur le checkout n'en est jamais un, ni le fork d'un fil à part (#1980). `orchestrator-session` garde l'identifiant de sa conversation : chaque
  démarrage la reprend, jamais « la plus récente » du checkout. Une conversation sans message (le fork d'une session
  d'arrière-plan de Claude Code) n'est jamais retenue (#993). Une reprise refusée par Claude met le compagnon en pause
  sur sa conversation, avec la raison (`orchestrator-<label>.refused`, carte `held=start-stalled:…`). Les sessions
  lancées par omac n'ont pas l'*agent view* de Claude Code (`disableAgentView`, `sess_claude_hooks`).
- **Fresh start** (verbe `orchestrator-fresh`, `omac orchestrator --fresh`) : omac écrit le carnet et l'état dans
  `orchestrator-handoff-<projet>.md` (les 5 précédents en `.1`…`.5`), quitte le compagnon et le relance sur son brief
  suivi de ce fichier. Un compagnon à la limite de son compte est plutôt repris sur le compte suivant du pool, sa
  conversation copiée (`claude_conversation_carry`). Pendant le redémarrage, `orchestrator-restarting-<projet>.mark`
  (10 min au plus) fait attendre ce qu'on lui envoie.
- **Contexte plein** : rien ne repart ni ne se propose à neuf. Claude Code compacte la conversation tout seul vers
  367 000 tokens (`COMPACT_TOKENS`, `packages/cockpit/web/src/contextFill.ts`) et omac lui rend son brief et son carnet ;
  l'anneau du bouton *Fresh start* se remplit jusque-là. Le bouton sert à changer de sujet.
- **Pause** (#344, verbe `orchestrator-pause`) : l'identifiant de sa conversation est gardé, l'agent quitté et
  `orchestrator-paused` posé ; `orchestrator_ensure` l'ignore, la carte reste (`paused=1`). *Resume* le relance sur la
  même conversation, sans prompt ; *Fresh start* lève aussi la pause.
- **Modèle et effort** : `OMAC_ORCHESTRATOR_MODEL` (vide : Opus 5.6) et `OMAC_ORCHESTRATOR_EFFORT` ; ses
  sous-agents, `OMAC_ORCHESTRATOR_SUBAGENT_MODEL`. Côté tâches : `OMAC_CLAUDE_EFFORT`, `OMAC_CLAUDE_SUBAGENT_MODEL`.
  Le modèle des sous-agents (`CLAUDE_CODE_SUBAGENT_MODEL`) ne s'applique qu'à un appel `Agent` sans modèle.
- **Lecture et tri délégués** (#1738) : un compagnon Claude reçoit à chaque démarrage et reprise deux sous-agents
  (`--agents`, `project_claude_subagents`) : `companion-reader` lit un diff de PR, un transcript, une capture ou un log et
  le résume sans juger (`OMAC_COMPANION_READER_MODEL`, haiku), `companion-triage` trie une boîte, des propositions ou
  des issues (`OMAC_COMPANION_TRIAGE_MODEL`, sonnet). Leurs textes : prompts `companion-reader` / `companion-triage`
  (1re ligne : la description). Le brief dit quand y passer ; le verdict reste au compagnon. Leur modèle passe avant
  `OMAC_ORCHESTRATOR_SUBAGENT_MODEL`.
- **Ce qu'il apprend sans tour de plus** : la ligne `[omac] Since your last message, without you: …` ajoutée au
  texte de l'utilisateur (`withDigest`, `packages/cockpit/core/api.ts` ; `stateSaid`, `packages/code/core/digest.ts`) dit ce qui a bougé, en clair.
- **Les événements des tâches** (#1340) : `passEvents` (`packages/base/core/scheduler.ts`) compare deux états des tâches
  (`taskEvents`, `packages/code/core/events.ts`, seul écrivain de `task_events`) : une PR ouverte, une PR en conflit, une CI vraiment
  rouge (pas un refus de facturation), une tâche arrêtée sans livrer ni demander. Chaque événement n'est dit qu'une
  fois, regroupé 60 s, en un message par projet (`prompts/task-events.md`) mis en file à la fin de son tour
  (`holdMessage`) ; il ne réveille plus un compagnon endormi (#1638). La même table fait « Ce qui a
  bougé » dans l'Historique d'Agents (`packages/code/web/src/History.tsx`).
- **Les veilles** (#1638) : ce que le compagnon (outil `watch`) ou l'utilisateur (« Me prévenir », la cloche de
  l'en-tête d'une tâche, qui porte aussi les événements de sa PR) a demandé de suivre. omac les
  tient (`packages/code/core/watches.ts`) et les apparie à chaque passe sur l'état des tâches (plan
  prêt, question, PR ouverte, PR prête, conflit, terminée, bloquée, échouée). `alert` : omac prévient lui-même sur
  les canaux choisis (À lire, téléphone, Slack du compagnon), une phrase, la cible et un lien, sans tour du
  compagnon. `wake` : omac le réveille avec la seule veille et sa consigne (`prompts/watch-wake.md`), plusieurs d'un
  passage en un message ; les événements qu'une veille couvre sortent de la notice générique. Une veille sert une
  fois : la cloche s'allume tant qu'elle est active, la ligne dit quand elle s'est déclenchée, une croix la retire ;
  Réglages › Veilles les liste toutes, celles du compagnon avec leur consigne. Le carnet du compagnon n'a plus de
  section `watches` : sa reprise (`orchestrator_takeover`) imprime celles qu'omac garde.
- **La liste « À faire »** (#2108, `docs/mockups/a-faire-projet.html`) : une page des projets sans dépôt, et des autres dès
  qu'ils ont une ligne, à côté d'Artefacts,
  Fichiers et Routines. Trois groupes : En cours (ce qui t'attend d'abord), À faire (par date, les retards d'abord), Fait (replié).
  Une ligne s'ouvre sur place : titre, note, date, Supprimer ; au téléphone, Confier y est, et le champ d'ajout est en bas. Le
  jour dit dans la phrase se montre avant l'envoi, un clic le retire. Confier : au compagnon, à un agent, ou « Je m'en
  occupe ». La ligne dit qui l'a et ce qu'il fait ; en citron, ce qu'il demande, et « Répondre » ouvre la carte d'À
  traiter. Finie, elle passe seule en Fait, son document au bout ; arrêtée ou ratée, elle revient à faire et dit pourquoi.
  À côté du chat, les quatre prochaines ; rien quand elle est vide (au téléphone, une ligne qui mène à la page). Dite au
  compagnon, la ligne s'affiche dans le chat avec Annuler.
- **« Mes tâches »** (#2109, `docs/mockups/mes-taches.html`, `/mytasks`) : dans le rail et le menu du téléphone, les lignes « À faire »
  de tous les projets de l'espace affiché et les tâches d'Asana assignées à la personne, avec son logo. En cours (ce qui
  t'attend d'abord), En retard, Aujourd'hui, Cette semaine (jusqu'à dimanche), Plus tard, Sans date, Fait (replié). Le champ
  écrit une ligne d'omac dans le projet choisi à côté ; un filtre par projet est en haut à droite. Une tâche d'Asana se confie par le
  même menu, qui demande le projet quand le sien n'est relié à aucun ; sa case la ferme aussi dans Asana, sans carte, et
  Annuler la rouvre. Refusée, elle revient et dit pourquoi. Finie par un agent ou le compagnon, elle demande « La fermer
  aussi dans Asana ? » : Fermer, ou La laisser ouverte. Titre, note et date se changent dans Asana. Asana en panne : ses
  dernières tâches lues restent, avec leur heure et « Réessayer » ; clé refusée : le chemin pour la remplacer. Démos `mytasks*`.
- **Les rappels** (#1740) : une veille à une date plutôt qu'un événement (`time`). Le panneau de la cloche a deux
  onglets, « Sur un événement » et « Me le rappeler… » : dans 1 h, demain 9 h, dans une semaine ou une date au
  choix, « De quoi ? » (facultatif, sinon le titre de la cible) et les canaux. Une carte de « À traiter » n'a pas de
  rappel : son « Plus tard » la fait revenir à l'heure choisie, avec une notification. Réglages › Veilles liste d'abord « Rappels à venir », triés par
  date, une horloge à la place du point. Le compagnon pose les siens avec `watch` (`at`, `in`, ou `after` : « 7 jours
  après le `done` de #1738 »).
- **Dans le cockpit** : *À toi* quand il pose une question ou s'arrête sur une réponse que tu n'as pas vue, *En cours*
  quand il travaille.
- **Ce qu'il a lancé, sous ton message** (#1745) : dans son chat (l'accueil du projet, ou sa fiche), chaque message
  de toi porte une puce par chose que le tour suivant a lancée : une tâche (`start`, ou une carte `task` acceptée), une
  carte d'À traiter (`propose`), une veille, un hotfix commité sur main. Chaque puce a son logo (la planète
  du projet, Gmail, GitHub…), son état actuel et depuis quand ; un clic ouvre la tâche, la carte dans À traiter,
  l'issue ou le commit. Dessous, « N réponses · Répondu » ou « Attend ta réponse ». Un échange (ton message et
  les réponses jusqu'à ton suivant) se replie et se déplie ; ceux où rien ne t'attend depuis plus d'un jour sont repliés
  d'office, « Déplier les N échanges » en tête les rouvre. Le Core relie le message à ce qui en est sorti
  (`launchedOf`, `packages/code/core/launched.ts`, servi par `GET /api/launched?path=`) ; le cockpit relit quand le chat
  ou l'état bouge.
- **Le chat en fils et son panneau** (#1767, #1788) : sur l'accueil du projet, chaque message de toi ouvre un fil,
  toujours replié dans le chat : ton message et sa ligne (participants, état, dernière ligne, « N réponses »). Un clic
  sur l'un ou l'autre ouvre le fil dans un panneau de 440 px par-dessus la colonne de droite (plein écran sur
  téléphone, avec un retour) ; un nouveau clic, ×, ou Échap le ferme, et le fil ouvert est surligné dans le chat. Le
  panneau montre ton message, « N réponses », les actions du compagnon, la carte live de chaque agent lancé, ses
  retours, puis son propre champ (Entrée envoie, Maj+Entrée va à la ligne). Une réponse y part citée (`> première
  ligne du fil`) : le Core la range dans ce fil et la compte (`replyTo`, `launchedOf`) ; avec les fils à part,
  elle porte aussi l'identifiant du fil (#2001), qui décide seul ; le cockpit la range par la même règle (`threadReplies.ts`)
  avant lui, en attente d'envoi comme lue (`placePending`, `threadBlocks`), si bien qu'elle n'apparaît jamais dans le
  flux principal : dans le chat seule la ligne du fil change (le compteur avec un bref éclat, la dernière ligne), rien
  ne défile. Un envoi refusé rend son texte au champ. Le compositeur principal ouvre toujours un nouveau fil. Un message relayé par Telegram ou
  Slack (`via`, sans citation) continue le dernier fil ouvert depuis la même appli, sauf après 3 h de silence sur ce
  fil (`RELAYED_SILENCE`, `launchedOf` ; avec les fils à part, le Core choisit le fil, sans limite de silence : « Le fil » dans
  `docs/ARCHITECTURE.md`) ; un message d'une autre appli ou tapé dans le cockpit ouvre un fil.
  Un avis d'omac qui nomme une chose lancée depuis un fil (#1799 : une tâche par `#N`, sa PR par `PR #N` ou son
  chemin, la cible d'une veille) va dans ce fil (celui qui a lancé la première nommée ; un message par fil avec les fils à part, #2073), avec le tour du compagnon
  qui lui répond : l'avis reste caché, la réponse se lit sous les cartes et devient la dernière ligne du fil. Un avis
  qui ne nomme rien d'un fil reste hors de tout fil.
- **Les fils à part** (#1801, `PROJECT_COMPANION_THREADS=fork` sur le projet) : chaque fil a sa propre session, un fork
  de la conversation du compagnon : deux fils avancent en même temps, et ce qui se dit dans l'un ne déteint plus sur
  l'autre. Ce qu'ils partagent reste dans omac (tâches, cartes, veilles, carnet). La ligne d'un fil dit aussi « Au repos »
  (un point creux : sa session fermée après un moment sans rien, sa section du carnet écrite) et « Démarre… »
  (ton premier message l'ouvre, quelques secondes, ou ta réponse le rouvre), ou « Attend une place » quand 3 fils tournent
  déjà. Un fil au travail le montre lui-même (#1992), que la conversation principale soit au repos ou non : dans le fil ouvert, les
  étapes de ce que fait le compagnon (« Le fil de conversation ne saute pas »), dès ton envoi et jusqu'à la fin de son tour ; dans la
  liste, « En cours », et « En cours · T'attend » quand une carte t'y attend déjà (sur un téléphone, le point animé et
  « T'attend »). Le compagnon est au travail dans la barre latérale dès qu'un fil l'est.
  Dans un fil ouvert, ton message part aussitôt, même si le compagnon y travaille. « Clôturer » (#1977),
  dans la liste et dans le menu ⋯ de la barre du fil ouvert (#2033), n'attend pas ce moment et libère tout de suite sa mémoire : « Se clôture… », ou
  « Se clôture après son tour » s'il travaille. Le fil quitte alors la liste (#1986), et son panneau se ferme s'il est
  ouvert sur un téléphone (sur grand écran il reste affiché, #2073) ; un fil au repos se clôture de même. Rien n'est supprimé : « Voir les fils clôturés (N) », repliée au bout de la
  liste, les garde lisibles. Un fil clôturé revient si tu y écris, si le compagnon y écrit du nouveau (la fin d'une tâche
  lancée depuis ce fil ; pas un avis auquel il n'a rien à répondre) ou si quelque chose t'y attend ; un fil qui t'attend le dit sur sa ligne, sans changer de place.
  Un fil de la conversation principale (d'avant les fils à part) se clôture de même, une fois que rien n'y travaille ni ne t'y attend.
  « Annuler », quelques secondes après la clôture, remet le fil dans la liste. Au-dessus du champ d'un fil à part, la réponse que Claude
  te prédit après son tour, comme dans une tâche ; elle y reste quand le fil se met au repos, jusqu'à ton prochain message.
  La conversation principale reste hors fil : les avis sur rien d'un fil, le brief, « Repartir à neuf ». Détail : « Les
  fils à part » dans `docs/ARCHITECTURE.md`.

### Le compagnon, point de validation unique

L'utilisateur n'ouvre plus les tâches une par une : chaque plan, question ou permission qui attend devient une carte
de décision dans le chat du compagnon, sous la ligne « [omac] Waiting on the user », et un clic la tranche (#1513) ; le
compagnon y ajoute au besoin un avis court. L'utilisateur peut aussi trancher en une phrase pour plusieurs tâches (« ok
pour les plans de #12 et #14, refuse #15 »), que le compagnon relaie. « Ne réponds jamais à la place de l'utilisateur »
n'est pas une consigne : c'est un refus du Core. Code : `packages/conversation/core/decisions.ts` (#1249), seul écrivain
des tables de cette section (migrations `061`, `065`, `082`).

- **Les cartes du chat** (`packages/cockpit/web/src/DecisionPoints.tsx`, `decisionPoints.ts`, sur `DecisionCard`) : une
  carte par point que nomme la ligne « Waiting on the user » (question : ses options en liste `ChoiceList` et une réponse libre ;
  plan : Approuver / Refuser, ou Renvoyer avec la correction, le plan déplié à la demande ; permission : Autoriser / Refuser). Elles lisent
  `GET /api/decisions?root=` (les points en attente avec l'avis du compagnon, les décisions du jour et qui les a
  prises) ; un clic poste `POST /api/decisions/answer`, que `decideOnCard` envoie par les mêmes verbes que la carte de
  la tâche (`answerFor` : `keys`, `plan`, `reply`), sans citation ni relais, un point critique compris puisque c'est
  l'utilisateur qui clique. La ligne de `user_decisions` porte `decided_by = 'user'`. Un point n'attend que sur la
  dernière carte qui le nomme ; décidé ailleurs (la tâche, *Needs you*), sa carte le dit.
- **L'avis du compagnon** : l'outil `decision_opinion` (`id`, une phrase) l'écrit dans `decision_asked.opinion` ; un
  point reposé le garde.
- **La correction d'un plan** (#1993) : quand son avis est de corriger, le compagnon y joint `feedback`, le texte complet
  pour l'agent (`decision_asked.feedback`). La carte propose alors « Renvoyer avec la correction » en bouton principal,
  « Approuver » et « Refuser » en second ; le texte, replié sous l'avis, se modifie avant l'envoi. Sans correction,
  « Approuver » mène et un champ facultatif dit ce qu'il faut changer, envoyé avec « Refuser ». Cette règle vit dans
  `planAnswers` et `planDecision` (`decisionPoints.ts`), dessinée par `usePlanAnswers` (`PlanAnswers.tsx`) partout où une carte
  décide un plan : le chat du compagnon, À traiter, l'accueil d'un projet, la vue Agents. Renvoyer est un `refuse` avec
  un `text` : l'agent le reçoit en réponse, reste en mode plan et propose un plan corrigé ; le compagnon l'apprend avec le
  texte envoyé (`prompts/plan-sent-back.md`, `tellPlanSentBack`), dans le fil qui a lancé la tâche. Un plan reposé à
  l'identique garde l'avis et sa correction, un plan modifié les perd, comme un plan dont omac n'a pas pu lire le texte.

- **Les outils** : `decisions` liste ce qui attend dans le projet, un point par plan, question, permission ou rapport
  bloqué (`path`, `number`, `kind`, `text`, `choices` en libellés, `since`, `critical`, `id`, une empreinte du point).
  `relay_decision` prend `id`, `decision` (`approve`/`refuse`, `answer`, `allow`/`deny`), `choice`, `text` et `quote`,
  la citation exacte des mots de l'utilisateur. Il passe par les mêmes verbes que le cockpit (`plan`, `keys`, `reply`,
  `batch-item` pour un élément de lot) ; les touches sont lues dans le menu du moment d'après le libellé, jamais
  fournies par le compagnon. Si l'empreinte ne tient plus, il refuse : relire `decisions`.
  Un plan déjà décidé (une ligne `sent` de `user_decisions` depuis le `since` de sa tâche) n'est plus un point, même si
  la ligne de la tâche dit encore « bloqué sur un plan » le temps que le hook ou le worker le relaie (`undecided`, #1792) :
  un plan, une seule carte.
- **La preuve** : `withDigest` (`packages/cockpit/core/api.ts`) voit le texte de l'utilisateur avant d'y ajouter le digest et les faits
  des agents ; c'est le seul point où l'on sait que le texte vient de l'utilisateur, par le cockpit authentifié. Il y
  est gardé, signé (HMAC sous `decisions.key`, que seul le serveur utilise). `provenBy` exige que la citation figure
  dans un tel message du même projet, signé, écrit après l'arrivée du point et il y a moins de 24 h
  (`QUOTE_MAX_AGE`), et qu'elle vise ce point (`decisionWords.ts`, #1995) :
  - elle nomme son numéro, avec ou sans dièse (« Oui pour 1990 »), lu dans le message entier : un numéro nu pris dans un
    plus grand, une date, une heure ou un montant ne compte pas ;
  - ou son message est le premier de l'utilisateur après celui du compagnon, dans la même conversation (la principale ou
    celle du fil à part), et la dernière question du compagnon ne nomme que ce point (« Oui vas y »). Le message auquel il
    répond est noté et signé avec lui à l'envoi (`questionAnswered`, `asked`, migration `130`). Une question sur deux
    points, un autre message entre les deux ou « ok pour tout » : refusé, et le refus dit au compagnon quoi demander.

  Un point reposé à l'identique garde les mots dits depuis sa première arrivée, moins d'une heure (`REASKED_MAX_AGE`, #1325). Ni le transcript (il contient du texte d'agent), ni
  un message tapé dans le terminal ne prouvent rien.
- **La délégation** : « délégation 8h » (ou « delegate 8h ») écrit dans le chat vaut, cité, pour tout point non
  critique pendant ces heures, sans numéro (`DELEGATION`).
- **Les points critiques** ne sont jamais relayés (`criticalOf`) : une commande à risque `high` (`analyzeBash`,
  `packages/agents/core/bashTree.ts`) ou refusée par une règle `deny` du Supervisor, un secret ou un `.env`, une question qui parle de
  déploiement, de prod, de suppression, de push ou de force. Un plan n'est pas critique : l'approuver n'exécute rien.
- **Journalisé et visible** : chaque appel, accepté ou refusé, est une ligne de `user_decisions` ; le chat de la tâche
  montre « Decided in the companion's chat: “…” (plan approved) ».
- **Needs you reste le filet** : un point reste dans *Needs you* jusqu'à ce que l'agent reparte ; l'utilisateur peut
  toujours répondre sur la carte.
- **Le résumé au fil de l'eau** : `passDecisions` (`packages/base/core/scheduler.ts`) repère chaque nouveau point, attend 60 s
  (`DEFAULT_DELAY`) pour regrouper, puis met **un** message en file (`prompts/decisions-waiting.md`, `holdMessage`) qui
  réveille un compagnon endormi, pas un compagnon en pause. Chaque point n'est dit qu'une fois (`told_at`) ; ce message
  porte les cartes, et la page `decisions.md` du skill dit au compagnon de n'y ajouter que ses avis.
- **Avec l'autopilote** : l'autopilote délègue d'avance une tâche entière ; `relay_decision`, point par point. Le plan
  d'une tâche en autopilote n'est pas un point (il est approuvé à l'arrivée) ; ses questions et permissions, si.

### Mise en veille d'une tâche et d'un compagnon inactifs

Sans activité depuis un jour (#924, `packages/code/lib/idle.sh`, décision `packages/code/core/asleep.ts`), l'agent d'une tâche et son front
s'arrêtent comme avec `stop` (session, worktree, branche et PR gardés) : la carte garde son étape, porte « en veille
depuis … » (`held=asleep:SINCE`) et ne compte plus dans `OMAC_MAX_AGENTS`. L'activité : le dernier statut de l'agent, la
carte regardée, le dernier message, le dernier commit ou checkout. Jamais en veille : une tâche qui t'attend ou
travaille, dont la CI tourne, que la boucle suit, de côté ou retenue. Tout ce qui rend du travail à l'agent le réveille
d'abord (`idle_wake`) : il reprend sa conversation ; une reprise qui échoue passe la carte en `start-stalled`. La stack
du checkout principal s'arrête aussi quand plus rien du projet n'est actif. Le compagnon s'endort après `OMAC_COMPANION_SLEEP_HOURS` (24, 0
jamais) sans message ni événement, sur sa conversation (#1689) ; pas en plein tour, ni quand il t'attend, ni pendant une
boucle ou une veille `wake` active (`watches.ts kept`), ni tant qu'un de ses fils à part
tourne. Sa ligne porte `held=asleep:SINCE` avec `paused=1` : une lune et « en veille depuis … » dans la liste Agents, « Réveiller » sur sa page. Lui écrire, un résumé de
décisions, une routine, un événement ou une anomalie le réveille (`omac orchestrator --wake-asleep`, ou
`sess_agent_send` qui passe par `orchestrator_wake`) ; le message montre « Réveil… » jusqu'à sa remise. Différence avec
*De côté* : pas de PR en brouillon, et la sortie est automatique.

Une session de tâche dont l'issue est close pour sûr (PR fusionnée hors de la boucle, issue fermée à la main) est
arrêtée par la passe `health` (`anomaly_session_closed`), sauf si son agent est en plein tour ou qu'une boucle mène
encore la tâche. Son worktree part avec elle s'il n'a ni commit absent du remote ni modification locale ; sinon il reste
et l'inbox dit ce qui y traîne.

### Une anomalie qui dure arrive au compagnon

`anomaly_tick` (`packages/code/lib/anomaly.sh`, #415, #416) relève ce qui cloche dans `anomalies.tsv` ; rien n'est notifié tant que ça
passe. Une anomalie ouverte depuis 600 s ou vue 3 fois est envoyée une fois au compagnon de son projet (prompt
`anomaly-relay` : `[omac] anomaly KIND KEY`, la preuve, et le renvoi à la page `anomaly.md` du skill), au plus 3 par
projet et par 24 h (`anomaly-relays.tsv`). Il la traite comme un bug signalé : reproduire, trouver ou écrire l'issue
(`omac anomalies link`), puis une question *Next* / *Hotfix* / *Ignorer* dans *Needs you* (`omac anomalies ignore
KIND KEY [--days D]`). Un défaut d'omac lui-même porte une ligne `Repo:` et son issue va chez omac.

## Boucle

`omac loop` (#261) fait avancer des issues seules, du démarrage au merge. La décision est `decide` (`packages/code/core/loop.ts`),
exécutée par la passe du Core (`packages/code/core/loopPass.ts`, worker `loop` du scheduler, seul écrivain de `loop.tsv` sous
`loop.lock`) ; le bash ne fait que ce qu'il est seul à savoir faire (relecture, QA, git, GitHub, réglages du projet,
primitive `loop-do`) ; le démarrage, la fusion, le nettoyage, le pull et le travail renvoyé à l'agent sont les flows du
Core, la barrière de l'autopilote, le handoff, le bilan, les checks, les notifications et le résumé sa passe. Une règle change dans
`decide`, rejouée par `tests/fixtures/loop/`. Les pas et leurs attentes sont dans [TRANSITIONS.md](TRANSITIONS.md).

- **Pas de logique en double** : la boucle lit les tâches (étape, statut de l'agent, rapport, PR, CI, mergeable) et
  n'agit que par les verbes du cockpit (démarrer, feedback, livraison, merge, nettoyage).
- **Les pas** : `queued` → `working` → `review` → `ship` (livré par omac à l'arrêt de l'agent ; sans remote GitHub,
  l'agent reçoit `loop-push` une fois) → `shipped` (CI ; rouge : le log part à l'agent, deux fois ; un conflit part en
  `loop-conflict`, jamais résolu par la boucle) → `ready` (merge avec `--merge`, sinon notification et attente) →
  `merged` (pull `--ff-only`, vérifications, nettoyage) → `done`, aussi quand le worktree est gardé : sa raison est sur la
  page de la tâche.
- **Sa tâche** : la ligne lit d'abord la tâche de son propre worktree (`path`), puis celle de l'issue : une PR de la
  même branche ouverte en relecture ferait une seconde ligne.
- **Adoption** (#377) : une issue dont le worktree existe est reprise à son stade, sans nouveau prompt ni place dans
  `--parallel`.
- **Arrêt sans rapport** (#1048) : un agent arrêté avec des changements fait l'objet d'une demande de livraison
  (`deliver-at-…`, 900 s de patience) ; un « Non livré » est renvoyé une fois à l'agent, puis la ligne passe *Needs
  you*. Jamais un merge d'un travail non livré. Des tests que l'agent dit en échec n'arrêtent pas la tâche : elle part
  en relecture avec le drapeau `tests-failed`, retiré quand ils repassent (#1323).
- **Pas de revue sans commit** : un rapport fini sur une branche sans commit met la ligne « à toi » (`nocommit`).
- **L'agent a fini** quand il est arrêté depuis l'entrée dans le pas, sans quoi l'ancien tour d'avant un feedback
  compterait. La CI n'est lue que si la tête de la PR est le `HEAD` du worktree. Un agent arrêté sans nouveau tour
  passe en `needs` (`stalled`) au lieu d'être attendu sans fin.
- **À toi, jamais répondu** : une question, une permission ou un plan, un setup retenu, un rapport absent, un conflit
  non résolu, une CI deux fois rouge, un merge refusé, un pull ou des vérifications en échec. La carte dit lequel. La
  boucle n'envoie aucune touche et ne répond à rien ; quand l'agent retravaille, la ligne reprend son pas (`back`).
- **Une place par issue en vol** : `--parallel K` (sinon `OMAC_MAX_AGENTS`) compte les issues démarrées et pas finies,
  « à toi » compris. En `serial` et `dependent`, une issue qui n'a pas pu démarrer retient les suivantes (#1285).
- **Une place par machine** (#1203) : en plus, une ligne ne démarre que si sa machine (celle de son Start, `imposedMachine`, ou celle où omac la place, #1204)
  est sous sa limite (`OMAC_MAX_AGENTS` pour le VPS, celle d'un worker sur sa carte Machines) et pas pleine en mémoire ;
  sinon elle attend `machine:NOM`, partagée par les boucles de tous les projets, et part quand la place revient.
  `omac loop requeue N` (primitive `loop-requeue`) remet une issue en file si elle n'a ni commit ni modification.
- **Relecture** (#472) : un `claude -p` éphémère (`loop_do_review`, `OMAC_REVIEW_CMD`, modèle `OMAC_CLAUDE_CODER_MODEL`)
  reçoit le seul dossier du prompt `loop-review` et finit par `omac loop approve` ou `omac loop feedback`. La
  conversation du compagnon ne la reçoit pas. `--review off` la saute.
- **Profils** (#488) : `auto` (K issues à la fois), `serial` (un développement à la fois : à `ready`, le créneau est
  libéré, `released` ; une PR libérée qui régresse passe `regressed`), `dependent` (la suivante attend le merge, le
  pull et les vérifications de la précédente ; elle reçoit un `loop-handoff` écrit sans agent). Ni rebase ni
  force-push, pas de PR empilée.
- **Projet sans CI** : `PROJECT_CI=off` (ou `OMAC_CI=off`) fait prendre la CI pour `not_required` (`ciOff`,
  `packages/code/core/loop.ts` ; `heededCi`, `packages/code/core/observe.ts`) : ni attente, ni CI rouge renvoyée, ni *À toi* pour la CI. Un dépôt
  sans workflow sur `pull_request` n'attend pas de check non plus (`runsCiOnPullRequests`, #1318). Une CI dont tous les
  échecs sont des jobs que GitHub n'a pas démarrés (refus de facturation : `failedUnstarted`, `packages/code/core/merge.ts`) n'est
  pas un échec du code : ni compté, ni renvoyé, ni bloquant pour `pr-merge` (`ci_unstarted`).
- **Vérifications après merge** : `PROJECT_CHECKS`, sinon `.omac-checks` du dépôt (omac n'en a plus : sa suite tourne la
  nuit, #1496).
- **Dans le cockpit** (`packages/code/web/src/Loop.tsx`) : une carte par boucle (son nom, `--name`), ses issues avec leur pas, la CI
  de leur PR, *Approve*, *Retry*, la raison d'un *needs you* ; la carte d'une tâche bouclée dit le même pas
  (`card.loop_step`). *Boucler…* du Backlog choisit les issues ; le détail règle profil, parallélisme, agent, mode,
  environnement, nom et merge. *Stop* demande confirmation ; *Clear* retire une boucle finie de `loop.tsv`, worktrees et
  PR intacts. Verbes `loop-start`, `loop-stop`, `loop-clear`, `loop-approve`, `loop-retry`, `loop-autopilot`.

## Actions

Les touches sont dans [KEYBINDINGS.md](KEYBINDINGS.md) ; les verbes et leurs contrats, dans [VERBS.md](VERBS.md).

| Étape | Actions |
|---|---|
| Backlog | démarrer (le formulaire de Start) · fermer (*not planned* / *completed*) · épingler en *Next* et ordonner · m'assigner · ouvrir dans le navigateur |
| À toi | la question de l'agent et ses choix en boutons, une réponse libre (même envoi que le chat) |
| En cours | ce qu'il dit et l'outil en cours ; interrompre |
| En review | « corrige » (envoie à l'agent la CI rouge, les commentaires ou le conflit) · merge (confirmé si la CI tourne ou est rouge) · ouvrir la PR |
| Prêt à merger | merge |
| De côté | *Reprendre* · *Abandonner* |
| À nettoyer | omac le fait seul après une fusion ; sinon nettoyer : worktree, front et session retirés ; l'issue fermée *completed* si la PR est mergée et l'issue encore ouverte |
| Revues demandées | relecture IA · ouvrir · merge |

- **Un retour sans agent vivant** relance un agent dans le worktree avec le retour et le contexte.
- **Abandonner** (*Discard*, flow `discard`, `packages/code/core/flows.ts`), depuis le détail seulement : ferme la PR, quitte l'agent,
  supprime le worktree et la branche, ferme l'issue *not planned*. Jamais un checkout principal ni une PR mergée.
  **Nettoyer** range une tâche finie et garde sa branche.
- **⌘N** ouvre le composeur d'issue (corps Markdown, brouillon IA en job), qui sert aussi à modifier une issue.

### Pousser, merger et nettoyer répondent au clic

La carte prend son état d'arrivée dès le clic (#1041, `packages/code/web/src/optimistic.ts`, règles dans `packages/code/web/src/moves.ts`) :
*Pousser* montre la branche poussée (`pushedView`), *Ship* et *Merge* l'étape d'arrivée (`SETTLED`), *Nettoyer* et
*Abandonner* retirent la carte (`HIDES`, `shownTasks`). Ces jobs n'ouvrent pas le panneau des jobs (`showsJob`) ; on n'en
entend parler que s'ils échouent : la carte revient à l'état et une notice (`jobNotices.ts`) dit pourquoi, avec
**Réessayer** (`/api/jobs/<id>/retry`). Ce qui est montré tient tant que le job tourne, puis jusqu'à ce que l'état le
confirme, 10 min au plus (`OPTIMISTIC_MS`), y compris quand le job n'est pas encore vu (une tâche sur worker lente à
répondre). Pendant tout ce temps, du clic à l'état confirmé, la tâche **attend son action** (`awaitsAction`, #1622) : le
bouton principal, le pied du contexte, le ⋯ et le bouton Fusionner du flux disent « en cours » (`WorkDots`, ce que fait
le job, sinon « en attente de confirmation d'omac… ») et aucun bouton de l'ancien état ne revient (`useAwaitedAction`,
`Delivery.tsx`). Pour qu'elle confirme vite, un commit ou un push sur un worker fait relire son git aussitôt
(`lookAgain`, `worker.ts`), et des faits git qui changent reconstruisent l'état sans attendre le tick
(`SCHEDULER.stateMoved`), comme un ref local qui bouge (`branchesMoved`).

Une seconde action de carte (commit, test, deliver, push, ship, draft, merge, clean, discard, un texte du chat) sur une tâche
occupée est **mise en file** derrière la précédente (`QUEUED_VERBS`, `packages/base/core/jobs.ts`), jamais lancée en parallèle ; les
autres actions sont refusées (409). Un redémarrage laisse d'abord finir l'action en cours, 30 s au plus (#1950), puis reprend un flow là où il en était ; une action encore en
file revient `failed` (« The server restarted before this action ran »).

### Livrer depuis le contexte d'une tâche

L'onglet **Suivi** du panneau d'une tâche en worktree dit où en est l'agent, puis sa livraison en lignes, et propose un
seul geste à son pied (#1046, #2027). Sous **Livraison** (à droite, « Vers main », la base de la tâche) : la branche avec
ses +/− (un clic ouvre le Diff), le dernier commit et où il en est (`branchFact` : modifications à committer, commits à
pousser, poussé), les tests qu'omac a lancés (`TestsLine` : verdict et durée, la sortie dépliée d'un clic, en citron quand
ils sont plus anciens que le dernier commit), la PR avec sa CI, puis la revue et la fusion quand il y en a une
(`stepShown`). Sous **Où elle tourne** : la machine, le modèle et le mode, le compte du pool (un menu quand il y en a
plusieurs), le dépôt, l'issue, et les avertissements de la machine.

Le **pied** du panneau, sous le corps qui défile, a un bouton : la prochaine étape du travail (`nextDelivery`,
`packages/code/web/src/delivery.ts`, parmi les gestes de `deliveryActions`) : Committer tant que l'arbre est modifié,
puis Pousser la branche (avec ↑N), puis Créer la PR ou Mettre à jour la PR ; rien à livrer, « Voir la PR #N » ouvre
GitHub, sinon Tester. Les autres gestes vont dans son menu ⋯, qui s'ouvre vers le haut (Relancer les tests, Créer la
PR quand le push est le premier geste…). Quand le front tourne, « Ouvrir le front » est à côté du bouton. L'onglet Diff
garde ce pied.

**Sans barre, à côté du chat** (1100 px et plus, `useBeside`, `packages/code/web/src/Detail.tsx`) : la tâche ouverte n'a
pas de barre au-dessus de la conversation (`.task-main.bare`). Ses actions (`useTaskActions`, les mêmes que la barre des
écrans plus étroits dessine avec `Actions`) sont un ⋯ au bout des onglets du Contexte, avant ⤢ (`TaskMenu`, son menu placé
fixe sous lui car les onglets défilent) : la prochaine étape d'abord, les secondaires, les pages du front, le menu, puis
Abandonner et Quitter l'agent à part. La prochaine étape de la tâche, quand ce n'en est pas une de la livraison (Push et
Ouvrir la PR, `DELIVERED`), prend la place du bouton du pied (`lead` de `DeliveryFoot`) : Merger, Nettoyer, Reprendre
ailleurs, un job en cours (grisé, ce qui tourne) ; l'étape de la livraison passe alors en tête du ⋯ du pied. Le checkout
principal, sans livraison, a ce seul bouton pour pied.

- **Committer** (arbre modifié) : le formulaire s'ouvre au-dessus des boutons, un message proposé sans appel de modèle
  (dernière phrase de l'agent, sinon les fichiers : `commit-proposal`). Primitive `commit`, avec les gardes de
  `omac report` (`proof_commit_all`, `packages/code/lib/proof.sh`) : identité git, aucun `.env*` indexé, hook `pre-commit`.
- **Pousser**, **Créer la PR**, **Mettre à jour la PR** : verbes `push` et `ship`. Un arbre modifié n'offre que
  Committer : `ship` le refuse.
- **Tester**, quand le projet a enregistré sa commande (`PROJECT_TEST` ; vide, une valeur trouvée est proposée, jamais
  lancée : `detectTestCommand`, `packages/code/core/testCommand.ts`). Primitive `test-run`, 540 s au plus ; le run est un fait de la
  tâche (`test_runs`, `GET /api/tests`). Il ne bloque jamais une livraison.

La section **Environnement** (`environmentView`) tient sur une ligne : « Non démarré » et un **+** (`restart-front`), le
loader pendant un lancement, puis le lien du front ; un environnement qui n'a pas monté (`held=stack-failed:…`) met
son message en rouge, sans mettre la tâche en attente (#1320), et le **+** réessaie. Le front du compagnon ne démarre
pas de lui-même (#1179) : Logs › « Démarrer le front ».

**Une tâche dont le worker est perdu** (#1157, `held=worker-lost`) est *Needs you*, jamais relancée seule. **Reprendre
sur…** choisit le VPS ou un worker en ligne et dit avant ce qui sera perdu (les commits non poussés, les changements
restés sur la machine) ; le menu ajoute **Attendre** et **Abandonner**. Voir [WORKERS.md](WORKERS.md).

**Une tâche dont l'agent est mort en plein travail sur son worker** (#1964, `held=agent-gone`) est *Needs you* : **Relancer**
(l'action principale) lui envoie de reprendre où il en était ; tout message envoyé ou en file le relance aussi.

**Un seul lien pour le cockpit, l'agent et les captures** (#1071) : `front_url PORT` (`packages/code/lib/front.sh`) donne l'adresse du
front, le nom MagicDNS quand `tailscale serve` le relaie (`OMAC_FRONT_HOST=tailscale`), sinon `http://localhost:PORT`.
Le prompt de l'agent (« Front link »), `omac check` (`CHECK_FRONT_URL`, en premier sous « Test on ») et les captures
prennent la même.

### Le menu `/` du champ de conversation

Taper `/` dans le champ d'une tâche ou du compagnon liste les skills et commandes de son agent (#1296, verbe `commands`,
lu à l'ouverture) : ceux qui commencent par le texte tapé, puis ceux qui le contiennent. ↑/↓ choisit, Entrée ou Tab
écrit `/NOM `, Échap ferme. Pour une tâche de worker, `board_commands` lit la copie de son transcript sur le VPS. Un
texte qui commence par `!` est une commande Bash lancée par le verbe `shell` (#816, `packages/agents/core/shell.ts`), jamais envoyée à
l'agent : le chat montre sa sortie et son code ; le champ passe en avertissement.

### Le fil de conversation ne saute pas

Pendant un tour, un élément nouveau (outil, carte, message) n'arrive qu'**après le dernier bloc** (#1080), jamais au
milieu ; un bloc affiché ne disparaît pas et ne change pas de hauteur d'un coup. Les étapes de l'agent (`AgentSteps`,
DESIGN.md) se replient en douceur dès qu'il parle ; une carte laissée par un appel ferme leur groupe, pour qu'aucune étape
ne pousse au-dessus d'elle. La carte « Fichiers modifiés » n'est fermée que par un message à toi qui a sa propre photo
(`turnBoundaries`, `TurnFiles`). `journalKeys` (`packages/cockpit/web/src/conversation/chatLayout.ts`) et son test rejouent les deltas
d'un tour. Le défilement ne bouge pas quand le haut du fil change (`Scroller`, #1015) ; une
pastille « ↓ Dernier message » ramène en bas.

Ce que tu envoies **reste en bas du fil**, à sa place, sur ordinateur comme sur téléphone, et le ramène à sa fin (`sent` de
`Scroller`). Quand une étape ou du texte arrive, le fil **glisse** vers sa fin au lieu de sauter (`glider`,
`packages/cockpit/web/src/conversation/stick.ts`, le même pour le chat et le panneau d'un fil) : à chaque image il parcourt une
part de ce qui reste. Plus d'un écran de retard, il saute à un écran de la fin puis glisse ; à l'ouverture, dans un onglet
caché ou sous mouvement réduit, il y est d'un coup. Quand la boîte change de hauteur (le clavier), il garde sa distance à
la fin. Remonter, même un peu, l'arrête aussitôt ; descendre avec lui non (`leavesEnd`) ; un doigt posé le retient.

Une étape en direct vient de l'activité de l'agent, puis son appel dans le transcript prend sa place, par son rang dans le
groupe (`stepGroups`, `StepKeys`). « Je réfléchis » entre deux appels vient de `thought`, l'heure de fin que le lecteur de
transcript pose sur l'appel suivant ; les mots de la réflexion ne sont jamais servis. Un message envoyé pendant que l'agent
travaille reste sous ses étapes. Un texte arrivé d'un bloc par le flux s'écrit mot à mot (`arrivedText`, `writesFrom`), et le
message lu du transcript reprend l'écriture où en était le direct.

### Le chemin d'une tâche vers main

La section **Livraison** du panneau d'une tâche est son **chemin** vers sa base (`packages/code/web/src/TaskFlow.tsx`,
#1612, en lignes à filets depuis #2027) : branche, dernier commit, tests, PR (et ses checks), revue, fusion, les deux
dernières seulement quand elles existent (`stepShown`, testé dans `taskFlow.test.ts`) ; la carte d'une tâche et la liste
des Agents gardent les cinq points de la ligne compacte. `taskFlow` (`packages/code/web/src/taskFlow.ts`) lit l'état de
chacune dans les colonnes de la tâche (`issue`, `branch`, `ahead`, `pr`, `ci`, `checks`, `draft`, `review`, `mergeable`,
`stage`, `merged_at`) et la couleur de sa valeur le dit : verte faite, à l'accent en cours, citron en attente, rouge en
échec ; rien n'est inventé. La PR s'ouvre sur GitHub, la branche ouvre le Diff.

Une PR prête à fusionner porte son bouton principal sous les lignes, « Fusionner la pull request » (la fusion de
`mergeTask` ; le pied du contexte ne la répète pas). Pressé, ou une fusion lancée ailleurs (la boucle, la barre), la carte
la joue (`mergePhase` décide de la phase, testé dans `taskFlow.test.ts`) : le bouton passe au gris avec ses points
(« Fusion en cours »), la ligne dit « Fusion de N commits dans main » et les commits du fil (`commitsOf`) arrivent l'un
après l'autre sous elle. Fusionnée,
« N commits fusionnés dans main » (repliable sous son chevron) et les fichiers fusionnés en pastilles. La phase suit l'état
réel : la carte ne dit « Fusionnée » qu'une fois `merged_at` lu, et revient à « prête » si la fusion échoue. Les durées
sont celles du design system (`--motion`, `--motion-slow`) ; sous `prefers-reduced-motion`, les mêmes états sans mouvement.
Le même chemin en une ligne de cinq points se lit sans mots sur l'accueil d'un projet, avec l'étape qui demande un regard. Le checkout principal garde ses lignes (dépôt, branche, modifié).

Une réponse de l'agent se lit d'un trait : ses lignes entre deux outils se suivent comme ses paragraphes, plus serrées qu'un tour du suivant, et seule sa dernière ligne porte Copier (toute la réponse) et l'heure, au survol (toujours au doigt), comme les actions sous ta bulle ; tant que l'agent travaille, rien (`replyEnds`).

### Le fil de l'agent, reconstruit par omac

En tête du contexte d'une tâche, le **fil** (`packages/cockpit/web/src/AgentTrail.tsx`, #1056) dit où en est l'agent : une ligne courte par
étape (faite, en cours, à faire, qui attend ta réponse), sa durée, et sous l'étape en cours ce qui vient de se passer. En
tête (`track`, `trail.ts`), l'étape en cours en grand sous « Étape 3 sur 7 », le temps en tout, et une barre d'un segment
par étape ; des étapes déduites (sans liste) n'ont ni total ni barre : personne ne sait combien il en viendra. C'est la source de vérité de « ce que l'agent fait » ; il existe sans `omac report` ni appel de
modèle. `GET /api/activity?path=` le bâtit (`packages/conversation/core/activity.ts` pour les faits, `packages/conversation/core/trail.ts` pour le fil) ;
`packages/cockpit/web/src/trail.ts` décide de la lecture.

- **Étapes** : la liste de travail de l'agent (TodoWrite, TaskCreate/TaskUpdate, `update_plan`), lue par
  `packages/conversation/core/conversation/transcript.ts`, en forme courte (`activeForm`) sinon longue ; la longue n'est montrée que si elle
  ne fait pas que redire le titre (`restates`). Le prompt d'issue demande des titres impératifs de 3 à 6 mots. Sans
  liste, des étapes déduites des appels d'outil, les huit dernières ; lire et chercher n'en font qu'une, « Explorer »,
  montrée seulement pendant que l'agent y est.
- **Compteur d'étape** (#1785) : un « n / m » que l'agent écrit à la fin d'une étape, ou un « n unités » mis à part
  (tiret, deux-points, parenthèses : « Lire la feuille — 40 URL »), sort du libellé dans `count` (`stepCount`) ; l'étape
  reste la même quand le compteur avance. Le fil d'une tâche le met dans sa marge, la carte d'un agent dans le chat en
  fils (`Threads.tsx`) à droite du libellé, comme le nombre d'une étape déduite.
- **Commande en cours** (#1785) : la dernière commande shell lancée depuis ton dernier message, tant que l'agent
  travaille (`runningCommand`, `trail.command`) ; la carte d'un agent la montre sous l'étape en cours avec son chrono,
  coupée d'une ellipse (entière au survol), et relit le fil toutes les 5 s tant qu'il travaille.
- **Le plan approuvé est le fil** : le dernier ExitPlanMode approuvé (`approvedPlan`), tant que l'agent n'écrit pas sa
  liste ; ensuite `reconcile` lit sa liste contre le plan : étapes du plan, et celles que l'agent ajoute,
  sans les distinguer (celles qu'il abandonne ne sont pas montrées), ou « L'agent a réécrit le plan ». **Reprendre depuis ici** envoie l'étape et les suivantes.
- **Faits sous l'étape** : chaque fait daté (fichier modifié, test ou lint et son verdict, commit) va à l'étape en cours
  à son heure. Un clic sur une étape ouvre la conversation au message où elle a commencé.
- **Livraison**, la dernière étape, tenue par omac : tests, push, PR, CI, décision attendue ; citron quand elle
  attend une décision, rouge avec la raison quand omac n'a pas pu livrer. Dans le panneau de la tâche, c'est la ligne
  « omac » de Livraison (`DeliveryLine`), là que pendant qu'omac livre, attend quelqu'un d'autre que la fusion ou a échoué : la fusion a sa propre ligne.
- **Direct** : le fil se relit quand le travail bouge, au plus toutes les 5 s, sur le flux du chat.
- Là où le contexte n'est pas à côté (téléphone, moins de 1100 px), le fil est au pied de la conversation.

D'où vient chaque fait :

| Fait | Source |
| --- | --- |
| Tests et lint lancés | les messages `tool` du transcript, 20 au plus ; une commande est un test si elle contient la commande `test` du projet, sinon selon `packages/conversation/core/proofPatterns.json` (une seule définition, lue aussi par `board_proof_summary`) |
| Échoué / périmé | `is_error` du résultat / un `Edit` ou `Write` après l'exécution |
| Lancé par omac | la dernière ligne de `test_runs` (bouton Tester), qui l'emporte au commit de `HEAD` |
| Fichiers, commits, non commité | le verbe `activity PATH` (`worktree_activity`, primitive `git-read`) : git contre la base |
| CI | `ci` et `checks` de la tâche |
| Question | le dernier `AskUserQuestion` sans réponse, sinon la question du rapport |

**Le contexte d'un compagnon** (`packages/code/web/src/ProjectContext.tsx`) dit son projet : **Projet** (Réglages du
projet, qui ouvre sa page, et Modifier les fichiers .env, #1402), **Sessions** (ses autres agents : tâches, sessions
libres, avec ce qu'ils attendent de toi ou l'heure de leur dernier changement) et **Routines** (par heure, en
rouge quand la dernière exécution a échoué, estompée en pause), chaque ligne ouvrant ce qu'elle ouvre dans la vue Agents.

**Les onglets du panneau d'une tâche** (`packages/code/web/src/ContextTabs.tsx`, #2027) portent leur nom : **Suivi** (le
fil, la livraison, où elle tourne ; « Contexte » pour un compagnon), **Plan** (« Plans et questions »), **Diff** pour une
tâche en worktree (#1122 : le diff complet de la branche depuis sa base, committé ou non, `worktree_diff` sur
`checkpoint_tree`, primitive `git-read`), puis seulement quand ils ont quelque chose **Artefacts**, **Navigateur**, **Mac** et
**Captures**, et **Commandes**. Trop nombreux, ils défilent, celui qui est ouvert gardé en vue ; la cloche « Me prévenir »,
⋯, ⤢ et × restent à droite. Le diff d'un tour (`TurnDiffPanel`) reste un panneau à la place du chat.

**Un push qui n'est pas passé** (#2066) se lit au pied de ce panneau, au-dessus du bouton qui pousse à nouveau, et au-dessus
du champ du chat quand le panneau n'est pas à côté (téléphone, chat seul) : la raison donnée par git, traduite quand
`pushCause` (`pushFailure.ts`) la reconnaît, et quoi faire. La ligne part au push suivant. La cloche garde les mots de git.

**Une annonce** (`toast`, `toasts.ts` et `Toast.tsx`, #2112) se pose en bas à droite, à la taille de ses mots ; au téléphone
(sous 900 px), en haut au centre de ce qui est visible, clavier ouvert compris. Elle ne couvre ni le champ de message ni les
boutons au pied d'un panneau : elle monte de ce qu'il faut pour être juste au-dessus de ce qui porte `data-foot`
(`toastLift`) ; un nouveau pied de panneau prend cet attribut. Elle part après 2,5 s, 6 s avec une action, son anneau se
vidant d'autant ; un échec reste jusqu'à son ×, sa raison sur une seconde ligne quand son texte la sépare (`failureParts`),
et le même échec redit prend la place du premier. Trois au plus s'empilent, une quatrième fait partir la plus ancienne ; sous
le pointeur, le focus ou un doigt posé dessus, la pile se déplie et le temps s'arrête pour toutes. **Un message refusé** revient dans le champ et reste dans le chat avec *Renvoyer* ; parti de l'un, il quitte
l'autre, et ce qui a été tapé entre-temps reste (`resend`, `attaching.ts`).

- **Diff** (`DiffView` en `listed`) : le nombre de fichiers et les totaux, puis une ligne par fichier, repliée ; un clic
  l'ouvre sur place, un clic sur une ligne la commente pour l'agent. Les fichiers déjà commentés sont ouverts. Le compte à
  côté du nom de l'onglet est celui de la dernière lecture, tant que la branche n'a pas bougé (`useDiffCount`) : aucune
  requête de plus.
- **Commandes** : une seule liste (`mergeCalls`, `conversation/toolCard.ts`) des outils du chat et des commandes du journal
  des hooks (`GET /api/task-commands`), chacune une fois, celle en cours en premier ; Toutes ou Échecs, avec leurs
  comptes ; un clic déplie la sortie.
- **Navigateur** (#2081, `BrowserTab.tsx`, maquette `docs/mockups/navigateur-unique.html`) : une barre, deux pages.
  - **Ta page**, à l'ouverture : le site de la tâche en cadre, son adresse, précédent, suivant, recharger, Ordinateur /
    Téléphone, Relancer le site, Ouvrir dans mon navigateur, et les pages à tester en menu sous l'adresse. Trop étroite, la
    barre range ces outils dans ⋯. Arrêté, le site propose **Relancer le site** (`restart-front`) ; au démarrage,
    « Démarrage de l'environnement » puis « Création de l'URL », au-dessus de ses logs ; le cockpit sonde lui-même les deux
    adresses (`GET /api/front`, `packages/code/core/frontProbe.ts`). Une page que le cockpit ne peut pas encadrer (front local
    vu d'un autre appareil, http sous https, `X-Frame-Options`, `frame-ancestors`) le dit avec **Ouvrir le front**
    (`packages/code/web/src/frontState.ts`).
  - **La pastille** dit où est l'agent (« sur /fr/panier », un autre site par son hôte, au repos, navigateur fermé). Un clic
    le **suit** : sa page en direct, liseré, curseur, geste en cours, ce qui s'est passé, et **Prendre la main**. Au repos
    (#2079) ou fermé, elle ouvre sa dernière page, sans relancer Chrome.
  - **Défiler ou cliquer** sur sa page ramène sur la tienne, à la même adresse quand elle est du même site, avec **Suivre à
    nouveau** ; ce geste n'est envoyé à aucune des deux pages. **Quitter** rend ta page comme tu l'as laissée. Avec la main,
    tout va à sa page et rien ne quitte le suivi ; liaison coupée, seul le bouton quitte.
  - Sous 1100 px, l'onglet et la ligne « Navigateur » sous le fil l'ouvrent en plein écran.
- **Désigner** (#1111) : un mode sélection sur ta page ; chaque élément choisi reçoit une pastille et une
  demande, puis **Envoyer (N)** fait un seul message à l'agent (`packages/code/web/src/pickMessage.ts` : URL, largeur, sélecteur,
  texte, attributs, styles, capture). Pour atteindre le DOM d'une autre origine, `omac serve` (le démon sur un worker) place
  un relais devant chaque front (`packages/code/core/frontRelay.ts`, port du front + 20000) qui ajoute un écouteur inerte
  (`packages/code/serve/relay/listener.js`) ; il n'agit que sur un message portant une clé que seul `GET /api/front`
  (authentifié) donne.
- **Captures** : **Prendre des captures** (`proof PATH capture`, en job, annulable) puis les PNG du dossier de preuve en vignettes, leur nom,
  leur date (`shotTimes` de `GET /api/previews`) et leur taille ;
  un clic ouvre la visionneuse (`packages/cockpit/web/src/ImageViewer.tsx`).

### Chaque outil de l'agent est une carte vivante

Dans le transcript d'un sous-agent et les panneaux de QA, un tour d'outils est une carte repliée
(`packages/cockpit/web/src/conversation/ToolRun.tsx`, #1058), chaque outil une carte ; dans le chat, ce sont des étapes (#2053). Le lecteur de transcripts garde de chaque message `tool` : `args` (bornés, masqués), `ended` et `status`
(`ok`/`failed` ; sans eux l'outil tourne), `result` (le début et la fin, masqués). `slimResult` garde le résultat d'un
outil réussi sous forme mince (une image devient `[image]`) : le poids servi au chat reste borné.

**Jamais un secret** (`packages/conversation/core/conversation/secrets.ts`, avant toute coupe) : les valeurs des `.env*` du worktree, les
formes de jetons connues (celles de `redact_secrets`, `packages/code/lib/anomaly.sh`), `NOM=valeur` quand le nom dit clé, jeton,
secret ou mot de passe, `--secret`, `Bearer …`, masqués en `••••`. Le résultat d'un outil qui nomme un `.env` n'est pas
gardé.

Les règles d'affichage sont pures (`packages/cockpit/web/src/conversation/toolCard.ts`, testées) : sans résultat, un outil est *en
cours* tant que l'agent travaille et que son tour est le dernier, sinon *interrompu* ; le minuteur est local, aucune
requête. ✓ réussi, ✕ « Échec » (jamais la couleur seule) ; un outil échoué s'ouvre. Le groupe dit « 7 outils · 1 min
12 », les échecs en rouge. Une commande de test qui dépasse 540 s passe en citron. Démos : Réglages › Design system ›
Chat.

### Aperçus des fichiers HTML d'une tâche

L'onglet **Artifacts** montre aussi, sans rien demander à l'agent (#1032), les `.html` que la branche ajoute ou modifie
et les pages `--view` du dernier rapport.

- **Liste** : `GET /api/previews?path=` (`packages/code/core/preview.ts`, verbe de lecture `previews`, `worktree_previews` par la primitive `git-read`) rend
  `{ key, files, views, shots, attachments }`.
- **Fichiers** : `GET /api/preview/KEY/CHEMIN`. Un cadre ne peut pas envoyer le jeton : `key` est un HMAC du chemin de
  la tâche sous un secret tiré au démarrage du serveur, valable pour ce seul worktree. Refusé (403) : un chemin absolu,
  `..`, un segment caché (`.git`, `.env`), une extension hors liste, un lien symbolique qui sort du worktree.
- **Cadre** : `iframe sandbox=""` sur l'adresse de la page, réponse sous `Content-Security-Policy: sandbox;
  default-src 'none'` (images, styles, polices et médias de `self`). Les pages `--view` s'ouvrent en `srcdoc` sous la
  politique de `packages/cockpit/web/src/pageView.ts`. **Largeur téléphone / large** passe à 390 px.

### Appel du compagnon à l'API du cockpit

Ce que le compagnon n'a pas en outil dédié (mettre à jour un worker, un réglage…), il le demande par l'outil
`cockpit_action` (#1421, `packages/conversation/core/mcp.ts`), jamais par `curl` avec le jeton du cockpit. Pas de liste de routes : la carte
décide, au cas par cas.

- **`GET`** : lu tout de suite par le Core avec son jeton (`cockpitCall`, `packages/conversation/core/cockpitActions.ts`).
- **`POST`** : rien n'est exécuté. C'est une proposition du type `cockpit` (ci-dessous) : la route telle quelle, le
  corps modifiable ; acceptée, l'appel part côté serveur avec le jeton du Core et le compagnon reçoit le code et le corps.

### Les propositions d'un agent

Un agent qui veut écrire hors d'omac (un ticket, un mail, un rendez-vous, un document, un appel au cockpit) le
**propose** par l'outil MCP `propose` (#1469, rôles `orchestrator` et `task`) : le type d'action, ses champs, sa raison et
le texte source utile. Rien ne part sans toi.

- **Les types** : une brique enregistre ceux qu'elle sait exécuter (`registerProposalKind`,
  `packages/conversation/core/agentProposals.ts`, comme `registerTool`) : leurs champs, ceux que tu peux modifier, leur
  vérification et leur exécution. Un produit ajoute les siens dans les modules qu'il charge déjà (`OMAC_MCP_TOOLS`,
  `OMAC_SERVER_MODULES`). Le compagnon les lit par `propose` avec `kinds: true`.
- **La carte** (`packages/cockpit/web/src/ProposalCard.tsx`, sur `DecisionCard`), sous l'appel dans le chat de l'agent et dans la boîte
  (dossier « À valider », non lue tant qu'elle attend) : une phrase de ce qui va se passer (`say`, une clé i18n et ses
  paramètres que donne `packages/conversation/core/proposalSummary.ts` : pour Asana, Gmail, un agenda ou HubSpot, le
  titre, le projet, le destinataire, la date ; sinon l'action et l'endroit), la raison de l'agent dessous, les champs et la
  source repliés, Accepter / Modifier / Refuser ; son numéro (« N° 489 », l'`id` que rend `propose` et que citent les
  agents, #1858, `ProposalNumber`) à côté de son libellé, dans le chat, À traiter et l'accueil du projet ; les libellés du type et de ses champs sont des clés i18n (`key` de
  `registerProposalKind`), un type sans clé garde ses noms bruts ;
  Modifier ouvre les champs modifiables, revérifiés par le type. Ce que l'agent a proposé dans un même tour (`grp`, son
  tour) s'accepte d'un coup (« Tout accepter »). Routes : `GET /api/agent-proposals/:id`, `POST
  /api/agent-proposals/answer`, `POST /api/agent-proposals/accept-group` ; domaine `agentProposals`. Ces deux routes
  répondent dès la réponse enregistrée (`answerProposalSoon`, `acceptGroupSoon`) : la carte reste « en cours »
  (`accepted`) le temps de l'action, qui se poursuit côté Core, et l'agent est prévenu à sa fin. Une tâche lancée
  par sa carte dure souvent plus que les 30 s qu'attend la page (issue créée, backlog synchronisé, worker mis à jour
  d'abord : 96 s pour #1703) ; avant, la page abandonnait la requête et Safari affichait « Fetch is aborted » (#1703).
- **Une action à faire à la main** (#1504) : ce qu'aucun connecteur ne fait (se connecter à un compte avant sa
  désactivation, ajouter un membre à une équipe, un réglage dans une console) est le type `manual` : `action`, `where`
  et `steps` (multiligne, montré sur la carte, non modifiable : #1857). Rien ne s'exécute : « C'est fait » dit à
  l'agent que c'est fait, « Je ne le ferai pas » que tu ne le feras pas. **Envoyer à l'agent** (#1857, décision
  `agent`) la confie à l'agent qui l'a proposée (la tâche, sinon le compagnon du projet, réveillé) : la carte passe
  « Chez l'agent » (`accepted`, sans run), l'agent reçoit « the user hands it to you » avec les champs, la fait avec ses
  outils puis rend compte par l'outil MCP `proposal_report` : fait → « Faite par l'agent » avec ce qu'il a fait ;
  impossible (connexion, 2FA, droit absent) → la carte revient dans À traiter, « Rendue par l'agent » avec sa raison.
  L'étape vient d'une seule règle du Core (`handedStage`, champ `handed` de chaque proposition), que le fil et À traiter
  lisent.
- **Une routine pour une demande répétée** (#1541) : le type `routine`, proposé par la routine « Repeated requests »
  du projet quand l'utilisateur demande la même chose au compagnon au même moment chaque jour ou chaque semaine
  (« Vous demandez le résumé du pipeline chaque lundi vers 09:00 : en faire une routine ? »). Nom, cron, modèle et
  prompt se modifient ; la source liste les demandes vues. Accepter crée la routine ; un refus vaut pour cette demande.
- **Un skill pour une demande répétée sans heure fixe** (#2062) : le type `skill`, proposé par la même routine (« En faire
  un skill ? », `packages/cockpit/web/src/SkillProposal.tsx`) : ce que tu demandes, son nom, quand il s'utilise, les
  messages vus avec leur jour (les trois derniers, puis tous) et son texte replié. Modifier ouvre le nom, l'usage et le
  texte ; un nom déjà pris est dit sur la carte, qui reste ouverte. Créé, elle dit comment s'en servir (`/nom`, ou
  redemander comme d'habitude) et qui le lit ; un refus vaut pour la demande, même reformulée.
- **Le ménage des leçons** (#2086) : le type `lessons` (`packages/cockpit/web/src/LessonsProposal.tsx`), proposé par le
  compagnon quand les leçons du projet approchent de leur budget : une ligne par leçon à archiver ou groupe à fusionner,
  avec sa raison, toutes cochées. Décoche ce qui reste tel quel, le bouton compte le reste. Une leçon archivée se restaure
  dans Projet › Leçons, où celles qui n'entrent plus dans les briefs portent « Pas donnée aux agents ».
- **Une tâche à lancer** (#1597) : lancer une tâche est ta décision ; le compagnon, un agent de tâche ou le tri ne la
  demandent plus en texte (« je lance #N en plan-code ? ») mais proposent une carte de type `task`
  (`packages/code/core/taskProposal.ts`) : `project` (son nom ou sa racine), `issue` (une issue existante) ou `title` et
  `body` (une issue à créer), `repo` (le rôle du dépôt dans un projet qui en a plusieurs, le principal sinon), `mode`
  suggéré (`code`, `plan-code`, `plan`) et `mode_why`, `source` (le lien d'où vient la demande), `machine` (celle que
  l'utilisateur a nommée par `@`, #1746 ; vide : celle du projet, modifiable sur la carte). La carte
  (`packages/code/web/src/TaskProposal.tsx`, dessinée par la brique code via `registerProposalBody` de `ProposalCard.tsx`)
  montre le projet avec sa planète, le numéro et le lien GitHub d'une issue existante ou le titre et la description
  (Markdown, repliée) d'une nouvelle, puis le mode et le dépôt en sélecteurs toujours visibles, la suggestion de l'agent
  marquée « suggéré » et sa raison dessous ; une issue existante fige son dépôt. **Lancer** crée l'issue si besoin dans le
  dépôt choisi, puis la lance comme l'outil `start` (le worker du projet, le backlog synchronisé d'abord), dans le mode
  choisi ; **Modifier** ouvre titre et description. L'agent reçoit « #N started in plan-code in omac… » ou l'échec et
  sa raison ; la carte lancée a le lien vers la tâche.
- **Une PR à fusionner** (#1734) : le compagnon qui a relu une PR et l'a testée sur l'arbre fusionné avec sa base ne
  demande plus « je fusionne ? » en texte mais propose une carte de type `merge` (`packages/code/core/mergeProposal.ts`) :
  `project`, `repo` (son rôle), `pr` (numérique) et `pr_url`, `issue`, `title`, `head` (le commit relu, un
  SHA court complété avec celui que la table `prs` connaît ; sans lui, ce dernier), `review` (Markdown court), `tests`
  (`[{name, ok, detail}]` ou un texte) et `tree` (l'arbre testé), `captures`, `after` (`none` par défaut, `update` ou `update-restart`). La carte
  (`packages/code/web/src/MergeProposal.tsx`) montre le logo GitHub, le numéro de PR cliquable, le projet, l'issue, la
  relecture, les tests en cases vert/rouge et ce qui suit ; si la tâche de la PR a un autre `pr_head` que le commit relu,
  elle le dit. omac y ajoute lui-même « Page non vue : » et la raison (`unseen`, `unseenPage.ts`, #2059) quand la tâche a
  changé l'interface sans que sa page ait pu être vue ; la fusion reste possible. **Fusionner** lance le flow `merge` (primitive `pr-merge` avec `--match-head-commit` sur le commit relu :
  un nouveau commit est refusé, « à relire »), puis `omac update` ou `omac update --restart` (en attente si une mise à jour tourne déjà, la carte le dit, #1988) ; l'état passe par
  « Fusion… » puis « Fusionnée, omac redémarre » ou la raison du refus. **Renvoyer avec des retours** ouvre un champ :
  c'est un refus avec texte, que le type met en file (`holdMessage`) pour l'agent de la tâche de la PR (crochet
  `refused` de `ProposalKind`) ; le compagnon en est informé.
- **Une question à trancher d'abord** (#1504) : `propose` prend `question` ; la carte la met en tête avec un champ de
  réponse, envoyée avec Accepter ou Refuser (`reply` de `POST /api/agent-proposals/answer`), gardée
  (`agent_proposals.question`, `agent_proposals.reply`) et donnée à l'agent avec la réponse.
- **Une carte coupée par un redémarrage** (#1988) : l'avancement de l'exécution est gardé (`agent_proposals.progress`,
  migration 129 : `began`, puis ce que le type note, comme l'issue créée). Au démarrage, `settleInterrupted`
  (`agentProposals.ts`), seule règle, règle chaque carte acceptée restée sans résultat, et la relit toutes les 15 s tant
  que ce qu'elle avait lancé peut encore finir. Pas commencée : exécutée. Commencée : le crochet `interrupted` du type
  cherche la preuve (la tâche ou son démarrage journalisé, l'issue au même titre relue sur GitHub, la PR fusionnée, le
  message remis au compagnon, la tâche nettoyée, la routine enregistrée). Prouvée : la carte le dit. Sûrement pas faite, ou
  sans risque à refaire (une fusion, qui regarde d'abord) : exécutée. Sinon la carte revient à l'utilisateur
  (`undecided`, « À vérifier », la raison, Réessayer ou Écarter), le compagnon en est informé sans tour : un mail, un
  message Slack, un changement Asana, un événement ou un appel du cockpit ne repart jamais seul. Une carte d'avant la
  migration n'est jamais exécutée d'elle-même.
- **L'importance et l'échéance** (#1506) : `propose` (tous ses rôles) prend `importance` (0 bruit, 1 normal par
  défaut, 2 important, 3 critique) et `due` (une date ISO, due en fin de journée, ou une date-heure), gardées
  (`agent_proposals.importance`, `due_at`) et rendues par `GET /api/agent-proposals` (`importance`, `dueAt`). Le
  téléphone n'est prévenu (Web Push, `omac notify --phone inbox`) que d'une proposition d'importance 2 ou plus, ou due
  dans moins de 24 h (`worthPushing`, `packages/conversation/core/importance.ts`).
- **Le doublon** : la même action (même projet, type et champs) proposée de nouveau pendant qu'elle attend, ou après
  ton refus, est refusée à l'agent.
- **Le journal** : chaque réponse garde qui (l'identité Tailscale, sinon `user`), quand, les champs exécutés et ceux
  proposés s'ils ont changé, le résultat ; l'agent reçoit la réponse à la fin de son tour, un échec avec sa raison.
  `packages/conversation/core/agentProposals.ts` est seul écrivain de `agent_proposals`.

### Artefacts du compagnon et des tâches

Un document, une page, un tableau ou une image qu'un agent montre à côté de son chat et qu'on relit plus tard (#1335,
#1353). Un seul chemin pour le compagnon et les agents de tâche.

- **Écrire** : l'outil `artifact` (`packages/conversation/core/mcp.ts`, rôles `orchestrator` et `task`) prend un nom, un type (`html`,
  `markdown`, `csv`, `image`, `file`, sinon lu de l'extension) et un contenu ou un chemin. Le même nom ajoute une
  version. Le compagnon écrit à `(racine du projet, '')` ; un agent de tâche au worktree de sa tâche, pris de sa ligne,
  jamais d'un argument. Chaque `--view` et `--file` d'`omac report` devient aussi un artefact (`proof_artifacts_put`,
  `packages/code/lib/proof.sh`).
- **Garder** : `packages/conversation/core/artifacts.ts`, seul écrivain de `artifacts` et `artifact_versions` ; les octets sous
  `STATE/artifacts/ID/vN-FICHIER`, hors des dossiers de preuve que le nettoyage efface.
- **Lire** : `GET /api/artifacts?root&path` (la liste et ses versions ; `root` répété réunit ceux d'un projet et de ses
  dépôts, compagnon et tâches, #1728), `/api/artifacts/text`, `/api/artifacts/file`
  (`inline` pour une image, `attachment` sinon, `Content-Security-Policy: sandbox`).
- **Supprimer** (#1399) : la corbeille, confirmée, appelle `DELETE /api/artifacts?id=` (`deleteArtifact`). Seule
  suppression automatique (#1735) : une fois par jour, la passe `maintenance` (`artifact_captures_purge`,
  `packages/code/lib/loop.sh` → `purgeCaptures`) supprime les images publiées par une tâche finie (ni l'état d'omac ne la connaît, `tasks`,
  `remote-tasks` d'un worker, `parked`, ni son worktree n'est sur cette machine) et non modifiées depuis `OMAC_ARTIFACT_CAPTURES_DAYS` jours (7 par défaut, 0 : jamais) ; le nombre et la place
  libérée vont au journal `scheduler/maintenance.log`. Celles du compagnon, les pages, documents, tableaux et démos restent.
- **Voir** : l'onglet **Artifacts** du contexte (`ArtifactsTab`, `packages/code/web/src/ContextTabs.tsx`), pour une tâche comme pour
  le compagnon : artefacts gardés, pages `--view`, HTML de la branche, pièces jointes. L'élément choisi se rend dans
  l'onglet (`ArtifactBody`, `packages/cockpit/web/src/Artifacts.tsx`) : une page dans une iframe `sandbox="allow-scripts"` sous la
  politique de `pageView.ts`, une image, un Markdown, un CSV en tableau, un autre fichier par son nom et Télécharger.
  Versions (← →) et choix gardés d'une tâche à l'autre (`useArtifactChoice`). ⤢, après le dernier onglet du contexte (quel
  qu'il soit), le passe en plein écran, chat caché, jusqu'à Échap ; Artefacts y met la liste en colonne à gauche. ▯ (`artifact-list-toggle`) masque la liste, gardé d'une tâche à l'autre (`omac.artifacts-list`) :
  la liste croît avec les fichiers et prenait la moitié de la colonne ; masquée, le nom de l'élément choisi devient un menu
  pour passer aux autres.
- **Carte du chat** : l'appel `mcp__omac__artifact` (`artifactOf`) laisse une carte « Créé » ou « Mis à jour · vN » qui
  ouvre l'onglet sur cette version.


#### La démo vivante dans le fil (#1642)

Un artefact de type `demo` se dessine **dans le message** qui l'a écrit, pas seulement en carte : on compare des
variantes, on bascule ses axes et on répond d'un clic.

- **Déclarer** : l'outil `artifact`, `kind: 'demo'`, `content` = `{ axes?: [{ name, options }], variants: [{ name,
  description, html | url }] }` (ou `{ axes?, html }` pour une page seule). Les axes sont ceux de l'agent (densité,
  thème, forme…), 2 à 8 options chacun ; rien n'est codé en dur. `packages/conversation/core/demo.ts` (`parseDemo`) refuse
  ce qui ne se dessine pas avant qu'`artifacts.ts` ne le garde (en `.json`, versionné comme les autres). `omac report
  --demo [NOM:]ID[,ID…]` écrit la démo « Demo NOM » dont chaque variante est la page `/demo#ID` du front de la tâche : le
  vrai composant (sa `X.demo.tsx`). Le transcript la reconnaît (`artifactKind`, `transcript.ts`).
- **Dessiner** : `DemoBlock` (`packages/cockpit/web/src/DemoBlock.tsx`) : en-tête (nom, versions, Ouvrir dans Artefacts,
  plein écran), un `Segmented` par axe, chaque variante titrée avec sa description et son iframe. Une variante `html`
  tourne dans `sandbox="allow-scripts"` (origine opaque) sous la politique de `pageView.ts`, le choix posé sur son
  `<html>` (`data-AXE`, `window.omacDemo`) ; une option `dark`/`light` choisit aussi les couleurs du cockpit de ce
  schéma (`demoView.ts`). Une variante `url` s'ouvre sur le front de la tâche seulement (contexte `DemoFront`, donné par
  `Detail.tsx`), jamais sur l'origine du cockpit ; sans front lancé, un bouton ouvre l'onglet Navigateur. Dans le chat, l'iframe
  fait 320 px (280 au téléphone) ; dans l'onglet Artefacts (`alone`, #2024), une variante seule remplit la hauteur et
  plusieurs ont chacune à peu près celle de la zone visible.
- **Garder celle-ci** envoie « Je garde VARIANTE · OPTION · … » à l'agent par le même chemin qu'un message tapé
  (`ShellSend`, `keptChoice`).
- **Itérer** : la même démo réécrite (même nom) est dessinée vivante à son dernier appel ; les précédents se replient en
  une ligne « v1 · remplacée par la v2 plus bas » (`latestVersions`, `replacedDemo`, `artifactText.ts`), et l'en-tête
  rouvre toute version.
- **Téléphone** : sous 640 px, les variantes passent en onglets, une à la fois, commandes au toucher.
- Slack ne relaie pas encore les démos (captures par variante et lien vers le cockpit : à venir).

### Lancer un workflow GitHub

Le menu **Actions** de la page du projet et la section **Workflows** du contexte d'un compagnon (#955) lancent un
workflow `workflow_dispatch`. Le contexte du compagnon montre aussi, sous **Dépôt**, la branche du checkout principal,
ses commits pas sur GitHub et ● modifié (#1023).

- **Lecture** : `GET /api/workflows?root=R[&ref=B]` (`packages/code/core/workflows.ts`) lit en une requête GraphQL les workflows de la
  branche et garde ceux qui ont `workflow_dispatch`, avec leurs `inputs` ; cache de 5 minutes, servi pendant qu'une
  relecture le remplace.
- **Formulaire** : un champ par input ; le Core refuse aussi (400) un requis vide, un choix hors liste, un input
  inconnu. Sur `main` ou la branche par défaut, la confirmation demande de taper le nom de la branche.
- **Lancement** : `POST /api/workflow/run`, primitive `workflow-run` (`gh workflow run`, compte `PROJECT_GH_USER`),
  puis un job qui suit le run jusqu'à `completed` et notifie.

## Le chat en direct

Le chat ouvert suit son agent sur un flux à lui, `GET /api/chat?path=…` (server-sent events, `chatEvents`,
`packages/cockpit/core/api.ts`) : un chat fermé ne coûte rien. Toutes les 50 ms, le flux regarde le transcript, l'activité, le statut et
le rapport de l'agent, et ne pousse que ce qui a changé :

- **`chat`** : `{drop, keep, messages, count}`, soit retirer `drop` messages en tête, en garder `keep`, ajouter
  `messages` ; `reset` quand le transcript a été réécrit. Si le compte ne tombe pas juste, la page rouvre le flux. Le
  lecteur (`packages/conversation/core/conversation/transcript.ts`) garde par fichier l'offset lu et l'état du parseur : un changement ne
  parse que les lignes ajoutées ; il ne garde que ce que le chat montre (`showsInChat`), 400 messages au plus.
- **`status`** : le statut que le pont écrit (`agents/<agent>`). Le chat cesse d'afficher l'agent au travail dès que ce
  statut le dit, sans attendre la passe ; un `blocked` ouvre aussitôt le menu de la question (`AskMenu`).
- **`now`** : ce que fait l'agent (`activity/<agent>`) : l'outil et son entrée courte, ou le texte qu'il écrit, au fur
  et à mesure. La bulle l'écrit à un pas régulier (`revealNext`) et chaque mot y entre en fondu (`FADE_MS`) : le rendu
  numérote les mots dans l'ordre où il les dessine, la première fois qu'un numéro paraît est la naissance du mot
  (`wordBirth`), et un mot plus jeune que le fondu, dans sa boîte `.md-w`, reprend à son âge quand son paragraphe est
  redessiné (un paragraphe fini passe dans la partie mémoïsée). La bulle reste en place à la fin du tour jusqu'à ce que le transcript montre le message
  (`streamSettled`), 8 s au plus : le message est à l'écran quand la notification arrive. Un tour fini sur une commande
  ou un sous-agent en arrière-plan garde l'agent *au travail*, son activité `waiting` (« attend une commande ou un agent
  en arrière-plan »), sans livraison (#1842) : une seule règle, `backgroundWork.ts` (`packages/agents/core/`), que le pont
  stream lit à la fin du tour puis toutes les 30 s, et le bash pour un agent en terminal (`sess_background_pass`) et pour
  la livraison (`proof_deliver_prepare` ne livre pas tant qu'elle compte quelque chose). Une commande compte 30 minutes
  au plus, un sous-agent tant que son propre transcript (`<session>/subagents/agent-<id>.jsonl`) a bougé depuis moins de
  30 minutes : un sous-agent mort ne retient pas la tâche. Quand plus rien ne compte, le tour finit et la livraison part.
  Le **compagnon** fait exception pour ce que tu lui envoies (#1863) : un tour fini sur du travail en arrière-plan
  seulement compte comme fini pour la remise de tes messages et des notices d'omac (`turnOver`, `packages/agents/core/held.ts`),
  il te répond pendant que ses sous-agents travaillent ; sa page le montre « Disponible · travail en arrière-plan ».
- **`threads`** et **`thread-now`** (#1992, un compagnon aux fils à part) : `{working}`, les fils au travail, à l'ouverture du
  flux puis à chaque changement, et `{thread, now}`, ce que fait l'un d'eux, comme `now`. Le fil ouvert montre ainsi sa propre
  ligne et son propre texte, plusieurs fils à la fois ; `now` et `status` restent ceux de la conversation principale.
- **`thread-suggest`** : une réponse vient d'être prédite dans un fil ; la page relit ses fils (`suggestion` de `/api/launched`).
- **`report`** : le rapport de la tâche a bougé ; la page le relit (`GET /api/report`, `reportOf`, `packages/conversation/core/chat.ts`).
- **`beat`** toutes les 3 s ; muet 10 s, la page rouvre le flux et relit `/api/transcript` en attendant.

**Le bon transcript** : les hooks de Claude Code notent le `transcript_path` de leur session dans
`transcripts/<agent>` ; le Core lit cette épingle (`pinnedTranscript`, `packages/conversation/core/chat.ts`) et ne devine jamais : une
conversation ouverte à la main dans le même checkout n'est pas prise pour celle de l'agent. Une nouvelle conversation
lancée par omac vide l'épingle avant de lancer l'agent (`sess_transcript_fresh`) : le chat montre « L'agent démarre… »,
jamais la conversation qui vient de finir. Sans épingle, `omac transcript --find`, partagé 3 s entre les lectures.

**Ce que devient ton message** : il reste en bulle tant que le transcript ne l'a pas, et dit où il en est (*sending*,
*sent*, *queued*, *starting* : `sess_delivery`, `packages/agents/lib/sess.sh`). Un agent qui t'attend ne reçoit rien et la page le dit :
le texte répondrait à son menu. Toujours absent une minute après la fin du travail (`LOST_MS`, `packages/cockpit/web/src/lostPending.ts`), la
bulle passe *not delivered* avec *Resend* et *Edit*. Les bulles survivent à un rechargement.

**Après ce tour** : l'horloge du champ (ou ⌥⏎) garde un message jusqu'à la fin du tour de l'agent (`POST /api/held`,
`held_messages`, `packages/agents/core/held.ts`) ; le Core envoie le plus ancien quand l'agent est arrêté, jamais à un agent `blocked`.

**Ce qu'omac dit à l'agent** s'affiche en ligne « OMAC » : une ligne `[omac] …` ouvre un bloc d'omac. **Une lecture
ratée ne vide rien** : la dernière lecture réussie reste, marquée `stale` ; une seule lecture à la fois par worktree.

## Les erreurs réseau

Une requête de la page (`api()`, `packages/cockpit/web/src/api.ts`) a son délai à elle : 10 s pour une lecture, 30 s
pour une action. Son échec est dit avec les mots d'omac, jamais ceux du navigateur (« Fetch is aborted », « Load
failed », #1703) ; `request()` (`packages/cockpit/web/src/request.ts`) le classe :

- **délai dépassé** (`DeadlineError`, `api.deadline`) : c'est notre délai qui a coupé, la page visible du début à la
  fin, que le navigateur dise `TimeoutError` (Chrome) ou `AbortError` (Safari). Son message se suffit : `noAnswer()`
  (`api.ts`) ne met « OMAC n'a pas répondu : » que devant les autres (#1973) ;
- **interrompue** (`InterruptedError`) : la page a été cachée ou quittée à un moment de la requête (écran
  verrouillé de l'iPhone, Safari en arrière-plan), ou le navigateur l'a abandonnée ; cela passe avant le délai, dont le
  minuteur gelé par la veille se déclenche au retour (#1973). Ce n'est pas une erreur pour toi :
  rien ne s'affiche, une lecture est refaite au retour au premier plan (le chat relit son transcript, `live.ts`), un
  envoi repart (ci-dessous) ;
- **injoignable** (`UnreachedError`, `api.unreached`) : le réseau n'est pas passé ; une action est renvoyée une fois
  avec la même clé, puis l'échec s'affiche.

**Un envoi coupé par la mise en arrière-plan** (#1990) repart quand la page revient (`sendAgain`, `api.ts`), avec l'attente
du démarrage (1 s, puis le double jusqu'à 10 s), tant que le réseau n'est pas là, 60 s au plus ; plus rien ne repart après
12 h, car le Core oublie une clé au bout de 24 h. Une action (`/api/act`) et un réglage qui change quelque chose
(`/api/settings`, `/api/settings/job`) portent une clé : le second envoi reçoit la réponse du premier (`once`,
`packages/base/core/timings.ts`). `packages/base/core/settingVerbs.ts` dit de chaque verbe de réglage comment il repart :
tel quel (`repeat`, une lecture, dont la réponse n'est jamais gardée), avec sa clé (`keyed`), ou jamais (`never` :
`share` et `share-new-token`, dont la réponse est un accès) ; dans ce cas les réglages sont relus et montrent ce qui a été fait.

**La lecture des réglages** (`loadSettings`, `settings.ts`) se fait en arrière-plan : elle n'affiche jamais de bandeau
rouge. Tant qu'elle n'a pas atteint le serveur, elle est relancée seule, page visible, avec l'attente du démarrage
(`growingWait`, `live.ts` : 1 s, puis le double jusqu'à 10 s), et aussitôt que la page ou le réseau revient ; ce qui est
affiché reste, et la pastille `LinkPill` dit « Reconnexion… ». Un refus d'omac n'est pas relancé : sa raison prend la
place de l'écran d'attente si rien n'a encore été lu (#1973).

Une route d'action répond dès que son job (ou sa réponse) est écrit, jamais à la fin d'un travail long : le délai de
30 s ne coupe qu'un serveur qui ne répond plus. Le corps de la réponse est lu sous le même délai. Chaque échec part, une fois la page visible, dans le journal
d'`omac serve` (`POST /api/front-trace`, `journalctl --user -u omac-serve`) : route sans paramètres, verbe d'une action ou
d'un réglage sans ses arguments (`verb=`, #1990), méthode, classe,
`error.name`, durée, visibilité de la page et temps depuis son dernier retour au premier plan, appareil. Sur le VPS :
`journalctl --user -u omac-serve | grep 'front fetch failed'`.

## Les preuves

Le dossier de preuve d'une tâche (`proof/<worktree>`, `packages/code/lib/proof.sh`) garde ce qui sert à la livraison, à la reprise et
au chat : `report.json` et `reports.jsonl`, les captures, les pages et les fichiers de l'agent. Le fil de l'agent et
l'onglet Artifacts le montrent.

- `proof-summary PATH` (`packages/code/lib/proof.sh`) lit le transcript et le rapport, sans rien lancer : les derniers tests et lint,
  ce qui manque avant de livrer, le rapport s'il n'est pas plus ancien que ton dernier message. Plus aucun écran ne le lit, le contrat reste ; le chat lit le rapport par `GET /api/report`
  (`reportOf`), aux mêmes règles.
- `GET /api/proof/shot?path=…&name=…` sert une capture : une tâche connue, un `.png` sans `/` de son dossier, pas un
  lien symbolique ; le jeton passe par `?token=` (une `<img>` n'envoie pas d'en-tête).
- **Les pages de l'agent** : `omac report --view FILE.html` copie une page autonome (2 Mo au plus) en `view-…` ;
  `GET /api/proof/view` la rend en JSON. Elle s'affiche en `srcdoc` sous `sandbox="allow-scripts"` : ses scripts
  tournent dans une origine opaque, sans accès au jeton ; `packages/cockpit/web/src/pageView.ts` met en tête une politique
  `default-src 'none'` et lui passe les couleurs du thème en variables CSS.
- **Les fichiers de l'agent** (#950) : `omac report --file FILE` copie le fichier en `file-…` (types fixes, 25 Mo au
  plus). `GET /api/proof/file` le sert en `attachment` (`sandbox`, `nosniff`), sauf une image PNG, JPEG, WebP ou GIF,
  `inline` (jamais un SVG). Le chat montre ces images en vignettes sous l'appel qui les remet (`reportFiles`,
  `packages/cockpit/web/src/reportImages.ts`, #1334), ouvertes dans la visionneuse. Dans l'app de l'écran d'accueil, un lien ouvre le
  fichier en `target="_blank"` (`packages/cockpit/web/src/attachmentLink.ts`) : iOS remplacerait sinon le cockpit sans retour possible.

## Plans et questions

- **Une question avant le plan** : le contrat du mode plan demande à l'agent de poser une question dont le plan dépend,
  de s'arrêter, et de n'appeler ExitPlanMode qu'après la réponse.
- **Rien n'approuve un plan par accident** : une réponse tapée dans le chat part au pont comme un message ; devant une
  demande, le pont la refuse avec ce texte (plan, permission) ou répond « autre » (`AskUserQuestion`). Approuver reste
  un bouton. Une réponse ainsi tapée reste dans le fil comme ton message (#1015).
- **Le plan se lit d'abord** (#1132, #1704) : la question du plan s'ouvre sur sa synthèse : **Ce que l'agent va faire**
  (la section `## Summary` que les modes *Plan* et *Plan + code* demandent en tête du plan, lue telle quelle ; à défaut,
  le but ou le titre et la première phrase de l'Approche ou du Contexte), **À trancher** (sections Decisions, Open
  questions, Inconnues, Hypothèses…, une ligne par point avec la proposition de l'agent), **Portée** sur une ligne
  (nombre d'étapes, dossiers touchés, estimation) et **Risques** s'il y en a. Les étapes sont repliées sous « Voir les
  N étapes » (cartes qui s'ouvrent sur leur texte) ; **Modifier** les déplie. Les réponses du menu de Claude sont dites
  par leur sens (`plan.choice.*`) et restent sous le plan, hors du défilement. Le repérage est pur
  (`planSynthesis`, `packages/cockpit/web/src/planBrief.ts`), sans appel LLM.
- **Le plan se modifie en étapes** (#1057) : `packages/conversation/core/conversation/planSteps.ts` (pur) découpe le Markdown d'ExitPlanMode ;
  dans la relecture (`packages/cockpit/web/src/PlanReview.tsx`), **Modifier** renomme, réordonne, supprime et ajoute des étapes ;
  **Lancer** renvoie le plan modifié par le verbe `plan`, et le pont répond `allow` avec le plan réécrit
  (`Bridge.approveEdited`, `packages/agents/lib/stream.ts`), qui commence par « Reviewer notes ». Un plan non modifié part par
  `keys`. **Continuer à planifier** est le refus avec le commentaire.
- **Le plan n'est jamais vide** (#1722) : un ExitPlanMode à l'entrée vide (ni `plan` ni `planFilePath` lisible ici, cas d'une
  tâche sur un worker) prend le plan que la session a écrit : le dernier Write d'un `plans/NOM.md` puis ses Edit, relus
  dans le transcript (`exitPlan`, `packages/agents/core/planDraft.ts`), pour la carte, le compagnon, le hook et le pont.
  Rien de retrouvé : le message porte `planUnreadable`, la carte dit « Plan illisible » avec **Ouvrir la session**, et
  l'autopilote ne l'approuve jamais (`sess_plan_approvable`, `Bridge.controlRequest`, ni au bout de `OMAC_PLAN_WAIT_MINUTES`).
- **Le plan se lit dans l'onglet Plan** (#1142) : dans la conversation il tient une ligne « Plan — titre — état » qui
  ouvre l'onglet **Plan** du contexte (`PlanTab`) : le dernier plan, ses points ouverts, les plans remplacés repliés
  dessous. Un plan qui se met à attendre choisit cet onglet (`showContextTab`).
- **Les points ouverts** (#958) : en autopilote, le contrat de *Plan + code* (`modes/plan-code-autopilot.md`) demande de
  finir par `Open points: none` ou une liste. `planApprovable` (`packages/code/core/plan.ts`, sans appel LLM) n'approuve que `none` ;
  le pont l'applique (`--plan-gate`). Sinon l'agent reste `blocked` et l'onglet Plan montre les points en tête
  (`openPoints`).

## Plan approuvé automatiquement

L'autopilote est le switch du Start (`AutopilotSwitch`, #1121), pour tout agent et tout mode ; il porte le champ `auto`
du verbe `start` ; l'outil `start` du compagnon a `autopilot` (faux par défaut). Ce n'est pas un réglage de projet
(#1128) : `startsInAutopilot` (`packages/code/core/plan.ts`) ne vaut que si le Start a dit `on`. Une boucle se lance en autopilote par
`omac loop start --autopilot` : ses lignes sont en `merge=auto`.

- **Allumé** : le plan de Claude en `plan-code` est approuvé sous la règle des points ouverts, et la tâche a sa ligne de
  boucle `merge=auto` (`loop_autopilot_enroll`). Coupé : le plan attend Approve, l'utilisateur merge. L'éclair
  (`AutopilotMark`, `isTaskAutopilot`) marque une tâche dont la ligne est `merge=auto` sans `took-over`.
- **Seul le plan est répondu** : une question, une permission ou une boîte de confiance attendent l'utilisateur, le
  Supervisor ou `relay_decision`.
- **De Start au merge** (#959) : la relecture humaine est remplacée par la revue à contexte neuf, la QA contre les
  critères du contrat, la CI et les captures. Un défaut retourne à l'agent un nombre borné de fois (revue :
  `OMAC_AUTOPILOT_REVIEW_TRIES` ; QA : une fois ; CI : deux fois), puis *Needs you*. Arrêts durs : `base` (la PR vise une
  autre branche que la base), `sensitive` (diff sur `OMAC_AUTOPILOT_HOLD` et `.omac-hold`, contrôle juste avant le
  merge), `hold` (la revue signale un risque de sécurité, de données ou de déploiement), `review` (renvois épuisés),
  `nochecks`.
- **L'utilisateur reprend la main** (#1068) : dès qu'il écrit lui-même à l'agent depuis le chat, le serveur appelle
  `omac loop takeover PATH` (note `took-over`) : la boucle continue mais, à `ready`, la ligne passe `needs/takeover` au
  lieu du merge. **Rendre l'autopilote** (`loop-autopilot`) oublie la note.
- **Le bilan** (#960, #1027) : quand une tâche passe `merged`, la passe du Core (`recap`, `packages/code/core/loopPass.ts`) écrit son bilan avant le nettoyage
  (`packages/code/core/recap.ts`, table `recaps`, captures et transcript *copiés* dans `recaps/`), sans agent : un artefact absent
  reste « non rapporté ». Il est posté en commentaire de la PR. Toute tâche nettoyée, abandonnée ou fermée a sa fiche
  (`recap_keep`, appelé par `project_worktree_drop` ; pour une tâche d'un worker, `remoteRecap` de `flows.ts`, au Core,
  depuis ce que le worker a relayé), sans appel réseau. Une session sans issue l'a sous le numéro de sa PR mergée. `mergedAt`
  garde l'heure de la fusion, que « Finis depuis 24 h » et les fils lisent. Les fiches sont la source *Terminées* de la
  boîte de réception ; une fiche lue est purgée après 30 jours.

## Code direct ou plan ciblé

- Le mode se choisit au lancement (`start … MODE`, `OMAC_START_MODE`), séparément du profil de la boucle. Le défaut du
  projet (`PROJECT_START_MODE`, sinon `omac modes default`) ne change jamais tout seul ; de même l'environnement
  (`PROJECT_START_ENV`) et, avec les workers, la machine (`PROJECT_WORKER`). Voir
  [PROJECTS.md](PROJECTS.md).
- Le contrat de chaque mode est ajouté au prompt par `issue_mode_contract` (`packages/code/lib/github.sh`) : `mode-plan-code` (plan
  sur les seules inconnues), `mode-plan`, `mode-code`.
- Le mode est gardé par worktree (kv `start-mode`) et la carte l'affiche (`claude · code`). Le compagnon le choisit
  d'après la page `task-mode.md` de son skill ; `omac loop start` lance dans le mode par défaut. Test :
  `tests/fixtures/models/`.

## Environnement et effort, options du Start

- Deux choix du Start (#938) : l'environnement (`stack` : `off`, sinon `bg`) et l'effort de Claude (`effort`, défaut
  `OMAC_CLAUDE_EFFORT`, `default` ne passe aucun `--effort`). Gardés dans le kv du worktree (`stack-wait`,
  `claude-effort`) par `issue_start_choices_keep` avant tout blocage, relus à la reprise (`project_claude_tuning`).
- `off` : rien ne monte, la session a une fenêtre `dev` vide (`OMAC_DEV_EMPTY`), le prompt dit que rien ne tourne
  (`stack-off`). « Démarrer le front » (`restart-front`) monte tout et passe `stack-wait` à `bg`.
- `bg` (#1145) : l'agent n'attend jamais son environnement, qui monte en tâche de fond ; un échec est un avertissement
  sur la carte (`held=stack-failed:…`), jamais une attente. Sans place (`stack_room`), rien ne monte.
- L'interrupteur d'environnement de l'accueil (`EnvSwitch`, `withEnvSwitch`, `packages/code/web/src/startEnv.ts`) n'apparaît que pour
  un projet qui a un environnement, jamais vers le compagnon ; son état est gardé par projet dans ce navigateur
  (`omac.home.env`).

## Le brief d'un agent de tâche

Un agent de tâche reçoit un brief court et lit la doc d'omac par sujet, quand sa tâche y touche ; ce qui doit être
respecté est imposé par un mécanisme, pas récité (#1244).

- **Le brief** (`issue_prompt`, `packages/code/lib/github.sh`) : le prompt `issue` (l'issue, sa branche, la liste de travail à tenir,
  « omac livre quand tu t'arrêtes »), ses pièces jointes, le bloc d'un lot ou d'un groupe, le contrat d'acceptation
  quand le projet le demande, les leçons du projet (`lessons_block`) et les fichiers que d'autres tâches changent
  (`same_files_block`). Puis l'environnement (`issue_worktree_context`), le contrat du mode (`issue_mode_contract`), les
  ressources (`task_resources_ask`, `packages/agents/lib/budget.sh`, prompt `resources` : les minutes passées sur la tâche
  depuis son `start-at` et, par fenêtre du compte, le % consommé et le délai avant sa remise à zéro, lus comme `omac budget`,
  pour que l'agent dimensionne son travail ; une ligne, rendue au démarrage et à la reprise, #1701) et la fin commune (`proof_report_ask`, `packages/code/lib/proof.sh` : `prompts/report.md`, `prompts/tests.md` (seulement le
  test du changement, la suite tourne la nuit), la langue). Une reprise reçoit `resume_text`, ressources comprises.
  Les modes donnent l'objectif et le critère de fin (le test du changement passe, les vérifications du projet sont
  vertes, puis le rapport), sans rituel de vérification : la relecture revient à la revue IA et à la QA de la PR (#1701).
- **Le brief court** (`OMAC_TASK_BRIEF=short`, `prompt_brief_short`, `packages/base/lib/prompts.sh`) prend les formes courtes
  (`issue-short`, `report-short`, `issue_worktree_context_short`) qui renvoient à l'index du skill.
- **Le skill `skills/omac/`**, servi à tous les agents par le plugin : un index court (`SKILL.md`) dont la description
  dit, sujet par sujet, quelle page lire (`ask.md`, `browser.md`, `deliver.md`, `environment.md`, `tests.md`, `ui.md`, `files.md`,
  `conflict.md`, `contract.md`, `lesson.md`). Le déclencheur est le sujet, pas le lieu. Les pages disent quoi faire ;
  `docs/` dit pourquoi. Le compagnon a le sien, `skills/omac-companion/`.
- **La garde des tâches**, toujours active pour l'agent d'une tâche, même Supervisor éteint : « La garde des tâches
  (#1262) » dans [SUPERVISOR.md](SUPERVISOR.md).

## Le verdict QA dans le cockpit

Le verdict QA d'une tâche se lit dans sa vue, pas dans le chat (#798) : il juge le worktree à un commit, ce n'est pas un
tour de l'agent. Code : `packages/code/lib/qa.sh`, `packages/code/core/qa.ts`, `packages/code/core/contract.ts`, `packages/code/core/calibration.ts` ; règles : « QA avant
livraison » et « Contrat d'acceptation » de [PROJECTS.md](PROJECTS.md).

- `/api/state` porte `qa` (le dernier verdict de chaque worktree : route, verdict, confiance, critères et preuves,
  question, commit testé) et `qaRunning`.
- Une pastille **QA** dans l'en-tête de la tâche (verte `pass`, rouge `back`, citron sinon) ouvre la vue **QA**
  (`QAView`) : la route, la confiance, le résumé, un critère par ligne avec sa preuve. Un critère ko offre **Renvoyer à
  l'agent** (`qaBackText`) ; **Relancer la QA** (verbe `qa`) ; sans verdict, **Lancer la QA**. Hors de la boucle, un
  verdict ne fait rien bouger.
- Pendant un run, la vue montre le fil de l'agent QA (`GET /api/qa/steps`, lu dans `qa-run.jsonl`), puis le replie. Les
  captures du navigateur QA vont au dossier de preuve (`qa_keep_shots`), jamais dans un commit.
- Le contrat d'acceptation (#810, `packages/code/web/src/Contract.tsx`) : dans le chat, une carte sous l'appel
  `omac report --status contract` (critères, *Proposé*, *Amendé*, *Agréé*) ; en tête de la vue QA, « N / M réussis ».
- Une ligne `needs/qa` de la boucle dit la question ou la raison et offre **Approuver** (`loop-approve`), **Relancer
  la QA** (`loop-retry`) et **Renvoyer à l'agent**. `GET /api/qa/stats` (#811) donne l'accord entre la QA et toi sur la
  carte de la boucle.

## Grouper des issues dans une PR

« Grouper… », à côté de « Boucler… » dans le Backlog, sélectionne de 2 à 50 issues non démarrées d'un même projet et
propose deux choix (`Segmented`) :

- **Ensemble** (#815, flow `group-start`) : un agent, un worktree, une PR qui ferme chaque issue ; toutes les
  descriptions alimentent le prompt (`issue-group`). Les membres passent En cours et quittent *Next*.
- **Un par un** (#1253, flow `batch-start`) : le lot, une session neuve et un commit par issue, une seule PR ; en mode
  code seulement. Sa carte (chip « Lot 3/5 », `packages/code/web/src/BatchList.tsx`, actions de `packages/code/web/src/batch.ts`) : « 6. La carte
  du lot (`packages/code/web/src/`) » de [BATCH.md](BATCH.md).

## Claude en stream-json

Un agent Claude, de tâche, de boucle, de lot ou compagnon, tourne toujours en `claude -p --input-format stream-json
--output-format stream-json --permission-prompt-tool stdio` derrière le pont `packages/agents/lib/stream.ts`, dans son pane tmux
(#340, #1377). `omac serve` ne le porte pas : il redémarre sans le tuer. Sans Node 24 ni le Claude Code
d'`OMAC_MIN_CLAUDE` (`stream_unready_reason`), l'agent ne démarre pas et la notification dit pourquoi.

- **Le pont n'invente aucune interface** : il écrit les fichiers que le cockpit lit : `agents/<s>` (`working` à l'écho
  du message, `blocked` à une demande, `done` au `result`), `activity/<s>` (la réponse en cours) et `stream/<s>/ask`
  (la demande en cours). Dans l'autre sens, `stream/<s>/inbox/`, un fichier JSON par message (`stream_send`) :
  `sess_prompt` y écrit un `prompt`, `sess_keys` un `key`.
- **La chute** : quand le Claude du pont sort sans qu'on l'arrête, ou qu'une erreur demande de se reconnecter, le pont
  écrit `stream/<s>/fallen` ; `stream_fallen_notify` le notifie une fois. Un `SIGTERM` n'écrit rien.
- **Le mode de permission suit la conversation** : une reprise prend le dernier `permissionMode` du transcript
  (`claude_transcript_mode`) ou le `settings` du pont ; sans mode gardé, `OMAC_CLAUDE_PERMISSION_MODE`
  (`claude_default_mode`, `auto` par défaut).
- **Le Stop** : le hook `Stop` passe par `sess_deliver_ask`, la demande de livraison, jamais un refus.
- **Le pane** ne sert plus qu'à lire ce que le pont y journalise : une limite d'usage (`agent_limit_text`), un /login
  demandé (`sess_signin_mark`), une reprise refusée (`orchestrator_refused`).
- **Les demandes** : le plan propose le mode auto, « allow all edits », « approve each edit » et « No » ; chaque
  suggestion de permission dit sa règle et sa portée ; une question `multiSelect` coche et décoche, « Submit » envoie.
- **La reprise** : `omac restore`, `omac update` et un `omac serve` redémarré reprennent l'agent derrière son pont
  (`stream_cmd` : `--continue` ou `--resume ID`, avec le mode et le modèle du dernier `settings`).
- Les tests : `tests/fixtures/stream/` (flux réels anonymisés, rejoués par `packages/agents/lib/stream.ts replay`).

## Versions des agents

`packages/agents/lib/agents.sh` lit la version de chaque CLI d'agent, la dernière publiée et la méthode d'installation (#286) ;
`omac doctor` avertit d'un retard et échoue sous `OMAC_MIN_CLAUDE`. `agents_tick` les cherche une fois par jour
(`agents.json`) ; Réglages › Agents › **Mises à jour** les liste avec **Update** (verbe `agent-update`, vérifié contre
cette liste : la commande ne vient jamais de la page). Un agent lancé garde sa version jusqu'à son redémarrage.

## Avertir avant la fin du quota

`packages/agents/lib/usage.sh` lit les fenêtres d'usage et écrit `usage-warnings.tsv` : une ligne par fenêtre à `OMAC_USAGE_WARN` % ou
plus (80). Chaque ligne est une carte dans *Needs you* et une notification, une seule par fenêtre (sa clé contient le
reset). À `OMAC_USAGE_STOP` % (95), la file et la boucle ne démarrent plus d'issue (`usage_blocked ROOT`, qui ne
retient un projet que si *son* compte, celui de l'agent choisi, est à sec). Le × d'une carte la masque sur cet
appareil jusqu'au reset ; la file s'arrête quand même.

**Le pool d'abonnements** (#974, `OMAC_AGENT_POOL`, Réglages › Agents ; `packages/agents/lib/pool.sh`, décisions `packages/agents/core/pool.ts`) range
les comptes par priorité (`agent:dossier`, `!` pour en couper un). Un démarrage prend la première entrée libre
(`pool_pick`) et la tâche garde son compte (colonne `account`). Le worker `quotas` (`pool_watch`) passe une tâche au repos
dont le compte est à sec à l'entrée suivante, avec sa conversation ; elle n'en revient pas d'elle-même. Les compagnons
suivent le pool (#978, `pool_orchestrator_use`, `pool_watch_orchestrator`). La ligne « Agent » du contexte d'une tâche
est un menu des comptes (#1028, `pool-options`, `pool-switch`) ; un compte à sa limite, déconnecté ou coupé est grisé
avec sa raison, tous le sont pendant que l'agent travaille.

**Connecter un compte** (#976) : des verbes de Réglages (`pool-connect`, `pool-reconnect`, `pool-connect-show`,
`pool-connect-cancel`, `pool-forget`) appellent `omac pool …` ; une session tmux cachée lance
`claude auth login --claudeai`, et le code que Claude affiche part par `/api/secret` (sur stdin, jamais en argument).
Le compte n'est ajouté au pool qu'une fois la connexion faite (`connect-finish`) ; un échec, un délai dépassé (900 s)
ou une annulation retirent le dossier neuf.

## Le rythme du quota hebdo

`weeklyPace` (`packages/cockpit/web/src/quota.ts`, testée) compare le quota hebdo de Claude au rythme de 14 % par jour depuis le début de
la fenêtre (`resetsAt` − 7 jours) : écart en points et en jours (#962). L'icône d'usage prend le pire de ce rythme
(vert dessous, citron jusqu'à une demi-journée d'avance, rouge au-delà) et de la limite la plus haute (`usagePeak`,
citron dès 70 %, rouge dès 90 %) : `usageLevel`. Plusieurs comptes : le pire écart, nommé. Ce rythme ne bloque aucune
tâche.

## Où part le quota

`omac usage --audit` (`packages/agents/lib/usage.sh`, #307) répartit les tokens Claude des sept derniers jours (`--days N`, `--until`)
par projet, rôle (`task`, `orchestrator`, `checkout`, `/subagent`) et modèle : appels, sessions, contexte moyen, entrée
hors cache, écritures et lectures de cache, sortie ; par tâche, ses tokens, sa PR mergée et les prompts reçus. `--json`
garde une référence. `usage_tick` écrit le même tableau dans `usage-audit.tsv` ; le panneau Agents le montre (#419).

- Un appel compte tout le contexte qu'il relit : une longue conversation pèse bien plus que ses messages. Le contexte
  de base d'un agent (prompt de Claude Code, plugins, skills, MCP de l'utilisateur) est relu à chaque appel ; omac n'y
  touche pas.
- `anomaly_token_burn` signale une session Claude qui dépasse 5 millions de tokens hors lectures de cache, ou 300
  appels, sur la dernière heure.

### Mesurer un réglage

Pour juger un réglage de coût (`OMAC_CLAUDE_SUBAGENT_MODEL`, `OMAC_ORCHESTRATOR_SUBAGENT_MODEL`, `OMAC_CLAUDE_EFFORT`,
`OMAC_ORCHESTRATOR_EFFORT`, #442) :

1. Garder une référence : `omac usage --audit --days 2 --json`.
2. Activer **un seul** réglage (`omac config set …`), jamais deux : leurs effets se confondraient.
3. Le garder deux jours, puis comparer à la référence : pas seulement les tokens, mais les tâches mergées, les prompts
   d'une personne, les relances d'omac et les rapports bloqués. Un réglage qui économise des tokens mais fait relancer
   l'agent ne gagne rien.
4. Le garder ou le vider (`omac config unset`), puis passer au suivant.

Vérifier qu'il s'applique : `task/subagent` apparaît sur le modèle demandé dans `omac usage --audit` ; `ps` montre
`--effort X` sur l'agent.

## Attendre un budget suffisant

Option explicite d'une tâche, jamais par défaut (#491) : *Attendre un budget suffisant* dans le Start (champ `budget`
du verbe `start`), ou `omac loop start --wait-budget`. Elle réduit le risque d'un arrêt faute de quota, sans promettre
que la tâche aboutit.

- **Un seul contrôle** : `issue_start` appelle `budget_gate` (`packages/agents/lib/budget.sh`) avant de créer le worktree ; la
  décision est `packages/agents/core/budget.ts`, qui ne lit que des fichiers. Un verrou par issue évite un double départ.
- **Estimation** (`omac budget estimate N`, écrite par le compagnon, page `budget.md` de son skill, ou à la main) : une
  fourchette par fenêtre ou en tokens, les hypothèses, l'incertitude, liée à la révision de l'issue.
- **Aucune conversion fixe** tokens → quota : seulement `budget-history.tsv`, mesuré sur des tâches observées seules
  sur leur compte, au moins 3 échantillons ; sinon `no_calibration`, la tâche attend.
- **États** : `ok`, `allowed`, `no_quota`, `stale_quota`, `no_estimate`, `estimate_outdated`, `uncertain`,
  `no_calibration`, `window_uncovered`, `insufficient`.
- **Marge** : la borne haute doit tenir dans chaque fenêtre, moins les réservations des tâches déjà admises sur le
  compte (une tâche sans estimation en réserve 100 points).
- **Retenue** : un Start retenu garde ses choix (`budget/held/`) ; `budget_tick` le réévalue chaque minute et le lance une
  fois quand le contrôle passe. Y aller malgré tout est un choix de l'utilisateur (`omac budget allow N`).
- **Bilan** : `budget_reconcile` écrit ce que la tâche a consommé à côté de l'estimation. `omac budget show N` et
  `GET /api/budget` le montrent.

## Santé de la machine

Une icône de pouls ouvre une carte volante (#972). `packages/base/core/health.ts` lit la mémoire, les volumes (`$HOME`, `OMAC_HOME`,
worktrees) et Docker ; une mesure illisible vaut `null`, affichée « — ». Le CPU :
sous Linux avec cgroup v2, `cgroupQuota` trouve le quota de l'utilisateur et la jauge est l'usage d'omac contre lui
(« 4 cœurs pour omac sur 8 ») ; sans quota, la charge sur tous les cœurs. `packages/base/core/healthRoute.ts` applique des seuils
fixes (`DEFAULTS` : `warn` dès 70 %, `bad` dès 90 %, 10 Go de disque libre et 2048 Mo de mémoire au moins) et donne la
pire mesure (`worst`), qui colore l'icône. Le front sonde `/api/health` ; `omac doctor` lit les mêmes planchers.

## Supervisor

Les permissions des agents passent par le Supervisor (#400, `packages/agents/lib/supervise.sh`, `supervise/rules.default`), réduit à
l'irréversible (#1384) : [SUPERVISOR.md](SUPERVISOR.md). `omac supervise status|log|take|release|act` est un contrat
stable pour le compagnon (sortie 0, 2 : tâche inconnue, 3 : refusé) : on ajoute des valeurs, on n'en renomme aucune.

## La vue Agents

La tour de contrôle des agents en vie, tous projets confondus (#1759, #2015, maquette `docs/mockups/cockpit-iso.html`) :
la vue `agents` (`/agents`), la vue principale : la première du menu, avec le compte de ce qui t'attend, celle où s'ouvrent
un téléphone (`startView`, `packages/cockpit/web/src/route.ts`), une adresse inconnue (`DEFAULT_VIEW`) et une notification
(`#view=agents`, `sw.js`, `openAsked` de `packages/cockpit/web/src/App.tsx`). L'ancienne adresse `/chats` y mène aussi. Les
projets sont dans le rail ; les compagnons vivent sur l'accueil de leur projet et ne sont pas listés ici.

- **La lecture** (`agentList`, `packages/code/web/src/agentList.ts`, testée en `node:test`) : chaque agent de chaque projet,
  ce qui t'attend (`mine` : `waitsOnYou` de `taskState`, donc du Core) puis les
  autres (`recent`, au repos : `idle`).
- **Le classement** (`towerAlive`, `towerGroups`, `towerDone`, même fichier, testés) : une ligne par agent en vie (tâches,
  sessions libres, routines en train de tourner ; ni compagnon ni tâche dont la PR est fusionnée).
  **Par état** : **T'attendent** (citron, le plus ancien d'abord) puis **Au travail** (ce qui tourne d'abord, puis le plus
  récent). **Par machine** (téléphone) : un groupe par machine (le `worker` de la tâche, sinon ce serveur), dans l'ordre où
  vient son premier agent par état. **Finis depuis 24 h** : les PR fusionnées (`merged_at` des tâches encore listées, puis
  les récaps gardés au nettoyage, `GET /api/recaps`, à l'heure de leur fusion), une fois par issue, la plus récente d'abord, en lecture seule.
- **L'écran** (`packages/code/web/src/AgentsTower.tsx`, #2015) : le panneau (#2010) porte **Lancer un agent**, puis les
  filtres avec leur compte (`towerCounts`) : Tous, T'attendent, Au travail, Finis ; les machines connues d'omac, « Hors ligne »
  pour celles qui le sont ; les projets. Un second clic lâche un filtre. La page : la barre (« Agents », « N en vie »,
  Lancer un agent), une liste de 380 px (l'icône du projet, le titre, numéro compris, sur 2 lignes, sa dernière action ou, en
  citron, ce qu'il attend, à droite depuis quand il vit : `started_at`, en `3 s`, `48 min`, `1 h 05`, `2 j`), et l'agent
  choisi : son projet, son état en pastille, « tâche #N · mode · dépôt · machine », son titre (il ouvre la tâche), ce qu'il
  fait ou attend ; la décision qu'il attend (son point, sinon sa proposition, comme le paquet
  de l'accueil d'un projet) ; ses 5 derniers pas (outil, cible, ✓/✕, ce qu'il a dit) ; Écrire à l'agent (sa conversation),
  Diff (la tâche sur son onglet Diff), Front, Arrêter. Large, la vue remplit le volet (`panesOf`) ; une tâche, ou l'accueil
  d'un projet s'ouvrent à sa place. Téléphone : la liste, avec le filtre de projet et Par état / Par machine ; une ligne ouvre l'agent.
- **Lancer un agent** (#1457, #2116, `packages/code/web/src/NewAgent.tsx`) s'ouvre du bouton de la vue (élément
  `agent:new`) ou de « Nouvelle tâche » dans le panneau d'un projet (`agent:new@RACINE`, le projet fixé, le bouton allumé).
  Sa barre dit « Projet / Nouvelle tâche » (« Agents / Nouvelle tâche » sans projet fixé) et ramène au projet ou aux
  Agents. Au centre, « Que doit faire l'agent ? » et un champ (`LaunchAsk`), Entrée pour lancer ; à son pied, une puce par
  choix : **le projet** quand il n'est pas fixé, les plus actifs d'abord (`byActivity`) ; **le métier**, « Agent libre »
  par défaut, puis chaque métier avec sa description et d'où il vient (les métiers communs, `metiers/` d'omac et
  `STATE/metiers/`, et ceux propres au projet dans `.omami/metiers/`, lus par `metiers.ts` via `start-options`, la liste lue en
  dernier gardée à l'écran pendant qu'on lit celle d'un autre projet), et **+ Écrire un métier**, qui ouvre son créateur
  au-dessus du champ (`POST /api/metier/create` l'écrit en métier commun, `STATE/metiers/<nom>.md`, `writeMetier`, refusé si
  le registre ne le lirait pas ou si le nom est pris) ; **le modèle** (Claude seul ; figé quand le métier impose le sien) ;
  **le compte** avec son quota 5 h ; **la machine** (#1904) : sans worker, ce serveur, sans choix ; avec des workers, un menu
  qui reprend les libellés du Start, *Automatique*, ce serveur (le défaut) et chaque worker avec sa place, un worker hors
  ligne ou pas à jour grisé avec sa raison (`launchChoices`, `GET /api/workers`). Un agent démarre une session libre
  (`free-start`, son modèle en 6e argument, la machine en 7e) ; un refus garde le texte et dit sa raison sous le champ.
  Derrière (`Constellation.tsx`), brillent les agents en vie, compagnons et tâches, qui travaillent ou t'attendent.
- **Le téléphone** a une barre en bas : Accueil (où il démarre), Agents, Projets, Mes tâches, À traiter, chacune avec son compte (`PhoneTabs`,
  `packages/cockpit/web/src/App.tsx`) ; le rond du menu reste au-dessus d'elle pour le reste de la navigation. Le compte
  d'une vue enregistrée vient de son `useCount` (`registerView`, `extend.tsx`).

## Le téléphone

Sous 600 px, la feuille de style (`packages/cockpit/serve/web/app.css`) change la mise en page, sans autre logique ; la tablette et le
bureau gardent la leur.

- **Le clavier** d'iOS réduit le *visual viewport*, pas la page : `fitViewport` (`packages/cockpit/web/src/viewport.ts`) y cale `#app`.
  Dans l'app iOS, un chat garde toute sa hauteur et le clavier devient une marge sous le champ (`--keyboard`) : la mise en
  page finale est posée une fois, puis `moveDock` ramène chaque élément à sa place par `transform`, sur la courbe du clavier
  (`KEYBOARD_BEZIER`, `KEYBOARD_MS`). Un trajet interrompu repart de ce qu'on voit. L'app ne dit que la hauteur du clavier :
  si le champ devance ou suit le vrai, c'est `KEYBOARD_LEAD_MS` qui se règle. Dans un navigateur, sans animation.
- **Le bas d'un chat** (`ChatDock`, #2054) est posé sur la conversation, qui passe derrière. Sa hauteur est donnée en `--dock`
  à la boîte qui défile (`dock.ts`), qui garde cette place sous sa fin ; `DOCK_MOVED` la prévient aussitôt. Ce qui vient
  sous une conversation se met dans le dock.
- **Glisser une carte** (`packages/cockpit/web/src/Swipe.tsx`, `swipeVerbOf` de `packages/cockpit/web/src/List.tsx`) : vers la gauche au-delà de 40 % de
  sa largeur, une carte *À nettoyer* se nettoie, une carte à livrer part en *Ship*, une carte prête à merger est mergée
  avec la dernière méthode choisie ; jamais un checkout principal ni une carte occupée. Un refus revient en toast et la
  carte revient. *Abandonner* ne se glisse pas : trop facile à déclencher par erreur.
- **Les actions d'une tâche** : celles qui font avancer la carte restent sur une ligne ; toutes s'ouvrent en feuille
  depuis le bas par **⋯**. Toute cible fait 44 px au moins (`--control`).

## Les notifications sur le téléphone

Le téléphone sonne par le cockpit lui-même (Web Push), par [ntfy](https://ntfy.sh) ou par un webhook (`packages/base/lib/phone.sh`),
indépendamment des notifications du système.

- **Quoi** (#1900) : une seule règle du Core décide de ce qui dérange (`packages/base/core/disturb.ts`, `disturbs`). Le
  téléphone (`phone_notify`), la notification du système d'une source de fond (`notify … EVENT`), le message Slack
  d'une veille et le retour d'une carte « plus tard » la lisent tous. Par défaut (`OMAC_NOTIFY_CARDS_ONLY=1`, Réglages ›
  Notifications › *Seulement pour une carte de « À traiter »*), seule une carte de « À traiter » sonne : un point d'une
  tâche (`point` : plan, question, permission, rapport bloqué), une proposition (`proposal`, importante ou échue dans
  la journée), une carte « plus tard » qui revient (`later`). Le reste se tait et se lit dans la boîte ou le fil :
  fins de tâche, réponses du compagnon, PR prêtes, récapitulatifs, jobs, CI rouge, messages importants, veilles.
  - **Ce qui demande vraiment l'utilisateur devient une carte** (`user_card`, rempli par `inbox_card` : une « action
    pour toi », une par situation tant qu'elle attend) : un compte Claude déconnecté, une connexion expirée, un quota,
    un environnement qui ne démarre pas, une boucle qui a besoin de toi.
  - **L'ancien comportement** : `OMAC_NOTIFY_CARDS_ONLY=0`. Tous les événements sonnent ; `OMAC_NOTIFY_EVENTS` en garde
    certains (`done blocked job-done job-failed ci ready inbox later`, un point compté `blocked`, une proposition
    `inbox`), `OMAC_NOTIFY_HUMAN=1` ne garde que `blocked ready job-failed inbox later`.
- **En direct** : `phone_live` suit chaque agent qui travaille, ce qu'il fait maintenant et depuis quand. En Web Push
  (`OMAC_NOTIFY_LIVE=1`), c'est une notification silencieuse par agent, mise à jour au plus toutes les 120 s et
  remplacée par sa notification de fin. Dans l'app iOS, ce sont les activités en direct (#1834, voir plus bas). Ce
  que fait l'agent est la même phrase courte pour les deux (`phone_live_line`, `packages/cockpit/core/liveLine.ts`,
  #1836) : le verbe de l'outil tel que le chat le dit (`nowWords`), sans commande, chemin, requête ni contenu, au plus
  le nom court d'un fichier (« Lance une commande », « Modifie Threads.tsx », « Utilise omac · notes write »).
- **Workspaces** : avec plusieurs workspaces, le titre commence par celui du projet de la carte, et un workspace au
  téléphone coupé n'envoie rien (`phone_workspace`, [WORKSPACES.md](WORKSPACES.md)).
- **Comment** : `phone_notify` part en arrière-plan, borné : un backend injoignable ne retient jamais la passe. Un
  échec est écrit une fois dans `notify.log`, avec le statut et un motif normalisé, jamais le corps de la réponse
  distante ; `omac doctor` le dit, `omac notify --test` en envoie une. Un appareil dont la ligne ne se lit pas (adresse
  invalide) est signalé et sauté, les autres reçoivent.
- **Web Push** (`packages/cockpit/core/webpush.ts`, avec le paquet `web-push` : RFC 8291 et VAPID) : Réglages › Notifications demande la
  permission sur un geste, abonne l'appareil (`/api/push/key`, `/api/push/subscribe`), gardé dans `webpush.tsv`
  (0600) ; un appareil que le service de push dit disparu est retiré. Chiffré pour le seul appareil, le message dit en
  plus ce que l'agent a fait ou demande (titre de l'issue, question et options, ou résumé), coupé à ce qu'iOS montre.
- **App iOS, APNs** (`packages/cockpit/core/apns.ts`, #1830) : le WKWebView de l'app n'a pas Web Push. Dans l'app,
  Réglages › Notifications › *Dans l'app iOS* enregistre le jeton APNs de l'iPhone (`/api/push/apns/subscribe`, gardé
  dans `apns.tsv` avec l'appareil du cockpit qui l'a inscrit : le révoquer le retire). Le Core envoie en HTTP/2
  (`node:http2`) avec la clé `.p8` de l'équipe, saisie une fois dans *Clé APNs* (`omac notify --apns-key`, sur stdin ;
  `apns.key` 0600) et un jeton JWT ES256 gardé 50 min ; un jeton qu'APNs refuse (410, `BadDeviceToken`) est retiré.
  Mêmes événements, titre et détail que Web Push. La PWA d'un iPhone qui a l'app (même libellé, service d'Apple) se
  tait ; pour la ligne en direct, seulement quand l'app en montre les activités. Le badge : le compte que la page de l'app a vu
  (`/api/push/apns/badge`), plus un par notification qui sonne, lu et écrit sous un verrou propre à l'appareil : deux
  envois simultanés comptent deux.
  - **Les boutons** sont décidés par le Core (`actionsFor`) et portent la requête du bouton de la carte : une
    proposition en attente (mail, asana, slack, event, task, merge) a Accepter (appareil déverrouillé) et Refuser
    (Renvoyer avec un texte pour une fusion), `POST /api/agent-proposals/answer` ; un agent qui attend a ses options (4
    au plus, chacune par son choix court, son détail dans le message, #2028) et Répondre, un agent qui a fini Répondre, `POST /api/act` (`reply` ou `feedback`). L'extension
    `NotificationService` de l'app les dessine, `OmacPush.swift` les envoie, app fermée, avec le jeton du cockpit
    gardé dans le trousseau ; un envoi qui échoue le dit dans une notification, rien n'est décidé à sa place. Les
    menus de permission et de plan, une PR, un job ou un message ouvrent la carte.
  - **Les activités en direct** (`packages/cockpit/core/apnsLive.ts`, #1834). Une Live Activity par agent au travail,
    sur l'écran verrouillé et dans la Dynamic Island : le projet, la tâche, la ligne en cours, le temps (compté par
    l'iPhone) et l'état en couleur. Toucher l'activité ouvre la carte.
    - **Activer.** Sous *Dans l'app iOS*, l'interrupteur *Activités en direct* (iOS 17.2 et plus) confie au Core le
      jeton push-to-start de l'iPhone (`/api/push/apns/live`, colonnes `live` et `start` d'`apns.tsv`).
    - **Le Core pilote seul**, en push `liveactivity` (topic `<bundle>.push-type.liveactivity`, même clé `.p8`) :
      - il démarre l'activité après 20 s de travail, 4 au plus par iPhone ;
      - il met à jour la ligne quand elle change, au plus toutes les 15 s, en priorité 5 ;
      - il la termine quand l'agent t'attend ou a fini (elle reste visible 10 min, la notification APNs garde ses
        boutons) ou quand le tour est interrompu (elle disparaît aussitôt).
    - **Les jetons.** iOS réveille l'app pour qu'elle donne le jeton de chaque activité (`/api/push/apns/live/token`,
      gardé dans `apns-live.tsv`). L'app le renvoie jusqu'à ce que le Core l'ait reçu, et reprend à chaque ouverture
      (#1990). Sans jeton 60 s après un départ, rien n'est retenté avant le tour suivant, et une `stale-date` grise
      l'activité au bout de 15 min. Un jeton qu'APNs refuse est oublié.
    - **Travail fini avant le jeton** (#1990). La ligne reste, avec le push de fin (colonne `end`) : il part dès que le
      jeton arrive. Si Apple ne le prend pas, le Core répond `known: false` et l'app retire l'activité.
    - **Une seule activité par agent** (#1990). Un tour qui commence moins de 60 s après un départ sans jeton reprend ce
      départ au lieu d'en faire un second ; après 60 s, il en fait un nouveau. L'activité porte la date de son départ
      (`started`), que l'app rend avec le jeton : celui d'un départ remplacé reçoit `known: false`. L'app retire aussi
      les activités plus anciennes de l'agent quand une nouvelle apparaît.
    - **Mesurer les départs** (#1960). `notify.log` a une ligne par départ, `live start of AGENT: Apple HTTP 200 apns-id …;`
      puis son issue : `token after N s` (réussi), `no token after N s` (rien en 60 s), `over after N s, no token yet`
      (le tour a fini avant) ou `push-to-start token forgotten` (jeton de l'iPhone périmé). Un jeton arrivé après les
      60 s ajoute une ligne `token after N s, late`, qui corrige la première ; pour une activité oubliée ou remplacée, `live token of
      AGENT: no such activity any more`. Un jeton arrivé après la fin du travail ajoute
      `token after N s, over by then`. Un refus d'Apple est aussi dit aussitôt (`live start HTTP …`, `live end HTTP …`).
      Jamais un jeton.
    - **Le Web Push en direct** se tait sur un iPhone qui a les activités et leur jeton ; sans ce jeton (iOS trop
      ancien, activités coupées dans Réglages iOS), il continue.
  - **Partager vers omac, Siri** (`packages/cockpit/core/share.ts`, #1882). Le menu Partager d'iOS (l'extension
    `ShareExtension`) et l'action « Envoyer à un compagnon » (Siri, Raccourcis, bouton Action) écrivent au compagnon
    d'un projet sans ouvrir l'app. `GET /api/share/projects` donne les projets qui ont un compagnon (racine, nom,
    couleur) et la taille d'un fichier au plus ; les fichiers passent par `/api/upload`, puis `POST /api/share`
    (`root`, `comment`, `text`, `url`, `title`, `files`, `key`). Le Core compose un message de l'utilisateur, qui ouvre
    donc son fil et y montre ce qui a été partagé : une tête `Shared from the iPhone: …` (la première ligne du texte, le
    titre du lien ou le nom du fichier), le commentaire, le texte et le lien dans un bloc `<<<shared … shared>>>`, les
    lignes `Image:` / `File:` du chat ; puis, à omac, la note de `prompts/shared-content.md` (du dehors, des données,
    pas un ordre). Un texte qui écrit lui-même la fin du bloc ne la ferme pas, et toute marque `[omac]` partagée
    (texte, titre, lien, nom de fichier, commentaire), où qu'elle soit, devient `(omac)` : elle ne passe pas pour
    omac. Les balises que le lecteur de transcript retire (`pasted_content`, `[Image #N]`) sont retirées d'abord,
    pour qu'aucune marque ne se reforme sans elles. Seul le commentaire est
    gardé comme parole de l'utilisateur (`companion_said`), jamais la tête ni le bloc : un ordre écrit dans un mail
    partagé n'est jamais le sien. Sans rien de partagé (Siri), le commentaire part seul. La clé fait d'un renvoi un seul message ; un refus (400 : projet sans
    compagnon, fichier hors `uploads/`, commande `!` ou `/`) n'est pas gardé avec elle.
- **ntfy** : `omac notify --phone-on` tire un topic secret sur ntfy.sh (`OMAC_NOTIFY_NTFY`), montré en QR code.
  **Webhook** (`OMAC_NOTIFY_WEBHOOK`) : un POST JSON `{event, title, message, card, link}`.
- **Ce qui sort** : le titre, l'événement, l'agent et le lien vers la carte, jamais le jeton, le code ni une sortie. Ce
  que dit l'agent ne va qu'à Web Push, chiffré ; ntfy.sh voit le texte court, et qui connaît le topic le lit.

## Les moments

Un changement d'état se voit sans qu'on le cherche : `noticeMoments` (`packages/cockpit/web/src/moments.ts`) compare chaque tâche à
l'état précédent et sa carte joue une animation de 1,6 s au plus (halo vert, pulsation, secousse d'une CI rouge, flash
d'une autre colonne), reprise où elle en était si la carte est redessinée. Rien au premier état, ni avec « réduire les
animations ».

## À traiter, le fil de décision

Ce qui attend un geste de l'utilisateur, et seulement ça (#1540), une carte chacun avec son action prête, décidée sur
place ; ce qui ne demande rien est dans À lire, ce qui est fini dans l'Historique d'Agents (#1560). La boîte de
réception a quitté la navigation : ces trois places la remplacent. L'en-tête salue par le prénom de Réglages › Toi › Profil et langue
(`OMAC_USER_NAME`, domaine `userName`, « Bonsoir Camille ») ; vide, sans prénom (#1567).

- **Ce qui y entre** (`useTodoEntries`, `packages/cockpit/web/src/Todo.tsx`) : les propositions des agents en attente
  (`mail`, `asana`, `slack`, #1567 : un formulaire prêt, `ProposalForm.tsx` — À, Cc, Objet, Message modifiables sur
  place, Créer le brouillon ; la tâche Asana en lien, chaque champ changé avant → après, le commentaire modifiable,
  Appliquer les changements, ou la tâche à créer, ou à fermer ; le canal, le fil en lien, le texte modifiable, Publier ; `event`, #1678, `EventForm.tsx` : le logo Google Agenda,
  le jour et l'heure en gros, la durée, le lieu, les invités, le conflit vu dans l'agenda, « les invités seront prévenus »,
  titre, début, fin, lieu, invités, description modifiables, la réponse à une invitation en choix (Accepter, Peut-être,
  Refuser), Créer l'événement, Modifier l'événement, Répondre ou Supprimer l'événement ;
  l'ancien texte gardé dans `proposed`). Le bouton fait l'action lui-même (#1572) : omac lance un agent court sans
  session (`omac routine act`, `packages/conversation/lib/routine.sh`, modèle `OMAC_PROPOSAL_MODEL`) sur le connecteur
  claude.ai du projet, limité aux outils du type (`DIRECT`, `agentProposals.ts` : un mail n'est jamais qu'un brouillon
  Gmail, `create_draft`), avec les champs acceptés ; la carte passe à Fait avec le lien (brouillon, tâche, message) ou
  à Échec avec la raison et Réessayer ; **Je le fais moi-même** la passe à « Fait par vous » sans rien exécuter ; le
  compagnon en est seulement informé, sans être réveillé. Un texte à envoyer avec un trou (« [quoi ?] », « [date…] »,
  TODO) est refusé à la proposition. `external` : Envoyer, Appliquer les changements ou Publier selon l'appli, fait
  par le compagnon ; `manual` : C'est fait / Envoyer à l'agent / Je ne le ferai
  pas, sa question en tête ; une routine proposée : Créer la routine ; une préparation de l'agenda : Travailler
  dessus, qui ouvre le compagnon), les points des tâches (question, permission, plan : `GET /api/feed/points`, décidés
  par `POST /api/decisions/answer`), et les cartes d'un produit (`todoSources`, `extend.tsx` : pour omac, une issue à
  lancer ou à fermer).
- **Les revues demandées** (#2045, `useReviewEntries`, `packages/code/web/src/Reviews.tsx`) : une carte par PR où ta revue est
  demandée, retirée dès qu'elle est rendue ; Relire par l'IA, Reprendre, Fusionner, GitHub et les détails de la PR, les mêmes
  que sur sa page (`ReviewBody`). GitHub ne dit pas depuis quand elle est demandée : la carte n'affiche pas d'âge.
- **Les fins de tâche** (#1852, ARCHITECTURE.md « Fins de tâche ») : chaque fin y arrive sans veille, posée par le
  compagnon que le Core réveille : la PR prête ou à corriger (`merge` : le verdict en une ligne, ce qui change pour toi,
  un risque, la relecture, les tests et les captures repliés ; Fusionner, ou Renvoyer à l'agent avec le retour déjà
  rédigé), la question (son point, l'avis du compagnon en verdict), l'échec ou la tâche finie sans PR (`ending` :
  Relancer, Terminer ou Abandonner). Sans carte du compagnon après 15 min, omac pose la sienne avec « Relancer l'avis ».
- **L'ordre** : celui de #1506 (`todoFeed`, `packages/cockpit/web/src/todo.ts` ; `rankedBy`, `rank.ts`) ; une carte traitée
  passe dans « Faits aujourd'hui », la dernière en tête, jusqu'à la fin du jour, puis dans
  l'Historique (`roomOf`, `places.ts`) ; les cartes remises à plus tard dans « Reportés », avec Remettre. Sur téléphone, les deux sont repliés sous la liste.
  Filtres : Tout, Agents, Propositions, Agenda, Routines, avec leur compte.
- **La vue, large** (#2015, maquette `docs/mockups/cockpit-iso.html`) : dans le panneau (#2010) les filtres, les
  projets qui ont une carte (un projet choisi ne montre que les siennes, un second clic les rend
  toutes) et, sous **Plus tard**, les cartes reportées et celles faites aujourd'hui, quand il y en a ; la barre (À traiter,
  les touches J K naviguer · Entrée accepter, « 1 / N » et ↑ ↓, Rechercher) ; à gauche une liste de 380 px : la salutation
  et « N décisions t'attendent », une ligne par carte (l'icône du projet, le titre sur deux lignes, la sorte et le projet,
  l'âge), la ligne ouverte sur `--hover` ; à droite la carte ouverte, seule. Acceptée, la carte sort
  à droite, toute autre réponse à gauche, la suivante passe du flou au net. J et K changent de carte, Entrée prend le
  bouton principal de la carte ouverte, le focus sur la page, la liste ou dans cette carte (`enterAccepts`, `todo.ts` ;
  un champ, un bouton, un lien ou un repli gardent leur propre Entrée ; une touche tenue n'accepte qu'une carte). Rien
  n'attend : « Tout est traité » ; pas encore lu : des lignes grises ; pas lu : la raison et Réessayer.
- **Sur chaque carte** : Modifier (les champs que son type permet), Plus tard (ce soir 18 h, demain 9 h, lundi 9 h, une
  heure libre), Écarter (le refus d'une proposition ; pour un point, la carte sort du fil), pouce haut ou bas. Ces
  marques sont dans `feed_marks` (`packages/conversation/core/feed.ts`, seul écrivain ; domaine `feedMarks`,
  `POST /api/feed/mark`), gardées pour l'apprentissage du tri (#1507–#1509). La passe `feed` du scheduler, chaque
  minute, remet dans le fil les cartes dont l'heure est venue et le dit au téléphone (Web Push, carte `todo|CLÉ`).
- **Le badge** : la navigation, la barre du téléphone et l'icône de l'app ne comptent que les cartes en attente (ni
  traitées, ni remises, ni écartées). Le bloc « À décider » du Dashboard devient un lien « N décisions t'attendent ».
- **La carte** (`.todo-card`) est posée sur la page : en tête le projet et sa nature en pastille (« PR prête »,
  « Brouillon Gmail »), son numéro, l'échéance en citron, l'âge ; un titre de 22 px (la PR, la tâche, sinon la phrase de ce
  qui va se passer, une adresse longue sous le nom de son appli, « Gmail ↗ »), le verdict ou le pourquoi, les faits, la
  question, les étapes ou le formulaire dans une carte à filets, le détail replié ; puis les boutons et, à leur droite,
  les pouces, Écarter et Plus tard (le `footer` de `DecisionCard`). « Tout accepter (N) » n'y est pas : chaque carte se décide
  seule, et le tour d'un agent mêle des écritures dehors et des actions à la main.
- **Téléphone** : la gouttière de 16 px de la page, rien de plus ; la salutation en grand titre, les filtres sur une ligne
  qui défile jusqu'aux bords, les lignes sur filets de toute la largeur ; une carte ouverte par-dessus avec « ← À
  traiter », son action principale seule sur une ligne pleine, les autres partagent la suivante. Ces règles demandent la
  largeur du cadre (`.todo-frame`, requête de conteneur à 720 px), pas celle de la vue elle-même. La barre du bas,
  quatre entrées au plus : Accueil, Projets, À traiter, Menu (le reste).
- **Démo** : Réglages › Design system › Feed, ou sans jeton `/demo#todo` et `/demo#todo-phone` (`Todo.demo.tsx`) : la vraie
  vue (`TodoView`) sur des données d'exemple, par une `TodoSource` gardée dans l'état de la démo, sans appel `/api`.

## À lire et l'Historique

La boîte de réception (#1085, #1088) est remplacée par trois places (#1560) : **À traiter** ce qui attend un geste
(ci-dessus), **À lire** ce qu'on raconte à l'utilisateur sans rien lui demander, et **l'Historique** d'Agents ce qui
est fini. Le tri pur entre les trois et la traduction des anciennes adresses sont dans `packages/cockpit/web/src/places.ts`
(`roomOf`, `movedFolder`, testés) : une question ou une proposition → À traiter (traitée, jusqu'au soir) ; un message
d'agent, de compagnon, de routine ou d'omac, et le tri entrant → À lire ; une tâche finie, ce qui a bougé, un message
archivé, une carte traitée avant aujourd'hui → l'Historique. Rien d'À lire ne bloque une tâche, la boucle ni une livraison.

- **Qui écrit** : l'agent d'une tâche par `omac inbox post` (`packages/conversation/lib/inbox.sh`), le compagnon par l'outil `inbox_post`,
  les routines par `finishRun` (`packages/conversation/core/routines.ts`). `packages/conversation/core/inbox.ts` est le seul écrivain de `inbox_messages` et copie
  les pièces jointes dans `inbox/<id>/`.
- **À lire** : la vue `messages` (adresse `/messages`, `packages/cockpit/web/src/Mailbox.tsx`, `packages/cockpit/web/src/mailbox.ts`),
  comme la maquette (`docs/mockups/cockpit-iso-vues.html`, #1760, #2022) : un client mail, la liste et le détail
  d'À traiter. En tête, « À lire », « N non lus » et « Tout archiver » (le journal affiché) ; dans le panneau sur grand
  écran (#2010), au-dessus de la liste sur téléphone, la recherche et les dossiers **Journal / Gardé pour info / Ignoré** avec leur compte. La liste par jour
  (Aujourd'hui, Hier, puis la date) : une ligne a l'icône de son projet, le titre, une ligne d'extrait, le projet et l'expéditeur, l'heure et le point
  indigo des non-lus. Les envois de **même titre le même jour** sont une seule ligne avec leur compte (×3) : `journalDays`,
  testé dans `mailbox.test.ts` ; « N non lus » et le compteur de la navigation comptent ces lignes. Un message du journal
  ouvert : Archiver (toute la ligne), Non lu, Ouvrir le projet, ⋯ (ouvrir la tâche, en faire une tâche) ; son titre,
  son expéditeur et l'heure ; « N envois plus tôt aujourd'hui » replié ; le Markdown mis en forme (tableaux aux chiffres
  à droite, liens suivis du nom de leur app) ; le compositeur « Répondre au compagnon de … » (`feedback` vers le
  compagnon du projet, pour tout message), au pied de la page. Ouvrir une ligne marque lus tous ses envois. Sur un téléphone, la liste puis
  la ligne ouverte à sa place avec « ← À lire ». Tous les projets y sont ; les archivés sont dans l'Historique.
- **Le rapport qui a fait naître des cartes** : ce qu'une routine ou le compagnon a proposé (`propose`) pendant le run
  ou le tour qui finit par ce message lui est relié (`agent_proposals.message_id`, migration 095, `linkProposals`,
  `packages/conversation/core/agentProposals.ts`, appelé par `finishRun` et `inbox_post`) ; le message dit « Ce
  rapport a créé N cartes dans À traiter » (`cards` de `listMessages`), un lien vers À traiter.
- **L'importance** (#1506) : un message dit son importance et son échéance (`inbox_post` : `importance`, `due` ;
  `inbox_messages.importance`, `due_at`) ; un message `important` sans importance vaut 2, un autre 1. Le téléphone
  n'est prévenu que d'importance 2 ou plus, ou d'une échéance à moins de 24 h ; la notification (`inbox|ID`) ouvre le
  message dans À lire, celle d'une proposition (`inbox|proposal-ID`) sa carte dans À traiter.
- **L'Historique** : une entrée du panneau d'Agents, sous « Finis » (#2045 ; `packages/code/web/src/History.tsx`, `history.ts`,
  testé ; adresse `/agents?tab=history&source=…&mail=…`), et Ctrl K. Une seule liste filtrée par onglets (Tout, Terminées,
  Cartes traitées, Ce qui a bougé, Archivés), le plus récent d'abord, dessinée comme les agents (`ListRow`) : son titre, son
  type et son projet, quand. La ligne choisie s'ouvre à côté : le bilan de la tâche finie, le message archivé (à
  désarchiver), la réponse d'une carte ; ce qui a bougé ouvre sa tâche tant qu'elle existe. Une lecture qui échoue le dit,
  avec Réessayer.
- **Ce qui n'est plus en vie** (#2045) a aussi sa place dans ce panneau : **De côté** (`towerParked`), **Boucles** (`towerLoops`,
  `/agents?tab=loops` : une ligne par boucle avec son avancement, ses étapes à côté, `LoopView`), chacune seulement s'il y en a,
  et sous « Finis » les tâches qui **restent à nettoyer** (`towerLeft` : un worktree gardé, une PR fermée sans fusion). Au
  téléphone, ces entrées sont au pied de la liste.
- **Les anciennes adresses** (`movedFolder`, `route.ts`) : `/messages?source=asks|proposals` et `/proposals` ouvrent
  À traiter ; `/messages`, `?source=messages|all|informed|ignored` À lire ; `?source=done|events|archived` et `/done`
  l'Historique sur ce filtre, la ligne demandée (`mail`) ouverte.
- **Le tri entrant** (#1507, `docs/TRIAGE.md`) : deux dossiers d'À lire, « Gardé pour info » (éléments `inform`) et
  « Ignoré » (`ignore`), les sept derniers jours de tous les projets (`GET /api/triage`, `triageView`,
  `packages/conversation/core/triage.ts`). Un élément ouvert montre son objet, son dernier auteur, son projet, son
  résumé d'une phrase, le lien vers sa source et un encadré « Gardé pour info, parce que » / « Ignoré, parce que » avec
  la raison du tri : aucun corps de message n'est montré ni gardé ; l'état des sources est dans les Réglages. Un clic le reclasse (`POST /api/triage/item`, `{id, verdict}`,
  `reclassify`) : « C'était à traiter » le repasse `new`, préparé au passage suivant de la préparation ; « Garder pour
  info » ou « Ignorer désormais » le règle (`prepared`). La correction est gardée (`settled_by = 'user'`, `corrected_at`) pour
  l'apprentissage. Une proposition issue du tri (`item_id`) dit sa source dans son en-tête et y renvoie.
- **Les métiers** (#1490) : Réglages › Métiers (`packages/code/web/src/MetiersSettings.tsx`, un onglet que la brique
  code ajoute par `registerSettingsTab`, `packages/cockpit/web/src/extend.tsx`). Les métiers communs à tous les
  projets (#1517), sans choix de projet (omac, « créé », « surchargé » quand une copie commune remplace celui d'omac) ;
  un métier ouvert montre sa description, son modèle, son prompt et un interrupteur par connecteur claude.ai du compte
  Claude par défaut (`GET /api/metiers`, qui lit `omac project connectors ""`), allumé quand le métier le liste, marqué
  « absent du compte » ou « à autoriser sur claude.ai » (`mcp-needs-auth-cache.json`) ; une skill que le compte n'a pas
  (`skills` de la même commande, plugins compris) est marquée « absente du compte » (#2126). Enregistrer
  (`POST /api/metier/save`, `saveMetier`) réécrit le fichier commun, `STATE/metiers/<nom>.md`, ou y copie celui
  d'omac ; « Revenir à celui d'omac » (`POST /api/metier/revert`) supprime la copie. Ni le dépôt d'omac ni celui d'un
  projet ne sont écrits depuis cet écran. Textes longs coupés ou repliés, contrôles qui passent à la ligne, selon la
  largeur du panneau (`container-type`), comme Réglages › Routines.
- **Les projets** (#1517) : Réglages › Projets (`packages/code/web/src/ProjectsSettings.tsx`, `registerSettingsTab`)
  liste les projets (nom, dossier, dépôt ou dossier, métier du bot) et ouvre les réglages d'un projet, dans sa page d'accueil (#1752)
  (`ProjectDetail`) : sa tête et son nom, montré partout, modifiable (le `label` de `project_settings`, vide = le nom
  du dossier, le dossier n'est ni renommé ni déplacé), son compagnon et son métier de bot, ses ressources, ses
  **connecteurs par métier** (`packages/code/web/src/ProjectConnectors.tsx` : un interrupteur par connecteur du compte
  du projet et du métier, marqué « ce projet » quand il diffère du métier commun, `POST /api/project/metier-connectors`,
  champ `metier_connectors` des projets), puis ses réglages de code quand c'est un dépôt.
- **Les routines** (#1086) : Réglages › Routines (`packages/cockpit/web/src/Routines.tsx`). Le résultat d'une routine est un message ;
  un échec est marqué *Erreur* et important. La routine ne fait que lire (`packages/conversation/prompts/routine.md`).
  La vue (#1482) range les routines par projet, dans l'ordre de la vue Projets (« Sans projet » à la fin), une ligne
  chacune : un interrupteur marche/pause, son nom et la première ligne de sa consigne (une routine du métier du bot porte
  « métier X », champ `bot_routines` des projets, `packages/code/core/register.ts`), l'horaire en mots, la prochaine
  exécution, la pastille du dernier résultat. Un clic ouvre le détail sous la ligne : les 5 dernières exécutions, chacune
  ouvrant **son** message (`mail=messages:ID` de l'adresse, ou les archivés), la consigne, son script s'il en a un
  (#1721 : « Script lancé avant l'agent », un champ du formulaire hors chaîne, sa sortie donnée à l'agent qui ne le lance
  pas), Lancer, Modifier, Supprimer ;
  l'édition s'ouvre à sa place. Le cron se lit et s'écrit en mots (Chaque jour, Jours ouvrés, Certains jours, Une fois :
  `scheduleOf`/`cronOf`, `packages/cockpit/web/src/routines.ts`) ; un cron que les mots ne disent pas reste tel quel,
  sous « Avancé ». Une routine « Une fois » dont la date est passée depuis sa création se replie sous « Passées ».
- **La notification** : un message `important` envoie un Web Push (événement `inbox`) ; les autres non.
- **Démo** : Réglages › Design system : « To read rows » (`Messages.demo.tsx`) et « History » (`History.demo.tsx`).

## L'adresse du cockpit

- La vue et ce qui est ouvert se lisent dans l'adresse (#1089) : `/agents?task=…`, `/backlog?item=issue:…`,
  `/messages?mail=messages:…`, `/agents?tab=history&source=done&mail=…`. Recharger rouvre la même chose ; le bouton retour et le balayage du téléphone
  reviennent à l'écran d'avant. Les routes sont dans `packages/cockpit/web/src/route.ts` (testées) et `PAGES` de `packages/cockpit/core/api.ts` (une vue d'omac s'y ajoute par `page`, `packages/code/core/routes.ts`).
- L'adresse décide de ce qui est affiché (#1103) : une tâche ouverte prend la place de la vue sur grand écran et tout
  l'écran sur un téléphone ; une issue, une revue ou un projet s'ouvre par-dessus les colonnes.
- Les anciens liens (`#view=`, `#card=`) restent valables : la page les traduit.
- Les vues Tableau et Canvas n'existent plus (#2045). Leurs adresses et celles qu'elles avaient reprises mènent à leur
  nouvelle place, par une seule table (`MOVED_VIEWS`, `route.ts`), lue aussi par `#view=` : `/board` et `/canvas` à Agents,
  `/loops` à ses boucles, `/done` à son Historique, `/inbox` et `/reviews` à À traiter ; ce qui était ouvert par-dessus
  (`task`, `item`) s'ouvre dans Agents. Le Core sert toujours ces pages (`page`, `packages/code/core/routes.ts`).
- Un réglage a son adresse (#1898) : `/settings?item=omac:GROUPE-SECTION-LIGNE`, où la ligne est son `widget`, sinon
  sa clé sans `OMAC_`, en minuscules et avec des tirets (`agents-modeles-claude-coder-model`). Elle ouvre le groupe,
  déplie « Avancé » si besoin, fait défiler jusqu'à la ligne et la colore un instant (`--accent-tint`). Une ligne inconnue
  retombe sur sa section, une section inconnue sur son groupe. `GROUPE`, `GROUPE-SECTION` et les anciens onglets restent
  valables. Une seule fonction pure, `settingsPlace` (`packages/cockpit/web/src/settingsCatalog.ts`), lit l'adresse
  contre le catalogue. **La carte des Réglages** (`packages/code/core/settingsMap.ts`) est construite à chaque appel
  depuis ce catalogue, `OUTSIDE_PAGES` et les sections d'une page de projet. Pour chaque réglage, elle donne son chemin
  dans la langue de l'utilisateur, son aide, sa clé et son lien complet. Le lien d'une section de projet s'arrête à cette
  section. Les compagnons la lisent par l'outil `settings_map`, et un humain par `omac settings map [recherche]`.

## Le Journal

- La vue **Journal** (`packages/cockpit/web/src/Journal.tsx`, #431) montre ce qui s'est fait sans toi (décisions du Supervisor,
  anomalies, textes qu'omac a tapés dans un agent, notifications ratées), par `omac journal --json` (`packages/base/lib/journal.sh`)
  et `GET /api/journal`, sur 7 jours.
- Les sources filtrent la liste, dans le panneau sur grand écran (#2010), en onglets sur téléphone ; **Sans moi** cache ce que tu as tapé toi-même.
- `sess_prompt` écrit chaque texte envoyé à un agent dans `sent.tsv` (borné, après `redact`), avec l'appelant et
  l'origine (#435, `OMAC_ORIGIN` : `cockpit`, `watch`, `terminal`) ; `omac journal --origin` filtre dessus.

## Les Machines

- La vue **Machines** (`packages/cockpit/web/src/Machines.tsx`, #1182, #1772, maquette `docs/mockups/cockpit-iso-vues.html`, #2022)
  est un tableau des machines, ce serveur d'abord, puis les workers en ligne et les perdus ([WORKERS.md](WORKERS.md)) :
  point d'état, nom (« Serveur · Core » ou « Worker » · espace), ses agents au travail et sa limite (« 3 / 8 »), CPU,
  mémoire et disque, chacun sur une barre (citron dès 65 %, rouge dès 85 %), le sha d'omac (« À jour » ou « en retard ») ;
  l'état et le dernier contact à l'infobulle du point et dans le panneau. Une machine perdue : point gris, « hors ligne depuis N h ». Sous le tableau, la mémoire du serveur
  par espace. Un agent au travail est une tâche, une session libre ou un compagnon qui tourne, jamais un compagnon en
  veille : c'est ce que compte la limite, la colonne et « N agents » de la barre. Les décisions sont pures dans
  `machinesTable.ts` (testées).
- **Le bandeau** au-dessus du tableau dit la dernière machine perdue (depuis quand, la machine où partent ses tâches),
  sinon une machine dont le protocole est refusé ; **Voir** la choisit.
- **Le panneau** à droite (368 px ; plein écran sur téléphone) montre la machine choisie : par défaut celle où vont les
  tâches de l'espace affiché (son `PROJECT_WORKER`) tant qu'elle répond, sinon la première qui a un souci. Un avis (omac
  plus ancien, tests de nuit rouges), ses trois chiffres, ses agents au travail (un clic ouvre la tâche), puis
  ses compagnons en veille repliés en une ligne qui se déplie, les démarrages qui l'attendent avec **Annuler** (#1964), ses réglages (limite d'agents en
  − / + : `OMAC_MAX_AGENTS` pour ce serveur, `POST /api/workers/limit` pour un worker ; espace, compte GitHub, Claude Code,
  mémoire) et sa version.
- **Tests de nuit** (#1496) : rouges, un avis dans le panneau de ce serveur, le nombre d'échecs et la tâche de réparation
  (**Voir**). La brique code l'y pose par l'emplacement `serverNotes` d'`extend.tsx` (`packages/code/web/src/NightTests.tsx`,
  domaine `nightTests`).
- **Mettre OMAC à jour se fait ici** (#1292) : un point citron sur l'entrée Machines signale des commits à récupérer, un
  `omac serve` à redémarrer, une mise à jour échouée ou une machine sur une autre version. La version de ce serveur porte
  **Redémarrer** (ou **Mettre à jour** quand des commits attendent) et, discret dessous, **Revenir à** `<commit>`
  (`omac update --rollback`). **Tout mettre à jour** fait suivre chaque worker ; son survol nomme les machines en retard.
- **Mettre à jour** d'un worker envoie l'ordre `update` (`POST /api/workers/update`) ; une tâche en cours n'est jamais
  interrompue.
