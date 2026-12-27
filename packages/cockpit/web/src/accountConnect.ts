// What `omac pool connect-show` prints (state, then url, prompt, code, error or output, one `key<TAB>value` per line),
// as the connection card reads it.
export type Connection = { state: 'running' | 'done' | 'failed' | 'timeout' | 'cancelled'; url: string; code: string; prompt: boolean; error: string; output: string };

const STATES = ['running', 'done', 'failed', 'timeout', 'cancelled'];

export function parseConnection(output: string | undefined): Connection {
  const fields: Record<string, string> = {};
  for (const line of (output ?? '').split('\n')) {
    const tab = line.indexOf('\t');
    if (tab > 0) fields[line.slice(0, tab)] = line.slice(tab + 1);
  }
  const state = STATES.includes(fields.state) ? (fields.state as Connection['state']) : 'failed';
  const url = /^https:\/\/[^\s"'<>]+$/.test(fields.url ?? '') ? fields.url : '';
  return { state, url, code: fields.code ?? '', prompt: fields.prompt === '1', error: fields.error ?? '', output: fields.output ?? '' };
}

// The id omac keeps an account under, as `omac pool` prints it back: `claude-pro` for ~/.claude-pro.
export const accountName = (agent: string, dir: string) => (dir.split('/').pop() ?? '').replace(/^\./, '').replace(new RegExp(`^${agent}-`), '') || agent;
