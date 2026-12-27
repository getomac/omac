// omac — the companion's calls to the cockpit's API (#1421, the omac MCP tool cockpit_action). A GET is read at once, with
// the Core's token; a POST runs nothing: it is a proposal of the kind cockpit (agentProposals.ts, #1469), on a card in the
// companion's chat, and the user's yes runs it with the Core's token, server side, its answer (code and body) told to the
// companion as a message; a no tells it "refused by the user". No list of routes: the card decides, case by case. A card
// left unanswered stays, with no expiry nor retry. The routes that write a secret or give one to a routine (#1878) are the
// user's own: never a card, as a yes on a card the agent wrote would make the agent the one that chose.

import { Refused, TOKEN_FILE, readText, statePath } from '@omac/base/state.ts';
import { registerProposalKind } from './agentProposals.ts';

export type CockpitMethod = 'GET' | 'POST';
export type CockpitAnswer = { code: number; body: string };
export type CockpitCall = (method: CockpitMethod, route: string, body?: string) => Promise<CockpitAnswer>;

const ANSWER_LIMIT = 20_000;
const CALL_TIMEOUT_MS = 120_000;

// A route of the cockpit's API, as the router reads it: under /api/, no step out of it, no host.
export function checkedRoute(route: string): string {
  if (!/^\/api\/[^\s]*$/.test(route) || /(^|\/)\.\.?(\/|$|\?)|%2e|\\/i.test(route)) throw new Refused(`path: a route of the cockpit under /api/, not ${route}`);
  if (/^\/api\/(secrets|routines\/secrets)(\/|\?|$)/i.test(route)) throw new Refused(`path: ${route} is the user's alone (a secret, or the secrets of a routine); ask for a secret with propose, kind secret`);
  return route;
}

// A body given as JSON text or as a value: kept as JSON text, '' for none.
export function bodyText(body: unknown): string {
  if (body === undefined || body === null || body === '') return '';
  if (typeof body !== 'string') return JSON.stringify(body);
  try {
    JSON.parse(body);
  } catch {
    throw new Refused('body: JSON');
  }
  return body;
}

// The answer's text, read as it comes and no further than LIMIT characters: a big answer never goes whole into memory.
export async function boundedText(response: Response, limit = ANSWER_LIMIT): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, { stream: true });
    if (text.length > limit) {
      await reader.cancel();
      return `${text.slice(0, limit)}… (cut at ${limit} characters)`;
    }
  }
}

// Where `omac serve` listens, as serve_api (packages/cockpit/lib/serve.sh) reads it: serve.listen (host port scheme), serve.url in https.
function serveBase(): string {
  const [host = '', port = '', scheme = ''] = (readText(statePath('serve.listen')) ?? '').trim().split(/\s+/);
  if (!port) throw new Error('omac serve is not running (no serve.listen)');
  if (scheme === 'https') return (readText(statePath('serve.url')) ?? '').split('#')[0].trim().replace(/\/+$/, '');
  const named = !host || host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '[::1]' : host.includes(':') ? `[${host}]` : host;
  return `http://${named}:${port}`;
}

// A call to the cockpit's API with the Core's own token, as serve_api makes it.
export const cockpitCall: CockpitCall = async (method, route, body = '') => {
  const token = (readText(TOKEN_FILE) ?? '').trim();
  if (!token) throw new Error('no token of omac serve');
  const response = await fetch(`${serveBase()}${checkedRoute(route)}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
    ...(method === 'POST' ? { body: body || '{}' } : {}),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  return { code: response.status, body: await boundedText(response) };
};

// A POST of the companion is a proposal of the kind cockpit: the route as proposed, the body the user may change.
registerProposalKind('cockpit', {
  title: 'cockpit API call',
  key: 'proposal.kind.cockpit',
  fields: { route: { label: 'POST', key: 'proposal.field.cockpit.route', required: true }, body: { label: 'body', key: 'proposal.field.cockpit.body', editable: true, multiline: true } },
  check: (fields) => ({ route: checkedRoute(fields.route ?? ''), body: bodyText(fields.body) }),
  run: async (fields) => {
    const { code, body } = await cockpitCall('POST', fields.route, fields.body);
    return { ok: code < 400, result: `${code}\n${body}` };
  },
});
