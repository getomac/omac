import { DEMO_AT } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { EnvironmentProofView, ProofCard, type ProjectProof, type ProofView } from './EnvironmentProof.tsx';

const HOUR = 3600;
const DAY = 24 * HOUR;
const ROOT = '/omac-demo/shop';

const page = (title: string, tint: string, body: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="1440" height="900" fill="#f7f8fa"/><rect width="1440" height="88" fill="#fff"/><rect x="64" y="30" width="120" height="28" rx="6" fill="${tint}"/><rect x="980" y="36" width="90" height="16" rx="8" fill="#d9dee7"/><rect x="1100" y="36" width="90" height="16" rx="8" fill="#d9dee7"/><rect x="1220" y="36" width="156" height="16" rx="8" fill="#d9dee7"/><text x="64" y="230" font-family="sans-serif" font-size="64" font-weight="700" fill="#1c2430">${title}</text>${body}</svg>`)}`;
const shop = page('Nouvelle collection', '#0d7a5f', [0, 1, 2].map((n) => `<rect x="${64 + n * 446}" y="300" width="420" height="420" rx="16" fill="${['#dfe9e4', '#e9e2d6', '#dde3ee'][n]}"/><rect x="${64 + n * 446}" y="744" width="240" height="22" rx="8" fill="#c5ccd8"/><rect x="${64 + n * 446}" y="782" width="120" height="18" rx="8" fill="#d9dee7"/>`).join(''));
const broken = page('503', '#8a93a3', '<text x="64" y="300" font-family="sans-serif" font-size="34" fill="#5b6575">Service Unavailable: no database</text>');

const base: ProofView = { machine: 'atelier', label: 'atelier', state: 'never', proved: 'never', at: null, since: null, reason: '', why: '', fix: '', note: '', page: '', http: null, seconds: null, shot: '', changed: false };
const ready: ProofView = { ...base, state: 'ready', proved: 'ready', at: DEMO_AT - 3 * HOUR, page: '/', http: 200, seconds: 74, shot: shop };
export const demoProofs = {
  never: base,
  running: { ...ready, state: 'running', since: DEMO_AT - 60 } as ProofView,
  ready,
  registry: { ...base, state: 'repair', proved: 'repair', at: DEMO_AT - 5 * HOUR, reason: 'registry_refused', seconds: 21,
    why: "Le registre npm.pkg.github.com refuse @atelier/ui (401) sur atelier.", fix: "Sur atelier, connecte-toi à npm.pkg.github.com avec un jeton qui peut lire ce paquet, puis relance l'essai." } as ProofView,
  page: { ...base, state: 'repair', proved: 'repair', at: DEMO_AT - 2 * HOUR, reason: 'page_error', page: '/dashboard', http: 503, seconds: 212, shot: broken,
    why: 'La page /dashboard répond une erreur 503.', fix: "Il manque souvent un réglage ou un service : compare les variables de l'environnement avec le .env, puis relance l'essai." } as ProofView,
  old: { ...ready, state: 'old', proved: 'old', at: DEMO_AT - 9 * DAY, changed: true } as ProofView,
  slow: { ...ready, shot: '', shotWhy: 'le navigateur a mis trop longtemps', seconds: 412 } as ProofView,
  byHand: { ...base, machine: 'tour', label: 'tour', byHand: 'Essai seulement à ta demande : la commande de préparation peut écrire dans la base partagée db.' } as ProofView,
  silent: { ...base, state: 'repair', proved: 'repair', at: DEMO_AT - HOUR, reason: 'front_silent', seconds: 233,
    why: 'Le front démarre mais ne répond jamais sur atelier.', fix: "Vérifie la commande de démarrage dans l'environnement, puis relance l'essai." } as ProofView,
  undeclared: { ...base, state: 'repair', proved: 'repair', at: DEMO_AT - DAY, reason: 'front_undeclared', seconds: 18,
    why: "Aucun front n'est déclaré : omac ne sait pas quelle page ouvrir.", fix: "Déclare la commande de démarrage ci-dessous, puis relance l'essai." } as ProofView,
};

const of = (...machines: ProofView[]): ProjectProof => ({ root: ROOT, machines, here: false, ignoredFile: false });
const view = (proof: ProjectProof) => <EnvironmentProofView proof={proof} now={DEMO_AT} onTry={() => Promise.resolve()} onReview={() => {}} />;

export const environmentProofDemos: Demo[] = [
  {
    id: 'envproof-ready', title: 'Environment ready', note: 'Project › Settings › Environment (#2059): a real start on the machine of the project\'s tasks, its date and the page it opened; the capture opens in the viewer. The state, the reason and what to do are the Core\'s.',
    render: () => view(of(demoProofs.ready)),
  },
  {
    id: 'envproof-repair', title: 'Environment to repair', note: 'What is missing in one sentence, then what to do: a private npm registry that refuses the packages (named, never its token), a page that answers an error, with its capture.',
    render: () => view(of(demoProofs.registry, { ...demoProofs.page, machine: 'tour', label: 'tour' })),
  },
  {
    id: 'envproof-running', title: 'Try under way', note: 'The last result stays, faded, until the new one.',
    render: () => view(of(demoProofs.running)),
  },
  {
    id: 'envproof-old', title: 'Old proof, never tried', note: 'A proof is old once the environment changed since, or after two weeks; a machine short of memory or offline keeps the last proof and says why it did not try.',
    render: () => view(of(demoProofs.old, { ...demoProofs.never, machine: 'tour', label: 'tour', note: "tour est hors ligne : relance l'essai quand elle sera de retour." })),
  },
  {
    id: 'envproof-asked', title: 'Ready without its capture, tried only when asked', note: 'A page that answers is ready even when its capture failed or took too long: it says so. A setup command that may write in a database others use leaves the tries to the user, and the line says which database.',
    render: () => view(of(demoProofs.slow, demoProofs.byHand)),
  },
  {
    id: 'envproof-unvalidated', title: 'Failed try, .omac.yml not validated', note: 'omac leaves the repository\'s .omac.yml out until the user validates it (#2077): a failed try says it, and its second button goes to the file, further down the same settings.',
    render: () => view({ ...of(demoProofs.silent), ignoredFile: true }),
  },
  {
    id: 'envproof-undeclared', title: 'No front declared, tasks on this server', note: 'No front is no fault: said in grey. A project whose tasks run on the server is not tried there.',
    render: () => <>{view(of(demoProofs.undeclared))}{view({ root: ROOT, machines: [], here: true, ignoredFile: false })}</>,
  },
  {
    id: 'envproof-home', title: 'Environment on the project\'s page', note: 'The compact form, in the project page\'s column: the ones to repair first, no action (Settings has it).',
    render: () => <div className="envproof-list">{[demoProofs.registry, demoProofs.ready].map((proof, index) => <ProofCard key={proof.state} root={ROOT} proof={proof} now={DEMO_AT} name={index ? 'site' : 'api'} compact />)}</div>,
  },
];
