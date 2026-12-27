// What `omac github login-show` prints (state, then code and url while gh waits, or output after a failure, one
// `key<TAB>value` per line), as the GitHub sign-in card reads it (#1723).
export type GithubLogin = { state: 'none' | 'running' | 'done' | 'failed' | 'cancelled'; code: string; url: string; output: string };

const STATES = ['none', 'running', 'done', 'failed', 'cancelled'];
export const GITHUB_DEVICE_URL = 'https://github.com/login/device';

export function parseGithubLogin(output: string | undefined): GithubLogin {
  const fields: Record<string, string> = {};
  for (const line of (output ?? '').split('\n')) {
    const tab = line.indexOf('\t');
    if (tab > 0) fields[line.slice(0, tab)] = line.slice(tab + 1);
  }
  const state = STATES.includes(fields.state) ? (fields.state as GithubLogin['state']) : 'failed';
  const code = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(fields.code ?? '') ? fields.code : '';
  const url = (fields.url ?? '').startsWith(GITHUB_DEVICE_URL) ? fields.url : GITHUB_DEVICE_URL;
  return { state, code, url, output: fields.output ?? '' };
}
