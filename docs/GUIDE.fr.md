# Utiliser OMAC

[Retour au README](../README.fr.md) · [Read in English](GUIDE.md)

Le mode d'emploi détaillé du cockpit, de ses vues et de ses réglages. L'installation : [INSTALL.fr.md](INSTALL.fr.md) ; un serveur, Linux, la sécurité et les workers : [SERVER.fr.md](SERVER.fr.md).

## Vue d'ensemble

Chaque agent travaille sur sa propre tâche, dans son propre worktree. Le
cockpit, servi par `omac serve` dans le navigateur, affiche les tâches, PR et
issues de tous tes projets selon ce qu'elles attendent de toi, et te laisse
décider et agir depuis une seule fenêtre. Une commande par étape de la boucle
remet en place tout le contexte d'une tâche : le worktree, le front sur l'env
choisi, le back du projet, l'agent et le navigateur.

| Commande | Étape |
| --- | --- |
| `omac dashboard` | Ouvrir le cockpit : chaque tâche, PR et issue de chaque projet, selon ce qu'elle attend de toi |
| `omac inbox` | La prochaine chose qui t'attend, ouverte dans Agents ou À traiter |
| `omac issue` | Les issues GitHub du projet actif dans le panneau latéral du cockpit : en démarrer une (branche liée, worktree, front, agent en plan mode sur l'issue) ou en écrire une nouvelle |

Un gestionnaire de fenêtres peut les lier à des touches (`omac keys --bindings`,
[À côté d'un gestionnaire de fenêtres](#à-côté-dun-gestionnaire-de-fenêtres)).

Les agents tournent dans tmux, en arrière-plan, un par checkout ; `gh` s'occupe
du côté GitHub. Tu leur parles depuis le cockpit (**h**, un chat sur leur propre
transcript) ; tmux les fait tourner, et leur session reste là pour ce que
seul un terminal fait. Ce qui tourne derrière un projet ou un worktree (session
tmux, ports, services Docker) est détaillé dans [docs/PROJECTS.md](PROJECTS.md).

## Le cockpit

`omac dashboard` ouvre le cockpit, la page d'`omac serve`, la même dans le
navigateur et sur l'iPad (ci-dessous) : il lance `omac serve` s'il ne tourne
pas, et ramène devant une fenêtre du cockpit déjà ouverte plutôt que d'en
ouvrir une autre. `omac inbox` l'ouvre sur ce qui t'attend, `omac issue` sur le
backlog. Les choix de conception sont dans [docs/COCKPIT.md](COCKPIT.md).

### Les tâches

Une tâche est un worktree de n'importe quel projet. *Agents* les range selon
ce qu'elles attendent de toi : *T'attendent* (un agent arrêté sur une question,
puis une livraison ou une fusion à décider), *Au travail* (agents, CI, une
revue par d'autres), *Finis* (fusionnées depuis 24 h, omac les nettoie, puis celles
qu'il a gardées). Son panneau les filtre aussi par machine et par
projet, et mène, seulement s'il y en a, à celles mises *De côté* (*Reprendre* les
remet au travail) et aux *Boucles* (où en est chacune, ses étapes), puis à
l'*Historique*. Au téléphone, ces entrées sont au pied de la liste. La tâche
choisie s'ouvre à côté, sa page prend tout l'écran ; le compagnon de chaque
projet est sur l'accueil de son projet.
Le cockpit ne lit que ce qu'écrit OMAC Core (`omac state` l'affiche), donc il se
met à jour dès qu'un agent change d'état ; il signale un état figé
(*stale*), et OMAC relance `omac watch`.

Ce qui t'attend ne compte que ce qui n'attend que toi : un agent qui te pose une question,
une tâche pour laquelle plus rien ne tourne (agent arrêté, CI finie), prête à
merger ou non, et un compagnon arrêté sur une réponse que tu n'as pas vue.
Regarder une tâche l'en sort aussitôt, sur tous les écrans ; une question reste
jusqu'à ta réponse.

*À traiter* est le fil de ce qui attend un geste de ta part, et seulement ça : la question, la permission ou le plan
d'un agent (*Autoriser* / *Refuser*, *Approuver le plan*, ou *Renvoyer avec la correction* rédigée par le compagnon), ce qu'un agent propose d'écrire hors d'omac (un mail à
*Envoyer*, des changements Asana à *Appliquer*, une réponse Slack à *Publier*, chacun modifiable sur place), une
action à faire à la main (*C'est fait* / *Je ne le ferai pas*), une routine à *Créer*, un rendez-vous à préparer
(*Travailler dessus* ouvre le compagnon), une issue à *Lancer*, une PR dont on te demande la revue. Le plus important et urgent d'abord ; des filtres
gardent Agents, Propositions, Agenda ou Routines. Chaque carte a aussi *Plus tard* (ce soir 18 h, demain 9 h, lundi
9 h ou une heure libre : elle sort du fil et revient à l'heure dite, avec une notification), *Écarter*, et un pouce
haut ou bas qui apprend au tri. Son compteur est le seul badge ; le Dashboard y renvoie.

*À lire* est le journal, lu comme un client mail : ce que les routines, les boucles et les agents te
racontent, rien à décider, la liste à gauche (les non lus en gras) et le message à droite (au téléphone, en plein écran
avec *← À lire*), une recherche, un filtre *Non lus*, *Archiver*, *Tout archiver* et *Répondre au compagnon*. Un rapport
qui a proposé des cartes dit « → Ce rapport a créé N cartes dans À traiter ». Son compteur est discret, jamais un badge
rouge. Ce qui est fini vit dans l'*Historique* d'Agents, sous *Finis* : une seule liste filtrée par
onglets (tâches terminées, cartes traitées avant aujourd'hui, ce qui a bougé, messages archivés), avec quand, quoi, type
et issue ; la ligne choisie s'ouvre à côté. Les anciennes adresses de la Boîte, du Tableau et du Canvas ouvrent la bonne place. Ce qu'un agent propose d'écrire hors d'omac (un ticket, un mail, un rendez-vous, un appel au cockpit) est dans *À traiter* : rien ne part tant que tu ne l'*acceptes* pas, tel quel ou après *Modifier* ; *Refuser* n'exécute rien, ce qu'un agent a proposé dans un même tour s'accepte d'un coup, et l'agent reçoit le résultat, un échec avec sa raison. La même carte s'affiche dans le chat de l'agent. Dans l'Historique, *Ce qui a bougé* liste les événements principaux des tâches, le plus récent d'abord, une ligne chacun (une PR ouverte, une PR en conflit, une CI vraiment rouge, une tâche arrêtée sans livrer ni demander) ; un clic ouvre la tâche. Le compagnon du projet reçoit les mêmes événements : il n'a plus à surveiller les PR. Quand le tri entrant sonde tes mails, ton agenda et Asana, la section *Tri* d'À lire a *À savoir*, ce qu'il a gardé pour information, et *Ignorés*, ce qu'il a écarté, sur les sept derniers jours : chacun avec son résumé d'une phrase, son dernier auteur, si tu étais en À ou en Cc, qui l'a trié et un lien vers la source (jamais le message lui-même) ; l'état de chaque source, une erreur comprise, est en tête du dossier. Un clic le corrige : *Il fallait décider* l'envoie à la préparation suivante, qui en fait une proposition. Une proposition préparée par le tri dit sa source et y renvoie. *Réglages › Credentials* garde les comptes qu'omac lit lui-même pour ses routines : Google (Gmail et Agenda, en se connectant), Slack et Asana (un token ; le token Slack a besoin du scope `search:read` pour que le tri reçoive les mentions dans les canaux et les réponses des fils où tu es, sinon la carte Slack de la routine le dit) ; chaque ligne dit s'il marche, son dernier usage et l'erreur exacte du service, avec Tester, Reconnecter et Supprimer ; les secrets sont chiffrés sur le serveur et jamais réaffichés. *Réglages › Routines* lance un agent à heure fixe (un digest du matin, un audit hebdomadaire) qui y dépose son résultat ; le compagnon d'un projet peut aussi en créer une, ou la modifier, quand vous le lui demandez. Une routine peut aussi être une chaîne de trois cartes, lue de gauche à droite : ses sources (Gmail, Agenda, Asana, Slack, un webhook) → un agent (Haiku, Sonnet ou Opus, un prompt, sans outils par défaut) → une sortie d'omac (À traiter et décisions, la boîte, ou des propositions). Les sources sont lues sans modèle, et l'agent n'est lancé que s'il y a du neuf : un passage sans rien de neuf ne coûte aucun token. Chaque carte montre son dernier passage (vert, rouge avec l'erreur de la carte fautive, ou pas atteinte) et ouvre son réglage dans un panneau latéral ; *Tester la chaîne* la lance et montre ce que chaque carte a reçu et rendu. Une routine neuve part d'un modèle : *Tri*, *Veille Slack*, une chaîne vide ou un agent seul. Le tri entrant tourne sur une telle chaîne. L'agent d'une tâche
(`omac inbox post --title … [--body-file …] [--important]`), le compagnon
d'un projet (son outil `inbox_post`) ou une routine y dépose un constat ou un
résultat. Ce que le compagnon ou l'agent d'une tâche veut te montrer à côté de son chat (une page, un document, un tableau CSV, une image) est un
*artefact* (leur outil `artifact`, ou les pages `omac report --view` et les fichiers `--file` d'une tâche) : tout se voit
dans l'onglet *Artefacts* du contexte de la tâche, celui du compagnon compris, rendu dans l'onglet quel que soit son
format, avec ses versions et un téléchargement ; le même nom donne une nouvelle version et garde la précédente. Une
carte du chat ouvre l'onglet sur la version écrite, et ⤢, après le dernier onglet du contexte, élargit n'importe quel onglet à toute la tâche, chat caché, jusqu'à Échap. Les lignes sont plates, les non lues avec un point indigo et un titre
plus marqué, toutes comptées ensemble dans la navigation, tous projets confondus ;
large, l'élément ouvert se lit à droite de la liste, sur téléphone à sa place
avec un retour. Un message a son Markdown,
ses fichiers et un lien vers sa tâche, et se marque lu, s'archive, reçoit une
réponse (elle part à son auteur comme un message du chat de la tâche) ou devient
une tâche que tu relis avant sa création. Un message `--important` envoie aussi
une notification sur le téléphone. Rien n'y arrive dans *Needs you* ; une
question passe toujours par `omac report --status blocked`.

*Me prévenir* (la cloche de l'en-tête d'une tâche, ou à droite des onglets de son panneau ; tu coches un ou plusieurs événements, ou une date) demande à OMAC de te prévenir lui-même quand
quelque chose arrive : son plan est prêt, elle pose une question, sa PR s'ouvre, est prête à fusionner ou en conflit,
elle est terminée, bloquée ou en échec ; dans le cockpit, sur le téléphone ou sur Slack, une fois. La cloche reste
allumée tant qu'une veille est active ; *Réglages › Veilles* les liste toutes, celles du compagnon aussi (il pose les
siennes avec son outil `watch`, pour être réveillé avec sa consigne).

*Mes tâches*, dans la barre de gauche, réunit ce que tu as à faire dans tous tes projets, et tes tâches Asana si tu as connecté
ton compte (*Réglages › Comptes*). Tu y écris une tâche en choisissant son projet, tu en confies une, ou tu la coches : une
tâche d'Asana se ferme alors aussi dans Asana, et *Annuler* la rouvre. Quand un agent en a fini une, OMAC te demande s'il
faut la fermer là-bas.

Chaque projet a sa liste *À faire* : une ligne par chose à faire. Écris « Relancer Paul vendredi » et OMAC te le
rappelle ce jour-là à 9 h, par une carte d'*À traiter* ; ou dis-le au compagnon, qui montre la ligne créée dans sa réponse,
avec *Annuler*. *Confier* donne une ligne au compagnon, qui s'en occupe dans le chat, ou à un agent, qui travaille à part et
rend un document ; *Je m'en occupe* la passe seulement en cours. La ligne dit qui l'a et ce qu'il fait, te demande par
*Répondre*, et passe toute seule en *Fait* une fois le travail vraiment fini, son document à portée. Un agent qui s'arrête ou
ne peut pas la faire la rend, avec la raison ; *Reprendre la main* l'arrête. Dans un projet avec un dépôt, sa page apparaît dès la première ligne ; le travail sur le code reste
dans le backlog.

Les agents d'un projet y *proposent aussi des leçons* (`omac report --lesson "…"`, ou la relecture après un renvoi) : une phrase
chacune, jamais active tant que tu ne l'as pas acceptée, modifiée ou refusée. Les leçons acceptées (*Projet › Leçons*) sont
ajoutées au brief de chaque agent, de la relecture et de la QA de ce projet, dans la limite de 8000 octets, et
jamais à un autre projet. Au-delà, les dernières acceptées passent d'abord ; les autres restent actives, marquées *Pas donnée
aux agents*. Près de la limite, le compagnon du projet propose sur une seule carte lesquelles archiver ou fusionner, et tu
décoches ce que tu gardes. Le modèle de routine *lessons-review* propose de fusionner, d'archiver ou de passer les stables dans
`AGENTS.md`.

Sur un Mac, les notifications d'OMAC (`omac watch`, les commandes) passent par
`terminal-notifier`, et un clic ne fait que ramener devant la fenêtre du
cockpit déjà ouverte, sur la carte. Sans
`terminal-notifier`, macOS n'en reçoit aucune (celle d'AppleScript ouvrirait
l'Éditeur de scripts au clic) : `omac doctor` le dit. Si le cockpit et
ses jobs te suffisent, Réglages › Toi › Notifications › *Sur cet ordinateur* les
coupe toutes (`OMAC_OS_NOTIFICATIONS=0`), aussitôt.

Le téléphone sonne à part, même sur un VPS sans bureau : un agent qui
t'attend ou a fini, un job qui se termine ou échoue, une PR à toi en CI rouge
ou prête à merger. Sur l'iPhone (iOS 16.4+), le cockpit de l'écran d'accueil
sonne lui-même par Web Push : Réglages › Toi › Notifications › *Dans
le cockpit*, un tap sur **Notifications** demande la permission une
fois, puis un tap sur la notification ouvre la carte dans le cockpit, sans
autre app. Son icône porte un chiffre rouge : ce qui t'attend, un de plus
par notification quand l'app est fermée, remis juste à son ouverture. Sinon (l'iPad, en Safari 15), *Notifications on the phone*
tire un topic secret sur ntfy.sh et montre son QR code ; abonné dans l'app
ntfy, un tap ouvre la carte dans le cockpit. `OMAC_NOTIFY_WEBHOOK` envoie la
même chose en JSON (n8n…), `omac notify --test` en essaie une. Les cases
*On the phone* (`OMAC_NOTIFY_EVENTS`) gardent les événements voulus, par
exemple seulement un agent qui a fini ; *Seulement quand il faut intervenir*
(`OMAC_NOTIFY_HUMAN`) ne garde qu'un agent ou la boucle qui t'attend, une PR à
merger, une opération du cockpit qui a échoué et un setup à relire, et cache
les cases. *Activité en direct des agents*
(`OMAC_NOTIFY_LIVE`, Web Push seulement) garde une notification par agent au
travail, remplacée sans bruit toutes les deux minutes par ce qu'il fait et
depuis combien de temps, puis par celle de sa fin ou de son attente, qui sonne.
Ce n'est pas une Live Activity d'iOS (une app web ne peut pas en créer) : sur
l'iPhone, c'est une notification ordinaire qui se met à jour. Ce qui sort et
comment héberger ntfy : [docs/COCKPIT.md](COCKPIT.md#les-notifications-sur-le-téléphone).

Sous le titre d'une carte, ce que fait son agent : son bilan (`omac report`),
sinon la première ligne de ce qu'il a dit depuis ton dernier message. La carte
sélectionnée ajoute *Open chat* et l'outil qu'il lance ; quand il t'attend, les
choix d'un menu deviennent des boutons. L'écran brut de l'agent n'est jamais
affiché.

| Touche | Action |
| --- | --- |
| **↑↓** / **←→** | Se déplacer / passer d'une vue à l'autre |
| **⏎** | Ouvrir la carte : son chat, la PR ou l'issue |
| **space** | Ouvrir ou fermer la carte |
| **o** | Ouvrir la PR |
| **d** | Afficher ou masquer le diff de la tâche |
| **1–9** | Choisir une option du menu affiché par l'agent |
| **f** | Répondre dans un champ, ou envoyer plus de travail à l'agent. En review, le texte part avec le log de CI en échec, les commentaires ou le conflit : un **f** vide suffit pour dire « corrige ». Un agent arrêté est d'abord relancé |
| **h** | Le chat avec l'agent (ci-dessous) |
| **x** | Interrompre l'agent (esc) |
| **s** / **⇧S** | Livrer |
| **m** | Merger (avec confirmation pour les *Reviews*) ; la copie principale du projet avance aussitôt si elle est propre, sur la base de la PR |
| **c** | Nettoyer une tâche mergée : worktree, session tmux, agent, dev server, et tout processus resté dans le worktree (un serveur lancé en arrière-plan par l'agent) |
| **r** | Lancer la review IA de la PR de quelqu'un d'autre |
| **⌘R** | Recharger maintenant |

**?** les liste dans la page ; toutes sont dans
[docs/KEYBINDINGS.md](KEYBINDINGS.md).

### Le chat (h)

**h** ouvre la conversation avec l'agent : son transcript
(Claude Code) en bulles, les appels d'outils en lignes discrètes,
une question qui t'attend avec ses choix en boutons, et un champ qui envoie
comme **f** (⏎ envoie, ⇧⏎ va à la ligne). `omac inbox` ouvre
*Needs you* sur l'agent qui attend depuis le plus longtemps et passe au
suivant à chaque réponse ; ⌘] saute. ⌘1–⌘9 envoient une réponse rapide : les options proposées
par l'agent d'abord, puis les tiennes (`~/.local/state/omac/quick-replies` ou
`OMAC_QUICK_REPLIES` dans `config.sh`, une par ligne, ou Réglages › Agents et travail › Chat et rapports) ; aucune par défaut.
Elles ne s'affichent pas pendant que l'agent travaille.

### Preuves et bilan de l'agent

Une tâche montre son chemin vers main en tête de son contexte, sur un seul
rail : son issue, la liste de travail de son agent en étapes courtes avec leur
durée, ce qu'il vient de faire sous celle en cours (fichiers, tests avec leur
verdict, commits), les tests lancés par omac, la branche et où elle en est, la
PR avec sa CI, la revue et la fusion. Seules les étapes qui existent sont là :
pas encore de PR, pas d'étape PR ; l'étape Livraison d'omac s'y montre pendant
qu'il livre, qu'il t'attend ou qu'il a échoué. Dessous, *Captures et pages* : les captures, pages `--view`,
fichiers et aperçus HTML qu'il a laissés, et un bouton pour capturer son front
par Chrome headless. Dans l'onglet Navigateur, *Désigner* surligne un élément de la page ; tu écris ce qui doit changer et tu en envoies un ou plusieurs à l'agent avec leur sélecteur, leur texte et la largeur d'écran. L'agent fait
son bilan quand sa tâche change d'état — finie, à relire, bloquée sur toi — et
pas à chaque réponse (`omac report`, demandé par son prompt) ; *Ask for the
report*, dans les actions de la tâche, lui demande un bilan complet (étapes
suivantes, tests, pages) quand tu en as besoin : sa
question ou son résumé s'affiche sous le titre de la carte, les réponses qu'il
propose deviennent les premières réponses rapides du chat (le prompt qu'il
prévoit que tu lui enverras, `--next`, passe avant *Go ahead*, quel que soit
l'agent). Un mot de passe ou une clé qu'il lui faut, il le demande par
`omac report --secret CLÉ` : le chat ouvre une boîte masquée, la valeur va
dans le `.env` du worktree et l'agent ne reçoit que « CLÉ set in .env ». La
livraison prend le titre et la description de PR qu'il a écrits.

### Le backlog

Sous les tâches, le backlog de tous les projets, pour décider avant de
démarrer : *Next* (les issues épinglées avec **p**, dans l'ordre donné par
**⌥↑ / ⌥↓**), *Assigned to me*, puis le reste sous *Backlog*, replié jusqu'à
un clic ou un filtre. **⏎** démarre une issue comme `omac issue`, **a** te l'assigne,
**c** la ferme (*Completed* ou *Not planned*), **n** ou **⌘N** en écrit une
nouvelle dans le projet de la carte sélectionnée. Une issue épinglée quitte
*Next* une fois fermée ou démarrée.

Une **session libre** (dans l'accueil, *Envoyer à › Une session libre*) lance un agent sur ton seul prompt, dans son
propre worktree, sans issue : sa carte dit `Libre`, et omac ne livre rien de lui-même ; il propose seulement ce que
l'état git de la branche demande, **Ouvrir la PR** ou **Pousser**, sur un clic. Son menu choisit aussi un **métier**
(aucun par défaut) : un agent décrit par un fichier Markdown (`metiers/<nom>.md`, ou un que tu as écrit dans
*Réglages › Métiers*), lancé sur son prompt, son modèle et ses connecteurs claude.ai ; `omac free ROOT "prompt"
--metier tracking` depuis le shell. Comment en écrire un : [FREE-SESSION.md](FREE-SESSION.md). *Réglages › Métiers*
montre les métiers, communs à tous les projets, et en modifie un : son prompt, sa description, son modèle et un
interrupteur par connecteur claude.ai de ton compte Claude. Le métier décide des connecteurs de ses agents : un agent
de tâche reçoit ceux du métier `code`. Enregistrer un métier d'omac écrit ta copie, pour tous les projets, hors du
dépôt d'omac ; *Revenir à celui d'omac* la supprime. Un projet ajoute ou retire des connecteurs pour ses seuls agents
depuis sa page (*Réglages › Projets*, *Connecteurs par métier*) : le connecteur d'un client reste à son projet.
*Réglages › Projets* liste les projets et ouvre la page de l'un d'eux : son nom, montré partout et modifiable dans sa
tête (vide, celui du dossier ; le dossier n'est ni renommé ni déplacé), son compagnon, ses ressources, ses connecteurs
par métier, puis ses réglages de code quand c'est un dépôt. **+ Métier** en écrit un nouveau en quelques mots (« rédacteur SEO pour les fiches produit ») :
*Enrichir* fait écrire par un agent son prompt, ses connecteurs (ceux du compte seulement), ses skills (celles
installées seulement) et ses routines si les mots en demandent ; tu le relis dans l'éditeur et rien n'est écrit avant
*Enregistrer*. *Ré-enrichir* donne au métier ouvert un nouveau brouillon d'après une consigne (« plus court », « ajoute
Ahrefs »).

Le **Dashboard** montre d'un coup d'œil ce qui se passe et ce qui s'est passé, les tâches, comme un centre de contrôle : six chiffres en haut (ce qui t'attend et depuis quand, les agents au travail sur
la place du pool, ce qui a été livré aujourd'hui, les alertes, le quota 5 h et le rythme de la semaine, le coût du
jour), chacun un clic vers sa liste ; puis **À trancher**, ce qui t'attend, le plus ancien d'abord,
une ligne chacun avec son bouton (Répondre, Voir le plan, Voir le bilan, Ouvrir), et **En direct**, une ligne par agent
au travail ; à droite les **Alertes** (CI rouge, conflit, fenêtre de 5 h à 90 % ; une machine éteinte n'en est pas une), les quotas Claude,
les machines et les issues d'*À suivre*. **+ Lancer** dans sa barre ouvre la boîte de départ pour une tâche (où
arrive aussi une issue envoyée au Dashboard), ou l'écran de la vue Agents pour lancer un agent. Le chat du compagnon reste à
droite, repliable.

Par défaut (Réglages › Agents et travail › Modèles, *Un compagnon par projet actif* ; `omac config set OMAC_ORCHESTRATOR 0` les éteint), chaque projet garde un
**compagnon** dès qu'omac le connaît, avant sa première tâche, pour aider à
le mettre en place : l'agent de son checkout principal, avec la puce « compagnon » sur sa
carte. Tu lui parles comme aux autres (chat, réponse, notifications quand il
t'attend) pour savoir où en est le projet, ou pour qu'il relance un agent,
démarre ou réordonne une issue de *Next*, rédige une issue. Il ne fait rien de
lui-même, mais c'est un vrai agent de code : demande-lui un hotfix et il
corrige, teste et committe sur le checkout principal (sans pousser), une fois
que `omac hotfix --check` dit que ce checkout est sûr. `omac watch` le
relance dans la minute s'il s'arrête, sans prendre le focus ; il ne compte pas
dans `OMAC_MAX_AGENTS`. Sans message ni événement pendant
`OMAC_COMPANION_SLEEP_HOURS` (24 ; 0 jamais), il se met en veille, montré par une lune (« en veille depuis 2 j »), sauf
si une boucle ou une veille qui doit le réveiller le garde ; lui écrire, une routine, la fin d'une
boucle ou une anomalie à relayer le réveille sur la même conversation. De
même, une tâche inactive depuis un jour se met en veille (agent et front arrêtés, un message la
réveille). `OMAC_ORCHESTRATOR_AGENT` choisit son agent, et
`omac orchestrator` dit où chaque projet en est. Sa conversation grossit
au fil de la journée : **Fresh start**, dans son détail, lui donne une
conversation neuve (`/clear`, ou un redémarrage s'il est occupé ou n'est pas un Claude dans son terminal) qui
reprend son carnet et l'état d'omac (`omac orchestrator --fresh`). Il tient ce carnet au fil de l'eau (en cours,
décisions, promesses, surveillances, suite : `omac orchestrator --notes`) et le retrouve avec son brief après un
`/clear` ou une compaction. Avec Claude Code, un petit anneau devant
son Fresh start se remplit jusqu'au moment où Claude résume la conversation tout seul (vers 367 000 tokens) : rien à
faire alors, Fresh start sert à changer de sujet. `OMAC_ORCHESTRATOR_MODEL`
(par exemple `haiku` ou `sonnet`) le fait tourner sur ce modèle, au démarrage
comme à la reprise ; son brief envoie les diffs, anomalies, hotfixes et
découpages en issues à un sous-agent Opus. Claude Code prend aussi deux réglages par rôle, vides par défaut :
le modèle de ses sous-agents (`OMAC_CLAUDE_SUBAGENT_MODEL` pour les tâches, `OMAC_ORCHESTRATOR_SUBAGENT_MODEL`
pour le compagnon, passé dans `CLAUDE_CODE_SUBAGENT_MODEL` ; un `Agent` lancé avec un modèle explicite,
comme les escalades vers Opus, le garde) et son effort de raisonnement (`OMAC_CLAUDE_EFFORT`,
`OMAC_ORCHESTRATOR_EFFORT` : `low`, `medium`, `high`, `xhigh` ou `max`, passé en `--effort`). On en active un
seul à la fois et on le mesure deux jours avec `omac usage --audit` (docs/COCKPIT.md). Pour un seul projet, ou tous
sauf un : Settings › le projet › *Companion* (`on`, `off`, ou comme le
réglage global), règle son `PROJECT_ORCHESTRATOR`.
**Pause**, sur sa carte, le quitte et empêche `omac watch` et `omac restore` de
le relancer, même après un redémarrage ; **Reprendre** le ramène sur la même
conversation (`claude --resume`, aucun prompt envoyé), et Fresh start lève la
pause et repart sur son carnet (`omac orchestrator --pause|--resume
[PATH]` ; `omac orchestrator` affiche `paused`).

**Supervisor.** Avec `OMAC_SUPERVISOR=on`, les demandes de permission d'un agent reçoivent une réponse
par des règles au lieu d'attendre : `supervise/rules.default` (git en lecture, tests, `omac
report`) et les tiennes dans `supervise.local` (`omac supervise rules add allow Bash 'make lint*'`).
Une règle `deny` (`sudo`, `rm -rf /`, `git push --force`…) refuse ; chaque commande d'une chaîne Bash
doit être autorisée pour que la chaîne le soit, une règle `ask` reprend une autorisation
(`gh pr create --body-file`), et une substitution ou une redirection te demande toujours. Une
règle `deny` tient quelle que soit l'écriture de la commande (`env sudo`, `(sudo …)`,
`git -C . push -f`, `rm -fr`). Les réglages du Supervisor (`omac supervise rules`,
`OMAC_SUPERVISOR`, `config.sh`, `supervise.local`) et le trousseau sont refusés
aux agents, `tests/run.sh` (et les `tests/run/*.sh` qu'il charge) et `npm test` ne sont autorisés que s'ils n'ont pas été modifiés, et
sous macOS les règles de chemins ignorent la casse. Un `deny` ne reste que pour ce qui ne se rattrape pas ou
est dangereux ; chaque règle dit pourquoi sur la ligne au-dessus d'elle. `omac supervise log` montre chaque décision, `suggest` les commandes
demandées trois fois ou plus (`--apply` ajoute celles qui ne suppriment, ne publient ni n'exécutent de code),
`rules add allow|deny|ask` écrit une règle dans `supervise.local`, et **Toujours autoriser les commandes de ce genre**
sur une commande demandée du Journal ajoute sa règle depuis le cockpit. `status|take|release|act` est ce que le compagnon appelle.

**Boucle.** `omac loop start 1 2 3 --parallel 2 [--merge] [--name NOM] [--profile auto|serial|dependent] [--review ai|off] [--qa on|off] [--agent AGENT] [--mode MODE] [--env ENV]` (depuis le checkout
ou un worktree d'un projet ; sans numéro, le *Next* du projet) fait tourner des
issues toutes seules, au rythme d'`omac watch` : chacune démarre comme depuis
le board (avec l'agent, le mode et l'environnement choisis à la mise en place de
la boucle, sinon ceux que Start présélectionne), et quand son agent rapporte « done » et que ses tests passent, elle
passe en **relecture** (un relecteur éphémère reçoit un dossier, jamais la longue
conversation du compagnon, sur le modèle codeur de Claude (`OMAC_CLAUDE_CODER_MODEL`), et termine par `omac loop approve PATH` ou
`omac loop feedback PATH TEXT` ; sans Claude pour le lancer, la carte t'attend ;
`omac loop interventions [--days N]` compte les interventions et leurs tokens par motif). Puis la base d'origin est fusionnée dans la
branche (un conflit repart chez l'agent, jamais résolu par la boucle), la PR
est livrée, et une CI rouge envoie le log des jobs en échec à l'agent, deux
fois au plus (un projet sans CI, `OMAC_CI=off` ou `PROJECT_CI=off`, ignore les
checks et merge sur le reste ; un dépôt sans workflow sur les PR n'attend pas de check, et une CI que GitHub
n'a pas lancée, facturation refusée, ne compte pas comme rouge). Verte, elle est **prête** : mergée aussitôt avec `--merge`, sinon
tu reçois « #N prête à merger ». Après le merge, le checkout principal tire
(`--ff-only`, jamais par-dessus des changements), les vérifications du projet
passent (son `PROJECT_CHECKS`, `omac project set`, sinon les lignes de
`.omac-checks` ; les agents ne lancent que le test de leur changement, et avec
`OMAC_NIGHT_TESTS` la suite entière d'omac tourne la nuit : rouge, une tâche
« Réparer les tests » passe en tête de boucle), OMAC relance son watch et son serve quand c'est lui le
projet, le worktree est nettoyé et l'issue suivante démarre. Une question, une
demande de permission, un plan, un conflit que l'agent n'a pas résolu, une CI
rouge deux fois, un pull ou des vérifications en échec : **à toi**, la boucle
ne répond jamais à un agent. `omac loop status`, `stop` (rien de nouveau ne
démarre) et `retry N` ; dans le cockpit, la section Boucle du board
(une carte, le nom de la boucle en badge, un *Arrêter* qui demande confirmation, un *Effacer* une fois finie)
et *Boucler…* dans le backlog (choisir des issues, Nom, Enchaînement, Parallèle, Merger quand
c'est vert, Revue IA). `--profile serial` lance un seul développement à la fois : la suivante démarre quand la
précédente est prête à merger (sa PR reste suivie ; une PR qui passe ensuite en rouge ou en conflit est à toi).
`--profile dependent` ne démarre la suivante qu'après le merge de la précédente, le pull du checkout principal et
les vérifications vertes, avec un court handoff tiré de son rapport et de son commit. `--review off` saute le
relecteur IA ; le merge reste le tien sauf `--merge`. `--qa on` (par défaut : *QA avant livraison* du projet)
teste chaque tâche relue sur son worktree avant de la livrer : une tâche que la QA trouve non corrigée retourne
une fois à son agent, puis vient à toi. La pastille **QA** de la tâche ouvre le dernier verdict (chaque critère et
sa preuve), et **Lancer la QA** teste une tâche hors de la boucle. La QA apprend de toi : les verdicts que tu
contredis (un succès que tu renvoies, un « non corrigé » que tu approuves) sont donnés en exemples à ses prochains
runs sur le projet (les 3 derniers), et la carte de la boucle montre son accord avec toi sur 30 jours.

Un **lot** prend plusieurs issues une par une dans un seul worktree : *Grouper…* dans le backlog, puis *Un par
un* (ou `omac batch ROOT N1 N2…`). Chaque issue a une session neuve et son propre commit, poussé après chacune, et
le lot ouvre une seule PR à la fin. Sa carte affiche *Lot 3/5* et *1 bloquée* ; dans la tâche, la liste du lot
donne à chaque issue son état (à faire, en cours, fait, bloquée, sautée), le commit d'une issue faite (un tap ouvre
son diff) et son résumé, ce qu'attend une issue à faire, et la question d'une issue bloquée avec ses options. Les
issues à faire se réordonnent par leur poignée ou Alt+↑/↓ ; *Répondre*, *Réessayer*, *Sauter* et *Ajouter une
issue* agissent sur les éléments, *Arrêter après cette issue*, *Pause* et *Ouvrir la PR sans les bloquées* sur le lot.

Un dépôt que le compte actif de `gh` ne peut pas lire (le dépôt privé d'un
autre compte connecté, que `gh auth status` liste) : Settings › le projet ›
*GitHub account* choisit ce compte, règle son `PROJECT_GH_USER`.
Tous les appels `gh` d'omac pour ce projet (backlog, issues, PR,
ship, merge, review, setup) et la session tmux de son agent prennent alors le
jeton de ce compte (`GH_TOKEN`), sans `gh auth switch` : le compte actif ne
change pas pour les autres projets. Une session ouverte avant le réglage le
reçoit à sa réouverture. `omac doctor` signale un projet dont le dépôt est
illisible avec son compte et nomme celui qui peut le lire ; Réglages › Comptes et accès › GitHub
liste les comptes connectés, *Rendre actif* sur chaque compte non actif lance
`omac github switch COMPTE` (`gh auth switch`, puis une synchro GitHub), *Ajouter un
compte…* en connecte un autre (il devient le compte actif), et le composer de
nouvelle issue nomme le compte qui la créera.

Deux comptes Claude (un siège de ta boîte pour les clients, un compte perso
pour tes projets) : un projet peut nommer son dossier de config Claude,
son `PROJECT_CLAUDE_CONFIG_DIR` (`~/.claude-perso`)
(Settings › le projet › *Dossier du compte Claude*). Tous ses agents Claude
(tâches, revues, compagnon, et leurs reprises après un redémarrage)
démarrent alors avec `CLAUDE_CONFIG_DIR` à cette valeur, et omac y lit ses
transcripts et ses plans. Connecte-toi une fois avec `CLAUDE_CONFIG_DIR=~/.claude-perso
claude`, puis `/login`. Claude Code range cette connexion dans le trousseau macOS sous
`Claude Code-credentials-<8 premiers hex du SHA-256 du dossier>` (`Claude
Code-credentials` pour `~/.claude`, le défaut), dans `<dossier>/.credentials.json`
ailleurs. Un Claude Code lancé par SSH, où le trousseau reste verrouillé, renouvelle
la connexion dans ce fichier : omac lit les limites avec celle des deux qui dure le
plus longtemps (`security unlock-keychain` d'abord lui fait renouveler celle du
trousseau). Jamais de repli silencieux : un dossier absent ou sans connexion qui marche
(aucune, ou expirée sans renouvellement possible) ne démarre aucun agent, le pool n'y
envoie jamais une tâche, et omac dit pourquoi une fois par compte (un message dans la
boîte, `omac doctor` ; Réglages › Comptes montre *Connecté* ou *Plus connecté* avec la
commande). `omac
usage` montre une fiche par compte (`claude`, puis `claude-<nom du dossier>`), et la
file ne retient un projet que lorsque *son* compte atteint `OMAC_USAGE_STOP`. Le dossier est un
home Claude à part : `CLAUDE.md`, `settings.json`, plugins, skills et mémoire (`projects/*/memory`)
ne sont pas partagés avec `~/.claude`, lie ceux que tu veux partager (`omac skill --install`
ajoute le skill omac à chaque dossier). Sans le réglage, rien ne change.

**Un pool d’abonnements.** `OMAC_AGENT_POOL` (Réglages › Agents › Pool d’abonnements, ou `config.sh`)
liste les comptes dans l’ordre où tu veux les utiliser, un `agent:dossier` par ligne
(`claude:~/.claude-perso`, `claude:~/.claude-pro`, `claude:` ; dossier vide : le
compte par défaut ; `!` devant : désactivé). Une tâche qui démarre sans agent choisi à la main prend la
première entrée dont les fenêtres sont sous `OMAC_USAGE_STOP`. Quand son compte est à sec (son agent dit
qu’il a atteint sa limite, ou ses fenêtres atteignent `OMAC_USAGE_STOP` pendant qu’elle est au repos),
`omac watch` la passe à l’entrée suivante disponible avec sa conversation (`agent_switch` : même worktree,
même branche, même PR ; de Claude à Claude, la même session reprend dans le dossier de l’autre compte) :
la carte, le journal (source Pool) et une notification disent de quel compte à quel autre et pourquoi.
Une tâche ne revient jamais d’elle-même ; les nouvelles tâches reviennent sur une entrée plus haute dès
que sa fenêtre se réinitialise. Pool épuisé, la file s’arrête comme avant et dit quand la première
entrée se libère. Le `PROJECT_AGENT_POOL` d’un projet remplace la liste pour lui ; un projet qui a son
propre compte Claude reste dessus, jamais basculé sur le pool global (ses connecteurs claude.ai sont ceux de ce compte). Sans pool, rien ne change.

Le pool sert aussi aux **compagnons** (#978) : avec `claude:~/.claude-perso` puis
`claude:`, le compagnon d’un projet démarre une nouvelle conversation (premier démarrage, `omac orchestrator --fresh`)
sur la première entrée sous `OMAC_USAGE_STOP` : le compte perso est épuisé avant le pro. Quand son compte est à sec
alors qu’il est au repos, `omac watch` fait un Nouveau départ sur l’entrée suivante (sur son carnet et l’état d’omac ;
à sa limite, sa conversation est copiée et reprise sur l’autre compte). Il ne bascule jamais en pleine
conversation ni de lui-même vers l’arrière : la pilule, le journal (source Pool) et une notification disent le compte
et la raison ; le prochain Nouveau départ reprend la première entrée disponible.

**Connecter un compte depuis le cockpit.** Dans Réglages › Agents › Pool d’abonnements, *Connecter un
compte* prend un nom (`pro`, `perso`…) : omac crée `~/.claude-NOM` (un
nom déjà pris, ou fait d’autre chose que de minuscules, chiffres, `-` et `_`, est refusé) et s’y connecte
dans une session tmux cachée, téléphone compris. La carte affiche le lien à ouvrir ; connecte-toi
avec l’abonnement, colle dans le champ le code affiché et omac le tape dans la connexion. Une fois connecté, le compte
rejoint la fin du pool et ses jauges d’usage apparaissent. Un code faux, une connexion laissée au-delà de
15 minutes ou *Annuler* ferment la session et suppriment le dossier vide :
aucune entrée n’est ajoutée au pool. Chaque ligne du pool a *Reconnecter* (une connexion expirée, même
parcours) ; la retirer propose *Supprimer le dossier* à part, après confirmation. Le code collé ne passe
jamais par un journal, une notification ni `omac.db`.

**Un dossier pour les réglages des comptes.** Chaque compte Claude a son dossier de config : une permission
accordée dans l’un n’atteignait pas les autres. `omac pool share` (`--dry-run` liste ce qu’il ferait) fusionne
dans `~/.claude-shared` les `settings.json` des comptes (les `permissions.allow`/`deny` réunies sans doublon ;
sur une clé en conflit la valeur du compte par défaut l’emporte et le conflit est affiché), le `CLAUDE.md`,
et chaque skill, agent, commande et style de sortie, puis les remplace par des liens. Partagé : ces éléments.
Pas partagé : `.credentials.json`, `.claude.json` (identité, confiance, serveurs MCP : listés dans le
rapport, jamais déplacés), `projects/`, `plugins/` (leurs chemins sont propres à chaque compte ;
`enabledPlugins` est dans les réglages partagés), `skills/synced/` et l’état des processus. Chaque élément
remplacé est gardé à côté de son lien en `NOM.bak-DATE` (les skills dans `skills.bak-DATE/`, hors du dossier
que Claude lit) : pour revenir en arrière, supprimer le lien et remettre la sauvegarde. Rien ne change sans la
commande ; un nouveau compte reçoit ses liens à sa connexion, `omac doctor` signale un élément partagé qui
n’est pas un lien, et Réglages › Agents › Permissions des agents règle les règles autorisées et refusées de
tous les comptes d’un coup.

*Next* est la file des agents : ce qu'on démarre quand un agent se libère.
`omac config set OMAC_MAX_AGENTS 3` fixe combien tournent à la fois (une tâche
qui t'attend, au travail ou avec un agent vivant ; le checkout principal ne
compte pas). Sous la limite, *Needs you* propose **Start #N**, la première issue
de *Next* ; le nettoyage d'une tâche mergée propose la première de *Next* de son
projet (d'un autre projet si la sienne est vide), dans le panneau Jobs ou en
toast. Rien ne démarre tout seul : **Start #N** pose l'issue dans la boîte du
Dashboard, où se règle tout lancement. À la limite, Start et les cartes de *Next* affichent
`3/3 agents` en citron, sans bloquer. Sans `OMAC_MAX_AGENTS` (ou à 0), pas de
limite : seul le nettoyage propose la suivante. Cette limite est celle du
serveur ; un worker a la sienne, sur sa carte de la vue Machines. La boucle, elle,
attend : elle ne démarre une issue que sur une machine sous sa limite et qui a
de la mémoire, et la carte dit « attend une place sur … » en attendant.

Le filtre du Backlog (**/** ; esc pour revenir) restreint toutes ses
colonnes à la fois ; le board, la boîte de réception et les autres vues
montrent toujours tous les projets. **@** (dans le filtre ou depuis le board) propose les
projets : ⏎ ou tab en fait un badge, ⌫ dans un filtre vide retire le dernier. **@!** fait de même pour cacher un
projet : son badge est barré et ses issues disparaissent.

Tu restes dans le cockpit : rien de ce qu'il fait n'ouvre de sélecteur ni de
dialogue (il demande dans son panneau latéral et confirme dans ses propres
dialogues), et ce qu'il lance, envoie ou livre tourne derrière lui : le
terminal ne passe pas au premier plan, le navigateur s'ouvre en arrière-plan.
Seul **o** (le navigateur) t'emmène ailleurs.

Sur macOS, `omac serve --start` et `omac watch` lancés par SSH utilisent le
serveur `tmux -L omac` existant pour garder l’accès au trousseau de la session
graphique, y compris après `omac update`. Sans ce serveur, le démarrage est
refusé : ouvrir une session sur le Mac et y lancer `omac startup`, puis
réessayer. `omac doctor` signale un Core ou un watch encore lancé sous SSH.

### Démarrer une issue (omac issue)

`omac issue [path]` fait passer le cockpit au premier plan sur le backlog ;
↑↓ parcourent les issues, **⏎** en ouvre une sur sa section *Start*. **⏎**
à nouveau crée une branche
liée à l'issue sur GitHub (`gh issue develop`, donc la PR la fermera), depuis
la base choisie (`development`, ou le `git config omac.base` du dépôt,
présélectionné), son worktree, le front sur l'env choisi, puis lance l'agent
choisi sur l'issue et ses commentaires, dans le mode choisi. La branche garde
sa base (`git config branch.<branche>.omacBase`) : sa PR s'ouvre dessus, ses
commits se comptent contre elle, et sa carte affiche `→ preprod` quand ce
n'est pas la base du projet. Les modes :

- **Plan + code** : le plan mode de Claude, sur les modèles de ⌘, › Agents ;
- **Plan**, **Code**, ou un simple **Prompt**.

Plan + code ne planifie que les inconnues techniques restantes ; **Code** sert
une tâche dont l'approche est déjà vérifiée sur le code actuel : l'agent
contrôle ses hypothèses en local, puis code et teste, sans plan à approuver, et
dit laquelle est fausse si le code contredit l'issue. La carte de la tâche
montre le mode de départ. Le compagnon peut choisir Code ou Plan + code dans
un lancement déjà autorisé (votre choix explicite prime ; le défaut du projet
n'est pas touché).

Claude planifie sur un modèle et code sur un autre : en Plan + code
il lance l'`opusplan` de Claude Code, le plan sur le **Modèle du plan** de ⌘,
› Agents (`OMAC_CLAUDE_PLANNER_MODEL`, Opus 5.6 par défaut) et le code, une
fois le plan validé, sur le **Modèle du code de Plan + code**
(`OMAC_CLAUDE_CODER_MODEL`, Sonnet 5.6) ; Plan démarre sur le premier ; Code,
sans plan sur lequel s'appuyer, sur le **Modèle du mode Code**
(`OMAC_CLAUDE_CODE_MODEL`, Opus 5.6) ; Prompt sur celui de Claude. Un modèle
choisi au Start l'emporte sur ces réglages. Chaque sélecteur propose les modèles Claude actuels, *Modèle
par défaut de Claude* (aucun modèle donné) ou n'importe quel autre nom. Le
worktree retient son mode : une reprise, après un redémarrage aussi, planifie
et code sur les mêmes modèles ; un changement vaut pour le prochain lancement
ou la prochaine reprise.

Chaque Start a un switch **autopilote** suivi d'un éclair, coupé par défaut pour tous les projets et tous les
agents (#1121, #1128) : l'autopilote se choisit pour une tâche, ou pour une boucle au moment de la lancer (ses tâches
sont alors en autopilote), jamais pour un projet. Allumé, l'éclair aussi, la tâche part seule : avec Claude en Plan + code, omac répond « Yes, and
use auto mode » sur la boîte de dialogue du plan dès qu'elle s'affiche, repérée par son libellé, mais seulement
pour un plan qui finit par `Open points: none` : un plan qui liste des points ouverts (un choix à trancher, une
hypothèse fausse, un impact ailleurs) ou sans cette section attend Approve dans Needs you, ses points ouverts en
tête de la carte du plan. Coupé, l'éclair éteint, c'est une tâche normale : son plan attend le bouton Approve et
c'est toi qui merges. Un plan que personne n'a approuvé ni refusé est approuvé après
`OMAC_PLAN_WAIT_MINUTES` (60 ; 0 jamais), pour qu'une tâche n'attende pas toute la nuit : son agent tranche lui-même
les points ouverts. Chaque choix qu'un agent fait sans toi (`omac report --decided`) revient dans un message de la boîte
par projet à `OMAC_MORNING_RECAP` (07:00, l'heure de la machine ; vide jamais), groupé par tâche. Le compagnon d'un projet ne met rien en autopilote
de lui-même, seulement quand tu le lui demandes (`autopilot: true` sur son `start` ou `loop_start`) ; une ancienne
ligne `PROJECT_AUTOPILOT` est ignorée (`omac doctor` le dit). Une tâche en autopilote a un éclair sur sa carte, et va seule jusqu'au merge dans la branche de base
de son projet : la revue à contexte neuf, la QA
contre les critères d'acceptation, la CI et les captures remplacent la relecture humaine du code. Un défaut
retourne à l'agent un nombre borné de fois (`OMAC_AUTOPILOT_REVIEW_TRIES`, 2 pour la revue), puis Needs you.
Certains changements ne passent jamais seuls : une PR qui ne vise pas la base du projet, un diff sur un chemin
sensible (`OMAC_AUTOPILOT_HOLD`, plus un fichier `.omac-hold`), un risque signalé par la revue, une PR sans
aucun check de CI, et une tâche à laquelle tu as écrit toi-même (elle s'arrête à « prête » avec « tu as repris la main » jusqu'à ce que tu la merges ou que tu appuies sur *Rendre l'autopilote*). Il merge, il ne déploie jamais. Une question, une permission ou une boîte de confiance attend toujours.
À la place d'un « prête à merger » à approuver, chaque merge donne une seule notification (« #N mergée dans base ») qui
ouvre son bilan (l'*Historique* d'Agents, filtré sur *Terminées*) : ce qui a été mergé et où, le rapport de l'agent, les tests, le
verdict QA critère par critère, les captures et le nombre de renvois, écrit depuis les artefacts de la tâche (un
artefact absent est « non rapporté ») et posté en commentaire sur la PR mergée.
Chaque tâche terminée, mergée, fermée ou abandonnée, laisse une fiche dans l'**Historique** d'Agents (filtre *Terminées*), avec sa durée, sa consommation et sa conversation archivée, sans retarder le nettoyage ; les fiches lues sont purgées après 30 jours.

**Après la fusion, une tâche se nettoie toute seule**, d'où que tu l'aies mergée (une carte, sa page, GitHub, la boucle) :
dès que son agent est au repos et qu'aucun message ne l'attend, le worktree, l'agent et le front partent, et sa fiche reste
dans l'Historique. Rien n'est perdu : un worktree avec des changements non commités, des commits faits après la fusion ou
un agent relancé reste là, et la page de la tâche dit pourquoi en une ligne, avec **Nettoyer** et **Jeter les
changements**. Une tâche sur une machine hors ligne est nettoyée à son retour.

Deux options de Start de plus : **Environnement** (pour tous les env ;
éteint par défaut : rien ne monte, « Démarrer le front » sur la carte monte la stack et le serveur
de dev plus tard ; allumé, l'agent démarre quand même tout de suite, ils montent en arrière-plan et
un échec est un avertissement sur la carte, jamais une attente) et, pour Claude, **Effort**
(`--effort`, présélectionné sur `OMAC_CLAUDE_EFFORT`, gardé pour les reprises de la tâche), dont
le défaut est un select dans ⌘, › Réglages. Dans la boîte de l'accueil, un
projet qui a un environnement a un petit **interrupteur d'environnement** à côté de celui de
l'autopilote : allumé, l'environnement se lance en arrière-plan et l'agent démarre tout de suite ;
éteint, rien n'est lancé. Son dernier état est retenu par projet.

**Claude en stream-json.** Chaque agent Claude, compagnons compris, tourne
en `claude -p` stream-json derrière un petit pont Node dans son pane tmux : le
chat montre la réponse mot à mot, un message est remis comme une ligne JSON et
jamais tapé dans un terminal, et une permission, une question ou un plan arrive
comme une demande que la carte Needs you et ses choix répondent. Le chat choisit
le modèle et le mode de permission (ni `/model`, ni shift-tab). Quand le Claude
du pont meurt ou demande de se reconnecter, omac te dit pourquoi ; un compte se
reconnecte depuis le panneau des comptes. Un agent Claude démarre en mode auto, sauf si une
issue le lance en mode plan ou qu'une reprise garde le mode de sa conversation
(`OMAC_CLAUDE_PERMISSION_MODE` : `auto`, `acceptEdits` ou `default`). Le pont demande Node 24 et le Claude Code que
`omac doctor` nomme : sans eux l'agent ne démarre pas, et omac te dit pourquoi.

Le mode présélectionné est le défaut de l'agent dans le projet : celui de
la page du projet › Workflow (*Mode par défaut*, pour chaque agent
qui l'a), sinon celui de `omac modes default AGENT MODE` lancé dans le projet
(`omac modes default claude code`), sinon le premier de la liste. Le même onglet
règle l'*Environnement par défaut* du projet (`local` ou un script `dev:<env>`,
sinon le dernier choisi) et, avec les workers de tâches (`OMAC_WORKERS=on`), sa
*Machine par défaut*, ce serveur ou un worker appairé, présélectionnée dans le
champ Machine du Start. Sans elle, le champ dit *Automatique* suivi de la
machine que prendrait OMAC : ce serveur tant qu'il a de la place, sinon le
worker qui a le plus de mémoire libre ; la boucle et le compagnon placent leurs
tâches de même. Une issue au label `vps` (`OMAC_VPS_LABEL`) démarre
sur ce serveur quelle qu'elle soit, sauf machine choisie au Start. Un autre mode
choisi au démarrage ne vaut que pour cette issue.

Le skill d'OMAC (`skills/omac`) se lie dans les dossiers de skills de Claude
avec `omac skill --install` (ou Réglages › Système › Démarrage › Skill OMAC) : une
session lancée hors d'OMAC connaît alors `omac report`, `omac state` et les
worktrees ; `omac update` le met à jour, `omac doctor` dit quand il manque, et `omac skill --uninstall` retire le lien.
Les modes vivent dans `modes/`. Une issue `in progress` rouvre simplement son worktree, et
l'agent d'un worktree rouvert reprend sa conversation. **o** ouvre l'issue
dans le navigateur, **c** la ferme sur GitHub, **/** filtre. Il faut `gh`
connecté ; le prompt et les agents proposés se règlent dans `config.sh`.

### Nouvelle issue

**n** ou **⌘N** ouvre l'éditeur dans le backlog : le projet, un titre, un
corps Markdown avec son aperçu (*Preview*), et des images ou des fichiers
joints (collés, glissés ou par le bouton). Le brouillon de chaque projet reste
dans la page jusqu'à ce que l'issue existe, même si la création échoue ;
**Discard** l'efface.

Une issue existante s'ouvre dans le même panneau : titre et corps y sont
modifiables (bascule Write / Preview, **Save** les écrit sur GitHub), ses
commentaires et ses checks en dessous. **Start #N** (**Resume** une fois
lancée) ne la lance pas de là : comme une ligne de *Next*, il pose l'issue en
badge dans la boîte du Dashboard, où se choisissent son environnement, son
agent, son mode, son modèle et son effort, et Envoyer la lance. Toute tâche se
règle et part de cette boîte ; le rond gris **+** à gauche d'Envoyer y joint
des images ou des fichiers, envoyés sur GitHub et insérés en lien dans le texte.

- **⌘⏎ Create** : l'issue telle qu'écrite, ouverte ensuite dans le backlog.
  Avec **Launch now** cochée, elle devient **Create and launch** : l'issue est
  créée puis posée dans la boîte du Dashboard pour y être réglée et lancée.
- **Draft with AI** demande à l'agent (`OMAC_DRAFT_CMD`,
  `OMAC_NEW_ISSUE_PROMPT`) de lire le code et d'écrire un titre et un corps à
  partir de ton idée. C'est un job d'`omac serve` : il revient même si tu
  quittes la page. **Use it** le met dans l'éditeur ; rien n'est créé avant
  que tu relises.
- **Réglages › Agents et travail › Usage et budget › Prompts** liste chaque prompt qu'OMAC envoie à un agent
  (le prompt de départ, une revue, la commande d'ébauche, la section
  `omac report`, le brief du compagnon, les messages de la boucle…)
  avec ses variables : modifie-en un, ou rétablis son défaut.
  Une modification reste sur cette machine (`prompts.local/`, ignoré par git :
  `git status` reste propre et `omac update` la garde) et vaut pour la
  prochaine tâche, revue, ébauche ou analyse lancée. Les défauts sont dans
  `prompts/` et `modes/` ; `omac prompts` fait pareil depuis le terminal. Ceux
  qu'OMAC relit (la section du rapport, le `TITLE:` de l'ébauche) sont
  signalés : garde ce qu'ils demandent.

## Réglages et projets (⌘,)

**⌘,** ouvre les **Settings** du cockpit (`omac dashboard --settings` aussi) :
les réglages de chaque projet ; pour OMAC, la langue, le dossier des projets
et la branche de base, les sessions, les apps, le board, les notifications, le
lancement à l'ouverture de session (`omac login`), `omac serve` ; *Agents* (connexions, clés d'API,
`agents.env`, connexion GitHub) et *Checks* (`omac doctor`). Chaque réglage documenté dans
`config.sh.example` y est, avec son défaut affiché tant qu'il est vide (Workflow
regroupe ceux de la stack, des ressources, de l'usage, de la boucle, de la QA,
du Supervisor et des anomalies), sauf les secrets, les commandes lancées sans toi
et ceux de l'installeur. Tout atterrit
dans `config.sh` via `omac config`, donc la CLI voit les mêmes valeurs. Une ligne de
`config.sh` qui pose un réglage qu'omac ne lit plus est ignorée, et `omac doctor` le dit.

OMAC parle français ou anglais : Réglages › Toi › *Profil et langue* › *Langue*
(`OMAC_LANG`), *Automatique* par défaut (la langue du Mac, l'anglais quand
OMAC ne l'a pas) ; le premier écran la propose aussi. Le cockpit change tout de suite, sans recharger, et les métiers
livrés avec lui (pas ceux que tu as modifiés, ni les routines déjà créées) ; les
notifications et les messages de la CLI suivent dans
les prochaines versions. Ce qu'écrivent les agents, les PR et les commits ne
sont jamais traduits. Les agents reçoivent toujours leurs briefs, relances et
retours en anglais ; dans une autre langue que l'anglais, une ligne du brief
leur demande de te parler dans celle-ci, et **Draft with AI** y écrit
l'issue. Ajouter une langue, c'est un fichier,
`i18n/<code>.tsv` ([CONTRIBUTING.md](../CONTRIBUTING.md)).

Quand OMAC a du retard sur son dépôt, un point s'allume sur l'entrée
**Machines** de la navigation ; la carte de ce serveur y a **Mettre à jour et
redémarrer** : `omac update --restart`, puis `omac watch` et `omac serve`
relancés et la page rechargée. Une mise à jour refusée (un changement local
dans un fichier suivi) donne sa raison sur cette carte, encore après un
redémarrage d'`omac serve`, et **Revenir à `<commit>`** lance
`omac update --rollback`. Avec des workers, **Tout mettre à jour** en haut de
la vue met à jour ce serveur, puis envoie chaque worker sur son nouveau
commit : celui où un agent travaille dès que son dernier agent s'arrête, celui
qui est éteint à son prochain contact, dès qu'aucun agent n'y travaille.
Une tâche n'attend jamais la fin des agents d'un worker en retard : occupé, il
la prend avec sa version et se met à jour après ; libre, il se met à jour avant.

Chaque projet a sa page d'accueil, ouverte depuis son nom dans la vue Agents
(`/project/<nom>` y mène) ; son onglet Réglages les montre tous sur une seule
page, section par section (`?tab=` nomme la section) : nom, dossier, commande de dev,
chemin d'URL, stack compose (*Auto / On / Off*) et la
branche de base (gardée dans le dépôt, `git config omac.base`). **Save**
les garde dans omac, avec les réglages que la page ne montre pas (`omac project show`) ;
un dépôt sous `OMAC_DEV_DIR` (`~/Dev` par défaut) ou un dossier sous `OMAC_PROJECTS_DIR` (`~/Projets` par défaut,
ses dépôts dans `dev/<rôle>`) laissé sur ses valeurs par défaut n'a pas besoin d'être déclaré. Le **+** à côté de *Projets* dans la navigation
latérale liste les projets connus d'OMAC et en ajoute un : **New project** en déclare un par son nom et son
slug (`~/Projets/<slug>`, créé avec son `dev/`, dont les dépôts deviennent les siens, chacun nommé par son rôle), ou un
qui vit ailleurs, n'importe quel dossier, avec ou sans dépôt git (`omac project add PATH [NOM]` aussi) ; **Remove**
supprime le fichier. Un dossier sans dépôt a son compagnon, ses sessions libres, métiers, routines,
boîte et leçons, chaque session dans son sous-dossier `.omac/sessions/<nom>/` avec le dossier du projet à
portée ; issues, PR, worktrees, boucle et photos des fichiers demandent un dépôt et ne sont pas montrés. Les
**Ressources** d'un projet déclaré (son onglet Projet, `omac project resource` aussi) listent ce sur quoi travaillent
ses agents à côté de son dossier : d'autres dépôts, un projet Asana, un client (ses connecteurs `google_<client>_read`
et `hubspot_<client>_read`), des dossiers, des liens ; le compagnon, les sessions et les routines les
connaissent avec l'outil de chacune ; chaque type a sa carte et son sélecteur, et un bandeau **Suggestions** propose
le projet Asana, le client et un nom lisible qu'omac connaît (liens d'OMAP, connecteurs de l'agence). Le compagnon d'un projet
devient son **bot** avec un métier (Agents de l'onglet Projet, ou `omac project set NOM PROJECT_BOT_METIER chef-de-projet`) : il reçoit les routines du
métier, lit seul, entend le rapport de chaque routine et propose ce qu'il écrirait hors d'omac (un mail, un événement,
une tâche Asana), que tu acceptes, modifies ou refuses. **Clone from GitHub** choisit un
compte (le tien ou une de tes organisations, via `gh`) puis un de ses dépôts,
et le clone dans `OMAC_DEV_DIR` : il apparaît aussitôt dans la liste, et
arrive (voir « Le setup d'un projet »).

Les fichiers `.env*` du checkout principal, ceux dont chaque nouveau worktree
reçoit une copie, s'éditent dans le projet : **Edit** sur l'un, modifie-le
(sans guillemets typographiques), **Save** l'écrit en place en gardant ses droits.
**New file** en crée un (`.env.local`, `apps/web/.env`…, droits 600). Les
fichiers `.env*.example` ne sont pas listés : un exemple dont le fichier
n'existe pas encore apparaît sous le nom de ce fichier, *not there yet*, avec
**From** suivi du nom de l'exemple. Chaque fichier indique si git l'ignore, le
suit (il n'est alors pas copié), ou ni l'un ni l'autre (un commit
l'embarquerait). **Set a secret…** écrit une valeur sans l'afficher. Les worktrees
existants gardent leur copie. Le contenu passe par stdin et stdout de
`omac dashboard --project-env-read|-write`, jamais par la ligne de commande.

### Le setup d'un projet

Un projet décrit l'environnement dans lequel omac le fait tourner par un
**`.omac.yml`** à la racine de son dépôt (docs/ENVIRONMENTS.md) : ses process
de dev, chacun sur un port qu'omac attribue et tient ; ses services compose,
partagés, copiés par worktree (une base) ou relancés par worktree ; les
fichiers non suivis qu'un worktree copie ; ses commandes setup, seed, test et
precheck. omac s'adapte au projet : rien n'est à changer dans son code.
`omac env detect` rédige le fichier d'après le projet tel qu'il est (lockfiles,
workspaces, scripts, `devcontainer.json`, `docker compose config`) ;
`omac env show` affiche le fichier, ou ce que font tourner les réglages du
projet aujourd'hui ; `omac env run` lance tous les process ;
`omac env reset-db` recopie les bases d'un worktree. Dans **Projet ›
Environnement › .omac.yml**, un projet sans fichier reçoit le brouillon à
compléter et **Proposer en pull request** (branche `omac-env`, jamais votre
checkout) ; une fois mergé, **Valider ce fichier** : omac ne lance les
commandes d'un `.omac.yml` que tant que c'est le fichier même que vous avez
validé, et un changement depuis (un pull, une branche) montre son diff et
attend.

Quand un projet est cloné ou ajouté, omac le lit tel qu'il est (`omac env
detect`, sans modèle) et garde ce qu'il trouve avec les réglages du projet,
hors de son dépôt : la commande de dev et sa page, la pile compose, les
commandes de setup, de test et de precheck, seulement là où le projet n'a pas
encore de valeur (ni dans ses réglages, ni dans un `.omac` déjà présent dans le
dépôt, qu'omac lit et n'écrit jamais). Tu les relis dans la page du projet.
Rien n'est écrit dans le dépôt : ni branche, ni PR, ni issue, ni `git config`,
et aucun Start n'attend jamais un setup. Le compagnon du projet démarre
aussitôt : son premier message, dans son chat sans que tu aies écrit, dit ce
qu'omac a détecté et propose d'auditer le projet pour les worktrees d'omac.
Sur ton oui, il l'audite lui-même (le code, `omac env detect`, `omac check`),
dit ce qu'il a trouvé dans le chat, et n'écrit une issue ou ne change un
réglage qu'avec ton accord.

**Projet › Share** exporte la config du projet en un fichier (ses réglages et
sa branche de base ; ton dossier Claude et ta machine appairée restent ici) et
importe celle qu'un collègue t'a donnée : chacun de ses réglages remplace celui
du projet, les autres restent. Dans un terminal : `omac project export [PATH] >
shop.json`, puis `omac project import shop.json [PATH]`.

### Lancer un workflow GitHub

Un projet dont le dépôt a des workflows avec le déclencheur `workflow_dispatch` a une
entrée **Actions** : un bouton dans ses réglages et, sur la carte du checkout
principal, dans son menu *Plus*, et dans la colonne Contexte d'un compagnon, une
ligne par workflow qui ouvre le formulaire sur lui (rien ne s'affiche sans workflow
lançable). Elle ouvre
un formulaire : le workflow par son `name:`, la branche (la base du projet par
défaut ; la branche décide de l'environnement, préprod ou production par exemple) et
un champ par input avec son type et sa valeur par défaut ; un input `required` vide
bloque le bouton. Une confirmation précède le lancement, et sur la branche par
défaut du dépôt (`main`) il faut taper le nom de la branche. Le lancement est
`gh workflow run` avec le compte GitHub du projet ; le run apparaît ensuite dans les
jobs (en cours, réussi ou échoué, durée, lien vers ses logs) et OMAC notifie la fin,
sur le téléphone aussi. Une erreur de `gh` (droits, workflow ou réf inconnus)
s'affiche telle quelle.

### Un compagnon sur Slack

Le compagnon de chaque projet peut avoir son bot Slack (une app Slack par projet : « Agence », « OMA suite »…) : vous
lui écrivez en message privé sur Slack, comme dans son chat du cockpit, et il y répond. Vous seul pouvez lui écrire :
le message de toute autre personne est ignoré (une ligne dans le journal d'omac). omac se connecte vers Slack (Socket
Mode) : aucune adresse publique, le serveur reste derrière Tailscale.

1. Sur [api.slack.com/apps](https://api.slack.com/apps), **Create New App › From a manifest**, choisissez l'espace de
   travail et collez ce manifeste (`name` et `display_name` au nom du projet) :

```yaml
display_information:
  name: Agence
  description: The companion of the Agence project, in omac
features:
  bot_user:
    display_name: Agence
    always_online: true
  app_home:
    messages_tab_enabled: true
    messages_tab_read_only_enabled: false
oauth_config:
  scopes:
    bot:
      - im:history
      - im:read
      - im:write
      - chat:write
settings:
  event_subscriptions:
    bot_events:
      - message.im
  interactivity:
    is_enabled: true
  socket_mode_enabled: true
  org_deploy_enabled: false
  token_rotation_enabled: false
```

2. **Install to Workspace**, puis copiez **OAuth & Permissions › Bot User OAuth Token** (`xoxb-…`).
3. **Basic Information › App-Level Tokens › Generate Token and Scopes**, avec le scope `connections:write` : copiez le
   token (`xapp-…`).
4. Dans omac, **Réglages › Credentials › Ajouter › Bot Slack d'un compagnon** : un nom, le projet, les deux tokens.
   Votre identifiant de membre Slack est facultatif si le coffre a déjà votre propre token Slack (`xoxp-`) : le bot
   répond à son membre. Sinon : Slack › votre profil › ⋯ › *Copier l'identifiant de membre*. L'enregistrement le teste
   (`auth.test`, puis Socket Mode) et la ligne dit *Connecté*, *Erreur* avec le message exact de Slack, ou *Déconnecté*.
5. Dans Slack, ouvrez le bot (Apps › son nom) et écrivez-lui. Le message arrive au compagnon comme le vôtre, avec la
   marque Slack dans son chat du cockpit ; la conversation reste une seule. La réponse du compagnon dans ce tour revient
   dans la même conversation (dans le fil si vous écriviez dans un fil). Le contexte du compagnon dit *Joignable sur
   Slack : …*.
6. Chaque carte que propose le compagnon (un mail, un changement Asana, un message Slack, une tâche omac…) y arrive aussi
   en quelques secondes : son type, son pourquoi, ses champs, son importance et son échéance, avec **Accepter**,
   **Modifier** et **Refuser**. Modifier ouvre une fenêtre des champs modifiables ; une carte de tâche choisit son mode
   (et son dépôt) dans des listes. Où que vous la traitiez, Slack ou cockpit, le message montre ensuite le résultat
   (fait avec son lien, refusée, échec avec sa raison) et le compagnon reçoit la même réponse qu'au cockpit. Une app créée
   avant demande **Interactivity & Shortcuts › On** (pas d'URL en Socket Mode), puis *Reinstall* si Slack le demande.

### Un compagnon sur Telegram

Le compagnon d'un projet (votre assistant perso, par exemple) peut aussi avoir son bot Telegram : vous lui écrivez depuis
Telegram sur votre téléphone, sans ouvrir le cockpit, et il y répond. omac lit Telegram lui-même (aucune adresse publique à
ouvrir) ; le bot ne répond qu'au compte Telegram appairé, tout autre expéditeur est ignoré (une ligne dans le journal).

1. Dans Telegram, ouvrez **@BotFather** et envoyez `/newbot`.
2. Donnez-lui un nom (« Assistant ») puis un identifiant finissant par `bot` (`mon_assistant_bot`) : BotFather répond le
   **jeton** du bot (`123456789:AAH…`).
3. Dans omac, **Réglages › Credentials › Ajouter › Bot Telegram d'un compagnon** : un nom, le projet, le jeton.
   L'enregistrement le teste (`getMe`) ; la ligne dit *En attente d'appairage* avec un **code** et un lien *Ouvrir @…*.
4. Touchez le lien (ou ouvrez le bot et envoyez `/start CODE`) puis *Démarrer* : le bot vous répond *Connecté* et la
   ligne dit *Connecté* avec votre nom. Le contexte du compagnon dit *Joignable sur Telegram : @…*.

Vos messages arrivent au compagnon comme les vôtres, avec la marque Telegram dans son chat du cockpit ; pendant qu'il
réfléchit, Telegram montre « en train d'écrire… », puis sa réponse arrive mise en forme. Chaque carte qu'il propose
arrive avec **Accepter**, **Refuser** et **Plus tard** (dans 1 h, ce soir, demain : la carte est reportée dans À traiter),
et *Modifier dans le cockpit* quand le cockpit est joignable depuis le téléphone ; où que vous la traitiez, le message se
met à jour. Une veille ou un rappel du compagnon peut aussi choisir Telegram (avec la même règle : seule une carte
dérange). Une photo, une image ou un PDF (jusqu'à 20 Mo, la limite de Telegram pour un bot) arrive au compagnon comme
depuis le cockpit, avec sa légende ; les photos d'un album arrivent ensemble. Un autre type de fichier, un fichier trop
lourd ou un message vocal n'est pas transmis : le bot vous dit pourquoi.

Quand les fils du compagnon sont à part (`PROJECT_COMPANION_THREADS=fork`), un message continue le dernier fil où vous
avez écrit depuis Telegram ; répondez à un message (glissez-le), le vôtre ou celui du bot, pour continuer son fil, ou
commencez par `/nouveau` pour en ouvrir un autre. Dans Slack aussi, un message continue le dernier fil venu de Slack ;
écrit dans un fil Slack, il reste dans le fil correspondant.

## Agents en arrière-plan

Les agents tournent dans **tmux** (le serveur d'OMAC, `tmux -L omac`), en
arrière-plan. Rien n'est à l'écran : un checkout est une session
(la fenêtre ia, l'agent, plus dev pour le front quand le projet en a un et
docker pour le checkout principal avec Docker), et le cockpit montre son agent et lui répond. Les hooks de Claude Code
disent au cockpit quand l'agent travaille, t'attend ou
a fini. Claude Code les reçoit du plugin d'omac (`plugins/claude/omac`) : une
question qu'il pose arrive au chat par le hook lui-même, options comprises, et
un arrêt qui laisse du travail demande à omac de le livrer (un arrêt n'est jamais refusé). Les autres agents comptent comme
actifs tant que leur écran bouge.

Un menu interactif visible garde l'agent du terminal dans **À toi**, même
si son écran ne bouge plus ou si son dernier hook disait qu'il avait fini.

Les nouveaux worktrees sont créés sous `~/.omac/worktrees/<projet>/` (deux projets dont les dossiers
portent le même nom y ajoutent un court hash).

Réglages › Comptes et accès › Comptes Claude et Codex montre comment chaque agent est connecté, le connecte, garde
les clés d'API dans le trousseau, et `agents.env` (Bedrock, Vertex, une
gateway) pour les sessions des agents.

### Connecter les agents sans terminal

Depuis le téléphone, l'iPad ou une machine sans écran, tout se fait dans
Réglages › Comptes et accès › Comptes Claude et Codex, **Jeton sans terminal** :

- **Claude (abonnement)** : lance une fois `claude setup-token` sur n'importe
  quelle machine avec un navigateur ; il imprime un jeton valable environ un
  an. Colle-le dans **Définir…** sur cette ligne : omac le garde comme les clés
  d'API (trousseau sur le Mac, Secret Service sous Linux, ou
  `~/.local/state/omac/secrets`, droits 600, sur un serveur qui n'en a pas) et le donne aux
  sessions des agents en `CLAUDE_CODE_OAUTH_TOKEN`. La ligne de Claude dit
  alors « Subscription token ». Les nouveaux agents démarrent connectés.

Une connexion expirée se voit : quand le pont d'un agent dit qu'il faut se
reconnecter (« Please run /login », « OAuth token has expired »…), `omac
watch` le met en attente, sa carte porte **Sign in expired**, une
notification part, et son **Sign in…** mène à Réglages › Comptes et accès › Comptes Claude et Codex. Une fois
reconnecté, un message du chat le relance.

## Depuis l'iPad (ou n'importe quel navigateur)

`omac serve` partage le cockpit en HTTP : une web app (PWA) qui tient sur
l'écran d'accueil de l'iPad, et qui sert aussi depuis un téléphone ou une
machine Linux. Elle montre les agents (ce qui t'attend, ce qui tourne et ce
qui est fini), ce qui attend un geste de toi, le backlog et le **Journal** (ce que le Supervisor
et omac ont fait sans toi, par jour, filtré par source). On y lit le chat de chaque agent, on lui
répond (champ, réponses rapides, touches 1 2 3 ↑ ↓ ⏎ Esc), on regarde son
écran et son diff, on livre, on merge, on nettoie, et on démarre une issue
avec les choix d'`omac issue`. Dans le diff d'une tâche, un clic ou un appui sur une ligne
(Maj-clic pour plusieurs) la commente ; les commentaires attendent sur leurs
lignes, gardés dans ce navigateur, jusqu'à **Envoyer à l'agent**, qui les lui
donne tous en un message du chat, chacun avec son `fichier:ligne` et les lignes citées.

Au-delà de 900 px, le backlog est un kanban : *Backlog*, *Assigned to me*,
*Next* et *In progress* (une issue qui a son worktree), chaque colonne rangée
par projet sous son nom (un clic sur ce nom filtre la vue sur ce projet) ;
la carte ouverte glisse par-dessus depuis la droite, dans un panneau qu'on
élargit en tirant son bord gauche (gardé dans ce navigateur, un double-clic
le remet à sa taille).
Une carte glissée dans *Next* y est épinglée, dans *Assigned to me* elle t'est
assignée sur GitHub (et quitte *Next*), dans *Backlog* elle quitte les deux ;
*In progress* ne se remplit qu'en démarrant l'issue. Au survol d'une carte (toujours sur
un écran tactile), **Close** la ferme : *Completed* ou *Not planned*.

Les confirmations et les choix (merger en merge, squash ou rebase, nettoyer,
fermer, quitter un agent…) passent par une boîte du cockpit, pas par celles du
navigateur : **⏎** prend le choix en surbrillance, **1 2 3** un choix, **esc**
annule. Le merge retient la dernière méthode choisie dans ce navigateur.
Plus étroit, c'est une liste.

Sur un téléphone (moins de 600 px), le cockpit se tient comme une app de
chat, d'une main : en haut, la marque, le point vert et les icônes (la cloche
des jobs, le robot, Rafraîchir, la roue dentée) ; les quatre vues dans une
barre en bas, en icônes, leurs compteurs en pastilles. Tiré vers le bas
depuis son haut, une vue rafraîchit comme Rafraîchir. Une tâche ouverte
prend tout l'écran : la conversation, le champ collé en bas au-dessus du
clavier avec **Send** en carré sous le pouce et les réponses rapides en bande
au-dessus, le dernier message toujours en vue. Ses actions principales
(**Ship**, **Push**, **Merge**, **Clean up**, **Next**) restent sur une ligne
sous son titre ; les autres (Diff, Interrupt, Quit agent…) s'ouvrent
en feuille depuis le bas, par **⋯**. Chaque cible fait 44 px au moins. L'iPad
et le bureau ne changent pas.

**Agents**, la vue principale (celle où s'ouvre un téléphone et où mène une notification), liste tous les agents comme une messagerie, par projet :
d'abord **Projets**, ceux où quelque chose t'attend (une question, un plan,
en citron sous son projet), puis ceux où un agent
travaille, puis le plus récent : compagnons, tâches, sessions libres
et routines ; enfin **Autres projets**, ceux où
tout est en pause ou calme depuis un jour. Une recherche et trois onglets (Tous, T'attendent,
Au travail) la resserrent ; un toucher ouvre la conversation de l'agent, la
liste restant à côté sur un grand écran ; sans rien d'ouvert, le volet propose **Lancer un
agent** : choisis le projet, un de ses métiers (ou écris-en un, enregistré
comme métier commun à tous les projets), puis dis ce qu'il doit faire
(une session libre, son rapport dans la boîte). Au téléphone, une barre en bas réunit Agents, À traiter, À lire et Travail,
le rond du menu au-dessus pour le reste.

**Logs**, quand la tâche a un front, montre les dernières lignes de son
serveur de dev (une erreur de build, un crash, un port pris), relues tant
qu'elles sont ouvertes. La copie principale d'un projet ne lance aucun front
d'elle-même : ses **Logs** › **Démarrer le front** le lancent à la demande. **Restart front** l'arrête (`Ctrl-C`) et le relance ;
avec des scripts `dev:<env>`, un bouton par env le relance sur celui choisi.
Un front arrêté ou planté met **front stopped** sur la carte. En ligne de
commande : `omac logs [PATH]`.

**Front**, quand la tâche a un front, est un menu des pages à tester : `/`
d'abord, puis les pages que son agent a données dans son report (`--page`) ;
en choisir une l'ouvre dans un nouvel onglet. **wp-admin** ouvre l'admin
WordPress de la stack du projet, seulement si elle en a un. Depuis un iPad, une adresse `localhost` ne s'ouvre pas :
les deux contrôles sont désactivés et le disent.

Avec un clavier (le bureau Linux, un iPad avec clavier), le cockpit se pilote
sans la souris : **↑↓** (ou **j k**) changent de carte,
**←→** de vue, **⏎** ouvre la carte, **f** répond, **s** livre, **m** merge,
**c** nettoie, **⌘]** (Ctrl+] hors Mac) passe à l'agent suivant qui t'attend,
**⌘1–9** envoie une réponse rapide ; **?** les liste toutes. Elles viennent de
`keys/board.keys` (aussi dans [docs/KEYBINDINGS.md](KEYBINDINGS.md)) et
aucune n'agit pendant que tu écris dans un champ : **esc** en sort.

Le trombone à gauche du champ du chat (ou un fichier collé dans le champ)
envoie un fichier à l'agent, une capture comme un log ou un PDF, y compris
pour répondre à sa question : `omac serve` le garde une semaine dans
`~/.local/state/omac/uploads/` (lisible par toi seul). Il s'affiche en
pastille au-dessus du champ (son nom, × pour le retirer, en rouge si l'envoi
a échoué) et, à l'envoi, son chemin s'ajoute au message, `Image: /chemin.png`
ou `File: /chemin.log`, que l'agent lit. Un texte collé de 32 Ko ou plus part de la même façon, en
fichier `.txt`, plutôt que de remplir le contexte de l'agent.

Avant chacun de tes messages, omac prend une photo des fichiers de la tâche (une ref
git de son worktree, jamais poussée). Sous un de tes messages, **Ce tour** montre ce que
l'agent a changé après lui, et **Revenir avant** remet les fichiers comme avant lui, une
fois l'agent arrêté : commits et branche restent, les fichiers d'à présent sont d'abord
gardés, et le champ contient ensuite un mot pour l'agent. `OMAC_CHECKPOINTS=off` n'en
prend aucune.

**Passer à un autre agent**, dans le menu de la carte, donne la tâche à un autre agent
installé ici dans le même worktree :
l'agent quitte, et l'autre démarre avec la demande d'origine, les derniers échanges et
résultats de commandes (20000 caractères) et où en est
la tâche. Il reste ensuite l'agent du worktree.

**Mettre de côté**, dans le menu de la carte, garde une tâche telle quelle pour plus tard :
sa PR repasse en brouillon, son agent s'arrête, son worktree, sa branche et sa PR restent.
Elle sort de *Needs you*, de la boucle, des corrections automatiques de CI et de conflits et
du compte de `OMAC_MAX_AGENTS`, et attend dans son étape *De côté* jusqu'à ce que
**Reprendre** remette la PR prête et envoie à son agent ce que la PR demande.

Un agent peut répondre par une page plutôt que par du texte : un graphique,
un tableau, un schéma ou une maquette qu'il écrit en fichier HTML autonome et
donne à `omac report --view`. Le chat la montre au-dessus du rapport, aux
couleurs de ton thème, isolée : ses scripts tournent à part du cockpit et rien
ne se charge du réseau. **Ouvrir en grand** l'affiche en plein écran.

Un agent peut aussi te transmettre un fichier à télécharger (un export CSV, un
PDF, un ZIP, une image) avec `omac report --file`. Une image PNG, JPEG, WebP ou GIF s'affiche
en vignette dans le chat, sous l'appel `omac report` de l'agent, et dans un
message de la boîte de réception qui la porte : touche-la pour l'ouvrir dans la
visionneuse, par-dessus le cockpit. Passe à la précédente ou à la suivante par
les flèches, ← et → ou un balayage ; ferme-la avec **Fermer**, Échap, une touche
à côté de l'image, un balayage vers le bas ou le geste retour. L'onglet Captures
montre ses captures en vignettes, avec leur date, et les ouvre dans la même visionneuse. Il en va de même pour une tâche qui
tourne sur un worker : ses captures et ses fichiers arrivent au cockpit, les
gros en morceaux. Sur un téléphone, depuis l'app de l'écran d'accueil, un fichier
s'ouvre dans une feuille à part (**OK** te ramène) au lieu de remplacer le
cockpit. Un fichier fait au plus 25 Mo, d'une liste fixe de types.

Ce que tu envoies reste en bas du chat, et la réponse de l'agent s'écrit
dessous, chaque mot en fondu, pendant que le fil glisse. Ce que fait l'agent s'y
écrit aussi, une ligne par étape (*Je lis Home.tsx*), repliées en une ligne dès
qu'il parle (*3 étapes · 5 s*) : clique dessus pour les revoir.

Pendant que l'agent travaille, ce que tu envoies lui arrive à sa prochaine
étape. L'horloge à côté du trombone (ou **⌥⏎**) garde plutôt le message
jusqu'à la fin de son tour : il s'affiche *après ce tour* dans le chat, avec
**Annuler**, et `omac serve` l'envoie dès que l'agent est inactif ou a fini,
un par tour, le plus ancien d'abord ; un agent qui te pose une question le
garde en attente.

Un toucher sur **OMAC**, en haut à gauche, ramène à l'Accueil et ferme la carte ouverte.

Quand l'agent a commité sans pousser, la carte ouverte a un bouton **Push N**
(N commits pas encore sur GitHub) qui pousse sa branche, sans ouvrir de PR.
Le panneau à droite du chat a des onglets par leur nom. **Suivi** dit l'étape en cours
de l'agent, sa place (*Étape 3 sur 7*) et les autres avec leur durée, puis la livraison
(branche, dernier commit, tests, PR, revue, fusion) et où la tâche tourne (machine, modèle,
compte, issue). Il n'a qu'un bouton principal à son pied, la
prochaine étape du travail : **Committer**, **Pousser la branche**, **Créer la
PR** ou **Mettre à jour la PR**, sinon **Voir la PR #N** ; **Ouvrir le front** est à côté
quand il tourne, les autres gestes dans son menu ⋯. **Diff** liste les fichiers : un clic en ouvre
un, un clic sur une ligne la commente pour l'agent. **Navigateur** montre ta page
du site, en taille d'ordinateur ou de téléphone, et dit où est l'agent : *Suivre* montre sa page
en direct, défiler ou cliquer te ramène sur la tienne. **Commandes** liste ce que l'agent a lancé, l'échec en rouge ;
un clic montre la sortie.

Sur un grand écran (1100 px et plus), où la colonne Contexte est à côté du
chat, la tâche ouverte n'a plus de barre en haut : son titre et son état sont
dans la liste des Agents, ses actions dans le **⋯** au bout des onglets du
Contexte (sa prochaine étape d'abord, puis tout ce que la barre avait, les
pages du front, et **Abandonner** et **Quitter l'agent** à part), et sa
prochaine étape quand ce n'est pas une livraison (**Nettoyer**,
**Reprendre**…) prend la place du bouton au pied du Contexte. Une PR prête à
fusionner a son bouton **Fusionner la pull request** sous *Livraison*, dans l'onglet
Suivi, qui joue la fusion : les commits qui partent vers la base arrivent un à un, puis *N commits fusionnés dans main* avec les
fichiers fusionnés.
Quand l'agent s'arrête avec du travail, omac le livre lui-même : le
reste est commité, les tests du projet lancés (la commande enregistrée dans les Réglages,
sinon ce que l'agent a lancé), la branche poussée et la PR ouverte ou mise à jour, assignée à toi ;
un hook qui échoue, un push refusé ou un test échoué fait dire à la carte
*Non livré* avec la raison, qui ne demande rien et ne bloque rien : tu reprends la main (l'agent d'une tâche de la boucle reçoit chaque raison nouvelle une fois, et le même refus ne change plus rien) ; son panneau propose **Renvoyer à l'agent**
(le texte, modifiable), **Réessayer la livraison** (une fois la cause corrigée à la main) et **Ignorer**, qui, comme pour toute
question, la ferme sans rien dire à l'agent. `omac report`
ne sert qu'à bloquer, poser une question, demander un secret ou résumer. Une tâche dont la branche est poussée
est *In review* tout de suite, et GitHub est relu pour que la PR apparaisse en quelques secondes. Du travail pas encore sur GitHub
t'attend ; **Ship** et **Draft** restent en secours dans les actions secondaires de la
carte. **Merge** se montre dès qu'une PR est ouverte, avec une confirmation si sa CI
tourne ou est rouge.

Un toucher sur le projet d'une carte ne garde que les
cartes de ce projet, dans toutes les vues (Agents,
Backlog, Journal) et dans leurs compteurs ; un autre projet ajoute les siennes. Les
projets choisis restent en badges sous les onglets, **×** en retire un. Le
champ à côté (**/** au clavier, **esc** le vide) garde les cartes dont le
projet, le titre, l'état ou les puces contiennent les lettres tapées, dans
l'ordre. Un toucher sur le titre d'une section la replie (**show**) ou la
déplie ; Idle commence repliée, et le navigateur retient ce qui l'est, comme
les projets choisis.

Dans un worktree du dépôt d'omac, `omac serve --dev` sert la web app de ce
worktree sur le port qu'omac lui garde (jamais celui d'un autre checkout), à côté du vrai `omac serve`, en lisant
son état sans migrer sa base, reprendre ses jobs ni synchroniser GitHub une seconde fois
([docs/ARCHITECTURE.md](ARCHITECTURE.md#dans-un-worktree)).

Livrer, merger, nettoyer, démarrer, lancer une review
(et les autres actions qui prennent du temps) sont des **jobs** : la carte dit
tout de suite ce qu'elle fait (« shipping… ») et ses boutons attendent, un
toast dit comment ça s'est fini (« Merged #12 », ou la raison en rouge). Le
cloche de la barre du haut les liste : elle sonne, en indigo, avec leur
nombre pendant qu'ils tournent, et ce nombre passe au rouge quand l'un a échoué. Son panneau
s'ouvre quand un job démarre, dans ce navigateur ou dans un autre, et donne
leur durée, la raison d'un échec, **Retry**, **Dismiss** et **Clear
finished**. Les jobs vivent dans `omac serve`, pas dans la page : ils
survivent à un iPad qui se met en veille ou à un rechargement, et tous les
navigateurs ouverts voient la même liste. Un seul job par carte à la fois.
La CI des PR de tes tâches y est aussi : « CI on #12 … » tant qu'elle tourne,
puis un toast quand elle passe ou échoue.

La tête de robot (le bouton d'usage) prend une couleur : verte quand tout va bien,
citron pour l'attention, rouge quand ça bloque. Elle prend la pire de la limite la
plus haute (citron dès 70 %, rouge dès 90 %) et du rythme du quota hebdo de Claude :
le plan est 14 % par jour, citron jusqu'à un
demi-jour d'avance, rouge au-delà. Sa bulle d'aide donne les chiffres (part utilisée,
prévue, écart, remise à zéro), et la même ligne ouvre le panneau d'usage. Sans données
d'usage, pas de couleur.

L'icône de pouls à côté de la tête de robot donne la santé de la machine sur laquelle
tourne omac (le VPS, ou le Mac) : le CPU qu'omac utilise sur son quota quand une tranche
systemd le plafonne (« 4 cœurs pour omac sur 8 », avec à côté la charge de la machine sur tous
ses cœurs), sinon le CPU réellement utilisé entre deux lectures (la charge moyenne, qui gonfle plusieurs minutes après
un démarrage groupé sans mesurer le CPU, reste affichée à côté ; seule, avant la deuxième lecture, elle sert de
jauge), la mémoire utilisée
(`MemAvailable` sous Linux), le swap, l'espace libre du disque de `$HOME` (et de
`OMAC_HOME` ou des worktrees s'ils sont sur un autre volume), la disponibilité, l'hôte et
l'OS, les agents en cours et les conteneurs Docker. L'icône est verte quand
tout va bien et passe à l'ambre à
70 % d'une jauge, au rouge à 90 %, et à l'ambre sous
10 Go de disque libre ou 2048 Mo de mémoire disponible, les
mêmes planchers que ceux dont `omac doctor` avertit ; son infobulle nomme la pire mesure.
Une mesure que la machine ne donne pas affiche un tiret. `GET /api/health` la sert, lue au
plus toutes les 30 s.

Chaque minute, le Core écrit aussi un échantillon de cette consommation dans `omac.db` (CPU utilisateur et système, charge
sur 1 et 5 min, mémoire utilisée hors cache, swap, disque, et ce qui tournait : agents, stacks Docker, tests et builds),
gardé 90 jours, les échantillons de plus de 7 jours résumés par heure. Réglages › Système › Dimensionnement montre le p95 et le max
du CPU, de la mémoire et du swap sur 7, 30 et 90 jours, au total et par nombre d'agents en parallèle, et suggère une taille
de serveur (vCPU, RAM) pour `OMAC_MAX_AGENTS` et pour une valeur plus haute, avec la règle : par nombre d'agents le p95 de
la charge sur 5 min et de la mémoire plus le swap, une droite par ces points lue au nombre voulu, fois 1,25, arrondie à
une taille usuelle. `omac health --history [--json]` et `GET /api/health/history` donnent les mêmes résumés.

La tête de robot à côté de la cloche donne l'usage des abonnements d'agents :
le plan, chaque limite (session de 5 h, semaine) avec sa jauge et le temps
avant sa remise à zéro, les tokens des sept derniers jours et par modèle, un
onglet par agent. Elle passe à l'ambre à 70 % d'une limite, au rouge à 90 %.
`omac usage` lit une fiche JSON par agent dans `OMAC_USAGE_DIR`
(`~/.local/state/omac/usage` par défaut). omac écrit lui-même celle de
Claude : ses limites viennent de l'API d'usage d'Anthropic avec la connexion
que Claude Code garde (le Trousseau sur le Mac,
`~/.claude/.credentials.json` sous Linux), ses tokens des
transcripts de `~/.claude/projects` des sept derniers jours (par jour et par
modèle). En dessous, les tokens des sept derniers jours par projet et par rôle
(le worktree d'un agent, ou le checkout du compagnon), du plus gros au
plus petit.
`omac usage --audit [--days N] [--until AAAA-MM-JJ] [--project NOM] [--json]`
les détaille par rôle, modèle et type de token, et par tâche avec sa PR
mergée, ses prompts et ses rapports bloqués, et liste ce qu'il ne compte pas
(appels `claude -p`). Sous Linux avec Omarchy, ce sont celles qu'`omarchy-agent-usage-update`
écrit (dans `~/.local/state/omarchy/agents/usage`), et **Refresh** le
relance. Une session Claude au-delà de 5000000 tokens ou de
300 appels sur la dernière heure ouvre une anomalie
`token-burn`.
`omac watch` relit la fiche du Mac toutes les 5 minutes, **Refresh** tout de suite. La
première lecture du Trousseau peut demander l'accès à
`Claude Code-credentials` : **Toujours autoriser**, et macOS ne redemande
plus. Le jeton ne sort pas du Trousseau ailleurs que dans l'en-tête de la
requête : ni fichier, ni log. Sans connexion Claude, le panneau dit « Not
signed in ».
Une tâche peut demander à **attendre un budget suffisant** (option de Start,
`omac loop start --wait-budget`) : avant son départ, `omac watch` contrôle le quota du compte
réellement utilisé, l'âge de cette lecture, les réinitialisations, les autres tâches du compte et
l'estimation de la tâche (`omac budget estimate`), sans appel de modèle. Il retient la tâche et
dit précisément pourquoi quand la marge manque, quand le quota ou l'estimation est absent, ancien
ou trop incertain, puis réessaie après une lecture plus fraîche ou une réinitialisation. Jamais
de conversion fixe tokens → quota (seulement ce que des tâches terminées ont mesuré), jamais de
promesse que la tâche aboutit.
Quand OMAC lui-même a du retard, un point s'affiche sur l'entrée **Machines**
de la navigation, et la carte de ce serveur dans cette vue dit pourquoi : N
commits de son dépôt pas encore récupérés (`omac watch` fait un `git fetch` de
`OMAC_HOME` toutes les `OMAC_UPDATE_CHECK` minutes, 15 par défaut, 0 pour
jamais), ou le checkout a déjà avancé (un pull à la main ou par le compagnon)
mais `omac serve` tourne encore sur le code avec lequel il a démarré. Sans
rien à récupérer, son **Redémarrer** fait le pull, recompile le front même
sans changement et redémarre à la demande. La carte liste ces commits ;
**Mettre à jour et redémarrer** (ou **Redémarrer**) lance `omac update --restart` : le pull `--ff-only`, les
recompilations habituelles, puis le redémarrage d'`omac watch` et d'`omac
serve` (leurs services systemd sous Linux, en `KillMode=process` : le
redémarrage n'arrête que leur propre processus, jamais le serveur tmux des
agents, lancé dans un scope systemd à part). La page attend le nouveau
serveur et se recharge seule, service worker compris ; s'il ne revient pas
en deux minutes, elle dit de fermer et rouvrir l'app. Si le pull échoue
(changements locaux, branche divergente), la carte donne l'erreur et rien
ne redémarre. Le point s'allume aussi quand un worker tourne sur une autre
version d'OMAC.

La vue Machines est toujours dans la navigation ; sans `OMAC_WORKERS`, elle n'a
que la carte de ce serveur.

Le point de la vue Machines ne compte que les commits d'OMAC. Les CLI d'agents en
retard ou trop anciens sont sur le bouton robot, avec leur nombre, et son panneau
Agents les liste : **Claude Code
2.1.289 → 2.1.302**, chacun avec un bouton **Update** qui lance la commande
détectée pour cette installation (`brew upgrade --cask claude-code`,
`claude update`, `npm install -g …` ; jamais une commande envoyée par la
page). `omac watch` cherche les dernières versions une fois par jour
(`agents.json`, puis `agents` dans `update.json`). Les agents déjà lancés
gardent leur version jusqu'à leur redémarrage. `omac doctor` donne la version
de chaque agent, la dernière et la commande de mise à jour ; un Claude Code
sous `OMAC_MIN_CLAUDE` (dans `packages/agents/lib/agents.sh` : ce dont OMAC dépend) le fait
échouer, et le cockpit dit qu'il est trop ancien. `omac agents` affiche la même
liste. `install.sh` installe Claude Code avec son propre installateur (sans
sudo, il se met à jour seul), sur Linux aussi, et se rabat sur le cask Homebrew sur Mac.

Sur grand écran comme sur téléphone, pas d'en-tête. Sur grand écran, une seule barre à gauche porte
les vues (Accueil, Agents, Mes tâches, À traiter, À lire), puis tes projets : tous ceux que tu as épinglés
(clic droit sur une tuile, l'épingle d'une ligne de la page Projets ou celle de la page du projet ; les mêmes sur le Mac et
le téléphone), complétés jusqu'à 4 par les derniers ouverts, chacun son icône sur une tuile de sa couleur, avec un point citron quand un agent t'y attend
(un clic ouvre le projet), et une grille qui ouvre à côté la liste de tous les projets,
avec une recherche et, en pied, « Tous les projets » vers leur page (ajouter, cloner, créer) ; dans le panneau d'un projet, son nom ouvre la
même liste. L'icône se change dans les réglages du projet ; à son pied le rond du quota, la recherche,
la cloche des opérations, ⋯ (le panneau Système : Santé, Usage des agents, Machines, Journal, Activité, et Actualiser dans sa
tête) et les Réglages. Sur téléphone, le
tiroir garde la liste des vues. Dans le panneau d'un projet, sur grand écran, chaque fil du compagnon porte
dessous ses tâches en cours (un clic ouvre la tâche) ; « Hors fil » liste celles qu'aucun fil n'a lancées et les
sessions libres. Glisse une tâche sur un fil pour qu'il la pilote (ou ⋯ › *Confier à un fil…*, au téléphone aussi) :
il lit où elle en est, te le dit en deux lignes, et reçoit ensuite ses nouvelles ; sur le titre « Fils », un nouveau fil à son nom
s'ouvre ; dans « Hors fil », elle est détachée. *Annuler* reste proposé quelques secondes. Un fil qui a lancé des tâches porte dans sa barre un switch *Conversation / Tâches* : Tâches montre
une carte par tâche en cours, celles qui t'attendent d'abord ; tu y réponds, fusionnes, écris à l'agent ou l'arrêtes, et
un message envoyé te ramène à la conversation. À côté, l'état du fil, *Lire à voix haute* et ⋯ (nombre de messages,
*Renommer*, *Repartir à neuf*, *Clôturer le fil*). Un clic sur son titre le renomme aussi, sur place : Entrée ou un
clic ailleurs enregistre, Échap annule, vide lui rend sa première ligne. En haut du panneau, « Nouvelle tâche » lance un agent dans ce projet ; le + à droite du titre « Fils » (ou la touche N) ouvre un nouveau fil. Le Backlog et les Réglages
ont chacun un champ de recherche (⌘K y va) ; dans les Réglages, il filtre les
pages, les onglets d'OMAC et leurs lignes. Les icônes sont des glyphes de JetBrainsMono Nerd
Font, fines et petites.

**New issue** dans le backlog ou ⌘N au clavier écrit une
issue : le projet,
un titre, un corps en Markdown avec son aperçu. **Draft with AI** fait de
l'idée un titre et un corps (`OMAC_DRAFT_CMD`, `claude` par défaut ; le titre
est sa ligne `TITLE:`, ou à défaut sa première ligne après un éventuel
préambule ou bloc de code qui l'entoure) : c'est
un job, listé dans **Jobs**, qui revient dans le composer en **AI draft
ready**, même après un rechargement ou un iPad en veille. **Create** l'ouvre sur GitHub,
puis dans le panneau, prête à **Start**. Le brouillon de chaque projet reste
dans la page jusqu'à ce que l'issue existe, et un `gh` qui échoue dit
pourquoi.

**Attach** (ou une image collée, un fichier glissé sur le corps) joint des
images et des fichiers à l'issue. L'API de GitHub ne sait pas joindre un
fichier à une issue : OMAC le commite sur une branche à part du dépôt,
`omac-attachments` (jamais mergée), et insère son lien
Markdown au curseur, une image en `![…](…)`. Qui lit le dépôt lit ses pièces
jointes. Au **Start**, OMAC les télécharge et donne leurs chemins à l'agent,
qui ne pourrait pas les lire depuis l'URL d'un dépôt privé.

Une tâche à livrer (ou au repos, en review, prête à
merger, ou dont l'agent s'est arrêté) a ses **preuves** : sous les boutons,
les puces des derniers tests et lint que l'agent a lancés (`tests ✓`,
`lint ✗`, `stale` quand il a modifié du code depuis, `untested` sans tests)
et ce qu'il dit de son travail (`omac report`). **Proof** ouvre la section :
ces lancements, les tests qu'il déclare, le titre de sa PR, les lignes
d'`omac check` et les captures du front, qu'un toucher ouvre en grand.
L'ouvrir ne capture rien : **Capture** prend les captures, en job, 30 s au
plus par page. À côté de **Ship**, ce qui manque (« no test
run since the last edit ») : un avertissement, pas un blocage.

La roue dentée en haut à droite (**Settings**, ⌘,) ouvre :

- **Projects** : chaque projet d'OMAC et ses réglages (nom, dossier, commande
  de dev, chemin d'URL, Docker, branche de base),
  gardés par omac ; **New project** en déclare un qui vit
  ailleurs, **Remove** oublie ses réglages, **Clone from GitHub** clone un
  dépôt d'un compte dans `OMAC_DEV_DIR`, **Create on GitHub** crée un
  dépôt (compte, nom, privé ou public, et un brief), le clone dans
  `OMAC_DEV_DIR`, ouvre l'issue #1 *Bootstrap <name>* depuis le brief et
  la démarre aussitôt avec les choix que proposerait son panneau : le board
  suit le nouvel agent. Les deux
  clonent en HTTPS avec le compte actif de `gh`, quelle que soit la clé SSH
  de la machine ; un Create dont le dépôt est déjà sur GitHub mais pas cloné
  (un clone raté) le clone et continue. **Share** exporte la config du
  projet en un fichier et en importe une. Ses
  fichiers `.env*` se lisent et s'écrivent sur place, droits gardés, ou se
  créent depuis leur `.example`.
- **Settings** : les réglages de `config.sh` (dossier des projets, branche de
  base, où tournent les agents, terminal, navigateur, méthode de
  merge, `OMAC_SERVE_HOST`…), par `omac config set|unset` ; un champ vidé
  revient au défaut. *Login* lance OMAC à l'ouverture de session
  (`omac login`). `omac watch` repart de lui-même quand `config.sh`
  change : un nouveau dossier de projets est pris sans terminal. `omac serve`
  doit être relancé pour une nouvelle adresse ou un nouveau port.
- **Agents** : comment chacun est connecté (la commande à lancer sur la
  machine sinon : `omac provider login claude` ; **Sign in…** pour GitHub
  lance `omac github login` en tâche de fond, sans terminal : la page montre le code
  à usage unique et le lien `github.com/login/device`, et le compte apparaît dès que
  tu l'as validé sur GitHub), la connexion
  sans terminal (le jeton d'abonnement de Claude : voir
  plus haut), ceux proposés par `omac issue`, les clés d'API (gardées par
  `omac provider key`, jamais renvoyées à la page), `agents.env` (les
  variables des sessions des agents : Bedrock, `AWS_PROFILE`…).
- **Share to device** : un lien par appareil, qui ouvre le cockpit connecté
  sur un iPhone ou un iPad. On nomme l'appareil puis **Pair**
  (`omac serve --share NOM`). Son lien n'est montré qu'une fois, car il donne
  tout le cockpit : son QR code à scanner avec l'appareil photo (tracé par la
  page, rien à installer),
  **Copy link**, et les étapes (Safari, puis Partager › Sur l'écran
  d'accueil, l'appareil sur Tailscale). **Devices** liste les appareils avec
  leur dernière utilisation. **Revoke** en coupe un seul : son lien est
  refusé dès sa requête suivante, ses flux se ferment, il ne sonne plus, et
  les autres gardent le leur. **Revoke all** (`omac serve --new-token`) les
  coupe tous, sans relancer `omac serve` : chacun s'appaire de nouveau, et le
  navigateur qui le demande prend aussitôt le nouveau lien de `default`.
- **Checks** : la sortie d'`omac doctor`, par section (il prévient sous 10 %
  de disque libre).
- **Disque** : les worktrees sans commit ni checkout depuis 14 jours
  et sans PR ouverte, avec leur poids (`omac running --idle`).
  **Libérer le disque** supprime les `node_modules`, `vendor`, `.next`, `dist`,
  `build`, `.turbo` et `.cache` ignorés par git, et garde la branche et le
  worktree ; **Supprimer** retire le worktree. Chacun demande confirmation, et
  **Supprimer** refuse un worktree avec des changements non commités ou des
  commits non poussés. Les worktrees partagent la stack Docker de leur projet :
  pas de volume à eux à supprimer.
- **Appearance** : le thème de couleurs (Indigo Citron, celui d'OMAC, en sombre ou en clair, ou Tokyo
  Night, Catppuccin, Gruvbox, Nord, Rosé Pine, Catppuccin Latte en clair) et
  le jeu de polices (Hanken Grotesk avec JetBrains Mono pour les données et le code, Satoshi + JetBrains, Inter + JetBrains,
  Schibsted Grotesk + JetBrains, Atkinson Hyperlegible Next + Mono,
  IBM Plex Sans + IBM Plex Mono, Onest + Geist Mono, Martian + JetBrains, JetBrains seule, Space Grotesk + Inter, celles du
  système). Gardés dans le navigateur : l'iPad et le Mac
  ont chacun les leurs.

```sh
omac start                      # ouvre le cockpit, ou dit quoi ouvrir depuis un autre ordinateur
omac serve --start --tailscale   # en arrière-plan, sur l'adresse Tailscale du Mac
omac serve --pair iPad           # un lien pour cet appareil, et son QR code : montré une fois
omac serve --devices             # les appareils, ajoutés quand, utilisés quand
omac serve --revoke iPad         # son lien ne marche plus ; les autres, si
omac serve --new-token           # révoque tous les appareils
omac serve --qr iPhone           # appaire iPhone et ouvre son QR code dans une fenêtre
omac serve --url                 # l'adresse de ce Mac, avec son jeton (l'appareil default)
omac serve --stop
```

Ouvre l'adresse de `--pair` dans Safari sur l'iPad, puis **Partager › Sur
l'écran d'accueil** : l'app garde son jeton. Sans `--tailscale` (ou `--host`,
`OMAC_SERVE_HOST`), le serveur n'écoute que sur `127.0.0.1` ; jamais sur
toutes les adresses, car qui l'atteint tape dans les agents (voir
[Sécurité](SERVER.fr.md#sécurité)). Avec Tailscale,
l'adresse porte le nom MagicDNS de la machine, en HTTPS
(`https://<machine>.<tailnet>.ts.net:7685`, le certificat de `tailscale
cert`) quand le tailnet a MagicDNS et les certificats HTTPS (admin Tailscale ›
DNS ; `omac doctor` dit ce qui manque) ; sinon en HTTP. Là où l'utilisateur ne peut
pas obtenir de certificat (un VPS partagé : `tailscale cert` demande `--operator`, qui
donnerait aux agents le Tailscale de la machine), un admin lance `tailscale serve --bg
--https=443|8443 http://<ip tailscale>:7685` : omac détecte ce relais (cible `http://` ou `https://`, par IP ou nom MagicDNS, que
omac serve soit en HTTP ou en HTTPS) ou
`OMAC_SERVE_PUBLIC_URL` et annonce son adresse dans `omac serve --url`, le QR code et
les notifications. En HTTPS, l'app de
l'écran d'accueil s'ouvre aussi sans réseau, en mode avion : le dernier board
qu'elle a vu, marqué « offline ». Elle s'ouvre sur l'écran sombre et l'icône
d'OMAC, sans flash blanc ; une app ajoutée avant ces images de lancement doit
être ajoutée de nouveau pour les prendre. La politique du tailnet doit laisser
l'iPad joindre le port, comme pour le monitoring
([docs/SERVER.fr.md](SERVER.fr.md#la-politique-du-tailnet)). Une app ajoutée en
HTTP est renvoyée vers l'HTTPS ; ajoute-la de nouveau depuis la nouvelle
adresse pour qu'elle s'ouvre hors ligne. La web app tourne sur Safari 15
(iPadOS 15.8). `omac serve`
lance `omac watch` s'il ne tourne pas, et a besoin de Node 24 ou plus : il fait
tourner OMAC Core (`packages/*/core/`), qui lit aussi GitHub, et montre le front React
(construit dans `web/`) par `install.sh`, `omac update` ou `omac serve` lui-même au
démarrage. Conception : [docs/ARCHITECTURE.md](ARCHITECTURE.md#le-front-react).

Le front d'une tâche s'ouvre aussi depuis l'iPad : avec
`omac config set OMAC_FRONT_HOST tailscale`, son
port **:3000 ↗** sur la carte mène à `http://<nom MagicDNS>:13000` (son port + 10000, le front garde 3000), servi par
`tailscale serve` sur le tailnet seul. Sans ce réglage, rien ne change : le
front reste sur `localhost`.

## À côté d'un gestionnaire de fenêtres

OMAC n'enregistre aucune touche à lui et tourne à côté de n'importe quel
gestionnaire de fenêtres. Les touches d'OMAC sont listées une seule fois, dans
`keys/omac.keys` ; `omac keys --bindings` les imprime (touche, commande,
description), pour qu'un gestionnaire de fenêtres les lie à `omac dashboard`,
`omac inbox` et `omac issue`. Quand le cockpit est déjà ouvert, `omac inbox` et
`omac issue` lui demandent la vue par `omac serve` : tout navigateur ouvert sur
ce serveur (l'iPad compris) bascule alors dessus. `omac login on` lance OMAC à
l'ouverture de session.

## Le code

Un seul moteur décide : OMAC Core (`packages/*/core/`, Node 24) garde dans `omac.db` l'état sur
lequel omac décide, mène les verbes longs du tableau, les décisions de la boucle et la
cadence du travail de fond, et sert le cockpit. Le bash (`packages/*/lib/`) exécute les primitives
système que le Core appelle (`omac prim` : tmux, worktrees git, agents, hooks, macOS et
Linux) et calcule les lignes qu'il donne au Core.

| Chemin | Rôle |
| --- | --- |
| `bin/omac` | La couche de commandes appelée par les touches : charge le bash des briques (`packages/*/lib/`) et du produit (`doctor.sh`, `update.sh`, `uninstall.sh`) et route `omac <commande>` |
| `packages/cockpit/lib/dashboard.sh` | `omac dashboard` : la fenêtre du cockpit sur cette machine, le côté shell de l'éditeur d'issues et des Settings |
| `packages/code/lib/state.sh` | Les lignes de l'état du cockpit (`tasks.tsv`, `backlog.tsv`, `reviews.tsv`…), données à OMAC Core, qui les garde dans `omac.db` (`packages/base/core/put.ts`) |
| `packages/code/lib/board.sh` | Les actions du tableau : répondre, relancer, livrer, merger, nettoyer, backlog |
| `packages/agents/lib/sess.sh` | Les sessions des agents, tmux en arrière-plan : liste, lecture, touches, prompts, worktrees |
| `packages/base/lib/prefs.sh` | Ce que Settings lit et écrit : `omac config`, `omac login`, `omac github`, `omac prefs` |
| `packages/agents/lib/transcript.sh` | `omac transcript` : la conversation d'un agent, lue dans son transcript Claude Code, en JSON |
| `packages/base/lib/platform.sh` | Ce qui change entre macOS et Linux : notifications, navigateur, presse-papiers, terminal, secrets, services au démarrage |
| `packages/base/lib/phone.sh` | Les notifications sur le téléphone : ntfy, un webhook et Web Push (`packages/cockpit/core/webpush.ts`), `omac notify` |
| `packages/cockpit/lib/serve.sh`, `packages/*/core/`, `web/` | `omac serve` : OMAC Core (`packages/cockpit/core/server.ts`), seule source de l'état (`omac.db`), les verbes du tableau (`packages/code/core/flows.ts`), les décisions de la boucle (`packages/code/core/loop.ts`) et le scheduler (`packages/base/core/scheduler.ts`), et son front React pour l'iPad (`web/`, avec les fichiers partagés de `packages/cockpit/serve/web/`) |
| `packages/code/lib/prim.sh` | `omac prim` : les primitives système que le Core appelle, une ligne JSON et un code de sortie stable chacune ([docs/PRIMITIVES.md](PRIMITIVES.md)) |
| `packages/code/lib/front.sh` | Le front d'une tâche sur le tailnet (`OMAC_FRONT_HOST`) : un `tailscale serve` par port |
| `update.sh` | `omac update` : le pull, les paquets d'OMAC Core, le front, le redémarrage et le retour arrière |
| `packages/code/lib/folders.sh` | Les dossiers d'OMAC (`~/.config/omac`, `~/.local/state/omac`), déplacés une fois depuis leurs anciens noms |
| `uninstall.sh` | `omac uninstall` : OMAC retiré de la machine, après avoir demandé pour les sessions des agents, le clone et l'état |
| `keys/omac.keys` | Les touches d'OMAC, à lier par un gestionnaire de fenêtres (`omac keys --bindings`) |
| `tmux/omac.conf` | La config du serveur tmux d'OMAC |
| `config.sh` | Les choix propres à la machine (ignoré par git) : voir `config.sh.example` |

