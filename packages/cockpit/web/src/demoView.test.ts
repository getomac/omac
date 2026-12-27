import assert from 'node:assert/strict';
import test from 'node:test';
import { axisAttribute, demoFrame, demoOf, firstChoice, keptChoice, schemeOf, type Demo } from './demoView.ts';

const demo: Demo = {
  axes: [{ name: 'Densité', options: ['compact', 'étendu'] }, { name: 'theme', options: ['dark', 'light'] }],
  variants: [{ name: 'Lift tray', description: '', html: '<p>tray</p>' }, { name: 'Satellites', description: '', url: '/demo#Orbit' }],
};
const look = { variables: { '--ink': '#fff' }, dark: true };
const cockpit = 'https://cockpit.example';

test('Keep this one names the variant and every option picked, in the order of the axes', () => {
  assert.equal(keptChoice(demo, 0, { theme: 'light', Densité: 'compact' }), 'Lift tray · compact · light');
  assert.equal(keptChoice(demo, 1, firstChoice(demo)), 'Satellites · compact · dark');
  assert.equal(keptChoice({ axes: [], variants: [{ name: '', description: '', html: 'x' }] }, 0, {}), '');
});

test('an axis is a data attribute of the page, its name in plain lowercase', () => {
  assert.equal(axisAttribute('Densité'), 'data-densite');
  assert.equal(axisAttribute('Main shape!'), 'data-main-shape');
  assert.equal(schemeOf({ theme: 'light' }, true), false);
  assert.equal(schemeOf({ size: 'big' }, false), false);
  assert.equal(schemeOf({ mode: 'Dark' }, false), true);
});

test('a page variant runs in a sandbox of its own origin, with the choice set on its <html>', () => {
  const frame = demoFrame(demo.variants[0], { look, chosen: { Densité: 'étendu', theme: 'light' }, front: '', cockpitOrigin: cockpit });
  assert.equal(frame.kind, 'page');
  if (frame.kind !== 'page') return;
  assert.equal(frame.sandbox, 'allow-scripts');
  assert.doesNotMatch(frame.sandbox, /same-origin/);
  assert.match(frame.srcDoc, /Content-Security-Policy" content="default-src 'none'/);
  assert.match(frame.srcDoc, /color-scheme: light/);
  assert.match(frame.srcDoc, /"data-densite":"étendu"/);
  assert.ok(frame.srcDoc.endsWith('<p>tray</p>'));
  const hostile = demoFrame({ name: '</script>', description: '', html: '<p>p</p>' }, { look, chosen: { a: '</script><script>alert(1)//' }, front: '', cockpitOrigin: cockpit });
  assert.ok(hostile.kind === 'page' && !hostile.srcDoc.slice(0, hostile.srcDoc.indexOf('<p>p</p>')).includes('</script><script>alert'));
});

test('a url variant opens on the task front only, never on the cockpit nor without a front', () => {
  const frame = demoFrame(demo.variants[1], { look, chosen: { Densité: 'compact' }, front: 'https://box.tail.ts.net:5173/', cockpitOrigin: cockpit });
  assert.deepEqual(frame, { kind: 'url', src: 'https://box.tail.ts.net:5173/demo?Densit%C3%A9=compact#Orbit', sandbox: 'allow-scripts allow-same-origin allow-forms' });
  assert.deepEqual(demoFrame(demo.variants[1], { look, chosen: {}, front: '', cockpitOrigin: cockpit }), { kind: 'no-front' });
  assert.deepEqual(demoFrame(demo.variants[1], { look, chosen: {}, front: `${cockpit}/w/12/`, cockpitOrigin: cockpit }), { kind: 'refused' });
  assert.deepEqual(demoFrame({ name: 'x', description: '', url: '//evil.example/x' }, { look, chosen: {}, front: 'https://box.example', cockpitOrigin: cockpit }), { kind: 'refused' });
});

test('a stored demo is read back, a plain page being a demo of one variant', () => {
  assert.equal(demoOf('demo', JSON.stringify(demo)).variants.length, 2);
  assert.deepEqual(demoOf('html', '<h1>x</h1>'), { axes: [], variants: [{ name: '', description: '', html: '<h1>x</h1>' }] });
  assert.throws(() => demoOf('demo', 'nope'));
});
