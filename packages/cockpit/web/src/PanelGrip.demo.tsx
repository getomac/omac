import type { Demo } from './ds/demos.ts';

export const panelGripDemos: Demo[] = [
  {
    id: 'panel-grip', title: 'Panel grip', note: 'The left edge of the panel that slides over the page (wide screens only): a hairline in the line color that turns accent on hover, focus or drag. Drag it (mouse, touch, pen) or use the arrows to resize the panel between its minimum and its maximum (560 px and 70% of the window for the panel, 300 px and what leaves the conversation its room for the context beside a task); a double click goes back to the default; the width is kept in this browser.',
    render: () => (
      <div className="ds-row">
        <div style={{ position: 'relative', width: 240, height: 120, border: '1px solid var(--line-strong)', borderRadius: 'var(--radius-card)', background: 'var(--pane)' }}>
          <div className="panel-grip" style={{ display: 'block' }} role="separator" aria-orientation="vertical" tabIndex={0} />
        </div>
      </div>
    ),
  },
];
