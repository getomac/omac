import type { Demo } from './ds/demos.ts';
import { WorkspacePickerView } from './WorkspacePicker.tsx';
import type { WorkspaceInfo } from './workspace.ts';

const WORKSPACES: WorkspaceInfo[] = [
  { id: 'work', name: 'Travail', color: 0, position: 0, settings: {}, phone: true },
  { id: 'perso', name: 'Perso', color: 2, position: 1, settings: { PROJECT_CLAUDE_CONFIG_DIR: '~/.claude-perso' }, phone: false },
];

export const workspacePickerDemos: Demo[] = [
  {
    id: 'workspace-picker', title: 'WorkspacePicker',
    note: 'The workspace shown, at the head of the side navigation (#1679): its colour and initial always in sight, its name beside it on a phone, in the bubble in the wide rail. Pressed, the workspaces with what waits on you in each, then + Workspace and their settings. The orange dot says something waits in another workspace.',
    render: () => (
      <div className="ds-workspace">
        <WorkspacePickerView workspaces={WORKSPACES} current="work" waiting={{ perso: 2 }} onPick={() => undefined} onAdd={() => undefined} onSettings={() => undefined} />
      </div>
    ),
  },
];
