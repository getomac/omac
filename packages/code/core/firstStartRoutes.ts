// omac — the routes of the guided first start (#1887, docs/COCKPIT.md § Premiers pas): whether the cockpit opens on it,
// where she stands, and its moves. Her project is made here once Claude is connected: a folder with no repo under the
// projects dir, declared with the project manager's metier, then its arrival (`omac prim project-arrive`) starts its
// companion on the setup's presentation. Then what she hands to omac (#2100), her GitHub repositories (#2096, firstStartRepos.ts), her clients and her
// first triage (#1896, firstTriage.ts). Imported by routes.ts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prim } from '@omac/base/prim.ts';
import { Refused as ResourceRefused } from '@omac/base/projectResources.ts';
import { declaredProjects, saveProject, writeProjection } from '@omac/base/projectSettings.ts';
import { PREVIEW, Refused, STATE, db, lang, now, omac, snapshotOf, type Row } from '@omac/base/state.ts';
import { mountRoutes } from '@omac/cockpit/api.ts';
import { PHONE_LINKS } from '@omac/cockpit/phoneLink.ts';
import { heldCancel, heldQuiet, holdMessage } from '@omac/agents/held.ts';
import { CredentialUnavailable, credential } from '@omac/conversation/credentials.ts';
import { gmailLabelCounts, gmailLabelNames, type LabelCount } from '@omac/conversation/sourceCards.ts';
import { checkConnectors, connectorOf, readConfirmed } from '@omac/conversation/sources.ts';
import { z } from 'zod';
import {
  Refused as StepRefused, askRepos, askTriage, clientNames, finish, firstStartOf, firstStartShown, goTo, leave, projectSlug, proposeLabels, saveClients, setName, setRoot, setUsage, skip, usageBlock,
} from './firstStart.ts';
import { cloneRepos, parseRepos, reposSettled } from './firstStartRepos.ts';
import { checkTools } from './firstStartTools.ts';
import { advanceTask, handTask, readAgain, retryTask, taskScreen } from './firstTask.ts';
import { advanceTriage, restReports, triageProgress } from './firstTriage.ts';

// The project manager's metier (metiers/chef-de-projet.md): mails, calendar, Asana, Slack, and the incoming triage.
const METIER = 'chef-de-projet';

const BODIES = {
  name: z.object({ name: z.string() }, { error: 'name: her first name' }),
  project: z.object({ label: z.string().min(1).max(80) }, { error: 'label: the project name' }),
  step: z.object({ step: z.string() }, { error: 'step: welcome, usage, code, google, tools, clients, triage, task or phone' }),
  usage: z.object({ usage: z.array(z.string()) }, { error: 'usage: a list of code, projects and daily' }),
  skip: z.object({ service: z.string() }, { error: 'service: google, slack or asana' }),
  repos: z.object({ repos: z.array(z.string()) }, { error: 'repos: a list of owner/name' }),
  task: z.union([z.object({ root: z.string(), number: z.string() }), z.object({ root: z.string(), title: z.string(), body: z.string().max(60_000) }), z.object({ retry: z.literal(true) })], { error: 'root and number, root, title and body, or retry' }),
  names: z.object({ text: z.string().max(5000) }, { error: 'text: the clients she names' }),
  label: z.object({ label: z.string().min(1).max(225) }, { error: 'label: a Gmail label' }),
  clients: z.object({ clients: z.array(z.object({ name: z.string(), label: z.string() })) }, { error: 'clients: a list of {name, label}' }),
};

const refusing = <T>(move: () => T): T => {
  try {
    return move();
  } catch (error) {
    if (error instanceof StepRefused || error instanceof ResourceRefused) throw new Refused(error.message);
    throw error;
  }
};

async function projectRoots(): Promise<string[]> {
  const rows = ((await snapshotOf(['projects'])).projects ?? []) as Row[];
  const roots = [...declaredProjects(db()).map((project) => project.root), ...rows.filter((row) => row.kind !== 'repo' && !!row.root).map((row) => row.root)];
  return [...new Set(roots.map((root) => {
    try {
      return fs.realpathSync(root);
    } catch {
      return root;
    }
  }))];
}

async function projectsDir(): Promise<string> {
  const { code, out } = await omac(['config', 'get', 'OMAC_PROJECTS_DIR'], { timeout: 30, data: true });
  const dir = code === 0 ? out.trim() : '';
  return (dir || '~/Projets').replace(/^~(?=\/|$)/, os.homedir());
}

// Her project, made once: its folder (with dev/, as the Projects view makes one), declared with the metier, then its arrival.
async function makeProject(label: string): Promise<string> {
  const known = firstStartOf(db());
  if (known?.root) return known.root;
  const root = path.join(await projectsDir(), projectSlug(label));
  fs.mkdirSync(path.join(root, 'dev'), { recursive: true });
  const real = fs.realpathSync(root);
  if (!declaredProjects(db()).some((project) => project.root === real)) {
    saveProject(db(), { label, root: real, settings: { PROJECT_BOT_METIER: METIER } });
    writeProjection(db(), STATE);
  }
  setRoot(db(), real, now());
  const arrived = await prim('project-arrive', [real, 'first-start'], {}, 120);
  if (arrived.outcome !== 'done') console.error(`omac serve: first start: the arrival of ${real}: ${arrived.error}`);
  return real;
}

// Her Gmail labels and how many mails each one asked for got in the last month; absent without a Google account, failed
// when Google did not answer: her clients are named all the same. Read through Claude (#2130), her labels are those of its
// last read, one made now when there is none, and no mail is counted.
const LABEL_DAYS = 30;
type Labels = { google: 'ok' | 'absent' | 'failed'; labels: string[] };
const googleToken = () => credential(firstStartOf(db())?.root ?? '', 'google', { db: db(), stateDir: STATE });

async function claudeLabels(root: string): Promise<Labels | null> {
  if (!connectorOf(db(), root, 'gmail')) return null;
  await readConfirmed({ db: db(), stateDir: STATE }, root);
  const row = connectorOf(db(), root, 'gmail');
  return row?.readAt ? { google: 'ok', labels: row.labels } : { google: 'failed', labels: [] };
}

async function gmailLabels(): Promise<Labels> {
  const said = await claudeLabels(firstStartOf(db())?.root ?? '');
  if (said) return said;
  try {
    return { google: 'ok', labels: await gmailLabelNames(await googleToken(), fetch) };
  } catch (error) {
    if (error instanceof CredentialUnavailable) return { google: 'absent', labels: [] };
    console.error(`omac serve: first start: the Gmail labels: ${(error as Error).message}`);
    return { google: 'failed', labels: [] };
  }
}

async function labelCounts(labels: string[]): Promise<Record<string, LabelCount>> {
  if (!labels.length) return {};
  try {
    return await gmailLabelCounts(await googleToken(), labels, now() - LABEL_DAYS * 86_400, fetch);
  } catch {
    return {};
  }
}

// Whether Claude has its own access to Gmail (its claude.ai connector), asked to Claude itself: what puts an accepted
// answer in her drafts, and lets the triage read the message it prepares an answer to.
async function draftsAccess(root: string): Promise<'connected' | 'absent' | 'unknown'> {
  const { code, out } = await omac(['project', 'connectors', root, '--check', 'Gmail'], { timeout: 120, data: true });
  const said = out.trim();
  return code === 0 && (said === 'connected' || said === 'absent') ? said : 'unknown';
}

// Her assistant started before the question: her answer goes with her next message to it, without a turn of its own. The
// last answer alone, once.
const TOLD = 'The user answered the setup screen.';
function tellUsage(root: string) {
  const text = `${TOLD} ${usageBlock(db(), root).replace(/^## /, '')}`;
  const waiting = heldQuiet(db(), root).filter((one) => one.text.startsWith(TOLD));
  if (waiting.some((one) => one.text === text)) return;
  for (const { id } of waiting) heldCancel(db(), id);
  holdMessage(db(), root, text, now(), true);
}

const goOn = () => void lang().then(() => advanceTriage()).catch((error) => console.error(`omac serve: first triage: ${error}`));
const onTask = () => void advanceTask().catch((error) => console.error(`omac serve: first task: ${error}`));

// phone: the one linked during the last step opens on the cockpit, not on the computer's steps. read: what Claude reads for
// her already (#2130), known without asking it again.
mountRoutes((app, { route, send, checked }) => {
  app.get('/api/first-start', route(async (req, res, call) => {
    const state = reposSettled(db());
    const phone = !!state && !PREVIEW && PHONE_LINKS.linked(call.get('device'));
    const read = (['gmail', 'calendar'] as const).filter((card) => state?.root && connectorOf(db(), state.root, card));
    return send(req, res, 200, { ok: true, show: !phone && firstStartShown(state, await projectRoots()), state, read });
  }));

  app.post('/api/first-start/name', route(async (req, res, call) => {
    const { name } = checked(call, BODIES.name);
    const state = refusing(() => setName(db(), name, now()));
    const saved = await omac(['config', 'set', 'OMAC_USER_NAME', state.name], { timeout: 30 });
    if (saved.code !== 0) return send(req, res, 500, { ok: false, output: saved.out });
    return send(req, res, 200, { ok: true, state });
  }));

  app.post('/api/first-start/project', route(async (req, res, call) => {
    const { label } = checked(call, BODIES.project);
    const root = await makeProject(label.trim());
    return send(req, res, 200, { ok: true, root, state: firstStartOf(db()) });
  }));

  app.post('/api/first-start/step', route((req, res, call) => {
    const { step } = checked(call, BODIES.step);
    return send(req, res, 200, { ok: true, state: refusing(() => goTo(db(), step, now())) });
  }));

  // What she hands to omac: kept, told to her assistant, and her next step.
  app.post('/api/first-start/usage', route((req, res, call) => {
    const { usage } = checked(call, BODIES.usage);
    const before = firstStartOf(db())?.usage?.join();
    const state = refusing(() => setUsage(db(), usage, now()));
    if (state.usage?.join() !== before) tellUsage(state.root);
    return send(req, res, 200, { ok: true, state });
  }));

  app.post('/api/first-start/skip', route((req, res, call) => {
    const { service } = checked(call, BODIES.skip);
    return send(req, res, 200, { ok: true, state: refusing(() => skip(db(), service, now())) });
  }));

  // The repositories her GitHub account reads; gh's own words when it cannot.
  app.get('/api/first-start/repos', route(async (req, res) => {
    const { code, out } = await omac(['github', 'repos'], { timeout: 60, data: true });
    return send(req, res, 200, code === 0 ? { ok: true, repos: parseRepos(out) } : { ok: false, output: out });
  }));

  // Those she chose, cloned from now on: her screen follows them in /api/first-start.
  app.post('/api/first-start/repos', route((req, res, call) => {
    const { repos } = checked(call, BODIES.repos);
    reposSettled(db());
    const state = refusing(() => askRepos(db(), repos, now()));
    void cloneRepos().catch((error) => console.error(`omac serve: first start: the clones: ${error}`));
    return send(req, res, 200, { ok: true, state });
  }));

  // Her clients as she names them, each with the label proposed: nothing is written before /clients.
  app.post('/api/first-start/propose', route(async (req, res, call) => {
    const names = clientNames(checked(call, BODIES.names).text);
    const { google, labels } = await gmailLabels();
    const clients = proposeLabels(names, labels);
    return send(req, res, 200, { ok: true, google, labels, clients, counts: await labelCounts(clients.map((client) => client.label).filter(Boolean)) });
  }));

  app.post('/api/first-start/label-count', route(async (req, res, call) => {
    const { label } = checked(call, BODIES.label);
    return send(req, res, 200, { ok: true, count: (await labelCounts([label]))[label] ?? null });
  }));

  // Her clients confirmed: kept, their labels given to her project, and her first triage started.
  app.post('/api/first-start/clients', route((req, res, call) => {
    const clients = checked(call, BODIES.clients).clients;
    const state = refusing(() => {
      saveClients(db(), clients);
      writeProjection(db(), STATE);
      return askTriage(db(), now());
    });
    goOn();
    return send(req, res, 200, { ok: true, state });
  }));

  // Asked every two seconds by her screen: it also takes the triage its next step.
  app.get('/api/first-start/triage', route((req, res) => {
    goOn();
    return send(req, res, 200, { ok: true, triage: triageProgress(db()) });
  }));

  app.post('/api/first-start/triage', route((req, res) => {
    const state = refusing(() => askTriage(db(), now()));
    goOn();
    return send(req, res, 200, { ok: true, state });
  }));

  // Her first task (#2102): asked every two seconds by her screen while something moves, which also takes its next step.
  app.get('/api/first-start/task', route((req, res) => {
    reposSettled(db());
    onTask();
    return send(req, res, 200, { ok: true, ...taskScreen(db()) });
  }));

  // One proposed, or what she wrote, handed to an agent: the only launch of this screen. Handed already, the same is given back.
  app.post('/api/first-start/task', route((req, res, call) => {
    const given = checked(call, BODIES.task);
    if ('retry' in given) retryTask();
    else refusing(() => handTask(given));
    return send(req, res, 200, { ok: true, ...taskScreen(db()) });
  }));

  // The issues read again: GitHub did not answer, or another task than the one that did not leave.
  app.post('/api/first-start/task/read', route((req, res) => {
    readAgain();
    onTask();
    return send(req, res, 200, { ok: true, ...taskScreen(db()) });
  }));

  app.get('/api/first-start/drafts', route(async (req, res) => {
    const root = firstStartOf(db())?.root;
    return send(req, res, 200, { ok: true, drafts: root ? await draftsAccess(root) : 'unknown' });
  }));

  // Gmail and her calendar by Claude's own connectors (#2130), asked to Claude now; what it has is read from then on.
  app.get('/api/first-start/google', route(async (req, res) => {
    const root = firstStartOf(db())?.root;
    if (!root) throw new Refused('no project yet');
    const states = await checkConnectors(db(), root, now());
    void readConfirmed({ db: db(), stateDir: STATE }, root).catch((error) => console.error(`omac serve: first start: her mails: ${error}`));
    return send(req, res, 200, { ok: true, states });
  }));

  // Those of Linear, Jira and Notion her step offers, asked to Claude together; those it has go to her assistant, whose next session gets them.
  app.post('/api/first-start/tools', route(async (req, res) => {
    const state = firstStartOf(db());
    if (!state?.root) throw new Refused('no project yet');
    const { tools, given } = await checkTools(db(), state.root, METIER, state.uses);
    if (given) writeProjection(db(), STATE);
    return send(req, res, 200, { ok: true, tools });
  }));

  app.post('/api/first-start/leave', route((req, res) => send(req, res, 200, { ok: true, state: leave(db(), now()) })));
  // Her assistant again, when it did not show (the screen's Relancer): started afresh on its presentation.
  app.post('/api/first-start/assistant', route(async (req, res) => {
    const known = firstStartOf(db());
    if (!known?.root) throw new Refused('no project yet');
    const arrived = await prim('project-arrive', [known.root, 'first-start'], {}, 120);
    if (arrived.outcome !== 'done') throw new Refused(arrived.error || 'its assistant did not start');
    return send(req, res, 200, { ok: true, state: known });
  }));
  app.post('/api/first-start/done', route((req, res) => {
    const state = finish(db(), now());
    restReports(db(), state, now());
    return send(req, res, 200, { ok: true, state });
  }));
});
