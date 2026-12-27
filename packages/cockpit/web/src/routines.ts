// Routines (#1086): what core/routines.ts sends (GET /api/routines).
import { t, tGiven } from './i18n.ts';

export type RoutineRun = {
  id: number;
  routineId: number;
  trigger: string;
  startedAt: number;
  endedAt: number | null;
  status: 'running' | 'ok' | 'error' | 'waiting';
  reason: string;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  messageId: number | null;
  items?: number[];
  // What it did when it left no message (#2062): sentences to translate and join (runSaid).
  said?: { key: string; params: Record<string, string> }[];
};

// A chain (#1582): its sources, its agent and its output, and the state of each card on its last pass.
export type ChainSource = { name: string; query?: string; channels?: string[]; projects?: string[]; calendars?: string[] };
export type CardState = { ok: boolean; error: string };
export type ChainPass = {
  at: number;
  runId: number | null;
  sources: (CardState & { name: string; count: number; waiting: number })[];
  agent: CardState & { items: { id: number; source: string; subject: string; from: string }[]; ran: boolean; model: string; answer: string; inputTokens: number | null; outputTokens: number | null; costUsd: number | null };
  output: CardState & { handler: string; ran: boolean; count: number; messageId: number | null };
};
export type ChainOutput = '' | 'triage' | 'proposals';
export const CHAIN_OUTPUTS: ChainOutput[] = ['triage', '', 'proposals'];
export const CHAIN_MODELS = ['haiku', 'sonnet', 'opus'];
export const CARD_SOURCES = ['gmail', 'calendar', 'asana', 'slack'];

export type Routine = {
  id: number;
  name: string;
  root: string;
  promptFile: string;
  prompt: string;
  agent: string;
  model: string;
  cron: string;
  active: boolean;
  nextAt: number | null;
  createdAt?: number;
  runs: RoutineRun[];
  handler?: string;
  chain?: boolean;
  sources?: ChainSource[];
  tools?: boolean;
  script?: string;
  lastPass?: ChainPass | null;
  // The secrets the user gave its script (#1878), each under its variable; stale: its script changed since.
  secrets?: { credential: number; env: string }[];
  secretsStale?: boolean;
};

export type RoutineDraft = { id?: number; name: string; root: string; promptFile: string; prompt: string; model: string; cron: string; active: boolean; chain?: boolean; sources?: ChainSource[]; tools?: boolean; handler?: string; script?: string; secrets?: { credential: number; env: string }[]; secretsStale?: boolean };

export const emptyDraft = (root = ''): RoutineDraft => ({ name: '', root, promptFile: '', prompt: '', model: '', cron: '0 8 * * 1-5', active: true });

export const draftOf = (routine: Routine): RoutineDraft => ({
  id: routine.id, name: routine.name, root: routine.root, promptFile: routine.promptFile, prompt: routine.prompt, model: routine.model, cron: routine.cron, active: routine.active,
  ...(routine.chain ? { chain: true, sources: routine.sources ?? [], tools: routine.tools ?? false, handler: routine.handler ?? '' } : { script: routine.script ?? '', secrets: routine.secrets ?? [], secretsStale: routine.secretsStale ?? false }),
});

export const draftReady = (draft: RoutineDraft) => draft.name.trim() !== '' && draft.root !== '' && draft.cron.trim() !== '' && (draft.promptFile !== '' || draft.prompt.trim() !== '');

// What a new routine starts from (#1582): a chain ready to run (the triage, a Slack watch), an empty chain, or an agent alone.
export type Template = 'triage' | 'slack' | 'chain' | 'agent';
export const TEMPLATES: Template[] = ['triage', 'slack', 'chain', 'agent'];
export function templateDraft(template: Template, root: string): RoutineDraft {
  const base = emptyDraft(root);
  if (template === 'agent') return base;
  const chain = { ...base, chain: true, tools: false, model: 'haiku', sources: [] as ChainSource[] };
  if (template === 'triage') return { ...chain, name: t('routines.template.triage'), cron: '*/10 7-19 * * 1-5', promptFile: 'triage-chain.md', handler: 'triage', sources: CARD_SOURCES.map((name) => ({ name })) };
  if (template === 'slack') return { ...chain, name: t('routines.template.slack'), cron: '0 9 * * 1-5', promptFile: 'slack-watch.md', handler: '', sources: [{ name: 'slack' }] };
  return { ...chain, handler: '' };
}

// The state a card of a chain shows from its last pass: never passed, running, good, failed, or not reached (the agent of a
// pass without new items, the output of a run whose agent failed).
export type CardTone = 'never' | 'running' | 'ok' | 'error' | 'idle';
export function chainCards(routine: Pick<Routine, 'lastPass' | 'runs'>): { sources: CardTone; agent: CardTone; output: CardTone } {
  const pass = routine.lastPass;
  const running = routine.runs[0]?.status === 'running';
  if (!pass) return { sources: 'never', agent: running ? 'running' : 'never', output: 'never' };
  const sources: CardTone = pass.sources.some((one) => !one.ok) ? 'error' : 'ok';
  if (!pass.agent.ran) return { sources, agent: 'idle', output: 'idle' };
  const runEnded = pass.runId !== null && routine.runs.find((run) => run.id === pass.runId)?.status !== 'running';
  if (!runEnded) return { sources, agent: 'running', output: 'idle' };
  const agent: CardTone = pass.agent.ok ? 'ok' : 'error';
  return { sources, agent, output: !pass.output.ran ? 'idle' : pass.output.ok ? 'ok' : 'error' };
}

export const modelLabel = (model: string) => (model ? model.charAt(0).toUpperCase() + model.slice(1) : '');

// The end of a routine's last run, whether it is paused or not: the pill of its line, the switch saying the pause. A chain's
// last pass counts too (#1582): one without new items runs nothing, one whose source failed is an error.
export function lastResult(routine: Routine): 'running' | 'waiting' | 'ok' | 'error' | 'never' {
  const run = routine.runs[0];
  const pass = routine.lastPass;
  if (routine.chain && pass && run?.status !== 'running' && (!run || pass.at > run.startedAt)) return pass.sources.some((one) => !one.ok) || !pass.agent.ok || !pass.output.ok ? 'error' : 'ok';
  return run?.status ?? 'never';
}

// The state a routine shows: paused, running, waiting for the budget, or the end of its last run.
export function routineState(routine: Routine): 'paused' | 'running' | 'waiting' | 'ok' | 'error' | 'never' {
  const last = routine.runs[0];
  if (last?.status === 'running') return 'running';
  if (!routine.active) return 'paused';
  if (last?.status === 'waiting') return 'waiting';
  return last ? last.status : 'never';
}

export function spokenDuration(milliseconds: number | null): string {
  if (milliseconds === null) return '';
  return milliseconds < 60_000 ? `${Math.max(1, Math.round(milliseconds / 1000))} s` : `${Math.round(milliseconds / 60_000)} min`;
}

// When a routine runs, in words (#1482): the cadences the form offers, read from and written to its cron; a cron the
// words do not say (a step, a range of hours, a day of the month every month) gives null and stays as it is.
export type Schedule =
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekdays'; hour: number; minute: number }
  | { kind: 'days'; hour: number; minute: number; days: number[] }
  | { kind: 'once'; hour: number; minute: number; month: number; day: number };

const WEEKDAYS = '1,2,3,4,5';
const fieldNumber = (field: string, low: number, high: number) => (/^\d{1,2}$/.test(field) && Number(field) >= low && Number(field) <= high ? Number(field) : null);

function weekDays(field: string): number[] | null {
  const days = new Set<number>();
  for (const part of field.split(',')) {
    const [from, to = from] = part.split('-');
    const low = fieldNumber(from, 0, 7);
    const high = fieldNumber(to, 0, 7);
    if (low === null || high === null || low > high) return null;
    for (let day = low; day <= high; day++) days.add(day % 7);
  }
  return [...days].sort((a, b) => a - b);
}

export function scheduleOf(cron: string): Schedule | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minuteField, hourField, dayField, monthField, weekField] = fields;
  const minute = fieldNumber(minuteField, 0, 59);
  const hour = fieldNumber(hourField, 0, 23);
  if (minute === null || hour === null) return null;
  if (dayField !== '*' || monthField !== '*') {
    const day = fieldNumber(dayField, 1, 31);
    const month = fieldNumber(monthField, 1, 12);
    return day !== null && month !== null && weekField === '*' ? { kind: 'once', hour, minute, month, day } : null;
  }
  if (weekField === '*') return { kind: 'daily', hour, minute };
  const days = weekDays(weekField);
  if (!days) return null;
  if (days.length === 7) return { kind: 'daily', hour, minute };
  if (days.join() === WEEKDAYS) return { kind: 'weekdays', hour, minute };
  return { kind: 'days', hour, minute, days };
}

export function cronOf(schedule: Schedule): string {
  const time = `${schedule.minute} ${schedule.hour}`;
  if (schedule.kind === 'daily') return `${time} * * *`;
  if (schedule.kind === 'weekdays') return `${time} * * 1-5`;
  if (schedule.kind === 'days') return `${time} * * ${schedule.days.join(',')}`;
  return `${time} ${schedule.day} ${schedule.month} *`;
}

// A day of the week (0 Sunday) or of the year, named in LANG: 2023 starts on a Sunday, 2024 is a leap year.
export const dayName = (day: number, lang: string, width: 'long' | 'short' | 'narrow') => new Intl.DateTimeFormat(lang, { weekday: width }).format(new Date(2023, 0, 1 + day));
const dateName = (month: number, day: number, lang: string) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' }).format(new Date(2024, month - 1, day));

// The week from Monday, as the form shows it.
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

// « Chaque jour · 7:00 », « Jours ouvrés · 8:00 », « Le lundi · 7:30 », « Une fois · 1 déc. 9:00 », else the cron.
// A cadence by steps (every N minutes over hours, every hour or N hours), its hours and days in words; null otherwise.
function spokenSteps(cron: string, lang: string): string | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5 || fields[2] !== '*' || fields[3] !== '*') return null;
  const [minuteField, hourField, , , weekField] = fields;
  const step = (field: string, high: number) => { const match = /^\*\/(\d{1,2})$/.exec(field); return match && Number(match[1]) >= 1 && Number(match[1]) <= high ? Number(match[1]) : null; };
  const range = /^(\d{1,2})-(\d{1,2})$/.exec(hourField);
  const between = range && Number(range[1]) < Number(range[2]) && Number(range[2]) <= 23 ? t('routines.when.between', { from: Number(range[1]), to: Number(range[2]) }) : '';
  const hours = hourField === '*' || between !== '';
  const minutes = step(minuteField, 59);
  const everyHours = step(hourField, 23);
  let every = '';
  if (minutes !== null && hours) every = t('routines.when.every_minutes', { n: minutes });
  else if (fieldNumber(minuteField, 0, 59) !== null && hours) every = t('routines.when.hourly');
  else if (fieldNumber(minuteField, 0, 59) !== null && everyHours !== null) every = everyHours === 1 ? t('routines.when.hourly') : t('routines.when.every_hours', { n: everyHours });
  else return null;
  const days = weekField === '*' ? [0, 1, 2, 3, 4, 5, 6] : weekDays(weekField);
  if (!days) return null;
  const said = days.length === 7 ? '' : days.join() === WEEKDAYS ? t('routines.when.weekdays')
    : days.length === 1 ? t('routines.when.on_day', { day: dayName(days[0], lang, 'long') })
    : t('routines.when.on_days', { days: WEEK.filter((day) => days.includes(day)).map((day) => dayName(day, lang, 'short')).join(', ') });
  return [said, every, between].filter(Boolean).join(' · ');
}

export function spokenSchedule(cron: string, lang: string): string {
  const schedule = scheduleOf(cron);
  if (!schedule) return spokenSteps(cron, lang) ?? cron;
  const time = `${schedule.hour}:${String(schedule.minute).padStart(2, '0')}`;
  if (schedule.kind === 'daily') return `${t('routines.when.daily')} · ${time}`;
  if (schedule.kind === 'weekdays') return `${t('routines.when.weekdays')} · ${time}`;
  if (schedule.kind === 'once') return `${t('routines.when.once')} · ${dateName(schedule.month, schedule.day, lang)} ${time}`;
  const days = schedule.days.length === 1
    ? t('routines.when.on_day', { day: dayName(schedule.days[0], lang, 'long') })
    : t('routines.when.on_days', { days: WEEK.filter((day) => schedule.days.includes(day)).map((day) => dayName(day, lang, 'short')).join(', ') });
  return `${days} · ${time}`;
}

// A routine to run once whose date came between its creation and NOW: it is over, kept folded under its project.
export function pastOnce(routine: Pick<Routine, 'cron' | 'createdAt'>, now: number): boolean {
  const schedule = scheduleOf(routine.cron);
  if (schedule?.kind !== 'once') return false;
  const created = routine.createdAt ?? 0;
  for (let year = new Date(created * 1000).getFullYear(); year <= new Date(now * 1000).getFullYear(); year++) {
    const at = new Date(year, schedule.month - 1, schedule.day, schedule.hour, schedule.minute).getTime() / 1000;
    if (at >= created && at <= now) return true;
  }
  return false;
}

// A run's or the next run's time: « Aujourd'hui 7:00 », « Demain 7:00 », « Lun. 7:30 » within the week around NOW, else its date.
export function spokenMoment(epoch: number, now: number, lang: string): string {
  const at = new Date(epoch * 1000);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((midnight(at) - midnight(new Date(now * 1000))) / 86_400_000);
  if (days === 0) return `${t('routines.today')} ${time}`;
  if (days === 1) return `${t('routines.tomorrow')} ${time}`;
  if (days === -1) return `${t('routines.yesterday')} ${time}`;
  if (Math.abs(days) < 7) return `${dayName(at.getDay(), lang, 'short')} ${time}`;
  return `${new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short' }).format(at)} ${time}`;
}

// The same moment inside a sentence (« Utilisé aujourd'hui 9:00 »): today, tomorrow and yesterday lose their capital;
// a weekday or a date keeps the language's own case.
export function spokenMomentInSentence(epoch: number, now: number, lang: string): string {
  const said = spokenMoment(epoch, now, lang);
  const day = [t('routines.today'), t('routines.tomorrow'), t('routines.yesterday')].find((word) => said.startsWith(word));
  return day ? day.toLocaleLowerCase(lang || undefined) + said.slice(day.length) : said;
}

// What a run without a message says it did (#2062), in one line: « 84 messages lus depuis le 3 déc., aucune demande répétée ».
// A parameter named date is a day, said short; the day it read from follows what it read without a comma.
export function runSaid(run: Pick<RoutineRun, 'said'> | undefined, lang: string): string {
  return (run?.said ?? []).reduce((line, { key, params }) => {
    const date = params.date ? new Intl.DateTimeFormat(lang || undefined, { day: 'numeric', month: 'short' }).format(new Date(`${params.date}T12:00:00`)) : '';
    const text = tGiven(key, '', date ? { ...params, date } : params);
    return !text ? line : `${line}${!line ? '' : key.endsWith('.since') ? ' ' : ', '}${text}`;
  }, '');
}

// The routines by project, in the order of PROJECTS (the Projects view's), then those of no project it knows under root
// ''; in each, those to come, then those to run once whose date has passed. A project without a routine is left out.
export type RoutineGroup = { root: string; routines: Routine[]; past: Routine[] };
export function routineGroups(routines: Routine[], projects: { path: string }[], now: number): RoutineGroup[] {
  const known = new Set(projects.map((project) => project.path));
  return [...projects.map((project) => project.path), '']
    .map((root) => {
      const mine = routines.filter((routine) => (known.has(routine.root) ? routine.root : '') === root);
      return { root, routines: mine.filter((routine) => !pastOnce(routine, now)), past: mine.filter((routine) => pastOnce(routine, now)) };
    })
    .filter((group) => group.routines.length + group.past.length > 0);
}

// What a routine does, in a line: the first of its prompt, else its prompt's file.
export const routineSummary = (routine: Pick<Routine, 'prompt' | 'promptFile'>) =>
  routine.prompt.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).find(Boolean) ?? routine.promptFile;

// A routine's line in a project's Routines tab (#1757, docs/mockups/cockpit-redesign.html), each part short: its cadence
// (« tous les jours 07:00 »), its next run (« demain 07:00 », « en pause »), and the dot of its last run (« ce matin »,
// « échec lun. », « en cours », then « à l'instant » once it ended). LAUNCHED is when Run now was clicked here: the line
// says « en cours » from that click until the Core has a run started since, so the dot moves at once.
export type RoutineMark = { tone: 'run' | 'good' | 'warn' | 'bad' | 'dim'; label: string };
const JUST_NOW = 120;
const LAUNCH_SLACK = 5;
const pad = (value: number) => String(value).padStart(2, '0');
const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const daysFrom = (epoch: number, now: number) => {
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((midnight(new Date(epoch * 1000)) - midnight(new Date(now * 1000))) / 86_400_000);
};
const shortDate = (date: Date, lang: string) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' }).format(date);

export function routineCadence(cron: string, lang: string): string {
  const schedule = scheduleOf(cron);
  if (!schedule) {
    const said = spokenSchedule(cron, lang);
    return said === cron ? cron : said.charAt(0).toLocaleLowerCase(lang || undefined) + said.slice(1);
  }
  const time = `${pad(schedule.hour)}:${pad(schedule.minute)}`;
  if (schedule.kind === 'daily') return `${t('routines.row.daily')} ${time}`;
  if (schedule.kind === 'weekdays') return `${t('routines.row.weekdays')} ${time}`;
  if (schedule.kind === 'once') return `${dateName(schedule.month, schedule.day, lang)} ${time}`;
  const days = schedule.days.length === 1 ? dayName(schedule.days[0], lang, 'long') : WEEK.filter((day) => schedule.days.includes(day)).map((day) => dayName(day, lang, 'short')).join(', ');
  return `${days} ${time}`;
}

// A past moment in a word: « ce matin », « cet après-midi », « ce soir », « hier », a weekday within the week, else its date.
export function shortMoment(epoch: number, now: number, lang: string): string {
  const at = new Date(epoch * 1000);
  const days = daysFrom(epoch, now);
  if (days === 0) return at.getHours() < 12 ? t('routines.row.morning') : at.getHours() < 18 ? t('routines.row.afternoon') : t('routines.row.evening');
  if (days === -1) return t('routines.row.yesterday');
  if (days > -7 && days < 0) return dayName(at.getDay(), lang, 'short');
  return shortDate(at, lang);
}

export function routineNext(routine: Pick<Routine, 'active' | 'nextAt'>, now: number, lang: string): string {
  if (!routine.active) return t('routines.row.paused');
  if (!routine.nextAt) return '—';
  const at = new Date(routine.nextAt * 1000);
  const days = daysFrom(routine.nextAt, now);
  const day = days === 0 ? t('routines.row.today') : days === 1 ? t('routines.row.tomorrow') : days > 1 && days < 7 ? dayName(at.getDay(), lang, 'short') : shortDate(at, lang);
  return `${day} ${clock(at)}`;
}

export function routineRunning(routine: Pick<Routine, 'runs'>, now: number, launched = 0): boolean {
  const last = routine.runs[0];
  if (last?.status === 'running') return true;
  return launched > 0 && now - launched < JUST_NOW && !(last && last.startedAt >= launched - LAUNCH_SLACK);
}

export function routineMark(routine: Routine, now: number, lang: string, launched = 0): RoutineMark {
  if (routineRunning(routine, now, launched)) return { tone: 'run', label: t('routines.row.running') };
  const result = lastResult(routine);
  const last = routine.runs[0];
  const at = last ? last.endedAt ?? last.startedAt : routine.lastPass?.at ?? 0;
  if (result === 'never' || !at) return { tone: 'dim', label: t('routines.row.never') };
  if (result === 'waiting') return { tone: routine.active ? 'warn' : 'dim', label: t('routines.row.waiting') };
  const when = now - at < JUST_NOW ? t('routines.row.just_now') : shortMoment(at, now, lang);
  if (result === 'error') return { tone: routine.active ? 'bad' : 'dim', label: t('routines.row.failed', { when }) };
  return { tone: routine.active ? 'good' : 'dim', label: when };
}

// The button of the last run in a routine's detail: « ce matin 07:00 », « lun. 07:30 · échec », « à l'instant ».
export function lastRunLabel(run: RoutineRun, now: number, lang: string): string {
  const at = run.endedAt ?? run.startedAt;
  const when = now - at < JUST_NOW ? t('routines.row.just_now') : `${shortMoment(run.startedAt, now, lang)} ${clock(new Date(run.startedAt * 1000))}`;
  return run.status === 'error' ? `${when} · ${t('routines.row.failure')}` : when;
}
