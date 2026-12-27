import type { Connection } from '@omac/cockpit/web/accountConnect.ts';

// Why her Claude sign-in did not end signed in (#1887), from what omac reads of it (CONNECTION, null when none could
// start) and whether she PASTED a code: the time ran out, Claude refused the code (said on its screen, or ended
// right after it), Claude ended otherwise, or no sign-in could open. Empty while it runs with nothing wrong.
export type SignInCause = '' | 'timeout' | 'code' | 'claude' | 'open';

const CODE_REFUSED = /invalid (code|authorization)|code (has )?expired|invalid_grant/i;

export function signInCause(connection: Connection | null, pasted: boolean): SignInCause {
  if (!connection) return 'open';
  if (connection.state === 'timeout') return 'timeout';
  const said = `${connection.error}\n${connection.output}`;
  if (connection.state === 'running') return pasted && CODE_REFUSED.test(said) ? 'code' : '';
  if (connection.state === 'done') return '';
  return CODE_REFUSED.test(said) ? 'code' : 'claude';
}
