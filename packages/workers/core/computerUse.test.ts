import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { RENEW_SECONDS, RETRY_SECONDS, act, actSession, cleanApps, askApps, configured, discouraged, journalOf, keepHere, macOnly, machinesView, manifestOf, nextStep, offered, policyOf, renew, sessionEvents, settingOf, stateOf, stopReason, withComputerUse, workingNow } from './computerUse.ts';
import { ComputerUseHere, LOOK_SECONDS } from './computerUseHere.ts';
import { HERE, Refused, awaitAnswer, complete, heartbeat, inventoryOf, pending } from './workers.ts';

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};
// A Mac worker whose driver is installed, allowed and running (the inventory computeruse.sh sends).
const READY = { computerUse: { macos: '27.0', installed: true, version: '0.76.7', signed: true, accessibility: true, screen: true, daemon: 'running' } };
const mac = (db: DatabaseSync, inventory: Record<string, unknown> = READY) => heartbeat(db, 'mac', inventory, 100);
const decoded = (b64: string) => Buffer.from(b64, 'base64').toString('utf8');

test('computer use is off by default: no application, no driver offered, the VPS cannot turn it on', () => {
  const db = memory();
  mac(db);
  assert.deepEqual(settingOf(db, 'mac'), { worker: 'mac', enabled: false, apps: [], stoppedAt: null, stoppedBy: '' });
  assert.equal(stateOf(settingOf(db, 'mac'), READY), 'off');
  assert.equal(offered(db, 'mac'), false);
  assert.deepEqual(withComputerUse({ OMAC_COMPUTER_USE: '1', OMAC_SUPERVISOR: 'on' }, false), { OMAC_SUPERVISOR: 'on' });
  assert.deepEqual(withComputerUse(undefined, true), { OMAC_COMPUTER_USE: '1' });
  assert.equal(withComputerUse(undefined, false), undefined, 'a brief without settings keeps none');
});

test('the bounded manifest comes from the list: its apps only, the window only, no foreground', () => {
  const manifest = manifestOf([{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }, { bundleId: 'com.apple.Notes', name: 'Notes' }]);
  assert.match(manifest, /^version: 3$/m);
  assert.match(manifest, /^ {4}- bundle_id: com\.apple\.TextEdit$/m);
  assert.match(manifest, /^ {4}- bundle_id: com\.apple\.Notes$/m);
  assert.match(manifest, /^ {4}display: false$/m);
  assert.match(manifest, /^expires_after: 24h$/m);
  assert.doesNotMatch(manifest, /screenshot|clipboard|shell|browser|record/);
  assert.match(manifestOf([]), /^ {2}apps: \[\]$/m, 'an empty list allows no application');
  const policy = policyOf();
  assert.equal((policy.match(/allowed: \[background\]/g) ?? []).length, 6, 'every input tool in the background');
  assert.doesNotMatch(policy, /foreground/);
  assert.throws(() => cleanApps([{ bundleId: 'com.x\n  desktop:\n    display: true', name: 'X' }]), Refused);
  assert.deepEqual(cleanApps([{ bundleId: 'com.apple.Notes', name: '' }, { bundleId: 'com.apple.Notes', name: 'Notes' }]), [{ bundleId: 'com.apple.Notes', name: 'com.apple.Notes' }]);
});

test('turning it on and changing the list send the manifest to the Mac; the driver is offered once ready', () => {
  const db = memory();
  mac(db);
  assert.equal(act(db, 'mac', 'enable', 110).order?.args[0], 'resume', 'Enable lifts a Stop written on the Mac');
  const { order } = act(db, 'mac', 'apps', 120, { apps: [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }] });
  assert.equal(order?.name, 'computer-use-apply');
  assert.equal(order?.args[0], 'renew', 'a list changed never lifts a Stop written on the Mac');
  assert.match(decoded(order!.args[1]), /bundle_id: com\.apple\.TextEdit/);
  assert.match(decoded(order!.args[2]), /allowed: \[background\]/);
  assert.equal(offered(db, 'mac'), true);
  assert.ok(complete(db, order!.id, 'mac', 0, 0, '{"ok":true,"result":{}}', 125), 'the worker answers an order of no task');
  assert.equal(pending(db, 'mac').some((one) => one.id === order!.id), false);
  assert.deepEqual(act(db, 'mac', 'disable', 130).order?.args, ['0']);
  assert.equal(offered(db, 'mac'), false);
});

test('Stop is written before its order: no task gets the driver until Resume, which starts it again', () => {
  const db = memory();
  mac(db);
  act(db, 'mac', 'enable', 110);
  const stopped = act(db, 'mac', 'stop', 200, { by: 'phone' });
  assert.equal(stopped.setting.stoppedAt, 200);
  assert.equal(stopped.order?.name, 'computer-use-stop');
  assert.ok(pending(db, 'mac').some((one) => one.name === 'computer-use-stop'));
  assert.equal(offered(db, 'mac'), false);
  assert.equal(stateOf(settingOf(db, 'mac'), READY), 'stopped');
  assert.equal(act(db, 'mac', 'apps', 210, { apps: [] }).order, null, 'a list changed while stopped stays stopped');
  assert.deepEqual(act(db, 'mac', 'resume', 220).order?.args.slice(0, 1), ['resume']);
  assert.equal(offered(db, 'mac'), true);
  assert.equal(stateOf(settingOf(db, 'mac'), { computerUse: { ...READY.computerUse, daemon: 'suspended' } }), 'stopped', 'stopped on the Mac itself');
});

test('Stop in a session holds that session only; the Stop of the Mac holds them all', () => {
  const db = memory();
  mac(db);
  act(db, 'mac', 'enable', 110);
  const cases: [string, () => void, string | null, string | null][] = [
    ['before any Stop', () => undefined, null, null],
    ['Stop of session A', () => void actSession(db, 'mac', '/w/shop#7', 'stop', 200, 'cockpit'), 'session', null],
    ['Stop of the Mac', () => void act(db, 'mac', 'stop', 210), 'mac', 'mac'],
    ['Resume of the Mac', () => void act(db, 'mac', 'resume', 220), 'session', null],
    ['Resume of session A', () => void actSession(db, 'mac', '/w/shop#7', 'resume', 230, 'cockpit'), null, null],
  ];
  for (const [what, step, a, b] of cases) {
    step();
    assert.equal(stopReason(db, 'mac', '/w/shop#7', READY), a, `${what}: session A`);
    assert.equal(stopReason(db, 'mac', '/w/shop#8', READY), b, `${what}: session B`);
  }
  const orders = pending(db, 'mac').filter((one) => one.name === 'computer-use-session').map((one) => one.args);
  assert.deepEqual(orders, [['stop', '/w/shop#7'], ['resume', '/w/shop#7']], 'the Mac is told which session, and only it');
  assert.equal(offered(db, 'mac'), true, 'a session stopped leaves the Mac on for the others');
  assert.deepEqual(sessionEvents(db, 'mac', '/w/shop#7'), [{ at: 200, action: 'stop', by: 'cockpit' }, { at: 230, action: 'resume', by: 'cockpit' }], 'the journal keeps both');
  assert.throws(() => actSession(db, 'mac', '/w/shop#7', 'pause' as 'stop', 240, 'cockpit'), Refused);
});

test('the daemon starts again before its manifest runs out, never after a Stop in the cockpit or on the Mac', () => {
  const db = memory();
  mac(db);
  act(db, 'mac', 'enable', 100);
  assert.match(manifestOf([]), /^idle_timeout: 24h$/m, 'an idle Mac keeps computer use for the day');
  assert.equal(renew(db, 'mac', 100 + RENEW_SECONDS - 1), null, 'not before its time');
  const renewed = renew(db, 'mac', 100 + RENEW_SECONDS);
  assert.equal(renewed?.name, 'computer-use-apply');
  assert.equal(renewed?.args[0], 'renew', 'a renewal is not a Resume: under a Stop on the Mac it does nothing');
  assert.equal(renew(db, 'mac', 100 + RENEW_SECONDS + 60), null, 'once, not at every poll');
  const later = 100 + RENEW_SECONDS + RETRY_SECONDS;
  heartbeat(db, 'mac', { computerUse: { ...READY.computerUse, daemon: 'expired' } }, later);
  assert.equal(renew(db, 'mac', later)?.name, 'computer-use-apply', 'an expired daemon starts again');

  heartbeat(db, 'mac', { computerUse: { ...READY.computerUse, daemon: 'suspended' } }, later);
  assert.equal(renew(db, 'mac', later + 2 * RENEW_SECONDS), null, 'a Stop pressed on the Mac stays');
  heartbeat(db, 'mac', READY, later);
  act(db, 'mac', 'stop', later);
  assert.equal(renew(db, 'mac', later + 2 * RENEW_SECONDS), null, 'a Stop pressed in the cockpit stays');
  act(db, 'mac', 'resume', later + 10);
  act(db, 'mac', 'disable', later + 20);
  assert.equal(renew(db, 'mac', later + 2 * RENEW_SECONDS), null, 'never once turned off');
});

test('refused outside a Mac: this server, Linux, an old macOS, a worker never seen', () => {
  const db = memory();
  heartbeat(db, 'linux', { load: {} }, 100);
  assert.throws(() => act(db, 'linux', 'enable', 110), /Mac worker only/);
  heartbeat(db, 'old', { computerUse: { macos: '13.6', installed: true } }, 100);
  assert.throws(() => act(db, 'old', 'install', 110), /macOS 14/);
  assert.throws(() => act(db, 'nowhere', 'enable', 110), Refused);
  assert.equal(macOnly(null), 'computer use runs on a Mac worker only');
  assert.equal(stateOf(settingOf(db, 'linux'), { load: {} }), 'unavailable');
});

test('an app this worker could not verify at its install is never offered', () => {
  const db = memory();
  heartbeat(db, 'mac', { computerUse: { ...READY.computerUse, signed: false } }, 100);
  act(db, 'mac', 'enable', 110);
  assert.equal(stateOf(settingOf(db, 'mac'), inventoryOf(db, 'mac')), 'absent');
  assert.equal(offered(db, 'mac'), false);
});

test('only a Mac computer use was set up on has a journal to read: any other task is answered at once', () => {
  const db = memory();
  heartbeat(db, 'linux', { computerUse: null }, 100);
  mac(db);
  assert.equal(configured(db, 'linux'), false, 'omac-worker, Linux');
  assert.equal(configured(db, 'mac'), false, 'a Mac never set up');
  assert.equal(configured(db, 'gone'), false, 'a machine never seen');
  act(db, 'mac', 'enable', 110);
  assert.equal(configured(db, 'mac'), true);
  act(db, 'mac', 'disable', 120);
  assert.equal(configured(db, 'mac'), true, 'turned off, its past journal still reads');
});

test('the six states of the setting', () => {
  const on = { worker: 'mac', enabled: true, apps: [], stoppedAt: null, stoppedBy: '' };
  const driver = (more: Record<string, unknown>) => ({ computerUse: { ...READY.computerUse, ...more } });
  assert.equal(stateOf(on, driver({ installed: false })), 'absent');
  assert.equal(stateOf(on, driver({ screen: false })), 'missing');
  assert.equal(stateOf(on, READY), 'ready');
  assert.equal(stateOf(on, READY, true), 'running');
  assert.equal(stateOf({ ...on, stoppedAt: 5 }, READY), 'stopped');
  assert.equal(stateOf(on, driver({ daemon: 'down' })), 'error');
});

test('the journal names each gesture and its app, and never keeps a text typed, a password included', () => {
  const line = (timestamp: string, content: unknown[]) => JSON.stringify({ type: 'x', timestamp, message: { content } });
  const windows = JSON.stringify({ windows: [{ pid: 42, window_id: 7, app_name: 'Notes', bundle_id: 'com.apple.Notes', title: 'Courses' }] });
  const lines = [
    line('2026-12-17T17:41:12Z', [{ type: 'tool_use', id: 'a', name: 'mcp__cua__list_windows', input: {} }]),
    line('2026-12-17T17:41:13Z', [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: windows }] }]),
    line('2026-12-17T17:41:31Z', [{ type: 'tool_use', id: 'b', name: 'mcp__cua__type_text', input: { pid: 42, window_id: 7, text: 'hunter2-secret' } }]),
    line('2026-12-17T17:41:32Z', [{ type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: '{"effect":"confirmed"}' }] }]),
    line('2026-12-17T17:41:40Z', [{ type: 'tool_use', id: 'c', name: 'mcp__cua__get_window_state', input: { pid: 99, window_id: 3 } }]),
    line('2026-12-17T17:41:41Z', [{ type: 'tool_result', tool_use_id: 'c', is_error: true, content: [{ type: 'text', text: '{"code":"bounded_resource_outside_manifest"}' }] }]),
    line('2026-12-17T17:41:50Z', [{ type: 'tool_use', id: 'd', name: 'mcp__cua__press_key', input: { pid: 42, key: 'return' } }]),
    line('2026-12-17T17:41:51Z', [{ type: 'tool_use', id: 'e', name: 'Bash', input: { command: 'ls' } }]),
    line('2026-12-17T17:41:52Z', [{ type: 'tool_use', id: 'f', name: 'mcp__cua__press_key', input: { pid: 42, key: 'Z' } }]),
    line('2026-12-17T17:41:53Z', [{ type: 'tool_use', id: 'g', name: 'mcp__cua__hotkey', input: { pid: 42, keys: ['shift', 'q'] } }]),
    line('2026-12-17T17:41:54Z', [{ type: 'tool_use', id: 'h', name: 'mcp__cua__hotkey', input: { pid: 42, keys: ['cmd', 's'] } }]),
    line('2026-12-17T17:41:55Z', [{ type: 'tool_use', id: 'i', name: 'mcp__cua__click', input: { pid: 42, window_id: 7 } }]),
    line('2026-12-17T17:41:55Z', [{ type: 'tool_result', tool_use_id: 'i', is_error: true, content: 'omac (session_stopped): the user stopped computer use for this session.' }]),
  ];
  const journal = journalOf(lines);
  assert.deepEqual(journal.gestures.map((one) => [one.tool, one.app, one.ok, one.refusal]), [
    ['list_windows', '', true, ''],
    ['type_text', 'Notes', true, ''],
    ['get_window_state', '', false, 'bounded_resource_outside_manifest'],
    ['press_key', 'Notes', null, ''],
    ['press_key', 'Notes', null, ''],
    ['hotkey', 'Notes', null, ''],
    ['hotkey', 'Notes', null, ''],
    ['click', 'Notes', false, 'session_stopped'],
  ]);
  assert.deepEqual(journal.gestures.slice(3, 7).map((one) => one.keys), ['return', '', '', 'cmd+s'], 'a key alone is never kept, a named key and a shortcut are');
  assert.doesNotMatch(JSON.stringify(journal.gestures.slice(4, 6)), /"Z"|"q"|shift/);
  assert.equal(journal.gestures[1].chars, 14);
  assert.equal(journal.gestures[3].keys, 'return');
  assert.doesNotMatch(JSON.stringify(journal), /hunter2/);
  assert.equal(workingNow({ ...journal, gestures: journal.gestures.slice(0, 7) }, Date.parse('2026-12-17T17:45:00Z') / 1000), true, 'a gesture without its answer runs now');
});

test('the applications strongly advised against', () => {
  assert.equal(discouraged({ bundleId: 'com.1password.1password', name: '1Password' }), 'passwords');
  assert.equal(discouraged({ bundleId: 'com.apple.keychainaccess', name: 'Trousseau d’accès' }), 'passwords');
  assert.equal(discouraged({ bundleId: 'com.apple.Terminal', name: 'Terminal' }), 'terminal');
  assert.equal(discouraged({ bundleId: 'com.apple.systempreferences', name: 'Réglages Système' }), 'system');
  assert.equal(discouraged({ bundleId: 'com.boursorama.app', name: 'Boursorama' }), 'bank');
  assert.equal(discouraged({ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }), null);
});

// --- The Mac omac itself runs on (#2038) ----------------------------------------------------------------------------------

type Facts = Record<string, unknown>;
// A fake Mac: what `omac prim` answers there, each call noted; HOLD keeps an order's answer until released.
const fakeMac = (db: DatabaseSync, facts: Facts = { ...READY.computerUse }) => {
  const mac = { facts, calls: [] as string[], clock: 1000, hold: new Map<string, Promise<void>>(), fail: new Map<string, string>() };
  const run = async ([name, ...args]: string[]) => {
    mac.calls.push(name === 'computer-use-apply' ? `${name} ${args[0]}` : [name, ...args].join(' '));
    await mac.hold.get(name);
    const error = mac.fail.get(name);
    if (error) return { code: 1, out: JSON.stringify({ ok: false, error }) };
    if (name === 'computer-use-install') Object.assign(mac.facts, { installed: true, signed: true });
    if (name === 'computer-use-stop') mac.facts.daemon = 'suspended';
    if (name === 'computer-use-apply') mac.facts.daemon = args[0] === '0' ? 'down' : 'running';
    const result = name === 'computer-use-apps' ? { apps: [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit', icon: '' }] } : { computerUse: { ...mac.facts } };
    return { code: 0, out: JSON.stringify({ ok: true, result }) };
  };
  return { mac, here: new ComputerUseHere({ db: () => db, now: () => mac.clock, run, wait: async () => undefined }) };
};
const onPlatform = async (platform: string, work: () => Promise<void>) => {
  const before = process.env.OMAC_PLATFORM;
  process.env.OMAC_PLATFORM = platform;
  try {
    await work();
  } finally {
    if (before === undefined) delete process.env.OMAC_PLATFORM;
    else process.env.OMAC_PLATFORM = before;
  }
};
const withWorkers = (work: () => void) => {
  process.env.OMAC_WORKERS = 'on';
  try {
    work();
  } finally {
    delete process.env.OMAC_WORKERS;
  }
};

test('this Mac is listed by itself, without a worker, and each action runs in place up to Ready', () => onPlatform('Darwin', async () => {
  delete process.env.OMAC_WORKERS;
  const db = memory();
  const { mac, here } = fakeMac(db, { macos: '15.2', installed: false, version: '', signed: false, accessibility: null, screen: null, daemon: 'down' });
  await here.start();
  const view = () => machinesView(db, mac.clock)[0];
  const done = async (order: { id: string } | null) => assert.equal((await awaitAnswer(db, order!.id, 5000))?.code, 0);
  try {
    assert.deepEqual([view().worker, view().here, view().state, view().step], [HERE, true, 'absent', 'install']);
    const install = act(db, HERE, 'install', 1001).order;
    assert.equal(view().doing, 'install', 'an install under way is said');
    await done(install);
    mac.facts.screen = false;
    await done(act(db, HERE, 'grant', 1002).order);
    assert.deepEqual([view().state, view().step, view().doing], ['missing', 'grant', null]);
    Object.assign(mac.facts, { accessibility: true, screen: true });
    mac.clock += LOOK_SECONDS;
    here.look();
    const listed = await awaitAnswer(db, askApps(db, HERE, 1003).id, 5000);
    assert.match(listed!.out, /com\.apple\.TextEdit/, 'the picker reads the applications of this Mac');
    assert.deepEqual([view().state, view().step], ['off', 'apps'], 'the permissions given in macOS show without a gesture in omac');
    await done(act(db, HERE, 'apps', 1004, { apps: [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }] }).order);
    assert.equal(view().step, 'enable');
    assert.equal(offered(db, HERE), false);
    await done(act(db, HERE, 'enable', 1005).order);
    assert.deepEqual([view().state, view().step, offered(db, HERE)], ['ready', null, true]);
    await done(act(db, HERE, 'stop', 1006).order);
    assert.deepEqual([view().state, offered(db, HERE)], ['stopped', false]);
    await done(act(db, HERE, 'resume', 1007).order);
    await done(actSession(db, HERE, '/w/shop-7', 'stop', 1008, 'cockpit'));
    assert.deepEqual([stopReason(db, HERE, '/w/shop-7'), stopReason(db, HERE, '/w/shop-8')], ['session', null]);
    await done(act(db, HERE, 'disable', 1009).order);
    assert.equal(offered(db, HERE), false);
    assert.deepEqual(mac.calls.filter((call) => call !== 'computer-use-facts'), ['computer-use-install', 'computer-use-grant', 'computer-use-apps', 'computer-use-apply 0', 'computer-use-apply resume', 'computer-use-stop', 'computer-use-apply resume', 'computer-use-session stop /w/shop-7', 'computer-use-apply 0']);
    assert.equal(db.prepare('SELECT count(*) AS n FROM workers').get()!.n, 0, 'this Mac is no worker');
  } finally {
    here.stop();
  }
}));

test('omac on Linux lists nothing more and runs nothing; omac on a Mac shows its own first, then its Mac workers', () => onPlatform('Linux', async () => {
  const db = memory();
  const { mac: linux, here } = fakeMac(db);
  await here.start();
  here.look();
  assert.deepEqual([here.started, linux.calls], [false, []]);
  mac(db);
  heartbeat(db, 'linux', { load: {} }, 100);
  withWorkers(() => assert.deepEqual(machinesView(db, 110).map((one) => [one.worker, one.here, one.step]), [['mac', false, null]]));
  assert.throws(() => act(db, HERE, 'enable', 110), /Mac/);
  keepHere(db, READY.computerUse as Parameters<typeof keepHere>[1], 100);
  withWorkers(() => assert.deepEqual(machinesView(db, 110).map((one) => one.worker), [HERE, 'mac']));
  assert.deepEqual(machinesView(db, 110).map((one) => one.worker), [HERE], 'workers off: this Mac alone');
  keepHere(db, { macos: '13.6', installed: true }, 100);
  assert.deepEqual(machinesView(db, 110), [], 'an older macOS is not offered');
}));

test('a Stop pressed while an Enable runs holds, and an order left by a stopped server runs at the next start', () => onPlatform('Darwin', async () => {
  const db = memory();
  const { mac, here } = fakeMac(db);
  keepHere(db, { ...READY.computerUse, daemon: 'down' }, 900);
  let release = () => {};
  mac.hold.set('computer-use-apply', new Promise((resolve) => (release = resolve)));
  const enabled = act(db, HERE, 'enable', 950).order!;
  const started = here.start();
  try {
    const stopped = act(db, HERE, 'stop', 1001).order!;
    release();
    assert.equal((await awaitAnswer(db, enabled.id, 5000))?.code, 0);
    assert.equal((await awaitAnswer(db, stopped.id, 5000))?.code, 0);
    assert.deepEqual(mac.calls.filter((call) => call !== 'computer-use-facts'), ['computer-use-apply resume', 'computer-use-stop']);
    assert.equal(mac.facts.daemon, 'suspended');
    assert.equal(offered(db, HERE), false);
  } finally {
    await started;
    here.stop();
  }
}));

test('an order that failed is said with its reason until the next one works', () => onPlatform('Darwin', async () => {
  const db = memory();
  const { mac, here } = fakeMac(db, { macos: '15.2', installed: false, daemon: 'down' });
  await here.start();
  try {
    mac.fail.set('computer-use-install', 'could not download the Cua Driver installer');
    await awaitAnswer(db, act(db, HERE, 'install', 1001).order!.id, 5000);
    assert.deepEqual(machinesView(db, 1001)[0].failed, { action: 'install', error: 'could not download the Cua Driver installer' });
    mac.fail.clear();
    await awaitAnswer(db, act(db, HERE, 'install', 1002).order!.id, 5000);
    assert.equal(machinesView(db, 1002)[0].failed, null);
  } finally {
    here.stop();
  }
}));

test('this Mac starts its daemon again before its manifest runs out, never after a Stop', () => onPlatform('Darwin', async () => {
  const db = memory();
  const { mac, here } = fakeMac(db);
  await here.start();
  const applies = () => mac.calls.filter((call) => call === 'computer-use-apply renew').length;
  const settled = async () => {
    for (const order of pending(db, HERE)) await awaitAnswer(db, order.id, 5000);
  };
  try {
    act(db, HERE, 'enable', mac.clock);
    await settled();
    await here.round();
    assert.equal(applies(), 0, 'not before its time');
    mac.clock += RENEW_SECONDS;
    await here.round();
    await settled();
    assert.equal(applies(), 1);
    act(db, HERE, 'stop', mac.clock);
    await settled();
    mac.clock += 2 * RENEW_SECONDS;
    await here.round();
    await here.round(true);
    assert.equal(applies(), 1, 'a Stop stays');
  } finally {
    here.stop();
  }
}));

test('a Mac whose driver is another omac\'s is shown so, and its service never touched', () => {
  const db = memory();
  keepHere(db, READY.computerUse as Parameters<typeof keepHere>[1], 100);
  act(db, HERE, 'enable', 110);
  const orders = pending(db, HERE).length;
  for (const held of ['omac', 'program'] as const) {
    keepHere(db, { ...READY.computerUse, daemon: 'running', held }, 120);
    const [view] = machinesView(db, 120);
    assert.deepEqual([view.state, view.step, view.driver.held], ['elsewhere', null, held]);
    assert.equal(offered(db, HERE), false);
    for (const action of ['install', 'grant', 'apps', 'enable', 'disable', 'stop', 'resume'] as const) assert.throws(() => act(db, HERE, action, 130, { apps: [] }), new RegExp(`another ${held}`));
    assert.throws(() => askApps(db, HERE, 130), Refused);
    assert.equal(renew(db, HERE, 110 + 2 * RENEW_SECONDS), null);
  }
  assert.equal(pending(db, HERE).length, orders);
});

test('the next step to Ready, one at a time', () => {
  const setting = { worker: HERE, enabled: false, apps: [], stoppedAt: null, stoppedBy: '' };
  const driver = (more: Facts) => ({ computerUse: { ...READY.computerUse, ...more } });
  const apps = [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit' }];
  assert.equal(nextStep(setting, driver({ signed: false })), 'install');
  assert.equal(nextStep(setting, driver({ accessibility: false })), 'grant');
  assert.equal(nextStep(setting, READY), 'apps');
  assert.equal(nextStep({ ...setting, enabled: true }, READY), 'apps', 'on without an application, an agent can use nothing');
  assert.equal(nextStep({ ...setting, apps }, READY), 'enable');
  assert.equal(nextStep({ ...setting, apps, enabled: true }, READY), null);
  assert.equal(nextStep({ ...setting, apps, enabled: true, stoppedAt: 5 }, READY), null);
});
