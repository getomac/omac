# AGENTS.md

OMAC : un cockpit web (React, `omac serve`) au-dessus de commandes bash (`omac`). Ce fichier ne dit que ce
qu'aucune vérification ne voit ; le reste est vérifié par `node tests/precheck.ts` (syntaxe, ShellCheck, bash 3.2,
types, conventions du dépôt ; en avertissement, les messages de commit et les commentaires dans le corps d'une fonction).

- Le détail d'un sous-système : sa section de [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (`grep -n`, pas tout le fichier).
- Un choix de produit (ajouter ou retirer, demander ou décider, notifier ou non) : [docs/PRODUCT.md](docs/PRODUCT.md).
- Avant d'ajouter un refus, une attente ou une confirmation, ou de toucher aux secrets ou à l'accès : le
  [modèle de menace](SECURITY.md#threat-model).
- Tout travail d'interface : [docs/DESIGN.md](docs/DESIGN.md), ses jetons (couleurs, tailles, espacements) et ses
  démos (`X.demo.tsx`) ; des captures avant / après du changement.

## Le partage des rôles

- Le Core (`packages/*/core/`, TypeScript sans build) décide ; le bash (`packages/*/lib/*.sh`) exécute (tmux, git,
  worktrees, agents) par `omac prim NOM`. Le Core ne connaît ni git ni les règles des agents.
- Les briques, dans l'ordre : base, agents, conversation, workers, cockpit, code. Une brique générique ne nomme ni
  issue, ni PR, ni worktree ; un besoin vers une brique plus haute passe par un registre ou un crochet
  (`OMAC_HOOKS_*`) qu'elle remplit.
- L'état est dans `omac.db` (migrations `packages/base/migrations/NNN.sql`), écrit par le Core seul (le bash passe
  par `state_put` / `put.ts`). Une table a un seul module écrivain : cherche-le avant d'écrire.
- Un texte d'agent va dans `prompts/`, un libellé dans `i18n/`, un réglage dans `config.sh.example` : jamais en dur.
- Ce checkout peut être la config en service (`~/.config/omac`) : un changement du shell y est actif aussitôt.

## Tester

- Pas de CI ni de suite pendant une tâche : écris le test de ton changement, vois-le échouer sans le correctif puis
  passer, ne lance que lui (`node --test FICHIER.test.ts` ou `tests/run.sh DOSSIER/FIXTURE`), puis
  `node tests/precheck.ts`.
- Un changement de ce que fait omac s'essaie avant de livrer dans un vrai cockpit d'essai, où tu tentes aussi de le casser :
  suis [.claude/skills/verify/SKILL.md](.claude/skills/verify/SKILL.md) (`tests/serve/trial.sh`). Pas pour des docs ou des tests seuls.
- On ne teste que le sensible : état et transitions, décisions qui agissent seules, sécurité, parseurs d'entrées
  externes, contrats publics. Une décision pure du Core se teste en `node:test`. Un cas va dans le fichier qui
  teste déjà ce code.
- Hors ligne, dans un `mktemp -d` supprimé à la fin, sans `sleep` (attendre l'événement ou simuler l'horloge), sans
  `omac.db` ni variable `OMAC_*` de l'appelant.

## Écrire

- Une bibliothèque éprouvée plutôt que du code maison ; une dépendance justifiée en une ligne dans son commit.
- Des noms explicites. Code et README en anglais, docs de conception en français.
- Un comportement ou une touche change : mets à jour la doc qui le dit (`grep -n`), `docs/CLI.md` pour une commande.
- `omac supervise …`, les primitives et les routes sont des contrats : ajoute, ne renomme pas.

## Git

Un commit par changement vérifié, son message du point de vue de l'utilisateur. Jamais de force push.
