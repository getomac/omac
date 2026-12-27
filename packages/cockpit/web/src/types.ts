import type { InboxMessage } from './inbox.ts';
import type { AgentProposals } from './ProposalCard.tsx';
import type { FeedMark } from './todo.ts';
import type { Workspaces } from './workspace.ts';
export type Row = Record<string, string>;

// A field of a state row that says something: neither empty nor the TSV's "-" for none.
export const present = (value: string | undefined) => !!value && value !== '-';

export type Task = Row & { path: string; project: string; stage: string; root: string };

export type Job = {
  id: string;
  key: string;
  kind: string;
  verb: string;
  state: string;
  short: string;
  started: number;
  finished?: number;
  title?: string;
  reason?: string;
  output?: string;
  url?: string;
  said?: string;
  root?: string;
  words?: string;
  heading?: string;
  ref?: string;
  // Waits for the action running on its card (#1041).
  queued?: boolean;
};

export type Commit = { sha: string; subject: string };

export type AgentUpdate = {
  name: string;
  label: string;
  current: string;
  latest?: string;
  min?: string;
  below_min?: boolean;
  command?: string;
};

export type Update = {
  behind?: string | number;
  restart?: string | number;
  pending?: Commit[];
  pulled?: Commit[];
  rollback?: string;
  agents?: AgentUpdate[];
};

// An item of a batch of tasks (domain `batches` of the state, packages/code/core/batches.ts cockpitBatches, docs/BATCH.md § 6).
export type BatchItem = {
  root: string; primary: string; path: string; number: string; position: number; state: string; title: string;
  after: string[]; head: string; summary: string; question: { text: string; options: string[]; by: string } | null; answer: string; at: number;
};

// A watch (#1638): what omac watches on a task, a PR or an issue for the user (alert) or the companion (wake).
export type WatchInfo = {
  id: number; root: string; targetKind: 'task' | 'pr' | 'issue' | 'none'; target: string;
  event: 'plan' | 'question' | 'pr' | 'ready' | 'conflict' | 'done' | 'blocked' | 'failed' | 'time'; action: 'alert' | 'wake'; channels: string[];
  instruction: string; label: string; author: string; state: 'active' | 'fired' | 'removed'; at: number; firedAt: number | null; path: string; firedText: string;
  // A reminder (#1740): its date, event `time`; an event watch's delay, the reminder it sets that long after its event.
  dueAt: number | null; delay: number | null;
  // The line of a checklist it reminds of (#2108).
  line?: number | null;
};

// A line of a project's checklist (#2108, packages/code/core/checklist.ts): HANDS who has it while it runs and who did it
// once done; WAITS what waits on you for it (`point`, `card:ID`); DOING what its agent does now; BACK why it came back to do.
export type ChecklistLine = {
  id: number; root: string; title: string; note: string; due: string; remindAt: number | null; state: 'todo' | 'running' | 'done'; author: string; created: number;
  hands: '' | 'user' | 'companion' | 'agent'; handedAt: number | null; step: '' | 'asked' | 'starting' | 'live'; session: string; message: string; thread: string;
  nudgedAt: number | null; missingAt: number | null; waits: string; doing: string; artifact: number | null; result: string; doneAt: number | null;
  back: '' | 'start' | 'cut' | 'stopped' | 'gone' | 'silent' | 'failed' | 'unsent'; backText: string; deleted: boolean; rev: number;
  // A task of another tool (#2109): which one ('' omac's own), its id and page there; CLOSEDAT: closed there too.
  source: string; outsideId: string; outsideLink: string; closedAt: number | null;
};
// PROJECTS: every one a line may be written in, by its name; ROOTS: those whose page shows; LINES: every project's, open and last done, and the tasks of other tools ever handed; DONE: how many are done, by project; REMOVED: the lines removed lately; SESSIONS: those lines
// were handed to, by their folder.
export type Checklists = { projects: { root: string; label: string }[]; roots: string[]; lines: ChecklistLine[]; done: Record<string, number>; removed: number[]; sessions: string[] };

export type QaCriterion = { id?: string; criterion: string; status: 'ok' | 'ko' | 'unknown'; proof: string };
export type QaVerdict = {
  path: string; root: string; number: string; route: 'ignore' | 'unclear' | 'pass' | 'back'; reason: string; ts: number; commit: string;
  verdict: string; confidence: string; criteria: QaCriterion[]; proofs: string[]; question: string; summary: string; needs_account?: string[]; dry_run: boolean;
};

export type QaContract = {
  path: string; state: 'written' | 'agreed' | 'blocked'; amends: number; ts: number;
  criteria: { id: string; criterion: string; how: string; passes: boolean }[];
  answer: { outcome: string; summary: string; at: number; wrong: { id: string; problem: string }[]; added: string[] } | null;
};

// The last night's test suite of omac's checkout (packages/code/core/nightTests.ts, #1496); null before the first.
export type NightTests = { night: string; running: boolean; green: boolean; code: number | null; failed: number; issue: number | null; url: string; error: string } | null;

export type Domains = {
  tasks: Task[];
  backlog: Row[];
  reviews: Row[];
  queue: Row[];
  loop: Row[];
  'usage-warnings': Row[];
  projects: Row[];
  github: Row[];
  update: Update | null;
  beat: number | null;
  quickReplies: string[];
  lang: string;
  userName: string;
  look: Record<string, string>;
  qa: QaVerdict[];
  qaRunning: { path: string; since: number }[];
  qaContracts: QaContract[];
  inbox: InboxMessage[];
  agentProposals: AgentProposals;
  // The To-do feed's marks (#1540): the cards put off, set aside, voted on.
  feedMarks: FeedMark[];
  events: TaskEvent[];
  batches: BatchItem[];
  watches: WatchInfo[];
  // null until the state has come.
  checklist: Checklists | null;
  nightTests: NightTests;
  projectColors: Record<string, number>;
  // Each project's icon, by its name (#2011, packages/base/core/projectIcons.ts).
  projectIcons: Record<string, string>;
  // The roots pinned in the rail, per workspace, in their order (#1934, packages/base/core/projectPins.ts).
  projectPins: Record<string, string[]>;
  // The workspaces and the workspace of each project (#1679): what the cockpit filters the rest with (workspace.ts).
  workspaces: Workspaces;
  dismissals: { key: string; kind: 'later' | 'refuse'; revision: string; until: number }[];
  here: boolean;
  workers: boolean;
  vpsLabel: string;
  boot: string;
};

export type { Message, Now, Todo } from './conversation/types.ts';

// A main event of a task (domain `events`, packages/code/core/events.ts): a PR opened, a conflict, a red CI, a stop.
export type TaskEvent = { id: string; root: string; path: string; number: number | null; kind: 'pr' | 'conflict' | 'ci' | 'stopped'; pr: number | null; title: string; ci: string; at: number };

export type Selected = { kind: 'task'; id: string } | null;

export const VIEWS = ['home', 'dashboard', 'todo', 'agents', 'backlog', 'journal', 'machines', 'quota', 'messages', 'settings', 'project', 'mytasks'] as const;
export type View = (typeof VIEWS)[number];
