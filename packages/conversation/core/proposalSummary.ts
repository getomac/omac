// omac — what an agent's proposal will do, in one sentence (#1513): an i18n key and its parameters, read from the kind and
// its fields, that the cockpit's card translates (i18n/*.tsv); a key it lacks leaves the agent's why alone. A
// write outside omac through a known tool (Asana, Gmail, a calendar, HubSpot) says its usual parameters (title, project,
// recipient, date); any other says its action and where; the cockpit's call says its route; an action for the user, what
// to do and where; a routine proposed for a repeated request (#1541), the request and its rhythm; a skill (#2062), the request. Null: the card shows the
// agent's why alone.

export type Summary = { key: string; params: Record<string, string> };

const LIMIT = 90;

const short = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > LIMIT ? `${flat.slice(0, LIMIT - 1)}…` : flat;
};

// The content as an object when it is JSON (what an agent gives a connector), else nothing.
export function contentOf(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// The first of NAMES the content has as a text (or a list of texts, or an object's email/name/dateTime).
const first = (content: Record<string, unknown>, names: string[]): string => {
  for (const name of names) {
    const value = content[name];
    if (typeof value === 'string' && value.trim()) return short(value);
    if (typeof value === 'number') return String(value);
    if (Array.isArray(value) && value.length) return short(value.map((one) => (typeof one === 'string' ? one : first((one ?? {}) as Record<string, unknown>, ['email', 'name']))).filter(Boolean).join(', '));
    if (value && typeof value === 'object') {
      const inner = first(value as Record<string, unknown>, ['dateTime', 'date', 'email', 'name']);
      if (inner) return inner;
    }
  }
  return '';
};

// A tool's name read as words: `mcp__claude_ai_Asana__asana_create_task` → "asana create task".
export const toolWords = (action: string) => action.replace(/^mcp__/, '').split('__').at(-1)!.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();

const TITLE = ['name', 'title', 'subject', 'summary'];
const WHEN = ['due_on', 'due_at', 'due', 'start', 'start_time', 'date', 'when'];
const TO = ['to', 'recipient', 'recipients', 'email', 'attendees'];

function external(fields: Record<string, string>): Summary {
  const action = fields.action ?? '';
  const where = short(fields.target ?? '');
  const content = contentOf(fields.content ?? '');
  const tool = action.toLowerCase();
  const title = first(content, TITLE);
  const with_ = (key: string, params: Record<string, string>): Summary => ({ key, params: { where, title, ...params } });
  if (/asana/.test(tool) && /task/.test(tool) && /create|add|new/.test(tool)) return with_(title ? 'proposal.say.asana_task' : 'proposal.say.asana_task_plain', { project: first(content, ['project', 'projects']) || where });
  if (/asana/.test(tool) && /comment|story/.test(tool)) return with_('proposal.say.asana_comment', { text: first(content, ['text', 'html_text', 'comment']) });
  if (/gmail|mail/.test(tool) && /draft/.test(tool)) return with_('proposal.say.mail_draft', { to: first(content, TO) || where });
  if (/gmail|mail/.test(tool)) return with_(title ? 'proposal.say.mail' : 'proposal.say.mail_plain', { to: first(content, TO) || where });
  if (/calendar|event|meeting/.test(tool)) {
    const when = first(content, WHEN);
    return with_(when ? 'proposal.say.event' : 'proposal.say.event_plain', { when, title: title || where });
  }
  if (/hubspot/.test(tool)) return with_('proposal.say.hubspot', { action: toolWords(action).replace(/^hubspot\s*/, '') });
  return with_(where ? 'proposal.say.external' : 'proposal.say.external_plain', { action: toolWords(action) });
}

export function summaryOf(kind: string, fields: Record<string, string>): Summary | null {
  if (kind === 'external' && fields.action) return external(fields);
  if (kind === 'mail' && fields.to) return { key: fields.subject ? 'proposal.say.draft' : 'proposal.say.mail_draft', params: { to: short(fields.to), title: short(fields.subject ?? ''), where: '' } };
  if (kind === 'asana' && fields.action === 'create' && fields.name) return { key: 'proposal.say.asana_task', params: { project: short(fields.project ?? ''), title: short(fields.name), where: '' } };
  if (kind === 'asana' && fields.action === 'complete' && fields.task) return { key: 'proposal.say.asana_complete', params: { where: short(fields.task) } };
  if (kind === 'asana' && fields.task) return { key: 'proposal.say.asana_change', params: { fields: Object.keys(contentOf(fields.changes ?? '')).join(', ') || '—' } };
  if (kind === 'slack' && fields.channel) return { key: 'proposal.say.slack', params: { channel: short(fields.channel) } };
  if (kind === 'event') {
    const action = fields.action || 'create';
    const when = (fields.start ?? '').replace('T', ' ').slice(0, 16);
    return { key: `proposal.say.event_${action}`, params: { title: short(fields.title ?? ''), when } };
  }
  if (kind === 'manual' && fields.action) return { key: 'proposal.say.manual', params: { action: short(fields.action), where: short(fields.where ?? '') } };
  if (kind === 'routine' && fields.rhythm) {
    const [every = '', time = ''] = fields.rhythm.split(' ');
    return { key: `proposal.say.routine_${every}`, params: { request: short(fields.request || fields.name || ''), time } };
  }
  if (kind === 'skill' && fields.request) return { key: 'proposal.say.skill', params: { request: short(fields.request) } };
  if (kind === 'cockpit' && fields.route) return { key: 'proposal.say.cockpit', params: { route: fields.route } };
  return null;
}
