import { type ReactNode, useState } from 'react';
import { QuotaWeekView } from '../QuotaCard.tsx';
import type { QuotaRecord } from '../quota.ts';
import { PanelSheet } from '../SidePanel.tsx';

// The sheet of a wide page for a demo (#2010): its own panel, folded or not, and the week's usage on sample records.
const at = Date.now();
const RECORDS: QuotaRecord[] = [{
  id: 'claude', limitsFetchedAt: at,
  limits: [{ label: '5-hour', percent: 42, resetsAt: new Date(at + 2 * 3600_000).toISOString() }, { label: 'weekly', percent: 38, resetsAt: new Date(at + 80 * 3600_000).toISOString() }],
}];

export function DemoSheet({ height = 760, folded: first = false, children }: { height?: number; folded?: boolean; children: ReactNode }) {
  const [folded, setFolded] = useState(first);
  return (
    <div className="ds-sheet" style={{ height }}>
      <PanelSheet shown folded={folded} onFold={setFolded} foot={<QuotaWeekView records={RECORDS} pick="claude" onSwitch={() => {}} />}>
        <div className="ds-sheet-page">{children}</div>
      </PanelSheet>
    </div>
  );
}
