// The Mac app's installation window, its pure part, run on Linux: the lines of first-run.sh and install.sh read into
// the state of the three steps, a message for every failure the driver can print, and the window's tokens the cockpit's.
//   node --test apps/mac/tests/installer.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repo = path.dirname(path.dirname(app));
const context = vm.createContext({ URL });
for (const file of ['messages.js', 'installer.js', 'links.js']) vm.runInContext(fs.readFileSync(path.join(app, 'Resources', file), 'utf8'), context, { filename: file });
// The iPhone app's rule for an address, put in the page as build-dmg.sh does.
vm.runInContext(fs.readFileSync(path.join(repo, 'apps/ios/www/core-address.js'), 'utf8').replace(/^export /gm, ''), context);
const { OmacInstaller: installer, OmacMessages: messages, OmacLinks: links } = context;
// Objects of the page's realm, compared as plain values.
const plain = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));
const feed = (lines, state = installer.initial()) => lines.reduce(installer.reduce, state);
const states = (state) => Object.fromEntries(installer.STEPS.map((step) => [step, state.steps[step].state]));

test('install.sh\'s "==>" lines name what each step does', () => {
  const cases = [
    ['==> Installing jq: reads GitHub\'s and the agents\' answers', { step: 'tools', text: 'jq' }],
    ['==> Installing node: OMAC Core runs on it', { step: 'tools', text: 'node' }],
    ['==> Installing terminal-notifier: OMAC\'s notifications in macOS', { step: 'tools', text: 'terminal-notifier' }],
    ['==> Installing claude with its own installer', { step: 'tools', key: 'claude' }],
    ['==> Installing Homebrew (and the Command Line Tools when they are missing)', { step: 'tools', key: 'Homebrew' }],
    ['==> Installing OMAC Core\'s packages', { step: 'omac', key: 'Core' }],
    ['==> Building the cockpit', { step: 'omac', key: 'cockpit' }],
    ['==> Linking /Users/a/.local/share/omac → /Users/a/.config/omac', { step: 'omac', key: 'link' }],
    ['==> Cloning omac into /Users/a/.local/share/omac', { step: 'omac', key: 'clone' }],
    ['\x1b[1;32m==>\x1b[0m Building the cockpit', null],
    [' warn brew install gh failed: omac doctor says what is missing', null],
    ['Downloading https://ghcr.io/v2/homebrew/core/jq', null],
  ];
  for (const [line, expected] of cases) assert.deepEqual(plain(installer.detailFor(line)) ?? null, expected ?? null, line);
  for (const { key } of cases.map(([, expected]) => expected ?? {})) if (key) assert.ok(messages.details[key], `no words for ${key}`);
});

test('a new Mac\'s run, line by line: running with what it does, then done, then the address', () => {
  let state = feed(['::step tools running', '::password']);
  assert.equal(state.password, 'first');
  state = feed(['\x1b[1;32m==>\x1b[0m Installing jq: reads answers', '::step omac running', '==> Building the cockpit'], state);
  assert.deepEqual(states(state), { tools: 'running', omac: 'running', cockpit: 'pending' });
  assert.equal(installer.statusText(state.steps.tools), 'En cours · jq', 'the colours of install.sh are stripped before reading');
  assert.equal(installer.statusText(state.steps.omac), 'En cours · Construction du cockpit');
  assert.equal(installer.statusText(state.steps.cockpit), 'À venir');
  state = feed(['::step tools done', '::step omac done', '::step cockpit running', '::step cockpit done', '::url http://127.0.0.1:7685/#token=abc'], state);
  assert.deepEqual(states(state), { tools: 'done', omac: 'done', cockpit: 'done' });
  assert.equal(installer.statusText(state.steps.tools), 'Fait');
  assert.equal(state.url, 'http://127.0.0.1:7685/#token=abc');
  assert.equal(state.password, null);
  assert.deepEqual(plain(state.log), ['==> Installing jq: reads answers', '==> Building the cockpit'], 'markers stay out of the log');
});

test('a failure stops its step and what ran beside it, and says what to do; Retry starts clean', () => {
  const state = feed(['::step tools running', '::step omac running', 'npm ERR! network', '::fail omac install']);
  assert.deepEqual(states(state), { tools: 'pending', omac: 'failed', cockpit: 'pending' });
  assert.deepEqual(plain(state.failure), { step: 'omac', code: 'install' });
  assert.equal(installer.statusText(state.steps.omac), 'Échec');
  assert.equal(installer.failureText('install').title, 'omac ne s’est pas installé');
  assert.equal(installer.failureText('clt').action.name, 'installCLT');
  assert.equal(installer.failureText('something new'), messages.failures.unknown);
  assert.equal(feed(['::step tools running'], state).failure, null);
});

test('Homebrew owned by another account: the fix names its prefix, the command to run, and Retry', () => {
  const words = installer.failureText('brew-owner');
  assert.match(words.fix, /sudo chown -R \$USER \/opt\/homebrew\b/);
  assert.match(words.fix, /administrat/);
  assert.match(words.fix, /Réessayer/);
  const state = feed(['::step tools running', '::fail tools brew-owner /usr/local']);
  assert.deepEqual(plain(state.failure), { step: 'tools', code: 'brew-owner', path: '/usr/local' });
  assert.match(installer.failureText('brew-owner', '/usr/local').fix, /sudo chown -R \$USER \/usr\/local\b/);
});

test('a link stays in the app when it is the cockpit\'s or this Mac\'s, goes to the browser when it leaves, waits when blank', () => {
  const hosts = ['Marie-MBP.local'];
  const cases = [
    ['http://127.0.0.1:7685/#token=abc', 'http://127.0.0.1:7685/settings', 'app'],
    ['http://127.0.0.1:7685/#token=abc', 'http://localhost:9000/x', 'app'],
    ['http://127.0.0.1:7685/#token=abc', 'http://[::1]:7685/', 'app'],
    ['http://127.0.0.1:7685/#token=abc', 'http://marie-mbp:7685/', 'app'],
    ['http://127.0.0.1:7685/#token=abc', 'http://marie-mbp.local:7685/settings', 'app'],
    ['https://marie-mbp.tail1234.ts.net/#token=abc', 'https://marie-mbp.tail1234.ts.net/settings?tab=a', 'app'],
    ['https://marie-mbp.tail1234.ts.net:443/#token=abc', 'https://MARIE-MBP.tail1234.ts.net/x', 'app'],
    ['https://marie-mbp.tail1234.ts.net/#token=abc', 'http://marie-mbp.tail1234.ts.net/x', 'browser'],
    ['https://marie-mbp.tail1234.ts.net/#token=abc', 'https://marie-mbp.tail1234.ts.net:8443/x', 'browser'],
    ['http://100.64.0.3:7685/#token=abc', 'http://100.64.0.3:7685/projects', 'app'],
    ['http://127.0.0.1:7685/#token=abc', 'http://100.64.0.3:7685/projects', 'browser'],
    ['http://127.0.0.1:7685/#token=abc', 'https://claude.ai/oauth/authorize?code=1', 'browser'],
    ['http://127.0.0.1:7685/#token=abc', 'https://accounts.google.com/o/oauth2/auth', 'browser'],
    ['http://127.0.0.1:7685/#token=abc', 'https://127.0.0.1.example.com/', 'browser'],
    ['', 'https://github.com/oma-suite/omac', 'browser'],
    ['http://127.0.0.1:7685/#token=abc', 'mailto:someone@example.com', 'browser'],
    ['http://127.0.0.1:7685/#token=abc', 'about:blank', 'wait'],
    ['http://127.0.0.1:7685/#token=abc', '', 'wait'],
    ['http://127.0.0.1:7685/#token=abc', 'file:///Applications/omac.app/Contents/Resources/installer.html', 'app'],
    ['http://127.0.0.1:7685/#token=abc', 'blob:http://127.0.0.1:7685/0f1e', 'app'],
  ];
  for (const [cockpit, url, expected] of cases) assert.equal(links.destination(url, cockpit, hosts), expected, `${url} from ${cockpit}`);
});

test('a distant omac: only its own address stays in the window, this Mac\'s goes to the browser too', () => {
  const cockpit = 'https://omac.tail1.ts.net:8443/#token=abc';
  const cases = [
    ['https://omac.tail1.ts.net:8443/settings', 'app'],
    ['https://omac.tail1.ts.net:15173/', 'browser'],
    ['https://omac.tail1.ts.net/', 'browser'],
    ['http://127.0.0.1:3000/', 'browser'],
    ['http://marie-mbp.local:3000/', 'browser'],
    ['https://claude.ai/oauth/authorize?code=1', 'browser'],
    ['about:blank', 'wait'],
    ['file:///Applications/omac.app/Contents/Resources/installer.html', 'app'],
  ];
  for (const [url, expected] of cases) assert.equal(links.destination(url, cockpit, ['Marie-MBP.local'], true), expected, url);
});

test('a file is saved, a page is shown: the link asks for it, the server attaches it, or the view cannot draw it', () => {
  const cases = [
    [true, '', true, true],
    [false, 'attachment; filename="a.pdf"', true, true],
    [false, 'ATTACHMENT', true, true],
    [false, ' attachment ; filename="a.csv"', true, true],
    [false, '', false, true],
    [false, 'inline; filename="a.zip"', false, true],
    [false, 'inline; filename="attachment.png"', true, false],
    [false, 'attachments', true, false],
    [false, '', true, false],
    [false, null, true, false],
  ];
  for (const [asked, disposition, shown, expected] of cases) assert.equal(links.downloads(asked, disposition, shown), expected, `${asked} ${disposition} ${shown}`);
});

test('the launch\'s markers open the right screen: the choice, the connection, the wait, unreachable', () => {
  assert.equal(installer.initial().view, 'starting', 'nothing drawn before the first marker: no flash of the installation');
  assert.equal(feed(['::fail tools not-mac']).view, 'steps');
  assert.equal(feed(['::choose new']).view, 'choice');
  assert.equal(feed(['::choose installed https://omac.tail1.ts.net', '::back']).view, 'choice');
  const worker = feed(['::choose worker https://omac.tail1.ts.net']);
  assert.deepEqual([worker.view, worker.address, worker.back], ['connect', 'https://omac.tail1.ts.net', false]);
  assert.equal(feed(['::back'], worker).back, true);
  const opening = feed(['::open https://omac.tail1.ts.net'], worker);
  assert.equal(opening.view, 'connecting');
  assert.equal(feed(['::unreachable'], opening).view, 'unreachable');
  assert.equal(feed(['::open https://omac.tail1.ts.net'], feed(['::unreachable'], opening)).view, 'connecting', 'Retry');
  assert.equal(feed(['::step tools running'], feed(['::choose new'])).view, 'steps');
});

test('an address typed: the iPhone app\'s rule, each refusal in words, never omac\'s inner names', () => {
  assert.equal(context.readCoreAddress('https://omac.tail1.ts.net:8443/#token=ab12').open, 'https://omac.tail1.ts.net:8443/#token=ab12');
  for (const [typed, error] of [['', 'empty'], ['http://omac.tail1.ts.net', 'insecure'], ['localhost', 'invalid']]) {
    assert.equal(context.readCoreAddress(typed).error, error);
    assert.ok(messages.connect.problems[error], error);
  }
  assert.doesNotMatch(JSON.stringify([messages.choice, messages.connect, messages.connecting, messages.unreachable]), /\b(core|worker)\b/i);
});

test('lines the window does not know change nothing but the log, which keeps its last 400 lines', () => {
  const state = feed(['::step nowhere running', '::fail nowhere offline', '::url javascript:alert(1)', '::bogus']);
  assert.deepEqual(states(state), { tools: 'pending', omac: 'pending', cockpit: 'pending' });
  assert.equal(state.failure, null);
  assert.equal(state.url, null);
  assert.equal(feed(Array.from({ length: 450 }, (_, index) => `line ${index}`)).log.length, 400);
});

test('every failure first-run.sh can print has its words', () => {
  const driver = fs.readFileSync(path.join(app, 'Resources/first-run.sh'), 'utf8');
  const codes = [...driver.matchAll(/\bfail (tools|omac|cockpit) ([a-z-]+)/g)].map((match) => match[2]);
  assert.ok(codes.length >= 8, codes.join(' '));
  for (const code of new Set(codes)) {
    const words = messages.failures[code];
    assert.ok(words?.title && words?.fix, `no message for ${code}`);
  }
});

test('the window\'s tokens are the cockpit\'s Void ones', () => {
  const read = (file) => fs.readFileSync(file, 'utf8');
  const tokens = (css) => Object.fromEntries([...css.match(/:root\s*\{([^}]*)\}/)[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)]
    .map(([, name, value]) => [name, value.trim()]));
  const cockpit = tokens(read(path.join(repo, 'packages/cockpit/serve/web/app.css')));
  const window = tokens(read(path.join(app, 'Resources/installer.css')));
  assert.ok(Object.keys(window).length > 20);
  for (const [name, value] of Object.entries(window)) assert.equal(value, cockpit[name], name);
});
