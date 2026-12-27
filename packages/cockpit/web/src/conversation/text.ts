type Params = Record<string, string | number>;

export type Text = {
  t: (key: string, params?: Params) => string;
  tn: (key: string, count: number, params?: Params) => string;
  language: () => string;
};

const ENGLISH: Record<string, string> = {
  'chat.show_plan': 'Show the plan',
  'chat.plan': 'Plan',
  'chat.agents_plan': "The agent's plan",
  'chat.waiting_on_you': 'waiting on you',
  'chat.tools_count.one': 'Used 1 tool',
  'chat.tools_count.other': 'Used {n} tools',
  'chat.tools_using.one': 'Using 1 tool',
  'chat.tools_using.other': 'Using {n} tools',
  'chat.tool.edit': 'File change',
  'chat.tool.run': 'Ran command',
  'chat.tool.read': 'Read',
  'chat.tool.search': 'Search',
  'chat.tool.web': 'Web',
  'chat.tool_failed': 'Failed',
  'chat.tool_stopped': 'Interrupted',
  'chat.tool_late': 'Running for {time}, past the {limit} s limit of a test command',
  'chat.tool_args': 'Arguments',
  'chat.tool_result': 'Result',
  'chat.tool_no_result': 'No result yet',
  'chat.tools_failed.one': '{n} failed',
  'chat.tools_failed.other': '{n} failed',
  'chat.now.read': 'Reads {target}',
  'chat.now.search': 'Searches {target}',
  'chat.now.run': 'Runs {target}',
  'chat.now.edit': 'Edits {target}',
  'chat.now.web': 'On the web: {target}',
  'chat.now.agent': 'A sub-agent: {target}',
  'chat.now.todo': 'Updates its work list',
  'chat.now.tool': 'Uses {target}',
  'chat.step.think': "I'm thinking",
  'chat.step.answer': "I'm preparing my answer",
  'chat.step.wait': "I'm waiting for the work in the background",
  'chat.step.ask': 'I have a question for you',
  'chat.step.test': 'I run the tests',
  'chat.step.todo': 'I update my list',
  'chat.step.read': 'I read {target}',
  'chat.step.read_any': 'I read a file',
  'chat.step.search': 'I search for “{target}”',
  'chat.step.search_any': 'I search',
  'chat.step.run': 'I run {target}',
  'chat.step.run_any': 'I run a command',
  'chat.step.edit': 'I edit {target}',
  'chat.step.edit_any': 'I edit a file',
  'chat.step.web': 'I look on the web: {target}',
  'chat.step.web_any': 'I look on the web',
  'chat.step.agent': 'A sub-agent: {target}',
  'chat.step.agent_any': 'A sub-agent starts',
  'chat.step.tool': 'I use {target}',
  'chat.step.count.one': '{n} step',
  'chat.step.count.other': '{n} steps',
  'chat.step.failed.one': '{n} failed',
  'chat.step.failed.other': '{n} failed',
  'chat.step.earlier.one': '{n} earlier step',
  'chat.step.earlier.other': '{n} earlier steps',
  'chat.step.earlier_running.one': '{n} still running',
  'chat.step.earlier_running.other': '{n} still running',
  'chat.thinking': 'Thinking…',
  'chat.sending': 'sending…',
  'chat.queued': 'queued',
  'chat.held': 'after this turn',
  'chat.starting': 'starting the agent…',
  'chat.thread_opening': 'Starting…',
  'chat.thread_full': 'Waits for a place',
  'chat.waking': 'waking up…',
  'chat.sent': 'sent',
  'chat.not_delivered': 'not delivered',
  'chat.show_less': 'Show less',
  'chat.via_slack': 'Written on Slack, to the companion\'s bot',
  'chat.show_all': 'Show all',
  'chat.handback': 'Sub-agent report',
  'chat.shell_running': 'Command running…',
  'chat.shell_exit': 'exit {code}',
  'chat.shell_lines.one': '1 line',
  'chat.shell_lines.other': '{n} lines',
  'chat.shell_send': 'Send to the agent',
  'chat.shell_sent': 'Sent to the agent',
  'chat.latest': '↓ Latest',
  'chat.note_interrupted': 'Interrupted',
  'chat.note_compacted': 'Conversation compacted',
  'chat.note_background': 'A background task finished',
  'chat.note_omitted': 'Too large to relay, left out',
  'chat.copy': 'Copy',
  'chat.copied': 'Copied',
};

const fill = (text: string, params?: Params) =>
  params ? text.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole)) : text;

const english: Text = {
  t: (key, params) => fill(ENGLISH[key] ?? key, params),
  tn: (key, count, params) => english.t(`${key}.${count === 1 ? 'one' : 'other'}`, { n: count, ...params }),
  language: () => 'en',
};

let current: Text = english;

// The host gives its own translations; without them the view speaks English.
export const configureText = (text: Text) => {
  current = text;
};

export const t: Text['t'] = (key, params) => current.t(key, params);
export const tn: Text['tn'] = (key, count, params) => current.tn(key, count, params);
export const language = () => current.language();
