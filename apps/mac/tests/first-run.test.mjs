// The Mac app's install driver (apps/mac/Resources/first-run.sh), run on Linux in a throwaway HOME: macOS's tools
// (uname, xcode-select, dseditgroup, sudo), curl and Homebrew's installer are stubs, git is the real one and the code
// comes from a small git bundle whose install.sh stands for omac's. No network, no sleep, no OMAC_* of the caller.
//   node --test apps/mac/tests/first-run.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const resources = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'Resources');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-mac-first-run-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (file, text, mode = 0o755) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const git = (cwd, ...args) => {
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
};

// omac's stand-in: install.sh logs its arguments and links an omac that serves once started.
const source = path.join(root, 'source');
write(path.join(source, 'install.sh'), `#!/bin/bash
echo "install.sh $*" >> "$SANDBOX/install.log"
echo "==> Installing jq: reads GitHub's and the agents' answers"
[ ! -e "$SANDBOX/install-fails" ] || exit 1
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/omac" <<'OMAC'
#!/bin/sh
case "$1 $2" in
  "serve --status") [ -e "$SANDBOX/served" ] ;;
  "serve --start") echo start >> "$SANDBOX/serve.log"; touch "$SANDBOX/served" ;;
  "serve --url") echo "http://127.0.0.1:7685/#token=abc" ;;
esac
OMAC
chmod +x "$HOME/.local/bin/omac"
`);
git(source, 'init', '-q', '-b', 'main');
git(source, 'add', '.');
git(source, 'commit', '-q', '-m', 'omac');
git(source, 'bundle', 'create', '-q', path.join(root, 'omac.bundle'), 'main');

const STUBS = {
  uname: '[ "$1" = -s ] && echo Darwin || exec /usr/bin/uname "$@"',
  curl: `case "$*" in
  *-fsI*) [ ! -e "$SANDBOX/offline" ] ;;
  *mac.example.ts.net*) [ ! -e "$SANDBOX/tailscale-off" ] ;;
  *Homebrew*) cat <<'INSTALLER'
echo "homebrew askpass=$SUDO_ASKPASS noninteractive=$NONINTERACTIVE" >> "$SANDBOX/homebrew.log"
[ ! -e "$SANDBOX/homebrew-fails" ] || exit 1
mkdir -p "$SANDBOX/brew"
printf '#!/bin/sh\\n[ "$1" = --repository ] && echo "$SANDBOX/brew" || echo "export HOMEBREW_PREFIX=$SANDBOX/brew"\\n' > "$SANDBOX/stubs/brew"
chmod +x "$SANDBOX/stubs/brew"
INSTALLER
  ;;
  *) exit 1 ;;
esac`,
  dseditgroup: '[ ! -e "$SANDBOX/not-admin" ]',
  sudo: `case "$1" in -k) exit 0 ;; esac
[ "$1 $2" = "-A -v" ] || exit 1
echo "$("$SUDO_ASKPASS")" >> "$SANDBOX/sudo.log"
[ "$("$SUDO_ASKPASS")" = secret ]`,
  'xcode-select': '[ ! -e "$SANDBOX/no-clt" ]',
};

let count = 0;
// A Mac of its own: FLAGS name the files that change the stubs (offline, not-admin, no-clt…), BREW whether Homebrew is
// there already, INSTALLED whether omac is.
function mac({ flags = [], brew = false, installed = false } = {}) {
  const box = path.join(root, `mac-${++count}`);
  const app = path.join(box, 'omac.app/Contents/Resources');
  fs.mkdirSync(app, { recursive: true });
  fs.copyFileSync(path.join(resources, 'askpass.sh'), path.join(app, 'askpass.sh'));
  // Homebrew's own folders moved into the box: on a Mac, the real one would stand for the stub.
  const driver = fs.readFileSync(path.join(resources, 'first-run.sh'), 'utf8');
  fs.writeFileSync(path.join(app, 'first-run.sh'), driver.replace(/\/(opt\/homebrew|usr\/local)\/bin/g, `${box}/$1/bin`));
  fs.chmodSync(path.join(app, 'askpass.sh'), 0o755);
  fs.copyFileSync(path.join(root, 'omac.bundle'), path.join(app, 'omac.bundle'));
  for (const [name, body] of Object.entries(STUBS)) write(path.join(box, 'stubs', name), `#!/bin/sh\n${body}\n`);
  if (brew) {
    const [prefix, repository] = [path.join(box, 'prefix'), path.join(box, 'brew')];
    for (const dir of [prefix, repository]) fs.mkdirSync(dir, { recursive: true });
    write(path.join(box, 'stubs/brew'), `#!/bin/sh\ncase "$1" in --prefix) echo "${prefix}" ;; --repository) echo "${repository}" ;; *) echo "export HOMEBREW_PREFIX=${prefix}" ;; esac\n`);
  }
  for (const flag of flags) write(path.join(box, flag), '', 0o644);
  fs.mkdirSync(path.join(box, 'home'));
  fs.mkdirSync(path.join(box, 'tmp'));
  if (installed) {
    git(box, 'clone', '-q', path.join(root, 'omac.bundle'), path.join(box, 'home/.local/share/omac'));
    write(path.join(box, 'home/.local/bin/omac'), '#!/bin/sh\ncase "$1 $2" in "serve --status") exit 0 ;; "serve --url") echo http://127.0.0.1:7685/#token=abc ;; esac\n');
  }
  return box;
}

function run(box, input = '', args = []) {
  const result = spawnSync('bash', [path.join(box, 'omac.app/Contents/Resources/first-run.sh'), ...args], {
    input, encoding: 'utf8', env: { HOME: path.join(box, 'home'), PATH: `${path.join(box, 'stubs')}:/usr/bin:/bin`, TMPDIR: path.join(box, 'tmp'), SANDBOX: box },
  });
  const markers = result.stdout.split('\n').filter((line) => line.startsWith('::'));
  const read = (file) => { try { return fs.readFileSync(path.join(box, file), 'utf8'); } catch { return ''; } };
  return { ...result, markers, read, log: read('home/Library/Logs/omac/install.log') };
}

// "Installer omac sur ce Mac", chosen on the first window.
const install = (box, input = '') => run(box, input, ['local']);

const WORKER_CONF = 'OMAC_WORKER_URL=https://omac-core.tail1.ts.net:8443\nOMAC_WORKER_TOKEN=5ec7e7\n';
// A Mac that works for a distant omac: omac is installed, joined, and says each of its calls.
function workerMac() {
  const box = mac({ installed: true });
  write(path.join(box, 'home/.local/bin/omac'), '#!/bin/sh\necho "$*" >> "$SANDBOX/omac.log"\n');
  write(path.join(box, 'home/.local/state/omac/worker.env'), WORKER_CONF, 0o600);
  return box;
}

test('a new Mac: the two choices, nothing installed before the person chose', () => {
  const result = run(mac());
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.markers, ['::choose new']);
  assert.equal(result.read('homebrew.log') + result.read('install.log'), '');
});

test('a worker Mac: its omac proposed, nothing installed nor served, its own connection untouched and never told', () => {
  for (const args of [[], ['local'], ['change']]) {
    const box = workerMac();
    const result = run(box, '', args);
    assert.equal(result.status, 0, result.stdout);
    assert.deepEqual(result.markers, ['::choose worker https://omac-core.tail1.ts.net:8443'], args.join());
    assert.equal(result.read('omac.log') + result.read('install.log'), '', 'omac is not run at all');
    assert.equal(result.read('home/.local/state/omac/worker.env'), WORKER_CONF);
    assert.doesNotMatch(result.stdout + result.stderr + result.log, /5ec7e7/);
  }
});

test('the distant omac is remembered without a token, opened at the next launches, changed or left from the menu', () => {
  for (const [box, kind] of [[workerMac(), 'worker'], [mac({ installed: true }), 'installed'], [mac({ brew: true }), 'new']]) {
    const file = path.join(box, 'home/.local/share/omac-app/address');
    assert.equal(run(box, '', ['remember', 'http://omac.tail1.ts.net']).status, 1, 'https only');
    assert.equal(run(box, '', ['remember', 'https://omac.tail1.ts.net/#token=ab12']).status, 1, 'an origin, never a token');
    assert.equal(fs.existsSync(file), false);
    assert.equal(run(box, '', ['remember', 'https://omac.tail1.ts.net:8443']).status, 0);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(run(box).markers, ['::open https://omac.tail1.ts.net:8443']);
    assert.deepEqual(run(box, '', ['change']).markers, [`::choose ${kind} https://omac.tail1.ts.net:8443`, '::back']);
    if (kind === 'worker') continue;
    assert.equal(install(box).markers.at(-1), '::url http://127.0.0.1:7685/#token=abc');
    assert.equal(fs.existsSync(file), false, 'this Mac\'s omac chosen: the distant one is forgotten');
  }
});

test('a new Mac: the password asked once, Homebrew installed through askpass, omac installed from the bundle, then the cockpit', () => {
  const box = mac();
  const result = install(box, 'secret\n');
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.markers, [
    '::step tools running', '::password', '::step omac running', '::step tools done', '::step omac done',
    '::step cockpit running', '::step cockpit done', '::url http://127.0.0.1:7685/#token=abc',
  ]);
  assert.match(result.read('homebrew.log'), /askpass=\S+\/askpass\.sh noninteractive=1/);
  assert.equal(result.read('install.log'), 'install.sh --yes --no-browser\n');
  assert.equal(result.read('serve.log'), 'start\n', 'omac serve started when it was not running');
  const origin = spawnSync('git', ['-C', path.join(box, 'home/.local/share/omac'), 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).stdout.trim();
  assert.equal(origin, path.join(box, 'home/.local/share/omac-app/omac.bundle'), 'omac update pulls from the app\'s bundle');
  assert.match(fs.readFileSync(path.join(box, 'home/.zprofile'), 'utf8'), /eval "\$\(.*brew shellenv\)"/);
  assert.doesNotMatch(result.log, /secret/, 'the password is never in the log');
  assert.match(result.log, /==> Installing jq/, 'install.sh\'s output is in the log');
  assert.deepEqual(fs.readdirSync(path.join(box, 'tmp')), [], 'the password\'s file is gone');
});

test('Homebrew already there: no password asked', () => {
  const result = install(mac({ brew: true }));
  assert.equal(result.status, 0, result.stdout);
  assert.ok(!result.markers.includes('::password'));
  assert.equal(result.read('sudo.log'), '');
});

test('Homebrew there but owned by another account: said with its repository, install.sh never run, nothing chowned', () => {
  const box = mac({ brew: true });
  fs.chmodSync(path.join(box, 'brew'), 0o555);
  const result = install(box);
  fs.chmodSync(path.join(box, 'brew'), 0o755);
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.markers.at(-1), `::fail tools brew-owner ${path.join(box, 'brew')}`);
  assert.equal(result.read('install.log'), '', 'install.sh is not run');
  assert.equal(result.read('sudo.log'), '');
});

test('Intel: the prefix (/usr/local) is root\'s but Homebrew\'s repository is ours: no failure', () => {
  const box = mac({ brew: true });
  fs.chmodSync(path.join(box, 'prefix'), 0o555);
  const result = install(box);
  fs.chmodSync(path.join(box, 'prefix'), 0o755);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.markers.at(-1), '::url http://127.0.0.1:7685/#token=abc');
});

test('a wrong password is asked again, three times at most, then the step stops', () => {
  const box = mac();
  const result = install(box, 'nope\nnope\nnope\n');
  assert.equal(result.status, 1);
  assert.deepEqual(result.markers, ['::step tools running', '::password', '::password retry', '::password retry', '::fail tools password-wrong']);
  assert.equal(result.read('homebrew.log'), '', 'Homebrew is not run without the password');
  const right = install(mac(), 'nope\nsecret\n');
  assert.equal(right.status, 0, right.stdout);
  assert.deepEqual(right.markers.slice(0, 3), ['::step tools running', '::password', '::password retry']);
});

test('each missing piece stops its step on the code the window explains', () => {
  const cases = [
    { flags: ['offline'], fail: '::fail tools offline' },
    { flags: ['not-admin'], fail: '::fail tools not-admin' },
    { input: '\n', fail: '::fail tools password-cancelled' },
    { flags: ['homebrew-fails'], input: 'secret\n', fail: '::fail tools homebrew' },
    { flags: ['no-clt'], brew: true, fail: '::fail tools clt' },
    { flags: ['install-fails'], brew: true, fail: '::fail omac install' },
  ];
  for (const { flags, brew, input, fail } of cases) {
    const result = install(mac({ flags, brew }), input);
    assert.equal(result.status, 1, `${fail}: ${result.stdout}`);
    assert.equal(result.markers.at(-1), fail);
  }
  const box = mac({ brew: true });
  fs.rmSync(path.join(box, 'omac.app/Contents/Resources/omac.bundle'));
  assert.equal(install(box).markers.at(-1), '::fail omac bundle');
});

test('an omac with an address on the Tailscale network opens there, on this Mac\'s own while Tailscale is off', () => {
  for (const [flags, address] of [[[], 'https://mac.example.ts.net/#token=abc'], [['tailscale-off'], 'http://127.0.0.1:7685/#token=abc']]) {
    const box = mac({ installed: true, flags });
    write(path.join(box, 'home/.local/bin/omac'), '#!/bin/sh\ncase "$1 $2" in "serve --status") exit 0 ;; "serve --url") echo https://mac.example.ts.net/#token=abc ;; "serve --local") echo http://127.0.0.1:7685/#token=abc ;; esac\n');
    assert.equal(run(box).markers.at(-1), `::url ${address}`);
  }
});

test('installed: straight to the cockpit, install.sh not run again', () => {
  const box = mac({ installed: true, flags: ['offline'] });
  const result = run(box);
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.markers, ['::step tools done', '::step omac done', '::step cockpit running', '::step cockpit done', '::url http://127.0.0.1:7685/#token=abc']);
  assert.equal(result.read('install.log'), '');
  assert.match(result.log, /::url http:\/\/127\.0\.0\.1:7685\/\n/, 'the cockpit\'s token is not in the log');
});

test('omac linked from a clone elsewhere: straight to the cockpit, never cloned nor reinstalled nor repointed', () => {
  const box = mac({ brew: true });
  const home = path.join(box, 'home');
  git(box, 'clone', '-q', path.join(root, 'omac.bundle'), path.join(home, 'Dev/omac'));
  write(path.join(home, 'Dev/omac/bin/omac'), '#!/bin/sh\ncase "$1 $2" in "serve --status") exit 0 ;; "serve --url") echo http://127.0.0.1:7685/#token=dev ;; esac\n');
  fs.mkdirSync(path.join(home, '.config'), { recursive: true });
  fs.symlinkSync(path.join(home, 'Dev/omac'), path.join(home, '.config/omac'));
  for (const linked of [true, false]) {
    fs.rmSync(path.join(home, '.local/bin'), { recursive: true, force: true });
    if (linked) {
      fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true });
      fs.symlinkSync(path.join(home, 'Dev/omac/bin/omac'), path.join(home, '.local/bin/omac'));
    }
    const result = run(box);
    assert.equal(result.status, 0, result.stdout);
    assert.equal(result.markers.at(-1), '::url http://127.0.0.1:7685/#token=dev');
    assert.equal(result.read('install.log'), '', 'install.sh is not run');
    assert.equal(fs.existsSync(path.join(home, '.local/share/omac')), false, 'no clone of the bundle');
    assert.equal(fs.existsSync(path.join(home, '.local/share/omac-app')), false, 'the bundle is not copied for another clone');
    assert.equal(fs.readlinkSync(path.join(home, '.config/omac')), path.join(home, 'Dev/omac'));
  }
});

test('not a Mac: said at once', () => {
  const box = mac();
  write(path.join(box, 'stubs/uname'), '#!/bin/sh\necho Linux\n');
  assert.deepEqual(run(box).markers, ['::fail tools not-mac']);
});

test('the .dmg is built on a Mac only, and says so elsewhere', () => {
  const box = mac();
  write(path.join(box, 'stubs/uname'), '#!/bin/sh\necho Linux\n');
  const result = spawnSync('bash', [path.join(path.dirname(resources), 'scripts/build-dmg.sh')], {
    encoding: 'utf8', env: { PATH: `${path.join(box, 'stubs')}:/usr/bin:/bin` },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /build-dmg: needs macOS .*Run it on a Mac\./);
});

// A Mac whose omac was cloned from an app of before the public repository (#2106): its bundle holds another history.
function formerMac() {
  const box = mac({ brew: true });
  const home = path.join(box, 'home');
  const former = path.join(box, 'former');
  write(path.join(former, 'install.sh'), 'former\n');
  write(path.join(former, 'private.txt'), 'former\n');
  git(former, 'init', '-q', '-b', 'main');
  git(former, 'add', '.');
  git(former, 'commit', '-q', '-m', 'former');
  const bundle = path.join(home, '.local/share/omac-app/omac.bundle');
  fs.mkdirSync(path.dirname(bundle), { recursive: true });
  git(former, 'bundle', 'create', '-q', bundle, 'main');
  const clone = path.join(home, '.local/share/omac');
  git(box, 'clone', '-q', '-b', 'main', bundle, clone);
  write(path.join(home, '.local/bin/omac'), '#!/bin/sh\necho "$*" >> "$SANDBOX/omac.log"\ncase "$1 $2" in "serve --status") exit 0 ;; "serve --url") echo http://127.0.0.1:7685/#token=abc ;; esac\n');
  const read = (...args) => spawnSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).stdout.trim();
  return { box, clone, bundle, read, next: spawnSync('git', ['-C', source, 'rev-parse', 'main'], { encoding: 'utf8' }).stdout.trim(), before: read('rev-parse', 'HEAD') };
}

test('an app of the public repository on an omac of the former history: moved to it once, the former code kept in a branch', () => {
  const { box, clone, read, next, before } = formerMac();
  write(path.join(clone, 'config.sh'), '# mine\n');
  const result = run(box);
  assert.equal(result.markers.at(-1), '::url http://127.0.0.1:7685/#token=abc', result.stdout);
  assert.equal(read('rev-parse', 'HEAD'), next);
  assert.equal(read('rev-parse', '@{upstream}'), next, 'the next omac update follows the new history');
  assert.equal(read('rev-parse', 'before-public'), before);
  assert.ok(!fs.existsSync(path.join(clone, 'private.txt')));
  assert.equal(fs.readFileSync(path.join(clone, 'config.sh'), 'utf8'), '# mine\n');
  assert.match(result.read('omac.log'), /^update --restart$/m);
  fs.rmSync(path.join(box, 'omac.log'));
  assert.equal(run(box).status, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(box, 'omac.log'), 'utf8'), /update/, 'once');
});

test('a former omac with a commit of its own or a changed file is left as it is, and still opens', () => {
  for (const change of ['commit', 'file']) {
    const { box, clone, bundle, read, before } = formerMac();
    const kept = fs.readFileSync(bundle);
    write(path.join(clone, 'install.sh'), 'mine\n');
    if (change === 'commit') git(clone, 'commit', '-q', '-a', '-m', 'mine');
    const head = read('rev-parse', 'HEAD');
    const result = run(box);
    assert.equal(result.markers.at(-1), '::url http://127.0.0.1:7685/#token=abc');
    assert.match(result.log, /left as it is/);
    assert.equal(read('rev-parse', 'HEAD'), head);
    assert.equal(head === before, change === 'file');
    assert.equal(fs.readFileSync(path.join(clone, 'install.sh'), 'utf8'), 'mine\n');
    assert.deepEqual(fs.readFileSync(bundle), kept);
  }
});

test('build-dmg.sh: the app and its bundle come from the repository named, never from the checkout it runs in', () => {
  const box = path.join(root, 'dmg');
  const [open, own, out] = ['public', 'private', 'out'].map((name) => path.join(box, name));
  const mac = path.dirname(resources);
  for (const repo of [open, own]) {
    for (const file of ['Info.plist', 'assets/AppIcon.png', 'Resources/first-run.sh', 'Resources/askpass.sh', 'scripts/build-dmg.sh']) {
      write(path.join(repo, 'apps/mac', file), fs.readFileSync(path.join(mac, file)));
    }
    write(path.join(repo, 'apps/ios/www/core-address.js'), 'export const A = 1;\n');
    write(path.join(repo, 'apps/mac/Resources/whose.txt'), `${path.basename(repo)}\n`);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', `of the ${path.basename(repo)} one`);
  }
  git(own, 'remote', 'add', 'origin', own);
  const stub = (name, body) => write(path.join(box, 'stubs', name), `#!/bin/sh\n${body}\n`);
  stub('uname', 'echo Darwin');
  stub('swift', 'case "$*" in *--show-bin-path*) echo "$SANDBOX/bin" ;; esac');
  write(path.join(box, 'bin/OmacMac'), 'app\n');
  for (const name of ['sips', 'iconutil', 'codesign']) stub(name, 'exit 0');
  stub('hdiutil', 'for last; do :; done; echo dmg > "$last"');
  const built = spawnSync('bash', [path.join(own, 'apps/mac/scripts/build-dmg.sh'), '--from', open, '--out', out], {
    encoding: 'utf8', env: { HOME: box, PATH: `${path.join(box, 'stubs')}:/usr/bin:/bin`, TMPDIR: box, SANDBOX: box },
  });
  assert.equal(built.status, 0, built.stderr);
  const app = path.join(out, 'omac.app/Contents/Resources');
  assert.equal(fs.readFileSync(path.join(app, 'whose.txt'), 'utf8'), 'public\n');
  git(box, 'clone', '-q', '--mirror', path.join(app, 'omac.bundle'), 'read.git');
  const history = spawnSync('git', ['-C', path.join(box, 'read.git'), 'log', '--all', '--format=%s'], { encoding: 'utf8' }).stdout;
  assert.equal(history, 'of the public one\n');
});
