import { HealthCard } from './Health.tsx';
import type { Demo } from './ds/demos.ts';
import type { HealthData } from './panels.ts';

const gauge = (ratio: number, total: number, level: 'ok' | 'warn' | 'bad') => ({ used: ratio * total, total, ratio, level });
const GB = 1073741824;

const sample: HealthData = {
  cpu: { ...gauge(0.42, 4, 'ok'), load: [5.2, 5.5, 5.1], cores: 8, quota: 4 },
  machine: gauge(0.69, 8, 'ok'),
  memory: { ...gauge(0.78, 16 * GB, 'warn'), availableMb: 3500 },
  swap: gauge(0.1, 2 * GB, 'ok'),
  disks: [{ path: '~', ...gauge(0.93, 160 * GB, 'bad') }],
  uptime: 9 * 86400 + 4 * 3600,
  host: 'omac-vps',
  os: 'Ubuntu 24.04 LTS',
  agents: 3,
  docker: 2,
  worst: { key: 'disk:~', ratio: 0.93, level: 'bad' },
};

export const healthDemos: Demo[] = [
  {
    id: 'health-card', title: 'HealthCard', note: 'The machine\'s health under the top bar\'s pulse icon: each gauge turns amber at 70 %, red at 90 %; under a CPU quota (systemd user slice) the CPU is omac\'s use against it, the machine load is rated against all the cores; a measure that cannot be read shows a dash.',
    render: () => (
      <div className="ds-row" style={{ flexDirection: 'column', alignItems: 'stretch', maxWidth: 380, border: '1px solid var(--line)', borderRadius: 'var(--radius-card)' }}>
        <HealthCard data={sample} />
        <HealthCard data={{ ...sample, cpu: null, swap: null, disks: [], docker: null, agents: null, uptime: null }} />
      </div>
    ),
  },
];
