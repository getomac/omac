import type { Demo } from './ds/demos.ts';
import { TurnFilesView } from './TurnFiles.tsx';
import { parseNumstat } from './turnFiles.ts';
import { select } from './ui.ts';

const FILES = parseNumstat(['24\t4\tpackages/shop/src/cart.ts', '9\t2\tpackages/shop/src/total.ts', '18\t0\tpackages/shop/test/total.test.ts', '3\t1\tREADME.md'].join('\n'));

export const turnFilesDemos: Demo[] = [
  {
    id: 'turn-files', title: 'Turn files',
    note: 'After each turn of the agent, the files it changed: one compact card folded at rest, their count and the lines added and removed under a label in the Work list\'s face; opened, a tree by folder, each line with its own. Collapse all folds the folders; View diff opens the turn\'s diff. A turn that changed nothing shows no card.',
    render: () => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <TurnFilesView files={FILES} onDiff={() => select('')} />
        <TurnFilesView files={FILES} onDiff={() => select('')} initiallyOpen />
      </div>
    ),
  },
];
