import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectTestCommand } from './testCommand.ts';

const files = (known: Record<string, string>) => (name: string) => (name in known ? known[name] : null);
const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });

test('a package.json test script wins, run by the manager of the lockfile', () => {
  assert.equal(detectTestCommand(files({ 'package.json': pkg({ test: 'vitest', check: 'tsc' }), 'pnpm-lock.yaml': '' })), 'pnpm test');
  assert.equal(detectTestCommand(files({ 'package.json': pkg({ test: 'jest' }), 'yarn.lock': '' })), 'yarn test');
  assert.equal(detectTestCommand(files({ 'package.json': pkg({ test: 'jest' }), 'bun.lockb': '' })), 'bun run test');
  assert.equal(detectTestCommand(files({ 'package.json': pkg({ test: 'jest' }) })), 'npm test');
});

test('without a test script, the check script; npm\'s placeholder is no test', () => {
  assert.equal(detectTestCommand(files({ 'package.json': pkg({ check: 'tsc --noEmit' }), 'pnpm-lock.yaml': '' })), 'pnpm run check');
  assert.equal(detectTestCommand(files({ 'package.json': pkg({ test: 'echo "Error: no test specified" && exit 1' }) })), '');
});

test('the other ecosystems, in the order of their files', () => {
  assert.equal(detectTestCommand(files({ 'composer.json': JSON.stringify({ scripts: { test: 'phpunit' } }) })), 'composer test');
  assert.equal(detectTestCommand(files({ 'pyproject.toml': '[tool.pytest.ini_options]\naddopts = "-q"' })), 'pytest');
  assert.equal(detectTestCommand(files({ 'Makefile': 'build:\n\tcc x.c\ntest:\n\t./run' })), 'make test');
  assert.equal(detectTestCommand(files({ 'Cargo.toml': '[package]' })), 'cargo test');
  assert.equal(detectTestCommand(files({ 'go.mod': 'module x' })), 'go test ./...');
});

test('nothing recognised, or a broken package.json: no proposal', () => {
  assert.equal(detectTestCommand(files({})), '');
  assert.equal(detectTestCommand(files({ 'package.json': '{oops', Makefile: 'all:\n\ttrue' })), '');
});
