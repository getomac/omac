// omac — what the Core tells each project's companion on each change of the tasks (#1249, #1340): the decisions that
// wait on the user and the main events of the tasks, run by the server on the bus (server.ts).

import fs from 'node:fs';
import { CONFIG, catalog, db, now, omac, readText, statePath, type Row } from '@omac/base/state.ts';
import { disturbs, notifySettingsAt } from '@omac/base/disturb.ts';
import { tableRows } from '@omac/base/store.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import { workspaceNote } from '@omac/base/projectSettings.ts';
import { DEFAULT_DELAY, decisionsPass, sentBackText, summaryText, type SentBack } from '@omac/conversation/decisions.ts';
import { eventsPass, eventsText, taskEvents, unstartedPrs } from './events.ts';
import { alertText, BOT_CHANNELS, wakeText, watchesPass, type Fired } from './watches.ts';
import { reminderCard } from './reminderProposal.ts';
import { lineSessions } from './checklist.ts';
import { endingLine, endingsPass, markFallback, type Ending } from './endings.ts';
import { deliveriesAsked } from './deliver.ts';
import { lookedTasks } from './taskLook.ts';
import { proofFolder } from '@omac/conversation/chat.ts';
import { taskThreads, type TaskThreads } from './taskPilots.ts';
import { settleStarts } from './startSettle.ts';
import { failedStartRows } from './workerStarts.ts';
import { holdNotice } from './threadsPass.ts';
import { closeOutdated, getProposal, propose } from '@omac/conversation/agentProposals.ts';
import { postMessage } from '@omac/conversation/inbox.ts';
import { channelSay } from '@omac/conversation/companionChannel.ts';

// The decisions that wait on the user, told to each project's companion (#1249, core/decisions.ts): run on each change
// of the tasks (the bus, after the agents and observe workers rebuilt them), and once more when the first point's delay
// (DEFAULT_DELAY) runs out. First the cards waiting that no longer wait are closed (#1802: a merge card whose PR is merged). One message per project, queued as the companion's feedback (held: it
// goes at the end of its turn); a companion put to sleep is woken, one paused by hand is not.
let decisionsTimer: ReturnType<typeof setTimeout> | null = null;
let decisionsTasks: Row[] = [];
export async function passDecisions(tasks: Row[] = decisionsTasks) {
  decisionsTasks = tasks;
  const at = now();
  closeOutdated(db(), at);
  const { summaries, next } = decisionsPass(db(), tasks, tableRows(db(), 'loop'), at, { enabled: true, delay: DEFAULT_DELAY, groupOf: taskThreads(db(), tasks) });
  const template = summaries.length ? (await omac(['prompts', '--text', 'decisions-waiting'])).out : '';
  for (const summary of summaries) {
    const thread = await holdNotice(summary.path, `[omac] ${summaryText(template, summary)}`, at, summary.group);
    const companion = tasks.find((task) => task.path === summary.path);
    if (!thread && (!companion?.agent || companion.agent === '-')) await omac(['orchestrator', '--wake-asleep', summary.root]).catch(() => undefined);
  }
  if (summaries.length) fs.writeFileSync(statePath('held.request'), '');
  if (decisionsTimer) clearTimeout(decisionsTimer);
  decisionsTimer = next === null ? null : setTimeout(() => void passDecisions().catch((error) => console.error(`omac serve: decisions: ${error}`)), Math.max(1, next - at) * 1000 + 50);
  decisionsTimer?.unref?.();
}

// A plan the user sent back to its agent from its card (#1993): its companion told with the text sent, in the task's
// thread. A companion asleep is not woken: the corrected plan does it.
export async function tellPlanSentBack(sent: SentBack) {
  const tasks = tableRows(db(), 'tasks');
  const companion = tasks.find((task) => task.orchestrator === '1' && task.root === sent.root);
  if (!companion) return;
  const template = (await omac(['prompts', '--text', 'plan-sent-back'])).out;
  await holdNotice(companion.path, `[omac] ${sentBackText(template, sent)}`, now(), taskThreads(db(), tasks)(sent.path));
  fs.writeFileSync(statePath('held.request'), '');
}

// The main events of the tasks told to each project's companion (#1340, packages/code/core/events.ts): run on each change of the tasks,
// between the previous state and this one (the first state after a start only sets the mark), and once more when the
// first untold event's delay (DEFAULT_DELAY, the same grouping as the decisions) runs out. One
// message per project, queued as the companion's feedback (held: it goes at the end of its turn); it no longer wakes a
// companion put to sleep (#1638): what it must act on, it watches. First the watches (packages/code/core/watches.ts): an
// alert told to the user by omac itself, a wake that queues only its watches and wakes the companion, a reminder a card in
// To do besides (#1923); the events they answer leave the generic notice.
// The timer is rearmed at most a day ahead (a reminder weeks away overflows setTimeout), and at a reminder's date.
const REARM_SECONDS = 86400;
let eventsTimer: ReturnType<typeof setTimeout> | null = null;
let eventsBefore: Row[] | null = null;
export async function passEvents(tasks?: Row[]) {
  const at = now();
  void passStarts();
  const current = tasks ?? lookedTasks(db(), at);
  const unstarted = unstartedPrs(db());
  const ofProject = (root: string) => projectOf(db(), root);
  const events = tasks && eventsBefore ? taskEvents(eventsBefore, tasks, unstarted, ofProject) : [];
  if (tasks) eventsBefore = tasks;
  const companions = new Map(current.filter((task) => task.orchestrator === '1').map((task) => [task.root, task]));
  const loop = tableRows(db(), 'loop');
  // The starts that failed on their worker once nobody waited for them (#2119): ends of tasks that have no row.
  const unmade = failedStartRows(db(), current, loop, at);
  const threadOf = taskThreads(db(), [...current, ...unmade]);
  const card = (fired: Fired) => reminderCard(db(), fired, companions.get(fired.watch.root)?.path ?? '', at, threadOf(fired.hit.path, fired.watch));
  const watched = watchesPass(db(), current, at, { unstarted, projectOf: ofProject, card, threadOf });
  for (const fired of watched.alerts) await alert(fired, at).catch((error) => console.error(`omac serve: watch ${fired.watch.id}: ${error}`));
  for (const fired of watched.reminders) await remind(fired, at).catch((error) => console.error(`omac serve: reminder ${fired.watch.id}: ${error}`));
  const wakeTemplate = watched.wakes.length ? (await omac(['prompts', '--text', 'watch-wake'])).out : '';
  for (const wake of watched.wakes) {
    const companion = companions.get(wake.root);
    if (!companion) continue;
    const thread = await holdNotice(companion.path, `[omac] ${wakeText(wakeTemplate, wake)}`, at, wake.thread);
    if (!thread && (!companion.agent || companion.agent === '-')) await omac(['orchestrator', '--wake-asleep', wake.root]).catch(() => undefined);
  }
  const asked = deliveriesAsked(statePath('deliver'));
  // A session a line of a checklist was handed to has its end told by its line (#2108), never by a card.
  const lines = lineSessions(db());
  const ended = current.length ? endingsPass(db(), [...current.filter((task) => !lines.has(task.path)), ...unmade], at, { unstarted, loop, undelivered, projectOf: ofProject, deliveryAsked: (path) => asked.has(path), collected: collectedSince }) : { wakes: [], fallbacks: [], covers: () => false, next: null, awaitsSync: false };
  endsAwaitSync = ended.awaitsSync;
  await wakeForEndings(ended.wakes, companions, at, threadOf);
  for (const ending of ended.fallbacks) await fallbackCard(ending, companions.get(ending.project)?.path ?? '', at, threadOf(ending.path)).catch((error) => console.error(`omac serve: ending ${ending.path}: ${error}`));
  const covered = (event: { id: string; path: string; kind: string }) => watched.covers(event) || ended.covers(event);
  const { summaries, next } = eventsPass(db(), events, current, at, { enabled: true, delay: DEFAULT_DELAY, covered, threadOf });
  const template = summaries.length ? (await omac(['prompts', '--text', 'task-events'])).out : '';
  for (const summary of summaries) await holdNotice(summary.path, `[omac] ${eventsText(template, summary)}`, at, summary.thread);
  if (summaries.length || watched.wakes.length || ended.wakes.length) fs.writeFileSync(statePath('held.request'), '');
  if (eventsTimer) clearTimeout(eventsTimer);
  const due = [next, watched.next, ended.next].filter((one): one is number => one !== null);
  const soonest = due.length ? Math.min(...due) : null;
  eventsTimer = soonest === null ? null : setTimeout(() => void passEvents().catch((error) => console.error(`omac serve: events: ${error}`)), Math.min(REARM_SECONDS, Math.max(1, soonest - at)) * 1000 + 50);
  eventsTimer?.unref?.();
}

// The starts on a worker answered while no flow waited (#2119, startSettle.ts): settled, and the ones that failed told.
export const passStarts = () => settleStarts().then((failed) => (failed ? passEvents() : undefined))
  .catch((error) => console.error(`omac serve: starts: ${error}`));

// When the last collection of the task rows began (#1872): an end after a delivery is judged on rows whose facts were
// read after omac read the PRs. Once written, the pass runs on them at once, read as the bus reads them, when an end
// waited for it (unchanged rows move no bus).
let collectedSince = 0;
let endsAwaitSync = false;
export async function passAfterCollect(began: number) {
  collectedSince = began;
  if (endsAwaitSync) await passEvents(lookedTasks(db(), now())).catch((error) => console.error(`omac serve: events: ${error}`));
}

const ASKING_EVENTS = new Set(['plan', 'question', 'blocked', 'conflict', 'failed']);

// The cockpit's address for CARD, when the server is reachable from outside (serve.url, as phone_link reads it).
export function cockpitLink(card: string): string {
  const base = (readText(statePath('serve.url')) ?? '').split('#')[0].trim();
  if (!base || /^http:\/\/(127\.|localhost|\[::1\])/.test(base)) return '';
  return `${base}#card=${encodeURIComponent(card)}`;
}

// An alert told by omac itself, on the channels its watch chose: the inbox, the phone, Slack, Telegram; the companion is not
// woken. The phone and the bots only when the rule of what disturbs the user lets its event through (#1900, by default never: an
// alert is no card); then it is posted in the inbox, silent, whatever the channels.
async function alert(fired: Fired, at: number) {
  const { text } = await catalog();
  const said = alertText(fired, text);
  const { watch, hit } = fired;
  const card = hit.pr && hit.path ? `pr|${hit.pr}|${hit.path}|ready` : hit.path ? `agent|-|${hit.path}` : 'agents';
  const link = hit.url && !ASKING_EVENTS.has(watch.event) ? { label: text['watch.open_pr'] ?? 'Open the PR', url: hit.url } : { label: text['watch.open_cockpit'] ?? 'Open in the cockpit', url: hit.url || cockpitLink(card) };
  const event = ASKING_EVENTS.has(watch.event) ? 'blocked' : 'ready';
  const loud = disturbs({ event }, notifySettingsAt(CONFIG), at);
  if (watch.channels.includes('cockpit') || !loud) postMessage(db(), { authorKind: 'omac', author: 'omac', root: watch.root, path: hit.path, number: hit.number, title: said, body: link.url, important: true }, at);
  if (!loud) return;
  if (watch.channels.includes('phone')) await omac(['notify', '--phone', event, said, hit.title || said, card], { timeout: 30 }).catch(() => undefined);
  const workspace = workspaceNote(db(), watch.root);
  const bots = watch.channels.filter((channel) => BOT_CHANNELS.includes(channel));
  if (bots.length) await channelSay(watch.root, bots, workspace ? `${workspace} · ${said}` : said, link.url ? link : undefined);
}

// A reminder that fired is a card in To do (#1923, reminderProposal.ts), told as every card: the phone by the rule of what
// disturbs the user, Slack or Telegram when the reminder chose it and that rule lets a card through.
async function remind(fired: Fired, at: number) {
  if (fired.card === undefined) return;
  const { watch } = fired;
  const said = getProposal(db(), fired.card)?.why ?? fired.line;
  await omac(['notify', '--phone', 'proposal', said, fired.hit.title || said, `inbox|proposal-${fired.card}`], { timeout: 30 }).catch(() => undefined);
  const bots = watch.channels.filter((channel) => BOT_CHANNELS.includes(channel));
  if (!bots.length || !disturbs({ event: 'proposal' }, notifySettingsAt(CONFIG), at)) return;
  const workspace = workspaceNote(db(), watch.root);
  await channelSay(watch.root, bots, workspace ? `${workspace} · ${said}` : said, fired.hit.url ? { label: (await catalog()).text['watch.open_pr'] ?? 'Open the PR', url: fired.hit.url } : undefined);
}

// The ends of the tasks (#1852, endings.ts): one message per project to its companion and per thread its tasks are
// of (#2040, #2073), the fixed instruction and the ends, a companion put to sleep woken.
async function wakeForEndings(wakes: Ending[], companions: Map<string, Row>, at: number, threadOf: TaskThreads) {
  if (!wakes.length) return;
  const template = (await omac(['prompts', '--text', 'task-ending'])).out;
  const groups = new Map<string, Ending[]>();
  for (const ending of wakes) {
    const group = `${ending.project}\n${threadOf(ending.path)}`;
    groups.set(group, [...(groups.get(group) ?? []), ending]);
  }
  for (const endings of groups.values()) {
    const root = endings[0].project;
    const companion = companions.get(root);
    if (!companion) continue;
    const thread = await holdNotice(companion.path, `[omac] ${template.replaceAll('{endings}', endings.map(endingLine).join('\n')).trim()}`, at, threadOf(endings[0].path));
    if (!thread && (!companion.agent || companion.agent === '-')) await omac(['orchestrator', '--wake-asleep', root]).catch(() => undefined);
  }
}

// A refused delivery of the task at PATH, as its report says it (« Not delivered: … »), '' for none.
function undelivered(path: string): string {
  try {
    const report = JSON.parse(readText(`${proofFolder(path)}/report.json`) ?? '{}') as { undelivered?: string; summary?: string; question?: string };
    return report.undelivered ? String(report.question || report.summary || `Not delivered (${report.undelivered})`) : '';
  } catch {
    return '';
  }
}

// omac's own card for an end its companion gave no card for in time: « the companion gave no opinion », Ask again; the
// phone told with that line.
async function fallbackCard(ending: Ending & { at: number }, companionPath: string, at: number, thread: string) {
  const { text } = await catalog();
  const verdict = text['ending.silent.verdict'] ?? 'The companion gave no opinion on this end of task';
  const id = propose(db(), {
    kind: 'ending', root: ending.project, path: companionPath, thread, source: 'omac', group: `omac-ending@${ending.path}`, importance: 2,
    why: verdict,
    fields: { project: ending.project, path: ending.path, issue: ending.number ? String(ending.number) : '', title: ending.title, pr: ending.pr, pr_url: ending.prUrl, end: 'silent', key: ending.key, reason: ending.reason, cause: ending.cause, verdict },
  }, at);
  markFallback(db(), ending.path, id);
  await omac(['notify', '--phone', 'proposal', verdict, ending.title || ending.reason, `inbox|proposal-${id}`], { timeout: 30 }).catch(() => undefined);
}
