import type { CSSProperties } from 'react';
import { accountName } from './claudeAccounts.ts';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { sizeOfMb as sizeOf } from './sizes.ts';
import { asleepAge } from './model.ts';
import { leftPercent, quotaOf, toneOf, type QuotaRecord } from './quota.ts';
import type { ServerMemory, WorkspaceResources } from './resources.ts';
import './Resources.css';

// What each workspace costs on this server (#1689, resources.ts): one bar of the server's memory cut by workspace in its
// colour, then what is used outside them and what is free; beside it, a line per workspace with its numbers. In the
// Machines view every workspace; on a workspace's page, its own line (only) under the same bar.

const swatch = (color: number) => ({ '--workspace': `var(--project-${color % 15})` }) as CSSProperties;
const percent = (part: number, whole: number) => `${whole > 0 ? (part / whole) * 100 : 0}%`;

function machineLine(machines: WorkspaceResources['machines']) {
  if (!machines.length) return t('machines.resources.no_tasks');
  return machines.map((one) => `${one.machine || t('machines.here')} ${one.tasks}`).join(' · ');
}

function Account({ id, records, now }: { id: string; records: QuotaRecord[]; now: number }) {
  if (!id) return <span className="mc-quiet">{t('machines.resources.no_account')}</span>;
  const quota = quotaOf(records.find((record) => record.id === id), now);
  const left = leftPercent(quota.short);
  return (
    <span className="rs-account">
      {accountName(id)}
      {left === null ? null : <span className={`rs-left ${toneOf(quota.short ? quota.short.left : null)}`}>{t('dashboard.quota_left', { n: left })}</span>}
    </span>
  );
}

export function ResourcesCard({ rows, memory, records, now, only = '' }: { rows: WorkspaceResources[]; memory: ServerMemory | null; records: QuotaRecord[]; now: number; only?: string }) {
  const shown = only ? rows.filter((row) => row.id === only) : rows;
  return (
    <section className="mc-card rs-card" aria-label={t('machines.resources.title')}>
      <header className="mc-head">
        <span className="mc-icon"><Glyph name="health" /></span>
        <span className="mc-title">
          <b>{t('machines.resources.title')}</b>
          <span>{memory ? t('machines.resources.server', { free: sizeOf(memory.freeMb), total: sizeOf(memory.totalMb) }) : t('machines.resources.server_unknown')}</span>
        </span>
      </header>
      {memory ? (
        <div className="rs-bar" role="img" aria-label={rows.map((row, index) => `${row.name} ${sizeOf(memory.shares[index] ?? 0)}`).join(', ')}>
          {rows.map((row, index) => !memory.shares[index] ? null : (
            <span key={row.id} className={`rs-seg${only && row.id !== only ? ' rs-faded' : ''}`} style={{ ...swatch(row.color), width: percent(memory.shares[index] ?? 0, memory.totalMb) }} title={`${row.name} · ≈ ${sizeOf(row.mb)}`} />
          ))}
          <span className="rs-seg rs-other" style={{ width: percent(memory.otherMb, memory.totalMb) }} title={t('machines.resources.other', { size: sizeOf(memory.otherMb) })} />
        </div>
      ) : null}
      <ul className="rs-list">
        {shown.map((row) => (
          <li key={row.id} className="rs-row">
            <span className="rs-name"><i className="rs-swatch" style={swatch(row.color)} aria-hidden="true" />{row.name}</span>
            <span className="rs-num">{row.sessions ? `${tn('machines.resources.sessions', row.sessions)} · ≈ ${sizeOf(row.mb)}` : t('machines.resources.no_sessions')}</span>
            <span className="rs-facts">
              <span title={t('machines.resources.tasks_title')}>{machineLine(row.machines)}</span>
              <Account id={row.account} records={records} now={now} />
              {row.asleep.length ? (
                <span className="rs-asleep" title={row.asleep.map((one) => `${one.project} · ${t('card.asleep', { age: asleepAge(one.since) })}`).join('\n')}>
                  <Glyph name="moon" />{tn('machines.resources.asleep', row.asleep.length)}
                </span>
              ) : null}
            </span>
          </li>
        ))}
        {memory && !only ? (
          <li className="rs-row rs-rest">
            <span className="rs-name"><i className="rs-swatch rs-other" aria-hidden="true" />{t('machines.resources.other_name')}</span>
            <span className="rs-num">{sizeOf(memory.otherMb)}</span>
            <span className="rs-facts">{t('machines.resources.free', { size: sizeOf(memory.freeMb) })}</span>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
