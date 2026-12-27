import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTick } from './hooks.ts';
import { t } from './i18n.ts';
import { accountName } from './claudeAccounts.ts';
import { resetsIn } from './model.ts';
import { loadUsage, usage } from './panels.ts';
import { leftPercent, poolAccounts, quotaOf, toneOf, QUOTA_ACCOUNTS, type QuotaRecord, type QuotaWindow } from './quota.ts';
import { loadSettings, settings } from './settings.ts';
import { useFloating } from './PickMenu.tsx';
import { useSelector } from './store.ts';
import './QuotaCard.css';


function QuotaBar({ label, window: quotaWindow }: { label: string; window: QuotaWindow | null }) {
  const left = leftPercent(quotaWindow);
  return (
    <div className="quota-line">
      <div className="quota-row">
        <span>{label}</span>
        <b>{left === null ? '–' : t('dashboard.quota_left', { n: left })}</b>
      </div>
      <span className="quota-track">
        <span className={`quota-fill ${toneOf(quotaWindow ? quotaWindow.left : null)}`} style={{ width: `${left ?? 0}%` }} />
      </span>
      {quotaWindow ? <span className="quota-reset">{resetsIn(quotaWindow.resetsAt)}</span> : null}
    </div>
  );
}

// The session and weekly windows of one account of the pool, with a switch to the next account.
export function QuotaCard({ records, pick, onSwitch, now }: { records: QuotaRecord[]; pick: string; onSwitch: (id: string) => void; now: number }) {
  const record = records.find((known) => known.id === pick) ?? records[0];
  if (!record) return null;
  const quota = quotaOf(record, now);
  const next = records[(records.indexOf(record) + 1) % records.length];
  return (
    <div className="quota-card">
      <div className="quota-head">
        <b>{accountName(record.id)}</b>
        {records.length > 1 ? (
          <button className="quota-switch" title={t('dashboard.quota_switch')} onClick={() => onSwitch(next.id)}>
            {accountName(next.id)}
          </button>
        ) : null}
      </div>
      <QuotaBar label={t('dashboard.quota_session')} window={quota.short} />
      <QuotaBar label={t('dashboard.quota_week')} window={quota.week} />
    </div>
  );
}

// The pool's accounts with their usage, the one picked, and how to pick another (Settings › Agents › pool).
function usePoolQuota() {
  const agents = useSelector(usage, (state) => state.agents);
  const loaded = useSelector(usage, (state) => state.loaded);
  const pick = useSelector(usage, (state) => state.pick);
  const pool = useSelector(settings, (state) => state.data?.settings?.find((row: { key: string }) => row.key === 'OMAC_AGENT_POOL')?.value as string | undefined);
  const settled = useSelector(settings, (state) => state.data !== null);
  useTick(60000);
  useEffect(() => {
    if (!loaded) void loadUsage(false);
    if (!settled) void loadSettings();
  }, [loaded, settled]);
  const ids = poolAccounts(pool ?? '');
  const wanted = ids.length ? ids : QUOTA_ACCOUNTS;
  const records = wanted.map((id) => agents.find((known) => known.id === id)).filter((known): known is NonNullable<typeof known> => !!known) as QuotaRecord[];
  return { records, pick, onSwitch: (id: string) => usage.set({ pick: id }) };
}

const RING = 2 * Math.PI * 17;

// The face of the docked card: a ring of what is left of the session, its percent inside, in the colour of what is left.
export function QuotaFace({ record, now }: { record: QuotaRecord | undefined; now: number }) {
  const sessionWindow = record ? quotaOf(record, now).short : null;
  const left = leftPercent(sessionWindow);
  const tone = toneOf(sessionWindow ? sessionWindow.left : null);
  return (
    <span className={`quota-face ${tone}`} aria-hidden="true">
      <svg viewBox="0 0 40 40" width="40" height="40">
        <circle className="track" cx="20" cy="20" r="17" />
        <circle className="fill" cx="20" cy="20" r="17" strokeDasharray={`${((left ?? 0) / 100) * RING} ${RING}`} transform="rotate(-90 20 20)" />
      </svg>
      <b>{left === null ? '–' : left}</b>
    </span>
  );
}

// The week's usage of the account picked, at the foot of the panel beside the rail (#2010): its ring and how much is used, in
// the colour of what is left; pressed, the pool's card over it.
export function QuotaWeekView({ records, pick, onSwitch }: { records: QuotaRecord[]; pick: string; onSwitch: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const { place, toggle, menu } = useFloating(open, () => setOpen(false), pick);
  const record = records.find((known) => known.id === pick) ?? records[0];
  if (!record) return null;
  const week = quotaOf(record, Date.now()).week;
  const left = leftPercent(week);
  const used = left === null ? null : 100 - left;
  return (
    <>
      <button ref={toggle} type="button" className={`quota-week ${toneOf(week ? week.left : null)}`} aria-haspopup="dialog" aria-expanded={open} title={t('rail.usage', { name: accountName(record.id) })} onClick={(event) => { event.stopPropagation(); setOpen(!open); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle className="track" cx="12" cy="12" r="9.5" />
          {used ? <circle className="fill" cx="12" cy="12" r="9.5" pathLength={100} strokeDasharray={`${used} 100`} /> : null}
        </svg>
        <span className="sp-name">{t('panel.usage_week')}</span>
        <span className="sp-n">{used === null ? '–' : `${used} %`}</span>
      </button>
      {open ? createPortal(<div ref={menu} className="quota-pop" role="dialog" aria-label={t('panel.usage_week')} style={place}><QuotaCard records={records} pick={pick} onSwitch={onSwitch} now={Date.now()} /></div>, document.body) : null}
    </>
  );
}

export function QuotaWeek() {
  return <QuotaWeekView {...usePoolQuota()} />;
}

// The pool's quota as a round, the ring of the session, at the foot of the rail or of a phone's navigation: hovered,
// the rail's bubble says what is left; a click (a tap) or the keyboard's focus opens it into its card, a click outside or
// Escape closes it. In the rail ($beside) the card opens beside the rail, like its other menus; on a phone, in place.
export function QuotaDock({ beside = false }: { beside?: boolean }) {
  const { records, pick, onSwitch } = usePoolQuota();
  const [open, setOpen] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const path = event.composedPath();
      if (!path.includes(dock.current as EventTarget) && !path.includes(pop.current as EventTarget)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('click', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  // Beside the rail at its edge + 8 px, level with the round, kept inside the window.
  useLayoutEffect(() => {
    if (!open || !beside || !dock.current) return;
    const at = dock.current.getBoundingClientRect();
    const left = (dock.current.closest('.rail1')?.getBoundingClientRect().right ?? at.right) + 8;
    const height = pop.current?.offsetHeight ?? 0;
    setPlace({ left, top: Math.max(8, Math.min(at.top - 8, innerHeight - height - 8)) });
  }, [open, beside]);
  if (!records.length) return null;
  const record = records.find((known) => known.id === pick) ?? records[0];
  const left = leftPercent(quotaOf(record, Date.now()).short);
  const tap = (event: React.MouseEvent) => !(event.target as Element).closest('button') && setOpen(!open);
  const card = <QuotaCard records={records} pick={pick} onSwitch={onSwitch} now={Date.now()} />;
  return (
    <div ref={dock} className={`quota-dock${open ? ' open' : ''}`} role="group" tabIndex={0} aria-label={t('dashboard.quota_dock', { name: accountName(record.id) })} aria-expanded={beside ? open : undefined} data-tip={t('rail.usage', { name: accountName(record.id) })} data-sub={left === null ? undefined : t('rail.usage_sub', { n: left })} onClick={tap}
      onFocus={beside ? (event) => event.target === event.currentTarget && event.currentTarget.matches(':focus-visible') && setOpen(true) : undefined}>
      <QuotaFace record={record} now={Date.now()} />
      {!beside ? card : open ? createPortal(<div ref={pop} className="quota-pop" style={place}>{card}</div>, document.body) : null}
    </div>
  );
}
