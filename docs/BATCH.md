# Le lot de tâches

Un **lot** est une liste ordonnée d'issues confiée à un seul worktree et une seule branche. Un agent les
traite une par une, chacune dans une session neuve et avec un commit `… (#N)` ; omac suit un état par
issue, pousse la branche après chaque élément et ouvre **une seule PR** quand tout est fait ou sauté.
Le moteur est la livraison à l'arrêt de l'agent (flow `batch-advance`), pas la boucle.

## 1. L'état

Un lot vit dans les lignes de `issue_groups` (`kind='batch'`, migration `packages/base/migrations/062.sql`), la table
des groupes d'issues : la réservation, les `Closes`, la fermeture au clean, le « démarré » du backlog et
l'oubli au retrait du worktree (`forgetGroup`) servent au lot sans code à part.

| Colonne | Sens |
| --- | --- |
| `kind` | `group` ou `batch` |
| `state` | `''` (groupe), `todo`, `doing`, `done`, `blocked`, `skipped` |
| `after` | les numéros que l'élément attend, séparés par des espaces |
| `base`, `head` | HEAD au début et à la fin de l'élément |
| `summary` | le résumé du rapport, passé aux éléments suivants |
| `question` | JSON `{text, options[], by}` : pourquoi il est bloqué |
| `answer` | la réponse de l'utilisateur, donnée à la session suivante de l'élément |
| `at` | dernier changement d'état |

- **Seul écrivain des colonnes d'état : `packages/code/core/batches.ts`** : les décisions pures `nextItem`, `transition`,
  `batchState`, `itemRefusal`, leurs écritures, et un CLI pour le bash (`begin | done | blocked |
  brief-facts`). `packages/code/core/issueGroups.ts` reste l'écrivain de la réservation (`reserveGroup`, qui pose
  `state='todo'` pour un `batch`) et de l'attachement (`attachGroup`).
- **Pas de ligne de lot à part** : `batchState(items, task)` en déduit l'état : `running` (un élément
  `doing`), `waiting` (aucun `doing` ni `todo` prenable, au moins un `blocked`), `ready` (tous `done` ou
  `skipped`), `shipped` (la tâche a une PR).
- **Réglages** : les kv par chemin du worktree (`start-mode`, `project-agent`, `project-env`), plus
  `batch-review` (`on`/`off`, § 3).
- **Projection** : le domaine `batches` de `state_rows` (clé `root#number`), réécrit à chaque transition
  (`applyRows` puis `projectDomain`).
- `ship_pr_text` (via `issue_group_numbers`) et `issuesOf` (`packages/code/core/flows.ts`) ne prennent, pour un lot, que
  les éléments `done` : un élément sauté n'est ni fermé, ni cité en `Closes`. Le backlog compte tous les
  éléments comme démarrés.

### Transitions d'un élément (`issue_groups.state`, `kind='batch'`)

| De | Événement | Vers | Qui |
| --- | --- | --- | --- |
| — | `batch-start` réserve | `todo` | `reserveGroup` |
| `todo` | `nextItem` le choisit : premier par `position` dont tous les `after` sont `done` | `doing` (`base` = HEAD) | flow `batch-advance` |
| `doing` | arrêt de l'agent ; rapport `done` ou `needs_review`, ou aucun rapport ; commit fait (ou HEAD déjà avancé) ; push réussi | `done` (`head`, `summary`) | flow `batch-advance` |
| `doing` | rapport `blocked` avec question, ou AskUserQuestion pendante à l'arrêt | `blocked` (`question`, travail mis de côté) | flow `batch-advance` |
| `doing` | deuxième refus de suite (précheck, commit, liste de travail, push), ou arrêt sans changement ni rapport | `blocked` (`question.by='omac'`, options Réessayer / Sauter) | flow `batch-advance` |
| `doing` | arrêter le lot | `todo` (travail mis de côté) | verbe `batch-item stop` |
| `blocked` | réponse de l'utilisateur | `todo` (`answer` gardé) | verbe `batch-item answer` |
| `blocked` | réponse de l'utilisateur dans la session de son agent, qui s'arrête avec du travail (élément bloqué le plus récent, aucun `doing`) | `doing`, puis comme un arrêt ; sans travail, `blocked` de nouveau, même question | flow `deliver` (#1327) |
| `blocked`, `skipped` | Réessayer | `todo` | verbe `batch-item retry` |
| `todo`, `blocked` | Sauter | `skipped` | verbe `batch-item skip` |
| `todo` | Réordonner | `todo` (nouvelle `position`) | verbe `batch-item move` |
| — | Ajouter une issue | `todo` (en dernier) | verbe `batch-item add` (mêmes refus que `reserveGroup`) |

- `done` est terminal : refaire un élément fait demanderait un revert.
- Un élément dont un `after` est `blocked` ou `skipped` reste `todo` (« attend #N ») : l'utilisateur le
  saute ou débloque sa dépendance.
- Un rapport sans changement laisse l'élément `doing`.
- Une transition qui change : `packages/code/core/batches.test.ts` et `docs/TRANSITIONS.md`.

## 2. Le moteur : le flow `batch-advance`, déclenché par l'arrêt de l'agent

L'arrêt de l'agent avec du travail arrive déjà au Core comme demande de livraison (`deliver/*.request`,
`takeDeliveryRequests`). `startDeliveries` (`packages/code/core/routes.ts`) lance `batch-advance` au lieu de `deliver`
quand le chemin porte un lot avec un élément `doing` (`doingAt`, `deliveryJob` de `packages/code/core/deliver.ts`).
Le lot n'est pas dans la boucle : elle raisonne par ligne `root#number`, un worktree et une PR chacune.

En mode stream (toujours sur un worker), le Stop de Claude ne demande rien : c'est la fin du tour du pont
(`finished`, `packages/agents/lib/stream.ts`) qui lance `omac agent-hook finished` (`sess_stream_finished`) ; un échec
de ce lancement s'écrit dans le journal du pont. Une demande perdue ou refusée en route se voit : l'anomalie
`batch-stalled` s'ouvre quand l'agent d'un élément `doing` est `done` depuis 10 min (#1458).

**Une session neuve par élément.** Le contexte d'une session qui continue grossit à chaque issue, et l'état
du lot vivrait dans la conversation. D'un élément au suivant passent un bloc « progression du lot » dans le
brief (chaque élément, son état ; pour les faits, le titre du commit et le `summary`) et la mémoire du
projet. Aucun fichier de progression dans le worktree.

**Le déroulé** (`advanceBatch`, `packages/code/core/flows.ts`) :

1. **`deliver-prepare`**, comme une livraison, à deux différences : le message reçoit le suffixe ` (#N)` de
   l'élément `doing` ; `proof_contract_guard` est sauté (un contrat d'acceptation vaut pour un worktree, pas
   pour un élément).
2. **Selon le résultat :**
   - `ready` → `push`, puis l'élément passe `done`. La branche est sur GitHub après chaque élément, sans PR.
   - une question pendante ou un rapport `blocked` → l'élément passe `blocked`, son travail mis de côté
     (`batch-wip save`).
   - `refused` → le refus est renvoyé à l'agent ; au deuxième refus de suite (`BATCH_REFUSALS`), l'élément
     passe `blocked`.
3. **Ensuite** (`startNextItem`) : un élément prenable → `batch-wip restore`, `batch-brief ROOT PATH N`
   (le brief d'un seul élément), puis `agent-fresh PATH PROMPT_FILE` ; sinon, si `batchState` vaut `ready`
   → la PR (§ 3) ; sinon le lot attend, et la carte et *Needs you* le disent. Une tâche en pause n'est pas
   livrée.

**Les primitives** (`packages/code/lib/prim.sh`, cas dans `tests/fixtures/prim/`, [PRIMITIVES.md](PRIMITIVES.md)) :

- **`agent-fresh PATH PROMPT_FILE`** (`agent_fresh`, `packages/code/lib/batch.sh`) : arrête l'agent puis le relance (`tmux_agent_start`) avec
  `PROJECT_AGENT_MODE=prompt` sur le fichier, sans `--continue` : la séquence d'`agent_switch`, sans son
  refus « même agent, même compte ».
- **`batch-wip save|restore PATH N`** : le travail d'un élément bloqué va dans la ref `refs/omac/batch/N`,
  jamais dans la pile de stash partagée. `save` : `git add -A`, `write-tree`, `commit-tree -p HEAD`,
  `update-ref`, puis `reset --hard` et `clean -fd` (sans `-x` : les `.env` et `node_modules` restent).
  `restore` : `cherry-pick --no-commit`, puis `reset` ; un conflit est dit dans le brief de l'élément
  repris. Git destructif : chaque cas (arbre propre, fichier non suivi, fichier ignoré gardé, conflit à la
  reprise) a sa fixture.
- **`batch-brief ROOT PATH N [BRANCH]`** : le brief de l'élément N. `issue_start_agent` avec
  `OMAC_BATCH_ITEM=N` : `issue_context` ne prend que l'issue N, et `prompts/batch-item.md` dit « élément k
  sur n », la progression, « ne traite que #N », « omac commite et pousse à ton arrêt », « bloqué :
  `omac report --status blocked`, omac passe à la suivante », et la réponse de l'utilisateur si l'élément
  est repris. Le reste du brief (leçons, environnement, `report.md`) ne change pas.
- **`batch-enroll ROOT PATH N`** : § 3.

**Mode : un lot ne tourne qu'en `code`.** En `plan-code`, chaque élément demanderait l'approbation d'un plan
et deviendrait un blocage. Un travail qui demande un plan passe par la boucle.

## 3. La livraison : une seule PR pour le lot, un commit par issue

- **La PR s'ouvre quand tous les éléments sont `done` ou `skipped`** : `ship`, puis `ship_pr_text`, un
  `Closes #N` par élément fait.
- **Un élément `blocked` retient la PR.** Une livraison (flow `deliver`) sur le worktree d'un lot qui n'est
  pas `ready` n'ouvre jamais de PR (#1327). « Ouvrir la PR sans les bloquées » (`batch-item ship-blocked`)
  saute les bloquées puis ouvre la PR : on ne réécrit jamais le corps d'une PR ouverte.
- **Pourquoi une seule PR** : un découpage par cherry-pick casse dès qu'un élément s'appuie sur le
  précédent, et des PR empilées recréent N revues, N CI et l'ordre de merge que le lot supprime.
- **La CI** tourne sur la PR du lot ; les pushs intermédiaires n'en ont pas. **Le précheck**
  (`proof_precheck`) tourne pour chaque élément, avant chaque push.
- **La revue de boucle** : avec `batch-review=on` (`omac batch review PATH on|off`), la primitive
  `batch-enroll`, après `ship`, appelle `loop_batch_enroll` (`packages/code/lib/loop.sh`), qui ajoute la seule ligne du
  numéro principal, `queued` avec `need=review`, merge par l'utilisateur. `decide` (`packages/code/core/loop.ts`) adopte
  la tâche existante sans `start` et l'emmène en revue, puis en QA si elle est active. Le lot ne passe pas
  par `loop_enqueue_locked`, qui réécrirait les réglages de toutes les lignes du projet. Un lot sur un
  worker n'est pas inscrit.
- **Le merge** suit `OMAC_MERGE_METHOD` (`merge` par défaut) : les commits par issue sont gardés ; en
  `squash`, ce découpage est perdu.

## 4. Le blocage et la dépendance

- **La question d'un élément va dans *Needs you***. Aucune session ne l'attend : la suivante a remplacé
  celle qui l'a posée.
  - La tâche du lot a l'attention de l'utilisateur dès qu'un élément est `blocked` (fait `batchblocked`,
    `taskAttention` de `packages/code/core/observe.ts`, lu du domaine `batches`).
  - La question et ses options viennent de `issue_groups.question` ; la réponse passe par le verbe
    `batch-item answer`, pas par `agent-answer`.
  - Dans `decisions` (`packages/conversation/core/decisions.ts`), chaque élément `blocked` est un point `question` à lui, dont
    l'id (`root`, numéro, `at`) ne change pas tant qu'il reste bloqué (#1327) ; le point `report` de ce
    worktree est retiré. `relay_decision` y répond par `batch-item answer`, ou `retry`/`skip` pour une
    question d'omac.
- **Le travail entamé d'un élément bloqué** est mis de côté (`batch-wip save`) pour que le suivant parte
  d'un arbre propre, et restauré quand l'élément est repris.
- **La dépendance est déclarée, jamais devinée** : `after` est posé à la création (formulaire,
  `omac batch --after N:M`, outil MCP), vide par défaut. Le « blocked-by » de GitHub n'est pas lu.
- **Un échec sans question** (arrêt sans changement, deux refus de suite) devient un `blocked` écrit par
  omac, avec les options Réessayer / Sauter (`OMAC_OPTIONS`).

## 5. Groupe et lot

Même table, même réservation, même flow de départ : `kind='group'` (verbe `group-start`) fait tout
ensemble dans une session ; `kind='batch'` (verbe `batch-start`) un par un, une session par élément.
`batch-start` réserve avec `kind=batch`, rend `doing` le premier élément prenable, puis lance `issue-start`
du numéro principal en mode `code` avec `OMAC_BATCH_ITEM`. Dans le Backlog, la sélection propose
« Ensemble » (le groupe) et « Un par un » (le lot).

## 6. La carte du lot (`packages/code/web/src/`)

- La tâche du lot est une ligne `tasks` comme une autre : clé le chemin, issue le numéro principal.
- **`Card`** (`packages/cockpit/web/src/List.tsx`) : un chip « Lot 3/5 » (faits sur le total), et « 1 bloquée » s'il y a
  lieu.
- **`Detail`** : la section `BatchList` (`packages/code/web/src/BatchList.tsx`, sa démo) : la liste ordonnée, chaque
  élément avec son état, son commit (qui ouvre son diff), son summary, sa question et ses options. Actions
  sur un élément : réordonner les `todo` (poignée et Alt+↑/↓, `reorder` de `packages/cockpit/web/src/planReview.ts`),
  Sauter, Réessayer, Répondre, Ajouter une issue. Actions sur le lot : arrêter après l'élément en cours,
  Pause (`park`), « Ouvrir la PR sans les bloquées ».
- **La logique d'affichage** est pure, dans `packages/code/web/src/batch.ts` (prenable, attend #N, actions permises),
  testée en `node:test`. Libellés : clés `batch.*` de `i18n/`.

## 7. Les workers

- **Le bail couvre tout le lot** : `root#<numéro principal>`, pris par le Start du premier élément. Il ne
  se libère qu'au merge ou à la fermeture de la PR, ou à `worktree-remove`, donc jamais entre deux
  éléments.
- **Aucun ordre nouveau.** Passer à l'élément suivant : `deliver-prepare` (le numéro de l'élément en
  dernier argument, le worker n'ayant pas le lot) et `push`, puis `batch-brief` sur le VPS, `agent-stop` et
  `task-start` sur la même tâche et la même branche. `prim_task_start` (`packages/code/lib/worker.sh`) retrouve le
  worktree existant ; son `worktree_prepare` ne réinstalle (en arrière-plan) que si l'élément a changé un
  lockfile.
- **Le champ `machine`** de `batch-start`, avec la règle de Start (`startMachine`). Un worktree tenu par un
  bail reste en usage (`leasedTask`), et `doingAt` le retrouve par son bail.
- Sur un worker, le travail d'un élément bloqué reste dans le worktree (pas d'ordre pour le mettre de
  côté) : le lot attend la réponse avant l'élément suivant.
- Les éléments après le premier prennent l'effort, le modèle, l'environnement et la pile du projet, pas
  ceux du Start. La PR s'ouvre sur le VPS (`shipRemote`). Le détail : [WORKERS.md](WORKERS.md) § 7.

## 8. Qui crée un lot

- **L'utilisateur**, depuis le Backlog (« Un par un »), ou
  `omac batch ROOT N1 N2 … [--after N:M]… [--machine NAME]`, qui poste `batch-start` au Core et attend la
  fin de son job (`BATCH_WAIT`, 240 s) pour dire son vrai résultat. `omac batch item ROOT PRIMARY N
  skip|retry|answer [VALUE]` agit sur un élément.
- **Le compagnon**, sur un oui de l'utilisateur, par les outils MCP du rôle `orchestrator` (`packages/conversation/core/mcp.ts`) :
  `batch_start` (`root`, `numbers` de 2 à 50 dans l'ordre, `after` en paires `N:M`), qui lance
  `omac batch` ; `batch_item` (`root`, `primary`, `number`, `op` : `skip`, `retry` ou `answer`, `value`).
  Une issue absente du backlog (tout juste créée) est relue (`backlog-sync`) avant d'être refusée.
- **La session libre** n'a pas d'issue, donc pas de lot.
