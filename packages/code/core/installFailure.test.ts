import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installFailure } from './installFailure.ts';

const TOKEN = 'npm_FAKEfakeFAKEfake0123456789';

test('a private registry that refuses pnpm is named, with the package, and its token never comes out', () => {
  const log = [
    'Progress: resolved 941, reused 911, downloaded 0, added 926',
    '[ERR_PNPM_FETCH_401] GET https://npm.pkg.github.com/download/@wp-motor/cli/0.23.1/fa45e353095b811946eebc560e32b45153d3c4c9: Unauthorized - 401',
    '', 'An authorization header was used: Bearer ' + TOKEN, '', 'These authorization settings were found:',
    `//npm.pkg.github.com/:_authToken=${TOKEN}`, '@wp-motor:registry=https://npm.pkg.github.com',
  ].join('\n');
  const failure = installFailure(log);
  assert.deepEqual(failure, { reason: 'registry_refused', registry: 'npm.pkg.github.com', status: 401, package: '@wp-motor/cli' });
  assert.ok(!JSON.stringify(failure).includes(TOKEN));
});

test('a login or a token in the URL is left out', () => {
  assert.deepEqual(installFailure(`ERR_PNPM_FETCH_403  GET https://bob:${TOKEN}@npm.acme.dev:8443/@acme%2fui?token=${TOKEN}: Forbidden - 403`),
    { reason: 'registry_refused', registry: 'npm.acme.dev:8443', status: 403, package: '@acme/ui' });
});

test('npm, yarn and bun say it their own way', () => {
  assert.deepEqual(installFailure('npm error code E401\nnpm error 401 Unauthorized - GET https://npm.pkg.github.com/@acme%2fui - authentication token not provided\n'),
    { reason: 'registry_refused', registry: 'npm.pkg.github.com', status: 401, package: '@acme/ui' });
  assert.deepEqual(installFailure('npm ERR! code E403\nnpm ERR! 403 Forbidden - GET https://registry.npmjs.org/@acme%2fui\n'),
    { reason: 'registry_refused', registry: 'registry.npmjs.org', status: 403, package: '@acme/ui' });
  assert.deepEqual(installFailure('error An unexpected error occurred: "https://npm.pkg.github.com/@acme%2fui: Request failed \\"401 Unauthorized\\"".'),
    { reason: 'registry_refused', registry: 'npm.pkg.github.com', status: 401, package: '@acme/ui' });
  assert.deepEqual(installFailure('error: GET https://npm.pkg.github.com/@acme%2fui - 401'),
    { reason: 'registry_refused', registry: 'npm.pkg.github.com', status: 401, package: '@acme/ui' });
});

test('any other failure is a failed install, a 401 in a version or a hash included', () => {
  assert.deepEqual(installFailure('ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile"'), { reason: 'install_failed' });
  assert.deepEqual(installFailure('GET https://registry.npmjs.org/pkg/-/pkg-1.0.401.tgz error (ECONNRESET)'), { reason: 'install_failed' });
  assert.deepEqual(installFailure(''), { reason: 'install_failed' });
});
