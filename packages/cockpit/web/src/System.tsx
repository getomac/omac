import { type ReactNode, useEffect } from 'react';
import { Button } from './Button.tsx';
import { Loader, WorkDots } from './Loader.tsx';
import { useWeeklyPaces } from './PaceBar.tsx';
import { go, useShown } from './address.ts';
import { domains } from './data.ts';
import { HealthCard } from './Health.tsx';
import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { machines, useMachinesAlert } from './Machines.tsx';
import { health, loadUsage, pendingAgents, usage } from './panels.ts';
import { healthItem, isHealth } from './route.ts';
import { PanelContent, PanelRow, PanelToggle } from './SidePanel.tsx';
import { useSelector } from './store.ts';
import { AccountSwitch, AuditBody, CliUpdates, UsageDetails, UsageLimits, refreshNow } from './Top.tsx';
import type { View } from './types.ts';
import { leaveFor } from './ui.ts';
import './System.css';

// omac — the panel « System » (#2022, docs/mockups/cockpit-iso-vues.html), behind the rail's ⋯ in place of its menu: the
// machine's health, the agents' usage, the machines, the journal and the activity, each a page beside it, and Refresh in
// its head. CHILDREN: what the page open adds of its own (the journal's sources).
export function SystemPanel({ children }: { children?: ReactNode }) {
  const { view, item } = useShown();
  const level = useSelector(health, (state) => state.data?.worst?.level ?? 'ok');
  const paired = useSelector(machines, (state) => state.data?.workers.length);
  const clis = pendingAgents(useSelector(domains, (state) => state.update)).length;
  const alert = useMachinesAlert();
  const healthOpen = isHealth({ view, item });
  const page = (name: View) => ({ on: view === name && !healthOpen, onClick: () => leaveFor(name) });
  return (
    <PanelContent title={t('rail.system')} tools={<button type="button" className="sp-tool" aria-label={t('top.refresh')} title={t('top.refresh')} onClick={() => void refreshNow()}><Glyph name="refresh" /></button>}>
      <PanelRow icon="health" label={t('system.health')} title={t('top.health')} on={healthOpen} count={level === 'ok' ? undefined : <span className={`dot ${level}`} />} onClick={() => go({ view: 'machines', task: '', item: healthItem })} />
      <PanelRow icon="gauge" label={t('system.usage')} count={clis || undefined} {...page('quota')} />
      <PanelRow icon="server" label={t('view.machines')} title={alert || undefined} warn={!!alert} count={paired === undefined ? undefined : paired + 1} {...page('machines')} />
      <PanelRow icon="document" label={t('view.journal')} {...page('journal')} />
      <PanelRow icon="dashboard" label={t('view.dashboard')} {...page('dashboard')} />
      {children}
    </PanelContent>
  );
}

// A page of figures (the health, the usage): its bar, then one column at the centre.
export function SystemPage({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="system-page">
      <SystemPanel />
      <header className="view-bar ld-bar"><PanelToggle /><h1>{title}</h1>{action}</header>
      <div className="system-scroll"><div className="system-col">{children}</div></div>
    </div>
  );
}

export function HealthPage() {
  const data = useSelector(health, (state) => state.data);
  return <SystemPage title={t('system.health')}><HealthCard data={data} /></SystemPage>;
}

// The Quota view (/quota), the agents' usage: an account's limits, then its last days, its models, its cost, and the tokens
// by project.
export function QuotaView() {
  const { agents, audit, pick, loading, loaded, error } = useSelector(usage, (state) => state);
  const agent = agents.find((known) => known.id === pick) ?? agents[0] ?? null;
  const paces = useWeeklyPaces();
  const pace = agent ? paces.find((one) => one.id === agent.id)?.pace : undefined;
  useEffect(() => {
    if (!loaded) void loadUsage(false);
  }, [loaded]);
  const refresh = <Button disabled={loading} onClick={() => void loadUsage(true)}>{loading ? <WorkDots /> : <Glyph name="refresh" />}{loading ? t('usage.refreshing') : t('usage.refresh')}</Button>;
  return (
    <SystemPage title={t('system.usage')} action={refresh}>
      <CliUpdates />
      {agent ? (
        <>
          <AccountSwitch accounts={agents} picked={agent} />
          <UsageLimits agent={agent} pace={pace} />
          <UsageDetails agent={agent} />
          <AuditBody audit={audit} />
        </>
      ) : <div className="none">{error || (!loaded ? <Loader label={t('usage.reading')} /> : t('usage.empty'))}</div>}
    </SystemPage>
  );
}
