import { CommandPaletteView, type PaletteCommand } from './CommandPalette.tsx';
import type { Demo } from './ds/demos.ts';

const COMMANDS: PaletteCommand[] = ['Agents', 'Dashboard', 'To do', 'History', 'Journal', 'Machines'].map((label) => ({ id: label, label, group: 'View', run: () => {} }))
  .concat(['General', 'Appearance', 'Notifications'].map((label) => ({ id: `settings:${label}`, label, group: 'Settings', run: () => {} })));

export const commandPaletteDemos: Demo[] = [
  {
    id: 'command-palette', title: 'Command palette', note: '⌘K (Ctrl K) opens it over the page, except on the Backlog whose search keeps the key: type to filter the views and the settings\' tabs, ↑↓ to pick, Enter to go, Escape to close. Its button at the foot of the navigation says the shortcut.',
    render: () => <CommandPaletteView commands={COMMANDS} onClose={() => {}} />,
  },
];
