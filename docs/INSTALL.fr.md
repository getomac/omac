# Installer OMAC

[Retour au README](../README.fr.md) · [Read in English](INSTALL.md)

## Installation

Il te faut :

- **macOS 15** (Sequoia) ou plus récent, avec un compte administrateur si Homebrew n'y est pas encore. Ou **Linux** avec
  `curl`. L'installation apporte le reste ([Homebrew](#homebrew-sur-un-mac) sur un Mac, `sudo` sous Linux).
- **Un compte Claude** : l'installation apporte Claude Code, le cockpit le connecte.

Dans un terminal :

```sh
curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash
```

L'installation clone en HTTPS, sans `gh` ni compte GitHub.
`OMAC_REPO=propriétaire/nom bash` (ou `OMAC_GIT_URL`) après le `|` installe un autre dépôt ; un dépôt privé demande
d'abord `gh auth login`, puis `gh auth setup-git`. Un clone garde le dépôt d'où il vient :
`omac update`, et l'installation relancée, le suivent.

Elle pose une seule question, qui dit ce qu'elle va installer et si `sudo` servira, puis montre une barre qui avance par
étapes réelles : les outils, Node, Claude Code, les paquets, le cockpit, le service. Elle finit sur l'**adresse de ton
cockpit**, une fois qu'il répond. Ses premiers pas connectent Claude et GitHub, demandent qui signe tes commits quand git
ne le sait pas, et lancent une première tâche. Sur un serveur sans écran, elle donne ce qu'il faut ouvrir depuis ton
ordinateur ([Sur un serveur sans bureau](SERVER.fr.md#sur-un-serveur-sans-bureau)).

Plus tard, `omac start` rouvre le cockpit (dans un terminal ouvert avant l'installation, `~/.local/bin/omac start`).

Le détail est dans `~/.local/state/omac-install.log`. Si une étape échoue, l'installation dit laquelle, pourquoi, et la
fin de ce journal ; relance-la une fois le problème corrigé, ce qui est fait n'est pas refait. Sans terminal, avec
`NO_COLOR` ou dans un terminal étroit, elle écrit de simples lignes.

`omac doctor` vérifie la machine à tout moment. Sa première section, **First steps**, dit ce qui reste ; ce dont seuls
certains projets ont besoin (Docker, lazygit, lazydocker, un Chrome pour le navigateur du QA, et GitHub tant qu'aucun
projet n'y est) est rangé à part, sous **Optional**.

Pour une personne qui n'utilise omac que pour ses mails, son agenda et ses décisions, sans code : le cockpit s'ouvre
sur ses **Premiers pas** : Claude, ses mails et son agenda, son téléphone, dans l'ordre.

L'installation clone la branche `main` d'OMAC dans `~/.local/share/omac`
(`OMAC_DIR` pour changer ; [Mises à jour](#mises-à-jour)), ou tourne depuis un clone (`./install.sh`). Sur un Mac,
Homebrew apporte chaque outil manquant : `git`, `jq`, `tmux`, `curl`, `gh`, `node` (24 ou plus, pour OMAC
Core), `terminal-notifier`, et Claude Code si son propre installateur ne marche pas. Elle lie `omac` dans
`~/.local/bin` (ajouté au `PATH` dans `~/.zshrc` s'il n'y est pas), et lance `omac watch` et `omac serve` à l'ouverture
de session. Relancée sur une installation où tu as coupé ce démarrage, elle le laisse coupé. Le cockpit est dans le
navigateur (ci-dessous) : rien à compiler ni à signer.

Ses options se passent après `bash -s --` (`curl -fsSL … | bash -s -- --yes`) :

| Option | Effet |
| --- | --- |
| `--yes` | Ne rien demander : installer chaque outil qui manque (le mot de passe du Mac reste demandé si Homebrew manque) |
| `--branch NOM` | Cloner une autre branche que `main` (ou `OMAC_BRANCH=NOM`) |
| `--no-browser` | Ni attendre le cockpit ni donner son adresse : l'app Mac ([apps/mac](../apps/mac/README.md)) l'ouvre dans sa fenêtre |

<a id="homebrew-sur-un-mac"></a>
**Homebrew, sur un Mac.** S'il manque, la question le dit et l'installation s'en charge, par l'installeur officiel de
[brew.sh](https://brew.sh). Il apporte aussi les outils en ligne de commande d'Apple, dont `git` : compte plusieurs minutes.
Le mot de passe du Mac est demandé juste après ton oui, par `sudo` ; omac ne le lit ni ne le garde, et l'accord est rendu dès
que Homebrew est là. Un Homebrew déjà installé mais absent du `PATH` est trouvé (`/opt/homebrew`, `/usr/local`), et ajouté à
`~/.zprofile`. Si tu refuses, rien n'est installé et les commandes à lancer s'affichent. L'installation s'arrête, en disant quoi
faire, si ton compte n'est pas administrateur, si le mot de passe est refusé ou si Homebrew échoue. Sans terminal, aucun mot
de passe ne peut être demandé : installe Homebrew avant.

**Sous Linux**, le même `install.sh` installe le CLI, `omac watch` et
`omac serve` : le cockpit en fenêtre d'app (et sur l'iPad).
Il installe les outils qui manquent (git, curl, tmux, jq, sqlite3, perl, lsof, libatomic,
et gh et qrencode quand il peut) par apt, dnf, pacman ou zypper, avec `sudo` s'il n'est pas root,
après ton oui (ou `--yes`) ; refusé ou en échec, il s'arrête sur la commande exacte à lancer. Node 24,
pnpm et Claude Code vont dans `~/.local`, sans sudo ; il
lance `omac watch` et `omac serve` comme services systemd
utilisateur (`omac login on`) ([Sous Linux](SERVER.fr.md#sous-linux)).

**Sur un Mac**, rien à compiler, à
signer ni à télécharger en release. Le cockpit est celui d'`omac
serve`, dans le navigateur, comme sous Linux :
`omac start` l'ouvre en fenêtre d'app de Chrome (sans onglets ni barre
d'adresse ; un onglet dans un autre navigateur), et `omac login on` lance
`omac watch` et `omac serve` à l'ouverture de session. Pour le garder dans le
Dock comme une app : **Fichier › Ajouter au Dock** dans Safari (macOS 14 ou
plus), ou l'icône d'installation au bout de la barre d'adresse dans Chrome.
Une fois ouvert par `omac start`, l'app du Dock s'ouvre
connectée, directement sur le board.
OMAC n'enregistre aucune touche globale : un gestionnaire de fenêtres peut
les lier
([À côté d'un gestionnaire de fenêtres](GUIDE.fr.md#à-côté-dun-gestionnaire-de-fenêtres)).

Tailscale n'est pas nécessaire : en local, `omac serve` écoute sur
`127.0.0.1` et le navigateur du Mac l'ouvre là. Tailscale ne sert qu'à ouvrir
le cockpit depuis un autre appareil, un iPad ou un téléphone (`omac serve
--tailscale`, [Tailscale](ARCHITECTURE.md#tailscale)).
OMAC n'offre pas de relais public à la place : il mettrait `omac serve`, qui
pilote les agents, sur Internet derrière son seul jeton
([Pourquoi Tailscale et pas un relais public](ARCHITECTURE.md#pourquoi-tailscale-et-pas-un-relais-public)).

Au premier lancement, OMAC ouvre ses réglages sur les vérifications
(`omac doctor`). `omac update` récupère les changements ;
`omac update --restart` redémarre ensuite
`omac watch` et `omac serve`. Les paquets d'OMAC Core et le front du cockpit
sont installés et construits à côté de ceux en service : si npm ou le build
échoue, rien ne redémarre et le serveur continue de tourner, et
`omac update --rollback` revient à la version d'avant la dernière mise à jour.
Le premier `omac` d'une version qui les
renomme déplace une fois les dossiers d'OMAC vers `~/.config/omac` et
`~/.local/state/omac`, et laisse l'ancien nom en lien pour ce qui tourne déjà
(`packages/code/lib/folders.sh`).

`omac uninstall` retire OMAC de la machine : il arrête `omac serve`
et `omac watch`, retire le login item (ou les units systemd), les liens
`~/.local/bin/omac` et `~/.config/omac`. Il
demande d'abord : avant d'arrêter les sessions tmux des agents, qu'il liste,
avant de supprimer le clone, et avant de supprimer l'état,
`~/.local/state/omac` (les jetons de serve, les abonnements push,
l'historique, et les clés API enregistrées dans les Réglages). `--yes` répond
oui à chaque question. Un clone qui est l'un de tes projets reste, comme les
projets, leurs worktrees et un `config.sh` lié depuis ailleurs ; il finit par
ce qui reste (la ligne `PATH` de `~/.zshrc`).

### Mises à jour

Le clone suit `main`, et `omac update` (ou **Mettre à jour et redémarrer**
dans la vue Machines du cockpit) apporte chaque commit fusionné. `omac doctor`
dit quelle branche il suit (Install › Branch). Un clone sur une autre branche : `git -C ~/.config/omac switch main`, puis
`omac update` (l'installation, relancée, bascule elle-même un clone dont la
branche n'existe plus sur GitHub).

Le navigateur du run QA (`omac qa browser PATH` affiche son `--mcp-config`) est
[`@playwright/mcp`](https://github.com/microsoft/playwright-mcp), une dépendance
d'OMAC Core : headless, profil gardé en mémoire (aucun cookie ni mot de passe
de l'utilisateur), le Chrome que `omac doctor` indique, requêtes limitées à
l'origine du front de la tâche, captures enregistrées dans le dossier de preuves
de la tâche. Il clique, remplit et envoie des formulaires ; il n'exécute pas de
script dans la page. Le filtre d'origine ne suit pas une redirection que le
front lui-même enverrait ailleurs.

`omac qa run PATH` lance l'agent QA sur le worktree d'une tâche : un `claude -p`
éphémère en lecture seule (son modèle est `OMAC_QA_MODEL`
dans `config.sh`) qui lit l'issue et ses commentaires, vérifie chaque critère
d'acceptation sur le front de la tâche avec le navigateur ci-dessus, et finit par
son verdict. Si le front ne répond pas, aucun agent n'est lancé et le run est
enregistré en `ignore` avec la raison ; le Supervisor lui refuse toute écriture,
tout commit, push ou changement GitHub. `OMAC_QA_DRY_RUN=1` marque le verdict
comme affiché, jamais exécuté.

Le `claude -p` du run QA tourne en `--permission-mode dontAsk` : seuls ses outils listés
tournent, pas de Bash libre, `browser_evaluate` seulement pour des `fetch` same-origin sur le front local, et toute lecture d'un fichier `.env*` lui est
refusée (Read, Grep, Glob, et les commandes Bash qui lisent un fichier) ; son log
`qa-run.jsonl` est en mode 600.

Un front derrière une connexion : mets le compte de test du projet dans
Projets › le projet › *QA* › *Compte de test* (identifiant et mot de passe, gardé dans le dossier d'état
d'omac, en mode 600, jamais dans le worktree). L'agent de la tâche n'écrit que les noms des
clés dans la section *QA* de la PR. Sans ce fichier, les lignes `QA_TEST_*` du `.env.local`
(ou `.env`) du worktree servent encore. Le temps du run seulement, le compte passe dans un
fichier 600 du dossier d'état, donné au `--secrets` du navigateur et supprimé à la fin du
run (délai dépassé ou plantage compris). Une connexion que la QA n'a pas pu passer finit en
`unclear` avec les clés qu'il lui faut (`needs_account`) : la vue QA de la tâche et la carte de
la boucle disent quelles clés mettre dans le compte de test et l'ouvrent ; **Relancer la
QA** lit le nouveau fichier. L'agent QA n'en connaît que les noms : il tape un
nom dans `browser_type` / `browser_fill_form`, le navigateur y met la valeur et la remplace
par `<secret>NOM</secret>` dans chaque réponse. Pas masqués : les captures (un champ mot de
passe montre des points) et une valeur que la page affiche encodée. Ce n'est pas un bac à
sable : les `.env*` du projet restent dans le worktree pour son serveur de dev, seules les
permissions et les règles de refus en tiennent l'agent QA éloigné.

Le navigateur du Claude d'une tâche et d'une session libre reçoit le même compte, sur cette
machine comme sur un worker, à son prochain démarrage ou à sa reprise : lui non plus n'en
connaît que les noms.

## Dépannage

Quand quelque chose ne marche pas, lance `omac doctor` : il vérifie
le front du cockpit, les apps, tmux, `gh`, les
agents, Docker et les outils dont OMAC dépend, et dit comment
corriger chaque problème trouvé.

`omac dashboard --select CARD` ouvre le cockpit sur une carte (un chemin de worktree,
`review|<root>|<n>` ou `issue|<root>|<n>`) ; `--issues` sur le backlog,
`--inbox` sur *Needs you*, `--settings` sur les Settings. La page est celle
d'`omac serve`, ses actions des
`omac dashboard --act board …` (`packages/code/lib/board.sh`).

