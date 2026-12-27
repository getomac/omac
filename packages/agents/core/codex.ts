// Codex app-server v2 over stdio. One thread per checkout session, one turn at a time.
// Persist only the chat projection, never the RPC log or reasoning.
import { randomUUID } from 'node:crypto';
import { streamedTail } from './streamedTail.ts';

type Json = Record<string, any>;
export const initialize = { capabilities: { experimentalApi: true }, clientInfo: { name: 'omac', version: '1.0.0' } };
const inputRequest = "item/tool/requestUserInput";
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

type Options = {
  verify?: (result: Json) => void;
  memory?: string;
  instructions?: string;
  planning?: boolean;
  auto?: () => boolean;
  held?: (input: { plan: string }) => string;
  implement?: string;
  waitMs?: number;
  save?: (planning: boolean, pending: string, planId: string) => void;
  pending?: string;
  planId?: string;
};

type Sink = {
  command?(item: Json, failed: boolean): void;
  send(message: Json): void;
  pin(thread: string): void;
  append(row: Json): void;
  activity(value: Json | null): void;
  status(value: string): void;
  ask(text: string): void;
  journal(text: string): void;
  finished(): void;
  fallen(reason: string): void;
};

export class CodexBridge {
  private sink: Sink;
  private seq = 0;
  private requests = new Map<number, string>();
  private queue: { text: string; recorded: boolean }[] = [];
  private approvals: Json[] = [];
  private thread = '';
  private resume = '';
  private turn = '';
  private starting = false;
  private interrupt = false;
  private text = '';
  private last = 0;

  private options: Options;
  private model = '';
  private nextModel = '';
  private effort?: string;
  private planning: boolean;
  private pending = '';
  private proposed = '';
  private planId = '';
  private timeout?: NodeJS.Timeout;
  private ready = false;

  constructor(sink: Sink, options: Options = {}) {
    this.options = options;
    this.planId = options.planId ?? '';
    this.planning = !!options.planning;
    this.sink = sink;
  }

  private call(method: string, params: Json) {
    const id = ++this.seq;
    this.requests.set(id, method);
    this.sink.send({ id, method, params });
  }

  begin(resume: string) {
    this.resume = resume;
    this.sink.status('idle');
    this.call('initialize', initialize);
  }

  private record(type: string, content: string | Json[], toolUseResult?: Json) {
    this.sink.append({ uuid: randomUUID(), timestamp: new Date().toISOString(), type, toolUseResult, message: { role: type, content, model: type === 'assistant' ? this.model : undefined } });
  }

  private start() {
    if (!this.ready || this.pending || this.turn || this.starting || !this.queue.length) return;
    this.starting = true;
    const { text, recorded } = this.queue.shift()!;
    if (!recorded) this.record('user', text);
    this.sink.status('working');
    if (this.nextModel) this.model = this.nextModel;
    const collaborationMode = this.model && (this.planning || this.options.planning)
      ? { mode: this.planning ? 'plan' : 'default', settings: { model: this.model, reasoning_effort: this.effort ?? null, developer_instructions: null } }
      : undefined;
    this.call('turn/start', { model: this.nextModel || undefined, effort: this.effort, threadId: this.thread, input: [{ type: 'text', text }], collaborationMode });
  }

  private review(plan: string, restored = false) {
    this.pending = plan;
    this.options.save?.(true, plan, this.planId);
    if (!restored && !this.queue.length && this.options.auto?.() && this.options.held?.({ plan }) === '') {
      return this.approve(plan);
    }
    this.sink.status('blocked');
    this.sink.ask('wait\tplan\nquestion\tApprove this plan?\nchoice\t1\tApprove and implement\t1\nchoice\t4\tNo, keep planning\t4\n');
    if (this.options.waitMs && this.options.waitMs > 0 && this.options.waitMs <= 2147483647 && !this.queue.length) {
      this.timeout = setTimeout(() => this.approve(plan), this.options.waitMs).unref();
    }
  }

  private clearPlan() {
    clearTimeout(this.timeout);
    this.pending = '';
    this.sink.ask('');
    this.options.save?.(this.planning, '', '');
  }

  private approve(plan: string) {
    if (!this.pending || !plan.trim() || !this.options.implement) return;
    this.record('user', [{ type: 'tool_result', tool_use_id: this.planId, content: '' }], { plan });
    this.planning = false;
    this.clearPlan();
    this.queue.unshift({ text: this.options.implement + '\n\n' + plan, recorded: false });
    this.start();
  }

  private answer(request: Json, message: Json) {
    const question = request.params.questions[request.index];
    const skip = message.kind === 'key' && message.key === 'esc';
    if (!skip) {
      const answer = message.kind === 'prompt' ? message.text : question.options?.[Number(message.key) - 1]?.label;
      if (typeof answer !== 'string' || !answer.trim()) return;
      request.answers[question.id] = { answers: [answer] };
      if (++request.index < request.params.questions.length) return this.showApproval();
    }
    this.approvals.shift();
    this.sink.send({ id: request.id, result: { answers: request.answers } });
    this.showApproval();
  }

  inbox(message: Json) {
    const setting = message.kind === 'set' ? `/${message.setting} ${message.value}` : message.kind === 'prompt' ? message.text : '';
    const model = /^\/model (gpt-[a-z0-9.-]{1,56})$/.exec(setting);
    const effort = /^\/effort (low|medium|high)$/.exec(setting);
    if (model || effort) {
      if (model) this.nextModel = model[1];
      if (effort) this.effort = effort[1];
      return;
    }
    const request = this.approvals[0];
    if (request?.method === inputRequest && ['prompt', 'key'].includes(message.kind)) return this.answer(request, message);
    if (this.pending) {
      if (message.kind === 'key' || message.kind === 'plan') {
        if (message.key === '1') return this.approve(message.plan?.trim() || this.pending);
        if (!['4', 'esc'].includes(message.key)) return;
        this.clearPlan();
        this.sink.status('idle');
        return this.start();
      }
      if (message.kind === 'prompt') this.clearPlan();
    }
    if (message.kind === 'prompt' && typeof message.text === 'string') {
      if (this.ready) this.record('user', message.text);
      this.queue.push({ text: message.text, recorded: this.ready });
      this.sink.status(this.approvals.length ? 'blocked' : 'working');
      this.start();
    } else if (message.kind === 'key') {
      if (this.approvals.length && ['1', '2', 'esc'].includes(message.key)) {
        const { id } = this.approvals.shift()!;
        this.sink.send({ id, result: { decision: message.key === '1' ? 'accept' : 'decline' } });
        this.showApproval();
      } else if (message.key === 'esc') {
        if (this.turn) this.call('turn/interrupt', { threadId: this.thread, turnId: this.turn });
        else if (this.starting) this.interrupt = true;
      }
    }
  }

  private showApproval() {
    const request = this.approvals[0];
    if (!request) {
      this.sink.ask('');
      this.sink.status('working');
      return;
    }
    const p = request.params;
    if (request.method === inputRequest) {
      const question = p.questions[request.index];
      const choices = (question.options ?? []).map((option: Json, i: number) =>
        `choice\t${i + 1}\t${oneLine(option.label)}\t${i + 1}\n`).join('');
      this.sink.ask(`wait\tquestion\nquestion\t${oneLine(question.question)}\n${choices}`);
      this.sink.status('blocked');
      return;
    }
    const detail = [p.command, p.grantRoot, p.reason, p.networkApprovalContext?.host].filter(Boolean).join(' ').replace(/\s+/g, ' ');
    this.sink.ask(`wait\tpermission\ncontext\t${request.method} ${detail}\nquestion\tAllow this Codex action?\nchoice\t1\tAllow once\t1\nchoice\t2\tDecline\t2\n`);
    this.sink.status('blocked');
  }

  private response(message: Json) {
    const method = this.requests.get(message.id);
    if (!method) return;
    this.requests.delete(message.id);
    if (message.error) {
      const reason = String(message.error.message ?? method);
      if (method === 'turn/interrupt') return this.sink.journal(reason);
      if (method === 'turn/start') return this.end('failed', reason);
      this.sink.status('idle');
      return this.sink.fallen(reason);
    }
    if (method === 'initialize') {
      this.sink.send({ method: 'initialized' });
      const params = {
        cwd: process.cwd(), sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review',
        developerInstructions: this.options.instructions,
        config: this.options.memory ? { sandbox_workspace_write: { writable_roots: [this.options.memory] } } : undefined,
      };
      if (this.resume) this.call('thread/resume', { ...params, threadId: this.resume });
      else this.call('thread/start', params);
    } else if (method === 'thread/start' || method === 'thread/resume') {
      const id = message.result?.thread?.id;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) return this.sink.fallen('Invalid Codex thread');
      this.thread = id;
      this.model = message.result.model;
      if (this.options.verify) return this.call('hooks/list', { threadId: id });
      this.connected();
    } else if (method === 'hooks/list') {
      this.options.verify?.(message.result);
      this.connected();
    } else if (method === 'turn/start') {
      this.starting = false;
      this.turn = message.result?.turn?.id;
      if (!this.turn) return this.end('failed', 'Invalid Codex turn');
      if (this.interrupt) this.inbox({ kind: 'key', key: 'esc' });
    }
  }

  private connected() {
    this.sink.pin(this.thread);
    this.ready = true;
    if (this.options.pending) return this.review(this.options.pending, true);
    this.options.save?.(this.planning, '', '');
    this.start();
  }

  private end(status: string, error?: string) {
    const plan = this.proposed;
    this.proposed = '';
    this.turn = this.text = '';
    this.starting = this.interrupt = false;
    this.approvals = [];
    this.sink.ask('');
    this.sink.activity(null);
    if (error) {
      this.sink.journal(error);
      this.record('assistant', [{ type: 'text', text: error }]);
    }
    if (plan && status === 'completed' && !this.queue.length) return this.review(plan);
    if (this.queue.length) return this.start();
    this.sink.status(status === 'interrupted' ? 'idle' : 'done');
    if (status === 'completed' && !this.planning) this.sink.finished();
  }

  event(message: Json) {
    const { method, params: p, id } = message;
    if (!method) return this.response(message);
    if (id !== undefined) {
      if (this.thread && p?.threadId === this.thread && p.turnId === this.turn &&
          (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method) ||
           (method === inputRequest && p.questions?.length && p.questions.every((q: Json) => !q.isSecret)))) {
        this.approvals.push({ ...message, index: 0, answers: Object.create(null) });
        this.showApproval();
      } else this.sink.send({ id, error: { code: -32601, message: 'Unsupported Codex request' } });
      return;
    }
    if (!this.thread || p?.threadId !== this.thread || !this.turn || (p.turnId && p.turnId !== this.turn)) return;
    if (method === 'turn/completed' && p.turn?.id === this.turn) return this.end(p.turn.status, p.turn.error?.message);
    if (method === 'serverRequest/resolved' && this.approvals.some(request => request.id === p.requestId)) {
      this.approvals = this.approvals.filter(request => request.id !== p.requestId);
      this.showApproval();
    }
    if (method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
      this.text += p.delta;
      if (Date.now() - this.last < 100) return;
      this.last = Date.now();
      this.sink.activity({ kind: 'text', text: streamedTail(this.text, 20000) });
    }
    const item = p.item;
    if (!item || !['item/started', 'item/completed'].includes(method)) return;
    if (item.type === 'plan' && method === 'item/completed' && this.planning && item.text?.trim()) {
      this.planId = item.id;
      this.proposed = item.text;
      this.record('assistant', [{ type: 'tool_use', name: 'ExitPlanMode', id: item.id, input: { plan: item.text } }]);
    } else if (item.type === 'agentMessage' && method === 'item/completed') {
      const text = item.text || this.text;
      this.text = '';
      this.last = 0;
      this.record('assistant', [{ type: 'text', text }]);
      this.sink.activity(null);
    } else if (['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch'].includes(item.type)) {
      const artifact = item.type === 'mcpToolCall' && item.server === 'omac' && item.tool === 'artifact';
      const name = artifact ? 'mcp__omac__artifact' : item.type === 'commandExecution' ? 'Bash' : item.tool || item.type;
      const detail = item.command || item.query || item.changes?.map((change: Json) => change.path).join(', ') || '';
      const toolId = `${this.turn}-${item.id}`;
      if (method === 'item/started') {
        this.sink.activity({ kind: 'tool', tool: name, detail: detail.slice(0, 150) });
        const input = artifact ? { name: item.arguments?.name, kind: item.arguments?.kind } : { command: detail };
        this.record('assistant', [{ type: 'tool_use', id: toolId, name, input }]);
      } else {
        const failed = item.status !== 'completed' || !!item.exitCode;
        if (item.type === 'commandExecution' && item.status !== 'declined') this.sink.command?.(item, failed);
        const output = artifact ? item.result?.content?.find((part: Json) => part.type === 'text')?.text : item.aggregatedOutput;
        this.record('user', [{ type: 'tool_result', tool_use_id: toolId, is_error: failed, content: output?.slice(-4000) ?? '' }]);
      }
    }
  }
}
