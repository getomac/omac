// omac — what an agent proposes to write outside omac (#1469, the omac MCP tool propose): it proposes, the user decides.
// A brick registers the kinds of action it knows how to run (registerProposalKind, as registerTool): their fields, which
// the user may change, how they are checked and how they run. A proposal waits on a card in the agent's chat and in the
// inbox; the user accepts it as it is, changes its fields then accepts it, or refuses it; what an agent proposed in one
// turn is accepted at once. Its run is kept (who, when, what, the result), and the agent is told the answer, a failure
// with its reason. The companion's POST to the cockpit's API (#1421) is the kind cockpit (cockpitActions.ts); a write the
// agent makes itself with a connector (a mail, an Asana task, #1468) is the kind external: omac runs nothing, the
// agent told it was accepted does it. What the user does by hand (sign in to an account, add a member to a team, a
// setting in a console without connector, #1504) is the kind manual: nothing runs, the agent is told it is done or that the
// user will not do it, or the user hands it to the agent that proposed it (#1857), which does it or hands it back with why.
// A proposal may carry a question to settle first: the user's reply is kept and told to the agent.
// A proposal of the incoming triage names its item (#1505, item_id): one waits per item and kind (#1674), a new one replaces it (state
// replaced, by triage), nothing run nor told.
// A card accepted always ends (#1988): the server's stop waits for its run (setProposalGate), how far it went is kept
// (progress), and what a stop cut all the same is settled at the next start (settleInterrupted), never done twice.
// The only writer of `agent_proposals`.

import type { DatabaseSync } from 'node:sqlite';
import { SILENT_HINT } from '@omac/agents/silent.ts';
import { credential, credentialFor, listCredentials } from './credentials.ts';
import { type Summary, summaryOf } from './proposalSummary.ts';

export class Refused extends Error {}

export type ProposalState = 'pending' | 'accepted' | 'modified' | 'refused' | 'done' | 'failed' | 'replaced';
export type Fields = Record<string, string>;
// `key`: the i18n key the cockpit translates the label by (i18n/*.tsv, #1513); without it, or one the catalogue lacks, the
// label shows as given.
export type FieldSpec = { label: string; key?: string; editable?: boolean; multiline?: boolean; required?: boolean };
export type ProposalRun = { root: string; path: string; thread?: string | null; db?: DatabaseSync } & Partial<Trail> & RunVault;
// How far a run went (#1988), kept with the card: when it began, and what the kind noted before and after each act it could
// not do twice. before: the card was answered by an omac that kept nothing of it.
export type Progress = { began?: number; before?: boolean; undecided?: boolean; [mark: string]: string | number | boolean | undefined };
export type Trail = { progress: Progress; note: (marks: Record<string, string | number>) => void };
// What became of a run omac's stop cut (#1988): done or failed, with its proof as the result; again, when it surely did not
// happen or may be done twice; wait, when what it had started may still be going on; unknown, with what to check.
export type Interrupted = { how: 'done' | 'failed' | 'unknown'; result: string } | { how: 'again' } | { how: 'wait' };
export type InterruptedRun = ProposalRun & Trail & { answered: number; at: number };
// The credentials vault a run may write with (#1587): its state directory (the key's), and fetch, replaced in a test.
export type RunVault = { stateDir?: string; fetcher?: typeof fetch };
export type ProposalKind = {
  title: string;
  key?: string;
  fields: Record<string, FieldSpec>;
  // Where the proposal is made: a check that looks there (a name already taken, #2062) refuses before the card is answered.
  check?: (fields: Fields, place: { root: string; db: DatabaseSync }) => Fields;
  // The check is made again on a card accepted as proposed: what it looks at may have changed since.
  checkAgain?: boolean;
  // The agent told it was accepted acts on its fields itself (a write with its connector): they go with the answer, as the
  // agent told may not be the one that proposed it (a triaged item's card goes to the companion).
  tellFields?: boolean;
  // Done, the agent that proposed it has nothing left to do (#1751: work handed to another project's companion): its answer
  // opens no turn, as a mail omac wrote.
  quiet?: boolean;
  run: (fields: Fields, context: ProposalRun) => Promise<{ ok: boolean; result: string }>;
  // What became of the run a stop of omac cut (#1988); without it nobody can tell, and the card goes back to the user.
  interrupted?: (fields: Fields, run: InterruptedRun) => Promise<Interrupted>;
  // What the kind does with a refusal that says why (#1734: a merge card sent back to the task's agent with the user's
  // text): its answer is kept as the result, the proposal still refused, and the agent told it.
  refused?: (fields: Fields, reply: string, context: ProposalRun) => Promise<string>;
  // Why a card still waiting no longer waits (#1802: a merge card whose PR is merged, or redone by a newer card), '' when
  // it still does: closeOutdated closes it as replaced with that reason.
  outdated?: (proposal: Proposal, db: DatabaseSync) => string;
  // A run that failed may be retried from its card (#1852: a merge refused by a red check), as a mail's.
  retry?: boolean;
  // What the phone says when the card arrives, told whatever its importance (#1852: a task's end, its verdict); '' for
  // the usual rule.
  push?: (fields: Fields) => string;
  // Accepted on its own card only, never with the rest of its turn (#1878: a secret asked for, accepted by its creation).
  alone?: boolean;
  // The agent the card waits on may report on it while it waits (#1923: a reminder that woke the companion), as on an
  // action handed to it (reportHanded): done closes it with what it did, not done leaves its text on the card.
  agentReports?: boolean;
};
export type Proposal = {
  id: number; root: string; path: string; source: string; kind: string; fields: Fields; proposed: Fields | null; why: string;
  group: string; state: ProposalState; result: string; by: string; created: number; answered: number | null; ranAt: number | null;
  question: string; reply: string; importance: number; dueAt: number | null; itemId: number | null; say: Summary | null;
  handed: Handed;
  // The thread of the companion's chat that made it, told its result (#2073): '' its main conversation, null not known.
  thread: string | null;
  // Its run was cut and nobody can tell whether it happened (#1988): the user retries or dismisses it.
  undecided: boolean;
  // Its run is over, but what it launched waits for a worker (waitsOver, #2119).
  waits: boolean;
};
// Where an action for the user handed to the agent stands (#1857, handedStage): with the agent, done by it, handed back
// with its reason; '' for any other card.
export type Handed = 'agent' | 'agent_done' | 'returned' | '';
export type KindView = { title: string; key?: string; fields: Record<string, FieldSpec> };

const RESULT_LIMIT = 20_000;
const RECENT_ANSWERED = 50;

const KINDS = new Map<string, ProposalKind>();
export function registerProposalKind(name: string, kind: ProposalKind) {
  KINDS.set(name, kind);
}
export const proposalKind = (name: string): ProposalKind | undefined => KINDS.get(name);
export const proposalKinds = (): Record<string, KindView> => Object.fromEntries([...KINDS].map(([name, { title, key, fields }]) => [name, { title, key, fields }]));

const bounded = (text: string) => (text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}… (${text.length} characters, cut)` : text);
const sorted = (fields: Fields) => JSON.stringify(Object.fromEntries(Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))));
const parsedFields = (text: unknown): Fields | null => {
  if (typeof text !== 'string' || !text) return null;
  try {
    return JSON.parse(text) as Fields;
  } catch {
    return null;
  }
};

const rowOf = (row: Record<string, unknown> | undefined): Proposal | null => (row ? {
  id: Number(row.id), root: String(row.root), path: String(row.path), source: String(row.source), kind: String(row.kind),
  fields: parsedFields(row.fields) ?? {}, proposed: parsedFields(row.proposed), why: String(row.why), group: String(row.grp),
  state: row.state as ProposalState, result: String(row.result), by: String(row.by), created: Number(row.created),
  answered: row.answered === null ? null : Number(row.answered), ranAt: row.ran_at === null ? null : Number(row.ran_at),
  question: String(row.question ?? ''), reply: String(row.reply ?? ''),
  importance: row.importance === undefined || row.importance === null ? 1 : Number(row.importance), dueAt: row.due_at === undefined || row.due_at === null ? null : Number(row.due_at),
  itemId: row.item_id === undefined || row.item_id === null ? null : Number(row.item_id),
  say: summaryOf(String(row.kind), parsedFields(row.fields) ?? {}),
  handed: handedStage({ kind: String(row.kind), state: row.state as ProposalState, by: String(row.by), result: String(row.result) }),
  thread: typeof row.thread === 'string' ? row.thread : null,
  undecided: row.state === 'failed' && !!progressOf(row).undecided,
  waits: row.state === 'done' && !!progressOf(row).waits,
} : null);

const progressOf = (row: Record<string, unknown> | undefined): Progress => {
  const text = String(row?.progress ?? '');
  return text ? JSON.parse(text) as Progress : { before: true };
};
const readProgress = (db: DatabaseSync, id: number) => progressOf(db.prepare('SELECT progress FROM agent_proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined);
const keepProgress = (db: DatabaseSync, id: number, progress: Progress) => db.prepare('UPDATE agent_proposals SET progress = ? WHERE id = ?').run(JSON.stringify(progress), id);
function trailOf(db: DatabaseSync, id: number): Trail {
  const progress = readProgress(db, id);
  return { progress, note: (marks) => void keepProgress(db, id, Object.assign(progress, marks)) };
}

// The one rule of where an action for the user handed to the agent stands (#1857): the chat's thread and To do read it.
// Accepted without a run, it is with the agent; done by the agent, the agent did it; waiting again with the agent's
// reason, the agent handed it back.
export function handedStage(proposal: Pick<Proposal, 'kind' | 'state' | 'by' | 'result'>): Handed {
  if (proposal.kind !== 'manual') return '';
  if (proposal.state === 'accepted') return 'agent';
  if (proposal.state === 'done' && proposal.by === HANDED_BY) return 'agent_done';
  if (proposal.state === 'pending' && proposal.by === HANDED_BY && proposal.result) return 'returned';
  return '';
}
const HANDED_BY = 'agent';

export const getProposal = (db: DatabaseSync, id: number): Proposal | null => rowOf(db.prepare('SELECT * FROM agent_proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined);

// Values as text (a value that is not text is kept as JSON), only the kind's fields, the required ones given, then its check.
function checkedFields(name: string, given: Record<string, unknown>, place: { root: string; db: DatabaseSync }): Fields {
  const kind = KINDS.get(name);
  if (!kind) throw new Refused(`kind: one of ${[...KINDS.keys()].join(', ') || '(none registered)'}, not ${name}`);
  const fields: Fields = {};
  for (const [key, value] of Object.entries(given)) {
    if (!(key in kind.fields)) throw new Refused(`${name} has no field ${key}: ${Object.keys(kind.fields).join(', ')}`);
    if (value === undefined || value === null) continue;
    fields[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  for (const [key, spec] of Object.entries(kind.fields)) if (spec.required && !fields[key]?.trim()) throw new Refused(`${name} needs ${key}`);
  return kind.check ? kind.check(fields, place) : fields;
}

// The cards still waiting their kind says are outdated, closed as replaced with the reason (#1802): the chat's thread and
// Decisions both read the state. Nothing run nor told. The ids closed.
export function closeOutdated(db: DatabaseSync, at: number): number[] {
  const closed: number[] = [];
  for (const row of db.prepare("SELECT * FROM agent_proposals WHERE state = 'pending' ORDER BY id").all() as Record<string, unknown>[]) {
    const proposal = rowOf(row)!;
    const reason = KINDS.get(proposal.kind)?.outdated?.(proposal, db) ?? '';
    if (!reason) continue;
    const taken = db.prepare("UPDATE agent_proposals SET state = 'replaced', by = 'omac', result = ?, answered = ? WHERE id = ? AND state = 'pending'").run(bounded(reason), at, proposal.id);
    if (Number(taken.changes)) closed.push(proposal.id);
  }
  return closed;
}

// A proposal, kept for the user's answer: nothing runs. The same action proposed again in the project, while the first
// waits or once the user refused it, is refused. One naming an item replaces the proposal of the same kind
// still waiting on that item (#1674): a reply beside the task, not instead of it. REPEAT (omac's own cards) lets one the
// user refused come back.
export function propose(db: DatabaseSync, proposal: { kind: string; fields: Record<string, unknown>; why: string; root: string; path?: string; source?: string; group?: string; question?: string; importance?: number | null; dueAt?: number | null; itemId?: number | null; thread?: string | null; repeat?: boolean }, at: number): number {
  const why = proposal.why.trim();
  if (!why) throw new Refused('why: one sentence for the user');
  const fields = sorted(checkedFields(proposal.kind, proposal.fields, { root: proposal.root, db }));
  const twin = proposal.repeat ? undefined : db.prepare("SELECT id, state FROM agent_proposals WHERE root = ? AND kind = ? AND state IN ('pending', 'refused') AND (fields = ? OR proposed = ?) ORDER BY id DESC LIMIT 1")
    .get(proposal.root, proposal.kind, fields, fields) as { id: number; state: string } | undefined;
  if (twin) throw new Refused(`already proposed as proposal ${twin.id} (${twin.state === 'pending' ? 'waiting for the user' : 'refused by the user'}): do not propose it again`);
  const id = Number(db.prepare('INSERT INTO agent_proposals (root, path, source, kind, fields, why, grp, question, importance, due_at, item_id, thread, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(proposal.root, proposal.path ?? '', proposal.source ?? '', proposal.kind, fields, why, proposal.group ?? '', proposal.question?.trim() ?? '', proposal.importance ?? 1, proposal.dueAt ?? null, proposal.itemId ?? null, proposal.thread ?? null, at).lastInsertRowid);
  if (proposal.itemId != null) {
    db.prepare("UPDATE agent_proposals SET state = 'replaced', by = 'triage', result = ?, answered = ? WHERE item_id = ? AND root = ? AND kind = ? AND state = 'pending' AND id != ?")
      .run(`replaced by proposal ${id}`, at, proposal.itemId, proposal.root, proposal.kind, id);
  }
  return id;
}

// What a routine reads of its project's proposals (#1933): those waiting and those refused in the last REFUSED_DAYS,
// newest first, PROJECT_PROPOSALS at most, as the agent needs them.
const REFUSED_DAYS = 30;
const PROJECT_PROPOSALS = 50;
export type ProposalView = Pick<Proposal, 'id' | 'kind' | 'state' | 'why' | 'fields' | 'question' | 'reply' | 'created' | 'answered'>;
export function projectProposals(db: DatabaseSync, root: string, at: number): ProposalView[] {
  const rows = db.prepare(`SELECT * FROM agent_proposals WHERE root = ? AND (state = 'pending' OR (state = 'refused' AND COALESCE(answered, created) >= ?))
    ORDER BY id DESC LIMIT ${PROJECT_PROPOSALS}`).all(root, at - REFUSED_DAYS * 86400) as Record<string, unknown>[];
  return rows.map((row) => {
    const { id, kind, state, why, fields, question, reply, created, answered } = rowOf(row)!;
    return { id, kind, state, why, fields, question, reply, created, answered };
  });
}

// The proposals that cover these items, newest first.
export function itemProposals(db: DatabaseSync, root: string, itemIds: number[]): Proposal[] {
  if (!itemIds.length) return [];
  return (db.prepare(`SELECT * FROM agent_proposals WHERE root = ? AND item_id IN (${itemIds.map(() => '?').join(', ')}) ORDER BY id DESC`).all(root, ...itemIds) as Record<string, unknown>[]).map((row) => rowOf(row)!);
}

// The report these proposals were born of (#1560): the message a routine run or the companion posted once done, linked to
// what the project's companion side (no task's path, no triaged item) proposed since SINCE and no report claimed yet.
export function linkProposals(db: DatabaseSync, messageId: number, root: string, since: number): number {
  if (!root) return 0;
  return Number(db.prepare("UPDATE agent_proposals SET message_id = ? WHERE root = ? AND path = '' AND item_id IS NULL AND message_id IS NULL AND created >= ?")
    .run(messageId, root, since).changes);
}

export type Answer = { decision: 'accept' | 'refuse' | 'self' | 'retry' | 'agent'; fields?: Record<string, unknown>; by?: string; reply?: string };

// What a card the user did themselves keeps as its result (#1572): nothing ran.
export const SELF_RESULT = 'done by the user';

// What the server around the runs says (the cockpit's JOBS, #1988): why it takes no action any more, '' while it does, and
// the run it lets end before it stops.
export type ProposalGate = { stopping: () => string; during: <T>(id: number, title: string, work: () => Promise<T>) => Promise<T> };
let gate: ProposalGate = { stopping: () => '', during: (_id, _title, work) => work() };
export function setProposalGate(given: ProposalGate) {
  gate = given;
}
const titled = (proposal: Proposal) => `proposal ${proposal.id} (${KINDS.get(proposal.kind)?.title ?? proposal.kind})`;

// The cards this process runs: settleInterrupted leaves them.
const RUNNING = new Set<number>();
// Accepted, its run not over: under way, or left to the next server.
export const stillRuns = (proposal: Proposal) => ['accepted', 'modified'].includes(proposal.state) && proposal.handed !== 'agent';

// A run not begun when the server stops, or refused only because it stops, is left to the next one.
async function runProposal(db: DatabaseSync, proposal: Proposal, fields: Fields, vault: RunVault): Promise<Proposal> {
  if (gate.stopping()) return getProposal(db, proposal.id)!;
  RUNNING.add(proposal.id);
  try {
    return await gate.during(proposal.id, titled(proposal), () => runTracked(db, proposal, fields, vault));
  } finally {
    RUNNING.delete(proposal.id);
  }
}

async function runTracked(db: DatabaseSync, proposal: Proposal, fields: Fields, vault: RunVault): Promise<Proposal> {
  const trail = trailOf(db, proposal.id);
  trail.note({ began: Date.now() / 1000 });
  let outcome: { ok: boolean; result: string };
  try {
    const kind = KINDS.get(proposal.kind);
    if (!kind) throw new Error(`no kind ${proposal.kind} here to run it`);
    outcome = await kind.run(fields, { root: proposal.root, path: proposal.path, thread: proposal.thread, db, ...trail, ...vault });
  } catch (error) {
    outcome = { ok: false, result: error instanceof Error ? error.message : String(error) };
  }
  const stopping = gate.stopping();
  if (!outcome.ok && stopping && outcome.result.includes(stopping)) {
    const { began: _refused, ...kept } = trail.progress;
    keepProgress(db, proposal.id, kept);
    return getProposal(db, proposal.id)!;
  }
  return ranTo(db, proposal.id, outcome);
}

function ranTo(db: DatabaseSync, id: number, outcome: { ok: boolean; result: string }): Proposal {
  const at = Date.now() / 1000;
  db.prepare('UPDATE agent_proposals SET state = ?, result = ?, ran_at = ? WHERE id = ?').run(outcome.ok ? 'done' : 'failed', bounded(outcome.result), at, id);
  if (outcome.ok) closeOutdated(db, at);
  return getProposal(db, id)!;
}

// The cards done whose run left something still to come (#2119: a start its worker has not made yet), noted by their kind as
// `waits`, by the name of what they wait for. OUTCOME says what came of it, a failure as the run's own.
export function waitsOver(db: DatabaseSync, waits: string, outcome: (proposal: Proposal) => { ok: boolean; result: string }): Proposal[] {
  const rows = db.prepare(`SELECT * FROM agent_proposals WHERE state = 'done' AND progress LIKE '%"waits":%' ORDER BY id`).all() as Record<string, unknown>[];
  return rows.filter((row) => progressOf(row).waits === waits).map((row) => {
    const { waits: _over, ...kept } = progressOf(row);
    keepProgress(db, Number(row.id), kept);
    return ranTo(db, Number(row.id), outcome(rowOf(row)!));
  });
}

// The cards accepted whose run a stop of omac cut (#1988), settled once by the next server, and again while one waits: the
// one rule of what becomes of them. A run not begun runs; else its kind says what became of it (interrupted), and what
// nobody can tell goes back to the user, never run a second time by itself. A card answered before omac kept its progress
// is never run again: it may have been proposed and done again since. An action for the user handed to
// the agent is no run. SETTLED hears of each card as it ends; true while one still waits.
export async function settleInterrupted(db: DatabaseSync, at: number, settled: (proposal: Proposal) => Promise<void>, vault: RunVault = {}): Promise<boolean> {
  let waits = false;
  for (const row of db.prepare("SELECT * FROM agent_proposals WHERE state IN ('accepted', 'modified') ORDER BY id").all() as Record<string, unknown>[]) {
    const proposal = rowOf(row)!;
    if (RUNNING.has(proposal.id) || (proposal.kind === 'manual' && !row.progress)) continue;
    if (gate.stopping()) return false;
    const trail = trailOf(db, proposal.id);
    const { began, before } = trail.progress;
    const fate = !before && began === undefined ? { how: 'again' as const } : await fateOf(db, proposal, trail, at, vault);
    if (fate.how === 'wait') {
      waits = true;
      continue;
    }
    if (fate.how === 'again' && !before) {
      const ran = await runProposal(db, proposal, proposal.fields, vault);
      if (!stillRuns(ran)) await settled(ran);
      continue;
    }
    if (fate.how === 'again' || fate.how === 'unknown') keepProgress(db, proposal.id, { ...trail.progress, undecided: true });
    await settled(ranTo(db, proposal.id, { ok: fate.how === 'done', result: fate.how === 'again' ? UNTRACED : fate.result }));
  }
  return waits;
}

const UNTRACED = 'it was answered by an older omac, which kept no trace of its run, and nothing shows that it was done';
const UNTOLD = 'nothing omac can read shows whether it was done: look where it was to be done';

async function fateOf(db: DatabaseSync, proposal: Proposal, trail: Trail, at: number, vault: RunVault): Promise<Interrupted> {
  const interrupted = KINDS.get(proposal.kind)?.interrupted;
  if (!interrupted) return { how: 'unknown', result: UNTOLD };
  try {
    return await interrupted(proposal.fields, { root: proposal.root, path: proposal.path, db, ...trail, ...vault, answered: proposal.answered ?? proposal.created, at });
  } catch (error) {
    return { how: 'unknown', result: `omac could not look whether it was done: ${error instanceof Error ? error.message : String(error)}` };
  }
}

// A run that does nothing outside omac's own state, or that looks before it acts: done again without harm.
export const runsAgain = async (): Promise<Interrupted> => ({ how: 'again' });

async function refusedRun(db: DatabaseSync, proposal: Proposal, refused: NonNullable<ProposalKind['refused']>, reply: string, vault: RunVault): Promise<Proposal> {
  let result: string;
  try {
    result = await refused(proposal.fields, reply, { root: proposal.root, path: proposal.path, db, ...vault });
  } catch (error) {
    result = `not sent back: ${error instanceof Error ? error.message : String(error)}`;
  }
  db.prepare('UPDATE agent_proposals SET result = ?, ran_at = ? WHERE id = ?').run(bounded(result), Date.now() / 1000, proposal.id);
  return getProposal(db, proposal.id)!;
}

// The user's answer, once only (a second is refused). Accept runs the action, with the fields the user changed if any (only
// the editable ones, checked again); its result is kept, a failure as well as a success. The reply to its question, if
// any, is kept either way. Self (a mail, an Asana change, a Slack message the user does themselves, #1572) runs nothing:
// done by the user. Retry runs again an action of those kinds that failed, with its fields as accepted; refuse dismisses it.
export async function answerProposal(db: DatabaseSync, id: number, answer: Answer, at: number, vault: RunVault = {}): Promise<Proposal> {
  const taken = takeAnswer(db, id, answer, at, vault);
  return taken.run ? taken.run() : taken.proposal;
}

// The answer recorded at once and its run going on (#1703): a task card's start can last minutes (the issue created, the
// backlog synced, the worker updated first), longer than the page waits for an answer. PROPOSAL is the answer as recorded
// (accepted or modified while it runs); RAN ends with the proposal as its run left it.
export function answerProposalSoon(db: DatabaseSync, id: number, answer: Answer, at: number, vault: RunVault = {}): { proposal: Proposal; ran: Promise<Proposal> } {
  const taken = takeAnswer(db, id, answer, at, vault);
  return { proposal: taken.proposal, ran: taken.run ? taken.run() : Promise.resolve(taken.proposal) };
}

// The answer written, and the run it calls for (none for a refusal or a card the user did themselves).
type Taken = { proposal: Proposal; run: (() => Promise<Proposal>) | null };

function takeAnswer(db: DatabaseSync, id: number, answer: Answer, at: number, vault: RunVault): Taken {
  const current = getProposal(db, id);
  if (!current) throw new Refused(`no proposal ${id}`);
  if (gate.stopping()) throw new Refused(gate.stopping());
  const by = answer.by || 'user';
  if (answer.decision === 'retry') {
    if (current.state !== 'failed' || !(isDirect(current.kind) || KINDS.get(current.kind)?.retry || current.undecided)) throw new Refused(`proposal ${id} has no failed run to retry`);
    const { began: _began, before: _before, undecided: _undecided, ...kept } = readProgress(db, id);
    const taken = db.prepare("UPDATE agent_proposals SET state = ?, by = ?, answered = ?, ran_at = NULL, progress = ? WHERE id = ? AND state = 'failed'").run(current.proposed ? 'modified' : 'accepted', by, at, JSON.stringify(kept), id);
    if (Number(taken.changes) === 0) throw new Refused(`proposal ${id} has no failed run to retry`);
    return { proposal: getProposal(db, id)!, run: () => runProposal(db, current, current.fields, vault) };
  }
  const reply = answer.reply?.trim() ?? '';
  if (answer.decision === 'refuse' && current.state === 'failed') {
    const taken = db.prepare("UPDATE agent_proposals SET state = 'refused', by = ?, reply = ?, answered = ? WHERE id = ? AND state = 'failed'").run(by, reply, at, id);
    if (Number(taken.changes) === 0) throw new Refused(`proposal ${id} is already answered`);
    return { proposal: getProposal(db, id)!, run: null };
  }
  if (current.state !== 'pending') throw new Refused(`proposal ${id} is already answered`);
  if (answer.decision === 'refuse') {
    const taken = db.prepare("UPDATE agent_proposals SET state = 'refused', by = ?, reply = ?, answered = ? WHERE id = ? AND state = 'pending'").run(by, reply, at, id);
    if (Number(taken.changes) === 0) throw new Refused(`proposal ${id} is already answered`);
    const refused = KINDS.get(current.kind)?.refused;
    return { proposal: getProposal(db, id)!, run: refused && reply ? () => gate.during(id, titled(current), () => refusedRun(db, current, refused, reply, vault)) : null };
  }
  if (answer.decision === 'self') {
    if (!isDirect(current.kind)) throw new Refused(`proposal ${id}: only a mail, an Asana change, a Slack message or a calendar event is done by the user`);
    const taken = db.prepare("UPDATE agent_proposals SET state = 'done', result = ?, by = ?, reply = ?, answered = ?, ran_at = ? WHERE id = ? AND state = 'pending'").run(SELF_RESULT, by, reply, at, at, id);
    if (Number(taken.changes) === 0) throw new Refused(`proposal ${id} is already answered`);
    return { proposal: getProposal(db, id)!, run: null };
  }
  if (answer.decision === 'agent') {
    if (current.kind !== 'manual') throw new Refused(`proposal ${id}: only an action for the user is handed to the agent`);
    const taken = db.prepare("UPDATE agent_proposals SET state = 'accepted', result = '', by = ?, reply = ?, answered = ?, ran_at = NULL WHERE id = ? AND state = 'pending'").run(by, reply, at, id);
    if (Number(taken.changes) === 0) throw new Refused(`proposal ${id} is already answered`);
    return { proposal: getProposal(db, id)!, run: null };
  }
  const kind = KINDS.get(current.kind);
  let fields = current.fields;
  if (answer.fields || kind?.checkAgain) {
    for (const [key, value] of Object.entries(answer.fields ?? {})) {
      if (!kind?.fields[key]?.editable && (typeof value === 'string' ? value : JSON.stringify(value)) !== current.fields[key]) throw new Refused(`${key} cannot be changed`);
    }
    fields = checkedFields(current.kind, { ...current.fields, ...answer.fields }, { root: current.root, db });
  }
  const changed = sorted(fields) !== sorted(current.fields);
  const taken = db.prepare("UPDATE agent_proposals SET state = ?, fields = ?, proposed = ?, by = ?, reply = ?, answered = ?, progress = '{}' WHERE id = ? AND state = 'pending'")
    .run(changed ? 'modified' : 'accepted', sorted(fields), changed ? sorted(current.fields) : '', by, reply, at, id);
  if (Number(taken.changes) === 0) throw new Refused(`proposal ${id} is already answered`);
  return { proposal: getProposal(db, id)!, run: () => runProposal(db, current, fields, vault) };
}

// What the agent says of an action for the user it was handed (#1857, the MCP tool proposal_report): done, with what it did,
// or not, with why (a sign-in that needs the user, a 2FA code, a right it lacks): the card waits on the user again. The
// same for a card still waiting whose kind lets its agent report (agentReports, #1923).
export function reportHanded(db: DatabaseSync, id: number, root: string, report: { done: boolean; text: string }, at: number): Proposal {
  const text = report.text.trim();
  if (!text) throw new Refused(report.done ? 'text: what you did, in one sentence' : 'text: why you cannot, in one sentence');
  const current = getProposal(db, id);
  const waiting = current?.state === 'pending' && !!KINDS.get(current.kind)?.agentReports;
  if (!current || current.root !== root || (handedStage(current) !== 'agent' && !waiting)) throw new Refused(`proposal ${id}: no action handed to you waits for your report`);
  const from = waiting ? 'pending' : 'accepted';
  const taken = report.done
    ? db.prepare("UPDATE agent_proposals SET state = 'done', by = ?, result = ?, answered = COALESCE(answered, ?), ran_at = ? WHERE id = ? AND state = ?").run(HANDED_BY, bounded(text), at, at, id, from)
    : db.prepare("UPDATE agent_proposals SET state = 'pending', by = ?, result = ?, answered = NULL, ran_at = ? WHERE id = ? AND state = ?").run(HANDED_BY, bounded(text), at, id, from);
  if (Number(taken.changes) === 0) throw new Refused(`proposal ${id}: no action handed to you waits for your report`);
  return getProposal(db, id)!;
}

// The proposals of a turn still waiting that its group's acceptance takes (not those accepted alone).
function groupWaiting(db: DatabaseSync, group: string): number[] {
  if (!group) throw new Refused('group: the turn of the proposals');
  const rows = db.prepare("SELECT id, kind FROM agent_proposals WHERE grp = ? AND state = 'pending' ORDER BY id").all(group) as { id: number; kind: string }[];
  const ids = rows.filter((row) => !KINDS.get(row.kind)?.alone).map((row) => row.id);
  if (!ids.length) throw new Refused(`nothing waits in ${group}`);
  return ids;
}

// Every proposal of a turn still waiting, accepted as proposed, one after the other.
export async function acceptGroup(db: DatabaseSync, group: string, by: string, at: number, vault: RunVault = {}): Promise<Proposal[]> {
  const ids = groupWaiting(db, group);
  const answered: Proposal[] = [];
  for (const id of ids) answered.push(await answerProposal(db, id, { decision: 'accept', by }, at, vault));
  return answered;
}

// The same, the answers recorded at once and their runs going on one after the other (answerProposalSoon).
export function acceptGroupSoon(db: DatabaseSync, group: string, by: string, at: number, vault: RunVault = {}): { proposals: Proposal[]; ran: Promise<Proposal[]> } {
  const ids = groupWaiting(db, group);
  const taken = ids.map((id) => takeAnswer(db, id, { decision: 'accept', by }, at, vault));
  const ran = (async () => {
    const done: Proposal[] = [];
    for (const one of taken) done.push(one.run ? await one.run() : one.proposal);
    return done;
  })();
  return { proposals: taken.map((one) => one.proposal), ran };
}

// What the agent is told of its proposal, once answered. A mail, an Asana change or a Slack message (#1572) is done by omac
// or by the user: the agent is only told, with nothing to do.
export function answerText(proposal: Proposal): string {
  const what = titled(proposal);
  const replied = proposal.reply ? ` The user's reply to your question "${proposal.question}": ${proposal.reply}` : '';
  const manual = proposal.kind === 'manual';
  if (proposal.state === 'refused' && KINDS.get(proposal.kind)?.refused && proposal.result) return `${what}: refused by the user, ${proposal.result}.`;
  if (proposal.state === 'refused') return `${what}: ${manual ? 'the user will not do it' : 'refused by the user'}.${replied}`;
  const changed = proposal.proposed ? ` with these fields changed by the user: ${JSON.stringify(proposal.fields)}`
    : KINDS.get(proposal.kind)?.tellFields ? ` with these fields: ${JSON.stringify(proposal.fields)}` : '';
  if (proposal.undecided) return `${what}: accepted by the user${changed}, but omac stopped during its run and cannot tell whether it was done: ${proposal.result}. The card is back with the user, who retries or dismisses it: do nothing.${replied}`;
  if (isDirect(proposal.kind)) {
    if (proposal.state === 'failed') return `${what}: accepted by the user${changed}, omac's run failed: ${proposal.result}. The card offers the user to retry: do nothing.${replied}`;
    if (proposal.result === SELF_RESULT) return `${what}: done by the user themselves, nothing ran: do nothing.${replied}`;
    return `${what}: accepted by the user${changed} and done by omac: ${proposal.result}. Nothing to do.${replied}`;
  }
  if (proposal.state === 'failed') return `${what}: accepted by the user${changed}, its run failed: ${proposal.result}${replied}`;
  if (handedStage(proposal) === 'agent') return `${what}: the user hands it to you: do it yourself with your tools (${JSON.stringify(proposal.fields)}), then call proposal_report with done or why you can't.${replied}`;
  if (manual) return `${what}: done by the user${changed}.${replied}`;
  return `${what}: accepted by the user${changed} and run: ${proposal.result}${replied}`;
}

// An answer that needs nothing of the agent (#1613): a mail, an Asana change or a Slack message done, by omac or by the user,
// an action for the user done, or a kind quiet once done, as proposed and with no reply to its question; and a card back with
// the user as nobody can tell whether it was done (#1988).
export const quietAnswer = (proposal: Proposal): boolean =>
  proposal.undecided || (proposal.state === 'done' && !proposal.proposed && !proposal.reply && (isDirect(proposal.kind) || proposal.kind === 'manual' || !!KINDS.get(proposal.kind)?.quiet));

// The agent that proposed it told of the answer, as its feedback (held: it goes at the end of its turn). A card without its
// agent (before #1469) goes to the project's companion. The caller asks for the delivery (held.request). A quiet answer
// (quietAnswer) opens no turn: held quiet, it goes with the next text the agent is sent (packages/agents/core/held.ts).
// HOLD is given the thread that made it, '' for none (#2073).
export function tellAgent(hold: (path: string, text: string, quiet: boolean, thread: string) => void, tasks: { orchestrator?: string; root?: string; path?: string }[], proposal: Proposal): string | null {
  const target = proposal.path || tasks.find((task) => task.orchestrator === '1' && task.root === proposal.root)?.path;
  if (!target) return null;
  if (quietAnswer(proposal)) hold(target, answerText(proposal), true, proposal.thread ?? '');
  else hold(target, `[omac] ${answerText(proposal)} ${SILENT_HINT}`, false, proposal.thread ?? '');
  return target;
}

// A situation that needs the user, as omac's own card of To do (#1900): an action for the user (manual), where and how,
// rather than a bare alert. One card per GROUP (the situation, e.g. omac-need@quota|account|window) while it waits: the
// same situation told again keeps it, and fresh is false, so that the phone is not told twice.
export function omacCard(db: DatabaseSync, card: { root: string; group: string; why: string; action: string; where: string; steps?: string; path?: string }, at: number): { id: number; fresh: boolean } {
  if (!card.group.trim()) throw new Refused('group: the situation the card is for');
  const waiting = db.prepare("SELECT id FROM agent_proposals WHERE grp = ? AND source = 'omac' AND state = 'pending' ORDER BY id LIMIT 1").get(card.group) as { id: number } | undefined;
  if (waiting) return { id: waiting.id, fresh: false };
  const id = propose(db, {
    kind: 'manual', root: card.root, path: card.path ?? '', source: 'omac', group: card.group, importance: 2, why: card.why, repeat: true,
    fields: { action: card.action, where: card.where, ...(card.steps ? { steps: card.steps } : {}) },
  }, at);
  return { id, fresh: true };
}

// What the cockpit shows: every proposal waiting (one back with the user undecided too, #1988), and the last ones answered.
const WAITING = `(state = 'pending' OR (state = 'failed' AND progress LIKE '%"undecided":true%'))`;
export function listProposals(db: DatabaseSync): Proposal[] {
  const rows = db.prepare(`SELECT * FROM agent_proposals WHERE ${WAITING}
    UNION ALL SELECT * FROM (SELECT * FROM agent_proposals WHERE NOT ${WAITING} ORDER BY COALESCE(answered, created) DESC LIMIT ${RECENT_ANSWERED})
    ORDER BY id`).all() as Record<string, unknown>[];
  return rows.map((row) => rowOf(row)!);
}

export function proposalsStamp(db: DatabaseSync): string {
  const row = db.prepare('SELECT COUNT(*) AS n, MAX(id) AS id, MAX(COALESCE(ran_at, answered, 0)) AS at, SUM(state = \'pending\') AS waiting FROM agent_proposals').get() as Record<string, number | null>;
  return `${row.n}|${row.id ?? 0}|${row.at ?? 0}|${row.waiting ?? 0}`;
}

// A write outside omac the agent makes itself, with its connector, once the user accepts it (a bot's, #1468): nothing runs
// here, the answer the agent is told is its go. A reply in a conversation (a Slack thread, #1566) carries the thread it
// answers: a sentence, then its last three messages.
registerProposalKind('external', {
  title: 'write outside omac',
  key: 'proposal.kind.external',
  fields: {
    action: { label: 'action', key: 'proposal.field.external.action', required: true },
    target: { label: 'where', key: 'proposal.field.external.target', required: true },
    content: { label: 'content', key: 'proposal.field.external.content', editable: true, multiline: true },
    thread: { label: 'thread', key: 'proposal.field.external.thread', multiline: true },
  },
  tellFields: true,
  interrupted: runsAgain,
  run: async () => ({ ok: true, result: 'do it now yourself, exactly as accepted, then say it is done' }),
});

// A mail, a change of an Asana task, a reply on Slack and a calendar event (#1678), with their form (#1567): the card shows them ready (to, subject,
// body; each field changed before → after; the channel and the reply), the user changes the editable ones in place. Its
// button does it at once (#1572): omac runs a short agent without session (`omac routine act`, packages/conversation/lib/routine.sh)
// on the project's claude.ai connector, allowed only the tools of the kind (DIRECT), with the fields as accepted and nothing
// to decide; it ends with one JSON line, {ok, result, link} or {ok: false, reason}. A mail is only ever a draft. A Slack
// message goes out without an agent when the vault has the user's token (#1587, runSlack). The agent that proposed it is
// told afterwards, with nothing to do.
export type Direct = { connector: string; tools: string[]; prompt: string };
export type ConnectorRun = (root: string, direct: Direct, fields: Fields) => Promise<{ code: number; out: string }>;
const ACT_SECONDS = 180;
const connectorTools = (connector: string, names: string[]) => names.map((name) => `mcp__claude_ai_${connector}__${name}`);
export const DIRECT: Record<string, Direct> = {
  mail: { connector: 'Gmail', tools: connectorTools('Gmail', ['create_draft', 'get_thread']), prompt: 'proposal-act-mail' },
  asana: { connector: 'Asana', tools: connectorTools('Asana', ['get_task', 'get_project', 'get_me', 'search_objects', 'update_tasks', 'create_tasks', 'add_comment']), prompt: 'proposal-act-asana' },
  slack: { connector: 'Slack', tools: connectorTools('Slack', ['slack_send_message', 'slack_search_channels']), prompt: 'proposal-act-slack' },
  event: { connector: 'Google_Calendar', tools: connectorTools('Google_Calendar', ['create_event', 'update_event', 'respond_to_event', 'delete_event', 'get_event']), prompt: 'proposal-act-event' },
};

let connectorRun: ConnectorRun = async (root, direct, fields) => {
  const { omac } = await import('@omac/base/state.ts');
  return omac(['routine', 'act', root, direct.connector, direct.tools.join(','), direct.prompt], { stdin: JSON.stringify(fields), timeout: ACT_SECONDS + 30 });
};
export function setConnectorRun(run: ConnectorRun) {
  connectorRun = run;
}

// The agent's last JSON line: done with its result and link, or failed with its reason; without one, failed with what it said.
export function actOutcome(code: number, out: string): { ok: boolean; result: string } {
  for (const line of out.trim().split('\n').reverse()) {
    const text = line.trim().replace(/^`+|`+$/g, '');
    if (!text.startsWith('{')) continue;
    try {
      const said = JSON.parse(text) as { ok?: unknown; result?: unknown; link?: unknown; reason?: unknown };
      if (typeof said.ok !== 'boolean') continue;
      if (!said.ok) return { ok: false, result: String(said.reason || said.result || 'the action failed') };
      return { ok: true, result: [said.result, said.link].filter((part) => typeof part === 'string' && part.trim()).join(' ') || 'done' };
    } catch {}
  }
  return { ok: false, result: out.trim() || `the action ended without a result (code ${code})` };
}

const runDirect = (name: string) => async (fields: Fields, context: ProposalRun) => {
  const { code, out } = await connectorRun(context.root, DIRECT[name], fields);
  return actOutcome(code, out);
};
export const isDirect = (kind: string) => kind in DIRECT;

// A text to send with a hole the user would have to fill: a bracket asking (« [quoi ?] », « [date…] »), a TODO.
const HOLE = /\[[^\]\n]*(\?|…|\.\.\.|\bTODO\b|\bXXX\b|\bTBD\b|à compléter|to fill)[^\]\n]*\]/i;
const whole = (name: string, text = '') => {
  const hole = HOLE.exec(text);
  if (hole) throw new Refused(`${name}: a text ready to send, without a hole to fill nor variants to choose from (${hole[0]})`);
};

const ADDRESS = /^[^\s@,]+@[^\s@,]+$/;
const addresses = (name: string, text = '') => {
  const list = text.split(',').map((one) => one.trim()).filter(Boolean);
  if (list.some((one) => !ADDRESS.test(one))) throw new Refused(`${name}: e-mail addresses separated by commas, not ${text}`);
  return list.join(', ');
};

registerProposalKind('mail', {
  title: 'mail draft',
  key: 'proposal.kind.mail',
  fields: {
    to: { label: 'to', key: 'proposal.field.mail.to', editable: true, required: true },
    cc: { label: 'cc', key: 'proposal.field.mail.cc', editable: true },
    subject: { label: 'subject', key: 'proposal.field.mail.subject', editable: true, required: true },
    body: { label: 'body', key: 'proposal.field.mail.body', editable: true, multiline: true, required: true },
    thread: { label: 'thread (link)', key: 'proposal.field.mail.thread' },
  },
  check: (fields) => {
    const { cc: _cc, ...rest } = fields;
    const cc = addresses('cc', fields.cc);
    whole('subject', fields.subject);
    whole('body', fields.body);
    return { ...rest, to: addresses('to', fields.to), ...(cc ? { cc } : {}) };
  },
  run: runDirect('mail'),
});

// action: update (the default: changes, a JSON object, each field of the task changed — assignee, due, status, priority… —
// to its [before, after], and/or a comment), create (name in project, its fields in changes as [before, after] too), or
// complete (the task closed, with a comment if any).
const ASANA_ACTIONS = ['update', 'create', 'complete'];

// A task to complete, without a comment, is closed by omac itself (#2109) when the vault holds an Asana key for the project, else
// a common one: one call, no agent, no model. Anything else, or a task that key may not change, goes through the connector.
const runAsana = async (fields: Fields, context: ProposalRun) => {
  const { asanaTaskOf, setAsanaDone, SourceError } = await import('./sourceCards.ts');
  const task = fields.action === 'complete' && !fields.comment?.trim() ? asanaTaskOf(fields.task) : '';
  const found = task && context.db && context.stateDir ? credentialFor(context.db, context.root, 'asana') : null;
  if (!found) return runDirect('asana')(fields, context);
  try {
    await setAsanaDone(await credential(context.root, 'asana', { db: context.db!, stateDir: context.stateDir!, fetcher: context.fetcher }), task, true, context.fetcher ?? fetch);
  } catch (error) {
    if (error instanceof SourceError && [403, 404].includes(error.status)) return runDirect('asana')(fields, context);
    throw error;
  }
  const { ASANA_TASKS } = await import('./asanaTasks.ts');
  ASANA_TASKS.wrote(task, true, Date.now() / 1000);
  return { ok: true, result: `task completed ${fields.task}` };
};
registerProposalKind('asana', {
  title: 'Asana change',
  key: 'proposal.kind.asana',
  fields: {
    action: { label: 'action: update, create or complete', key: 'proposal.field.asana.action' },
    task: { label: 'task (link)', key: 'proposal.field.asana.task' },
    project: { label: 'project (link)', key: 'proposal.field.asana.project' },
    name: { label: 'name', key: 'proposal.field.asana.name', editable: true },
    changes: { label: 'changes, {"field": ["before", "after"]}', key: 'proposal.field.asana.changes' },
    comment: { label: 'comment', key: 'proposal.field.asana.comment', editable: true, multiline: true },
  },
  check: (fields) => {
    const action = fields.action?.trim() || 'update';
    if (!ASANA_ACTIONS.includes(action)) throw new Refused(`action: ${ASANA_ACTIONS.join(', ')}, not ${action}`);
    if (action === 'create' && (!fields.project?.trim() || !fields.name?.trim())) throw new Refused('asana create needs project and name');
    if (action !== 'create' && !fields.task?.trim()) throw new Refused(`asana ${action} needs task`);
    if (action === 'update' && !fields.changes?.trim() && !fields.comment?.trim()) throw new Refused('asana needs changes or comment');
    whole('name', fields.name);
    whole('comment', fields.comment);
    const checked = { ...fields, ...(fields.action ? { action } : {}) };
    if (!fields.changes) return checked;
    let changes: unknown;
    try {
      changes = JSON.parse(fields.changes);
    } catch {
      changes = null;
    }
    const pairs = changes && typeof changes === 'object' && !Array.isArray(changes) ? Object.values(changes) : null;
    if (!pairs?.length || !pairs.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((side) => typeof side === 'string'))) {
      throw new Refused('changes: a JSON object, each changed field to its ["before", "after"]');
    }
    return checked;
  },
  run: runAsana,
});

// A Slack message accepted goes out from omac itself (#1587) when the vault holds the user's own token (xoxp-) for the project,
// else a common one: chat.postMessage in the user's name, in the thread of the link if any, no agent, no model. A bot's token
// (xoxb-) would post as the bot: the connector does it then, and the card says why. Without a Slack credential, the connector.
const SLACK_API = 'https://slack.com/api';
export const SLACK_BOT_ONLY = "the vault's Slack token is a bot's (xoxb-), which would post as the bot: sent by the claude.ai connector instead";

// The channel and thread_ts of a Slack link: …/archives/C123/p1700000000123456, its ?thread_ts= when it is a reply's.
export function slackThreadOf(link = ''): { channel: string; ts: string } | null {
  const found = /\/archives\/([A-Z0-9]+)\/p(\d{7,})(\d{6})/.exec(link);
  if (!found) return null;
  const parent = /[?&]thread_ts=(\d+\.\d+)/.exec(link);
  return { channel: found[1], ts: parent ? parent[1] : `${found[2]}.${found[3]}` };
}

async function slackCall(fetcher: typeof fetch, token: string, method: string, body: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetcher(`${SLACK_API}/${method}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString(),
  });
  const said = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!said) return { ok: false, error: `HTTP ${response.status}` };
  return said;
}

// The channel Slack takes from the card's: an agent writes « #client-x (C0EXAMPLE01) » for the user to read, and Slack
// finds no channel by that whole label; its id wins, else the name as written.
export function slackChannelOf(value: string): string {
  return value.match(/\b([CGD][A-Z0-9]{8,})\b/)?.[1] ?? value.trim();
}

async function postSlack(fields: Fields, token: string, fetcher: typeof fetch): Promise<{ ok: boolean; result: string }> {
  const thread = slackThreadOf(fields.thread);
  const channel = thread?.channel || slackChannelOf(fields.channel);
  const message: Record<string, string> = { channel, text: fields.text };
  if (thread) message.thread_ts = thread.ts;
  const sent = await slackCall(fetcher, token, 'chat.postMessage', message);
  if (sent.ok !== true) return { ok: false, result: `Slack chat.postMessage: ${String(sent.error ?? 'no answer')}` };
  const posted = String(sent.ts ?? '');
  const linked = await slackCall(fetcher, token, 'chat.getPermalink', { channel: String(sent.channel ?? channel), message_ts: posted }).catch(() => ({ ok: false }) as Record<string, unknown>);
  return { ok: true, result: `message posted ${linked.ok === true && linked.permalink ? String(linked.permalink) : `in ${String(sent.channel ?? channel)} (ts ${posted})`}` };
}

const runSlack = async (fields: Fields, context: ProposalRun) => {
  const found = context.db && context.stateDir ? credentialFor(context.db, context.root, 'slack') : null;
  if (!found) return runDirect('slack')(fields, context);
  const token = await credential(context.root, 'slack', { db: context.db!, stateDir: context.stateDir!, fetcher: context.fetcher });
  if (token.startsWith('xoxb-')) {
    const outcome = await runDirect('slack')(fields, context);
    return { ...outcome, result: `${outcome.result} (${SLACK_BOT_ONLY})` };
  }
  return postSlack(fields, token, context.fetcher ?? fetch);
};

registerProposalKind('slack', {
  title: 'Slack message',
  key: 'proposal.kind.slack',
  fields: {
    channel: { label: 'channel', key: 'proposal.field.slack.channel', required: true },
    thread: { label: 'thread (link)', key: 'proposal.field.slack.thread' },
    text: { label: 'text', key: 'proposal.field.slack.text', editable: true, multiline: true, required: true },
  },
  check: (fields) => {
    whole('text', fields.text);
    return fields;
  },
  run: runSlack,
});

// An event of the user's Google Calendar (#1678): create (title, start, end), update (event, its link, and what changes:
// a move is a new start and end), respond to an invitation (event, response) or delete (event). start and end are ISO
// with their time zone, or a date alone for a whole day; end after start. conflict: what the agent saw in the calendar
// at that time, shown on the card, never changed. Invited people are told by Google of a create, an update or a delete.
const EVENT_ACTIONS = ['create', 'update', 'respond', 'delete'];
const EVENT_RESPONSES = ['accepted', 'declined', 'tentative'];
const EVENT_CHANGES = ['title', 'start', 'end', 'location', 'attendees', 'description'];
const WHEN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;
const instant = (name: string, text = '') => {
  if (!text.trim()) return null;
  const at = Date.parse(text.trim());
  if (!WHEN.test(text.trim()) || Number.isNaN(at)) throw new Refused(`${name}: an ISO date and time with its time zone (2026-12-10T14:00:00+01:00), or a date alone for a whole day, not ${text}`);
  return at;
};
registerProposalKind('event', {
  title: 'calendar event',
  key: 'proposal.kind.event',
  fields: {
    action: { label: 'action: create, update, respond or delete', key: 'proposal.field.event.action' },
    event: { label: 'event (link)', key: 'proposal.field.event.event' },
    title: { label: 'title', key: 'proposal.field.event.title', editable: true },
    start: { label: 'start', key: 'proposal.field.event.start', editable: true },
    end: { label: 'end', key: 'proposal.field.event.end', editable: true },
    location: { label: 'location', key: 'proposal.field.event.location', editable: true },
    attendees: { label: 'attendees', key: 'proposal.field.event.attendees', editable: true },
    description: { label: 'description', key: 'proposal.field.event.description', editable: true, multiline: true },
    response: { label: 'response: accepted, declined or tentative', key: 'proposal.field.event.response', editable: true },
    conflict: { label: 'conflict in the calendar', key: 'proposal.field.event.conflict' },
  },
  check: (fields) => {
    const action = fields.action?.trim() || 'create';
    if (!EVENT_ACTIONS.includes(action)) throw new Refused(`action: ${EVENT_ACTIONS.join(', ')}, not ${action}`);
    if (action !== 'create' && !fields.event?.trim()) throw new Refused(`event ${action} needs event`);
    if (action === 'create' && (!fields.title?.trim() || !fields.start?.trim() || !fields.end?.trim())) {
      throw new Refused(`event create needs ${['title', 'start', 'end'].filter((name) => !fields[name]?.trim()).join(' and ')}`);
    }
    if (action === 'update' && !EVENT_CHANGES.some((name) => fields[name]?.trim())) throw new Refused(`event update needs a field to change: ${EVENT_CHANGES.join(', ')}`);
    if (action === 'respond' && !EVENT_RESPONSES.includes(fields.response?.trim() ?? '')) throw new Refused(`response: ${EVENT_RESPONSES.slice(0, -1).join(', ')} or ${EVENT_RESPONSES.at(-1)}, not ${fields.response ?? 'nothing'}`);
    const start = instant('start', fields.start);
    const end = instant('end', fields.end);
    if (start !== null && end !== null && end <= start) throw new Refused(`end: after start (${fields.start}), not ${fields.end}`);
    whole('title', fields.title);
    whole('description', fields.description);
    const { attendees: _attendees, ...rest } = fields;
    const attendees = addresses('attendees', fields.attendees);
    return { ...rest, ...(fields.action ? { action } : {}), ...(attendees ? { attendees } : {}) };
  },
  run: runDirect('event'),
});

// What the user does by hand, outside any connector (#1504): its action, where, and the steps, as the agent wrote them.
// Nothing runs: accepted means the user did it; handed to the agent (#1857), the agent does it and reports.
registerProposalKind('manual', {
  title: 'action for the user',
  key: 'proposal.kind.manual',
  fields: {
    action: { label: 'action', key: 'proposal.field.manual.action', required: true },
    where: { label: 'where', key: 'proposal.field.manual.where', required: true },
    steps: { label: 'steps', key: 'proposal.field.manual.steps', multiline: true },
  },
  interrupted: runsAgain,
  run: async () => ({ ok: true, result: 'done by the user' }),
});

// A secret a routine's script needs (#1878): the agent names it, says what for and where the user pastes its value too; the
// user creates it in the vault from the card (POST /api/secrets), which accepts it. The agent never gets the value.
registerProposalKind('secret', {
  title: "secret for a routine's script",
  key: 'proposal.kind.secret',
  alone: true,
  retry: true,
  fields: {
    name: { label: 'name', key: 'proposal.field.secret.name', required: true, editable: true },
    usage: { label: 'usage', key: 'proposal.field.secret.usage', required: true },
    where: { label: 'where to paste it', key: 'proposal.field.secret.where' },
    routine: { label: 'routine', key: 'proposal.field.secret.routine' },
    env: { label: 'variable', key: 'proposal.field.secret.env', editable: true },
  },
  interrupted: runsAgain,
  run: async (fields, context) => {
    const name = fields.name?.trim() ?? '';
    const found = context.db ? listCredentials(context.db).find((one) => one.type === 'secret' && one.name === name && (one.root === context.root || one.root === '')) : undefined;
    if (!found) return { ok: false, result: `the secret ${name} is not created yet: the user creates it from its card` };
    const given = found.usedBy.find((routine) => !fields.env || routine.env === fields.env);
    return { ok: true, result: `the user created the secret ${found.name}${given ? `, given to the routine ${given.name} as ${given.env}` : ''}; its value is never shown to an agent` };
  },
});
