// omac — the bridge every Claude agent runs behind, in stream-json:
// `node stream.ts run SESSION STATE [--auto-plan] [--plan-rule MODULE] [--plan-wait MINUTES] [--no-suggestions] [--prompt-file FILE] --
// claude ARGS…` keeps `claude -p` alive in the task's tmux pane, turns its
// events into the files the cockpit already reads (agents/, activity/,
// stream/SESSION/ask) and takes the cockpit's messages and answers from
// stream/SESSION/inbox/ (packages/agents/lib/stream.sh writes them). `replay FILE` plays a
// recorded stream through the same code and prints what it would write.
// The rule that approves a plan as it arrives is not the bridge's: MODULE (OMAC_PLAN_RULE, packages/agents/lib/stream.sh) exports a
// PlanRule's held and autopilot; without one, no plan is approved alone.
// --plan-wait MINUTES (OMAC_PLAN_WAIT_MINUTES) approves a plan nobody answered in that time; in a replay, a {"clock": MS} line
// moves the time and a file named plan-wait waits 60 minutes.

import { createHash } from 'node:crypto';
import { CodexBridge } from '../core/codex.ts';
import { codexArgs, hookHashes } from './codexHooks.ts';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { streamedTail } from '../core/streamedTail.ts';
import { bridgeMark } from '../core/streamBridge.ts';
import { isSilent, mayBeSilent } from '../core/silent.ts';
import { pendingIn } from '../core/backgroundWork.ts';
import { exitPlan, newDrafts, recordPlanCall } from '../core/planDraft.ts';
import { ceilingGib, cgroupPath, killNotice, oomKills, stopReason } from '../core/agentsSlice.ts';
import { killCommands, raiseCommands, scopeOf as agentScopeOf, sessionOfPid } from '../core/agentScope.ts';

type Json = Record<string, any>;

// The omac command at the root of the checkout, run by a turn that ended (`agent-hook finished`): it asks the delivery of a
// stream agent's stop (sess_stream_finished), the terminal's Stop hook asking nothing in stream mode (#1458).
export const OMAC_BIN = path.resolve(import.meta.dirname, '..', '..', '..', 'bin', 'omac');

// held(input): why the plan of an ExitPlanMode input is held, empty when it is approved; autopilot(state, cwd): whether
// the session's task runs in autopilot, read when the plan comes.
export type PlanRule = { held: (input: unknown) => string; autopilot: (state: string, cwd: string) => boolean };

export type Sink = {
  status(value: string): void;
  activity(now: Json | null): void;
  ask(text: string): void;
  journal(line: string): void;
  claude(message: Json): void;
  settings(line: string): void;
  fallen(reason: string): void;
  suggestion(text: string): void;
  finished(): void;
  // How many agents and commands it launched in the background still run (backgroundWork.ts), read at a turn's end.
  pending(): number;
};

type Choice = { key: string; label: string; response: Json };
type Pending = { id: string; request: Json; choices: Choice[]; answers: Json; index: number; picked: Set<string>; since: number };

// A turn that fails on its sign-in can only be fixed in Claude's terminal (/login).
const SIGN_IN = /\/login|oauth token|authentication_error|invalid api key|not logged in/i;
const TEXT_EVERY_MS = 150;
// How often a turn that ended on work in the background looks again whether that work is over.
const BACKGROUND_CHECK_MS = 30000;
// How often the bridge raises the oom_score_adj of its agent's commands and looks for a kill in its scope (#1870).
const SCOPE_CHECK_MS = 5000;
const TEXT_MAX = 20000;
const DETAIL_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'skill'];
const DECLINED = 'The user declined this action.';
const SHELL_REQUEST = 'Run the command above with your Bash tool, exactly as typed, in the current directory, and show its output.';
const SUBMIT_LABEL = 'Submit';
const AUTO_MODE = [{ type: 'setMode', mode: 'auto', destination: 'session' }];
const unansweredPlanNote = (minutes: number) => `Approved by omac: no answer in ${minutes} min. Settle each open point with the option you would recommend and record each with \`omac report --decided "the choice, and why"\`.`;
const EDITS_MODE = [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }];
const SCOPES: Record<string, string> = {
  session: 'this session',
  localSettings: 'this project, just for you',
  projectSettings: 'this project',
  userSettings: 'every project',
};

function shellRequest(text: string) {
  return text.startsWith('!') ? `${text}\n\n[omac] ${SHELL_REQUEST}` : text;
}

function oneLine(text: string, max: number) {
  const line = text.split('\n').map((part) => part.trim()).filter(Boolean).join(' ↵ ');
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

function toolDetail(input: Json) {
  for (const key of DETAIL_KEYS) {
    if (typeof input?.[key] === 'string' && input[key]) return oneLine(input[key], 120);
  }
  return '';
}

function userText(message: Json) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.some((block) => block?.type === 'tool_result')) return '';
  return content.filter((block) => block?.type === 'text').map((block) => block.text).join('\n');
}

function scopeOf(suggestion: Json) {
  return SCOPES[suggestion.destination] ?? SCOPES.session;
}

function ruleText(rule: Json) {
  return rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : String(rule.toolName);
}

function suggestionLabel(suggestion: Json) {
  if (suggestion.type === 'setMode' && suggestion.mode === 'acceptEdits') return 'Yes, and allow all edits this session';
  if (suggestion.type === 'setMode' && suggestion.mode === 'auto') return 'Yes, and use auto mode';
  if (suggestion.type === 'setMode') return `Yes, and switch to ${suggestion.mode} mode`;
  if (suggestion.type === 'addRules') {
    const rules = (suggestion.rules ?? []).map(ruleText).join(', ');
    return `Yes, and don't ask again for ${rules} in ${scopeOf(suggestion)}`;
  }
  if (suggestion.type === 'addDirectories') return `Yes, and allow access to ${(suggestion.directories ?? []).join(', ')} in ${scopeOf(suggestion)}`;
  return `Yes, and do not ask again in ${scopeOf(suggestion)}`;
}

export class Bridge {
  private sink: Sink;
  private autoPlan: boolean;
  private gatePlan: boolean;
  private loopAutopilot: () => boolean;
  private planHeld: (input: unknown) => string;
  private planWaitMs: number;
  private now: () => number;
  private interrupted: () => void;
  private pending: Pending[] = [];
  private drafts = newDrafts();
  private text = '';
  private textSince = 0;
  private textWritten = 0;
  private textShown = '';
  private said = '';
  private saidSince = 0;
  private statusNow = '';
  // The status a turn that ended on work still running in the background gets once that work is over (#1842), empty when
  // none waits.
  private afterBackground = '';
  private nextId = 0;
  private mode = '';
  private model = '';
  private turnOpen = false;
  private suggested = false;
  private asked = new Map<string, { setting: string; value: string }>();

  constructor(sink: Sink, options: { autoPlan?: boolean; gatePlan?: boolean; loopAutopilot?: () => boolean; planHeld?: (input: unknown) => string; planWaitMs?: number; now?: () => number; interrupted?: () => void } = {}) {
    this.sink = sink;
    this.interrupted = options.interrupted ?? (() => {});
    this.autoPlan = !!options.autoPlan;
    this.gatePlan = !!options.gatePlan;
    this.loopAutopilot = options.loopAutopilot ?? (() => false);
    this.planHeld = options.planHeld ?? (() => 'no plan rule');
    this.planWaitMs = options.planWaitMs ?? 0;
    this.now = options.now ?? Date.now;
  }

  begin(withPrompt: boolean) {
    this.status(withPrompt ? 'working' : 'idle');
  }

  say(prompt: string) {
    this.turnStarted();
    this.sink.claude({ type: 'user', message: { role: 'user', content: prompt } });
  }

  private turnStarted() {
    this.turnOpen = true;
    this.said = '';
    if (!this.suggested) return;
    this.suggested = false;
    this.sink.suggestion('');
  }

  private suggestionEvent(event: Json) {
    const text = typeof event.suggestion === 'string' ? event.suggestion.trim() : '';
    if (this.turnOpen || !text) return;
    this.suggested = true;
    this.sink.suggestion(text);
  }

  // Any status the agent takes again (its notification woke it, you wrote) ends a wait on work in the background.
  private status(value: string) {
    if (this.afterBackground) {
      this.afterBackground = '';
      this.sink.activity(null);
    }
    if (value === this.statusNow) return;
    this.statusNow = value;
    this.sink.status(value);
  }

  private working() {
    if (!this.pending.length) this.status('working');
  }

  event(event: Json) {
    switch (event.type) {
      case 'user': return this.userEvent(event);
      case 'stream_event': return this.streamEvent(event.event ?? {});
      case 'assistant': return this.assistantEvent(event.message ?? {});
      case 'control_request': return this.controlRequest(event);
      case 'control_cancel_request': return this.dropPending(event.request_id);
      case 'control_response': return this.controlResponse(event.response ?? {});
      case 'result': return this.resultEvent(event);
      case 'prompt_suggestion': return this.suggestionEvent(event);
      case 'system':
        if (event.subtype === 'init') this.initEvent(event);
        else if (event.subtype === 'status' && event.permissionMode) this.settingsKnown(event.permissionMode, this.model);
    }
  }

  private initEvent(event: Json) {
    this.sink.journal(`session ${event.session_id}`);
    this.settingsKnown(event.permissionMode ?? this.mode, event.model ?? this.model);
  }

  private settingsKnown(mode: string, model: string) {
    if (mode === this.mode && model === this.model) return;
    this.mode = mode;
    this.model = model;
    this.sink.settings(`${mode}\t${model}\n`);
  }

  private controlResponse(response: Json) {
    const asked = this.asked.get(response.request_id);
    if (!asked) return;
    this.asked.delete(response.request_id);
    if (response.subtype !== 'success') return this.sink.journal(`✗ ${asked.setting} ${asked.value}: ${response.error ?? 'refused'}`);
    this.sink.journal(`✓ ${asked.setting} ${asked.value}`);
    if (asked.setting === 'mode') this.settingsKnown(asked.value, this.model);
    else this.settingsKnown(this.mode, asked.value);
  }

  private setSetting(setting: string, value: string) {
    const subtype = setting === 'model' ? 'set_model' : setting === 'mode' ? 'set_permission_mode' : '';
    if (!subtype || !value) return;
    const id = `omac-${this.nextId++}`;
    this.asked.set(id, { setting, value });
    const request = setting === 'model' ? { subtype, model: value } : { subtype, mode: value };
    this.sink.claude({ type: 'control_request', request_id: id, request });
  }

  private userEvent(event: Json) {
    const text = userText(event.message);
    if (!text) return;
    this.turnStarted();
    this.status('working');
    this.sink.journal(`› ${oneLine(text, 300)}`);
  }

  private streamEvent(event: Json) {
    this.working();
    const block = event.content_block;
    if (event.type === 'message_start') this.text = '';
    else if (event.type === 'content_block_start' && block?.type === 'text') this.textBegin();
    else if (event.type === 'content_block_start' && block?.type === 'thinking') this.sink.activity({ kind: 'thinking', ...this.saidSoFar() });
    else if (event.type === 'content_block_start' && block?.type === 'tool_use') this.sink.activity({ kind: 'tool', tool: block.name, detail: '', ...this.saidSoFar() });
    else if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') this.textDelta(event.delta.text ?? '');
    else if (event.type === 'content_block_stop') this.textFlush();
  }

  private textBegin() {
    this.text = '';
    this.textShown = '';
    this.textSince = this.now() / 1000;
    this.textWritten = -Infinity;
  }

  private textDelta(piece: string) {
    this.text += piece;
    if (this.now() - this.textWritten >= TEXT_EVERY_MS) this.textFlush();
  }

  private textFlush() {
    if (!this.text || this.text === this.textShown || mayBeSilent(this.text)) return;
    this.textShown = this.text;
    this.textWritten = this.now();
    this.said = streamedTail(this.text, TEXT_MAX);
    this.saidSince = this.textSince;
    this.sink.activity({ kind: 'text', text: this.said, since: this.textSince });
  }

  // The text the agent wrote last in this turn, kept on the activity that follows it (a tool, its
  // thinking) so that the chat shows it until the transcript does (streamedText, web/src/conversation).
  private saidSoFar() {
    return this.said ? { text: this.said, textSince: this.saidSince } : {};
  }

  private assistantEvent(message: Json) {
    this.working();
    for (const block of message.content ?? []) {
      if (block.type === 'text' && block.text) {
        this.sink.journal(block.text.trim());
        this.text = block.text;
        this.textFlush();
      }
      if (block.type === 'tool_use') {
        recordPlanCall(this.drafts, block.name, block.input);
        const detail = toolDetail(block.input ?? {});
        this.sink.journal(`⚙ ${block.name}${detail ? ` ${detail}` : ''}`);
        this.sink.activity({ kind: 'tool', tool: block.name, detail, ...this.saidSoFar() });
      }
    }
  }

  // A turn's end. One that ended on work it launched in the background is not the end of the work: the agent resumes at
  // its notification. It stays working, waiting on it, and nothing is delivered before (#1842).
  private resultEvent(event: Json) {
    this.turnOpen = false;
    this.text = '';
    this.said = '';
    this.sink.activity(null);
    const said = typeof event.result === 'string' ? event.result : '';
    const ended = !event.is_error && isSilent(said) ? 'idle' : 'done';
    const background = !event.is_error && this.sink.pending() > 0;
    if (background) this.waitBackground(ended);
    else this.status(ended);
    const seconds = Math.round((event.duration_ms ?? 0) / 100) / 10;
    const cost = typeof event.total_cost_usd === 'number' ? ` $${event.total_cost_usd.toFixed(4)}` : '';
    this.sink.journal(`${event.is_error ? '✗' : '✓'} ${event.num_turns ?? 0} turns ${seconds}s${cost}`);
    if (event.is_error && SIGN_IN.test(said)) this.fall('it asks you to sign in again: /login');
    else if (background) this.sink.journal('… work in the background still runs: not finished');
    else if (!event.is_error) this.sink.finished();
  }

  // The activity first: who follows the status reads what it waits on as it changes.
  private waitBackground(ended: string) {
    this.afterBackground = ended;
    this.statusNow = 'waiting';
    this.sink.activity({ kind: 'waiting' });
    this.sink.status('working');
  }

  // Run on a tick: the work in the background a turn ended on is over without waking the agent (a sub-agent that died, a
  // command past the rule's window): the turn's end stands, and its delivery is asked.
  checkBackground() {
    if (!this.afterBackground || this.sink.pending() > 0) return;
    const ended = this.afterBackground;
    this.afterBackground = '';
    this.sink.activity(null);
    this.status(ended);
    this.sink.journal('✓ work in the background over');
    this.sink.finished();
  }

  // The bridge gives up: what it showed is withdrawn, and omac tells you why once
  // (stream_fallen_notify, packages/agents/lib/stream.sh).
  fall(reason: string) {
    this.pending = [];
    this.sink.ask('');
    this.sink.activity(null);
    this.status('idle');
    this.sink.journal(`✗ ${reason}`);
    this.sink.fallen(reason);
  }

  private controlRequest(event: Json) {
    const request = event.request ?? {};
    if (request.subtype !== 'can_use_tool') {
      this.sink.claude({ type: 'control_response', response: { subtype: 'error', request_id: event.request_id, error: 'unsupported request' } });
      return;
    }
    if (request.tool_name === 'ExitPlanMode' && (this.autoPlan || this.loopAutopilot())) {
      const gated = !this.autoPlan || this.gatePlan;
      const plan = exitPlan(request.input, this.drafts);
      const held = plan.source === 'unreadable' ? 'unreadable plan' : gated ? this.planHeld({ ...request.input, plan: plan.text }) : '';
      if (!held) {
        this.respond(event.request_id, { behavior: 'allow', updatedInput: request.input, updatedPermissions: AUTO_MODE });
        this.sink.journal('✓ plan approved');
        return;
      }
      this.sink.journal(`✗ plan held: ${held}`);
    }
    this.pending.push({ id: event.request_id, request, choices: [], answers: {}, index: 0, picked: new Set(), since: this.now() });
    this.sink.activity(null);
    this.status('blocked');
    this.showFirst();
  }

  // A plan nobody answered within planWaitMs (OMAC_PLAN_WAIT_MINUTES) is approved in auto mode, its open points left to the agent.
  approveUnansweredPlans() {
    if (this.planWaitMs <= 0) return;
    const minutes = Math.round(this.planWaitMs / 60000);
    const due = (item: Pending) => item.request.tool_name === 'ExitPlanMode' && this.now() - item.since >= this.planWaitMs;
    for (const item of this.pending.filter((other) => due(other) && exitPlan(other.request.input, this.drafts).source !== 'unreadable')) {
      const input = item.request.input ?? {};
      const plan = typeof input.plan === 'string' ? `${input.plan}\n\n${unansweredPlanNote(minutes)}\n` : input.plan;
      this.sink.journal(`✓ plan approved: no answer in ${minutes} min`);
      this.finish(item, { behavior: 'allow', updatedInput: { ...input, ...(plan === undefined ? {} : { plan }) }, updatedPermissions: AUTO_MODE });
    }
  }

  private dropPending(id: string) {
    this.pending = this.pending.filter((item) => item.id !== id);
    this.showFirst();
  }

  private choicesOf(item: Pending): Choice[] {
    const { tool_name: tool, input, permission_suggestions: suggestions } = item.request;
    if (tool === 'AskUserQuestion') {
      const question = input?.questions?.[item.index];
      const options: Json[] = question?.options ?? [];
      const choices: Choice[] = options.map((option, at) => ({
        key: String(at + 1),
        label: question?.multiSelect ? `${item.picked.has(option.label) ? '☑' : '☐'} ${option.label}` : option.label,
        response: { answer: option.label },
      }));
      if (question?.multiSelect) choices.push({ key: String(choices.length + 1), label: SUBMIT_LABEL, response: { submit: true } });
      return choices;
    }
    const allow = (extra: Json = {}) => ({ behavior: 'allow', updatedInput: input, ...extra });
    if (tool === 'ExitPlanMode') {
      return [
        { key: '1', label: 'Yes, and use auto mode', response: allow({ updatedPermissions: AUTO_MODE }) },
        { key: '2', label: 'Yes, and allow all edits this session', response: allow({ updatedPermissions: EDITS_MODE }) },
        { key: '3', label: 'Yes, and approve each edit', response: allow() },
        { key: '4', label: 'No, keep planning', response: { behavior: 'deny', message: DECLINED } },
      ];
    }
    const choices: Choice[] = [{ key: '1', label: 'Yes', response: allow() }];
    for (const suggestion of suggestions ?? []) {
      choices.push({ key: String(choices.length + 1), label: suggestionLabel(suggestion), response: allow({ updatedPermissions: [suggestion] }) });
    }
    choices.push({ key: String(choices.length + 1), label: 'No', response: { behavior: 'deny', message: DECLINED } });
    return choices;
  }

  private showFirst(announce = true) {
    const item = this.pending[0];
    if (!item) {
      this.sink.ask('');
      if (this.statusNow === 'blocked') this.status('working');
      return;
    }
    item.choices = this.choicesOf(item);
    const { tool_name: tool, input, description } = item.request;
    const lines: string[] = [];
    if (tool === 'AskUserQuestion') {
      const question = input?.questions?.[item.index];
      lines.push('wait\tquestion', `question\t${question?.question ?? ''}`);
    } else if (tool === 'ExitPlanMode') {
      lines.push('wait\tplan', 'question\tApprove this plan?');
    } else {
      const detail = toolDetail(input ?? {}) || description || '';
      lines.push('wait\tpermission', `context\t${oneLine(`${tool} ${detail}`, 300)}`, `question\tDo you want to allow ${tool}?`);
    }
    for (const choice of item.choices) lines.push(`choice\t${choice.key}\t${choice.label}\t${choice.key}`);
    this.sink.ask(`${lines.join('\n')}\n`);
    if (announce) this.sink.journal(`? ${tool}`);
  }

  private respond(id: string, response: Json) {
    this.sink.claude({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
  }

  private finish(item: Pending, response: Json) {
    this.pending = this.pending.filter((other) => other !== item);
    this.respond(item.id, response);
    this.status('working');
    this.showFirst();
  }

  private answerQuestion(item: Pending, answer: string) {
    const questions: Json[] = item.request.input?.questions ?? [];
    item.answers[questions[item.index]?.question ?? ''] = answer;
    item.picked.clear();
    item.index += 1;
    if (item.index < questions.length) return this.showFirst();
    this.finish(item, { behavior: 'allow', updatedInput: { ...item.request.input, answers: item.answers } });
  }

  private decline(item: Pending, message: string) {
    this.finish(item, { behavior: 'deny', message });
  }

  private chooseAnswer(item: Pending, choice: Choice) {
    const question = item.request.input?.questions?.[item.index];
    if (!question?.multiSelect) return this.answerQuestion(item, choice.response.answer);
    if (!choice.response.submit) {
      const label = choice.response.answer;
      if (!item.picked.delete(label)) item.picked.add(label);
      return this.showFirst(false);
    }
    const labels: string[] = (question.options ?? []).map((option: Json) => option.label);
    this.answerQuestion(item, labels.filter((label) => item.picked.has(label)).join(', '));
  }

  private approveEdited(key: string, plan: string): void {
    const item = this.pending[0];
    const choice = item?.choices.find((candidate) => candidate.key === key);
    if (!item || item.request.tool_name !== 'ExitPlanMode' || choice?.response.behavior !== 'allow' || plan.trim() === '') return this.inbox({ kind: 'key', key });
    this.finish(item, { ...choice.response, updatedInput: { ...choice.response.updatedInput, plan } });
  }

  inbox(message: Json): void {
    if (message.kind === 'plan') return this.approveEdited(String(message.key ?? ''), String(message.plan ?? ''));
    if (message.kind === 'set') return this.setSetting(String(message.setting ?? ''), String(message.value ?? ''));
    const item = this.pending[0];
    if (message.kind === 'prompt') {
      if (!item) return this.say(shellRequest(String(message.text ?? '')));
      if (item.request.tool_name === 'AskUserQuestion') return this.answerQuestion(item, String(message.text ?? ''));
      return this.decline(item, String(message.text ?? DECLINED));
    }
    if (message.kind !== 'key') return;
    if (message.key === 'esc') {
      if (item) return this.decline(item, DECLINED);
      this.interrupted();
      return this.sink.claude({ type: 'control_request', request_id: `omac-${this.nextId++}`, request: { subtype: 'interrupt' } });
    }
    const choice = item?.choices.find((candidate) => candidate.key === message.key);
    if (!item || !choice) return;
    if (item.request.tool_name === 'AskUserQuestion') return this.chooseAnswer(item, choice);
    this.finish(item, choice.response);
  }
}

function writeAtomic(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function removeFile(file: string) {
  fs.rmSync(file, { force: true });
}

function fileSink(session: string, state: string, claudeIn: (line: string) => void, onFallen: () => void): Sink {
  const status = path.join(state, 'agents', session);
  const prompt = `${status}.prompt`;
  const activity = path.join(state, 'activity', session);
  const ask = path.join(state, 'stream', session, 'ask');
  const settings = path.join(state, 'stream', session, 'settings');
  const suggestion = path.join(state, 'stream', session, 'suggestion');
  return {
    suggestion: (text) => (text ? writeAtomic(suggestion, JSON.stringify({ text, at: Math.floor(Date.now() / 1000) })) : removeFile(suggestion)),
    status: (value) => writeAtomic(status, `${value} ${Math.floor(Date.now() / 1000)}\n`),
    activity: (now) => (now ? writeAtomic(activity, JSON.stringify({ since: Date.now() / 1000, ...now })) : removeFile(activity)),
    ask: (text) => (text ? writeAtomic(ask, text) : removeFile(ask)),
    journal: (line) => process.stdout.write(`${line}\n`),
    claude: (message) => {
      if (message.type === 'user') writeAtomic(prompt, `${Math.floor(Date.now() / 1000)}\n`);
      claudeIn(`${JSON.stringify(message)}\n`);
    },
    settings: (line) => writeAtomic(settings, line),
    fallen: (reason) => {
      writeAtomic(path.join(state, 'stream', session, 'fallen'), `${reason}\n`);
      onFallen();
    },
    finished: () => {
      const failed = (why: string) => process.stdout.write(`✗ omac agent-hook finished: ${why}: the stop asks no delivery\n`);
      const hook = spawn(OMAC_BIN, ['agent-hook', 'finished'], { detached: true, stdio: 'ignore', env: { ...process.env, OMAC_AGENT_NAME: session } });
      hook.on('error', (error) => failed(error.message));
      hook.on('exit', (code) => (code ? failed(`exit ${code}`) : undefined));
      hook.unref();
    },
    pending: () => {
      const pin = path.join(state, 'transcripts', session);
      const proof = path.join(state, 'proof', process.cwd().replace(/^\/+/, '').replace(/[/:]/g, '-'), 'report.json');
      const seconds = (file: string) => {
        try {
          return Math.floor(fs.statSync(file).mtimeMs / 1000);
        } catch {
          return 0;
        }
      };
      let transcript = '';
      try {
        transcript = fs.readFileSync(pin, 'utf-8').split('\n')[0].trim();
      } catch {}
      if (!transcript) return 0;
      return pendingIn(transcript, { since: seconds(pin), now: Math.floor(Date.now() / 1000), reported: seconds(proof) }) ?? 0;
    },
  };
}

function inboxFiles(dir: string) {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => !name.startsWith('.') && name.endsWith('.json'));
  } catch {
    return [];
  }
  const stamped = names.map((name) => {
    const file = path.join(dir, name);
    try {
      return { file, name, time: fs.statSync(file).mtimeMs };
    } catch {
      return null;
    }
  });
  return stamped.filter((entry) => entry !== null).sort((a, b) => a.time - b.time || a.name.localeCompare(b.name));
}

function drainInbox(dir: string, bridge: Pick<Bridge, 'inbox'>) {
  for (const { file } of inboxFiles(dir)) {
    let message: Json | null = null;
    try {
      message = JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {}
    removeFile(file);
    if (message) bridge.inbox(message);
  }
}

async function planRuleOf(module: string | undefined): Promise<PlanRule | null> {
  if (!module) return null;
  const loaded = await import(pathToFileURL(module).href);
  return { held: loaded.held, autopilot: loaded.autopilot };
}

function claudeSession(sink: Sink, options: string[], state: string, rule: PlanRule | null) {
  const waitAt = options.indexOf('--plan-wait');
  const planWaitMs = waitAt >= 0 ? Number(options[waitAt + 1]) * 60000 || 0 : 0;
  const bridge = new Bridge(sink, { autoPlan: options.includes('--auto-plan'), gatePlan: options.includes('--plan-gate'), loopAutopilot: () => !!rule?.autopilot(state, process.cwd()), planHeld: rule?.held, planWaitMs, interrupted: stopCommands });
  if (planWaitMs > 0) setInterval(() => bridge.approveUnansweredPlans(), Math.min(planWaitMs, 60000)).unref();
  setInterval(() => bridge.checkBackground(), BACKGROUND_CHECK_MS).unref();
  return bridge;
}

// Resume only the thread started in this checkout with this account, even after tmux restarts.
function codexSession(session: string, state: string, sink: Sink, send: (message: Json) => void, options: string[], rule: PlanRule | null) {
  const resume = options.includes('--resume');
  const flag = (name: string) => options.includes(name) ? options[options.indexOf(name) + 1] : '';
  const memoryPath = flag('--memory');
  const memory = memoryPath && fs.lstatSync(memoryPath).isDirectory() ? memoryPath : undefined;
  const env = { ...process.env, OMAC_AGENT_NAME: session, OMAC_HOME: path.resolve(path.dirname(OMAC_BIN), '..') };
  const prompt = (id: string) => execFileSync(OMAC_BIN, ['prompts', '--text', id], { env, encoding: 'utf8', timeout: 10000 }).trim();
  const key = createHash('sha256').update(JSON.stringify([process.cwd(), process.env.CODEX_HOME ?? ''])).digest('hex');
  const folder = path.join(state, 'codex', key);
  const latest = path.join(folder, 'thread');
  const thread = resume && fs.existsSync(latest) ? fs.readFileSync(latest, 'utf8').trim() : '';
  const saved = path.join(folder, thread + '.plan');
  const previous = thread && fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved, 'utf8')) : null;
  let file = '';
  const bridge = new CodexBridge({
    ...sink, send,
    command(item, failed) {
      const output = String(item.aggregatedOutput ?? '').slice(-16384);
      const error = typeof item.exitCode === 'number' ? `Exit code ${item.exitCode}\n${output}` : output;
      const hook = spawn(OMAC_BIN, ['agent-hook', failed ? 'command-failed' : 'command'], { env, stdio: ['pipe', 'ignore', 'inherit'] });
      hook.on('error', e => sink.journal(e.message));
      hook.stdin.on('error', e => sink.journal(e.message));
      hook.stdin.end(JSON.stringify({
        session_id: path.basename(file, '.codex.jsonl'), cwd: process.cwd(), tool_name: 'Bash',
        tool_input: { command: item.command }, tool_response: { stdout: output }, error, duration_ms: item.durationMs,
      }));
    },
    pin(id) {
      file = path.join(folder, id + '.codex.jsonl');
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      fs.closeSync(fs.openSync(file, 'a', 0o600));
      writeAtomic(latest, id);
      execFileSync(OMAC_BIN, ['agent-hook', 'session'], {
        env, input: JSON.stringify({ session_id: id, transcript_path: file, cwd: process.cwd() }), timeout: 10000,
      });
    },
    append(row) {
      if (row.type === 'user' && typeof row.message.content === 'string') {
        writeAtomic(path.join(state, 'agents', session + '.prompt'), Math.floor(Date.now() / 1000) + '\n');
      }
      fs.appendFileSync(file, JSON.stringify(row) + '\n');
    },
  }, {
    verify: result => hookHashes(OMAC_BIN, result, true),
    memory, instructions: memory ? prompt('codex-memory').replace('{memory}', () => memory) : undefined,
    planning: previous?.planning ?? options.includes('--planning'), pending: previous?.pending, planId: previous?.planId,
    auto: () => options.includes('--auto-plan') || !!rule?.autopilot(state, process.cwd()),
    held: rule?.held, implement: prompt('codex-implement'),
    waitMs: (Number(flag('--plan-wait')) || 0) * 60000,
    save: (planning, pending, planId) => writeAtomic(path.join(folder, path.basename(file, '.codex.jsonl') + '.plan'), JSON.stringify({ planning, pending, planId })),
  });
  return {
    begin: () => bridge.begin(thread),
    say: (text: string) => bridge.inbox({ kind: 'prompt', text }),
    inbox: (message: Json) => bridge.inbox(message),
    event: (event: Json) => bridge.event(event),
    fall: (reason: string) => { sink.activity(null); sink.ask(''); sink.status('idle'); sink.fallen(reason); },
  };
}

async function run(session: string, state: string, rest: string[]) {
  const split = rest.indexOf('--');
  const options = rest.slice(0, split);
  const ruleAt = options.indexOf('--plan-rule');
  const rule = await planRuleOf(ruleAt >= 0 ? options[ruleAt + 1] : undefined);
  const command = rest.slice(split + 1);
  const promptAt = options.indexOf('--prompt-file');
  const promptFile = promptAt >= 0 ? options[promptAt + 1] : '';
  const inbox = path.join(state, 'stream', session, 'inbox');
  fs.mkdirSync(inbox, { recursive: true });
  removeFile(path.join(state, 'stream', session, 'ask'));
  removeFile(path.join(state, 'stream', session, 'suggestion'));

  const codex = command[0] === 'codex';
  const mcpAt = options.indexOf('--omac-mcp');
  const child = spawn(command[0], codex ? await codexArgs(OMAC_BIN, mcpAt >= 0 ? options[mcpAt + 1] : undefined) : [
    ...command.slice(1), '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio',
    ...(options.includes('--no-suggestions') ? [] : ['--prompt-suggestions']),
  ], { stdio: ['pipe', 'pipe', 'inherit'], env: codex ? {
    ...process.env, OMAC_AGENT_NAME: session, OMAC_HOME: path.resolve(path.dirname(OMAC_BIN), '..'), CLAUDE_PROJECT_DIR: process.cwd(),
  } : { ...process.env, CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' } });
  child.stdin.on('error', () => {});
  let stopping = false;
  const stop = () => {
    stopping = true;
    child.kill('SIGTERM');
  };
  const sink = fileSink(session, state, (line) => child.stdin.write(line), stop);
  const bridge = codex
    ? codexSession(session, state, sink, (message) => child.stdin.write(JSON.stringify(message) + '\n'), options, rule)
    : claudeSession(sink, options, state, rule);
  child.on('error', (error) => {
    sink.fallen(error.message);
    process.exit(1);
  });

  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let event: Json;
    try { event = JSON.parse(line); } catch { return; }
    try { bridge.event(event); } catch (error) {
      if (codex) bridge.fall(error instanceof Error ? error.message : 'Invalid Codex event');
    }
  });
  fs.watch(inbox, () => drainInbox(inbox, bridge));
  const unmark = bridgeMark(state, session);
  process.on('exit', unmark);
  bridge.begin(!!promptFile);
  scopeGuard((line) => sink.journal(line), (text) => bridge.say(text));
  if (promptFile) bridge.say(fs.readFileSync(promptFile, 'utf-8'));
  drainInbox(inbox, bridge);

  for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const) process.on(signal, stop);
  child.on('exit', (code, signal) => {
    // omac quits an agent with SIGTERM (its pane's process group): only another end is a crash.
    const asked = signal === 'SIGTERM' || code === 143;
    if (!stopping && !asked && (codex || code !== 0 || signal)) bridge.fall(stopReason(code, signal, signal === 'SIGKILL' ? scopeOomKills() : 0));
    process.exit(stopping ? 0 : code ?? (signal ? 1 : 0));
  });
}

// Stop (esc with nothing asked, #1870): the commands the agent runs are killed with its turn, frozen by the memory or not;
// Claude runs each in a session of its own, which its interrupt may never reach. Nothing outside the slice.
function stopCommands() {
  const scope = agentScopeOf('self');
  const sid = sessionOfPid('self');
  if (scope && sid !== null) killCommands(scope, sid);
}

// The bridge's scope in the slice (#1870), every SCOPE_CHECK_MS: its agent's commands made the kernel's first choice past
// the scope's ceiling (raiseCommands), and a kill since the last look said in the chat (JOURNAL) and to the agent (TELL).
function scopeGuard(journal: (line: string) => void, tell: (text: string) => void) {
  const scope = agentScopeOf('self');
  const sid = sessionOfPid('self');
  if (!scope || sid === null) return;
  const read = (name: string) => {
    try {
      return fs.readFileSync(path.join(scope, name), 'utf-8');
    } catch {
      return '';
    }
  };
  let kills = oomKills(read('memory.events'));
  setInterval(() => {
    raiseCommands(scope, sid);
    const now = oomKills(read('memory.events'));
    const ceiling = ceilingGib(read('memory.max'));
    const notice = killNotice(kills, now, ceiling);
    kills = now;
    if (!notice) return;
    journal(notice);
    try {
      const env = { ...process.env, OMAC_HOME: path.resolve(path.dirname(OMAC_BIN), '..') };
      const text = execFileSync(OMAC_BIN, ['prompts', '--text', 'memory-killed'], { env, encoding: 'utf8', timeout: 10000 }).trim();
      tell(`[omac] ${text.replaceAll('{limit}', ceiling === null ? '?' : String(ceiling))}`);
    } catch {}
  }, SCOPE_CHECK_MS).unref();
}

// The kernel's OOM kills in the bridge's own cgroup: its agent's scope in omac-agents.slice (#1790); 0 elsewhere.
function scopeOomKills(): number {
  try {
    const group = cgroupPath(fs.readFileSync('/proc/self/cgroup', 'utf-8'));
    return group ? oomKills(fs.readFileSync(path.join('/sys/fs/cgroup', group, 'memory.events'), 'utf-8')) : 0;
  } catch {
    return 0;
  }
}

async function replay(file: string, ruleModule?: string) {
  const rule = await planRuleOf(ruleModule);
  const lines: string[] = [];
  const out = (kind: string, value: unknown) => lines.push(`${kind} ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  const sink: Sink = {
    status: (value) => out('status', value),
    activity: (now) => out('activity', now ? Object.fromEntries(Object.entries(now).filter(([key]) => key !== 'since')) : null),
    ask: (text) => out('ask', text ? text.trimEnd().replaceAll('\n', ' ⏎ ') : ''),
    journal: (line) => out('journal', line),
    claude: (message) => out('claude', message),
    settings: (line) => out('settings', line.trimEnd().replaceAll('\t', ' ⇥ ')),
    fallen: (reason) => out('fallen', reason),
    suggestion: (text) => out('suggestion', text),
    finished: () => lines.push('finished'),
    pending: () => background,
  };
  let clock = 0;
  let background = 0;
  const bridge = new Bridge(sink, { autoPlan: path.basename(file).includes('auto-plan'), gatePlan: path.basename(file).includes('plan-gate'), loopAutopilot: () => path.basename(file).includes('loop-auto'), planHeld: rule?.held, planWaitMs: path.basename(file).includes('plan-wait') ? 60 * 60000 : 0, now: () => clock, interrupted: () => out('commands', 'stopped') });
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event.clock !== undefined) {
      clock = event.clock;
      bridge.approveUnansweredPlans();
      bridge.checkBackground();
    } else if (event.background !== undefined) background = Number(event.background) || 0;
    else if (event.inbox) bridge.inbox(event.inbox);
    else bridge.event(event);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

// Run as the command, not imported: import.meta.main only exists from Node 24.2 (#602).
const runAsCommand = () => {
  try {
    return import.meta.filename === fs.realpathSync(process.argv[1] ?? '');
  } catch {
    return false;
  }
};

if (runAsCommand()) {
  const [verb, ...args] = process.argv.slice(2);
  if (verb === 'run' && args.length >= 4) void run(args[0], args[1], args.slice(2)).catch(error => {
    const sink = fileSink(args[0], args[1], () => {}, () => {});
    sink.status('idle');
    sink.fallen(String(error.message));
    process.exit(1);
  });
  else if (verb === 'replay' && (args.length === 1 || args.length === 2)) void replay(args[0], args[1]);
  else {
    process.stderr.write('usage: stream.ts run SESSION STATE [--auto-plan] [--plan-rule MODULE] [--plan-wait MINUTES] [--no-suggestions] [--prompt-file FILE] -- claude ARGS…\n       stream.ts replay FILE [PLAN_RULE_MODULE]\n');
    process.exit(2);
  }
}
