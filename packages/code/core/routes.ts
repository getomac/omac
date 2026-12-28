// omac — omac's routes on the cockpit's server (docs/BRICKS.md § 3, mountRoutes and onServerStart of
// packages/cockpit/core): the previews, the task's front, its activity and tests, the QA statistics, the notes of the
// tasks, the recaps, the environments, the proposals put off, the workflows and the issues; what the server starts for
// omac (the deliveries asked, the front relays, the companions' passes, the GitHub sync); the digest a companion's
// message carries and the board's verbs the Core runs. Given to the server by OMAC_SERVER_MODULES (packages/code/lib/project.sh),
// imported before it starts.

import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { checkedRoot, checkedText, known } from '@omac/base/actions.ts';
import { BUS } from '@omac/base/bus.ts';
import { JOBS, draftLabel, issueDraft, registerDraft } from '@omac/base/jobs.ts';
import { prim } from '@omac/base/prim.ts';
import { knownProject, projectSetting } from '@omac/base/projects.ts';
import { SCHEDULER } from '@omac/base/scheduler.ts';
import { Busy, KNOWN_DOMAINS, Refused, STATE, db, lang, now, omac, readText, snapshotOf, statePath, type Row } from '@omac/base/state.ts';
import { tableRows } from '@omac/base/store.ts';
import { declaredProjects, writeProjection } from '@omac/base/projectSettings.ts';
import { activityOf, parseGit } from '@omac/conversation/activity.ts';
import { postMessage } from '@omac/conversation/inbox.ts';
import { artifactFile } from '@omac/conversation/artifacts.ts';
import { TRANSCRIPTS, proofShots, proofShotTimes, reportOf } from '@omac/conversation/chat.ts';
import { factsOf, factsOfRoot } from '@omac/conversation/facts.ts';
import { trailOf } from '@omac/conversation/trail.ts';
import { mountRoutes, onPlanSentBack, onServerStart, onUserWrites, registerActRunner, setDigest, type Call } from '@omac/cockpit/api.ts';
import { z } from 'zod';
import { doingAt } from './batches.ts';
import './browserRoutes.ts';
import './firstStartRoutes.ts';
import { qaStats } from './calibration.ts';
import { coreAct } from './coreActs.ts';
import { deliveryJob, freeSession, startingDelivery, takeDeliveryRequests } from './deliver.ts';
import { digestFor, digestSent, orchestratorOf } from './digest.ts';
import { proofRow, shotFile } from './envProof.ts';
import { projectProof, startProof } from './envProofRun.ts';
import { Refused as EnvRefused, effectiveSource, keep as keepEnvironment, kept as keptEnvironment, trust, validate as validateEnvironmentFile, validation } from './envtrust.ts';
import { environmentYaml, parseEnvironment, type Environment } from './environment.ts';
import { fleetActivity, periodOf } from './fleetActivity.ts';
import { listed, probeFront } from './frontProbe.ts';
import { farRelay, RELAYS, relayKey, relayPort } from './frontRelay.ts';
import { startCompanionChannels } from './companionChannels.ts';
import { defaultFolders, metiersOf, migrateConnectors, migrateProjectMetiers, projectScope, revertMetier, saveMetier, setProjectConnectors, writeMetier, type MigratedCopy } from './metiers.ts';
import { resolveWorkspace, setWorkspaceConnectors, WorkspaceRefused } from '@omac/base/workspaces.ts';
import { accountId } from '@omac/agents/pool.ts';
import { overlaps, overlapsOf } from './overlap.ts';
import { parkedOf } from './parked.ts';
import { mergedCleanPass } from './mergedCleanPass.ts';
import { passDecisions, passEvents, tellPlanSentBack } from './passes.ts';
import { closeThread, companionThreads, moveThread, giveTask, reopenThread, startThreads, threadsApart, undoGive } from './threadsPass.ts';
import { threadNamed } from './companionThreads.ts';
import { migrateProjectKeys } from './projectKeys.ts';
import { PREVIEW_TYPES, previewFile, previewKey, previewList, previewPolicy } from './preview.ts';
import { addUpload, copyIntoProject, listFolder, listTree, makeFolder, moveEntry, readFile, removeEntry, writeText } from './projectFiles.ts';
import { dismiss } from './proposals.ts';
import { listRecaps, markSeen, recapShot, recapTranscript } from './recap.ts';
import { GITHUB } from './sync.ts';
import { detectTestCommandAt } from './testCommand.ts';
import { latestTest } from './testRuns.ts';
import { issueCreate, issueEdit } from './verbs.ts';
import { startWorkflowJob, workflowLaunch, workflowListing, checkedRef } from './workflows.ts';
import { Refused as WatchRefused, WATCH_CHANNELS, WATCH_EVENTS, WATCH_TARGETS, addWatch, parseDuration, parseWhen, removeWatch } from './watches.ts';
import { HANDS, Refused as LineRefused, addLine, doneLines, editLine, getLine, handLine, isProject, leaveOpen, removeLine, restoreLine, tickLine, type Line } from './checklist.ts';
import { failedPass, passLines, takeBack } from './checklistRuns.ts';
import { closeFailure, closeTask, handTask, myTasks } from './taskSources.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import './register.ts';
import { folderWritten, useFolderCommits } from '@omac/base/folderGit.ts';
import { watchFolder } from '@omac/base/watch.ts';

// The metiers' folders with the workspace ID's own (#1684), an unknown one read as Travail; the common ones alone without.
const workspaceFolders = (id: string | undefined) => (id ? { ...defaultFolders(), workspace: resolveWorkspace(db(), id).id } : defaultFolders());

type Request = http.IncomingMessage;
type Response = http.ServerResponse;

const PREVIEW_ROUTE = /^\/api\/preview\/([0-9a-f]{32})\/(.+)$/;
const ONE_LINE = 'key: one line';
const METIER_WORDS = z.array(z.string().regex(/^\S{1,200}$/)).max(100);
const METIER_EXTRA = {
  skills: METIER_WORDS.optional(),
  routines: z.array(z.object({ name: z.string().trim().min(1).max(200), cron: z.string().trim().min(1).max(100), prompt: z.string().trim().min(1).max(20_000) }).strict()).max(50).optional(),
};

// A metier drafted from a few words (#1491): `omac metier draft ROOT IDEA_FILE` prints it as the editor opens it.
registerDraft('metier', {
  command: ['metier', 'draft'],
  title: (project, idea) => `AI metier for ${project}: “${draftLabel(String((JSON.parse(idea) as { words?: string }).words ?? ''))}”`,
  said: (project) => `AI metier ready for ${project}: review it before saving`,
});

const BODIES = {
  dismissal: z.object({
    key: z.string({ error: ONE_LINE }).regex(/^[^\t\n\r]{1,400}$/, { error: ONE_LINE }),
    kind: z.enum(['later', 'refuse'], { error: 'kind: later or refuse' }),
    revision: z.unknown().transform((value) => (typeof value === 'string' ? value : '')).pipe(z.string().regex(/^[^\t\n\r]{0,400}$/, { error: 'revision: one line' })),
  }, { error: ONE_LINE }),
  environmentValidate: z.object({ root: z.string(), sha: z.string().regex(/^[0-9a-f]{64}$/) }),
  environmentPropose: z.object({ root: z.string(), yaml: z.string().min(1).max(100_000) }),
  environmentProve: z.object({ root: z.string().min(1).max(4000), machine: z.string().min(1).max(200) }),
  environmentKeep: z.object({ root: z.string(), yaml: z.string().min(1).max(60_000) }),
  metierCreate: z.object({ name: z.string().min(1).max(64), description: z.string().trim().min(1).max(400), prompt: z.string().trim().min(1).max(50_000), ...METIER_EXTRA, model: z.string().max(64).optional(), connectors: METIER_WORDS.optional(), workspace: z.string().max(64).optional() }),
  metierSave: z.object({ name: z.string().min(1).max(64), description: z.string().trim().min(1).max(400), prompt: z.string().trim().min(1).max(50_000), model: z.string().max(64), connectors: METIER_WORDS, ...METIER_EXTRA, triage: z.string().max(50_000).optional(), workspace: z.string().max(64).optional() }),
  metierDraft: z.object({ root: z.string().min(1), words: z.string().trim().min(1).max(4000), current: z.string().max(60_000).optional(), name: z.string().max(64).optional() }),
  metierRevert: z.object({ name: z.string().min(1).max(64) }),
  metierConnectors: z.object({ root: z.string().min(1), name: z.string().min(1).max(64), add: METIER_WORDS, remove: METIER_WORDS }),
  workspaceConnectors: z.object({ workspace: z.string().min(1).max(64), name: z.string().min(1).max(64), add: METIER_WORDS, remove: METIER_WORDS }),
  watchAdd: z.object({ root: z.string().min(1), targetKind: z.enum(WATCH_TARGETS), target: z.string().max(4000), event: z.enum(WATCH_EVENTS).optional(), channels: z.array(z.enum(WATCH_CHANNELS)).min(1).max(4), label: z.string().max(400).optional(), instruction: z.string().max(2000).optional(), at: z.string().max(40).optional(), in: z.string().max(20).optional(), after: z.string().max(20).optional() }),
  watchRemove: z.object({ id: z.int() }),
  checklistAdd: z.object({ root: z.string().min(1), title: z.string(), note: z.string().optional(), due: z.string().optional() }),
  checklistEdit: z.object({ id: z.int(), title: z.string().optional(), note: z.string().optional(), due: z.string().optional() }),
  checklistTick: z.object({ id: z.int(), done: z.boolean() }),
  checklistLine: z.object({ id: z.int() }),
  checklistHand: z.object({ id: z.int(), to: z.enum(HANDS) }),
  myTaskClose: z.object({ source: z.string().min(1).max(40), id: z.string().min(1).max(200), done: z.boolean() }),
  myTaskHand: z.object({ source: z.string().min(1).max(40), id: z.string().min(1).max(200), to: z.enum(HANDS), root: z.string().max(4000).optional() }),
  threadRename: z.object({ path: z.string().min(1).max(4000), thread: z.string().min(1).max(64), name: z.string().max(4000) }),
  threadMove: z.object({ path: z.string().min(1).max(4000), thread: z.string().min(1).max(200), before: z.string().max(200) }),
  threadGive: z.object({ path: z.string().min(1).max(4000), task: z.string().min(1).max(4000), thread: z.string().max(64) }),
  threadGiveUndo: z.object({ path: z.string().min(1).max(4000), given: z.int().positive() }),
  threadClose: z.object({ path: z.string().min(1).max(4000), thread: z.string().min(1).max(200) }),
  projectFileWrite: z.object({ root: z.string(), path: z.string().min(1).max(1000), text: z.string() }),
  projectFileMove: z.object({ root: z.string(), from: z.string().min(1).max(1000), to: z.string().min(1).max(1000) }),
  projectFilePath: z.object({ root: z.string(), path: z.string().min(1).max(1000) }),
  projectArtifactCopy: z.object({ root: z.string(), id: z.number().int().positive(), version: z.number().int().positive().optional(), replace: z.boolean().optional() }),
  recapsSeen: z.union([z.object({ all: z.literal(true) }), z.object({ root: z.string(), number: z.int() })]),
};

// When /api/front last had listeners.tsv read again for a task (seconds), and how long before it may again.
const portsAsked = new Map<string, number>();
const PORTS_AGAIN = 30;

// The board's verbs the Core runs by their primitive (packages/code/core/coreActs.ts): git reads, loop controls, an issue's edit.
registerActRunner(coreAct);

// A text the user sends a project's companion carries what moved in its project without it (packages/code/core/digest.ts).
setDigest((tasks, verb, target, at) => {
  const orchestrator = orchestratorOf(tasks, verb, target);
  if (!orchestrator) return null;
  return { root: orchestrator.root, line: digestFor(db(), orchestrator.root, at, orchestrator.project ?? ''), sent: () => digestSent(db(), orchestrator.root, at) };
});

// The user writing to a task's agent takes the task off the autopilot (#1068); the loop notes it, a task outside the loop ignores it.
onUserWrites((taskPath) => {
  omac(['loop', 'takeover', taskPath], { cwd: taskPath }).catch((error) => console.error(`omac serve: takeover of ${taskPath}: ${error}`));
});

onPlanSentBack((sent) => void tellPlanSentBack(sent).catch((error) => console.error(`omac serve: plan sent back: ${error}`)));

mountRoutes((app, { route, send, queryOf, checked, anObject, act, readBody, contentLength, UPLOAD_MAX, openRead, rawBody, page }) => {
  page('dashboard', 'agents', 'project', 'board', 'canvas', 'loops', 'backlog', 'proposals', 'done', 'reviews');
  // A preview is opened by its key: an iframe sends no header.
  openRead(PREVIEW_ROUTE);
  rawBody('/api/issue/attach');
  rawBody('/api/project/files/upload');

  app.get('/api/preview/:key{[0-9a-f]{32}}/:file{.+}', route(async (req, res, call) => {
    const [, key, relative] = PREVIEW_ROUTE.exec(call.req.path)!;
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    const task = tasks.find((one) => one.main !== '1' && previewKey(one.path) === key);
    if (!task) return send(req, res, 404, { error: 'no such preview' });
    const file = previewFile(task.path, relative);
    if (file === 'forbidden') return send(req, res, 403, { error: 'outside the worktree' });
    if (file === 'missing') return send(req, res, 404, { error: 'no such file' });
    return send(req, res, 200, file.body, { kind: file.kind, headers: [['Content-Security-Policy', previewPolicy()]] });
  }));

  app.get('/api/workflows', route(async (req, res) => {
    const query = queryOf(req);
    try {
      const root = await checkedRoot(query.get('root') ?? '');
      const ref = query.get('ref') ? checkedRef(query.get('ref')) : '';
      return send(req, res, 200, { ok: true, ...(await workflowListing(root, ref)) });
    } catch (error) {
      if (error instanceof Refused) throw error;
      return send(req, res, 200, { ok: false, output: error instanceof Error ? error.message : String(error) });
    }
  }));

  app.get('/api/previews', route(async (req, res) => {
    const taskPath = queryOf(req).get('path') ?? '';
    const tasks = known(await snapshotOf(KNOWN_DOMAINS));
    if (!tasks.path.has(taskPath)) return send(req, res, 404, { error: 'no such task' });
    let files: string[] = [];
    if (tasks.worktree.has(taskPath)) {
      const listed = await act('previews', [taskPath]);
      files = previewList(typeof listed.output === 'string' ? listed.output : '');
    }
    const report = (await reportOf(taskPath))?.report;
    const attachments = (report?.files ?? []).map((one: { file: string; name: string }) => ({ file: one.file, name: one.name }));
    return send(req, res, 200, { ok: true, key: previewKey(taskPath), files, views: report?.views ?? [], shots: proofShots(taskPath), shotTimes: proofShotTimes(taskPath), attachments });
  }));

  // The task's front as its start goes (packages/code/core/frontProbe.ts): does it answer on localhost, does the address the
  // cockpit shows (the tailnet's once served) answer, may the cockpit frame it, and when it does not, why (#1808): the
  // first red hop here (front_hops), a worker's own reason (front_note). Only the front a task names.
  const frontWhy = async (task: Row, taskPath: string) => {
    if (task.worker && task.worker !== '-') return task.front_note && task.front_note !== '-' ? String(task.front_note) : '';
    const hops = await act('front-hops', [taskPath]);
    const said = (typeof hops.output === 'string' ? hops.output : '').trim().split('\n')[0] ?? '';
    return said.startsWith('ok ') ? '' : said;
  };
  app.get('/api/front', route(async (req, res) => {
    const taskPath = queryOf(req).get('path') ?? '';
    const task = ((await snapshotOf(['tasks'])).tasks as Row[]).find((row) => row.path === taskPath);
    if (!task) return send(req, res, 404, { error: 'no such task' });
    const urls = await act('front-urls', [taskPath]);
    const [local = '', shown = ''] = (typeof urls.output === 'string' ? urls.output : '').trim().split('\t');
    const url = shown || (task.front && task.front !== '-' ? String(task.front) : '');
    // No front yet (a task never launched one): an answer, not an error, as the Browser tab asks it of every task.
    if (!url) return send(req, res, 200, { ok: true, url: '', local: false, reachable: false, frameable: false });
    const [atLocal, atUrl] = await Promise.all([local && local !== url ? probeFront(local) : null, probeFront(url)]);
    const answers = (atLocal ?? atUrl).reachable;
    // The board learns the front runs from listeners.tsv: read it again now, not at the `ports` worker's next pass,
    // minutes away; the `observe` worker, which reads that file, then gives the task's row its port and its front.
    // Once in a while for a front the list never places in its checkout (one served from a container).
    if (answers && now() - (portsAsked.get(taskPath) ?? 0) > PORTS_AGAIN && !listed(readText(path.join(STATE, 'listeners.tsv')) ?? '', taskPath)) {
      portsAsked.set(taskPath, now());
      SCHEDULER.trigger('ports', 'front');
    }
    const frontPort = Number(/^https?:\/\/localhost:(\d+)/.exec(local)?.[1]);
    const relay = relayPort(frontPort);
    const relayed = relay !== null && RELAYS.has(frontPort);
    // The page the iframe opens: through the relay on a Mac (the tailnet's address already goes through it).
    const frame = relayed && url === local ? url.replace(`:${frontPort}`, `:${relay}`) : url;
    const why = atUrl.reachable ? '' : await frontWhy(task, taskPath);
    const far = task.worker && task.worker !== '-' && atUrl.reachable ? await farRelay(url) : null;
    const { key, port } = far ?? { key: relayed ? relayKey(frontPort) : '', port: frontPort ? String(frontPort) : '' };
    return send(req, res, 200, { ok: true, url, frame, key, port, local: answers, ...atUrl, ...(why ? { why } : {}) });
  }));

  // What the agent did, rebuilt from its transcript, the branch's git and the test runs (core/activity.ts): no model.
  app.get('/api/activity', route(async (req, res) => {
    const taskPath = queryOf(req).get('path') ?? '';
    const task = ((await snapshotOf(['tasks'])).tasks as Row[]).find((row) => row.path === taskPath && row.main !== '1');
    if (!task) return send(req, res, 404, { error: 'no such task' });
    const [transcript, listed] = await Promise.all([
      TRANSCRIPTS.read(taskPath),
      act('activity', [taskPath]),
    ]);
    const projectTest = projectSetting(db(), task.root, 'PROJECT_TEST');
    const run = latestTest(db(), STATE, taskPath, task.head ?? '');
    const messages = transcript.messages ?? [];
    const activity = activityOf({ messages, git: parseGit(typeof listed.output === 'string' ? listed.output : ''), task, testRun: run, projectTest });
    const report = (await reportOf(taskPath))?.report;
    const undelivered = report && report.undelivered ? { kind: String(report.undelivered), reason: String(report.question ?? report.summary ?? '') } : null;
    const need = ((await snapshotOf(['loop'])).loop as Row[]).find((row) => row.path === taskPath)?.need ?? '';
    const working = task.stage === 'working' && task.agent_status === 'working';
    return send(req, res, 200, { ok: true, ...activity, trail: trailOf({ messages, activity, task, undelivered, need: need === '-' ? '' : need, projectTest, working }) });
  }));

  // What the companion launched for each message of yours (#1745, packages/code/core/launched.ts): the chips under it.
  // A companion whose threads run apart (#1801): one thread per fork, its spans in the conversation shown (threadView.ts).
  // APART: whether its threads have a session of their own, which a task can be given to (#2040). THREADS and PARTIAL tell
  // a thread not read now from one that is gone (#2073).
  app.get('/api/launched', route(async (req, res) => {
    const taskPath = queryOf(req).get('path') ?? '';
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    const companion = tasks.find((row) => row.path === taskPath);
    if (!companion) return send(req, res, 404, { error: 'no such task' });
    const apart = companion.orchestrator === '1' && (await threadsApart(companion.root));
    const { exchanges, threads, partial } = await companionThreads(companion, tasks);
    return send(req, res, 200, { ok: true, apart, exchanges, threads, partial });
  }));

  // A thread closed by hand (#1977): it leaves the list (#1986), and one apart rests now, or once its turn is over
  // (closeThread). One of the main conversation is given by the id of the message that opened it.
  app.post('/api/thread/close', route(async (req, res, call) => {
    const { path: companion, thread } = checked(call, BODIES.threadClose, 'path and thread');
    if (!(await closeThread(companion, thread))) return send(req, res, 409, { ok: false, output: 'this thread cannot be closed now' });
    return send(req, res, 200, { ok: true });
  }));

  // A close by hand taken back (« Undo »): the thread is listed again.
  app.post('/api/thread/reopen', route((req, res, call) => {
    const { path: companion, thread } = checked(call, BODIES.threadClose, 'path and thread');
    if (!reopenThread(companion, thread)) return send(req, res, 409, { ok: false, output: 'this thread is not closed' });
    return send(req, res, 200, { ok: true });
  }));

  // A thread apart named by hand (#2034), its first line back when NAME is empty: it is told to nobody.
  app.post('/api/thread/rename', route((req, res, call) => {
    const { path: companion, thread, name } = checked(call, BODIES.threadRename, 'path, thread and name');
    if (!threadNamed(db(), companion, thread, name)) return send(req, res, 409, { ok: false, output: 'this thread has no session of its own to name' });
    return send(req, res, 200, { ok: true });
  }));

  // A thread put above another, or last (#2073): its place in the list, the same on every device.
  app.post('/api/thread/move', route(async (req, res, call) => {
    const { path: companion, thread, before } = checked(call, BODIES.threadMove, 'path, thread and before');
    if (!(await moveThread(companion, thread, before))) return send(req, res, 409, { ok: false, output: 'no such thread any more' });
    return send(req, res, 200, { ok: true });
  }));

  // A task given to a thread apart, a new one or none (#2040), and that gesture undone.
  app.post('/api/thread/give', route(async (req, res, call) => {
    const { path: companion, task, thread } = checked(call, BODIES.threadGive, 'path, task and thread');
    const gave = await giveTask(companion, task, thread);
    if ('refused' in gave) return send(req, res, 409, { ok: false, output: gave.refused });
    return send(req, res, 200, { ok: true, ...gave });
  }));

  app.post('/api/thread/give/undo', route(async (req, res, call) => {
    const { path: companion, given } = checked(call, BODIES.threadGiveUndo, 'path and given');
    if (!(await undoGive(companion, given))) return send(req, res, 409, { ok: false, output: 'the task was moved again since' });
    return send(req, res, 200, { ok: true });
  }));

  // The Dashboard (#1473, #1768): the agents' turns by project, the deliveries and the merges per bucket of the period,
  // the same totals over the period before, the pull requests merged.
  app.get('/api/activity/fleet', route((req, res) => {
    const period = periodOf(queryOf(req).get('period'));
    return send(req, res, 200, { ok: true, period, ...fleetActivity(db(), period, now()) });
  }));

  app.get('/api/tests', route(async (req, res) => {
    const taskPath = queryOf(req).get('path') ?? '';
    const task = ((await snapshotOf(['tasks'])).tasks as Row[]).find((row) => row.path === taskPath && row.main !== '1');
    if (!task) return send(req, res, 404, { error: 'no such task' });
    const saved = projectSetting(db(), task.root, 'PROJECT_TEST');
    return send(req, res, 200, { ok: true, command: saved, detected: saved ? '' : detectTestCommandAt(task.root), run: latestTest(db(), STATE, taskPath, task.head ?? '') });
  }));

  app.get('/api/qa/stats', route((req, res) => {
    const query = queryOf(req);
    const root = query.get('root') ?? '';
    if (!root) return send(req, res, 400, { ok: false, output: 'root is required' });
    const days = Math.min(Math.max(Number(query.get('days')) || 30, 1), 365);
    return send(req, res, 200, { ok: true, ...qaStats(db(), root, now(), days) });
  }));

  // What the card of a task shows of the other tasks (#1140): the tasks that change the same files, and the facts its
  // agent left for the orchestrator; on the orchestrator's own card, the facts of every task of its project.
  app.get('/api/task-notes', route(async (req, res) => {
    const taskPath = queryOf(req).get('path') ?? '';
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    const task = tasks.find((one) => one.path === taskPath);
    if (!task) return send(req, res, 404, { error: 'no such task' });
    const rows = tableRows(db(), 'task-facts').filter((row) => row.root === task.root);
    const orchestrator = task.orchestrator === '1';
    const facts = (orchestrator ? factsOfRoot(db(), task.root) : factsOf(db(), taskPath)).map((fact) => ({ path: fact.path, text: fact.text, at: fact.at, told: fact.told_at !== null }));
    return send(req, res, 200, { ok: true, same_files: orchestrator ? [] : overlapsOf(overlaps(rows), taskPath), facts });
  }));

  app.get('/api/recaps', route((req, res) => send(req, res, 200, { ok: true, recaps: listRecaps(db(), queryOf(req).get('root') || undefined) })));

  app.get('/api/recap/transcript', route(async (req, res) => {
    const query = queryOf(req);
    const transcript = await recapTranscript(db(), STATE, query.get('root') ?? '', Number(query.get('number')));
    if (!transcript) return send(req, res, 404, { error: 'no such transcript' });
    return send(req, res, 200, { ok: true, ...transcript });
  }));

  app.get('/api/recap/shot', route((req, res) => {
    const query = queryOf(req);
    const shot = recapShot(db(), STATE, query.get('root') ?? '', Number(query.get('number')), query.get('name') ?? '');
    if (shot === null) return send(req, res, 404, { error: 'no such capture' });
    return send(req, res, 200, shot, { kind: 'image/png' });
  }));

  // A project's .omac.yml in the Projects view (#1221, docs/ENVIRONMENTS.md § 8.3 and § 9.1): the file, its errors, the
  // settings outside the repository that contradict it, the detection's draft without a file, and whether it is the one the
  // user validated (only then does omac run its commands), with the text validated for the diff; the environment omac keeps
  // itself (#1809), and where the one omac runs comes from.
  async function environmentStatus(root: string) {
    if (!knownProject(db(), root)) return null;
    const answer = await prim('env-status', [root], {}, 120);
    if (answer.outcome !== 'done') throw new Refused(answer.error || 'could not read the project');
    const file = typeof answer.result.file === 'string' ? answer.result.file : null;
    const validated = validation(db(), root);
    const draft = answer.result.draft as { environment?: Environment } | null | undefined;
    const kept = keptEnvironment(db(), root);
    return {
      ...answer.result, file, draftYaml: draft?.environment ? environmentYaml(draft.environment) : undefined, validated, trust: trust(file, validated),
      kept, source: effectiveSource(kept, file, validated),
    };
  }

  app.get('/api/environment', route(async (req, res) => {
    const status = await environmentStatus(queryOf(req).get('root') ?? '');
    return status ? send(req, res, 200, { ok: true, ...status }) : send(req, res, 404, { error: 'no such project' });
  }));

  // Whether these repos' environments really start for an agent (#2059, packages/code/core/envProofRun.ts), a line per machine;
  // `fresh` reads each environment again first, so that a change just saved shows its proof as old.
  app.get('/api/environment/proof', route(async (req, res) => {
    const query = queryOf(req);
    const proofs = await Promise.all(query.getAll('root').slice(0, 30).map((root) => projectProof(root, query.get('fresh') === '1')));
    return send(req, res, 200, { ok: true, proofs: proofs.filter((proof) => proof !== null) });
  }));

  app.get('/api/environment/proof/shot', route((req, res) => {
    const query = queryOf(req);
    const shot = proofRow(db(), query.get('root') ?? '', query.get('machine') ?? '')?.shot;
    const body = shot ? fs.readFileSync(shotFile(STATE, shot)) : null;
    return body ? send(req, res, 200, body, { kind: 'image/png' }) : send(req, res, 404, { error: 'no such capture' });
  }));

  app.post('/api/environment/proof/run', route(async (req, res, call) => {
    const { root, machine } = checked(call, BODIES.environmentProve, 'root and machine');
    await startProof(root, machine);
    return send(req, res, 200, { ok: true, proof: await projectProof(root) });
  }));

  app.post('/api/proposal/dismiss', route((req, res, call) => {
    const { key, kind, revision } = checked(call, BODIES.dismissal);
    return send(req, res, 200, { ok: true, dismissed: dismiss(db(), key, kind, revision, now()) });
  }));

  app.post('/api/workflow/run', route(async (req, res, call) => {
    const data = checked(call, anObject);
    const root = await checkedRoot(data.root);
    let started;
    try {
      started = await workflowLaunch(root, data);
    } catch (error) {
      if (error instanceof Refused) throw error;
      return send(req, res, 200, { ok: false, output: error instanceof Error ? error.message : String(error) });
    }
    if (!started.ok) return send(req, res, 200, started);
    return send(req, res, 200, { ok: true, job: JOBS.publicJob(startWorkflowJob(started.launch)) });
  }));

  app.post('/api/issue/edit', route(async (req, res, call) => send(req, res, 200, await issueEdit(checked(call, anObject)))));

  app.post('/api/issue/draft', route(async (req, res, call) => send(req, res, 200, { ok: true, job: await issueDraft(checked(call, anObject)) })));

  app.post('/api/issue/create', route(async (req, res, call) => send(req, res, 200, await issueCreate(checked(call, anObject)))));

  app.post('/api/environment/validate', route(async (req, res, call) => {
    const { root, sha } = checked(call, BODIES.environmentValidate, 'root and sha (the fingerprint read)');
    const status = await environmentStatus(root);
    if (!status) return send(req, res, 404, { error: 'no such project' });
    if (typeof status.file !== 'string') throw new Refused('the project has no .omac.yml');
    try {
      validateEnvironmentFile(db(), STATE, root, status.file, sha, Date.now() / 1000);
    } catch (error) {
      if (error instanceof EnvRefused) throw new Refused(error.message);
      throw error;
    }
    return send(req, res, 200, { ok: true });
  }));

  // The environment omac keeps for a project, in the .omac.yml schema, never written in its repository (#1809): set by the
  // user in the Projects view, or by a companion's card they accepted.
  app.post('/api/environment/keep', route((req, res, call) => {
    const { root, yaml } = checked(call, BODIES.environmentKeep, 'root and yaml');
    if (!knownProject(db(), root)) return send(req, res, 404, { error: 'no such project' });
    try {
      return send(req, res, 200, { ok: true, kept: keepEnvironment(db(), STATE, root, yaml, Date.now() / 1000) });
    } catch (error) {
      if (error instanceof EnvRefused) throw new Refused(error.message);
      throw error;
    }
  }));

  app.post('/api/environment/propose', route(async (req, res, call) => {
    const { root, yaml } = checked(call, BODIES.environmentPropose, 'root and yaml');
    if (!knownProject(db(), root)) return send(req, res, 404, { error: 'no such project' });
    const parsed = parseEnvironment(yaml);
    if (!parsed.ok) throw new Refused(`.omac.yml: ${parsed.errors.join('; ')}`);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-env-'));
    try {
      fs.writeFileSync(path.join(folder, '.omac.yml'), yaml, { mode: 0o600 });
      const answer = await prim('env-propose', [root, path.join(folder, '.omac.yml')], {}, 120);
      if (answer.outcome !== 'done') throw new Refused(answer.error || 'could not propose the file');
      return send(req, res, 200, { ok: true, ...answer.result });
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }));

  // A metier written from the New agent screen (#1457) or + Metier: a common one, STATE/metiers/<name>.md (#1517), or the
  // workspace's own with workspace (STATE/metiers/<workspace>/<name>.md, #1684); what
  // the registry would refuse, or a name taken, is a 400 with why, nothing written.
  app.post('/api/metier/create', route(async (req, res, call) => {
    const { name, description, prompt, connectors, skills, model, routines, workspace } = checked(call, BODIES.metierCreate, 'name, description and prompt');
    const written = writeMetier(name, description, prompt, { connectors, skills, model, routines }, workspaceFolders(workspace));
    if (!written.ok) return send(req, res, 400, { ok: false, output: written.error });
    return send(req, res, 200, { ok: true, metier: { name: written.metier.name, description: written.metier.description, source: written.metier.source, workspace: written.metier.workspace } });
  }));
  // Settings › Metiers (#1490, common since #1517): the common metiers with their prompt, and the claude.ai connectors of a
  // Claude account (`omac project connectors`: those it has, those waiting for a sign-in on claude.ai, and its skills), named (accountId,
  // `claude-perso`). With workspace (#1684): its own metiers too, its account's connectors, and the connectors it changes
  // (workspaceConnectors, Settings › Workspaces). With root: the metiers its project may take, its workspace's
  // connectors applied (the project's page marks its own change on them), and its account's. Else the default account.
  // omac's own are read in its language, asked first: a change in Settings shows at once (#2120).
  app.get('/api/metiers', route(async (req, res) => {
    await lang();
    const asked = queryOf(req).get('root') ?? '';
    const root = asked ? await checkedRoot(asked) : '';
    const shown = queryOf(req).get('workspace') ?? '';
    const workspace = shown ? resolveWorkspace(db(), shown) : null;
    const dir = workspace?.settings.PROJECT_CLAUDE_CONFIG_DIR ?? '';
    const answer = await omac(root || !workspace ? ['project', 'connectors', root] : ['project', 'connectors', '--dir', dir], { timeout: 30 });
    let account: { known: string[]; auth: string[]; skills?: string[] } = { known: [], auth: [] };
    try {
      if (answer.code === 0) account = JSON.parse(answer.stdout ?? answer.out);
    } catch {
      account = { known: [], auth: [] };
    }
    if (root) {
      const scope = projectScope(db(), root);
      const claudeDir = projectSetting(db(), root, 'PROJECT_CLAUDE_CONFIG_DIR');
      return send(req, res, 200, { ok: true, ...metiersOf(scope.folders, scope.changes[0]), account, accountId: accountId('claude', claudeDir), workspace: scope.folders.workspace });
    }
    if (workspace) {
      return send(req, res, 200, { ok: true, ...metiersOf(workspaceFolders(workspace.id)), account, accountId: accountId('claude', dir), workspace: workspace.id, workspaceConnectors: workspace.connectors });
    }
    return send(req, res, 200, { ok: true, ...metiersOf(), account, accountId: 'claude' });
  }));
  // A metier saved from Settings › Metiers: the common file rewritten, omac's copied into the state folder, for every
  // project.
  app.post('/api/metier/save', route(async (req, res, call) => {
    const { name, description, prompt, model, connectors, skills, routines, triage, workspace } = checked(call, BODIES.metierSave, 'name, description, prompt, model and connectors');
    const saved = saveMetier(name, { description, prompt, model, connectors, skills, routines, triage }, workspaceFolders(workspace));
    if (!saved.ok) return send(req, res, 400, { ok: false, output: saved.error });
    return send(req, res, 200, { ok: true, metier: { name: saved.metier.name, source: saved.metier.source } });
  }));
  // A metier drafted by an agent from a few words, or a new draft of the one opened (its Markdown in current, the words
  // its instruction): a job whose output is the draft as JSON, root the project whose account and checkout it reads.
  // Nothing is written: the editor saves it.
  app.post('/api/metier/draft', route(async (req, res, call) => {
    const { root, words, current, name } = checked(call, BODIES.metierDraft, 'root and words');
    const idea = JSON.stringify({ words, current: current ?? '', name: name ?? '' });
    return send(req, res, 200, { ok: true, job: await JOBS.startDraft(await checkedRoot(root), idea, 'draft:metier') });
  }));
  // Back to omac's metier: the common copy removed.
  app.post('/api/metier/revert', route(async (req, res, call) => {
    const { name } = checked(call, BODIES.metierRevert, 'name');
    const reverted = revertMetier(name);
    if (!reverted.ok) return send(req, res, 400, { ok: false, output: reverted.error });
    return send(req, res, 200, { ok: true });
  }));
  // The connectors a workspace adds to or removes from a metier for its projects' agents (Settings › Workspaces, #1684).
  app.post('/api/workspace/metier-connectors', route(async (req, res, call) => {
    const { workspace, name, add, remove } = checked(call, BODIES.workspaceConnectors, 'workspace, name, add and remove');
    try {
      setWorkspaceConnectors(db(), { id: workspace, name, add, remove });
    } catch (error) {
      if (error instanceof WorkspaceRefused) return send(req, res, 400, { ok: false, output: error.message });
      throw error;
    }
    return send(req, res, 200, { ok: true });
  }));
  // The connectors a project adds to or removes from a common metier for its agents (Settings › Projects, #1517).
  app.post('/api/project/metier-connectors', route(async (req, res, call) => {
    const { root, name, add, remove } = checked(call, BODIES.metierConnectors, 'root, name, add and remove');
    const known = await checkedRoot(root);
    try {
      setProjectConnectors(db(), known, name, { add, remove });
    } catch (error) {
      return send(req, res, 400, { ok: false, output: (error as Error).message });
    }
    writeProjection(db(), STATE);
    return send(req, res, 200, { ok: true });
  }));
  // « Notify me » (#1638, packages/code/core/watches.ts): an alert the user sets on a task or its PR, under the
  // task's project; omac tells them itself when the event comes. « Remind me… » (#1740): at (an ISO date) or in (a
  // duration) instead of an event, a reminder; after (a duration) on an event, the reminder set that long after it.
  app.post('/api/watch', route(async (req, res, call) => {
    const { root, targetKind, target, event, channels, label, instruction, at, in: within, after } = checked(call, BODIES.watchAdd, 'root, targetKind, target, event (or at, in) and channels');
    const project = projectOf(db(), await checkedRoot(root));
    const now = Date.now() / 1000;
    try {
      const dueAt = at || within ? parseWhen({ at, in: within }, now) : null;
      const watch = { root: project, targetKind, target, event: dueAt === null ? event ?? '' : 'time', action: 'alert', channels, label, instruction, dueAt, delay: after ? parseDuration(after) : null, author: 'user' };
      return send(req, res, 200, { ok: true, watch: addWatch(db(), watch, now) });
    } catch (error) {
      if (error instanceof WatchRefused) return send(req, res, 400, { ok: false, output: error.message });
      throw error;
    }
  }));
  app.post('/api/watch/remove', route((req, res, call) => {
    const { id } = checked(call, BODIES.watchRemove, 'id');
    try {
      return send(req, res, 200, { ok: true, watch: removeWatch(db(), id, Date.now() / 1000) });
    } catch (error) {
      if (error instanceof WatchRefused) return send(req, res, 400, { ok: false, output: error.message });
      throw error;
    }
  }));

  // The checklist of a project (#2108, checklist.ts): each write answers with the line as it is now. A line
  // handed is launched by the pass (checklistRuns.ts), which this only wakes; refused, a 400 says why.
  const lineRoute = (write: (call: Call) => Line | Promise<Line>) => route(async (req, res, call) => {
    try {
      const line = await write(call);
      void passLines().catch(failedPass);
      return send(req, res, 200, { ok: true, line });
    } catch (error) {
      if (error instanceof LineRefused) throw new Refused(error.message);
      throw error;
    }
  });
  const lineId = (call: Call) => checked(call, BODIES.checklistLine, 'id').id;
  app.post('/api/checklist/add', lineRoute((call) => {
    const { root, title, note, due } = checked(call, BODIES.checklistAdd, 'root and title');
    if (!isProject(db(), root)) throw new LineRefused('root: a project of Settings › Projects');
    return addLine(db(), { root, title, note, due }, now());
  }));
  app.post('/api/checklist/edit', lineRoute((call) => {
    const { id, ...given } = checked(call, BODIES.checklistEdit, 'id, and title, note or due');
    return editLine(db(), id, given, now());
  }));
  app.post('/api/checklist/tick', lineRoute((call) => {
    const { id, done } = checked(call, BODIES.checklistTick, 'id and done');
    return tickLine(db(), id, done, now());
  }));
  app.post('/api/checklist/remove', lineRoute(async (call) => {
    const id = lineId(call);
    const line = getLine(db(), id);
    if (line?.state === 'running' && line.hands !== 'user' && !line.deleted) await takeBack(id);
    return removeLine(db(), id, now());
  }));
  app.post('/api/checklist/restore', lineRoute((call) => restoreLine(db(), lineId(call), now())));
  app.post('/api/checklist/hand', lineRoute((call) => {
    const { id, to } = checked(call, BODIES.checklistHand, `id, and to: ${HANDS.join(', ')}`);
    return handLine(db(), id, to, now());
  }));
  app.post('/api/checklist/take', lineRoute((call) => takeBack(lineId(call))));
  // « My tasks » (#2109, taskSources.ts): the tasks of the user's other tools, read live, the lines of omac being in the state. A
  // task is closed there by this route alone, on a device's token: no tool of an agent leads here.
  const vault = () => ({ db: db(), stateDir: STATE });
  app.get('/api/mytasks', route(async (req, res) => send(req, res, 200, { ok: true, ...(await myTasks(vault(), now(), queryOf(req).get('fresh') === '1')) })));
  app.post('/api/mytasks/close', route(async (req, res, call) => {
    const asked = checked(call, BODIES.myTaskClose, 'source, id and done');
    try {
      return send(req, res, 200, { ok: true, line: await closeTask(vault(), asked, now) });
    } catch (error) {
      if (error instanceof LineRefused) throw new Refused(error.message);
      console.error(`omac serve: ${asked.source}: ${asked.done ? 'closing' : 'opening'} a task: ${(error as Error).message}`);
      return send(req, res, 200, { ok: false, cause: closeFailure(error), output: (error as Error).message });
    }
  }));
  app.post('/api/mytasks/hand', lineRoute((call) => handTask(vault(), checked(call, BODIES.myTaskHand, `source, id, and to: ${HANDS.join(', ')}`), now())));
  app.post('/api/mytasks/leave', lineRoute((call) => leaveOpen(db(), lineId(call), now())));
  app.get('/api/checklist/done', route((req, res) => send(req, res, 200, { ok: true, lines: doneLines(db(), queryOf(req).get('root') ?? '') })));

  app.post('/api/recaps/seen', route((req, res, call) => {
    const seen = checked(call, BODIES.recapsSeen, 'root and number, or all');
    const marked = 'all' in seen ? markSeen(db(), Date.now() / 1000) : markSeen(db(), Date.now() / 1000, seen.root, seen.number);
    return send(req, res, 200, { ok: true, marked });
  }));

  // A file for an issue, of any kind: `omac dashboard --attach` keeps it on
  // GitHub and gives back the Markdown that links to it.
  async function attach(req: Request, res: Response) {
    const length = contentLength(req);
    if (!(length >= 0 && length <= UPLOAD_MAX)) {
      res.setHeader('Connection', 'close');
      return send(req, res, 400, { ok: false, output: `a file of ${Math.floor(UPLOAD_MAX / 1000000)} MB at most` });
    }
    const data = await readBody(req, length);
    const query = queryOf(req);
    let root: string;
    let name: string;
    try {
      root = await checkedRoot(query.get('root') ?? '');
      name = checkedText(query.get('name') ?? '', 200, true).trim();
    } catch (error) {
      if (error instanceof Refused) return send(req, res, 400, { ok: false, output: error.message });
      throw error;
    }
    if (!data.length) return send(req, res, 400, { ok: false, output: 'an empty file' });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-attach-'));
    let answer;
    try {
      const file = path.join(folder, 'file');
      fs.writeFileSync(file, data, { mode: 0o600 });
      answer = await omac(['dashboard', '--attach', root, file, name || 'file'], { timeout: 180, data: true });
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
    if (answer.code !== 0 || !answer.out) return send(req, res, 200, { ok: false, output: answer.out || 'GitHub did not keep the file' });
    return send(req, res, 200, { ok: true, markdown: answer.out.split('\n').at(-1) });
  }
  // The explorer of a project's folder (#1691, packages/code/core/projectFiles.ts): its tree, a file read (shown inline
  // when it is an image, a PDF or a text, else downloaded), then each write committed in the folder's git as "Edited from
  // the cockpit: …". A name out of the folder, in its dot files or a write under dev/ is a 400 (FileRefused).
  const FILE_TYPES: Record<string, string> = { ...Object.fromEntries(Object.entries(PREVIEW_TYPES).filter(([, kind]) => kind.startsWith('image/'))), '.pdf': 'application/pdf' };
  const TEXT_FILES = /\.(md|markdown|txt|csv|tsv|json|ya?ml|toml|ini|log|html?|css|js|ts|tsx|jsx|py|sh|sql|xml)$/i;
  const edited = (root: string, what: string, paths: string[]) => folderWritten(root, `Edited from the cockpit: ${what}`, paths);

  const explorerRoot = (root: unknown) => {
    if (typeof root !== 'string' || !knownProject(db(), root)) throw new Refused(`no such project: ${String(root)}`);
    return root;
  };

  app.get('/api/project/files', route(async (req, res) => {
    const query = queryOf(req);
    const root = explorerRoot(query.get('root'));
    const dir = query.get('dir');
    return send(req, res, 200, { ok: true, ...(dir === null ? listTree(root) : listFolder(root, dir)) });
  }));

  // The last commits of the folder's git (the primitive folder-log), for the activity of the project's home page.
  app.get('/api/project/log', route(async (req, res) => {
    const root = explorerRoot(queryOf(req).get('root'));
    const answer = await prim('folder-log', [root, '30'], {}, 30);
    if (answer.outcome !== 'done') throw new Refused(answer.error || 'could not read the folder\'s history');
    return send(req, res, 200, { ok: true, commits: answer.result.commits ?? [] });
  }));

  app.get('/api/project/file', route(async (req, res) => {
    const query = queryOf(req);
    const root = explorerRoot(query.get('root'));
    const name = query.get('path') ?? '';
    const data = readFile(root, name);
    const extension = path.extname(name).toLowerCase();
    const download = query.get('download') === '1';
    const kind = FILE_TYPES[extension] ?? (TEXT_FILES.test(name) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
    const inline = !download && kind !== 'application/octet-stream';
    return send(req, res, 200, data, {
      kind,
      headers: [
        ['Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${path.basename(name).replace(/[^A-Za-z0-9._ -]/g, '_')}"`],
        ['Content-Security-Policy', 'sandbox'],
        ['Cache-Control', 'no-store'],
      ],
    });
  }));

  app.post('/api/project/file', route(async (req, res, call) => {
    const body = checked(call, BODIES.projectFileWrite, 'root, path and text');
    const root = explorerRoot(body.root);
    const written = writeText(root, body.path, body.text);
    await edited(root, written.path, [written.path]);
    return send(req, res, 200, { ok: true, ...written });
  }));

  app.post('/api/project/files/upload', route(async (req, res) => {
    const length = contentLength(req);
    if (!(length >= 0 && length <= UPLOAD_MAX)) {
      res.setHeader('Connection', 'close');
      return send(req, res, 400, { ok: false, error: `a file of ${Math.floor(UPLOAD_MAX / 1000000)} MB at most` });
    }
    const data = await readBody(req, length);
    const query = queryOf(req);
    const root = explorerRoot(query.get('root'));
    const written = addUpload(root, query.get('path') ?? '', data);
    await edited(root, `add ${written.path}`, [written.path]);
    return send(req, res, 200, { ok: true, ...written });
  }));

  app.post('/api/project/files/folder', route(async (req, res, call) => {
    const body = checked(call, BODIES.projectFilePath, 'root and path');
    const root = explorerRoot(body.root);
    return send(req, res, 200, { ok: true, path: makeFolder(root, body.path) });
  }));

  app.post('/api/project/files/move', route(async (req, res, call) => {
    const body = checked(call, BODIES.projectFileMove, 'root, from and to');
    const root = explorerRoot(body.root);
    const moved = moveEntry(root, body.from, body.to);
    await edited(root, `move ${moved.from} to ${moved.to}`, [moved.from, moved.to]);
    return send(req, res, 200, { ok: true, ...moved });
  }));

  // A version of an artifact copied into the folder's artefacts/ (#1728): { exists } when a file is there and REPLACE is not
  // given, for the cockpit to ask first; the artifact itself stays in omac.db.
  app.post('/api/project/files/copy-artifact', route(async (req, res, call) => {
    const body = checked(call, BODIES.projectArtifactCopy, 'root and id');
    const root = explorerRoot(body.root);
    const found = artifactFile(db(), STATE, body.id, body.version);
    if (found === null) return send(req, res, 404, { error: 'no such artifact' });
    const copied = copyIntoProject(root, found.file, found.name, body.replace === true);
    if ('exists' in copied) return send(req, res, 200, { ok: false, exists: copied.exists });
    await edited(root, `copy the artifact ${found.name}`, [copied.path]);
    return send(req, res, 200, { ok: true, ...copied });
  }));

  app.post('/api/project/files/delete', route(async (req, res, call) => {
    const body = checked(call, BODIES.projectFilePath, 'root and path');
    const root = explorerRoot(body.root);
    const removed = removeEntry(root, body.path);
    await edited(root, `delete ${removed}`, [removed]);
    return send(req, res, 200, { ok: true, path: removed });
  }));

  app.post('/api/issue/attach', route(attach));
});

// The deliveries asked when an agent stopped with work left (proof_deliver_request, packages/code/core/deliver.ts) are started as
// jobs at the next change of the tasks, one per worktree: the card's other jobs run first (a QUEUED verb waits its turn). The
// worktree of a batch with an item in progress moves on to its next item instead (batch-advance, #1251).
async function startDeliveries() {
  if (JOBS.stopping) return;
  const tasks = tableRows(db(), 'tasks');
  for (const request of takeDeliveryRequests(statePath('deliver'), (worktree) => !!parkedOf(db(), worktree) || freeSession(tasks, worktree))) {
    try {
      await startingDelivery(request.path, () => JOBS.start(...deliveryJob(request, !!doingAt(db(), request.path))));
    } catch (error) {
      if (!(error instanceof Busy)) console.error(`omac serve: delivery of ${request.path}: ${error}`);
    }
  }
}

// A project's copy of a common metier whose prompt or model differed (migrateProjectMetiers): said in the inbox, the file
// kept in the repo for the user to carry what they want into the common metier.
function tellCopyDiffers(copy: MigratedCopy) {
  const parts = copy.differs.join(' and ');
  postMessage(db(), {
    authorKind: 'omac', root: copy.root, important: true,
    title: `${copy.label}: its own ${copy.name} metier is not read any more`,
    body: `Metiers are common to every project now. ${copy.file} had its own ${parts}: they are no longer used, its connectors are ${copy.label}'s (Settings › Projects). The file stays in the repo: carry what you want into the common metier in Settings › Metiers.`,
  }, now(), STATE);
}

onServerStart(({ preview }) => {
  if (preview) return;
  useFolderCommits();
  try {
    for (const one of migrateProjectMetiers(db(), STATE)) {
      if (one.error) console.error(`omac serve: ${one.file} stays as it is: ${one.error}`);
      else if (one.differs.length) tellCopyDiffers(one);
    }
    for (const one of migrateConnectors(db(), STATE)) if (one.error) console.error(`omac serve: the claude.ai connectors of ${one.label} stay in its settings: ${one.error}`);
  } catch (error) {
    console.error(`omac serve: the connectors' migration: ${error}`);
  }
  const notKept = (why: unknown) => console.error(`omac serve: the tools kept for omac's metiers: ${why}`);
  void omac(['metier', 'keep'], { timeout: 60 }).then((answer) => { if (answer.code !== 0) notKept(answer.out); }, notKept);
  try {
    for (const one of migrateProjectKeys(STATE, declaredProjects(db()))) {
      if (one.kept.length) console.error(`omac serve: ${one.label}: ${one.kept.join(', ')} kept under its label, a file under its root is already there`);
    }
  } catch (error) {
    console.error(`omac serve: the companion's files moved to their project's root: ${error}`);
  }
  BUS.follow('tasks', (rows) => RELAYS.sync((rows as Row[]).map((row) => Number(row.port)).filter((port) => Number.isInteger(port) && port > 0 && port !== Number(process.env.OMAC_SERVE_PORT ?? 7685))));
  if (process.env.OMAC_SCHEDULER !== 'off') BUS.follow('tasks', (rows) => void passDecisions(rows as Row[]).catch((error) => console.error(`omac serve: decisions: ${error}`)));
  if (process.env.OMAC_SCHEDULER !== 'off') BUS.follow('tasks', (rows) => void passEvents(rows as Row[]).catch((error) => console.error(`omac serve: events: ${error}`)));
  // A reminder set or moved rings at its date: the timer of the pass is set again. What ran out while no task moved, too.
  if (process.env.OMAC_SCHEDULER !== 'off') BUS.follow('watches', () => void passEvents().catch((error) => console.error(`omac serve: events: ${error}`)));
  // The lines of a checklist handed to someone, launched and followed: only what the user clicked, the scheduler off too.
  for (const domain of ['checklist', 'tasks', 'agentProposals']) BUS.follow(domain, () => void passLines().catch(failedPass));
  // After passEvents: what watches a task hears of its merge before its worktree goes.
  if (process.env.OMAC_SCHEDULER !== 'off') BUS.follow('tasks', () => void mergedCleanPass().catch((error) => console.error(`omac serve: merged tasks: ${error}`)));
  if (process.env.OMAC_SCHEDULER !== 'off') startThreads();
  BUS.follow('tasks', () => void startDeliveries());
  fs.mkdirSync(statePath('deliver'), { recursive: true });
  watchFolder(statePath('deliver'), 'deliveries', () => void startDeliveries());
  GITHUB.start();
  startCompanionChannels();
});
