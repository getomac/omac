// omac for Mac — the installation window's words, in French (the app is for a French-speaking team; the cockpit's own
// words are in i18n/). One entry per ::fail CODE of first-run.sh: what is missing, then how to fix it; `action` names
// an extra button, sent to the app as is; {path} is the path ::fail names, else the entry's `path`.
globalThis.OmacMessages = {
  title: 'Installation d’omac',
  intro: 'omac s’installe sur ce Mac. Comptez une dizaine de minutes : vous pouvez laisser cette fenêtre ouverte et faire autre chose.',
  // The first window: which omac the app opens. `here` is said by the kind of Mac ::choose names.
  choice: {
    title: 'Bienvenue dans omac',
    intro: 'Quel omac voulez-vous ouvrir sur ce Mac ?',
    here: {
      new: { name: 'Installer omac sur ce Mac', hint: 'Pour commencer : tout tourne ici. Comptez une dizaine de minutes.' },
      installed: { name: 'Ouvrir l’omac de ce Mac', hint: 'Celui qui est déjà installé ici.' },
    },
    distant: { name: 'Me connecter à mon omac', hint: 'Il tourne déjà ailleurs, sur un serveur ou un autre ordinateur.' },
    cancel: 'Annuler',
  },
  connect: {
    title: 'Se connecter à votre omac',
    intro: 'Collez son lien d’appairage, ou son adresse.',
    known: 'Son adresse est déjà remplie. La première fois, collez plutôt un lien d’appairage : il vous connecte directement.',
    label: 'Adresse ou lien d’appairage',
    placeholder: 'https://mon-omac.exemple.ts.net:8443',
    help: 'Le lien se crée dans omac, sur un appareil déjà connecté : Réglages › Partager vers un appareil.',
    submit: 'Se connecter',
    back: 'Retour',
    cancel: 'Annuler',
    problems: {
      empty: 'Indiquez l’adresse de votre omac, ou collez son lien d’appairage.',
      invalid: 'Cette adresse ne se lit pas. Exemple : https://mon-omac.exemple.ts.net:8443',
      insecure: 'Cette adresse doit commencer par https://.',
    },
  },
  connecting: { title: 'Connexion à votre omac', status: 'Connexion en cours…' },
  unreachable: {
    title: 'Votre omac ne répond pas',
    fix: 'Vérifiez que Tailscale est connecté sur ce Mac et que votre omac est allumé, puis réessayez.',
    retry: 'Réessayer',
    change: 'Changer d’adresse',
  },
  steps: {
    tools: { name: 'Outils', hint: 'Homebrew, Node, Claude Code et ce dont omac a besoin' },
    omac: { name: 'omac', hint: 'Le code d’omac et son cockpit' },
    cockpit: { name: 'Cockpit', hint: 'Le démarrage, puis l’ouverture ici même' },
  },
  states: { pending: 'À venir', running: 'En cours', done: 'Fait', failed: 'Échec' },
  password: 'Mot de passe demandé',
  opening: 'omac est installé. Ouverture du cockpit…',
  retry: 'Réessayer',
  log: 'Journal de l’installation',
  openLog: 'Ouvrir le fichier',
  details: {
    'Homebrew': 'Homebrew',
    'Core': 'Paquets du cockpit',
    'cockpit': 'Construction du cockpit',
    'link': 'Mise en place',
    'clone': 'Copie du code',
    'claude': 'Claude Code',
  },
  // A file the cockpit hands over that could not be saved, said in a sheet by the app itself; {name} is the file's.
  downloadFailed: { title: 'Le téléchargement a échoué', named: '« {name} » n’a pas pu être enregistré.', text: 'Réessayez depuis omac.' },
  // The macOS password sheet, drawn by the app itself (the password never reaches this page).
  passwordSheet: {
    title: 'omac a besoin du mot de passe de ce Mac',
    text: 'Pour installer Homebrew, qui installe les outils d’omac. C’est celui qui ouvre votre session. Il n’est demandé qu’une fois et n’est pas conservé.',
    retry: 'Mot de passe incorrect. C’est celui qui ouvre votre session sur ce Mac.',
    confirm: 'Continuer',
    cancel: 'Annuler',
  },
  failures: {
    offline: {
      title: 'Pas de connexion à Internet',
      fix: 'omac télécharge ses outils sur Internet. Vérifiez le Wi-Fi, puis cliquez sur Réessayer.',
    },
    'not-admin': {
      title: 'Ce compte macOS n’est pas administrateur',
      fix: 'Installer les outils demande un compte administrateur. Demandez à la personne qui gère ce Mac de donner ce droit à votre compte (Réglages Système › Utilisateurs et groupes), puis cliquez sur Réessayer.',
    },
    'password-cancelled': {
      title: 'Les outils n’ont pas été installés',
      fix: 'Sans le mot de passe de ce Mac, Homebrew, qui installe les outils d’omac, ne peut pas s’installer. Réessayer vous le redemande.',
    },
    'password-wrong': {
      title: 'Mot de passe refusé',
      fix: 'macOS a refusé le mot de passe trois fois. C’est celui qui ouvre votre session sur ce Mac. Réessayer vous le redemande.',
    },
    homebrew: {
      title: 'Homebrew ne s’est pas installé',
      fix: 'Le journal ci-dessous dit pourquoi ; le plus souvent, la connexion a coupé. Réessayer reprend là où il s’est arrêté.',
    },
    'brew-owner': {
      title: 'Homebrew appartient à un autre compte de ce Mac',
      path: '/opt/homebrew',
      fix: 'Homebrew est déjà installé dans {path}, mais par un autre compte : omac ne peut pas y ajouter ses outils. Ouvrez Terminal et lancez « sudo chown -R $USER {path} » (votre mot de passe de session vous est demandé), ou demandez-le à l’administrateur de ce Mac. Puis cliquez sur Réessayer.',
    },
    clt: {
      title: 'Il manque les outils de développement d’Apple',
      fix: '« Installer les outils » ouvre la fenêtre d’Apple : acceptez, attendez la fin (quelques minutes), puis cliquez sur Réessayer.',
      action: { name: 'installCLT', label: 'Installer les outils' },
    },
    bundle: {
      title: 'Cette copie de l’app est incomplète',
      fix: 'Il lui manque le code d’omac. Demandez un nouveau fichier .dmg à la personne qui vous l’a envoyé.',
    },
    install: {
      title: 'omac ne s’est pas installé',
      fix: 'Le journal ci-dessous dit où il s’est arrêté. Réessayer relance l’installation ; ce qui est déjà fait n’est pas refait.',
    },
    serve: {
      title: 'Le cockpit ne démarre pas',
      fix: 'omac est installé mais son cockpit ne répond pas. Réessayer le relance ; si cela recommence, envoyez le journal à la personne qui vous a envoyé l’app.',
    },
    'not-mac': {
      title: 'Cette app est faite pour macOS',
      fix: 'Sur un autre système, omac s’installe avec install.sh (docs/INSTALL.md).',
    },
    unknown: {
      title: 'L’installation s’est arrêtée',
      fix: 'Le journal ci-dessous dit pourquoi. Réessayer la relance ; ce qui est déjà fait n’est pas refait.',
    },
  },
};
