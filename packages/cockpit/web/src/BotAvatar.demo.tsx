import { BotAvatar } from './BotAvatar.tsx';
import type { Demo } from './ds/demos.ts';

const STATES = [['working', 'Working'], ['available', 'Available'], ['waiting', 'Waits on you'], ['paused', 'Paused']] as const;
const SIZES = [20, 26, 46, 160];
const PROJECTS = [['omac', 'var(--project-0)'], ['shop-ops', 'var(--project-1)'], ['lbe', 'var(--project-2)'], ['mobile-v2', 'var(--project-3)'], ['docs', 'var(--project-4)'], ['safe-gate', 'var(--project-5)']];

export const botAvatarDemos: Demo[] = [
  {
    id: 'botavatar', title: 'BotAvatar', note: 'A project\'s face: its icon, or, with Settings › Look › Avatars, its sober planet in « + » marks, turning only at work. The icon leaves the state to the row beside it; the planet says its companion\'s in the corner dot: breathing accent at work, citron waiting on you, none available, grey when paused.',
    render: () => (
      <div style={{ display: 'grid', gap: 18 }}>
        {SIZES.map((size) => (
          <div key={size} className="ds-row" style={{ alignItems: 'end' }}>
            {STATES.map(([state, label]) => (
              <span key={state} className="ds-swatch">
                <BotAvatar name="omac" state={state} color="var(--project-0)" size={size} />
                <code>{label} · {size}</code>
              </span>
            ))}
          </div>
        ))}
      </div>
    ),
  },
  {
    id: 'botavatar-projects', title: 'BotAvatar, one per project', note: 'Each project its icon and its colour; with the planet look, two projects get two planets, and a project always keeps its own.',
    render: () => (
      <div className="ds-row">
        {PROJECTS.map(([project, color]) => (
          <span key={project} className="ds-swatch">
            <BotAvatar name={project} state="available" color={color} size={46} />
            <code>{project}</code>
          </span>
        ))}
      </div>
    ),
  },
];
