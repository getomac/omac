// Settings in five groups (#1765): each group a page of sections, each section a card of rows, every row the same form
// (its label and one-line help on the left, its control on the right). This file holds where each setting lives and the
// pure decisions the page draws from: which rows a search keeps, whether a value differs from its default, which page an
// old address opens. The rows' controls are drawn by SettingsRows.tsx; a row named by `widget` by its own component.
import { t } from './i18n.ts';

export type GroupId = 'toi' | 'comptes' | 'espaces' | 'agents' | 'systeme';

// A row's control. A toggle writes ON or OFF (unset when the value goes back to its default); FALLBACK is what omac does
// when the key is unset and the Core has no default to say.
export type Control =
  | { kind: 'select'; choices?: string[] }
  | { kind: 'toggle'; on: string; off: string }
  | { kind: 'seg'; choices: string[] }
  | { kind: 'number'; unit?: string; width?: number }
  | { kind: 'text'; mono?: boolean; width?: number }
  | { kind: 'model' }
  | { kind: 'replies' };

export type CatalogRow = {
  // A config.sh key the row writes, or WIDGET: a row drawn by its own component (a theme picker, a list, a button).
  key?: string;
  widget?: string;
  label: string;
  hint?: string;
  // More words the search finds it by.
  words?: string;
  control?: Control;
  // What omac does when the key is unset, when the Core's registry has no default (its effective value, said).
  fallback?: string;
  // The `omac prefs` field that says the effective default (the terminal found, the language).
  pref?: string;
  advanced?: boolean;
  // The other keys the row's widget writes, for the check that no setting is lost.
  keys?: string[];
  // Shown only while the config.sh key KEY is VALUE ('' when unset): a setting another one makes useless is not shown.
  shownWhen?: { key: string; value: string };
};

export type CatalogSection = {
  id: string;
  title: string;
  note?: string;
  // A body drawn by its own component under the section's rows (a list of credentials, of sources).
  body?: string;
  rows: CatalogRow[];
  // The keys its body writes, for the check that no setting is lost.
  keys?: string[];
  words?: string;
  order: number;
};

// A group's icon, a name of icons.tsx (not imported: the Core reads this catalog, the settings map, and has no JSX).
export type GroupIcon = 'you' | 'access' | 'spaces' | 'agents' | 'server';

export type CatalogGroup = { id: GroupId; title: string; note: string; icon: GroupIcon; sections: CatalogSection[] };

export const GROUP_IDS: GroupId[] = ['toi', 'comptes', 'espaces', 'agents', 'systeme'];

const ON01: Control = { kind: 'toggle', on: '1', off: '0' };
const ONOFF: Control = { kind: 'toggle', on: 'on', off: 'off' };
const num = (unit?: string, width?: number): Control => ({ kind: 'number', unit, width });
const text = (width?: number, mono?: boolean): Control => ({ kind: 'text', width, mono });
const MODEL: Control = { kind: 'model' };

export const settingsCatalog = (): CatalogGroup[] => [
  {
    id: 'toi', title: t('rg.toi'), note: t('rg.toi.note'), icon: 'you',
    sections: [
      { id: 'profil', title: t('rg.profil'), order: 10, rows: [
        { key: 'OMAC_USER_NAME', label: t('rg.user_name'), hint: t('rg.user_name.hint'), control: text(220) },
        { key: 'OMAC_LANG', label: t('rg.lang'), hint: t('rg.lang.hint'), control: { kind: 'select' }, pref: 'lang' },
      ] },
      { id: 'apparence', title: t('rg.apparence'), order: 20, rows: [
        { widget: 'theme', label: t('rg.theme'), words: 'indigo citron void tokyo night catppuccin gruvbox nord rosé pine latte' },
        { widget: 'fonts', label: t('rg.fonts'), hint: t('rg.fonts.hint') },
        { widget: 'avatar', label: t('rg.avatar'), hint: t('rg.avatar.hint') },
        { widget: 'chat-tools', label: t('rg.chat_tools'), hint: t('rg.chat_tools.hint') },
        { widget: 'chat-omac', label: t('rg.chat_omac'), hint: t('rg.chat_omac.hint') },
      ] },
      { id: 'ecoute', title: t('rg.ecoute'), note: t('rg.ecoute.note'), order: 25, words: 'voix lecture écouter voice listen read aloud phonon gradium hugging face tts', rows: [
        { widget: 'listen-voice', label: t('rg.listen_voice') },
        { widget: 'listen-rate', label: t('rg.listen_rate'), hint: t('rg.listen_rate.hint') },
        { widget: 'listen-phonon', label: t('rg.listen_phonon'), words: 'phonon gradium hugging face token jeton modèle' },
      ] },
      { id: 'notifications', title: t('rg.notifications'), note: t('rg.notifications.note'), order: 30, rows: [
        { key: 'OMAC_OS_NOTIFICATIONS', label: t('rg.os_notifications'), hint: t('rg.os_notifications.hint'), control: ON01, fallback: '1' },
        { widget: 'push', label: t('rg.push'), words: 'web push' },
        { widget: 'phone', label: t('rg.phone'), words: 'ntfy' },
        { widget: 'apns-key', label: t('rg.apns_key'), words: 'apns ios iphone app p8 apple' },
        { key: 'OMAC_NOTIFY_CARDS_ONLY', label: t('rg.notify_cards_only'), hint: t('rg.notify_cards_only.hint'), words: 'à traiter to do carte card déranger disturb sonner ring', control: ON01, fallback: '1' },
        { key: 'OMAC_NOTIFY_HUMAN', label: t('rg.notify_human'), hint: t('rg.notify_human.hint'), control: ON01, fallback: '0', shownWhen: { key: 'OMAC_NOTIFY_CARDS_ONLY', value: '0' } },
        { key: 'OMAC_NOTIFY_LIVE', label: t('rg.notify_live'), hint: t('rg.notify_live.hint'), control: ON01, fallback: '0' },
        { key: 'OMAC_NOTIFY_WEBHOOK', label: t('rg.notify_webhook'), hint: t('rg.notify_webhook.hint'), words: 'url n8n', control: { kind: 'text', mono: true, width: 280 }, advanced: true },
        { key: 'OMAC_NOTIFY_NTFY', label: t('rg.notify_ntfy'), hint: t('rg.notify_ntfy.hint'), control: { kind: 'text', mono: true, width: 280 }, advanced: true },
        { widget: 'notify-events', label: t('rg.notify_events'), hint: t('rg.notify_events.hint'), keys: ['OMAC_NOTIFY_EVENTS'], advanced: true, shownWhen: { key: 'OMAC_NOTIFY_CARDS_ONLY', value: '0' } },
      ] },
      { id: 'apps', title: t('rg.apps'), note: t('rg.apps.note'), order: 40, rows: [
        { key: 'OMAC_TERMINAL', label: t('rg.terminal'), control: { kind: 'select', choices: ['Ghostty', 'Alacritty', 'WezTerm', 'kitty', 'iTerm', 'Terminal'] }, pref: 'terminal' },
        { key: 'OMAC_TMUX_ATTACH', label: t('rg.tmux_attach'), control: ON01, fallback: '0' },
        { key: 'OMAC_BROWSER', label: t('rg.browser'), hint: t('rg.browser.hint'), control: { kind: 'select', choices: ['Google Chrome', 'Brave Browser', 'Arc', 'Firefox', 'Safari'] }, fallback: t('rg.browser.system') },
        { key: 'OMAC_BROWSER_PROFILE', label: t('rg.browser_profile'), control: text(200), advanced: true },
      ] },
    ],
  },
  {
    id: 'comptes', title: t('rg.comptes'), note: t('rg.comptes.note'), icon: 'access',
    sections: [
      { id: 'claude', title: t('rg.claude'), note: t('rg.claude.note'), body: 'claude-accounts', keys: ['OMAC_AGENT_POOL'], words: 'claude pool compte abonnement jeton worker session', order: 10, rows: [
        { widget: 'claude-token', label: t('rg.claude_token'), hint: t('rg.claude_token.hint'), words: 'oauth token setup-token', keys: ['CLAUDE_CODE_OAUTH_TOKEN'], advanced: true },
        { widget: 'api-key', label: t('rg.api_key'), hint: t('rg.api_key.hint'), words: 'api key anthropic', keys: ['ANTHROPIC_API_KEY'], advanced: true },
        { widget: 'agents-env', label: t('rg.agents_env'), hint: t('rg.agents_env.hint'), words: 'env bedrock aws_profile anthropic_base_url agents.env', advanced: true },
      ] },
      { id: 'github', title: 'GitHub', body: 'github', words: 'github gh compte', order: 20, rows: [] },
      { id: 'services', title: t('rg.services'), note: t('rg.services.note'), body: 'services', words: 'credential google gmail slack asana token oauth', order: 30, rows: [] },
      { id: 'secrets', title: t('rg.secrets'), note: t('rg.secrets.note'), body: 'secrets', words: 'secret clé key variable env environnement script routine n8n webhook', order: 35, rows: [] },
      { id: 'appareils', title: t('rg.appareils'), note: t('rg.appareils.note'), body: 'devices', words: 'appareil iphone ipad téléphone lien qr appairer', order: 40, rows: [
        { widget: 'revoke-all', label: t('rg.revoke_all'), hint: t('rg.revoke_all.hint'), advanced: true },
      ] },
    ],
  },
  {
    id: 'espaces', title: t('rg.espaces'), note: t('rg.espaces.note'), icon: 'spaces',
    sections: [
      { id: 'workspaces', title: t('rg.workspaces'), note: t('rg.workspaces.note'), body: 'workspaces', words: 'workspace claude github machine worker couleur', order: 10, rows: [] },
      { id: 'projets', title: t('rg.projets'), note: t('rg.projets.note'), words: 'projet dossier dépôt', order: 20, rows: [
        { key: 'OMAC_PROJECTS_DIR', label: t('rg.projects_dir'), hint: t('rg.projects_dir.hint'), control: text(260, true), pref: 'projects_dir', advanced: true },
        { key: 'OMAC_DEV_DIR', label: t('rg.dev_dir'), hint: t('rg.dev_dir.hint'), control: text(260, true), pref: 'dev_dir', advanced: true },
        { key: 'OMAC_BASE_BRANCH', label: t('rg.base_branch'), hint: t('rg.base_branch.hint'), control: text(160, true), fallback: 'main', advanced: true },
      ] },
      { id: 'sources', title: t('rg.sources'), note: t('rg.sources.note'), body: 'sources', words: 'gmail agenda calendar slack asana webhook n8n curseur', order: 30, rows: [] },
    ],
  },
  {
    id: 'agents', title: t('rg.agents'), note: t('rg.agents.note'), icon: 'agents',
    sections: [
      { id: 'modeles', title: t('rg.modeles'), note: t('rg.modeles.note'), order: 10, words: 'modèle model opus sonnet haiku', rows: [
        { key: 'OMAC_CLAUDE_CODE_MODEL', label: t('rg.code_model'), hint: t('rg.code_model.hint'), control: MODEL },
        { key: 'OMAC_CLAUDE_PLANNER_MODEL', label: t('rg.planner_model'), hint: t('rg.planner_model.hint'), control: MODEL },
        { key: 'OMAC_CLAUDE_CODER_MODEL', label: t('rg.coder_model'), control: MODEL },
        { key: 'OMAC_ORCHESTRATOR_MODEL', label: t('rg.orchestrator_model'), control: MODEL },
        { key: 'OMAC_CLAUDE_EFFORT', label: t('rg.effort'), hint: t('rg.effort.hint'), control: { kind: 'seg', choices: ['low', 'medium', 'high', 'xhigh', 'max'] } },
        { widget: 'agents-offered', label: t('rg.agents_offered'), hint: t('rg.agents_offered.hint'), words: 'cli', keys: ['OMAC_AGENTS_HIDDEN'] },
        { key: 'OMAC_CLAUDE_SUBAGENT_MODEL', label: t('rg.subagent_model'), control: MODEL, advanced: true },
        { key: 'OMAC_ORCHESTRATOR_SUBAGENT_MODEL', label: t('rg.orchestrator_subagent_model'), control: MODEL, advanced: true },
        { key: 'OMAC_COMPANION_READER_MODEL', label: t('rg.reader_model'), control: MODEL, advanced: true },
        { key: 'OMAC_COMPANION_TRIAGE_MODEL', label: t('rg.triage_model'), control: MODEL, advanced: true },
        { key: 'OMAC_ORCHESTRATOR_EFFORT', label: t('rg.orchestrator_effort'), control: { kind: 'select' }, fallback: 'high', advanced: true },
        { key: 'OMAC_QA_MODEL', label: t('rg.qa_model'), control: MODEL, advanced: true },
        { key: 'OMAC_PROPOSAL_MODEL', label: t('rg.proposal_model'), control: MODEL, advanced: true },
        { key: 'OMAC_ORCHESTRATOR', label: t('rg.orchestrator'), control: ON01, fallback: '1', advanced: true },
        { key: 'OMAC_ORCHESTRATOR_AGENT', label: t('rg.orchestrator_agent'), hint: t('rg.orchestrator_agent.hint'), control: text(160, true), advanced: true },
        { key: 'OMAC_AGENTS', label: t('rg.agents_order'), hint: t('rg.agents_order.hint'), control: text(200, true), advanced: true },
      ] },
      { id: 'permissions', title: t('rg.permissions'), note: t('rg.permissions.note'), order: 20, words: 'permission règle allow deny autoriser refuser', rows: [
        { key: 'OMAC_CLAUDE_PERMISSION_MODE', label: t('rg.permission_mode'), control: { kind: 'select' }, fallback: 'auto' },
        { widget: 'permissions-allow', label: t('rg.allowed') },
        { widget: 'permissions-deny', label: t('rg.denied') },
      ] },
      { id: 'computer-use', title: t('rg.computer_use'), note: t('rg.computer_use.note'), body: 'computer-use', words: 'computer use mac cua application souris clavier écran', order: 25, rows: [] },
      { id: 'merge', title: t('rg.merge'), order: 30, rows: [
        { key: 'OMAC_MERGE_METHOD', label: t('rg.merge_method'), control: { kind: 'seg', choices: ['merge', 'rebase', 'squash'] }, fallback: 'merge' },
        { key: 'OMAC_CI', label: t('rg.ci'), control: ONOFF },
        { key: 'OMAC_AUTO_FIX_CONFLICTS', label: t('rg.auto_fix_conflicts'), control: ON01, fallback: '1' },
        { key: 'OMAC_AUTO_FIX_CI', label: t('rg.auto_fix_ci'), control: ON01, fallback: '1' },
      ] },
      { id: 'rythme', title: t('rg.rythme'), note: t('rg.rythme.note'), order: 40, rows: [
        { key: 'OMAC_MAX_AGENTS', label: t('rg.max_agents'), control: num(undefined, 64) },
        { key: 'OMAC_NIGHT_TESTS', label: t('rg.night_tests'), hint: t('rg.night_tests.hint'), control: num(undefined, 72) },
        { key: 'OMAC_MORNING_RECAP', label: t('rg.morning_recap'), control: num(undefined, 72) },
        { key: 'OMAC_PLAN_WAIT_MINUTES', label: t('rg.plan_wait'), control: num('min', 64) },
        { key: 'OMAC_COMPANION_SLEEP_HOURS', label: t('rg.companion_sleep'), control: num('h', 64) },
      ] },
      { id: 'chat', title: t('rg.chat'), order: 50, rows: [
        { key: 'OMAC_TASK_BRIEF', label: t('rg.task_brief'), control: { kind: 'seg', choices: ['long', 'short'] } },
        { key: 'OMAC_CONCISE_CHAT', label: t('rg.concise_chat'), control: ONOFF },
        { key: 'OMAC_CHECKPOINTS', label: t('rg.checkpoints'), control: ONOFF },
        { key: 'OMAC_REPORT_GATE', label: t('rg.report_gate'), hint: t('rg.report_gate.hint'), control: ONOFF },
        { key: 'OMAC_QUICK_REPLIES', label: t('rg.quick_replies'), hint: t('rg.quick_replies.hint'), control: { kind: 'replies' } },
      ] },
      { id: 'usage', title: t('rg.usage'), order: 60, rows: [
        { key: 'OMAC_USAGE_WARN', label: t('rg.usage_warn'), hint: t('rg.usage_warn.hint'), control: num('%', 64) },
        { key: 'OMAC_USAGE_STOP', label: t('rg.usage_stop'), hint: t('rg.usage_stop.hint'), control: num('%', 64) },
        { key: 'OMAC_AUTOPILOT_REVIEW_TRIES', label: t('rg.review_tries'), control: num(undefined, 64), fallback: '2', advanced: true },
        { key: 'OMAC_AUTOPILOT_HOLD', label: t('rg.autopilot_hold'), control: text(200), advanced: true },
        { key: 'OMAC_TRIAGE_CONFIDENCE', label: t('rg.triage_confidence'), control: num(undefined, 64), advanced: true },
        { key: 'OMAC_TRIAGE_HANDOFF_HOURS', label: t('rg.triage_handoff_hours'), control: num('h', 64), fallback: '4', advanced: true },
        { key: 'OMAC_FOLDER_GIT_MAX_MB', label: t('rg.folder_git_max'), control: num('Mo', 64), advanced: true },
        { key: 'OMAC_DRAFT_CMD', label: t('rg.draft_cmd'), control: text(200), advanced: true },
        { key: 'OMAC_WORKERS', label: t('rg.workers'), control: { kind: 'toggle', on: 'on', off: '' }, advanced: true },
        { key: 'OMAC_VPS_LABEL', label: t('rg.vps_label'), hint: t('rg.vps_label.hint'), control: num(undefined, 72), advanced: true },
        { key: 'OMAC_SUPERVISOR', label: t('rg.supervisor'), control: ONOFF, advanced: true },
        { key: 'OMAC_MAX_STACKS', label: t('rg.max_stacks'), control: num(undefined, 64), advanced: true },
        { key: 'OMAC_STACK_MEMORY', label: t('rg.stack_memory'), control: num(undefined, 72), advanced: true },
        { key: 'OMAC_PORT_RANGE', label: t('rg.port_range'), control: num(undefined, 110), advanced: true },
        { widget: 'prompts', label: t('rg.prompts'), hint: 'omac prompts', words: 'prompt issue review', advanced: true },
      ] },
    ],
  },
  {
    id: 'systeme', title: t('rg.systeme'), note: t('rg.systeme.note'), icon: 'server',
    sections: [
      { id: 'serveur', title: t('rg.serveur'), order: 10, words: 'omac serve', rows: [
        { key: 'OMAC_SERVE_PUBLIC_URL', label: t('rg.public_url'), control: text(320, true), fallback: t('rg.none_f') },
        { key: 'OMAC_FRONT_HOST', label: t('rg.front_host'), control: { kind: 'seg', choices: ['', 'tailscale'] } },
        { key: 'OMAC_UPDATE_CHECK', label: t('rg.update_check'), control: num('min', 64), fallback: '15' },
        { key: 'OMAC_SERVE_HOST', label: t('rg.serve_host'), control: text(140, true), fallback: '127.0.0.1', advanced: true },
        { key: 'OMAC_SERVE_PORT', label: t('rg.serve_port'), control: num(undefined, 72), fallback: '7685', advanced: true },
      ] },
      { id: 'poste', title: t('rg.poste'), order: 20, rows: [
        { widget: 'login', label: t('rg.login') },
        { key: 'OMAC_RESTORE', label: t('rg.restore'), control: ON01 },
        { widget: 'skill', label: t('rg.skill'), words: 'skill' },
      ] },
      { id: 'dimensionnement', title: t('rg.dimensionnement'), note: t('rg.dimensionnement.note'), body: 'sizing', words: 'cpu mémoire swap charge vcpu', order: 30, rows: [] },
      { id: 'maintenance', title: t('rg.maintenance'), order: 40, rows: [
        { widget: 'doctor', label: t('rg.doctor'), words: 'omac doctor' },
        { widget: 'disk', label: t('rg.disk'), words: 'omac running --idle worktree' },
        { widget: 'agent-updates', label: t('rg.agent_updates'), words: 'cli mise à jour' },
      ] },
    ],
  },
];

// A section the product adds to a group (a registered settings tab with a place, extend.tsx): its body joins the
// group's section of the same id, or comes in as a section of its own, in ORDER.
export type PlacedSection = { group: string; id: string; tab: string; title: string; note?: string; order: number; words?: string };

export function withPlaced(groups: CatalogGroup[], placed: PlacedSection[]): CatalogGroup[] {
  return groups.map((group) => {
    const mine = placed.filter((one) => one.group === group.id);
    if (!mine.length) return group;
    const sections = group.sections.map((section) => {
      const joined = mine.find((one) => one.id === section.id);
      return joined ? { ...section, body: section.body ?? `tab:${joined.tab}`, words: [section.words, joined.words].filter(Boolean).join(' ') } : section;
    });
    for (const one of mine) {
      if (sections.some((section) => section.id === one.id)) continue;
      sections.push({ id: one.id, title: one.title, note: one.note, order: one.order, words: one.words, body: `tab:${one.tab}`, rows: [] });
    }
    return { ...group, sections: sections.sort((left, right) => left.order - right.order) };
  });
}

// Every key a row writes, its widget's included.
export const catalogKeys = (groups: CatalogGroup[]): string[] =>
  groups.flatMap((group) => group.sections.flatMap((section) => [...(section.keys ?? []), ...section.rows.flatMap((row) => [...(row.key ? [row.key] : []), ...(row.keys ?? [])])]));

// ── Modified or default ─────────────────────────────────────────────────────

const ON_WORDS = ['1', 'on', 'yes', 'true'];

// What a row's value means: the value in force (VALUE, else its default), whether it differs from the default (the blue
// dot and Restore), and the default to say. A toggle compares what both mean: 0 set over an unset default « off » is no
// change. An empty value is never a change.
export function rowState(control: Control | undefined, value: string, fallback: string): { modified: boolean; effective: string; fallback: string } {
  const effective = value || fallback;
  if (!value) return { modified: false, effective, fallback };
  if (control?.kind === 'toggle') return { modified: ON_WORDS.includes(value) !== ON_WORDS.includes(fallback), effective, fallback };
  return { modified: value !== fallback, effective, fallback };
}

export const toggleOn = (value: string) => ON_WORDS.includes(value);

// What a toggle writes when switched to ON: nothing (unset) when that is already its default, so the row goes back to
// « default » rather than holding a copy of it.
export function toggleWrite(control: Extract<Control, { kind: 'toggle' }>, on: boolean, fallback: string): string {
  if (on === toggleOn(fallback)) return '';
  return on ? control.on : control.off;
}

// ── Search ──────────────────────────────────────────────────────────────────

// Lower case without accents: « modele » finds « Modèle ».
export const folded = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const rowText = (row: CatalogRow) => folded([row.label, row.hint, row.words, row.key].filter(Boolean).join(' '));

export type SectionHits = { id: string; rows: number[]; body: boolean; advanced: boolean };
export type GroupHits = { id: GroupId; count: number; sections: SectionHits[] };
export type SearchResult = { query: string; total: number; groups: GroupHits[] };

// The rows QUERY finds, group by group: a row by its label, help, words or key; every row of a section by the section's
// title; a section's body (a list) by its title or words, counted as one. A group with none is left out; ADVANCED says
// the section's « Advanced » has a hit and opens.
export function searchCatalog(groups: CatalogGroup[], query: string): SearchResult {
  const wanted = folded(query.trim());
  const result: SearchResult = { query: wanted, total: 0, groups: [] };
  if (!wanted) return result;
  for (const group of groups) {
    const sections: SectionHits[] = [];
    let count = 0;
    for (const section of group.sections) {
      const whole = folded(section.title).includes(wanted);
      const rows = section.rows.flatMap((row, at) => (whole || rowText(row).includes(wanted) ? [at] : []));
      const body = !!section.body && (whole || folded(section.words ?? '').includes(wanted) || folded(section.note ?? '').includes(wanted));
      if (!rows.length && !body) continue;
      sections.push({ id: section.id, rows, body, advanced: rows.some((at) => section.rows[at].advanced) });
      count += rows.length + (body ? 1 : 0);
    }
    if (count) result.groups.push({ id: group.id, count, sections });
    result.total += count;
  }
  return result;
}

// ── Addresses ───────────────────────────────────────────────────────────────

// The page an address opens: a group, a section of a group (the old tabs and pages: credentials, sources, agents…), or
// a page out of the groups (routines, watches, prompts). Anything else opens « Toi ».
const OLD_PAGES: Record<string, [GroupId, string]> = {
  general: ['toi', 'profil'], omac: ['toi', 'profil'], appearance: ['toi', 'apparence'], notifications: ['toi', 'notifications'],
  accounts: ['comptes', 'github'], credentials: ['comptes', 'services'], share: ['comptes', 'appareils'],
  workspaces: ['espaces', 'workspaces'], 'workspaces-new': ['espaces', 'workspaces'], projects: ['espaces', 'projets'], sources: ['espaces', 'sources'], metiers: ['espaces', 'metiers'],
  workflow: ['agents', 'merge'], server: ['systeme', 'serveur'], maintenance: ['systeme', 'maintenance'], checks: ['systeme', 'maintenance'], disk: ['systeme', 'maintenance'],
};

export const OUTSIDE_PAGES = ['routines', 'watches', 'prompts'];

// Whether ID is an address of the Settings' pages (a group, a section, an old tab, a page out of the groups).
export const isSettingsAddress = (id: string, groups: CatalogGroup[] = []): boolean =>
  OUTSIDE_PAGES.includes(id) || (GROUP_IDS as string[]).includes(id) || Object.prototype.hasOwnProperty.call(OLD_PAGES, id) || (GROUP_IDS as string[]).includes(id.split('-')[0])
  || groups.some((group) => group.sections.some((section) => section.id === id));

// A row's part of its address, stable across languages: its widget, else its key without OMAC_, in lower case with dashes.
export const rowId = (row: CatalogRow): string => row.widget ?? (row.key ?? '').replace(/^OMAC_/, '').toLowerCase().replace(/_/g, '-');

// A row's whole address (the item of /settings?item=omac:…), or its section's when ROW is not given.
export const settingsAddress = (group: string, section: string, row = '') => [group, section, row].filter(Boolean).join('-');

// ROW is set when the address names one of the section's rows.
export type SettingsPlace = { group: GroupId; section: string; row: string } | { page: string };

// GROUP-SECTION-ROW read against the catalog (ids hold dashes: computer-use, listen-voice): the longest section id that
// starts the rest, then the row; an unknown row opens its section, an unknown section its group.
export function settingsPlace(id: string, groups: CatalogGroup[] = settingsCatalog()): SettingsPlace {
  if (OUTSIDE_PAGES.includes(id)) return { page: id };
  if ((GROUP_IDS as string[]).includes(id)) return { group: id as GroupId, section: '', row: '' };
  const group = id.split('-')[0] as GroupId;
  if ((GROUP_IDS as string[]).includes(group)) {
    const rest = id.slice(group.length + 1);
    const sections = groups.find((one) => one.id === group)?.sections ?? [];
    const section = sections.filter((one) => rest === one.id || rest.startsWith(`${one.id}-`)).sort((left, right) => right.id.length - left.id.length)[0];
    if (!section) return { group, section: '', row: '' };
    const row = rest.slice(section.id.length + 1);
    return { group, section: section.id, row: section.rows.some((one) => rowId(one) === row) ? row : '' };
  }
  if (Object.prototype.hasOwnProperty.call(OLD_PAGES, id)) return { group: OLD_PAGES[id][0], section: OLD_PAGES[id][1], row: '' };
  for (const known of groups) if (known.sections.some((one) => one.id === id)) return { group: known.id, section: id, row: '' };
  return { group: 'toi', section: '', row: '' };
}
