// omac — what the code brick brings to the core brick's registries (docs/BRICKS.md § 3): the state's domains, the verbs,
// the kinds of job and the reservations around them, the scheduler's passes, where a primitive of a worker's task runs
// and the fields the Projects view proposes. Imported once by each entry point of code (routes.ts, mcpTools.ts,
// loopPass.ts run as a command), before anything reads those registries.

import fs from 'node:fs';
import type { Snapshot } from 'xstate';
import { registerJobKind, setReservations } from '@omac/base/jobs.ts';
import { parsePrim, prim, setRemoteRunner } from '@omac/base/prim.ts';
import { commitFolders } from '@omac/base/folderGit.ts';
import { isProjectFolder, syncProjectFiles } from '@omac/base/projectFile.ts';
import { declaredSetting, registerProjectField } from '@omac/base/projects.ts';
import { writeProjection } from '@omac/base/projectSettings.ts';
import { registerPass } from '@omac/base/scheduler.ts';
import { registerPurge } from '@omac/base/purge.ts';
import { pruneMoveCopies } from '@omac/base/backup.ts';
import { pruneCommands } from '@omac/agents/commands.ts';
import { pruneOrphanHeld } from '@omac/agents/held.ts';
import { onOrderAnswered, pruneRemoteDirs, registerOrderAnswer } from '@omac/workers/relay.ts';
import { CONFIG, DEVICES, PREVIEW, REPO, STATE, catalog, db, lang, now, registerDomain, snapshotOf } from '@omac/base/state.ts';
import { batchPoints, cockpitBatches, cockpitBatchesStamp } from './batches.ts';
import { eventsStamp, listEvents } from './events.ts';
import { listWatches, watchesStamp } from './watches.ts';
import { checklistStamp, checklistView, pruneChecklist } from './checklist.ts';
import { afterFlow, flowVerb, hasFollow, pruneFollows, RESUME_FAILED, resumeFollows, runFlow, unsafeStep, type FlowEnd } from './flows.ts';
import { registerPointSource } from '@omac/conversation/decisions.ts';
import { inboxStamp, listMessages, postMessage } from '@omac/conversation/inbox.ts';
import { morningPass } from '@omac/conversation/choices.ts';
import { laneAgent } from '@omac/agents/lane.ts';
import { METIER_CONNECTORS_KEY, metierRoutines } from './metiers.ts';
import './sourceSpecs.ts';
import './taskProposal.ts';
import './companionProposal.ts';
import './mergeProposal.ts';
import './endingProposal.ts';
import './reminderProposal.ts';
import '@omac/conversation/lessonsProposal.ts';
import { nightPass, nightStamp, nightView } from './nightTests.ts';
import { lookStamp, lookedTasks } from './taskLook.ts';
import { applyObserve, parseFacts } from './observe.ts';
import { passAfterCollect, passStarts } from './passes.ts';
import { listProposals, proposalKinds, proposalsStamp } from '@omac/conversation/agentProposals.ts';
import { dismissals, dismissalsStamp } from './proposals.ts';
import { feedMarks, feedMarksStamp } from '@omac/conversation/feed.ts';
import { release, reserve, resourcesOf } from './reserve.ts';
import { detectTestCommandAt } from './testCommand.ts';
import { registerOmacVerbs } from './verbs.ts';
import { pruneStarts } from './workerStarts.ts';
import { enabled, orderId, pruneOrders, route } from '@omac/workers/workers.ts';

// The tasks, each with its look (#1708, packages/code/core/taskLook.ts): every view reads whether it waits on you, its lane and its face there.
registerDomain('tasks', { stamp: () => lookStamp(db(), now()), read: () => lookedTasks(db(), now()) });
// The proposal cards put off or turned down (#989), the same on every device.
registerDomain('dismissals', { stamp: () => dismissalsStamp(db()), read: () => dismissals(db(), now()) });
// The messages of the inbox (#1085), written by the bash, the MCP tool or a routine, read by the cockpit.
registerDomain('inbox', { stamp: () => inboxStamp(db()), read: () => listMessages(db()) });
// The agents' proposals (#1469, packages/conversation/core/agentProposals.ts): those waiting and the last answered, with their kinds.
registerDomain('agentProposals', { stamp: () => proposalsStamp(db()), read: () => ({ proposals: listProposals(db()), kinds: proposalKinds() }) });
// The To-do feed's marks (#1540, packages/conversation/core/feed.ts): the cards put off, set aside, voted on.
registerDomain('feedMarks', { stamp: () => feedMarksStamp(db()), read: () => feedMarks(db()) });
// The main events of the tasks (#1340, packages/code/core/events.ts), the latest first: the inbox's « What moved ». A preview reads a
// base it does not migrate: without the table yet, none.
registerDomain('events', { stamp: () => eventsStamp(db()), read: () => listEvents(db()) });
// The watches (#1638, packages/code/core/watches.ts): the active first, then those fired this week; « Notify me » and Settings › Watches.
registerDomain('watches', { stamp: () => watchesStamp(db()), read: () => listWatches(db()) });
// The checklists of the projects without a repo (#2108, packages/code/core/checklist.ts): their lines, open and last done.
registerDomain('checklist', { stamp: () => checklistStamp(db()), read: () => checklistView(db()) });
// The items of each batch of tasks (#1253), for the batch's card.
registerDomain('batches', { stamp: () => cockpitBatchesStamp(db()), read: () => cockpitBatches(db()) });
// The question of a blocked item of a batch waits on the user as a decision the companion relays (packages/code/core/batches.ts).
registerPointSource(batchPoints);

// The primitives of a task that has a worker's lease go to that worker (packages/workers/core/workers.ts); the others, and every
// primitive without OMAC_WORKERS, run here as always.
setRemoteRunner(async (name, args, env, timeout, input) => (!enabled() ? null
  : route(db(), orderId(env.OMAC_ACTION_ID, name, args), name, args, now(), timeout * 1000, (code, out) => parsePrim(code, out), undefined, input)));

// The test command the Projects view proposes for a project that has none (packages/code/core/testCommand.ts).
registerProjectField('test_detected', (row) => (row.test ? '' : detectTestCommandAt(row.path)));
// The routines the project's bot holds from its metier (packages/code/core/metiers.ts), tagged in Settings › Routines.
registerProjectField('bot_routines', (row) => metierRoutines(row.path, declaredSetting(db(), row.path, 'PROJECT_BOT_METIER')));
// The connectors the project adds to or removes from the common metiers for its agents (#1517), as JSON, on its page.
registerProjectField('metier_connectors', (row) => (row.kind === 'declared' ? declaredSetting(db(), row.path, METIER_CONNECTORS_KEY) : ''));

// The daily purges of what grows without end (packages/base/core/purge.ts, #1846), run by omac serve after the day's copy.
registerPurge('move copies', (_db, at) => pruneMoveCopies(STATE, at).length);
registerPurge('task commands', pruneCommands);
registerPurge('worker orders', pruneOrders);
registerPurge('worker starts', pruneStarts);
registerPurge('follows', pruneFollows);
registerPurge('removed lines of a checklist', pruneChecklist);
registerPurge('orphan held messages', async (database, at) => {
  const tasks = new Set(((await snapshotOf(['tasks'])).tasks as { path?: string }[]).map((task) => task.path ?? '').filter(Boolean));
  return pruneOrphanHeld(database, tasks, (path) => fs.existsSync(path), at);
});
registerPurge('remote folders', (database) => {
  const paired = DEVICES.workerNames();
  return paired ? pruneRemoteDirs(database, STATE, paired).length : 0;
});

// The scheduler's passes run in the Core's process: the loop's (packages/code/core/loopPass.ts, imported when it first runs: run as a
// command, it imports this file), the state observed from the facts
// the bash read (packages/code/core/observe.ts), an agent's word on its task's row before the rebuild (packages/agents/core/lane.ts).
registerPass('loop', { run: async (step) => (await import('./loopPass.ts')).loopPass(STATE, undefined, step) });
registerPass('observe', { facts: (text, began) => void (applyObserve(db(), parseFacts(text)).tasks && passAfterCollect(began)) });
registerPass('agents', { agentFile: (name) => laneAgent(STATE, name) });
// The night's test suite of omac's own checkout (packages/code/core/nightTests.ts, #1496), never from a preview; its last night is
// a domain the Machines view shows.
registerPass('night', { run: async () => (PREVIEW ? 0 : nightPass({
  db: db(), state: STATE, root: REPO, config: readConfig(), now: new Date(), run: (args) => prim('night-tests', args, {}, 120), texts: await nightTexts(),
})) });
// The morning recap of the choices the agents made without the user (packages/conversation/core/choices.ts), never from a preview.
registerPass('morning', { run: async () => {
  if (PREVIEW) return 0;
  const { text } = await catalog();
  const title = (count: number) => (text['morning.recap.title'] ?? '{count} choices made without you').replaceAll('{count}', String(count));
  morningPass({ db: db(), config: readConfig(), now: new Date(), texts: { title } });
  return 0;
} });
// The items the incoming triage handed to a project's companion (#1885, packages/code/core/triageHandoff.ts): those left
// unanswered given back to the triage, then one message per project, queued until its companion's turn ends.
registerPass('handoffs', { run: async () => (PREVIEW ? 0 : (await import('./triageHandoff.ts')).handoffPass()) });
// A project's lessons near their budget: its companion asked to tidy them (#2086, packages/code/core/lessonsTidy.ts), never from a preview.
registerPass('lessons', { run: async () => (PREVIEW ? 0 : (await import('./lessonsTidy.ts')).lessonsPass()) });
// The environments of the projects at work really started on their workers (#2059, packages/code/core/envProofRun.ts), one at
// a time and once a day at most, never from a preview; what a worker answers is kept, this server restarted since or not.
registerPass('env-proof', { run: async () => {
  if (!PREVIEW) await (await import('./envProofRun.ts')).proofPass();
  return 0;
} });
registerOrderAnswer('env-prove', (answer) => void import('./envProofRun.ts').then(({ proofAnswered }) => proofAnswered(answer)).catch((error) => console.error(`omac: a trial of an environment was not kept: ${(error as Error).message}`)));
// A start answered by its worker (#2119): settled when no flow waits for it, and told if it failed.
onOrderAnswered('task-start', () => void passStarts());
// The first triage of the guided first start (#1896, packages/code/core/firstTriage.ts) goes on without her screen, and the
// reports paused at its end start again with her first account.
registerPass('first-triage', { run: async () => {
  if (PREVIEW) return 0;
  const { advanceTriage, wakeReports } = await import('./firstTriage.ts');
  wakeReports(db(), now());
  await lang();
  await advanceTriage({ heldToo: true });
  // Her first task, when a stop of omac cut its launch (#2102).
  await (await import('./firstTask.ts')).advanceTask({ launchOnly: true });
  return 0;
} });
// The phones linked by a QR code (#2096, packages/cockpit/core/phoneLink.ts): a code left behind revoked, omac's address
// read again until Tailscale is back.
registerPass('phone-links', { run: async () => {
  if (!PREVIEW) await (await import('@omac/cockpit/phoneLink.ts')).PHONE_LINKS.pass();
  return 0;
} });
// The project.yml of each project folder read again on its fingerprint (packages/base/core/projectFile.ts, #1523), at the start
// and every minute: the projection the shell reads written again when a file changed, an invalid file told in the inbox once.
// Then what was edited by hand in each project folder committed in its git (#1525, packages/base/core/folderGit.ts).
registerPass('projects', { run: async () => {
  if (PREVIEW) return 0;
  const { read, invalid } = syncProjectFiles(db());
  if (read) writeProjection(db(), STATE);
  const roots = (db().prepare('SELECT root FROM project_settings').all() as { root: string }[]).map((row) => row.root);
  await commitFolders(roots.filter((root) => isProjectFolder(root)));
  if (!invalid.length) return 0;
  const { text } = await catalog();
  const fill = (key: string, fallback: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce((words, [name, value]) => words.replaceAll(`{${name}}`, value), text[key] ?? fallback);
  for (const file of invalid) {
    postMessage(db(), {
      authorKind: 'omac', root: file.root, error: true,
      title: fill('project.file.invalid.title', '{project}: project.yml not read', { project: file.label }),
      body: fill('project.file.invalid.body', '{path} is invalid; its last valid values are kept. {error}', { path: file.path, error: file.error }),
    }, now());
  }
  return 0;
} });
registerDomain('nightTests', { stamp: () => nightStamp(db(), REPO), read: () => nightView(db(), REPO) });

function readConfig(): string {
  try {
    return fs.readFileSync(CONFIG, 'utf-8');
  } catch {
    return '';
  }
}

async function nightTexts() {
  const { text } = await catalog();
  const fill = (key: string, vars: Record<string, string>) => Object.entries(vars).reduce((words, [name, value]) => words.replaceAll(`{${name}}`, value), text[key] ?? key);
  return {
    title: (date: string) => fill('night.issue.title', { date }),
    intro: (night: string, failed: number) => fill('night.issue.intro', { night, failed: String(failed) }),
  };
}

// The board's verbs the Core decides (packages/code/core/flows.ts): run as jobs from their snapshot, resumed after a restart, their
// follow-ups after them.
registerJobKind<FlowEnd>({
  handles: flowVerb,
  run: (job, save, saved) => runFlow(job, save as (snapshot: Snapshot<unknown>) => void, saved as Snapshot<unknown> | undefined)
    .catch((): FlowEnd => ({ code: 1, output: '', reason: RESUME_FAILED, notes: { lines: [], data: {}, failed: [] } })),
  unsafeStep,
  follows: hasFollow,
  after: (job, end, done) => afterFlow(job, end.notes, done),
  resume: resumeFollows,
});

// A job takes the rows of its card, its task, its PR and its worktree, as the CLI and the loop do (packages/code/core/reserve.ts).
setReservations({
  take: (resources, holder, verb, ttl) => reserve(db(), resources, holder, verb, now(), ttl),
  release: (holder) => void release(db(), holder, now()),
  resourcesOf,
});

// The board's verbs, the issues written from the cockpit and the Settings verbs answered in the Core (packages/code/core/verbs.ts).
registerOmacVerbs();
