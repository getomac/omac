// omac — a workspace's connectors by metier (#1684), on its page of Settings › Workspaces: between a metier's connectors
// and a project's own, the workspace adds or removes some for all its projects' agents (Perso takes HubSpot and Ahrefs
// off every metier). One line per metier its projects may take (the common ones and its own), opened on a switch per
// connector of the workspace's Claude account and of the metier; what the workspace changes is marked. Written by POST
// /api/workspace/metier-connectors (packages/base/core/workspaces.ts, setWorkspaceConnectors); the state's workspaces
// domain brings it back.
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api } from '@omac/cockpit/web/api.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { invalidateStartOptions, queryClient } from '@omac/cockpit/web/query.ts';
import { RefreshList } from '@omac/cockpit/web/RefreshList.tsx';
import { useSaving } from '@omac/cockpit/web/SaveMark.tsx';
import type { WorkspaceInfo } from '@omac/cockpit/web/workspace.ts';
import { AccountNote, type MetiersAnswer, metiersQuery } from './MetiersSettings.tsx';
import { type ConnectorChanges, ProjectConnectorsView, switched } from './ProjectConnectors.tsx';

export function WorkspaceConnectorsView({ answer, changes, opened, onOpen, busy, onSwitch, marks, refresh = null }: {
  answer: Pick<MetiersAnswer, 'metiers' | 'account' | 'accountId'>; changes: ConnectorChanges; opened: string; onOpen: (name: string) => void;
  busy: boolean; onSwitch: (metier: string, connector: string, on: boolean) => void; marks?: Parameters<typeof ProjectConnectorsView>[0]['marks'];
  refresh?: ReactNode;
}) {
  return (
    <section className="workspace-connectors">
      <h4>{t('workspace.connectors')}</h4>
      <p className="hint">{t('workspace.connectors.note')}</p>
      <AccountNote id={answer.accountId ?? 'claude'} refresh={refresh} />
      <ProjectConnectorsView
        metiers={answer.metiers} account={answer.account} changes={changes} opened={opened} onOpen={onOpen} busy={busy} onSwitch={onSwitch}
        marks={marks} own={t('workspace.connectors.this_workspace')} base={t('workspace.connectors.metier')}
      />
    </section>
  );
}

export function WorkspaceConnectors({ workspace }: { workspace: WorkspaceInfo }) {
  const query = metiersQuery('', workspace.id);
  const { data } = useQuery(query);
  const [opened, setOpened] = useState('');
  const { saving, marks } = useSaving();
  const busy = Object.values(marks).some((one) => one.state === 'busy');
  if (!data || !Array.isArray(data.metiers)) return null;
  const changes = workspace.connectors ?? data.workspaceConnectors ?? {};
  const onSwitch = async (name: string, connector: string, on: boolean) => {
    const metier = data.metiers.find((one) => one.name === name);
    if (!metier || busy) return;
    await saving(name, async (quiet) => {
      try {
        const answer = await api<{ ok: boolean; output?: string }>('/api/workspace/metier-connectors', { workspace: workspace.id, name, ...switched(metier.connectors, changes[name], connector, on) });
        if (!answer?.ok) {
          quiet.failed(answer?.output || t('metiers.failed'));
          return false;
        }
        await queryClient.invalidateQueries({ queryKey: ['metiers'] });
        await invalidateStartOptions();
        return true;
      } catch (error) {
        quiet.failed((error as Error).message || t('metiers.failed'));
        return false;
      }
    });
  };
  return <WorkspaceConnectorsView answer={data} changes={changes} opened={opened} onOpen={setOpened} busy={busy} onSwitch={(name, connector, on) => void onSwitch(name, connector, on)} marks={marks} refresh={<RefreshList queryKey={query.queryKey} />} />;
}
