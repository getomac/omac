import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placesOf } from './machinePlaces.ts';

const task = (fields: Record<string, string>) => ({ main: '0', stage: 'working', agent: 'claude', worker: '-', ...fields });

test('the agents of each machine: its tasks as the queue counts them, the starts in progress, at least a worker\'s leases (#1203)', () => {
  const places = placesOf({
    tasks: [
      task({}),
      task({ stage: 'toi', agent: '-' }),
      task({ stage: 'review', agent: '-' }),
      task({ stage: 'parked' }),
      task({ main: '1' }),
      task({ worker: 'mac' }),
    ],
    starting: ['local', 'mac'],
    leased: new Map([['mac', 1], ['pc', 2]]),
    limits: new Map([['mac', 3]]),
    localLimit: 4,
    full: new Map([['pc', 'only 500 MB of memory available']]),
  });
  assert.deepEqual(places, {
    local: { agents: 3, limit: 4, full: false, why: '' },
    mac: { agents: 2, limit: 3, full: false, why: '' },
    pc: { agents: 2, limit: null, full: true, why: 'only 500 MB of memory available' },
  });
});

test('without a limit nor workers, this server alone, with no limit', () => {
  assert.deepEqual(placesOf({ tasks: [], starting: [], leased: new Map(), limits: new Map(), localLimit: 0, full: new Map() }), { local: { agents: 0, limit: null, full: false, why: '' } });
});
