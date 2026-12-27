import assert from 'node:assert/strict';
import test from 'node:test';
import { stillFrame } from './stillFrame.ts';

test('a frame whose page changes is a new element, never the same iframe given another srcDoc or src (#1651)', () => {
  const dark = stillFrame({ title: 'demo', srcDoc: '<html data-theme="dark">' });
  const light = stillFrame({ title: 'demo', srcDoc: '<html data-theme="light">' });
  assert.equal(dark.type, 'iframe');
  assert.equal((dark.props as { srcDoc: string }).srcDoc, '<html data-theme="dark">');
  assert.ok(dark.key);
  assert.notEqual(dark.key, light.key);
  assert.equal(stillFrame({ srcDoc: '<html data-theme="dark">' }).key, dark.key);
  assert.notEqual(stillFrame({ src: 'https://front.example/demo?theme=dark' }).key, stillFrame({ src: 'https://front.example/demo?theme=light' }).key);
});
