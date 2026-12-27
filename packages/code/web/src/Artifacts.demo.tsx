import { useState } from 'react';
import { ArtifactCard, ArtifactOpener, chooseArtifact, type Artifact, type ArtifactSource } from '@omac/cockpit/web/Artifacts.tsx';
import { ArtifactsTab } from './ContextTabs.tsx';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';

const page = (version: number, rows: string) => `<!doctype html><html><head><style>
body { font: 15px/1.55 system-ui, sans-serif; margin: 0; padding: 28px; color: #1d2433; background: #f6f7fb; }
h1 { font-size: 22px; margin: 0 0 4px; } p.sub { color: #687089; margin: 0 0 20px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
.tile { background: #fff; border-radius: 12px; padding: 14px 16px; box-shadow: 0 1px 0 #e3e6ef, 0 0 0 1px #e3e6ef; }
.tile b { display: block; font-size: 24px; } .tile span { color: #687089; font-size: 13px; }
</style></head><body><h1>Q4 roadmap</h1><p class="sub">Version ${version}</p><div class="grid">${rows}</div></body></html>`;

const tile = (value: string, label: string) => `<div class="tile"><b>${value}</b><span>${label}</span></div>`;

const TEXTS: Record<string, string> = {
  '1:1': page(1, tile('3', 'epics') + tile('12', 'issues')),
  '1:2': page(2, tile('4', 'epics') + tile('15', 'issues') + tile('2', 'releases')),
  '2:1': '# Release notes\n\n- **Artifacts** in the context\'s tab\n- Versions kept, previous and next\n\n| Area | Status |\n| --- | --- |\n| Core | done |\n| Cockpit | review |\n\n## Details\n\n' + Array.from({ length: 24 }, (_, at) => `${at + 1}. A line of a long document: its top stays in reach.`).join('\n'),
  '6:1': JSON.stringify({ variants: [{ name: '', description: '', html: '<style>body{margin:0}main{display:flex;flex-direction:column;justify-content:space-between;height:100vh;padding:20px;box-sizing:border-box;font:14px system-ui}</style><main><b>Top of the page</b><span>Bottom of the page</span></main>' }] }),
  '3:1': 'Month;Tasks;Merged\nSeptember;18;15\nOctober;24;22\nNovember;31;27',
};

const CHART = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="260" viewBox="0 0 480 260"><rect width="480" height="260" rx="14" fill="#f6f7fb"/><g fill="#5b6cff"><rect x="60" y="150" width="70" height="80" rx="6"/><rect x="170" y="110" width="70" height="120" rx="6"/><rect x="280" y="70" width="70" height="160" rx="6"/></g><text x="40" y="40" font-family="system-ui" font-size="18" fill="#1d2433">Merged per month</text></svg>')}`;

const source: ArtifactSource = async (artifact, version) => TEXTS[`${artifact.id}:${version}`] ?? '';
const urlOf = (artifact: Artifact) => (artifact.kind === 'image' ? CHART : 'data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==');

const version = (number: number, kind: Artifact['kind'], file: string, at: number, size = 1200) => ({ version: number, kind, file: `v${number}-${file}`, size, at });

const ARTIFACTS: Artifact[] = [
  { id: 1, root: '/demo', path: '', name: 'Q4 roadmap', kind: 'html', created: 1795400000, updated: 1795403600, versions: [version(1, 'html', 'roadmap.html', 1795400000), version(2, 'html', 'roadmap.html', 1795403600)] },
  { id: 4, root: '/demo', path: '', name: 'Throughput chart', kind: 'image', created: 1795395000, updated: 1795395000, versions: [version(1, 'image', 'chart.svg', 1795395000)] },
  { id: 3, root: '/demo', path: '', name: 'Throughput', kind: 'csv', created: 1795390000, updated: 1795390000, versions: [version(1, 'csv', 'throughput.csv', 1795390000)] },
  { id: 2, root: '/demo', path: '', name: 'Release notes', kind: 'markdown', created: 1795380000, updated: 1795380000, versions: [version(1, 'markdown', 'notes.md', 1795380000)] },
  { id: 5, root: '/demo', path: '', name: 'Export', kind: 'file', created: 1795370000, updated: 1795370000, versions: [version(1, 'file', 'export.zip', 1795370000, 482_304)] },
  { id: 6, root: '/demo', path: '', name: 'Checkout mockup', kind: 'demo', created: 1795360000, updated: 1795360000, versions: [version(1, 'demo', 'checkout.json', 1795360000)] },
];

const PREVIEWS = { key: '0'.repeat(32), files: ['docs/emails/index.html'], views: ['view-1792300000-0-summary.html'], shots: [], attachments: [{ file: 'file-1792300000-1-export.csv', name: 'export.csv' }] };

function Tab({ startFull }: { startFull: boolean }) {
  const full = startFull;
  const [kept, setKept] = useState(ARTIFACTS);
  const remover = async (gone: Artifact) => {
    setKept((all) => all.filter((one) => one.id !== gone.id));
    return true;
  };
  return (
    <ArtifactOpener.Provider value={(shown) => chooseArtifact({ key: `kept:${shown.id}`, version: shown.version })}>
      <div className="task-split" style={{ height: 560, border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
        <div className="task-main" style={{ padding: 16, gap: 8 }}>
          <ArtifactCard tool={{ role: 'tool', text: 'mcp__omac__artifact', artifact: 'Q4 roadmap', result: 'artifact Q4 roadmap v1 (id 1)' }} />
          <ArtifactCard tool={{ role: 'tool', text: 'mcp__omac__artifact', artifact: 'Q4 roadmap', result: 'artifact Q4 roadmap v2 (id 1)' }} />
          <ArtifactCard tool={{ role: 'tool', text: 'mcp__omac__artifact', artifact: 'Throughput chart', result: 'artifact Throughput chart v1 (id 4)' }} />
          <ArtifactCard tool={{ role: 'tool', text: 'mcp__omac__artifact', artifact: 'Export', result: 'artifact Export v1 (id 5)' }} />
        </div>
        <aside className={`task-context staged${full ? ' full' : ''}`} style={{ display: 'flex', flexDirection: 'column', flex: full ? '1 1 auto' : '0 0 460px', borderLeft: full ? 0 : '1px solid var(--line)' }}>
          <div className="ctx-body artifacts" role="tabpanel">
            <ArtifactsTab path="/demo" kept={kept} previews={PREVIEWS} full={full} source={source} remover={remover} urlOf={urlOf} />
          </div>
        </aside>
      </div>
    </ArtifactOpener.Provider>
  );
}

export const artifactsDemos: Demo[] = [
  {
    id: 'artifacts', title: 'Artifacts',
    note: 'The Artifacts tab of a task\'s context, the companion\'s as a task\'s (#1353): one list, the artifacts kept (artifact tool, omac report --view/--file) latest first, then the pages of the reports, the branch\'s HTML files and the files handed over. The one picked shows in the tab: a page in the sandboxed iframe, an image whole, Markdown rendered, a CSV as a table, any other file by its name and size to download. A kept one has its versions (← →) and its download in the bar. A card of the chat opens the tab on the version it wrote. ▯ hides the list, kept from a task to the next: the name then picks among them.',
    render: () => <Tab startFull={false} />,
  },
  {
    id: 'artifacts-full', title: 'Artifacts, full width',
    note: '⤢ widens the tab over the whole task, the chat hidden, the list as a column on the left; ⤡, Escape or another task give it back. On a phone, the context is already the whole screen: no button.',
    render: () => <Tab startFull />,
  },
];
