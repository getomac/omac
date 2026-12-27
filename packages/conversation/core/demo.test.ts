import assert from 'node:assert/strict';
import test from 'node:test';
import { DemoRefused, parseDemo } from './demo.ts';

const page = '<button>Go</button>';

test('a demo declares named variants and free axes, kept as given', () => {
  const demo = parseDemo(JSON.stringify({
    axes: [{ name: 'densité', options: ['compact', 'étendu'] }, { name: 'shape', options: ['planet', 'badge', 'ring'] }],
    variants: [{ name: 'Lift tray', description: 'Rises from the bottom.', html: page }, { name: 'Satellites', url: '/demo#Orbit' }],
  }));
  assert.deepEqual(demo.axes.map((axis) => [axis.name, axis.options.length]), [['densité', 2], ['shape', 3]]);
  assert.deepEqual(demo.variants.map((variant) => variant.name), ['Lift tray', 'Satellites']);
  assert.equal(demo.variants[0].description, 'Rises from the bottom.');
  assert.equal(demo.variants[1].url, '/demo#Orbit');
});

test('a page alone is a demo of one variant, and axes alone apply to it', () => {
  assert.deepEqual(parseDemo(JSON.stringify({ html: page, axes: [{ name: 'theme', options: ['dark', 'light'] }] })).variants, [{ name: '', description: '', html: page }]);
});

test('a declaration that cannot be drawn is refused with its reason', () => {
  const refused = (value: unknown, reason: RegExp) => assert.throws(() => parseDemo(typeof value === 'string' ? value : JSON.stringify(value)), (error: unknown) => error instanceof DemoRefused && reason.test(error.message));
  refused('not json', /JSON/);
  refused({ axes: [] }, /variant/);
  refused({ variants: [{ name: 'A', html: page }, { name: 'A', html: page }] }, /twice/);
  refused({ variants: [{ name: 'A' }] }, /html or a url/);
  refused({ variants: [{ name: 'A', html: page, url: '/x' }] }, /html or a url/);
  refused({ variants: [{ name: 'A', url: 'https://evil.example/x' }] }, /path/);
  refused({ variants: [{ name: 'A', url: '//evil.example/x' }] }, /path/);
  refused({ variants: [{ name: 'A', html: page, description: 'x'.repeat(241) }] }, /description/);
  refused({ html: page, axes: [{ name: 'size', options: ['one'] }] }, /2 to 8/);
  refused({ html: page, axes: [{ name: 'size', options: ['a', 'a'] }] }, /twice/);
  refused({ html: page, axes: [{ name: 'size', options: ['a', 'b'] }, { name: 'size', options: ['c', 'd'] }] }, /twice/);
});
