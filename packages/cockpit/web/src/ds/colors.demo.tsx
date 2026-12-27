import type { Demo } from './demos.ts';

const COLORS = ['void', 'pane', 'panel', 'surface', 'surface-alt', 'surface-high', 'hover', 'console', 'line', 'ink', 'secondary', 'dim', 'icon', 'accent', 'good', 'warn', 'bad', 'accent-text', 'good-text', 'warn-text', 'bad-text'];

export const colorDemos: Demo[] = [
  {
    id: 'colors', title: 'Colors', note: 'The theme\'s variables (:root of app.css): a component names one of these, never a value.',
    render: () => (
      <div className="ds-swatches">
        {COLORS.map((name) => (
          <div key={name} className="ds-swatch">
            <i style={{ background: `var(--${name})` }} />
            <code>{`--${name}`}</code>
          </div>
        ))}
      </div>
    ),
  },
];
