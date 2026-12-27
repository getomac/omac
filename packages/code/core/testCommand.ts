// omac — the test command omac proposes for a project (#1046) when its `test` setting is empty: read from the files at
// the root of the checkout (the scripts of package.json and composer.json, pytest, make, cargo, go). Only a proposal:
// the cockpit runs a command the user saved, never one found here.

import fs from 'node:fs';
import path from 'node:path';

type Read = (name: string) => string | null;

const scripts = (text: string | null): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(text ?? '');
    return parsed && typeof parsed.scripts === 'object' && parsed.scripts ? parsed.scripts : {};
  } catch {
    return {};
  }
};

const real = (script: unknown) => typeof script === 'string' && script.trim() !== '' && !/no test specified/.test(script);

function nodeRunner(read: Read): string {
  if (read('pnpm-lock.yaml') !== null) return 'pnpm';
  if (read('yarn.lock') !== null) return 'yarn';
  if (read('bun.lock') !== null || read('bun.lockb') !== null) return 'bun';
  return 'npm';
}

/** The command that tests the checkout, or '' when its files name none. READ gives a file's text, or null when it is missing. */
export function detectTestCommand(read: Read): string {
  const node = scripts(read('package.json'));
  const runner = nodeRunner(read);
  if (real(node.test)) return runner === 'npm' || runner === 'pnpm' || runner === 'yarn' ? `${runner} test` : `${runner} run test`;
  if (real(node.check)) return runner === 'yarn' ? 'yarn check' : `${runner} run check`;
  if (real(scripts(read('composer.json')).test) || Array.isArray(scripts(read('composer.json')).test)) return 'composer test';
  const python = `${read('pytest.ini') ?? ''}${read('pyproject.toml') ?? ''}${read('setup.cfg') ?? ''}`;
  if (read('pytest.ini') !== null || /\[tool\.pytest|\[tool:pytest|pytest/.test(python)) return 'pytest';
  if (/^test:/m.test(read('Makefile') ?? '')) return 'make test';
  if (read('Cargo.toml') !== null) return 'cargo test';
  if (read('go.mod') !== null) return 'go test ./...';
  return '';
}

/** detectTestCommand on the files of FOLDER. */
export function detectTestCommandAt(folder: string): string {
  return detectTestCommand((name) => {
    try {
      return fs.readFileSync(path.join(folder, name), 'utf-8');
    } catch {
      return null;
    }
  });
}
