export type Todo = { text: string; status: 'pending' | 'in_progress' | 'completed' };

export type PlanStep = { title: string; body: string };
export type PlanOutline = { style: 'list' | 'sections'; level: number; before: string; steps: PlanStep[]; after: string };

export type Message = {
  id?: string | number;
  role: string;
  text: string;
  time?: number;
  state?: string;
  held?: string;
  after?: string | number | null;
  // When a held message left for the agent (omac's queue, seconds): a delivery found in the transcript from then on is its own.
  since?: number;
  detail?: string;
  args?: string;
  ended?: number | null;
  // When the thinking just before this call ended.
  thought?: number;
  status?: 'ok' | 'failed';
  result?: string;
  failed?: boolean;
  plan?: string;
  openPoints?: string[];
  planRef?: string;
  planSteps?: PlanOutline;
  approvedPlan?: string;
  // An ExitPlanMode whose plan the agent never sent, nor its session wrote (#1722).
  planUnreadable?: boolean;
  todos?: Todo[];
  contextTokens?: number;
  spawn?: string;
  spawnType?: string;
  contract?: boolean;
  reportFiles?: string[];
  artifact?: string;
  artifactKind?: string;
  // A line written in the project's checklist, by its title (EXTENSION.line draws it).
  line?: string;
  proposal?: boolean;
  shell?: boolean;
  command?: string;
  running?: boolean;
  exitCode?: number | null;
  error?: string;
  // The thread whose own session wrote it (#1992), in a chat whose threads run apart, or the one yours was sent to (#2001);
  // none in its main conversation.
  thread?: string;
  // Where the user wrote it when not in the cockpit: 'slack', to a companion's Slack bot.
  via?: string;
  log?: string;
};

// settling: the agent's turn ended and its streamed text is kept in place until the transcript
// shows the message (streamSettled, chatFilter.ts), so the bubble never vanishes to come back.
// textSince: a tool or a thinking under way still carries the text written before it, and when it began.
export type Now = { kind: string; text?: string; textSince?: number; tool?: string; detail?: string; since: number; age: number; at: number; settling?: boolean };
