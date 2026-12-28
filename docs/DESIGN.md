# Le design system

Le design system est dans le cockpit : Réglages › Design system
(`packages/cockpit/web/src/ds/DesignSystem.tsx`). Chaque composant y est dessiné par son propre
code React et le CSS d'`app.css`, sur des données d'exemple : ce qu'on y voit
est ce que l'app affiche, dans le thème choisi, sur le téléphone comme sur le Mac.

Il s'ouvre aussi seul, sans jeton, sur `/demo` de tout cockpit (#1556 ;
`web/demo.html`, `web/src/demo.tsx`, `packages/cockpit/web/src/ds/demoPage.tsx`), et une démo
seule par son id : `/demo#proactive-feed`. Cette page ne demande aucune route `/api` et n'ouvre
aucun flux : une démo qui en aurait besoin y est refusée et n'est pas affichée. `/demo?data=worst` (le switch Demo data /
Worst case, en bas de la page) redonne les tâches des démos sur les pires données d'un vrai tableau (`ds/worstCase.ts`) :
un titre de 220 caractères, un dépôt de 100, d'une lettre, du chinois, des émojis ; un composant qui touche aux tâches
s'y regarde aussi, à 390 px. Une branche
qui change un `*.demo.tsx` ajoute `/demo#ID` de chacune de ses démos aux pages de la tâche
à sa livraison (`proof_demo_pages`) : la ligne de la tâche les propose sur son front, le
rapport les capture.

- Une démo vit à côté de son composant (`Chat.demo.tsx`, `Loop.demo.tsx` ;
  `packages/cockpit/web/src/ds/colors.demo.tsx` pour les couleurs, `Button.demo.tsx` et
  `Pill.demo.tsx` pour les boutons et les pills) et se
  déclare dans `packages/cockpit/web/src/ds/demos.ts` : `{ id, title, note, render }`, la note
  dit les règles du composant.
- Un bouton s'écrit `<Button tone="primary|danger|ghost">` (`packages/cockpit/web/src/Button.tsx`), un état
  `<Pill tone working onClick>` (`packages/cockpit/web/src/Pill.tsx`) : jamais la classe à la main, pour que
  la démo et l'app dessinent le même composant.
- Une démo montre le composant exporté tel quel, jamais une copie. Un composant lié au
  store se coupe en deux : la vue pure, montrée en démo, et son branchement
  (`ContractView` et `ContractCard`). Les tâches d'exemple (`packages/cockpit/web/src/ds/sample.ts`) vivent
  sous `/omac-demo/`, une racine qu'aucun checkout n'a : `api()` ne demande jamais rien
  au serveur à son sujet.
- Les boutons des démos sont les vrais : un clic dans la vue n'atteint jamais
  le serveur (`demoClick` dans `api.ts`), il affiche « Démo : … n'a pas été
  envoyé ».

L'ancien artifact (<https://claude.ai/artifact/BcUkHTSx4gsXvbeToWQoQR>), une
copie à la main du CSS et des composants, est figé : il ne suit plus l'app.

## Les principes

- **Le travail est la couleur.** Le chrome est en gris presque noirs ; la seule
  teinte est `accent`, gardée pour ce qui t'attend (un bouton principal, « Pour
  toi », le focus, une progression). `good`, `warn` et `bad` disent un état, rien
  d'autre.
- **Des surfaces, pas des bordures.** La profondeur est un pas de gris :
  `ground` → `pane` → `surface` → `surface-alt` → `hover`. Une bordure est un
  filet (`line`, 6 %) et seulement là où un champ ou une carte a besoin d'un
  bord. Pas d'ombre sur le contenu : les ombres sont pour ce qui flotte (menus,
  la carte de question) et pour le bord sous lequel on défile (`shadow-head`).
- **Pas de liseré.** Une carte arrondie avec une bordure gauche colorée est
  bannie, et un bord coloré sur un seul côté avec elle : la couleur n'y touche
  pas au coin arrondi et la carte a l'air rapportée. L'état se dit par le fond
  (`good-tint`, `warn-tint`, `bad-tint`), par un point (`.dot.good`), une
  pastille (`.chip.good`) ou le texte ; ce qui est choisi se dit par son fond
  (`surface-alt`, `picked`) ou par un contour complet (`ring-picked`). Les seuls
  bords d'un côté sont gris : le filet `line` qui sépare deux colonnes et la
  barre d'une citation. Un champ où l'on écrit (le chat, « Sur quoi on travaille ? ») ne
  s'entoure pas d'accent au focus : c'est une surface levée (`--raised`), la même qu'il soit choisi ou non, le
  curseur dit où l'on écrit ; une commande Bash ou slash teinte son fond.
- **Un choix est un bouton qui ouvre son menu.** Un `<select>` de lancement devient `PickMenu` : l'icône, la valeur
  en encre secondaire, un chevron, sans cadre ; pressé, les choix flottent sur la surface du menu ⋯ (`more-menu`), le
  choisi coché, son explication en petit dessous. Le choix qui compte le plus (le mode) est une pilule teintée.
- **Les mots en Hanken Grotesk, les données en JetBrains Mono.** Titres, messages et
  libellés en Hanken Grotesk ; branches, commits, lignes d'outils et touches en mono, sans ligatures (`=>` et `!=` restent tels quels).
- **Un seul accent, l'indigo.** Le logo, les boutons principaux et la réponse
  recommandée partagent `accent-fill`, à plat (un dégradé dans les autres thèmes sombres ; le logo
  garde le sien, `--logo-fill`).
- **Montrer la prochaine étape, replier le reste.** Une carte dit projet,
  agent, statut, titre et ce qu'elle attend ; les détails viennent sur la carte
  active. Une ligne garde une action principale, le reste va dans le menu ⋯.
- **Une décision est une carte.** `DecisionCard` (proposition d'agent, action du cockpit, question, plan ou permission
  d'une tâche) a le même dessin partout (#2015) : la surface sous un filet, coins
  `--radius-card`, 16 px de marge ; en tête ce qu'elle est (un point de 6 px et une étiquette de 13 px en `--dim`, un mot à
  droite une fois décidée) ; **un titre** de 15 px, 600 (`title` : ce sur quoi on décide ; sans lui, la phrase est le
  titre) ; **une information forte** (la question, le verdict) en 14 px ; le reste discret, le long texte replié ; des
  boutons de 34 px, le principal à l'accent, les autres au contour d'un filet ; qui a décidé. Une adresse s'y lit sous
  le nom de son appli (« Gmail ↗ »), jamais en URL brute ; des étapes numérotées, en liste aux numéros dans un petit rond.
  Elle tient en trois bandes (#1743) : l'étiquette et le titre en haut, les boutons en bas, fixes ; le
  milieu défile seul et s'efface en bas tant qu'il en reste. Elle prend au plus `--decision-height` dans un chat.
- **Une fin de tâche mène par son verdict** (#1852) : sous le titre de la tâche ou de la PR, le verdict en une ligne, son
  début jusqu'aux deux-points dans la couleur d'état (`good`, `warn`, `bad`) ; puis ses faits dans une carte à filets
  (`Facts`, `ListDetail.tsx`), une ligne et une icône chacun : ce qui change pour toi (trois au plus), un seul risque en
  citron, les tests, ce qui suit la fusion. Le texte pour l'agent est dans un champ levé ; relecture, chaque test, diff et
  captures sous un seul « Détails ». Les choix d'une question s'empilent sur toute la largeur, celui que recommande le
  compagnon en tête et en bouton principal (Entrée le prend). Un plan que le compagnon corrigerait mène par « Renvoyer avec
  la correction », son texte replié sous l'avis dans le même champ levé (`DraftText`, #1993). Démos `ending-cards`,
  `ending-todo`, `ending-states`, `decision-plan`.
- **Une liste et ce qu'on y a choisi** (`ListDetail.tsx`, #2015, `docs/mockups/cockpit-iso.html`), pour À traiter, Agents et
  À lire : une liste de 380 px, un filet, le détail au centre du reste, 640 px. Une ligne (`ListRow`, coins `--radius-row`) :
  l'icône du projet (20 px), le titre sur deux lignes au plus, sa nature en 13 px (en citron quand elle t'attend), l'âge à
  droite ; choisie, elle est sur `--hover`, survolée sur `--quiet`. Celle d'un message (`cut`) a son titre sur une ligne, un
  extrait dessous, l'heure, « ×3 » et le point des non-lus à droite. Le détail est posé sur la page, sans cadre : le projet,
  sa nature ou son état en pastille (`DetailHead`), un titre de 22 px, une phrase de 15 px, les faits dans leur carte, les
  boutons. `ListLoading` et `DetailEmpty` en dessinent le chargement, le vide et l'erreur. Téléphone : la liste, puis le détail.
- **Une page est faite de lignes, pas de cartes** (`Lines.tsx`, #2022, `docs/mockups/cockpit-iso-vues.html`, démo `lines`) :
  l'Accueil, les Artefacts, les Routines, les Réglages, les Machines et tout le reste. Une tête (`LinesHead`, 52 px) sur un
  filet : l'icône au trait ou le logo du service, un titre de 14 px, son compte en `--dim` (en citron quand il t'attend), à
  droite ce qui mène plus loin (`LinesMore` : un chevron pour une vue, une flèche pour un autre service). Dessous, des lignes
  (`Line`, 52 px, 38 px serrée) entre des filets, **une seule information forte** chacune : le titre en encre, 500 ; le reste
  en 13 px `--dim`. Survolée, une ligne prend `--surface` 10 px au-delà de ses mots, à gauche et à droite. Une carte
  (`surface`, filet, `--radius-card`) ne reste que pour ce qu'on remplit (un formulaire, un code à copier) ou ce qu'on
  décide. Un tableau (Routines, Machines, Journal) a ses noms de colonnes en 13 px `--dim` au-dessus du même filet.
- **Un champ de recherche, un interrupteur** (`SearchField`, `Toggle`, `Lines.tsx`) : le même partout, un filet
  `--line-strong` qui passe à l'accent quand on y écrit, Échap le vide ; l'interrupteur fait 30 × 18 px, à l'accent allumé.
- **Les décisions qui attendent forment une liste compacte** (#2083, `DecisionList.tsx`, démos `decision-list`,
  `decision-list-narrow`, `decision-list-states`) : l'accueil d'un projet, sa page Décisions, son onglet Projet sur téléphone,
  l'agent choisi dans Agents et les tâches d'un fil. Une ligne par décision, sur une surface à filets : le titre (15 px, deux
  lignes au plus, entier en infobulle) et depuis quand ; dessous, ce qu'elle est et l'avis en quelques mots ; puis le geste
  principal en bouton avec icône et mot, deux gestes au plus en icônes (infobulle et nom accessible) et « Afficher en grand ».
  **Un seul bouton plein, celui de la première ligne** ; les autres sont teintés et se remplissent au survol. Sous 560 px de
  liste, les gestes passent sous les mots ; sous un doigt, ils font 44 px. Points des tâches d'abord (ils retiennent un agent),
  du plus ancien au plus récent, puis les propositions. **Une permission montre sa commande**, jamais l'avis à sa place ; si
  elle ne tient pas entière sur la ligne, le geste principal est « Lire la commande », qui l'ouvre en grand. Ce que montre chaque type se décide dans `deckCard.ts` (`compactRow`).
- **Une décision s'ouvre en grand** (`DecisionLarge.tsx`) : au clic sur sa ligne, une vue de 920 px sur la page (tout l'écran au
  téléphone), avec la même carte qu'À traiter (`ProposalCard`, `Waiting`, `large`), rien de replié : précédent et suivant en
  tête, les faits à droite, au pied le refus en toutes lettres à gauche et le geste principal à droite. Ce qui refuse sans
  rien envoyer (« Ne pas fusionner », « Refuser le plan ») n'existe que là. Flèches (sauf dans un champ), Tab gardé, Échap qui
  rend le focus à la ligne. Un texte commencé reste avec sa carte (`cardStore.tsx`) tant que la page vit.
- **Une carte répondue libère sa place** (#2083, `decisionDeck.ts`) : elle glisse à droite si elle accepte (Fusionner, Lancer,
  Envoyer, Fait, Répondre, Autoriser…), à gauche sinon, puis sa place se ferme et le compteur baisse, sans attendre le Core.
  Ce qui tourne se dit sur une ligne discrète (`CardRun`, « Fusion de la PR #214 »). Non faite, même après la réponse du Core,
  elle revient avec la raison et « Réessayer ». La fin du glissement est celle de ses animations (`getAnimations`), jamais un
  minuteur. Mouvement réduit : la place se libère aussitôt. Une seule règle dit la place qu'une carte tient (`awayCards`).
  Dans un chat, une carte répondue reste, avec sa décision.
- **Ce qu'un agent demande dans son chat** (`AskCard.tsx`, #2083, démos `question-chat`, `question-chat-long`,
  `question-chat-plan`) : question, plan, permission, réponse ou livraison qui n'est pas partie, un seul cadre, dans le dock
  au-dessus du champ, sur ordinateur comme au téléphone. Jamais de flou ni de voile : la conversation se lit et défile
  au-dessus. `--ask-height` au plus : ses mots défilent d'abord, ses réponses restent, un clic ou leur touche y répond.
  « Afficher en grand » ouvre la même vue que les décisions, où les touches du chat se taisent. Répondue, elle part aussitôt,
  reste partie tant que le Core ne l'a pas retirée, et revient avec la raison et le texte écrit si l'envoi échoue.
  Elle ne passe jamais sous l'en-tête : sa hauteur est bornée par la place libre entre l'en-tête et le champ (`--dock-room`,
  `dock.ts`), clavier de l'app iOS déduit. Quand cette place est petite (`askFits`), elle tient sur une ligne : ce qu'elle
  est, son geste principal, « Afficher en grand » ; une commande trop longue pour s'y lire s'ouvre en grand avant d'être
  autorisée, un texte commencé dans la carte y continue. Au téléphone, une tâche qui attend une décision s'ouvre sans clavier.
- **À traiter montre la carte choisie** (`DecisionDeck.tsx`, #2015), posée sur la page. Une carte qui arrive y passe du flou au
  net. Elle prend sa hauteur et tout le panneau défile (#1939) : son milieu ne défile pas seul, ses boutons, avec les pouces et
  Plus tard à leur droite, collent au bas de l'écran tant qu'elle le dépasse, en large comme sur téléphone.
- **Un changement se lit Avant → Après** (#1939) : au-delà de 4 lignes ou 280 caractères, une valeur est repliée sous
  un fondu, « Voir tout » l'ouvre ; de deux textes longs, seules les lignes qui changent s'affichent (une ligne de
  contexte autour, « … » pour le reste), barrées avant et en gras après, le contexte en `--dim` (`changeValue.ts`).
- **Pas de phrase là où un point suffit.** Un état vivant est un point de 6 px ;
  l'heure vient au survol, sauf sous une réponse du compagnon : Écouter, Copier et l'heure s'y voient toujours.

## Le cadre commun

Ce qui fait qu'un écran a l'air fini tient à quatre règles, les mêmes partout :

- **Une échelle de texte en pixels entiers.** 11 px (étiquettes, méta en mono), 12 px (méta, secondaire), 13 px (le
  texte), 14 et 15 px (titres de ligne, titre d'une vue), puis 16, 18, 20, 22 (le titre d'un détail), 24 (une page des Réglages) et 28 px (le salut de l'Accueil, le titre d'une vue au téléphone) pour les titres. Jamais de demi-pixel
  (12,5 px), ni 9, 17, 19, 21 ou 26 px pour du texte (une icône garde sa taille) ; 10 px reste aux pastilles de
  compte et aux glyphes d'état. Trois graisses : 400, 500, 600 (ni 550, ni 650, ni 700). `node tests/precheck.ts` refuse
  les deux (« Type scale »).
- **Les Premiers pas ont leurs grands titres** (#2100, `FirstStart.css`, `docs/mockups/premier-demarrage-usage.html`) : 48 à
  76 px (« Bienvenue dans omac »), 40 px (la phrase de gauche ; 32 px au téléphone et dans une fenêtre basse), 28 px (une réponse),
  68 et 112 px (les chiffres du premier tri), 34 px (le code GitHub), 36 px (le téléphone relié). Ces tailles, leur interlettrage et leur interlignage
  sont des variables `--fs-*` posées sur `.fs-app` : réservées à cet écran, elles ne servent nulle part ailleurs.
- **Interlettrage et interlignage en variables.** Deux interlettrages : `--label-tracking` pour un code à recopier ou
  une valeur masquée, `--tracking-tight` pour un titre de 18 px et plus ; ailleurs, aucun. Trois interlignages : `--leading-title`
  (1,3), `--leading-text` (1,45), `--leading-long` (1,55, une lecture longue) ; `1` reste pour une ligne seule.
- **Le mono pour le code, les branches et les touches.** Les états, les lieux et les dates s'écrivent en texte
  (`--meta`) ; un nombre qui change (compteur, durée, heure, pourcentage) a `font-variant-numeric: tabular-nums`.
  `node tests/precheck.ts` refuse un interlettrage ou un interlignage écrit en nombre.
- **Une marge, 20 px** (`--gutter`, 16 px, au téléphone). Sur grand écran, le contenu de chaque vue commence à 20 px du filet de la
  navigation ou du panneau (`.ld-bar`), et son titre, ses cartes et ses lignes tombent sur cette même verticale. Une vue part de la
  gauche ; seule une colonne de lecture ou de réglages (640 à 700 px : un détail, les Réglages, la Santé, l'Usage) se centre.
- **Une barre de vue, `.view-bar` (`--bar`, 52 px).** Le nom de la vue en 15 px à la marge, ses filtres ou son switch
  après lui, ses actions à droite, sur un filet. Le Dashboard, le Journal, Machines, Agents, le Backlog, À lire,
  À traiter, les Réglages, la page d'un projet et celle des Projets ont cette même bande, une seule par vue ; sur téléphone
  elle redevient une ligne de la page.
- **Deux contrôles pour choisir, pas plus.** Le switch (`<Segmented>`, le choix sur un aplat) change de vue : celui d’un fil (Conversation / Tâches), qui garde un fond.
  Les onglets soulignés (`<Tabs>`) filtrent la même vue : l'Historique d'Agents, les sources du Journal, les types d'À
  traiter ; dans une barre de vue, ils descendent jusqu'à son filet. Jamais de pilules pour l'un ou
  l'autre.
- **Du relief sur ce qui reste une carte** (une décision, un formulaire, un menu). `--outline-card` est son bord : son filet, une lumière le long de son
  haut et une courte ombre dessous. Une surface posée sur le `pane` le prend ; une ligne d'un tableau, non.
- **Des coins pris aux variables.** Un bouton, un champ, une ligne survolée et un encadré ont `--radius` (6 px) ; une
  vignette, un switch ou un bouton de carte `--radius-switch`, une ligne de liste `--radius-row`, une carte `--radius-card`. Aucun `border-radius` en pixels hors de `:root`
  (seuls 0, 50 % et `inherit` s'écrivent) : `node tests/precheck.ts` le refuse.
- **Des espacements sur la grille.** Un `padding` prend un `--space-*` (2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32) ; seul un
  retrait qui aligne un texte après une icône (22, 28, 34 px…) ou un `calc()` s'écrit. Un bouton a la hauteur `--control`
  (32 px), 28 px dans un switch ; une ligne de liste `--row` (32 px, compacte) ou `--row-comfy` (44 px, confortable).
- **Trois niveaux de relief.** Posé (`--outline-card`, une carte sur le `pane`), levé (`--raised`, ce qui se presse ou
  s'écrit : un bouton secondaire, un champ, l'élément choisi), flottant (`--float`, ce qui s'ouvre par-dessus). Latte a
  les siens, plus doux ; la lumière du haut d'une surface vient de ces tokens, jamais d'un filet `::after` recopié.
- **Des couleurs prises au thème.** Aucune couleur écrite dans une règle : le blanc d'une page ou d'un QR est `--paper`, le
  texte sur l'accent `--on-accent`, une ombre `rgba(var(--shade-rgb), …)`, un reflet `rgba(var(--shine-rgb), …)`, la
  marque d'une source `--source-*` (plus sombre en Latte). `node tests/precheck.ts` refuse un padding hors grille et une
  couleur hors de `:root`.
- **Des états dessinés une fois.** Une ligne survolée prend `--hover` sur toute sa largeur, coins `--radius`, jamais
  collée au texte. Un menu, un menu de choix et les panneaux du pied apparaissent en `--motion-pop` (120 ms) d'opacité et
  4 px. Un bouton du design system (`<Button>`) s'enfonce à `scale(.97)` quand on le presse ; une ligne dessinée en bouton garde le simple voile. Le nom d'une icône du rail et la carte d'un projet s'affichent dès l'entrée du pointeur, sans attente ni animation (#2021). Une vue qui charge montre `<Skeleton>` (des lignes grises à la hauteur des vraies), une vue vide `<EmptyState>`
  (une icône, une phrase, l'action qui la remplit) ; `<Loader>` reste pour une attente dans une boîte. Le focus clavier a
  un anneau par défaut (`--focus-outline`) sur tout bouton, lien, onglet ou élément focusable, un champ le sien
  (`--ring-focus`) ; une règle à part est une exception.
- **Des textes en clair, entiers quand il y a la place.** Un titre ou un détail se coupe sur deux ou trois lignes plutôt
  qu'en « … » dans une carte large ; ce qui reste coupé porte son texte entier en infobulle (`title`). Un seul
  séparateur, « · » (le point médian de Satoshi est remplacé par celui d'Inter, `unicode-range`). Une date se lit courte
  (« 18 oct. »), une heure du jour « 17:28 », jamais en ISO. Un identifiant (`prim_agent_prompt`, `took 1.0 s`) se dit
  en mots de l'interface (`journalWords.ts`, `KIND_WORDS` du Journal).
- **Les petits détails.** Une icône fait 14, 16 ou 18 px, d'un trait de 1,8 (`node tests/precheck.ts` refuse une autre
  taille ; seules les poignées gardent un trait épais pour leurs points). Une pastille sous un titre aligne son texte, pas son
  bord, sur le titre. Trois badges de compte : citron plein (t'attend), indigo plein (non lu), chiffre mono gris sans fond
  (un simple compte). Les barres de défilement sont fines partout ; la sélection est à l'accent ; le curseur est la
  flèche sur ce qui ne se clique pas. ⌘K (Ctrl K) ouvre la palette de commandes (`CommandPalette.tsx` : les vues et les
  onglets des Réglages), sauf sur le Backlog dont la recherche garde la touche ; son bouton au pied de la navigation dit
  le raccourci.
- **Les étapes de l'agent.** Dans le chat du compagnon, un fil ou une tâche, ce que fait l'agent s'écrit dans la
  conversation, là où il le fait (`AgentSteps`, #2053, `docs/mockups/loader-etapes.html`) : une ligne de 28 px par geste, en
  14 px, à la première personne (« Je lis Home.tsx », « Je lance les tests »), sur la marge de ses mots. L'étape en cours
  porte la matrice de sa famille d'outils (16 px), et une lueur de sa couleur traverse ses mots (de l'encre pour un outil
  sans famille) ; au-delà de 5 s, son temps s'affiche. Finie, elle devient un point de sa couleur, plus pâle, avec sa durée ;
  la suivante arrive dessous en glissant. Un échec garde une croix `--bad`, un appel interrompu un point creux.
  Dès que l'agent parle, qu'un appel laisse une carte ou que le tour finit, le groupe se replie en 450 ms sur une ligne de
  26 px : un point par étape (les huit dernières), « 3 étapes · 5 s », les échecs. Un clic la rouvre. Quatre étapes au plus
  restent visibles pendant le travail, celles en cours d'abord ; les autres se comptent au-dessus (« 12 étapes plus tôt »),
  et la hauteur ne bouge plus. « Je réfléchis » avant une réponse et l'attente d'un travail en arrière-plan passent
  sans être comptés. Les groupes viennent du transcript (`stepGroups`, `steps.ts`) : les mêmes après un rechargement.
  La matrice (`ToolMatrix`, `toolMatrix.ts`) est un disque de 37 points sur une grille de 7 × 7, qui luisent : un mouvement
  et une couleur par famille, pris au thème : Réfléchit (orbites, `--warn`), Cherche (un point qui erre avec sa traîne :
  Grep, Glob, une recherche web, `--project-7`), Lit (une colonne qui balaie, `--accent`), Lance (des chevrons qui filent
  vers la droite, `--project-6`), Écrit (trois points qui sautent, `--project-5`), Délègue (une onde depuis le centre,
  `--project-11`), un autre outil (des étincelles, `--secondary`), Attend (un souffle lent, `--warn`), Fini (un ✓ tracé,
  `--good`), Échec (un ✗ après un flash, `--bad`). Dans l'onglet Commandes, un outil fini se tient en ✓, un outil en échec en
  ✗. Un lecteur d'écran annonce l'étape en cours si elle dure 0,7 s, et elle seule ; sous mouvement réduit, rien ne bouge.
- **Le texte de l'agent s'écrit.** Reçu par morceaux ou d'un bloc, il s'écrit mot à mot, chaque mot en fondu (`WrittenText`,
  `streaming.ts`, #2053) : 180 ms pour un petit morceau, 1,5 s au plus pour une longue réponse. Un tableau vient par
  lignes entières, un lien ou un passage en gras complet : rien ne change de forme ni de hauteur une fois écrit.
  L'historique, un fil qu'on ouvre, un onglet caché et le mouvement réduit montrent le texte d'un coup.
- **Le doigt n'est pas une souris.** Un `:hover` qui change l'élément survolé (fond, couleur, ombre) s'écrit dans
  `@media (hover: hover) and (pointer: fine)` : sans elle, iOS le laisse collé après un tap. Seul un survol qui révèle un
  contrôle (la croix d'une pastille, le chevron d'une ligne) reste libre, pour qu'un tap le montre. Un champ fait 16 px
  sous un doigt (`pointer: coarse`), sinon iOS zoome dans la page ; la page ne bloque jamais le zoom (`maximum-scale`).
- **Des durées prises aux variables.** Une transition dure `--motion-fast`, `--motion` ou `--motion-slow`, avec
  `--ease-out` ; jamais `.15s` écrit en dur (seul un délai de `0s` s'écrit). `node tests/precheck.ts` le refuse.

## La mise en page

- **Grand écran :** pas d'en-tête, comme sur téléphone. Trois surfaces se touchent, séparées par un filet, sans marge ni
  feuille arrondie (#2011, `docs/mockups/cockpit-iso.html`) : le rail (`ground`), le **panneau** de ce qui y est ouvert
  (`panel`, voir « Le panneau ») et la page (`pane`). Le rail (`Rail.tsx`, `#side-col`, `--side-rail`, 62 px) : en haut le
  logo omac, puis les vues en icônes au trait (Accueil, Agents, Mes tâches, À traiter avec son nombre sur citron, À lire avec celui des
  non lus ; la vue ouverte sur un voile d'encre ; le Backlog par Ctrl K), un court filet, les projets en tuiles de 32 px (`ProjectIcon`, voir « Icône d'un projet ») : tous les épinglés d'abord
  (#1934, dans l'ordre où ils l'ont été, sans marque : être en tête suffit, #2021), complétés jusqu'à 4 par les derniers
  ouverts ; le projet ouvert s'ajoute sans chasser un épinglé. Sur un écran peu haut, seules les tuiles défilent. Le projet ouvert (sa page, ou une de ses tâches) est plein, un repère de 3 px à l'encre au bord gauche. Une
  grille « Tous les projets » ouvre le **sélecteur de projet** à côté du rail, à sa hauteur (#2021), allumée tant qu'il est ouvert ou sur la page Projets. On épingle depuis la carte
  d'une tuile, un clic droit sur elle, une ligne de la page Projets ou la page du projet ; les épingles
  sont au Core, par workspace (`/api/pins`, `projectPins.ts`), les mêmes sur chaque appareil. Le survol d'une tuile de projet ouvre aussitôt
  sa carte de 320 px à 8 px du rail, alignée sur la tuile : l'état de son compagnon, « En cours · N » et
  jusqu'à 4 tâches (t'attend, puis au travail, puis PR prête ; « + N autres » au-delà), « Ouvrir l'accueil du
  projet → » au pied ; elle se ferme 150 ms après la sortie de la tuile et de la carte (`.pjpop` de la maquette). Chaque entrée dit son nom et sa
  précision dans une bulle au bord du rail + 8 px, une pointe vers le rail, aussitôt elle aussi. Après les projets, au même espace, l'anneau du quota du pool à plat (`QuotaDock` : survolé, sa bulle ; cliqué ou focalisé au clavier,
  sa carte ; caché, sa place gardée, tant que le pied du panneau dit l'usage), la recherche, la cloche des opérations (cliquée, son panneau s'ouvre à côté), ⋯ (le panneau Système, un point
  quand quelque chose est à voir) et les Réglages ; tout en bas, l'avatar du workspace
  (carré de 32 px, rayon 9, cerclé d'accent). Seul le Backlog a une
  recherche, dans sa barre d'actions (⌘K y va) ; ses mots s'effacent quand on quitte la vue.
- **Le panneau** (`SidePanel.tsx`, #2010) : 300 px à côté du rail, sur grand écran seulement. Il montre ce qui est ouvert,
  et sa ligne allumée suit l'adresse (`panelOf`, `route.ts`) ; une page qui n'a rien à lister n'en a pas et prend toute la
  largeur (Accueil, Backlog, Projets) : passer par elle ne change pas le repli des autres. **Système** (`System.tsx`, #2022), derrière le ⋯ du rail : Santé (`/machines?item=system:health`), Usage des
  agents, Machines, Journal, Activité, chacun une page à côté, et Actualiser dans sa tête. Une vue y **déplace** sa liste ou ses filtres par
  `PanelContent` (un portail : son état et ses données restent à elle), jamais la même liste deux fois à l'écran : les
  états, De côté, Boucles, Historique, les machines et les projets dans Agents, les filtres, les projets et « Plus tard » dans À traiter (leurs listes sont sur la page), la recherche et les dossiers d'À lire, les rubriques des Réglages,
  les sources du Journal (sous les entrées du Système). Un projet y a, de haut en bas : son nom, qui ouvre le **sélecteur de projet**, et son épingle ;
  « Nouvelle tâche » (l'écran « Lancer un agent », ce projet choisi), seul élément levé, là même sans compagnon, allumé (`hover`) tant que cet écran est ouvert ; Décisions, son compte sur citron léger ; puis trois groupes
  repliables. Fils (`ThreadTree.tsx`) : l'icône de message à la couleur de l'état, l'âge ; un fil demandé par un autre
  projet est en léger retrait ; le brief qu'omac envoie au compagnon n'y est pas, sauf si tu y as écrit, s'il a lancé quelque chose ou t'attend ; « Nouveau fil » (touche N), un + à droite du titre, là même sans fil ou replié, sur un voile d'encre tant que le fil s'écrit. Sous chaque
  fil, ses tâches en cours (#2029), en retrait et reliées par un trait fin (`--line-strong`) : un point de 6 px à la couleur
  de l'état (accent au travail, vert PR prête, citron quand elle t'attend, rouge en échec), le numéro en gris, le titre coupé, la durée ; 32 px, une liste imbriquée au
  nom du fil. Hors fil : les tâches qu'aucun fil listé n'a lancées et les sessions libres (« Libre » à la place du
  numéro), absent quand il est vide. Une tâche se glisse sur un fil (#2040, `TaskDrag.tsx`,
  `docs/mockups/fil-pilote.html`) dès 5 px : une étiquette suit le pointeur (`hover`, `--float`), sa ligne et ce qui n'est pas
  une cible s'estompent, le fil visé prend un contour d'accent de 1,5 px, un voile `accent-tint` et « Confier » à la place de son âge ;
  la ligne de titre « Fils » (« Créer et confier ») en fait un nouveau et reste en vue, collée en haut du panneau s'il défile ; « Hors fil » vide paraît le temps du geste ; posée, sa ligne luit une seconde. Tout est posé en attributs `data-*`, sans
  nouveau rendu du panneau. Son ⋯ prend la place de la durée au survol et au focus, il est toujours là sans survol ; au
  téléphone, son menu est une feuille au bas de l'écran, sur un voile, lignes de 46 px. Dans le fil, une ligne grise de
  13 px fermée par un filet le dit (`PilotLine.tsx`). Projet : ses pages, leur compte. Au doigt, toute ligne du panneau fait 40 px au moins. Une ligne (`PanelRow`, 35 px) : une icône au trait, un nom coupé sur une ligne (entier
  dans son infobulle), un compte discret ; ce qui est ouvert est sur un voile d'encre à 8 %, lisible sur les thèmes
  clairs aussi. Son bouton le replie (`--motion-slow`, son contenu garde sa largeur, immobile si le mouvement est réduit) et
  la barre de la page garde celui qui le rouvre (`PanelToggle`) ; le repli est retenu sur l'appareil, et une entrée du rail le
  rouvre. À son pied, l'usage de la semaine et son anneau, la carte du pool au clic. Sous 900 px, rien de tout cela : le
  tiroir et le menu ☰.
- **Un fil ouvert** (#2033, `ThreadBar.tsx`, `ThreadTasks.tsx`, `docs/mockups/cockpit-iso-vues.html`) : une seule barre,
  celle de la page. À droite du titre : le switch Conversation / Tâches et son nombre, une pastille d'état et une seule
  (son détail en infobulle), l'écoute en icône de 32 px, allumée sur `accent-tint`, et ⋯ dont le menu flotte. Au téléphone,
  le switch passe dessous, sur toute la largeur, et les icônes ont 44 px de haut. En Tâches, chaque carte a exactement les
  bords du champ, sans barre de défilement qui la décale : l'état à sa couleur et la durée, le numéro en gris et le titre
  en 16 px (un bouton, chevron), puis une question ou un verdict sur deux lignes et ses boutons de 34 px (44 au doigt), ou
  la progression en segments (`quoted` fait, `accent` en cours, `hover` à venir), l'étape et la commande en mono. Une
  réponse courte est un bouton ; dès qu'une réponse dit ce qu'elle entraîne, toutes gardent leurs lignes (`ChoiceList`).
  Rien ne bouge d'une vue à l'autre.
- **Sélecteur de projet** (`ProjectPicker.tsx`, #2011) : le nom et un double chevron ouvrent un menu à la largeur du
  panneau : une recherche sans accents ni casse (`projectSearch.ts`), puis l'icône et le nom de chaque projet du workspace,
  les épinglés d'abord, une coche sur l'ouvert. Le focus reste dans le champ : les flèches parcourent, Entrée ouvre, Échap
  rend le focus au nom. En pied, « Tous les projets » mène à leur page (ajouter, cloner, créer) ; les flèches y vont aussi. La grille
  du rail ouvre le même menu, à 8 px du rail, depuis toutes les vues, sans coche quand aucun projet n'est ouvert (#2021). « Aucun projet à ce nom. » si rien ne correspond. Au doigt, des lignes de 44 px et pas de clavier
  tant qu'on ne touche pas le champ.
- **Le nom d'un fil** (`ThreadName.tsx`, #2034) se change à sa place dans la barre de la page. Au repos, rien ne le dit ;
  au survol, un voile (`--hover`) et le curseur de texte, sans crayon ni bouton. Un clic en fait un champ, tout son texte
  sélectionné, même police, même taille, même position : le voile et le champ débordent dans les marges, rien ne bouge
  autour. Sortir ou Entrée enregistre, Échap rend l'ancien nom et n'a pas d'autre effet, le focus revient au titre ; un
  échec le rend avec un message. Le champ se nomme « Nom du fil ». Au téléphone, « Renommer » de ⋯ ouvre seul
  le champ, qui prend la place des outils de la barre le temps d'écrire ; au clavier, cette entrée existe aussi sur ordinateur.
- **La barre d'une vue :** une seule bande en haut de la vue (son nom, ses onglets, ses actions).
- **Dashboard (Activité) :** `FleetDashboard.tsx`, classes `d-*` (#1768), dessiné en lignes comme l'Accueil depuis #2022. Sa
  barre : le nom, la période en switch (1 h, Aujourd'hui, 7 jours, 30 jours), puis « en direct » et Lancer en bouton
  principal, son menu (une tâche, un agent). Le bandeau d'alerte (teinte `warn`, 44 px) seulement s'il y en a une. Quatre
  chiffres de 24 px séparés de filets : leur nom, le nombre, sa courbe de 96 × 28, la tendance sur la période d'avant (verte
  en hausse) ; T'attend en citron, toute la case lien vers À traiter. Dessous, deux colonnes de part et d'autre d'un filet (la
  droite 380 px) : Activité (barres par heure ou par jour empilées par projet à sa couleur, la valeur au survol, la colonne en
  cours luisante, légende des projets et leur total), Livré (lignes de 44 px : icône du projet, numéro, titre, « fusionnée »
  en violet, heure ; 10 puis « N de plus »), Capacité (un anneau de 34 px par compte Claude, ce qui reste sur 5 h, et
  l'allure ; une machine par ligne, sa jauge CPU, citron puis rouge quand elle se remplit, grisée hors ligne) et En direct
  (lignes compactes, pouls d'accent). Sur téléphone, la période sous la barre sur toute la largeur, les chiffres deux par deux
  sans courbe, une colonne.
- **Agents, ce qui n'est plus en vie** (#2045) : dans le panneau, sous T'attendent, Au travail et Finis, les lignes De côté et
  Boucles (seulement s'il y en a) puis Historique. Chacune prend la page dans le même dessin : la liste de 380 px, la ligne
  choisie à côté (`TowerPage.tsx`), sans tableau ni carte. L'Historique met ses filtres en onglets dans la barre. Une boucle
  ouverte est une suite de lignes sur filets : l'issue, ce qu'elle attend, son étape en étiquette ; ce qui te demande un geste
  garde sa raison et ses boutons. Au téléphone, ces entrées sont au pied de la liste, et la page a un retour « Agents ».
- **Une liste de tâches ou d'issues** (`.rows` : le Backlog, les listes du téléphone) range ses cartes en lignes sur filets,
  titre puis état ; le projet est celui de la colonne ou du groupe.
- **À lire** (`Mailbox.tsx`, #1088, #1760, #2022) : la liste et la ligne choisie d'À traiter et des Agents. Le panneau garde la
  recherche et les dossiers (Journal, Gardé pour info, Ignoré) ; la barre dit les non-lus et « Tout archiver ». La liste par
  jour. Le message ouvert : ses gestes en tête (boutons sans fond), son titre de 22 px, son expéditeur sous un filet, les
  envois plus tôt repliés, son texte à 15 px, les cartes qu'il a créées en une ligne vers À traiter, et la réponse collée au
  pied, d'une ligne tant qu'on n'y écrit pas. Sur téléphone, la recherche et les dossiers au-dessus de la liste ; la ligne
  ouverte la remplace, avec un retour en haut.
- **Accueil** (`Home.tsx`, #1866, #2022) : la date en 13 px, le salut en 28 px, quatre chiffres de 24 px séparés de filets (À
  traiter seul en citron), qui mènent à leur partie. Pas de panneau : la page prend toute la largeur (#2044). Au travail, une ligne entre deux filets,
  toujours là : chaque tâche est un bouton de 36 px qui l'ouvre, « Agents » au bout ouvre leur vue ; les tâches passent à la
  ligne quand elles ne tiennent pas et, sous 720 px, s'empilent dessous en cibles de 44 px. Puis quatre listes en deux
  colonnes de part et d'autre d'un filet : À traiter, Agenda (une frise de 26 px de 8 h à 23 h, le trait d'encre dit
  maintenant ; le prochain rendez-vous, puis des lignes à la barre de couleur de leur projet), Mails du jour, Mes tâches (les
  retards d'abord, repliés au-delà de trois). Agenda et Gmail portent leur logo en couleur, une tâche d'Asana le sien.
- **Mes tâches** (`MyTasks.tsx`, #2109) : les lignes d'« À faire » dans une colonne de 820 px, leur projet sous le titre, précédé du logo
  d'Asana (13 px) quand elles en viennent. Le citron ne va qu'à ce qui t'attend, « Fermer » compris. Au téléphone, le champ
  est en bas et le projet n'y garde que son icône.
- **À faire, Artefacts, Fichiers, Dépôts, Routines** (`ProjectTabs.tsx`) : une bande d'outils de 60 px (les types et leur compte, la
  recherche au bout ; ou une phrase), l'action de la page dans sa barre (`PageActions`). Les artefacts en grille de vignettes
  de 138 px, le dessin de leur type ; les autres en lignes. Une routine s'ouvre sous sa ligne.
- **Machines** (`Machines.tsx`) : le tableau (un point d'état, la machine, ses agents « 3 / 8 », CPU, mémoire et disque en
  mots sur une barre de 3 px, son omac), la mémoire du serveur par espace, et la machine choisie à droite, 368 px derrière un
  filet : ses trois chiffres, ses agents, ses réglages en lignes, ses plugins, sa version.
- **Tâche ouverte :** sur grand écran, elle prend le centre du `pane` à la place de la vue, sa colonne Contexte
  (`TaskContext`, 408 px, dès 1100 px, réglable) à droite sur toute la hauteur (#2027, `docs/mockups/cockpit-iso-vues.html`,
  « Tâche »). Son onglet **Suivi** : « Étape 3 sur 7 » à l'accent sur le titre de l'étape en cours (18 px), une barre d'un
  segment par étape (fait en `secondary`, en cours à l'accent), puis une ligne par étape (✓ vert, point à l'accent, point
  gris), sa durée au bout (`AgentTrail`) ; **Livraison** (`TaskFlow`) et **Où elle tourne**, des lignes `KeyLine` de 42 px
  sous un `LinesHead` : le nom en `dim`, la valeur à droite, sa couleur pour son état. Au pied, un seul bouton principal,
  la prochaine étape du travail, « Ouvrir le front » à côté, et un menu ⋯. Pas de barre
  au-dessus de la conversation : le titre et l'état sont dans la liste des Agents, les actions de la tâche dans un ⋯
  (« Actions de la tâche », `TaskMenu`) au bout des onglets du Contexte, avant ⤢ ; sa prochaine étape quand ce n'est
  pas une livraison (Merger, Nettoyer, un job en cours) prend la place du bouton du pied, l'étape de la livraison
  passant en tête de son ⋯. Plus étroit (900 à 1099 px), où le Contexte est un tiroir, une barre d'une ligne (52 px) : le
  titre tronqué sur une ligne et son état, puis l'action principale et les boutons qui tiennent ; les autres passent
  en tête du menu ⋯. Pas d'onglets des tâches ouvertes : la vue Agents liste chaque conversation, ce qui t'attend
  d'abord. Chaque région est une boîte bornée de filets : la navigation (son filet est le seul à gauche), la
  conversation et le Contexte ; la première étiquette du Contexte est centrée sur la ligne du
  titre. La barre de titre, quand il y en a une, est en verre (le `pane` à 45 % et un flou) : la conversation défile dessous.
- **Agents :** la liste et l'agent choisi (« Une liste et ce qu'on y a choisi », plus haut). Une conversation ouverte ne partage qu'un filet avec sa liste ; le + est le bouton
  principal, rond. La ligne ouverte a le gris d'un onglet ouvert (`surface-alt`) sous le bord des boîtes du chat : son filet, et l'anneau de 1 px
  éclairé par le haut qui s'efface vers le bas (`.tools::after`), pas de fond ni de contour indigo.
  Son visage ne porte aucune lumière sur son cadre : c'est la pastille dans son coin qui dit l'état (`BotAvatar`).
  Lancer un agent, « Nouvelle tâche » (`NewAgent.tsx`, #2116, `docs/mockups/nouvelle-tache.html`), a la barre des pages
  du projet (« Projet / Nouvelle tâche »), puis, centrés, un titre de 18 px, une phrase et un champ à l'aspect et à la largeur
  de celui des fils (`--raised`, Envoyer rond, sa flèche vers le haut). À son pied, sur une ligne (sur plusieurs quand la place manque, au téléphone surtout), une puce calme de 13 px
  par choix : le projet s'il n'est pas fixé, le métier, le modèle, le compte et son usage, la machine ; ce qui ne se choisit
  pas n'a pas de chevron. Derrière, le ciel des fils au travail (une seule grille de 28 px, `constellation.ts`, un peu plus
  marquée ici) : y brillent, en points ronds de 6 px au halo discret posés sur la grille, les seuls agents au travail
  (accent) ou qui t'attendent (citron) ; il s'efface autour du titre et du champ, immobile sous `prefers-reduced-motion`.
- **Le chat :** une colonne de lecture (`--chat-width`, 760 px) centrée dans son panneau, la question et le champ
  sur la même largeur, et la même marge quand le panneau est plus étroit (`--chat-edge` : 28 px, 16 px réduit, flottant ou au téléphone) ; les mots de l'agent sans bulle, sur toute la colonne ; les tiens seuls dans une bulle grise
  (`--bubble-you`, un voile d'encre) ; sur grand écran le champ est un cadre arrondi (`--radius-card`), une surface levée
  (`--raised`), la même au focus, le texte en haut, le trombone et Envoyer (rond, comme Stop) dans ses coins ; sur
  téléphone il tient sur une ligne, et passe à deux rangées quand le clavier s'ouvre pour lui, 8 px au-dessus du clavier.
  La conversation passe derrière les réponses rapides et s'y dissout (`ChatDock`, #2054) : une seule bande floue, de hauteur
  fixe, de plus en plus couverte par le fond de la page (`--chat-back`), entière au niveau du champ ; ni trait ni coupe. Son
  dernier message se pose au-dessus. Les réponses rapides ont un fond plein. Démos `/demo#chat-dock`, `-way` et `-fade`.
  Pendant que l'agent travaille, un Stop se pose à côté d'Envoyer : le même rond, la même taille d'icône, en encre claire (`quoted`).
  Un fil du compagnon et une tâche utilisent les mêmes messages (`Row`), sans colonne d’avatars, et les mêmes
  étapes (`AgentSteps`).
  Sur téléphone, les titres de la liste des fils occupent jusqu’à deux lignes. Un fil s’ouvre
  tout de suite en place, sur ordinateur comme au téléphone, sans glissement, fondu ni flou (#2023).
  Chaque tour se clôt sur la carte « Fichiers modifiés (N) +a / −r »
  (`TurnFiles`), compacte et repliée de même, avec « Voir le diff » ; ouverte, un arbre par dossier, chaque ligne
  avec ses lignes ajoutées et retirées, et « Tout replier » ; un tour sans fichier n'en a pas.
- **Tableaux à filets :** une liste dense qui se lit en colonnes (le Journal) est un tableau, pas une pile de cartes :
  une ligne par élément, séparée par le filet `line`, l'heure en mono à chiffres fixes, l'en-tête en étiquettes de
  section ; une ligne survolée ou ouverte prend un voile d'encre (2,5 %). Sur téléphone, la ligne passe sur deux lignes.
- **Étiquettes de section :** en mots, 13 px, `--dim` (`--label`), au-dessus de
  ce qu'elles rangent, jamais en capitales, un compte ou une précision à leur droite.
- **Téléphone :** une gouttière de 16 px partagée par les cartes et le chat. Le bouton Menu de la barre
  du bas ou un glissement vers la droite ouvre la navigation (`#nav-drawer`). La vue reste en place sous un
  voile qui la floute progressivement (12 px). Le menu et ses libellés suivent le doigt dès le début
  du geste. Au toucher, le menu s’ouvre à vitesse constante en 250 ms (`--motion-slow`). Au retour, le voile disparaît et la vue redevient nette.
  Le pied du menu réunit le quota et les actions de la barre du haut. Le lien coupé se dit en pilule
  en haut (`#link-pill`). Une carte
  ouverte glisse par-dessus la liste et se ferme d'un swipe vers la droite ; le
  champ prend le focus quand elle s'ouvre.
- **Rythme :** 8 px entre les cartes, 14 px entre les lignes du chat, 12 × 14 px
  dans une carte, des contrôles de 32 px (36 au doigt).
- **Contour :** une carte porte `--outline-card`, le filet `--line` qui sépare les
  colonnes du board ; l'anneau `--ring-picked` le remplace quand elle est choisie.
- **Mouvement :** court et amorti (`--ease-out`) : `--motion-fast` pour le
  survol et les couleurs, `--motion` pour les lignes qui entrent,
  `--motion-slow` pour les marques et les panneaux. Les boutons s'enfoncent à
  97 % ; les cartes jamais : une carte survolée s'affiche comme choisie et ses
  détails montent.
- **Annonces** (`toast`, `Toast.tsx`, #2112, `docs/mockups/annonces.html`, démo `toast`) : en bas à droite à 16 px des bords,
  ou 10 px au-dessus du champ ou des boutons qu'elles couvriraient (`data-foot`) ; en haut au centre au téléphone. À la taille
  de leurs mots, 44 px de haut au moins et 420 de large au plus, sur `--surface-high` et `--float`. Une icône dans un anneau
  qui se vide avec le temps (`--good-text`, `--bad-text` pour un échec, plein puisqu'il reste), les mots, la raison d'un échec
  dessous en `--dim`, puis l'action en lien `--accent-text`, la seconde avant elle en `--secondary`. Trois au plus, empilées
  vers le haut, les bords de celles de derrière seuls visibles ; survol ou focus les déplie. Immobiles si le mouvement est réduit.
- **Texte streamé :** chaque mot qu'un agent écrit apparaît en fondu d'opacité de 450 ms (`FADE_MS`), sans flou ; le
  texte déjà là quand la conversation s'ouvre apparaît d'un coup, et tout d'un coup si le mouvement est réduit.
- **Icônes :** traits fins sur une grille de 24, `currentColor`, épaisseur 1.8
  (2.2 pour envoyer et retour), dans `packages/cockpit/web/src/icons.tsx` (`Glyph`). Le rail et le panneau n'ont que le trait,
  aux formes de Lucide. Pas d'emoji
  dans l'interface, ni de caractère qui fait l'icône (▾ ▸ ⌄ › ⋮⋮ ✓ ! dans une marque) : un dépli est `Chevron`
  (à droite replié, en bas ouvert, il pivote), une poignée `grip`, une marque `check`, `alert` ou `dash`.
- **Questions :** les réponses d'une question (le menu de l'agent, les options de son rapport, celles d'un élément de
  lot) sont une liste `ChoiceList` : une ligne par réponse sous sa lettre (A, B, C…), la même sur l'accueil d'un projet, dans À
  traiter, dans le chat du compagnon et dans celui de la tâche (#2028). Le choix en gras, ce qu'il entraîne dessous en
  texte second, repliés sur plusieurs lignes, jamais coupés ; toutes les réponses se voient. `answerRows`
  (`answerOption.ts`) les tire de l'option « Choix court (recommandé) : ce que ça entraîne ». Une seule est mise en avant :
  celle de l'avis du compagnon, sinon celle que l'agent recommande, sinon aucune ; elle vient en premier, sa lettre
  remplie de l'accent, « Recommandé » dit une fois. Toute la ligne se clique ; choisie, elle respire pendant l'envoi,
  et l'agent reçoit l'option entière. Dans le chat de la tâche, la lettre ou le chiffre de la ligne la choisit au
  clavier (« A–C ou 1–3 pour répondre »).
- **Relief :** ce qui est ouvert dans une rangée de choix (la vue de la navigation, l'onglet ouvert)
  est levé (`--raised`), le reflet clair en haut des boutons indigo en plus doux. Un bouton principal pas encore prêt
  est gris calme (`hover`, encre `dim`), pas un indigo délavé.
- **Onglets du panneau d'une tâche :** des noms (`<Tabs>`, 48 px, 14 px), celui qui est ouvert souligné, son compte ou le
  point de son état à côté. Trop nombreux, la rangée défile sans barre et garde l'onglet ouvert en vue. À droite, hors du
  défilement : la cloche « Me prévenir » (à l'accent tant qu'une veille est active), ⋯, ⤢ (tout onglet sur toute la tâche,
  le chat caché ; ⤡ ou Échap le rend) et × en feuille. Les autres onglets ont les mêmes lignes : un fichier du Diff, une
  commande (40 px, mono, rouge en échec), un événement à cocher ; les captures sont une grille de vignettes de 112 px.
- **Barre d'une tâche :** quand elle se resserre (requête de conteneur, 720 px), le front ne garde que son point et son
  chevron ; le titre a au moins 180 px, entier en infobulle.
- **Le rail :** toujours 62 px, des icônes seules ; le panneau et la vue se posent à côté (`--side-col`). L'entrée ouverte est
  sur un voile d'encre, le projet ouvert plein. Survolée ou focalisée, une entrée dit son nom dans
  une bulle à sa droite (`.rail-tip`, fixe pour que la colonne ne la coupe pas), sans attente ni animation. Le compte d'une vue est un point
  dans le coin de son icône, son nombre dans la bulle. Ses entrées et ses petits boutons ont des angles serrés
  (`--radius-tag`, 4 px).
- **Réglages** (`Settings.tsx`, #1765, #2022) : le panneau garde la recherche, les groupes et les sections du groupe ouvert,
  puis Design system et Changelog. La page est une colonne de 700 px au centre : le groupe (24 px) et sa phrase, puis chaque
  section, son titre de 15 px et son bouton sur un filet `--line-strong`, sa phrase dessous, et ses réglages en lignes de
  62 px entre des filets : le nom et une aide de 13 px à gauche, le contrôle à droite (liste, champ, switch, interrupteur,
  tous de 34 px au filet) ; une longue liste sous son nom (`stack`) ; les rares sous « Avancé · N réglages ». Les thèmes sont
  des tuiles de 42 px. Les réglages d'un projet et la liste du téléphone suivent le même dessin. Aucun nom de variable
  `OMAC_*` dans le texte visible : il reste dans l'info-bulle.
- **Pied de la navigation :** le rond du quota, puis les icônes dessous, grises ; l'usage ou la santé qui demandent
  un regard le disent par un point citron ou rouge dans leur coin, pas en colorant l'icône.
  Le panneau des opérations s'ouvre à droite du rail, son bas au niveau du bas de l'icône (`--foot-panel-bottom`). La Santé et
  l'Usage des agents (`/quota`, `QuotaView`) sont des pages du Système : une colonne de 700 px, chaque mesure une ligne et sa
  barre. Au téléphone, leurs panneaux s'ouvrent encore du pied du menu ; celui de l'usage s'arrête à la dernière limite du
  compte (le weekly), puis « Voir en détails » ouvre la page.
- **Sélecteurs :** un switch (`.seg`, `<Segmented>`) aligne ses mots en `--dim`, sans plateau ; ce qui est choisi est en encre sur
  un aplat (`surface-alt`), son compte en 12 px à côté ; les sources du Journal sont des onglets (`<Tabs>`) ; pas de pilules bordées. Dans une ligne du Journal, la source est en mots discrets au bout de la ligne, seule l'anomalie en rouge.
- **Action principale d'une vue :** la création (Nouvelle issue, Nouveau projet) porte un + ; Nouveau projet est le
  bouton principal de sa page. Une liste vide le dit au centre de sa colonne, à voix basse.
- **Icône d'un projet** (`ProjectIcon.tsx`, #2011) : la même partout, une des 30 de `projectIcons.ts` (Lucide, licence à
  côté de `projectIconPaths.tsx`), au trait de 1,75, dans la couleur du projet (`--project-0…14`). Le Core les donne et les
  garde sous la racine du projet (`projectColors.ts`) : la première que personne n'a, inchangée par un renommage. On la
  change dans les réglages du projet, ligne « Icône » (`ProjectIconPicker`, `POST /api/project-icon`). Sur une tuile (32 px
  dans le rail, 40 dans la page Projets), le fond est sa couleur à 15 % (22 % au survol), plein quand le projet est ouvert
  (`--on-project` dessus) ; une pastille citron de 10 px en haut à droite dit seulement qu'il t'attend (`railStatus`), « au
  travail » et « calme » sont dans la carte et le nom accessible. Ailleurs (liste, menu, tête de carte), l'icône seule, de 14
  à 24 px, sans pastille : la ligne dit déjà l'état. La couleur par projet sert encore à ce qui se compte ou se superpose :
  les barres d'Activité et leur légende, l'agenda, les workspaces.
- **Avatar d'un compagnon** (`BotAvatar`) : l'icône de son projet, ou, avec Réglages › Apparence › Avatars, sa planète en
  trame de « + » (`planet.ts`, #1477), le nom du projet pour graine, sobre, qui ne tourne qu'au travail ; elle seule porte
  l'état dans le coin (accent qui respire au travail, citron quand il t'attend, `stateDot`), et passe au gris en pause. Des « + » de
  taille égale sur une grille ; la lumière se lit à leur densité (tramage ordonné Bayer 8 × 8), pas à leur taille, en
  trois tons : clair (la couleur mêlée de blanc), la couleur du projet, sombre. Le nom du projet tire, toujours le même
  pour le même nom, la surface (bandes, gaz, tempête, glace, roche), l'inclinaison et l'angle de la lumière. La trame est celle
  de la maquette : un pas de 2,05 px sous 40 px, 2,7 px sous 120 px, 4,4 px au-delà, des « + » d'environ 1,35 × 0,66
  pas, peints sur un canvas à 2x au moins, réduit sur un écran 1x plutôt qu'une trame grossie : une petite planète se
  lit comme une sphère dense et texturée. Une image est peinte une fois par planète, état, taille et pas de rotation,
  puis recopiée ; les planètes au travail à l'écran tournent sur une horloge commune de quelques images par seconde,
  aucune hors écran. Les agents sous un projet n'ont pas d'avatar à eux : une forme (● ◆ ▲ ■) colorée par leur état.
- **Focus :** ce que le clavier atteint prend un anneau d'accent à 2 px hors de lui (`:focus-visible`), jamais sous
  le pointeur ; un composant qui dessine déjà son choix (`ring-picked`) garde le sien.
- **États :** une `Pill` a toujours son fond teinté, `accent` compris (au travail, avec ses points) : toutes les
  étiquettes d'état ont la même forme. Un compte de la navigation est un petit nombre en mono sur la teinte de ce
  qu'il dit (citron t'attend, indigo non lu), ses mots dans son titre. Une colonne vide du Backlog le dit, à voix basse.
- **Les mots :** des libellés courts dans la langue de l'utilisateur, un statut
  en un ou deux mots ; les mots de l'agent ne sont jamais réécrits.

Une vue nouvelle part des composants existants (leurs démos), pas de styles
neufs.

## Typographie

Hanken Grotesk pour les mots (graisse 400, `--tracking` à −0,005 em), JetBrains Mono pour les nombres, les branches, le
code et la console, sans ligatures. Les polices sont servies par `omac serve` depuis
`packages/cockpit/serve/web/fonts/`, licences à côté : le cockpit se lit pareil partout, sans
internet. Toutes sont sous SIL OFL 1.1, sauf Satoshi, sous l'ITF Free Font License de Fontshare (`FFL-Satoshi.txt`) :
servie telle que Fontshare la distribue (`Satoshi-Variable.woff2`, ni sous-ensemble ni
conversion), jamais redistribuée hors de l'organisation : le dépôt public ne l'a pas, le jeu y prend la police du système. Réglages › Apparence
propose d'autres jeux (`FONT_SETS` de `packages/cockpit/web/src/look.ts`, un bloc
`:root[data-fonts=…]` d'`app.css` chacun) : Satoshi, Inter, Schibsted Grotesk, Atkinson
Hyperlegible, IBM Plex, Onest avec Geist Mono, Martian Mono, la mono partout,
Space Grotesk avec Inter, ou les polices du système. Les petites icônes (OMAC
Icons, `fonts/omac-icons.woff2`) sont un sous-ensemble de JetBrainsMono Nerd
Font : en ajouter une, c'est refaire le sous-ensemble avec son point de code
(`pyftsubset --no-hinting --layout-features= --flavor=woff2`).

## Thèmes

Indigo Citron est le thème par défaut (identifiant `void`, `docs/mockups/cockpit-iso.html`) : l'indigo pour le travail et
ce qui est choisi, le citron pour ce qui t'attend et pour une alerte qui n'est pas une erreur. Réglages › Apparence propose
aussi sa version claire (`indigo-light`), Tokyo Night, Catppuccin, Gruvbox, Nord, Rosé Pine et Catppuccin Latte, clair aussi
(`THEMES` de `packages/cockpit/web/src/look.ts`). Un thème n'est qu'un bloc
`:root[data-theme=…]` d'`app.css` qui redéfinit les couleurs de base, chacune
avec son `--…-rgb` pour les teintes. Le thème et les polices sont gardés dans
`omac.db` (table `look`, verbe `look` de `/api/settings`) : tous les appareils ont
les mêmes ; le navigateur en garde une copie (`omac.theme`, `omac.fonts`, et un
cookie) pour le premier rendu.

## Les tokens dans `app.css`

Tout est dans `:root` (Indigo Citron), et chaque thème (`:root[data-theme="…"]`) redéfinit
les couleurs de base ; les tokens dérivés (`--*-tint`, `--ring-*`,
`--outline-card`, `--bubble-you`) se recalculent d'eux-mêmes depuis `--*-rgb`.

| Famille | Variables |
| --- | --- |
| Fonds | `--void`, `--console`, `--ground`, `--pane` (la page), `--panel`, `--surface`, `--surface-alt` (un aplat neutre), `--surface-high` (ce qui est levé : bouton, menu ; blanc en clair), `--hover`, `--picked` |
| Lignes | `--line`, `--line-strong`, `--quiet` |
| Texte | `--ink`, `--quoted`, `--secondary`, `--dim` ; `--icon`, les icônes de la navigation au repos |
| Reflet | `--shine` (blanc) : le dégradé qui traverse « Utilise des outils… » ; coupé par `prefers-reduced-motion` |
| Teinte et états | l'aplat : `--accent`, `--good`, `--warn` (citron), `--bad`, avec ce qui s'écrit dessus (`--on-accent`, `--on-warn`, `--on-bad`, `--on-project`) ; **le texte, une icône, un filet, un point de moins de 10 px : toujours `-text`** (`--warn-text`…), plus foncé sur un thème clair ; `-tint` (14 %) ; `--accent-fill` (boutons principaux) et `--logo-fill` ; `--unread`, le point de ce qui n'est pas lu (l'accent du thème) |
| Décision | `--decision-height` : la hauteur d'une carte de décision (`clamp(340px, 58vh, 500px)`, sous 900 px ce que laissent la barre, les onglets et un titre) |
| Chat | `--chat-width` (la colonne), `--bubble-you`, `--bubble-you-ink` ; `--shell-ink` pour les commandes `!…` et leurs sorties ; le champ d'une commande Bash ou slash se teinte, sans bordure |
| Arrondis | `--radius-mark` 2 (pastille carrée, petite barre), `--radius-bar` 3, `--radius-tag` 4, `--radius` 6, `--radius-switch` 8, `--radius-tile` 8 (la tuile d'un projet), `--radius-row` 10 (une ligne de liste), `--radius-card` 12, `--radius-touch` 12 (cartes et champs sur téléphone), `--radius-dialog` 14, `--radius-bubble` 16, `--radius-pill` |
| Espacements | `--space-2` à `--space-16` (2, 4, 6, 8, 10, 12, 14, 16) : tout `padding`, `margin` ou `gap` dont chaque valeur est sur l'échelle ; les autres valeurs (20, 28…) restent écrites |
| Relief et voiles | trois niveaux : `--outline-card` (posé : une carte), `--raised` (levé : un bouton secondaire, un champ, un choix, un menu de choix ouvert), `--float` (flottant : un menu, un dialogue, un panneau, une infobulle) ; à part, `--shadow-button` (le reflet et l'ombre d'un bouton principal) et `--shadow-head` (sous l'en-tête d'une tâche) ; `--ring-picked`, `--ring-focus`, `--scrim`, `--scrim-deep` |
| Tailles | `--side-width` 232 (le tiroir), `--side-rail` 62, `--bar` 64 (52 sur téléphone), `--control` (32, `--control-touch` 36 au doigt), `--row` 32 et `--row-comfy` 44 (une ligne de liste), `--logo` 22, `--todo-mark` 16, `--dot` 6 |
| Polices | `--text` et `--display` (Hanken Grotesk), `--tracking`, `--mono` (JetBrains Mono), `--meta`, `--label` (les étiquettes de section) et `--label-tracking` (un code, une valeur masquée), `--tracking-tight`, `--leading-title`, `--leading-text`, `--leading-long` ; les jeux de Réglages › Apparence les changent (`data-fonts`) |
| Mouvement | `--motion-pop` 120 ms (un menu qui s'ouvre), `--motion-fast` 150 ms, `--motion` 200 ms, `--motion-slow` 250 ms, `--ease-out` ; `--motion-travel` 420 ms et `--ease-travel` (`cubic-bezier(.65, 0, .35, 1)`, lent aux deux bouts) pour ce qui va d'un point à un autre : la barre des checks |

## Le chemin d'un changement

1. On le dessine en démo (sur une branche) avec ces tokens et ces composants ;
   une valeur nouvelle devient un token, une variable de `:root`.
2. On le porte 1:1 : la variable dans `:root` (et les thèmes qui la changent),
   le balisage dans le front (`packages/*/web/src/`), les libellés dans les deux `i18n/*.tsv`. Les
   règles d'un composant vivent à côté de lui (`Pill.css`, `Loop.css`,
   `ShellBubble.css`, `Contract.css`, `ds/DesignSystem.css`),
   importées par son fichier, avec leurs `@media` et leurs `@keyframes` ; Vite
   les charge après `app.css`, qui garde les tokens, la base et ce qui n'a pas
   encore déménagé. On déplace un composant de plus quand on le touche.
3. Un composant nouveau ou changé a sa démo à jour dans le même commit.

Une valeur écrite en dur dans `app.css` alors qu'un token existe est un écart à
corriger.
