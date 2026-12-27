import { useMemo, useState } from 'react';
import { Composer as ComposerField } from '@omac/cockpit/web/conversation/index.ts';
import { TranscriptRows } from '@omac/cockpit/web/conversation/View.tsx';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { DemoSheet } from '@omac/cockpit/web/ds/DemoSheet.tsx';
import { useWide } from '@omac/cockpit/web/Items.tsx';
import { PROJECT_PAGES } from '@omac/cockpit/web/route.ts';
import type { CardPoint } from '@omac/cockpit/web/decisionPoints.ts';
import { NameRow, RepoAddForm, ResourceCards, SettingRow } from './ProjectSettings.tsx';
import { TabSeg, TabTools } from './ProjectTabs.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Field } from '@omac/cockpit/web/SettingsParts.tsx';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import type { AgentProposal, AgentProposals, ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import type { RoutineHandlers } from '@omac/cockpit/web/Routines.tsx';
import type { Routine } from '@omac/cockpit/web/routines.ts';
import { taskState } from '@omac/cockpit/web/taskState.ts';
import type { Message, Task, WatchInfo } from '@omac/cockpit/web/types.ts';
import type { Artifact, ArtifactKind, ArtifactSource } from '@omac/cockpit/web/Artifacts.tsx';
import type { FileEntry, FileOps } from './ProjectFiles.tsx';
import { ProjectHomeView, type ActivityItem, type HomeArtifacts, type HomeData, type HomeRepo } from './ProjectHome.tsx';
import type { HomeTab } from './homeTab.ts';
import { artifactAuthor } from './projectArtifacts.ts';
import { atelierExchange, AtelierInbox, AtelierThreads, ATELIER_THREADS, atelierOrder, atelierTitle, AtelierTree, type DemoGave } from './Threads.demo.tsx';
import { homeDecisions } from './companionBubble.ts';
import { CardStore, newCardStore, useAwayCards } from '@omac/cockpit/web/cardStore.tsx';
import { useFollowed } from '@omac/cockpit/web/cardWords.ts';
import { FreshStart } from './Detail.tsx';
import { demoProofs } from './EnvironmentProof.demo.tsx';
import { composerText } from './Threads.tsx';
import { movedOrder, stepOf, under as threadUnder } from '@omac/code/threadOrder.ts';
import type { Give } from './GiveMenu.tsx';
import { taskNumber, taskShort, taskTitle } from './giveTask.ts';
import { toast } from '@omac/cockpit/web/api.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { ThreadView } from './ThreadBar.tsx';
import type { Launched } from './Launched.tsx';
import { queryClient, queryKeys } from '@omac/cockpit/web/query.ts';
import type { Step, Trail } from '@omac/cockpit/web/trail.ts';

const ROOT = '/omac-demo/agency';
const MINUTE = 60;
const HOUR = 3600;

const messages: Message[] = [
  { id: 'c1', role: 'assistant', text: "Bonjour. Cette nuit : deux mails d'Atelier, le tableau Asana a bougé, et le rapport hebdo est prêt dans `files/reports/`.", time: DEMO_AT - 3 * HOUR },
  { id: 'c2', role: 'user', text: 'Prépare la réponse à Camille sur le devis révisé.', time: DEMO_AT - 40 * MINUTE },
  { id: 'c3', role: 'assistant', text: 'Brouillon prêt : il confirme la recette en deux semaines et sort le blog du lot 1. Il attend ton feu vert dans tes **Décisions**.', time: DEMO_AT - 38 * MINUTE },
];

const KINDS: AgentProposals['kinds'] = {
  manual: { title: 'action for the user', key: 'proposal.kind.manual', fields: { action: { label: 'action', key: 'proposal.field.manual.action', required: true }, where: { label: 'where', key: 'proposal.field.manual.where', required: true }, steps: { label: 'steps', key: 'proposal.field.manual.steps', multiline: true } } },
  mail: { title: 'mail draft', key: 'proposal.kind.mail', fields: { to: { label: 'to', editable: true }, cc: { label: 'cc', editable: true }, subject: { label: 'subject', editable: true }, body: { label: 'body', editable: true, multiline: true }, thread: { label: 'thread' } } },
  slack: { title: 'Slack message', key: 'proposal.kind.slack', fields: { channel: { label: 'channel' }, thread: { label: 'thread' }, text: { label: 'text', editable: true, multiline: true } } },
  event: { title: 'calendar event', key: 'proposal.kind.event', fields: { action: { label: 'action' }, event: { label: 'event' }, title: { label: 'title', editable: true }, response: { label: 'response', editable: true } } },
  merge: { title: 'merge', fields: {} },
};
const base = { root: ROOT, path: '', source: '', proposed: null, result: '', by: '', created: DEMO_AT - HOUR, answered: null, ranAt: null };
// The five cards of the mockup (docs/mockups/cockpit-redesign.html): an action by hand with four
// steps, a mail reply, a merge, a Slack reply to a raw direct-message id, an invitation to accept.
const PROPOSALS: AgentProposal[] = [
  { ...base, id: 41, kind: 'manual', created: DEMO_AT - 4 * MINUTE, group: 'h@1', state: 'pending',
    fields: { action: "Débloquer l'accès au back-office du site pour Anne-Laure Vidal (al.vidal@example.com) et Félix Dorsay (f.dorsay@example.com), puis répondre à Simon/Anne-Laure que c'est fait", where: 'https://mail.google.com/mail/u/0/#inbox/FMfcgzExample1',
      steps: "1. Vérifier que le back-office n'est plus en maintenance (Anne-Laure disait qu'il l'était à 11h10)\n2. Vérifier que les comptes de al.vidal@example.com et f.dorsay@example.com existent et ont le bon rôle (f.dorsay@example.com est l'adresse donnée par Anne-Laure à 11h17 ; Simon a mis felix.dorsay@example.org en copie, une autre adresse)\n3. Si le problème persiste, envoyer un lien de réinitialisation du mot de passe à chacun\n4. Répondre à Simon et Anne-Laure que c'est fait" },
    why: "À 12h40 Anne-Laure écrit « Toujours pas d'accès » alors que Simon les croyait donnés ; elle doit modifier le site aujourd'hui et Simon t'a transféré le message pour que tu règles ça." },
  { ...base, id: 42, kind: 'mail', created: DEMO_AT - 38 * MINUTE, group: 'h@2', state: 'pending',
    fields: { to: 'contact@moreau.example.com', cc: 'compta@moreau.example.com, direction@moreau.example.com', subject: 'Re: Demande de RDV - POINT MOREAU SITE WWW.MOREAU.EXAMPLE.COM', thread: 'https://mail.google.com/mail/u/0/#inbox/FMfcgzExample2',
      body: "Bonjour Monsieur Moreau,\nMerci pour votre message. Nous serions ravis de faire un point sur votre site vitrine (performances commerciales, visibilité, état technique) afin de préparer les optimisations 2027.\nNous revenons vers vous très vite avec nos disponibilités en décembre, avant votre fermeture hivernale.\nBonne fin de journée,\nCamille Martin" },
    why: 'Le client demande des disponibilités en décembre ; un accusé de réception rapide, puis les créneaux une fois choisis.' },
  { ...base, id: 43, kind: 'merge', created: DEMO_AT - 2 * HOUR, group: 'h@3', state: 'pending',
    fields: { pr: '1742', label: 'omac', project: '/omac-demo/omac', title: "Le compagnon vit sur l'accueil de son projet : plus de chat plein écran, et sur téléphone un chat en pleine hauteur avec un onglet Projet",
      pr_url: 'https://github.com/oma-suite/omac/pull/1742', tests: JSON.stringify([{ name: 'companionHome', ok: true }, { name: 'phone tabs', ok: true }, { name: 'badge', ok: true }, { name: 'tsc', ok: false }]), tree: 'fusion sans conflit', after: 'update',
      review: "- **Aiguillage unique** : `companionHome` (companionBubble.ts) ; `Detail` remplace l'adresse d'une tâche compagnon par l'accueil.\n- **Plein écran retiré** : HomeReturn, ⤢, `openedFull`/`leftFull` et les clés i18n associées.\n- **Téléphone (< 900 px)** : onglet Chat + onglet Projet avec un badge.\n- Les tests couvrent les 4 chemins d'entrée.\n- Point d'attention : `MergeProposal.tsx` a une erreur tsc qui ne vient pas de cette PR." },
    why: "Le compagnon n'a plus que l'accueil de son projet ; sur téléphone, chat en pleine hauteur et onglet Projet avec badge." },
  { ...base, id: 44, kind: 'slack', created: DEMO_AT - 27 * HOUR, group: 'h@4', state: 'pending',
    fields: { channel: 'D0EXAMPLE02 Théo Marchal', thread: 'https://acme.slack.com/archives/D0EXAMPLE02/p1765300000', text: "Salut Théo, ça va bien merci ! Je regarde si j'ai le contact de Robin chez Hooli" },
    why: "Théo te demande le contact de Robin (Hooli) ; seul toi sais si tu l'as, cet accusé de réception évite de le laisser sans réponse." },
  { ...base, id: 45, kind: 'event', created: DEMO_AT - 4 * MINUTE, group: 'h@5', state: 'pending',
    fields: { action: 'respond', event: 'https://calendar.google.com/calendar/event?eid=cG9pbnQ', title: 'Point projets du 14 décembre 2026, 10h–11h30, organisé par Simon Keller', response: 'accepted' },
    why: "Simon a modifié la série ; aucun conflit n'apparaît à l'agenda le 14 décembre à 10h." },
];

function useProposalSource(first: AgentProposal[]): ProposalSource {
  const [proposals, setProposals] = useState(first);
  const settle = (id: number, state: AgentProposal['state']) => {
    const changed = proposals.filter((one) => one.id === id).map((one) => ({ ...one, state, by: 'you', answered: DEMO_AT }));
    setProposals((now) => now.map((one) => changed.find((other) => other.id === one.id) ?? one));
    return Promise.resolve(changed);
  };
  return {
    useProposals: () => ({ proposals, kinds: KINDS }),
    load: async () => ({ proposals, kinds: KINDS }),
    answer: (id, decision) => settle(id, decision === 'refuse' ? 'refused' : 'done'),
    // Later: the card leaves the deck as it would for tomorrow morning.
    acceptGroup: () => Promise.resolve([]),
  };
}

const FILES: FileEntry[] = [
  ['AGENTS.md', 1820], ['files/brief.md', 4200], ['files/logo-atelier.png', 48200], ['files/quote-v2.pdf', 182000], ['files/reports/weekly-48.md', 6100],
  ['lessons.md', 900], ['memory/clients.md', 2300], ['notes.md', 3400], ['project.yml', 640], ['routines/morning-point.md', 520],
].map(([path, size]): FileEntry => ({ path: String(path), kind: 'file', size: Number(size), at: DEMO_AT - HOUR, readOnly: false }))
  .concat(['files', 'files/reports', 'memory', 'routines'].map((path) => ({ path, kind: 'folder', size: 0, at: DEMO_AT, readOnly: false })));
const REPO_FILES: FileEntry[] = ['dev', 'dev/shop', 'dev/site'].map((path): FileEntry => ({ path, kind: 'folder', size: 0, at: DEMO_AT, readOnly: true }))
  .concat([{ path: 'dev/shop/README.md', kind: 'file', size: 2100, at: DEMO_AT, readOnly: true }, { path: 'dev/site/README.md', kind: 'file', size: 1600, at: DEMO_AT, readOnly: true }]);
const ALL_FILES = [...FILES, ...REPO_FILES];
const TEXTS: Record<string, string> = {
  'files/brief.md': '# Atelier — brief\n\n- Shop first (batch 1), blog in batch 2.\n- Acceptance: two weeks after delivery.\n- Contact: Camille Martin.\n',
  'notes.md': '# Companion notes\n\n- Camille prefers mails before 10:00.\n',
};

// An in-memory folder: the demo's explorer writes there, never to a server.
function useDemoFiles(start: FileEntry[]): FileOps {
  return useMemo(() => {
    let entries = start;
    const texts = { ...TEXTS };
    const add = (entry: FileEntry) => (entries = [...entries.filter((one) => one.path !== entry.path), entry]);
    const ops: FileOps = {
      list: async (folder) => ({ entries: entries.filter((one) => one.path.slice(0, Math.max(one.path.lastIndexOf('/'), 0)) === folder), writable: true }),
      read: async (path) => new Blob([texts[path] ?? `Demo content of ${path}\n`], { type: 'text/plain' }),
      save: async (path, text) => {
        texts[path] = text;
        add({ path, kind: 'file', size: text.length, at: DEMO_AT, readOnly: false });
        return { size: new Blob([text]).size };
      },
      upload: async (path, file, progress) => {
        progress(file.size);
        add({ path, kind: 'file', size: file.size, at: DEMO_AT, readOnly: false });
        return { path };
      },
      folder: async (path) => void add({ path, kind: 'folder', size: 0, at: DEMO_AT, readOnly: false }),
      move: async (from, to) => void (entries = entries.map((one) => (one.path === from || one.path.startsWith(`${from}/`) ? { ...one, path: to + one.path.slice(from.length) } : one))),
      remove: async (path) => void (entries = entries.filter((one) => one.path !== path && !one.path.startsWith(`${path}/`))),
      download: () => {},
    };
    return ops;
  }, [start]);
}

const run = { routineId: 1, trigger: 'schedule', endedAt: null as number | null, reason: '', durationMs: 64_000, inputTokens: 1200, outputTokens: 300, costUsd: 0.1, messageId: null };
const routineBase = { promptFile: '', agent: 'claude', model: '', active: true, createdAt: DEMO_AT - 40 * 86400, runs: [], root: ROOT };
const day = (days: number, hour: number, minute = 0) => {
  const date = new Date(DEMO_AT * 1000);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour, minute).getTime() / 1000;
};
// The Monday before (-1) or after (1) the demo's day.
const monday = (side: 1 | -1, hour: number, minute = 0) => {
  const weekday = new Date(DEMO_AT * 1000).getDay();
  return day(side === 1 ? ((8 - weekday) % 7 || 7) : -((weekday + 6) % 7 || 7), hour, minute);
};
// The five routines of the mockup (docs/mockups/cockpit-redesign.html, #1757): three on, two paused, one failed on Monday.
const ROUTINES: Routine[] = [
  { ...routineBase, id: 61, name: 'Point du matin', prompt: "Résume la nuit du projet : mails d'Atelier, tableau Asana, tâches finies. Tu ne modifies rien : tu proposes.", cron: '0 7 * * *', nextAt: day(1, 7), runs: [{ ...run, id: 1, startedAt: day(0, 7), endedAt: day(0, 7, 1), status: 'ok', messageId: 9 }] },
  { ...routineBase, id: 62, name: 'Rapport hebdo', prompt: 'Écrit le rapport de la semaine dans files/reports/ : livré, en cours, ce qui attend Camille.', cron: '0 7 * * 1', nextAt: monday(1, 7), runs: [{ ...run, id: 2, startedAt: monday(-1, 7), endedAt: monday(-1, 7, 2), status: 'ok', messageId: 8 }] },
  { ...routineBase, id: 63, name: 'Tri du backlog', prompt: 'Trie le backlog pour la personne qui le possède. Tu ne modifies rien : tu proposes.', cron: '30 7 * * 1', nextAt: monday(1, 7, 30), runs: [{ ...run, id: 3, startedAt: monday(-1, 7, 30), endedAt: monday(-1, 7, 31), status: 'error', reason: 'the 5-hour quota was reached' }] },
  { ...routineBase, id: 64, name: 'Durée des tests', prompt: "Surveille le temps des tests pour qu'ils restent sous leurs limites. Tu ne modifies rien : tu proposes.", cron: '30 7 * * *', active: false, nextAt: null, runs: [{ ...run, id: 4, startedAt: day(-11, 7, 30), endedAt: day(-11, 7, 31), status: 'ok', messageId: 7 }] },
  { ...routineBase, id: 65, name: 'Veille : outil du jour', prompt: 'Un outil comparable à étudier, et des propositions concrètes. Tu ne modifies rien.', cron: '0 8 * * *', active: false, nextAt: null, runs: [{ ...run, id: 5, startedAt: day(-19, 8), endedAt: day(-19, 8, 1), status: 'ok', messageId: 6 }] },
];

// The routines as the demo keeps them: a switch pauses one, Run now runs it for two seconds and a half, as in the mockup.
function useDemoRoutines(): [Routine[], RoutineHandlers] {
  const [routines, setRoutines] = useState(ROUTINES);
  const change = (id: number, patch: (routine: Routine) => Partial<Routine>) => setRoutines((now) => now.map((one) => (one.id === id ? { ...one, ...patch(one) } : one)));
  const handlers: RoutineHandlers = {
    onSave: () => {}, onDelete: () => {}, onOpenMessage: () => {},
    onPause: (routine, active) => change(routine.id, () => ({ active, nextAt: active ? day(1, 7) : null })),
    onRun: (routine) => {
      const started = Date.now() / 1000;
      change(routine.id, (one) => ({ runs: [{ ...run, id: started, startedAt: started, status: 'running' as const }, ...one.runs] }));
      setTimeout(() => change(routine.id, (one) => ({ runs: one.runs.map((past, index) => (index === 0 ? { ...past, status: 'ok' as const, endedAt: Date.now() / 1000 } : past)) })), 2500);
    },
  };
  return [routines, handlers];
}

const ACTIVITY: ActivityItem[] = [
  { key: 't1', at: DEMO_AT - 2 * HOUR, kind: 'task', text: '#37 Bandeau cookies fusionné', detail: 'shop · main' },
  { key: 'c1', at: DEMO_AT - 5 * HOUR, kind: 'commit', text: 'Rapport hebdo 48', detail: 'files/reports/weekly-48.md' },
  { key: 'd1', at: DEMO_AT - 26 * HOUR, kind: 'decision', text: 'Devis v2 signé', detail: 'décision · toi' },
  { key: 'r1', at: DEMO_AT - 27 * HOUR, kind: 'routine', text: 'Point du matin', detail: 'routine · 3 nouveautés' },
  { key: 'r2', at: DEMO_AT - 4 * 86400, kind: 'routine', tone: 'failed', text: 'Weekly report', detail: 'Failed: the 5-hour quota was reached' },
];

const RESOURCES = [
  { id: 1, kind: 'drive', ref: 'https://drive.google.com/drive/folders/atelier', label: 'Atelier — Drive', main: false, missing: false },
  { id: 2, kind: 'asana', ref: 'https://app.asana.com/0/1200/list', label: 'Atelier website', main: false, missing: false },
  { id: 3, kind: 'client', ref: 'Atelier', label: 'Atelier', main: false, missing: false },
];

const REPOS: HomeRepo[] = [
  { repo: { id: 1, path: `${ROOT}/dev/shop`, role: 'shop', main: true, remote: 'git@github.com:agency/atelier-shop.git', github: 'agency/atelier-shop', label: 'atelier-shop', missing: false }, base: 'main', tasks: 2, prs: 1, url: 'https://shop.atelier.example' },
  { repo: { id: 2, path: `${ROOT}/dev/site`, role: 'site', main: false, remote: 'git@github.com:agency/atelier-site.git', github: 'agency/atelier-site', label: 'atelier-site', missing: false }, base: 'develop', tasks: 0, prs: 0, url: '' },
];
const TASKS = [
  demoTask({ project: 'Atelier', root: `${ROOT}/dev/shop`, stage: 'toi', path: `${ROOT}/dev/shop/42-saved-card`, branch: '42-saved-card', issue: '42', title: 'Payer avec une carte enregistrée', agent_status: 'blocked', attention: 'question', attention_actor: 'you', attention_ack: 'answer', asks: 'Je garde l’ancien paiement derrière un drapeau ?', waits_on_you: '1', wait_kind: 'question', bot: 'waiting', lane: 'waiting', since: String(DEMO_AT - 72 * MINUTE) }),
  demoTask({ project: 'Atelier', root: `${ROOT}/dev/site`, stage: 'ci', path: `${ROOT}/dev/site/38-contact`, branch: '38-contact', issue: '38', title: 'Page contact multilingue', agent_status: 'working', pr: '51', pr_url: 'https://github.com/agency/atelier-site/pull/51', ci: 'pending', checks: '4/6', bot: 'working', lane: 'running', since: String(DEMO_AT - 3 * HOUR) }),
  demoTask({ project: 'Atelier', root: `${ROOT}/dev/shop`, stage: 'review', path: `${ROOT}/dev/shop/44-csv`, branch: '44-csv', issue: '44', title: 'Export des commandes en CSV', agent_status: 'done', pr: '53', pr_url: 'https://github.com/agency/atelier-shop/pull/53', ci: 'pass', checks: '6/6', bot: 'available', available: '1', lane: 'review', since: String(DEMO_AT - 5 * HOUR) }),
  demoTask({ project: 'Atelier', root: `${ROOT}/dev/shop`, stage: 'working', path: `${ROOT}/dev/shop/57-tests`, branch: '57-tests', issue: '57', title: 'Réparer les tests de la nuit', agent_status: 'working', bot: 'working', lane: 'running', since: String(DEMO_AT - 12 * MINUTE) }),
  demoTask({ project: 'Atelier', root: `${ROOT}/dev/site`, stage: 'working', path: `${ROOT}/dev/site/free-police`, branch: 'free-police', issue: '-', mode: 'free', title: 'Essai de police', agent_status: 'working', bot: 'working', lane: 'running', since: String(DEMO_AT - 3 * MINUTE) }),
];

// The question task #42 waits on, as the Core gives it.
const POINTS: CardPoint[] = [{
  id: 'shop-42-question', path: `${ROOT}/dev/shop/42-saved-card`, root: `${ROOT}/dev/shop`, number: 42, title: 'Pay with a saved card', agent: 'claude', kind: 'question',
  text: 'Should I keep the old checkout behind a flag?', choices: ['Yes, behind a flag', 'No, replace it'], since: DEMO_AT - 25 * MINUTE, critical: '',
  opinion: 'Keep it one release: Camille wants a way back.',
}];

// A thread whose tasks are of every kind (#2033): one asks, one works (its steps, its command), a PR ready with its merge
// card, one without, one failed; two are over.
const launched = (issue: string, label: string, state: string, path?: string): Launched => ({ kind: 'task', key: `task:${ROOT}/dev/shop#${issue}`, label, service: 'project', project: 'Atelier', state, tone: 'accent', waits: state === 'waiting', at: DEMO_AT - 5 * HOUR, open: path ? { path: `${ROOT}/dev/${path}` } : { root: `${ROOT}/dev/shop`, issue: Number(issue) } });
const LAUNCHED: Launched[] = [
  launched('36', 'Déplacer le blog', 'merged', 'shop/36-blog'), launched('35', 'Audit SEO', 'ended'),
  launched('44', 'Export des commandes en CSV', 'ready', 'shop/44-csv'), launched('42', 'Payer avec une carte enregistrée', 'waiting', 'shop/42-saved-card'),
  launched('57', 'Réparer les tests de la nuit', 'working', 'shop/57-tests'),
];
const OVER_TASK = demoTask({ project: 'Atelier', root: `${ROOT}/dev/shop`, stage: 'cleanup', path: `${ROOT}/dev/shop/36-blog`, issue: '36', title: 'Déplacer le blog', merged_at: new Date((DEMO_AT - 3 * HOUR) * 1000).toISOString() });
const ASKED: CardPoint[] = [{
  ...POINTS[0], text: 'Je garde l’ancien paiement derrière un drapeau, ou je le remplace tout de suite ?', choices: ['Garder le drapeau (recommandé)', 'Le remplacer'], opinion: '',
}];
const MERGE: AgentProposal = { ...base, id: 51, kind: 'merge', state: 'pending', group: 'h@6', why: '', fields: {
  pr: '53', project: `${ROOT}/dev/shop`, label: 'Atelier', title: 'Export des commandes en CSV', recommend: 'merge', verdict: 'Je recommande de fusionner : le fichier s’ouvre dans Excel et les tests passent.', pr_url: 'https://github.com/agency/atelier-shop/pull/53',
} };
const trailStep = (id: string, short: string, status: Step['status']): Step => ({ id, short, text: short, status, started: null, ended: null, message: null, facts: [] });
const TESTS_TRAIL: Trail = {
  derived: false, command: { text: 'node --test checkout.test.ts', started: Date.now() / 1000 - 12, ended: null },
  steps: [trailStep('1', 'Lire les échecs de la nuit', 'done'), trailStep('2', 'Corrige le test du paiement', 'now'), trailStep('3', 'Relancer la suite', 'todo'), trailStep('4', 'Écrire la note', 'todo')],
  delivery: { state: 'todo', wait: '', reason: '', tests: null, pr: '', pushed: false, ci: { state: 'none', checks: '' } },
};

// The artifacts of the project and of its two repos (#1728): the companion's, a task's (its worktree), several versions.
const ARTIFACT_NAMES: [string, ArtifactKind, string, number][] = [
  ['Checkout flow', 'html', 'shop/42-saved-card', 3], ['Weekly report — week 49', 'markdown', '', 1], ['Quote comparison', 'csv', '', 2],
  ['Product page, phone', 'image', 'shop/43-delivery-date', 1], ['Saved card states', 'demo', 'shop/42-saved-card', 4], ['Batch 1 scope', 'markdown', '', 2],
  ['Delivery date banner', 'html', 'shop/43-delivery-date', 2], ['Analytics export', 'csv', 'site/38-analytics', 1], ['Moodboard', 'image', '', 1],
  ['Kick-off deck', 'html', '', 5], ['Brand guidelines', 'file', '', 1], ['Blog migration plan', 'markdown', 'site/36-blog-move', 2],
  ['Home hero, wide', 'image', 'site/37-hero', 1], ['Order emails', 'html', 'shop/40-order-mails', 3], ['Meeting notes — Camille', 'markdown', '', 1],
  ['Price grid', 'csv', '', 1], ['Footer variants', 'demo', 'site/37-hero', 2], ['SEO audit', 'markdown', 'site/35-seo', 1],
  ['Stock alerts', 'html', 'shop/39-stock', 1], ['Logo pack', 'file', '', 1], ['Onboarding mail', 'html', '', 2],
  ['Retro — sprint 4', 'markdown', '', 1], ['Shipping costs', 'csv', 'shop/41-shipping', 1], ['Atelier storefront', 'image', '', 1],
];
const ARTIFACTS: Artifact[] = ARTIFACT_NAMES.map(([name, kind, where, versions], index) => {
  const updated = DEMO_AT - (index * 7 + 4) * HOUR;
  const [repo, folder] = where.split('/');
  return {
    id: 100 + index, root: repo ? `${ROOT}/dev/${repo}` : ROOT, path: folder ? `${ROOT}/dev/${repo}/${folder}` : '', name, kind,
    created: updated - versions * HOUR, updated,
    versions: Array.from({ length: versions }, (_, at) => ({ version: at + 1, kind, file: `v${at + 1}-${name.replace(/[^A-Za-z0-9]+/g, '-')}.${kind}`, size: 2400 + at * 300, at: updated - (versions - at - 1) * HOUR })),
  };
});
// A mockup of a whole page (one variant) and one of several variants (#2024): each page is as tall as its frame.
const demoPage = (title: string) => `<style>body{margin:0}main{display:flex;height:100vh;font:14px system-ui}nav{width:56px;display:flex;flex-direction:column;gap:12px;padding:12px;box-sizing:border-box;background:var(--surface-alt)}nav i{height:32px;border-radius:8px;background:currentColor;opacity:.25}nav i:last-child{margin-top:auto}section{flex:1;padding:24px}</style><main><nav>${'<i></i>'.repeat(8)}</nav><section><h1>${title}</h1><p>The last icon sits at the bottom of the frame.</p></section></main>`;
const demoSource = (artifact: Artifact) => JSON.stringify({ variants: (artifact.name === 'Footer variants' ? ['Compact', 'Columns', 'Newsletter first'] : [artifact.name]).map((name) => ({ name, description: `${name}, as a whole page.`, html: demoPage(name) })) });
const demoArtifactSource: ArtifactSource = async (artifact, version) => (artifact.kind === 'demo' ? demoSource(artifact) : artifact.kind === 'csv' ? 'Option,Price,Weeks\nA,4 200 €,3\nB,5 900 €,2' : artifact.kind === 'markdown'
  ? `# ${artifact.name}\n\nVersion ${version}. Batch 1 ships the shop; the blog moves to batch 2.\n\n- Two-week acceptance\n- Saved cards behind a flag`
  : `<main style="font-family:system-ui;padding:32px"><h1>${artifact.name}</h1><p>Version ${version}, as the agent left it.</p></main>`);

function demoArtifacts(list: Artifact[] | null): HomeArtifacts {
  return { list, author: (artifact) => artifactAuthor(artifact, TASKS), copy: async (artifact) => `artefacts/${artifact.name}`, source: demoArtifactSource, remover: async () => false };
}

// The chat in the demo: the transcript as the conversation draws it, a field that sends nowhere.
function DemoComposer({ placeholder = 'What the agent should do next…', quick = true }: { placeholder?: string; quick?: boolean }) {
  const [value, setValue] = useState('');
  return (
    <ComposerField value={value} onChange={setValue} onSend={() => setValue('')} placeholder={placeholder}
      quick={quick ? ['Push failed', 'Yes, go', "It's done"].map((text) => ({ text })) : []} onQuick={setValue}
      labels={{ send: 'Send', sendLabel: 'Send', sendTitle: 'Send (Enter)', sendIcon: <Glyph name="send" />, commands: 'Commands' }} />
  );
}

// What the companion set (#1740): two reminders and two event watches, their instructions as long as the real ones.
const watchBase = { root: ROOT, action: 'wake' as const, channels: ['cockpit'], label: '', author: 'companion', state: 'active' as const, firedAt: null, path: '', firedText: '', delay: null };
const WATCHES: WatchInfo[] = [
  { ...watchBase, id: 106, targetKind: 'none', target: '', event: 'time', instruction: "Vérifier que le bloc `compte` n'est plus null dans la synthèse budget (solde réel, commit 5fed3b7) et le dire à l'utilisateur.", at: DEMO_AT - HOUR, dueAt: DEMO_AT + 21 * HOUR },
  { ...watchBase, id: 107, targetKind: 'none', target: '', event: 'time', instruction: "Décision Fable pour les compagnons : lancer omac usage --audit (ligne omac / orchestrator) et comparer à l avant (7 j au 09/12 : 165 appels, 21,6 M lus en cache, 1,39 M écrits, ctx 139 k ; sous-agents Haiku/Sonnet en ligne depuis le 09/12 via #1741), puis recommander à l utilisateur Opus ou Fable", at: DEMO_AT - HOUR, dueAt: DEMO_AT + 7 * 86400 },
  { ...watchBase, id: 104, targetKind: 'issue', target: '1740', event: 'ready', instruction: "Relire la PR de #1740 (event time + due_at, at/in/after, rappel en retard une seule fois, migration 110), tester sur l'arbre fusionné, proposer la fusion par carte merge (after update-restart : Core + migration) ; après fusion poser le rappel Fable au 16/12", at: DEMO_AT - 2 * HOUR, dueAt: null },
  { ...watchBase, id: 105, targetKind: 'issue', target: '1751', event: 'plan', instruction: "Lire le plan de #1751 (sorte « confier au compagnon », liste des projets avec compagnon venant du Core, manual réservé), le résumer avec mon avis et renvoyer à la carte du plan", at: DEMO_AT - 3 * HOUR, dueAt: null },
];

// The settings as ProjectDetail draws them in the home page (Projects.tsx, #1757): the sections in the tab's tools, then
// the Project section's rows (its name, folder and repos, its resources, its agents).
function DemoSettings({ name, repos }: { name: string; repos: boolean }) {
  const [section, setSection] = useState('project');
  const select = (value: string, options: string[]) => (
    <select defaultValue={value}>{options.map((option) => <option key={option}>{option}</option>)}</select>
  );
  return (
    <div className="project-settings project-body settings-content">
      <TabTools>
        <TabSeg label="Sections" value={section} onChange={setSection} options={[{ value: 'project', label: 'Projet' }, { value: 'lessons', label: 'Leçons' }]} />
      </TabTools>
      <section className="project-section">
        <section className="setting-group">
          <h3>Projet</h3>
          <NameRow name={name} folder={`~/Projets/${name}`} onRename={() => {}} />
          <SettingRow label="Dossier" value={<code>{`~/Projets/${name.toLowerCase()}`}</code>} />
          <SettingRow label="Dépôts" value={repos ? 'agency/atelier-shop, agency/atelier-site' : 'Aucun'} empty={!repos} action={<Button tone="ghost" className="pt-sm">Gérer<Glyph name="forward" /></Button>} />
        </section>
        <section className="setting-group">
          <h3>Ressources <small>ce que les agents lisent</small></h3>
          <ResourceCards resources={RESOURCES} pickers={{ asana: [], clients: [] }} short={(path) => path} onAdd={async () => true} onRemove={() => {}} />
        </section>
        <section className="setting-group">
          <h3>Agents</h3>
          <div className="form">
            <Field label="Espace">{select('Travail', ['Travail', 'Perso'])}</Field>
            <Field label="Métier du compagnon" hint="Ce qu'il sait faire et ses connecteurs">{select('Chef de projet web', ['Chef de projet web', 'Développeur'])}</Field>
            <Field label="Modèle du compagnon">{select('Opus', ['Opus', 'Sonnet'])}</Field>
          </div>
        </section>
      </section>
    </div>
  );
}

function DemoRepoForm({ onClose }: { onClose: () => void }) {
  const adding = { owners: ['agency'], names: ['atelier-shop', 'atelier-site', 'atelier-blog'], onOwner: () => {}, onClone: async () => true, onCreate: async () => true, onFolder: async () => true };
  return <RepoAddForm adding={adding} onClose={onClose} />;
}

// Each page of the demo with its own cards, answered in it alone.
function Home(props: Parameters<typeof HomePage>[0]) {
  const [store] = useState(newCardStore);
  return <CardStore.Provider value={store}><HomePage {...props} /></CardStore.Provider>;
}

function HomePage({ work = false, view, apart = true, folded = false, repos, artifacts = ARTIFACTS, tab, phone = false, cards = true, withPoint = false, background = false }: { work?: boolean; view?: ThreadView; apart?: boolean; folded?: boolean; repos: boolean; background?: boolean; artifacts?: Artifact[] | null; tab?: HomeTab; phone?: boolean; cards?: boolean; withPoint?: boolean }) {
  const source = useProposalSource(work ? [...PROPOSALS.slice(0, 1), MERGE] : PROPOSALS);
  const files = useDemoFiles(repos ? ALL_FILES : FILES);
  const [points, setPoints] = useState(work ? ASKED : withPoint ? POINTS : []);
  const [watches, setWatches] = useState(repos ? WATCHES : []);
  const [routines, routineHandlers] = useDemoRoutines();
  const proposals = source.useProposals().proposals;
  const off = useAwayCards();
  useFollowed(proposals, points);
  const decisions = homeDecisions({ proposals: cards ? proposals : [], points, roots: [ROOT], off });
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState<string | null>((phone && !work) || !repos ? null : ATELIER_THREADS[ATELIER_THREADS.length - 1]);
  const [names, setNames] = useState<Record<string, string>>({});
  const wide = useWide();
  const [section, setSection] = useState(tab && !['home', 'project'].includes(tab) ? (tab === 'settings' ? 'project' : tab) : '');
  const [task, setTask] = useState('');
  const tasks = repos ? TASKS.slice(0, apart ? undefined : 3).map((one) => taskState(one)) : [];
  // Its tasks given by hand (#2040), as the Core would: each thread's lines, and where each task is.
  const [gave, setGave] = useState<{ seats: Record<string, string>; lines: DemoGave[] }>({ seats: {}, lines: [] });
  const seatOf = (path: string) => gave.seats[path] ?? ['u2', 'u2', 'u1'][tasks.findIndex((one) => one.task.path === path)] ?? '';
  const under: Record<string, typeof tasks> = {};
  for (const one of tasks) if (seatOf(one.task.path)) (under[seatOf(one.task.path)] ??= []).push(one);
  const nameOf = (id: string) => atelierTitle(id, names) ?? gave.lines.find((line) => line.thread === id && line.born)?.title ?? '';
  const give: Give = {
    targets: ATELIER_THREADS.map((id) => ({ id, thread: id, name: nameOf(id) })), seat: (one) => seatOf(one.path), task: (path) => TASKS.find((one) => one.path === path),
    to: (one, thread) => {
      const [before, id, from] = [gave, `gave-${Date.now()}`, seatOf(one.path)];
      const to = thread === 'none' ? '' : thread === 'new' ? id : thread;
      const said = { number: taskNumber(one), title: taskTitle(one) };
      setGave({
        seats: { ...gave.seats, [one.path]: to },
        lines: [...gave.lines, ...(from ? [{ id: `${id}-left`, thread: from, said: to ? 'moved' as const : 'out' as const, ...said, to: thread === 'new' ? said.title : nameOf(to) }] : []), ...(to ? [{ id, thread: to, said: 'given' as const, ...said, born: thread === 'new' }] : [])],
      });
      if (thread === 'new') setOpen(id);
      const undo = () => {
        setGave(before);
        if (thread === 'new') setOpen(open);
      };
      toast(to ? t('give.done', { task: taskShort(one), thread: thread === 'new' ? said.title : nameOf(to) }) : t('give.out', { task: taskShort(one) }), false, { label: t('give.undo'), run: undo }, to && thread !== 'new' && to !== open ? { label: t('give.see'), run: () => setOpen(to) } : null);
    },
  };
  // Its threads moved by hand (#2073): the order the Core would keep.
  const [placed, setPlaced] = useState<string[]>();
  const order = atelierOrder(gave.lines, placed);
  const move = (thread: string, before: string) => setPlaced(movedOrder(order, thread, before) ?? order);
  const step = (by: -1 | 1) => {
    const before = open ? stepOf(order, order, open, by) : null;
    return before === null ? null : () => move(open!, before);
  };
  useMemo(() => work && queryClient.setQueryData([...queryKeys.activity(`${ROOT}/dev/shop/57-tests`), ['', 'working', 'working', ''].join('|')], { trail: TESTS_TRAIL }), [work]);
  const exchange = open ? atelierExchange(open) : undefined;
  const data: HomeData = {
    name: repos ? 'Atelier' : 'assistant', root: ROOT, folderOnly: !repos,
    companion: background ? { path: `${ROOT}/companion`, state: 'available', status: 'ready', last: 'c3', background } : { path: `${ROOT}/companion`, state: repos ? 'waiting' : 'working', status: repos ? 'waiting' : 'writing', last: 'c3' },
    // With its repos, the project of the mockup (« Atelier »): its chat in threads (Threads.demo.tsx).
    give: repos ? give : null, moveThreads: repos ? { move, after: (thread) => threadUnder(order, thread) } : null,
    chat: repos ? <AtelierThreads gave={gave.lines} panel={panel} opened={phone && !work ? undefined : { id: open, pick: setOpen }} /> : <div className="scroll home-demo-thread"><TranscriptRows messages={messages} lang="en" /></div>,
    ...(background ? { inbox: <AtelierInbox /> } : {}),
    fresh: <FreshStart task={demoTask({ path: `${ROOT}/companion`, root: ROOT, stage: 'toi', orchestrator: '1' })} messages={[{ role: 'assistant', text: '', contextTokens: 140000 }]} ring />,
    freshItem: <FreshStart task={demoTask({ path: `${ROOT}/companion`, root: ROOT, stage: 'toi', orchestrator: '1' })} messages={[{ role: 'assistant', text: '', contextTokens: 140000 }]} item />,
    threadPanel: setPanel, tree: <AtelierTree names={names} order={placed} gave={gave.lines} selected={section || task ? null : open} onOpen={(id) => { setTask(''); setSection(''); setOpen(id); }} under={under} openTask={task} onTask={(one) => setTask(one.path)} />,
    apart: tasks.filter((one) => !seatOf(one.task.path)).map((state) => ({ state, from: state.task.path.endsWith('57-tests') && !(state.task.path in gave.seats) ? 'Pourquoi la suite est rouge cette nuit ?' : undefined })),
    thread: { open: !!open, id: open, title: open ? nameOf(open) : undefined, named: !!open && !!names[open], rename: open ? (name) => setNames((now) => ({ ...now, [open]: name })) : undefined, move: repos && open ? { up: step(-1), down: step(1) } : undefined, close: () => setOpen(null), messages: 3, openedAt: DEMO_AT - 5 * HOUR,
      exchange: exchange && work ? { ...exchange, items: LAUNCHED, state: 'live', thread: 'atelier', fork: 'live', closable: true, shows: ['live', 'waits'] } : exchange,
      tasks: work ? [...TASKS, OVER_TASK] : [], points, merges: source.useProposals().proposals,
    }, composing: repos && !open ? {} : null,
    composer: repos ? <DemoComposer placeholder={composerText('Atelier')} quick={false} /> : <DemoComposer />,
    decisions, roots: [ROOT], proposals: source,
    onPoint: () => {},
    decidePoint: async (point) => setPoints((now) => now.filter((one) => one.id !== point.id)),
    tasks,
    watches, lang: 'fr',
    environment: repos ? { proofs: [{ name: 'site', proof: { root: ROOT, machines: [demoProofs.ready], here: false, ignoredFile: false } }, { name: 'hub', proof: { root: `${ROOT}/hub`, machines: [demoProofs.page], here: false, ignoredFile: false } }], onOpen: () => undefined } : undefined,
    files: { ops: files, onChanged: () => {} }, repos: repos ? REPOS : [], routines, routineHandlers,
    routineProjects: [{ path: ROOT, label: 'Atelier' }], routineFiles: ['morning-point.md'], routineSecrets: { secrets: [], handlers: { create: async () => ({ ok: true }), replace: async () => ({ ok: true }), remove: async () => {} } }, repoActions: { form: (close) => <DemoRepoForm onClose={close} />, onSettings: () => {}, onRemove: () => {} },
    activity: ACTIVITY, artifacts: demoArtifacts(artifacts), now: DEMO_AT,
    settings: <DemoSettings name={repos ? 'Atelier' : 'assistant'} repos={repos} />, section, onSection: setSection, onNewThread: () => { setSection(''); setOpen(null); },
    onTab: () => {}, onStart: () => {}, onRoutines: () => {}, onTask: (one) => setTask(one.path), onLaunch: () => {}, onAgents: () => {}, onHistory: () => {},
    onTodo: () => {}, onLater: async (card) => {
      if ('choices' in card) setPoints((now) => now.filter((one) => one.id !== card.id));
      else await source.answer(card.id, 'refuse');
      return true;
    }, onWatches: () => {},
    onRemoveWatch: (id) => setTimeout(() => setWatches((now) => now.filter((one) => one.id !== id)), 200),
  };
  if (phone || !wide) return <div style={{ height: 780, width: 390, maxWidth: '100%', margin: '0 auto' }}><ProjectHomeView data={data} tab={tab} view={view} /></div>;
  const row = task ? `task:${task}` : !section ? (open ? 'threads' : 'new') : PROJECT_PAGES.includes(section) ? section : 'settings';
  return <DemoSheet height={900} folded={folded}><ProjectHomeView data={data} row={row} view={view} /></DemoSheet>;
}

export const projectHomeDemos: Demo[] = [
  {
    id: 'project-home', title: 'Project home page',
    note: 'A project folder, in the Agents view at /agents?item=home:LABEL: its companion\'s thread at the centre (its live status in the bar; it has no other place, #1736), and at a glance beside it what waits on a decision, the alerts, the latest results and the artifacts. Its panel beside the rail (#2010): « New task », the decisions, the threads, « New thread » on their label, with their tasks under them, the tasks of no thread (#2029) and the project\'s pages; the bar says where you are. Under 900 px the threads fill the page, its sections behind ☰.',
    render: () => <Home repos={false} />,
  },
  {
    id: 'project-home-repos', title: 'Project home page with two repos',
    note: 'A project with two repos under dev/: the decisions show a task\'s question in short and two proposals; the tasks under way in the panel under the thread that launched them (#2029), then those of no thread, a free session marked « Libre »; a click lights a task\'s line. Drag one onto a thread, on « Threads » for a new one or into « No thread », or use its menu ⋯ (#2040): the whole thread lights up, what is no target dims, Escape puts it back, and a message offers to see it or take it back.',
    render: () => <Home repos />,
  },
  {
    id: 'project-home-threads-tasks', title: 'Project home page, every task under its thread',
    note: 'No task out of the threads (#2029): « Hors fil » is not drawn.',
    render: () => <Home repos apart={false} />,
  },
  {
    id: 'project-home-thread-tasks', title: "Project home page, a thread's tasks",
    note: "The thread open, its tasks in place of its conversation (#2033): the switch in the page's only bar, with how many are under way; a card each, on the field's edges, what waits on you first (decided on the card, as in the column beside), then the work with its step and its command, then the PRs ready with the companion's verdict; those over folded at the foot. The field does not move from one view to the other, and a message sent goes back to the conversation. The bar says where the thread stands (its agents in the title), reads aloud, a click on its title renames it in place (#2034), and its menu ⋯ holds its messages, « Rename », the fresh start and « Close the thread ».",
    render: () => <Home repos work view="tasks" />,
  },
  {
    id: 'project-home-phone-thread-tasks', title: "Project home page on a phone, a thread's tasks",
    note: 'The switch on the whole width under the title (#2033), which « Rename » in ⋯ makes a field (#2034); back to the threads on the left, the sections on the right.',
    render: () => <Home repos phone work view="tasks" />,
  },
  {
    id: 'project-home-folded', title: 'Project home page, its panel folded',
    note: 'The panel folded (#2010): the page takes the whole width, its bar keeps the button that opens it again.',
    render: () => <Home repos folded />,
  },
  {
    id: 'project-home-decisions', title: 'Project home page, Decisions',
    note: 'The panel\'s « Decisions » line (#2010, &tab=decisions): the column at a glance has the whole page, the decisions first, a row each.',
    render: () => <Home repos tab="decisions" />,
  },
  {
    id: 'project-home-background', title: 'Project home page, the companion available with work in the background',
    note: 'Its turn ended on a sub-agent still running (#1863): the bar says « Disponible · travail en arrière-plan » rather than « Travail », the field free; your next message goes to it at once.',
    render: () => <Home repos background />,
  },
  {
    id: 'project-home-phone-background', title: 'Project home page on a phone, the companion available with work in the background',
    note: 'At 390 px, the same bar.',
    render: () => <Home repos phone background />,
  },
  {
    id: 'project-home-deck-empty', title: 'Project home page, nothing to decide',
    note: 'Every card answered: the list gives way to « Rien à décider », the companion telling you here when one comes.',
    render: () => <Home repos cards={false} />,
  },
  {
    id: 'project-home-deck-point', title: "Project home page, a task's question on top",
    note: "A task's question heads the list, a row like the proposals: « Répondre » opens it in large, its answers and a field in sight.",
    render: () => <Home repos withPoint />,
  },
  {
    id: 'project-home-artifacts-none', title: 'Project home page without artifacts',
    note: 'No artifact yet: the block says so in one line, without growing the rail (#1728).',
    render: () => <Home repos={false} artifacts={[]} />,
  },
  {
    id: 'project-home-artifacts-loading', title: 'Project home page, artifacts loading',
    note: 'While the artifacts load, grey lines at their height: nothing jumps when they come (#1728).',
    render: () => <Home repos={false} artifacts={null} />,
  },
  {
    id: 'project-home-artifacts-tab', title: 'Project home page, Artifacts tab',
    note: 'No card around it (#1757): the kinds with their counts and the search on one line (#2022), then every artifact of the project and of its repos as a drawing of its kind; a click opens it in the viewer in place (versions, download, copy into the folder, delete), « Artefacts / its name » leading back.',
    render: () => <Home repos tab="artifacts" />,
  },
  {
    id: 'project-home-files-tab', title: 'Project home page, Files tab',
    note: 'The crumbs and the filter on one line, New file and Upload in the page\'s bar (#2022); one row per entry on the pane (its chevron, kind, name, last change, size or count), ⋯. A folder unfolds in place (#1757).',
    render: () => <Home repos tab="files" />,
  },
  {
    id: 'project-home-repos-tab', title: 'Project home page, Repos tab',
    note: 'One row per repo (#1757): its name and the main one marked, its folder, its branch, its tasks and PRs; .env and Environment open under the row, ⋯ its dev URL, Actions, settings, removal. Add a repo, in the page\'s bar, opens its form under the tools.',
    render: () => <Home repos tab="repos" />,
  },
  {
    id: 'project-home-routines-tab', title: 'Project home page, Routines tab',
    note: 'One row per routine (#1757, #2022) under the columns\' names: its switch, cadence, next run, last state. ▶ runs it now: the dot goes « en cours », then « à l\'instant ». A click opens it like a FAQ, its head line in place: its description, Run now, Last run, Edit.',
    render: () => <Home repos tab="routines" />,
  },
  {
    id: 'project-home-phone-routines', title: 'Project home page on a phone, Routines tab',
    note: 'At 390 px a routine keeps its switch, its name, its state, ▶ and ⋯; its detail opens under it the same way.',
    render: () => <Home repos phone tab="routines" />,
  },
  {
    id: 'project-home-phone', title: 'Project home page on a phone',
    note: 'Under 900 px (#1736): the companion\'s chat fills the page, its field at the bottom, the keyboard pushing it up; the Project tab, beside Artifacts, Files, Repos and Routines, carries the count of the decisions waiting on you.',
    render: () => <Home repos phone />,
  },
  {
    id: 'project-home-settings', title: 'Project home page, Settings tab',
    note: 'The settings in place (#1752, #1757): the sections in the tools, then one column of rows, a label, its value, its action; the repos are the Repos tab\'s. /project/LABEL?tab=… opens it on that section.',
    render: () => <Home repos tab="settings" />,
  },
  {
    id: 'project-home-phone-settings', title: 'Project home page on a phone, Settings tab',
    note: 'At 390 px the same rows, a label narrower, a field under its label.',
    render: () => <Home repos phone tab="settings" />,
  },
  {
    id: 'project-home-phone-project', title: 'Project home page on a phone, Project tab',
    note: 'The rail in one column that scrolls by itself: decisions, tasks under way, results, recent files, artifacts. The chat stays where it was underneath, back to it in an instant.',
    render: () => <Home repos phone tab="project" />,
  },
];
