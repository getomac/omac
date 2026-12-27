import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEAT_MS, Gate, HOLD_MS, PANEL_MS, QUIET_MS, REST_LOOK_MS, helpAsked, nameOf, plainAddress, type View } from './browserGate.ts';
import { IDLE_MS, LINK_MS } from './browserHand.ts';
import { Typed, formsOf } from './browserMask.ts';
import { ALONE_MS, ECHO_MS, SHARP_GAP_MS, STILL_MS, sharpScale } from './browserSharp.ts';
import type { Back } from './browserPage.ts';
import { CALL_REST_MS, TURN_REST_MS, mayRest, turnOf, type Turn } from './browserRest.ts';
import type { BrowserState, FromGate, Input } from './browserWire.ts';

const settled = async () => {
  for (let turn = 0; turn < 300; turn++) await Promise.resolve();
};

function bench() {
  const told: any[] = [], asked: any[] = [], kept: string[] = [], acts: Input[] = [], sizes: string[] = [], images: string[] = [], scales: number[] = [], backs: Back[] = [];
  const says: { turn: Turn; help: number; live: 'open' | 'closed'; memory: boolean } = { turn: { over: false, since: 0 }, help: 0, live: 'open', memory: true };
  let at = 1000, field = '';
  const size = { width: 1280, height: 720 };
  const view: View = {
    noHand: '',
    state: () => ({ live: says.live, url: 'http://localhost:18031/code?otp=771204', title: 'Code', size }),
    size: () => ({ ...size }),
    agentTab: () => undefined,
    watch: () => undefined,
    frameTaken: () => undefined,
    sharp: async (scale) => (scales.push(scale), Buffer.from(`sharp ${scales.length}`)),
    resize: async (width, height) => void (Object.assign(size, { width, height }), sizes.push(`${width}x${height}`)),
    act: async (input) => void acts.push(input),
    field: async () => field,
    handStarts: () => undefined,
    handEnds: async () => undefined,
    reveal: async () => undefined,
    picture: async () => Buffer.from('jpeg'),
    memory: async () => (says.memory ? { cookies: [], origins: [] } : null),
    comesBack: (back) => void backs.push(back),
  };
  const gate = new Gate(view, {
    toAgent: (line) => told.push(JSON.parse(line)),
    toServer: (line) => asked.push(JSON.parse(line)),
    toCockpit: (_head: FromGate) => undefined,
    image: (jpeg) => void images.push(jpeg.toString()),
    wake: () => undefined,
    keep: (state: BrowserState) => kept.push(JSON.stringify(state)),
    words: { back: 'BACK', stale: 'STALE', held: 'HELD', hidden: 'HIDDEN', reopened: 'REOPENED', gone: 'GONE' },
    turn: () => says,
    now: () => at,
  });
  const call = (id: number, name: string, args = {}) => gate.fromAgent(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: `browser_${name}`, arguments: args, _meta: { progressToken: id } } }));
  const reply = (id: number, text = 'ok') => gate.fromServer(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } }));
  const wait = (ms: number) => ((at += ms), gate.tick());
  const frame = (what: string) => gate.frame(Buffer.from(what));
  const still = async (ms: number) => (at += ms, gate.sharpen(), await settled());
  return { gate, view, told, asked, kept, acts, sizes, images, scales, call, reply, wait, frame, still, says, backs, now: () => at, fieldIs: (value: string) => (field = value) };
}

test('a call made while the user has the hand waits without an error, with signs of life, then is answered', async () => {
  const { gate, told, asked, call, reply, wait } = bench();
  gate.fromCockpit({ type: 'take', screen: 'mac' });
  call(1, 'snapshot');
  call(2, 'click', { element: 'Go' });
  wait(BEAT_MS);
  gate.fromCockpit({ type: 'here', screen: 'mac' });
  await settled();
  assert.equal(asked.length, 0);
  assert.deepEqual(told.map((one) => one.method), ['notifications/progress', 'notifications/progress']);
  gate.fromCockpit({ type: 'give', screen: 'mac' });
  await settled();
  assert.deepEqual(asked.map((one) => one.id), [1, 2]);
  reply(1, 'the page');
  assert.deepEqual(told.at(-1).result.content.map((part: any) => part.text), ['BACK', 'the page']);
});

test('a click held during the hand is not run on the page that changed, and is no error', async () => {
  const { gate, told, asked, call } = bench();
  gate.fromCockpit({ type: 'take', screen: 'mac' });
  call(1, 'click', { element: 'Go' });
  gate.fromCockpit({ type: 'give', screen: 'mac' });
  await settled();
  assert.equal(asked.length, 0);
  assert.deepEqual(told.at(-1).result, { content: [{ type: 'text', text: 'STALE' }] });
  call(2, 'click', { element: 'Go' });
  await settled();
  assert.deepEqual(asked.map((one) => one.id), [2]);
});

test('a hand asked during a gesture starts after it, and only its screen acts', async () => {
  const { gate, acts, call, reply } = bench();
  const click: Input = { kind: 'down', x: 1, y: 1, button: 'left', count: 1 };
  call(1, 'click', { element: 'Go' });
  gate.fromCockpit({ type: 'take', screen: 'mac' });
  gate.fromCockpit({ type: 'input', screen: 'mac', events: [click] });
  await settled();
  assert.deepEqual([gate.state().who, acts], ['asked', []]);
  reply(1);
  gate.fromCockpit({ type: 'input', screen: 'phone', events: [click] });
  gate.fromCockpit({ type: 'input', screen: 'mac', events: [click] });
  await settled();
  assert.deepEqual([gate.state().who, acts], ['user', [click]]);
});

test('a call is answered before Claude Code gives it up, and a forgotten hand goes back', async () => {
  const { gate, told, call, wait } = bench();
  gate.fromCockpit({ type: 'take', screen: 'mac' });
  call(1, 'snapshot');
  for (let spent = 0; spent < HOLD_MS; spent += 60_000) {
    gate.fromCockpit({ type: 'input', screen: 'mac', events: [{ kind: 'move', x: 1, y: 1 }] });
    wait(60_000);
  }
  assert.equal(told.filter((one) => one.id === 1 && one.result.content[0].text === 'HELD').length, 1);
  wait(LINK_MS);
  await settled();
  assert.equal(gate.state().who, 'agent');
  gate.fromCockpit({ type: 'take', screen: 'mac' });
  for (let spent = 0; spent < IDLE_MS; spent += 60_000) {
    gate.fromCockpit({ type: 'here', screen: 'mac' });
    wait(60_000);
  }
  await settled();
  assert.equal(gate.state().who, 'agent');
});

test('what the user types is in no answer, no history and no file kept, whole or in the field it went to', async () => {
  const { gate, told, kept, call, reply, wait, fieldIs } = bench();
  gate.fromCockpit({ type: 'take', screen: 'mac' });
  assert.equal(gate.hide('typed 7'), 'HIDDEN');
  fieldIs('ref-771204');
  gate.fromCockpit({ type: 'input', screen: 'mac', events: [...'771204'].map((text) => ({ kind: 'text', text }) as Input) });
  gate.fromCockpit({ type: 'give', screen: 'mac' });
  await settled();
  call(1, 'click', { element: 'code ref-771204' });
  call(2, 'click', { element: 'code ref-771204' });
  await settled();
  reply(2, gate.hide('value "771204"'));
  wait(QUIET_MS);
  await settled();
  assert.equal(kept.length, 1);
  assert.doesNotMatch(JSON.stringify([told, kept, gate.state().history]), /771204/);
  assert.deepEqual(gate.state().history.map((one) => [one.kind, one.by]), [['take', 'user'], ['give', 'user'], ['click', 'agent']]);
});

test('the history names the field, never the value nor what follows the address', () => {
  assert.equal(nameOf('type', { element: 'Password', text: 'QA_TEST_PASSWORD' }), 'Password');
  assert.equal(nameOf('fill_form', { fields: [{ name: 'Name', value: 'x' }, { element: 'Code', value: '1' }] }), 'Name, Code');
  assert.equal(nameOf('press_key', { key: '7' }), '');
  assert.equal(nameOf('navigate', { url: 'http://localhost:1/a?token=s#t' }), 'localhost:1/a');
  assert.equal(nameOf('evaluate', { function: 'secret' }), '');
  assert.equal(plainAddress('https://x/y?z'), 'https://x/y');
});

test('the height follows the panel between two gestures, once it is still, and never after the agent chose a size', async () => {
  const { gate, sizes, call, reply, wait } = bench();
  const panel = (height: number) => gate.fromCockpit({ type: 'watch', on: true, panel: { width: 640, height } });
  call(1, 'click');
  panel(500);
  wait(PANEL_MS);
  await settled();
  assert.deepEqual(sizes, []);
  reply(1);
  for (const height of [510, 540, 600]) {
    panel(height);
    wait(PANEL_MS - 1);
  }
  await settled();
  assert.deepEqual(sizes, []);
  wait(1);
  await settled();
  assert.deepEqual(sizes, ['1280x1200']);
  gate.fromCockpit({ type: 'watch', on: false });
  wait(PANEL_MS);
  await settled();
  assert.deepEqual(sizes, ['1280x1200', '1280x720']);
  call(2, 'resize', { width: 390, height: 844 });
  reply(2);
  panel(500);
  wait(PANEL_MS);
  await settled();
  assert.equal(sizes.length, 2);
});

test('on a phone the page takes the screen while the user has the hand, and the size it had after', async () => {
  const { gate, sizes, wait } = bench();
  gate.fromCockpit({ type: 'take', screen: 'phone', panel: { width: 390, height: 740, phone: true } });
  await settled();
  gate.fromCockpit({ type: 'watch', on: true, panel: { width: 390, height: 400, phone: true } });
  await settled();
  gate.fromCockpit({ type: 'give', screen: 'phone' });
  await settled();
  assert.deepEqual(sizes, ['390x740', '390x400', '1280x720']);
  wait(PANEL_MS);
});

test('a value is hidden in each way an answer writes it; a short one on the lines of the fields only', () => {
  const typed = new Typed();
  const password = `p"a/s &é'1`;
  typed.field(password);
  for (const form of formsOf(password)) assert.equal(typed.mask(`<${form}>`), '<<typed by the user>>');
  assert.equal(typed.mask(`{"b":${JSON.stringify(JSON.stringify({ p: password }))}}`).includes('a/s'), false);
  typed.field('7');
  assert.equal(typed.mask('- textbox "Digit 1" [ref=e7]: "7"\n- text: 7 results'), '- textbox "Digit 1" [ref=e7]: <typed by the user>\n- text: 7 results');
});

test('a page at rest is shown sharp, while someone looks and never during a call of the agent', async () => {
  const { gate, images, scales, call, reply, frame, still } = bench();
  frame('a');
  await still(STILL_MS);
  assert.deepEqual(scales, []);
  gate.fromCockpit({ type: 'watch', on: true, panel: { width: 960, height: 900, density: 2 } });
  frame('a');
  call(1, 'take_screenshot');
  await still(STILL_MS);
  assert.deepEqual(scales, []);
  reply(1);
  await settled();
  assert.deepEqual([images.slice(1), scales], [['a', 'sharp 1'], [1.5]]);
  // The panel grew: the same page, for its new size.
  gate.fromCockpit({ type: 'watch', on: true, panel: { width: 1280, height: 900, density: 2 } });
  frame('a');
  await still(SHARP_GAP_MS);
  assert.deepEqual([images.slice(3), scales], [['a', 'sharp 2'], [1.5, 2]]);
  gate.fromCockpit({ type: 'watch', on: false });
  frame('b');
  await still(SHARP_GAP_MS);
  assert.equal(scales.length, 2);
});

test('the live images a capture causes and a blinking caret never bring the soft image back; a movement does at once', async () => {
  const { gate, images, scales, frame, still } = bench();
  gate.fromCockpit({ type: 'watch', on: true, panel: { width: 1280, height: 720, density: 2 } });
  frame('a');
  await still(STILL_MS);
  frame('a, scaled');
  frame('a');
  await still(5 * SHARP_GAP_MS);
  assert.deepEqual([images, scales.length], [['a', 'sharp 1'], 1]);
  frame('caret');
  await still(ALONE_MS);
  assert.deepEqual(images, ['a', 'sharp 1', 'sharp 2']);
  await still(ECHO_MS);
  frame('m1');
  frame('m2');
  frame('m3');
  assert.deepEqual(images.slice(3), ['m2', 'm3']);
  gate.fromCockpit({ type: 'take', screen: 'mac' });
  await still(SHARP_GAP_MS);
  await still(SHARP_GAP_MS);
  gate.fromCockpit({ type: 'input', screen: 'mac', events: [{ kind: 'text', text: 'a' }] });
  frame('typed');
  assert.equal(images.at(-1), 'typed');
});

test('the sharp image has a pixel for each of the screen, two for a point at most', () => {
  const page = { width: 1280, height: 720 };
  assert.equal(sharpScale(page, { width: 640, height: 900, density: 2 }), 1);
  assert.equal(sharpScale(page, { width: 1920, height: 1080, density: 3 }), 2);
  assert.equal(sharpScale(page, { width: 1280, height: 360, density: 2 }), 1);
  assert.equal(sharpScale(page, { width: 1280, height: 720 }), 1);
});

test('a browser nobody uses closes after the turn, its session kept, and the agent hears nothing of it', async () => {
  const { gate, told, asked, kept, call, reply, wait, says, backs, now } = bench();
  call(1, 'navigate');
  await settled();
  reply(1);
  says.turn = { over: true, since: now() };
  wait(TURN_REST_MS - REST_LOOK_MS);
  await settled();
  assert.deepEqual(asked.map((one) => one.id), [1]);
  wait(REST_LOOK_MS);
  await settled();
  assert.equal(asked.at(-1).params.name, 'browser_close');
  // A call that comes while it closes waits, then aims at a page that is gone.
  call(2, 'click', { element: 'Go' });
  says.live = 'closed';
  gate.fromServer(JSON.stringify({ jsonrpc: '2.0', id: asked.at(-1).id, result: { content: [] } }));
  await settled();
  assert.deepEqual(told.map((one) => one.id), [1, 2]);
  assert.deepEqual(told[1].result, { content: [{ type: 'text', text: 'GONE' }] });
  assert.equal(asked.length, 2);
  const { live, asleep, title, url } = gate.state();
  assert.deepEqual([live, asleep, title, url], ['closed', true, 'Code', 'http://localhost:18031/code']);
  assert.doesNotMatch(kept.join(), /cookies|771204/);
  call(3, 'snapshot');
  await settled();
  reply(3, 'the page');
  assert.deepEqual(told.at(-1).result.content.map((part: any) => part.text), ['REOPENED', 'the page']);
  assert.deepEqual(backs, [{ kept: { cookies: [], origins: [] }, url: 'http://localhost:18031/code?otp=771204', size: null }]);
  assert.equal(gate.state().asleep, undefined);
});

test('a browser stays open while someone looks, has the hand or was called for help, and when its session cannot be read', async () => {
  const day = 24 * 60 * 60_000;
  const closes = async (before: (one: ReturnType<typeof bench>) => void) => {
    const one = bench();
    one.call(1, 'navigate');
    await settled();
    one.reply(1);
    one.says.turn = { over: true, since: one.now() };
    before(one);
    one.wait(day);
    await settled();
    return one.asked.length > 1;
  };
  assert.equal(await closes(() => undefined), true);
  assert.equal(await closes(({ gate }) => gate.fromCockpit({ type: 'watch', on: true })), false);
  assert.equal(await closes(({ gate }) => gate.fromCockpit({ type: 'take', screen: 'mac' })), false);
  assert.equal(await closes(({ says, now }) => (says.help = now())), false);
  assert.equal(await closes(({ says }) => (says.memory = false)), false);
});

test('the time before a browser closes, by the agent\'s turn', () => {
  const now = 10 * CALL_REST_MS;
  const over = { over: true, since: now - TURN_REST_MS };
  assert.equal(mayRest({ now, left: now - TURN_REST_MS, turn: over, help: 0 }), true);
  assert.equal(mayRest({ now, left: now - TURN_REST_MS + 1, turn: over, help: 0 }), false);
  assert.equal(mayRest({ now, left: 0, turn: { over: true, since: now }, help: 0 }), true);
  for (const turn of [null, { over: false, since: 0 }]) {
    assert.equal(mayRest({ now, left: now - CALL_REST_MS + 1, turn, help: 0 }), false);
    assert.equal(mayRest({ now, left: now - CALL_REST_MS, turn, help: 0 }), true);
  }
  assert.deepEqual([turnOf('done 12 s 3 4 hook'), turnOf('working 12 s'), turnOf('')], [{ over: true, since: 12_000 }, { over: false, since: 12_000 }, null]);
  assert.deepEqual([helpAsked('{"at":12,"status":"blocked","browser":true}'), helpAsked('{"at":12,"status":"blocked"}'), helpAsked('')], [12_000, 0, 0]);
});
