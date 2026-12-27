// omac — how a verb of the Settings view (POST /api/settings, /api/settings/job) is sent again when the page went away
// meanwhile (#1990): the page picks how (packages/cockpit/web/src/settings.ts), the server keeps the answer of a `keyed`
// one alone (packages/cockpit/core/api.ts). No import: the page bundles this file as the server runs it.
//
//   repeat  it reads, or doing it twice changes nothing more: sent again as it is, its answer never kept (a .env file, the
//           phone's secret topic)
//   keyed   it changes something: sent again with its key, which gets the first answer back
//   never   its answer is an access omac.db must not keep, and a second one would replace the first: the state is read again

export type Resend = 'repeat' | 'keyed' | 'never';

const REPEAT = new Set([
  'projects', 'settings', 'project-branches', 'project-owners', 'project-repos', 'project-export', 'project-env', 'project-env-read',
  'project-docs', 'project-doc-read', 'project-pickers', 'project-asana-search', 'project-gmail-labels', 'project-test-account', 'agents-env', 'prompts',
  'github-login-show', 'github-identity', 'pool-connect-show', 'pool-share-preview', 'doctor', 'idle', 'claude-permissions', 'share-devices',
  'phone-status', 'phone-on', 'phone-off',
]);
const KEYED = new Set([
  'project-save', 'project-remove', 'project-clone', 'project-create', 'project-repo-add', 'project-repo-create', 'project-companion',
  'project-import', 'project-env-write', 'project-env-from-example', 'project-resource-add', 'project-resource-remove', 'project-setting',
  'workspace-save', 'workspace-remove', 'config-set', 'config-unset', 'login-on', 'login-off', 'github-login', 'github-login-cancel',
  'github-switch', 'github-identity-set', 'agents-env-write', 'prompt-write', 'prompt-reset', 'skill-install', 'skill-uninstall', 'pool-connect', 'pool-reconnect',
  'pool-connect-cancel', 'pool-forget', 'pool-share', 'idle-free', 'idle-remove', 'phone-test', 'share-revoke', 'supervise-allow',
  'look', 'claude-permission-add', 'claude-permission-remove',
]);
// Named here so the test tells a verb nobody sorted from one left out on purpose.
export const NEVER_RESENT: ReadonlySet<string> = new Set(['share', 'share-new-token']);

export const settingResend = (verb: unknown): Resend => (typeof verb !== 'string' ? 'never' : REPEAT.has(verb) ? 'repeat' : KEYED.has(verb) ? 'keyed' : 'never');
