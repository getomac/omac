# OMAC sur un serveur

[Retour au README](../README.fr.md) · [Read in English](SERVER.md)

La sécurité d'`omac serve`, Linux, un serveur sans bureau ou un VPS partagé, les workers, et ce qui revient après un redémarrage. Tailscale et l'app web de l'iPad : « Depuis l'iPad » dans [GUIDE.fr.md](GUIDE.fr.md#depuis-lipad-ou-nimporte-quel-navigateur).

## Sécurité

Le jeton d'`omac serve` donne la main sur la machine, par conception. Qui l'a
répond aux agents, qui lancent ce qu'on leur demande ; il écrit aussi les
réglages de `config.sh` depuis Settings, dont `OMAC_TERMINAL`
et `OMAC_DRAFT_CMD`, des lignes de commande qu'OMAC exécute. C'est voulu pour
une personne seule, sur sa machine et son tailnet : ce n'est pas un accès à
partager.

- **Où il écoute.** `omac serve` n'écoute que sur `127.0.0.1` ou sur
  l'adresse Tailscale de la machine (`--tailscale`, `OMAC_SERVE_HOST`), jamais
  sur toutes (`0.0.0.0`, `::`) : le serveur refuse de démarrer ainsi, et
  Settings refuse ce réglage. Seuls ce Mac et les appareils du tailnet le
  joignent. Ne mets pas `OMAC_SERVE_HOST` sur l'adresse d'un réseau local
  ou public, et n'expose pas son port par `tailscale funnel` ou une redirection de box.
- **Derrière `tailscale serve`, en local seulement.** `OMAC_SERVE_HOST=127.0.0.1`,
  `OMAC_SERVE_PUBLIC_URL=https://<machine>.<tailnet>.ts.net:8443` et, en admin,
  `tailscale serve --bg --https=8443 http://127.0.0.1:7685` (sur un poste personnel, « Ton téléphone » dans les Réglages
  le fait pour toi, #2096 ; `tailscale serve --https=443 off` le retire) : plus de porte
  en HTTP sur l'adresse Tailscale (`omac doctor` la signale). Pour exiger aussi
  l'identité Tailscale de l'utilisateur, `OMAC_SERVE_TAILSCALE_USERS="moi@example.com"`
  dans `config.sh` : une requête porte le jeton et ce login (un appareil
  `tagged-devices` n'en a pas : 401) ; `omac serve --url` ici
  garde le jeton seul. À associer à une politique Tailscale qui ne laisse
  que les membres joindre la machine, avec un `tests` qui refuse les ports
  8443 et 7685 à un appareil tagué (exemple dans [SECURITY.md](../SECURITY.md)).
- **Le lien est le jeton.** Chaque appareil a le sien. Les adresses
  d'`omac serve --pair`, de **Share to device** et d'`omac serve --url`, ainsi
  que les QR codes, le portent (`#token=…`). Ne les envoie à personne, ne les
  colle pas dans un ticket, un chat ou une capture. Les jetons sont gardés
  hachés dans le dossier d'état d'omac (`serve.devices`, lisible par toi
  seul), hors du dépôt. Seul celui de ce Mac, l'appareil `default`
  (`--url`), est aussi gardé tel quel (`serve.token`).
  L'ancien jeton unique est devenu `default` : la mise à jour n'a déconnecté
  personne.
- **Un appareil perdu ou un lien qui a fuité :** `omac serve --revoke NOM`
  (ou **Revoke** dans Settings › OMAC › Server › Share to device, où chaque appareil montre
  sa dernière utilisation). Son lien est refusé dès sa requête suivante, ses
  flux ouverts se ferment et ses notifications s'arrêtent, sans relancer
  `omac serve` ; les autres appareils gardent le leur. Sans savoir lequel,
  `omac serve --new-token` (**Revoke all**) les révoque tous : chacun
  s'appaire de nouveau.

Une faille à signaler : [SECURITY.md](../SECURITY.md).

## Sous Linux

Avec Omarchy, `omac dashboard` ouvre le cockpit dans sa fenêtre d'app
(`omarchy-launch-or-focus-webapp` sur `omac serve --url`) ; relancé, il ramène
la même fenêtre. Sans Omarchy, OMAC prend ce qu'il trouve : le cockpit s'ouvre
en fenêtre d'app de Chromium (`--app`, ou Chrome, Brave, Edge, Vivaldi ;
`OMAC_BROWSER` pour en choisir un), sinon dans un onglet du navigateur ; omac
écrit lui-même les fiches d'usage. `omac doctor` dit ce qui manque, sans rien faire
échouer.

### Sur un serveur sans bureau

Sur un serveur Linux sans bureau (un VPS dans le tailnet), `install.sh`
installe Node 24 (le binaire officiel, somme de contrôle vérifiée, dans
`~/.local`), active `loginctl enable-linger` pour que `omac watch` et
`omac serve` démarrent au boot sans session ouverte, et règle
`OMAC_SERVE_HOST` sur l'adresse Tailscale. Comptez 4 à 8 vCPU et 16 Go pour
quelques agents à la fois avec leurs builds et Docker, et 10 Go de disque libres
au moins (`omac doctor` avertit sous 10 Go de disque ou 2 Go de mémoire). L'installation
finit sur ce qu'il faut ouvrir depuis votre ordinateur, et `omac start` le redit : l'adresse Tailscale et son QR code
quand le serveur est sur votre tailnet ; sinon une commande à taper sur votre ordinateur,
`ssh -L 7685:127.0.0.1:7685 vous@serveur`, puis l'adresse à ouvrir tant que cette connexion dure (le port 7685 doit être
libre sur votre ordinateur : un omac qui y tourne l'occupe). Claude et GitHub se connectent dans le cockpit, sans
terminal ; pour limiter GitHub à certains dépôts, `gh auth login` avec un jeton fine-grained (contenu, issues et pull
requests). Un
serveur n'a pas de Secret Service : les clés saisies dans les Réglages vont dans
`~/.local/state/omac/secrets` (mode 600) ; les clés d'API peuvent aussi aller
dans `agents.env`. N'ouvrez aucun port sur Internet : `omac serve` n'écoute que
sur l'adresse Tailscale. `omac doctor` a une section « Server » qui ne laisse en
rouge que ce qu'une personne doit faire. Conception :
[docs/ARCHITECTURE.md](ARCHITECTURE.md#omac-sur-un-vps).

Sur un VPS qui porte déjà d'autres services, une commande lancée par un admin
installe un utilisateur dédié, Docker rootless (le Docker du système est laissé
tel quel), des plafonds mémoire et CPU, Chrome et Claude Code, et peut être
relancée : `git clone https://github.com/getomac/omac.git /tmp/omac && sudo /tmp/omac/install.sh --shared-vps [--user omac] [--memory 8G] [--cpus 4]` ;
`--uninstall` la défait. Il ne reste à taper, en cet utilisateur, que
`gh auth login` puis `claude` et `/login`. Le HTTPS du cockpit passe par
`tailscale serve`, lancé une fois par un admin (la commande est dans
[GUIDE.fr.md](GUIDE.fr.md#depuis-lipad-ou-nimporte-quel-navigateur)) ;
conception et limites : « VPS partagé » dans
[docs/ARCHITECTURE.md](ARCHITECTURE.md#vps-partagé).

### La politique du tailnet

La politique du tailnet (`grants`) décide qui atteint le port 7685 ; le jeton
décide qui agit. Une politique qui autorise tout laisse aussi les machines de vos
clients l'atteindre, arrêtées par le seul jeton. Pour garder omac entre vos
propres appareils :

```jsonc
"grants": [
  // Each member reaches omac serve on their own devices
  { "src": ["autogroup:member"], "dst": ["autogroup:self"], "ip": ["tcp:7685"] },
  // An iPad tagged tag:kiosk: the machine running omac serve, by its alias in "hosts"
  // { "src": ["tag:kiosk"], "dst": ["omac"], "ip": ["tcp:7685"] },
]
```

Sous Linux, un pare-feu peut bloquer le port même quand Tailscale l'autorise :
`sudo ufw allow in on tailscale0 to any port 7685 proto tcp`. Le front d'une
tâche servi sur le tailnet (`OMAC_FRONT_HOST=tailscale`) est sur son port + 10000,
sous la même politique.

### OMAC dans Docker

Pour essayer omac sur un VPS partagé sans toucher à ses services, omac et ses
agents peuvent vivre dans un conteneur (`compose.yaml`) : mémoire, processeurs et
processus plafonnés, un utilisateur non root, rien de publié sur l'hôte, aucun
socket Docker. Sur le VPS, avec Docker et son plugin Compose, clonez le dépôt et
écrivez un `.env` à côté :

```
TS_AUTHKEY=tskey-auth-…     # une clé réutilisable de l'admin Tailscale
TS_HOSTNAME=omac            # le nom MagicDNS du conteneur
OMAC_MEMORY=4g
OMAC_CPUS=2
```

Puis `docker compose up -d --build` (le premier démarrage installe omac dans le
volume, de 2 à 5 minutes : `docker compose logs -f omac`), connectez-vous une
fois par `docker compose exec -u omac omac gh auth login` et
`docker compose exec -u omac omac claude` puis `/login`, et ouvrez l'adresse de
`docker compose exec -u omac omac omac serve --url`. Tailscale tourne dans le
conteneur : l'hôte n'a besoin ni de Tailscale ni d'un port ouvert. Le volume
`omac-home` garde la config, les connexions et les worktrees à travers
`docker compose down` et un rebuild. Mise à jour :
`git pull && docker compose up -d --build` ; `docker compose down --volumes`
efface aussi les données. Pas pris en charge : les projets à pile Docker, le
navigateur de QA et `omac update` (l'image porte la version).

### Une machine qui fait tourner les tâches du VPS : un worker

Un Mac ou un mini-PC Linux du tailnet peut faire tourner des tâches que le VPS
décide (`OMAC_WORKERS=on` sur le VPS, [docs/WORKERS.md](WORKERS.md)). Sur le
VPS, `omac worker pair NOM` donne l'adresse et le jeton ; sur la machine, une
commande installe ce dont un worker a besoin et rien d'autre (git, Node, tmux,
jq, gh, Claude Code : ni app, ni cockpit, ni `omac serve`, ni `omac watch`),
l'appaire au Core et lance le worker avec la session :
`curl -fsSL https://raw.githubusercontent.com/getomac/omac/main/install.sh | bash -s -- --worker URL JETON`
(`omac worker pair` la donne entière : un VPS qui suit un autre dépôt y ajoute `OMAC_REPO=propriétaire/nom`, car un worker
tourne sur le commit même de son Core)
(`omac worker setup URL JETON` sur une machine qui a déjà omac). Reste
`gh auth login`. Claude n'a pas à être connecté sur le worker : une tâche
tourne sur un compte du pool du VPS, choisi par le VPS, dont tu gardes le
`claude setup-token` dans **Réglages › Comptes › Comptes Claude des workers** ;
le VPS le donne au worker pour cette tâche seule, et prévient un mois avant
son expiration. Un worker impose son mode : le front
de ses tâches est servi sur le tailnet et s'ouvre depuis le cockpit, aucune
fenêtre de navigateur ni notification sur la machine ; `omac doctor` et
`omac update` restent ceux d'un worker. Le premier Start d'un projet que le
worker n'a pas le clone dans son dossier de projets, avec les réglages du projet
sur le VPS (serveur de dev, chemin d'URL, Docker, commande de test, setup des
worktrees, contrôles rapides) ; un secret (`.env`, `agents.env`) ne quitte
jamais le VPS, seul le jeton Claude de la tâche.

### Après un redémarrage

Les tâches en cours reviennent après un redémarrage (`omac restore`, `packages/code/lib/restore.sh`) : à
chaque passage, `omac watch` note celles dont l'agent travaille, attend une
réponse ou a fini sans être lu, et celles dont le front tourne. Quand il
démarre sans plus aucune session tmux (après un redémarrage), il refait leurs
sessions comme à l'ouverture : l'agent repris sur sa conversation, sans
nouveau prompt, le front relancé, et le compagnon de chaque projet sur la
sienne ; une notification dit « OMAC restored N tasks ». Une tâche inactive ou
mergée ne revient pas, une session fermée à la main non plus.
`OMAC_RESTORE=0` le coupe ; `omac restore` le lance à la main.

