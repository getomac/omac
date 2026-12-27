// The settings rows that are not one config.sh key (#1765), each in the one row form: the look kept in this browser and
// in omac.db, the notifications' channels, the keys kept in the keychain, the permissions, the start and the upkeep.
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { api, toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { domains } from './data.ts';
import { language, t, tn } from './i18n.ts';
import { sizeOfKb } from './sizes.ts';
import { AVATAR_STYLES, FONT_SETS, THEMES, lookChoice, setLook } from './look.ts';
import { pendingAgents } from './panels.ts';
import { type AppLiveStatus, type AppPushStatus, AppLiveView, AppPushView, ApnsKeyView } from './AppPushRows.tsx';
import { type AppLive, type AppPush, appLiveState, appPushState, disableAppLive, disableAppPush, enableAppLive, enableAppPush, inApp } from './nativePush.ts';
import { secretCall, secretPrompt } from './Secret.tsx';
import { ServiceLogo } from './ServiceLogo.tsx';
import { askSetting, loadSettings, reloadSettings, settingCall } from './settings.ts';
import type { CatalogRow } from './settingsCatalog.ts';
import { Toggle } from './Lines.tsx';
import { Chips, Row, Seg, Select, pulseSaved, useSetting, writeKey } from './SettingsRows.tsx';
import { DoctorOutput, DiskBody } from './SettingsMore.tsx';
import { keyedRows, tsvRows, useSettingsData } from './SettingsParts.tsx';
import { notifyEvents } from './settingsTables.ts';
import { useSelector } from './store.ts';
import { enableWebPush, pushRegistration, pushSupported } from './webPush.ts';
import { AgentRow } from './Top.tsx';
import { ListenPhononRow, ListenRateRow, ListenVoiceRow } from './listen/ListenSettings.tsx';
import { selectItem } from './ui.ts';
import { createStore } from './store.ts';

type Widget = (props: { row: CatalogRow }) => ReactNode;

// ── Look ────────────────────────────────────────────────────────────────────

// Each theme's ground and accent, drawn in its swatch.
const SWATCHES: Record<string, [string, string]> = {
  void: ['#191a1e', '#b3c2ff'], 'tokyo-night': ['#1a1b26', '#7aa2f7'], catppuccin: ['#1e1e2e', '#cba6f7'], gruvbox: ['#282828', '#fabd2f'],
  nord: ['#2e3440', '#88c0d0'], 'rose-pine': ['#191724', '#ebbcba'], 'indigo-light': ['#ffffff', '#4752cf'], latte: ['#eff1f5', '#8839ef'],
};
const THEME_NAMES: Record<string, string> = { void: 'Indigo Citron', 'tokyo-night': 'Tokyo Night', catppuccin: 'Catppuccin', gruvbox: 'Gruvbox', nord: 'Nord', 'rose-pine': 'Rosé Pine', latte: 'Latte' };
const themeName = (id: string) => THEME_NAMES[id] ?? t('theme.indigo_light');
// Each set of fonts as its two names: the text's, then the data's and the code's.
const FONT_NAMES: Record<string, string> = {
  hanken: 'Hanken Grotesk · JetBrains Mono', sans: 'Satoshi · JetBrains Mono', inter: 'Inter · JetBrains Mono', schibsted: 'Schibsted Grotesk · JetBrains Mono', atkinson: 'Atkinson Hyperlegible',
  plex: 'IBM Plex Sans · IBM Plex Mono', onest: 'Onest · Geist Mono', martian: 'Martian Mono · JetBrains Mono', code: 'JetBrains Mono', grotesk: 'Space Grotesk · Inter',
};
const fontName = (id: string) => FONT_NAMES[id] ?? t('font.system');

// A look picked: shown at once, kept in omac.db, back to BEFORE when it was not kept.
function useLook(key: string, choices: string[]) {
  const [value, setValue] = useState(() => lookChoice(key, choices));
  const pick = async (next: string) => {
    const before = value;
    setValue(next);
    setLook(key, next);
    if (await settingCall('look', [key, next])) return pulseSaved();
    setValue(before);
    setLook(key, before);
  };
  return [value, pick] as const;
}

const ThemeRow: Widget = ({ row }) => {
  const [theme, pick] = useLook('omac.theme', THEMES);
  return (
    <Row stack label={row.label} hint={row.hint} modified={theme !== THEMES[0]} reset={() => void pick(THEMES[0])} resetTo={themeName(THEMES[0])}>
      <div className="rg-themes" role="radiogroup" aria-label={row.label}>
        {THEMES.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={id === theme} className={`rg-theme${id === theme ? ' on' : ''}`} style={{ '--bg': SWATCHES[id][0], '--ac': SWATCHES[id][1] } as React.CSSProperties} onClick={() => void pick(id)}>
            <span className="rg-sw" />{themeName(id)}
          </button>
        ))}
      </div>
    </Row>
  );
};

const FontsRow: Widget = ({ row }) => {
  const [fonts, pick] = useLook('omac.fonts', FONT_SETS);
  const options = FONT_SETS.map((id): [string, string] => [id, fontName(id)]);
  return (
    <Row label={row.label} hint={row.hint} modified={fonts !== FONT_SETS[0]} reset={() => void pick(FONT_SETS[0])} resetTo={fontName(FONT_SETS[0])}>
      <Select value={fonts} options={options} label={row.label} shown={fontName(fonts)} onPick={(id) => void pick(id)} />
    </Row>
  );
};

const AvatarRow: Widget = ({ row }) => {
  const [style, pick] = useLook('omac.avatar', AVATAR_STYLES);
  return (
    <Row label={row.label} hint={row.hint} modified={style !== AVATAR_STYLES[0]} reset={() => void pick(AVATAR_STYLES[0])} resetTo={t('look.avatar.initial')}>
      <Seg value={style} label={row.label} choices={[['initial', t('look.avatar.initial')], ['planet', t('look.avatar.planet')]]} onPick={(id) => void pick(id)} />
    </Row>
  );
};

const hiding = (key: string): Widget => ({ row }) => {
  const [value, pick] = useLook(key, ['shown', 'hidden']);
  const on = value === 'hidden';
  return (
    <Row label={row.label} hint={row.hint} modified={on} reset={() => void pick('shown')} resetTo={t('rg.off')}>
      <Toggle on={on} label={row.label} onChange={(next) => void pick(next ? 'hidden' : 'shown')} />
    </Row>
  );
};

// ── Notifications ───────────────────────────────────────────────────────────

// omac notify --phone-status, read once for the two rows that show it.
const phoneStatus = createStore<{ rows: Record<string, string> | null }>({ rows: null });
const loadPhoneStatus = async () => {
  const result = await settingCall('phone-status');
  phoneStatus.set({ rows: result ? keyedRows(result.output) : {} });
};
function usePhoneStatus() {
  const rows = useSelector(phoneStatus, (state) => state.rows);
  useEffect(() => {
    if (rows === null) void loadPhoneStatus();
  }, [rows]);
  return rows;
}

async function sendTest(said: string) {
  if (await settingCall('phone-test')) toast(said);
  void loadPhoneStatus();
}

// In the iOS app (APNs, nativePush.ts): this iPhone's switch, a test; the PWA on it keeps quiet while the app rings.
const AppPushRow: Widget = ({ row }) => {
  const status = usePhoneStatus();
  const [app, setApp] = useState<AppPush | null>(null);
  const draw = useCallback(async () => setApp(await appPushState().catch(() => null)), []);
  useEffect(() => void draw(), [draw]);
  const on = async () => {
    try {
      const done = await enableAppPush();
      if (done.ok) pulseSaved();
      else toast(done.denied ? t('push.denied_app') : done.output || t('push.not_kept'), true);
    } catch (error) {
      if ((error as Error).message !== 'token') toast(t('push.error', { error: (error as Error).message }), true);
    }
    await draw();
    void loadPhoneStatus();
  };
  const off = async () => {
    try {
      if (app?.token) await disableAppPush(app.token);
      pulseSaved();
    } catch (error) {
      if ((error as Error).message !== 'token') toast(t('push.error', { error: (error as Error).message }), true);
    }
    await draw();
    void loadPhoneStatus();
  };
  const shown: AppPushStatus | null = !app || !status ? null
    : app.permission === 'denied' ? 'denied'
    : !status.apns_key ? 'no-key'
    : app.permission === 'granted' && app.registered ? 'on' : 'off';
  return (
    <>
      <AppPushView label={t('rg.push.app')} status={shown} failing={status?.failing_apns} onTest={() => void sendTest(t('push.test_sent'))} onOn={() => void on()} onOff={() => void off()} />
      {shown === 'on' && app?.token ? <AppLiveRow token={app.token} /> : null}
    </>
  );
};

// Its live activities (#1834, apnsLive.ts): this iPhone shows an agent at work on the lock screen and in the Dynamic
// Island, and its PWA's live line keeps quiet.
function AppLiveRow({ token }: { token: string }) {
  const [live, setLive] = useState<AppLive | null>(null);
  const draw = useCallback(async () => setLive(await appLiveState().catch(() => null)), []);
  useEffect(() => void draw(), [draw]);
  const turn = async (on: boolean) => {
    try {
      if (on) {
        const done = await enableAppLive(token);
        if (done.ok) pulseSaved();
        else toast(done.denied ? t('rg.push.app.live.denied') : done.unsupported ? t('rg.push.app.live.unsupported') : done.output || t('push.not_kept'), true);
      } else {
        await disableAppLive(token);
        pulseSaved();
      }
    } catch (error) {
      if ((error as Error).message !== 'token') toast(t('push.error', { error: (error as Error).message }), true);
    }
    await draw();
  };
  const status: AppLiveStatus | null = !live ? null : !live.supported ? 'unsupported' : !live.allowed ? 'denied' : live.on ? 'on' : 'off';
  return <AppLiveView status={status} onOn={() => void turn(true)} onOff={() => void turn(false)} />;
}

// The team's APNs key the Core sends to the iOS app with (apns.ts): its Key ID once kept, the .p8 never shown again.
const ApnsKeyRow: Widget = ({ row }) => {
  const status = usePhoneStatus();
  const keyId = status?.apns_key || '';
  const devices = Number(status?.apns || 0);
  const set = async () => {
    const done = await secretPrompt({
      title: t('apns.title'), label: t('apns.key'), text: t('apns.text'), action: t('agents.keep'),
      fields: [{ label: t('apns.key_id'), placeholder: 'ABC123DEFG', pattern: /^[A-Z0-9]{10}$/ }, { label: t('apns.team_id'), placeholder: 'TEAM456XYZ', pattern: /^[A-Z0-9]{10}$/ }],
      set: (value, _name, [id, team]) => secretCall('apns-key', [id.toUpperCase(), team.toUpperCase()], value.trim()),
    });
    if (!done) return;
    await loadPhoneStatus();
    pulseSaved();
  };
  return <ApnsKeyView label={row.label} keyId={keyId} devices={devices} onSet={() => void set()} />;
};

// In the cockpit (Web Push): how many devices are subscribed, this one's switch, a test.
const PushRow: Widget = (props) => (inApp() ? <AppPushRow {...props} /> : <WebPushRow {...props} />);
const WebPushRow: Widget = ({ row }) => {
  const status = usePhoneStatus();
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const draw = useCallback(async () => {
    let known: PushSubscription | null = null;
    if (pushSupported() && Notification.permission === 'granted') {
      try {
        known = await (await pushRegistration()).pushManager.getSubscription();
        if (known) await api('/api/push/subscribe', known.toJSON());
      } catch {}
    }
    setSubscription(known);
  }, []);
  useEffect(() => void draw(), [draw]);
  const on = async () => {
    const why = await enableWebPush();
    if (why) toast(why, true);
    else pulseSaved();
    await draw();
    void loadPhoneStatus();
  };
  const off = async () => {
    try {
      const known = await (await pushRegistration()).pushManager.getSubscription();
      if (known) {
        await api('/api/push/unsubscribe', { endpoint: known.endpoint });
        await known.unsubscribe();
      }
      pulseSaved();
    } catch (error) {
      if ((error as Error).message !== 'token') toast(t('push.error', { error: (error as Error).message }), true);
    }
    await draw();
    void loadPhoneStatus();
  };
  const devices = Number(status?.webpush || 0);
  const hint = !pushSupported() ? t('rg.push.unsupported') : devices ? t('rg.push.hint', { devices: devices === 1 ? t('rg.push.devices.one', { n: devices }) : t('rg.push.devices.other', { n: devices }) }) : t('rg.push.none');
  return (
    <Row label={row.label} hint={status?.failing_webpush ? <span className="bad">{t('push.failing', { error: status.failing_webpush })}</span> : hint}>
      {devices ? <button type="button" className="ghost sm" onClick={() => void sendTest(t('push.test_sent'))}>{t('rg.send_test')}</button> : null}
      {pushSupported() ? (subscription ? <button type="button" className="ghost sm" onClick={() => void off()}>{t('rg.turn_off')}</button> : <button type="button" className="ghost sm" onClick={() => void on()}>{t('rg.turn_on')}</button>) : null}
    </Row>
  );
};

// On the phone (ntfy): its topic, a test, its switch; turned on, the QR and the steps to follow under the row.
const PhoneRow: Widget = ({ row }) => {
  const status = usePhoneStatus();
  const [steps, setSteps] = useState(false);
  if (!status) return <Row label={row.label} hint="…" />;
  const turnOn = async () => {
    if (!(await settingCall('phone-on'))) return;
    await loadPhoneStatus();
    reloadSettings();
    setSteps(true);
    pulseSaved();
  };
  const turnOff = async () => {
    if (!(await confirmed(t('phone.off_confirm'), t('phone.turn_off'), t('phone.off_why')))) return;
    if (!(await settingCall('phone-off'))) return;
    await loadPhoneStatus();
    reloadSettings();
    pulseSaved();
  };
  const short = status.ntfy ? status.ntfy.replace(/^https?:\/\//, '').replace(/^(.{0,18}).*$/, (whole, head) => (whole.length > 18 ? `${head}…` : whole)) : '';
  const hint = status.failing_ntfy ? <span className="bad">{t('phone.failing_ntfy', { error: status.failing_ntfy })}</span>
    : status.ntfy ? <><span className="mono">{short}</span> · {t('rg.phone.topic')}</> : t('rg.phone.off');
  return (
    <>
      <Row label={row.label} hint={hint}>
        {status.ntfy ? (
          <>
            <button type="button" className="ghost sm" onClick={() => setSteps(!steps)}>QR</button>
            <button type="button" className="ghost sm" onClick={() => void sendTest(t('phone.test_sent'))}>{t('rg.send_test')}</button>
            <button type="button" className="ghost sm" onClick={() => void turnOff()}>{t('rg.turn_off')}</button>
          </>
        ) : <button type="button" className="ghost sm" onClick={() => void turnOn()}>{t('rg.turn_on')}</button>}
      </Row>
      {steps && status.ntfy ? (
        <div className="rg-row rg-unfold">
          <div className="phone-setup">
            {status.qr ? <img className="qr" alt={t('phone.qr_alt')} src={`data:image/svg+xml;base64,${status.qr}`} /> : null}
            <ol className="phone-steps">
              <li>{t('phone.step_install')}</li>
              <li>{status.qr ? t('phone.step_scan') : t('phone.step_open')} <a href={status.ntfy} target="_blank" rel="noopener noreferrer">{status.ntfy}</a>{t('phone.step_link_after')}</li>
              <li>{status.ntfy.startsWith('https://ntfy.sh/') ? t('phone.step_subscribe') : t('phone.step_subscribe_server', { server: status.ntfy.replace(/\/[^/]*$/, '') })}<input readOnly className="phone-topic" value={status.topic || ''} onFocus={(event) => event.target.select()} /></li>
              <li>{t('phone.step_test')}</li>
            </ol>
          </div>
        </div>
      ) : null}
    </>
  );
};

// The events that ring the phone, each a chip that turns on or off; all of them when none is chosen.
const NotifyEventsRow: Widget = ({ row }) => {
  const value = useSetting('OMAC_NOTIFY_EVENTS');
  const human = useSetting('OMAC_NOTIFY_HUMAN') === '1';
  const events = notifyEvents();
  const chosen = value ? value.split(' ') : events.map(([event]) => event);
  const toggle = (event: string) => {
    const next = events.map(([known]) => known).filter((known) => (known === event ? !chosen.includes(known) : chosen.includes(known)));
    if (!next.length) return toast(t('settings.notify.keep_one'), true);
    void writeKey('OMAC_NOTIFY_EVENTS', next.length === events.length ? '' : next.join(' '));
  };
  return (
    <Row label={row.label} hint={row.hint} modified={!!value} reset={() => void writeKey('OMAC_NOTIFY_EVENTS', '')} stack>
      <div className="rg-chips">
        {events.map(([event, label, hint]) => (
          <button key={event} type="button" title={hint} disabled={human} aria-pressed={chosen.includes(event)} className={`chip rg-pick${chosen.includes(event) ? ' on' : ''}`} onClick={() => toggle(event)}>{label}</button>
        ))}
      </div>
    </Row>
  );
};

// ── Keys ────────────────────────────────────────────────────────────────────

const keyRow = (keyName: string, label: string, title: () => string, text: () => string): Widget => ({ row }) => {
  const data = useSettingsData();
  const kept = !!data?.keys?.[keyName];
  const set = async () => {
    const done = await secretPrompt({ title: title(), label: keyName, action: t('agents.keep'), text: text(), set: (value) => secretCall('provider-key', [keyName], value.trim()) });
    if (!done) return;
    await loadSettings();
    pulseSaved();
  };
  const forget = async () => {
    if (!(await confirmed(t('agents.forget_confirm', { label }), t('agents.forget')))) return;
    const done = await secretCall('provider-key', [keyName], '').catch(() => null);
    if (!done?.ok) return toast(done?.output || t('agents.not_forgotten'), true);
    await loadSettings();
    pulseSaved();
  };
  return (
    <Row label={row.label} hint={keyName === 'CLAUDE_CODE_OAUTH_TOKEN' ? <><span className="mono">claude setup-token</span>{row.hint?.replace(/^claude setup-token/, '')}</> : row.hint}>
      {kept ? <button type="button" className="ghost sm rg-danger" onClick={() => void forget()}>{t('agents.forget')}</button> : null}
      <button type="button" className="ghost sm" onClick={() => void set()}>{kept ? t('rg.replace') : t('rg.set')}</button>
    </Row>
  );
};

const AgentsEnvRow: Widget = ({ row }) => {
  const [text, setText] = useState<string | null>(null);
  const open = async () => {
    if (text !== null) return setText(null);
    const read = await settingCall('agents-env');
    if (read) setText(String(read.output));
  };
  const save = async () => {
    if (text === null || !(await settingCall('agents-env-write', [], text))) return;
    const read = await settingCall('agents-env');
    if (!read) return;
    setText(String(read.output));
    if (String(read.output).trim() === text.trim()) pulseSaved();
    else toast(t('save.not_saved', { reason: t('save.kept', { value: String(read.output).trim() || t('save.empty') }) }), true);
  };
  return (
    <>
      <Row label={row.label} hint={<><span className="mono">agents.env</span>{row.hint?.replace(/^agents\.env/, '')}</>}>
        <button type="button" className="ghost sm" onClick={() => void open()}>{text === null ? t('rg.edit') : t('rg.hide')}</button>
      </Row>
      {text !== null ? (
        <div className="rg-row rg-unfold">
          <textarea className="env-text rg-area" rows={5} spellCheck={false} autoCapitalize="off" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} />
          <button type="button" className="secondary sm" onClick={() => void save()}>{t('rg.save')}</button>
        </div>
      ) : null}
    </>
  );
};

// ── Devices ─────────────────────────────────────────────────────────────────

const RevokeAllRow: Widget = ({ row }) => {
  const revokeAll = async () => {
    if (!(await confirmed(t('share.revoke_all_confirm'), t('share.revoke_all'), t('share.revoke_all_why')))) return;
    const result = await settingCall('share-new-token');
    if (!result?.token) return;
    try {
      localStorage.setItem('omac.token', result.token);
    } catch {}
    history.replaceState(null, '', `${location.pathname}${location.search}#token=${result.token}`);
    location.reload();
  };
  return (
    <Row label={row.label} hint={row.hint}>
      <button type="button" className="ghost sm rg-danger" onClick={() => void revokeAll()}>{t('rg.revoke_all')}</button>
    </Row>
  );
};

// ── Agents ──────────────────────────────────────────────────────────────────

// The agents installed, offered in their order: a chip each, a click hides or offers it.
const AgentsOfferedRow: Widget = ({ row }) => {
  const data = useSettingsData();
  const agents: { name: string; installed: boolean; hidden: boolean }[] = (data?.agents ?? []).filter((agent: { installed: boolean }) => agent.installed);
  const toggle = (name: string, hidden: boolean) => {
    const next = new Set(agents.filter((agent) => agent.hidden).map((agent) => agent.name));
    if (hidden) next.delete(name);
    else next.add(name);
    void writeKey('OMAC_AGENTS_HIDDEN', [...next].join(' '));
  };
  return (
    <Row label={row.label} hint={row.hint}>
      <div className="rg-chips">
        {agents.map((agent) => (
          <button key={agent.name} type="button" className={`chip rg-pick${agent.hidden ? '' : ' on'}`} aria-pressed={!agent.hidden} title={agent.hidden ? t('rg.agents_offered.hidden', { name: agent.name }) : t('rg.agents_offered.shown', { name: agent.name })} onClick={() => toggle(agent.name, agent.hidden)}>
            {agent.name === 'claude' ? <span className="prov"><ServiceLogo service="claude" size={13} /></span> : null} {agent.name}
          </button>
        ))}
      </div>
    </Row>
  );
};

type SharedPermissions = { exists: boolean; allow: string[]; deny: string[]; shared: string };
const permissions = createStore<{ data: SharedPermissions | null; asked: boolean }>({ data: null, asked: false });
async function loadPermissions() {
  permissions.set({ asked: true });
  try {
    const answer = await askSetting('claude-permissions');
    if (answer.ok) permissions.set({ data: answer });
  } catch {}
}
async function changePermission(verb: string, list: 'allow' | 'deny', rule: string): Promise<boolean> {
  try {
    const answer = await askSetting(verb, [list, rule]);
    if (!answer.ok) {
      toast(answer.output || t('save.failed'), true);
      return false;
    }
    permissions.set({ data: answer });
    pulseSaved();
    return true;
  } catch (error) {
    toast((error as Error).message, true);
    return false;
  }
}

const permissionRow = (list: 'allow' | 'deny'): Widget => ({ row }) => {
  const { data, asked } = useSelector(permissions, (state) => state);
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!asked) void loadPermissions();
  }, [asked]);
  if (!data) return <Row label={row.label} />;
  if (!data.exists) {
    if (list === 'deny') return null;
    return (
      <Row label={row.label} hint={t('rg.permissions.missing', { shared: data.shared })}>
        <button type="button" className="ghost sm" onClick={async () => {
          if (!preview) return setPreview(String((await askSetting('pool-share-preview')).output ?? ''));
          await askSetting('pool-share');
          setPreview('');
          await loadPermissions();
          pulseSaved();
        }}>{t('rg.permissions.share')}</button>
      </Row>
    );
  }
  const rules = data[list];
  return (
    <Row label={row.label} hint={rules.length ? (rules.length === 1 ? t('rg.rules.one', { n: 1 }) : t('rg.rules.other', { n: rules.length })) : undefined} stack={rules.length > 0}>
      <Chips items={rules} mono label={row.label} addLabel={t('rg.add')} placeholder={t('rg.rule_placeholder')} empty={t('rg.no_rule')}
        onRemove={(rule) => void changePermission('claude-permission-remove', list, rule)} onAdd={(rule) => changePermission('claude-permission-add', list, rule)} />
    </Row>
  );
};

const PromptsRow: Widget = ({ row }) => (
  <Row label={row.label} hint={<span className="mono">omac prompts</span>}>
    <button type="button" className="ghost sm" onClick={() => selectItem('omac', 'prompts')}>{t('rg.open')}</button>
  </Row>
);

// ── System ──────────────────────────────────────────────────────────────────

const LoginRow: Widget = ({ row }) => {
  const data = useSettingsData();
  const login = data?.prefs?.login;
  if (!['on', 'off'].includes(login)) return null;
  return (
    <Row label={row.label}>
      <Toggle on={login === 'on'} label={row.label} onChange={async (on) => {
        if (!(await settingCall(on ? 'login-on' : 'login-off'))) return;
        await loadSettings();
        pulseSaved();
      }} />
    </Row>
  );
};

const SkillRow: Widget = ({ row }) => {
  const data = useSettingsData();
  const skill: Record<string, string> = data?.skill ?? {};
  const agents = Object.keys(skill);
  const installed = agents.filter((agent) => skill[agent] === 'installed');
  const missing = agents.filter((agent) => skill[agent] === 'missing');
  const run = async (verb: string) => {
    if (!(await settingCall(verb))) return;
    await loadSettings();
    pulseSaved();
  };
  const hint = !agents.length ? t('rg.skill.none') : [installed.length ? t('rg.skill.installed', { agents: installed.join(', ') }) : '', missing.length ? t('rg.skill.missing', { agents: missing.join(', ') }) : ''].filter(Boolean).join(' · ');
  return (
    <Row label={row.label} hint={hint}>
      {missing.length ? <button type="button" className="ghost sm" onClick={() => void run('skill-install')}>{t('rg.install')}</button> : null}
      {installed.length ? <button type="button" className="ghost sm" onClick={() => void run('skill-uninstall')}>{t('rg.uninstall')}</button> : null}
    </Row>
  );
};

const ago = (at: number) => new Intl.RelativeTimeFormat(language(), { numeric: 'auto' }).format(-Math.max(0, Math.round((Date.now() - at) / 60000)), 'minute');

// omac doctor, run when the page opens: all good, or how many points to see, opened under the row.
const DoctorRow: Widget = ({ row }) => {
  const [out, setOut] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const run = useCallback(async () => {
    setOut(null);
    try {
      setOut(String((await askSetting('doctor')).output || ''));
    } catch (error) {
      setOut((error as Error).message);
    }
    setAt(Date.now());
  }, []);
  useEffect(() => void run(), [run]);
  const problems = out === null ? 0 : out.split('\n').filter((line) => /^ {2}(!|✗) /.test(line)).length;
  const state = out === null ? t('rg.doctor.running') : t('rg.doctor.ago', { state: problems ? tn('rg.doctor.problems', problems) : t('rg.doctor.ok'), when: ago(at) });
  return (
    <>
      <Row label={row.label} hint={<><span className="mono">omac doctor</span> · <span className={problems ? 'warn' : undefined}>{state}</span></>}>
        {problems ? <button type="button" className="ghost sm" onClick={() => setOpen(!open)}>{open ? t('rg.hide') : t('rg.open')}</button> : null}
        <button type="button" className="ghost sm" disabled={out === null} onClick={() => void run()}>{t('rg.rerun')}</button>
      </Row>
      {open && out ? <div className="rg-row rg-unfold proof"><DoctorOutput text={out} /></div> : null}
    </>
  );
};

// The idle worktrees and what they hold that can go, the list under the row once « Free » is pressed.
const DiskRow: Widget = ({ row }) => {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void settingCall('idle').then((listed) => setRows(listed ? tsvRows(listed.output) : []));
  }, [open]);
  const freeable = (rows ?? []).reduce((sum, one) => sum + Number(one[6] || 0), 0);
  const summary = rows === null ? '…' : rows.length ? (rows.length === 1 ? t('rg.disk.summary.one', { n: 1, size: sizeOfKb(freeable) }) : t('rg.disk.summary.other', { n: rows.length, size: sizeOfKb(freeable) })) : t('rg.disk.empty');
  return (
    <>
      <Row label={row.label} hint={<><span className="mono">omac running --idle</span> · {summary}</>}>
        <button type="button" className="ghost sm" disabled={!rows?.length} onClick={() => setOpen(!open)}>{open ? t('rg.hide') : t('rg.free')}</button>
      </Row>
      {open ? <div className="rg-row rg-unfold"><DiskBody /></div> : null}
    </>
  );
};

const AgentUpdatesRow: Widget = ({ row }) => {
  const clis = pendingAgents(useSelector(domains, (state) => state.update));
  return (
    <>
      <Row label={row.label} hint={clis.length ? tn('rg.agent_updates.some', clis.length) : t('rg.agent_updates.none')} />
      {clis.length ? <div className="rg-row rg-unfold">{clis.map((cli) => <AgentRow key={cli.name} agent={cli} />)}</div> : null}
    </>
  );
};

export const WIDGETS: Record<string, Widget> = {
  theme: ThemeRow, fonts: FontsRow, avatar: AvatarRow, 'chat-tools': hiding('omac.chat-tools'), 'chat-omac': hiding('omac.chat-omac'),
  push: PushRow, phone: PhoneRow, 'apns-key': ApnsKeyRow, 'notify-events': NotifyEventsRow,
  'claude-token': keyRow('CLAUDE_CODE_OAUTH_TOKEN', 'Claude', () => t('agents.claude_token_title'), () => t('agents.claude_token_text')),
  'api-key': keyRow('ANTHROPIC_API_KEY', 'Anthropic', () => t('agents.api_key_title', { label: 'Anthropic' }), () => t('agents.key_text')),
  'agents-env': AgentsEnvRow, 'revoke-all': RevokeAllRow, 'agents-offered': AgentsOfferedRow,
  'permissions-allow': permissionRow('allow'), 'permissions-deny': permissionRow('deny'), prompts: PromptsRow,
  login: LoginRow, skill: SkillRow, doctor: DoctorRow, disk: DiskRow, 'agent-updates': AgentUpdatesRow,
  'listen-voice': ListenVoiceRow, 'listen-rate': ListenRateRow, 'listen-phonon': ListenPhononRow,
};
