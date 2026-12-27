// Settings › Accounts › Claude accounts (#1765): every Claude account in one list, in the pool's order (drag a line, or
// Move up / Move down in its ⋯): what is left of its session, the workspaces on it, its workers' token and when it runs
// out, its state and its switch (a paused account stays in the pool, skipped); its ⋯ sets or forgets the token, signs it
// in again, takes it out of the pool. « Connect an account » opens the sign-in under the list.
import { useEffect, useRef, useState } from 'react';
import { toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { AccountConnect, type Reconnect } from './AccountConnect.tsx';
import { accountName } from './claudeAccounts.ts';
import { type AccountToken, type ClaudeAccountLine, claudeAccountLines, moved, parsePool, poolText } from './claudeAccountList.ts';
import { allDomains } from './data.ts';
import { language, t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { loadUsage, usage } from './panels.ts';
import { secretCall, secretPrompt } from './Secret.tsx';
import { ServiceLogo } from './ServiceLogo.tsx';
import { loadSettings, settingCall } from './settings.ts';
import { Toggle } from './Lines.tsx';
import { RowMenu, SectionHead, pulseSaved, useSetting, writeKey } from './SettingsRows.tsx';
import { shortPath, useSettingsData } from './SettingsParts.tsx';
import { useSelector } from './store.ts';
import type { QuotaRecord } from './quota.ts';

const day = (iso: string) => {
  const at = Date.parse(`${iso}T12:00:00`);
  return Number.isFinite(at) ? new Intl.DateTimeFormat(language(), { day: '2-digit', month: '2-digit', year: 'numeric' }).format(at) : iso;
};

async function setToken(id: string) {
  const label = accountName(id);
  const done = await secretPrompt({
    title: t('tokens.title', { label }),
    label: 'claude setup-token',
    action: t('agents.keep'),
    text: t('tokens.text'),
    set: (value) => secretCall('pool-token', [id], value.trim()),
  });
  if (!done) return;
  await loadSettings();
  pulseSaved();
}

async function forgetToken(id: string) {
  const label = accountName(id);
  if (!(await confirmed(t('tokens.forget_confirm', { label }), t('agents.forget')))) return;
  const done = await secretCall('pool-token', [id], '').catch(() => null);
  if (!done?.ok) return toast(done?.output || t('agents.not_forgotten'), true);
  await loadSettings();
  pulseSaved();
}

function TokenCell({ token }: { token: AccountToken | null }) {
  const due = !token?.kept ? t('rg.claude.token_none') : !token.expires ? t('rg.claude.token_kept') : token.state === 'expired' ? t('rg.claude.expired', { date: day(token.expires) }) : t('rg.claude.expires', { date: day(token.expires) });
  const tone = token?.state === 'expired' ? ' bad' : token?.state === 'expiring' ? ' warn' : '';
  return (
    <div className="rg-l rg-tok">
      <span>{t('rg.claude.token')}</span>
      <span className={`mono${tone}`}>{due}</span>
    </div>
  );
}

function AccountLine({ line, count, drag, onMove, onActive, onReconnect, onRemove }: {
  line: ClaudeAccountLine; count: number; drag: { from: React.MutableRefObject<number | null>; over: number | null; setOver: (at: number | null) => void };
  onMove: (from: number, to: number) => void; onActive: (on: boolean) => void; onReconnect: () => void; onRemove: () => void;
}) {
  const data = useSettingsData();
  const { entry, at, session } = line;
  const state = line.state === 'paused' ? ['', t('rg.claude.paused')] : line.state === 'signed-out' ? ['bad', t('rg.claude.signed_out')] : ['good', t('rg.claude.connected')];
  return (
    <div
      className={`rg-row rg-acct${drag.over === at ? ' drop' : ''}${entry.active ? '' : ' off'}`}
      draggable
      onDragStart={(event) => {
        drag.from.current = at;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(at));
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (drag.over !== at) drag.setOver(at);
      }}
      onDragLeave={() => drag.over === at && drag.setOver(null)}
      onDrop={(event) => {
        event.preventDefault();
        if (drag.from.current !== null) onMove(drag.from.current, at);
        drag.from.current = null;
        drag.setOver(null);
      }}
      onDragEnd={() => drag.setOver(null)}
    >
      <span className="rg-grip" title={t('rg.claude.grip')} aria-hidden="true" />
      <span className="rg-ord mono">{at + 1}</span>
      <span className="prov">{entry.agent === 'claude' ? <ServiceLogo service="claude" size={16} /> : <Glyph name="terminal" />}</span>
      <div className="rg-l">
        <b>{accountName(line.id)}</b>
        <span className="mono">{entry.dir ? shortPath(data, entry.dir) : t('rg.claude.default')}</span>
      </div>
      <div className="rg-quota">
        <span>{t('rg.claude.session')} <b className="mono">{session === null ? '–' : `${session} %`}</b></span>
        <i><em className={session !== null && session <= 10 ? 'bad' : session !== null && session <= 30 ? 'warn' : undefined} style={{ width: `${session ?? 0}%` }} /></i>
      </div>
      <div className="rg-ws">{line.workspaces.map((name) => <span key={name} className="chip">{name}</span>)}</div>
      {entry.agent === 'claude' ? <TokenCell token={line.token} /> : <span />}
      <div className="rg-c">
        <span className={`rg-state ${state[0]}`}><i />{state[1]}</span>
        <Toggle on={entry.active} label={t('rg.claude.active')} onChange={onActive} />
        <RowMenu label={`${t('rg.more')} · ${accountName(line.id)}`} items={[
          ...(entry.agent === 'claude' ? [{ label: t('rg.claude.set_token'), run: () => void setToken(line.id) }] : []),
          ...(line.token?.kept ? [{ label: t('rg.claude.forget_token'), run: () => void forgetToken(line.id), danger: true }] : []),
          { label: t('rg.claude.reconnect'), run: onReconnect },
          ...(at > 0 ? [{ label: t('rg.claude.up'), run: () => onMove(at, at - 1) }] : []),
          ...(at < count - 1 ? [{ label: t('rg.claude.down'), run: () => onMove(at, at + 1) }] : []),
          { label: t('rg.claude.forget'), run: onRemove, danger: true },
        ]} />
      </div>
    </div>
  );
}

export function ClaudeAccountsBody({ title, note }: { title: string; note?: string }) {
  const data = useSettingsData();
  const pool = useSetting('OMAC_AGENT_POOL');
  const records = useSelector(usage, (state) => state.agents) as unknown as QuotaRecord[];
  const loaded = useSelector(usage, (state) => state.loaded);
  const workspaces = useSelector(allDomains, (state) => state.workspaces.list);
  const [connecting, setConnecting] = useState(false);
  const [reconnect, setReconnect] = useState<Reconnect | null>(null);
  const [entries, setEntries] = useState(() => parsePool(pool));
  const [over, setOver] = useState<number | null>(null);
  const from = useRef<number | null>(null);
  useEffect(() => setEntries(parsePool(pool)), [pool]);
  useEffect(() => {
    if (!loaded) void loadUsage(false);
  }, [loaded]);
  const commit = async (next: typeof entries) => {
    setEntries(next);
    if (!(await writeKey('OMAC_AGENT_POOL', poolText(next)))) setEntries(parsePool(pool));
  };
  const lines = claudeAccountLines(entries, data?.account_tokens ?? [], records, workspaces, Date.now());
  const remove = async (line: ClaudeAccountLine) => {
    const label = accountName(line.id);
    if (!(await confirmed(t('pool.forget_ask', { dir: line.entry.dir || label }), t('rg.claude.forget'), t('pool.forget_text')))) return;
    await commit(entries.filter((_, at) => at !== line.at));
    if (line.entry.agent === 'claude' && line.entry.dir && /(^|\/)\.claude-[^/]+$/.test(line.entry.dir) && (await settingCall('pool-forget', [line.entry.dir]))) await loadSettings();
  };
  return (
    <>
      <SectionHead title={title} note={note} action={<button type="button" className="secondary sm" onClick={() => setConnecting(!connecting)}><Glyph name="plus" />{t('rg.claude.connect')}</button>} />
      <div className="rg-card">
        {lines.length ? lines.map((line) => (
          <AccountLine
            key={`${line.at}:${line.id}`} line={line} count={lines.length} drag={{ from, over, setOver }}
            onMove={(start, to) => void commit(moved(entries, start, to))}
            onActive={(on) => void commit(entries.map((entry, at) => (at === line.at ? { ...entry, active: on } : entry)))}
            onReconnect={() => {
              setConnecting(true);
              setReconnect({ agent: line.entry.agent, dir: line.entry.dir, nonce: Date.now() });
            }}
            onRemove={() => void remove(line)}
          />
        )) : <div className="rg-row"><div className="rg-l"><span>{t('rg.claude.empty')}</span></div></div>}
      </div>
      {connecting ? <div className="rg-card rg-pad"><AccountConnect agents={data?.agents ?? []} reconnect={reconnect} /></div> : null}
    </>
  );
}
