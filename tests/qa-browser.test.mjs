import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { pack, unpacker } = await import('../packages/code/core/browserWire.ts');
const { formsOf } = await import('../packages/code/core/browserMask.ts');

const home = join(dirname(fileURLToPath(import.meta.url)), '..');
const shell = (script) => execFileSync('bash', ['-c', `OMAC_HOME="${home}"; for f in "$OMAC_HOME"/packages/*/lib/*.sh "$OMAC_HOME"/doctor.sh "$OMAC_HOME"/update.sh "$OMAC_HOME"/uninstall.sh; do . "$f"; done; ${script}`], { encoding: 'utf8' });
const chrome = (() => { try { return shell('proof_chrome'); } catch { return ''; } })();

const page = `<title>fixture</title>
<button onclick="document.getElementById('out').textContent='clicked'">Go</button>
<form onsubmit="event.preventDefault();document.getElementById('out').textContent='sent:'+this.name.value">
<input name="name" aria-label="Name"><button type="submit">Send</button></form><p id="out"></p>`;

const listen = (body = page) => new Promise((resolve) => {
  const server = http.createServer((_, response) => { response.setHeader('content-type', 'text/html'); response.end(body); });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const refIn = (snapshot, label) => {
  const found = snapshot.match(new RegExp(`${label}.*\\[ref=(\\w+)\\]`));
  if (!found) throw new Error(`no ${label} in the browser's snapshot: ${snapshot.slice(0, 600)}`);
  return found[1];
};

const sandboxless = (config) => (process.env.CI ? { ...config, args: [...config.args, '--no-sandbox'] } : config);

function client(config, scratch = '/tmp') {
  const [command, ...args] = [config.command, ...sandboxless(config).args];
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, TMPDIR: scratch } });
  const pending = new Map();
  let buffer = '', next = 0;
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (line.trim()) { const message = JSON.parse(line); pending.get(message.id)?.(message); }
    }
  });
  const request = (method, params) => new Promise((resolve) => {
    pending.set(++next, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: next, method, params })}\n`);
  });
  const call = async (name, args) => (await request('tools/call', { name, arguments: args })).result;
  const text = (result) => result.content.map((part) => part.text ?? '').join('\n');
  return { child, request, call, text };
}

test('the QA browser clicks, fills a form, saves a PNG proof and loads another origin', { skip: !chrome && 'no Chrome-family browser' }, async () => {
  const front = await listen(), other = await listen();
  const origin = `http://127.0.0.1:${front.address().port}`;
  const outside = `http://127.0.0.1:${other.address().port}`;
  const proofs = mkdtempSync(join(tmpdir(), 'omac-qa-browser-'));
  const config = JSON.parse(shell(`qa_browser_config "${proofs}"`)).mcpServers['omac-browser'];
  const browser = client(config);
  try {
    await browser.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    browser.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const tools = (await browser.request('tools/list', {})).result.tools.map((tool) => tool.name);
    const allowed = shell('printf %s "$QA_BROWSER_TOOLS"').split(',').map((name) => name.replace('mcp__omac-browser__', ''));
    assert.deepEqual(allowed.filter((name) => !tools.includes(name)), []);
    assert.equal(allowed.includes('browser_evaluate'), true);
    // The 390 px screenshots of ui.md and the single request's detail: without them, every call asked the user.
    assert.equal(allowed.includes('browser_resize'), true);
    assert.equal(allowed.includes('browser_network_request'), true);
    assert.equal(allowed.some((name) => /run_code/.test(name)), false);

    await browser.call('browser_navigate', { url: origin });
    const snapshot = browser.text(await browser.call('browser_snapshot', {}));
    const ref = (label) => refIn(snapshot, label);
    await browser.call('browser_click', { target: ref('button "Go"') });
    assert.match(browser.text(await browser.call('browser_snapshot', {})), /clicked/);

    await browser.call('browser_fill_form', { fields: [{ name: 'Name', type: 'textbox', target: ref('textbox "Name"'), value: 'omac' }] });
    await browser.call('browser_click', { target: ref('button "Send"') });
    assert.match(browser.text(await browser.call('browser_snapshot', {})), /sent:omac/);

    const fetched = browser.text(await browser.call('browser_evaluate', { function: "async () => (await fetch('/api/ping')).status" }));
    assert.match(fetched, /200/);

    await browser.call('browser_take_screenshot', {});
    assert.equal(readdirSync(proofs).some((file) => file.endsWith('.png')), true);

    const neighbour = browser.text(await browser.call('browser_navigate', { url: outside }));
    assert.doesNotMatch(neighbour, /ERR_BLOCKED_BY_CLIENT/);
    assert.match(browser.text(await browser.call('browser_snapshot', {})), /Go/);
  } finally {
    browser.child.kill();
    front.close(); other.close();
    rmSync(proofs, { recursive: true, force: true });
  }
});

// An agent's TMPDIR (agent_tmpdir) names its worktree: the sockets of Playwright and Chrome under it were past the system's 104 characters.
test('the browser works for an agent whose TMPDIR is long, and leaves no folder behind', { skip: !chrome && 'no Chrome-family browser' }, async () => {
  const front = await listen();
  const proofs = mkdtempSync(join(tmpdir(), 'omac-qa-browser-'));
  const scratch = join(proofs, 'a-worktree-folder-named-after-a-long-issue-title-'.repeat(2));
  mkdirSync(scratch);
  const sockets = () => readdirSync('/tmp').filter((name) => name.startsWith('omac-browser.'));
  const before = sockets();
  const browser = client(JSON.parse(shell(`qa_browser_config "${proofs}"`)).mcpServers['omac-browser'], scratch);
  const ended = new Promise((resolve) => browser.child.on('exit', resolve));
  let mine = [];
  try {
    await browser.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    browser.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    mine = sockets().filter((name) => !before.includes(name));
    await browser.call('browser_navigate', { url: `http://127.0.0.1:${front.address().port}` });
    await browser.call('browser_click', { target: refIn(browser.text(await browser.call('browser_snapshot', {})), 'button "Go"') });
    assert.match(browser.text(await browser.call('browser_snapshot', {})), /clicked/);
  } finally {
    browser.child.kill();
    await ended;
    front.close();
    rmSync(proofs, { recursive: true, force: true });
  }
  assert.notDeepEqual(mine, []);
  assert.deepEqual(sockets().filter((name) => mine.includes(name)), []);
});

test('the QA browser config keeps the profile in memory and names no user profile', () => {
  const args = JSON.parse(shell('qa_browser_config /tmp/proof')).mcpServers['omac-browser'].args;
  assert.ok(args.includes('--isolated') && args.includes('--headless'));
  assert.equal(args.includes('--allowed-origins'), false);
  assert.equal(args.includes('--user-data-dir'), false);
  assert.equal(existsSync(args.find((arg) => arg.endsWith('cli.js'))), true);
});

test('the QA browser logs in by the name of a secret and never shows its value', { skip: !chrome && 'no Chrome-family browser' }, async () => {
  const password = 'pw-7200072-secret';
  const login = `<title>login</title><form onsubmit="event.preventDefault();document.getElementById('out').textContent=this.pass.value==='${password}'?'welcome':'denied'">
<input name="pass" type="password" aria-label="Password"><button type="submit">Log in</button></form><p id="out"></p>`;
  const front = await listen(login);
  const proofs = mkdtempSync(join(tmpdir(), 'omac-qa-browser-'));
  const secrets = join(proofs, 'secrets.env');
  writeFileSync(secrets, `QA_TEST_PASSWORD=${password}\n`);
  const config = JSON.parse(shell(`qa_browser_config "${proofs}" "${secrets}"`)).mcpServers['omac-browser'];
  assert.deepEqual(config.args.slice(-2), ['--secrets', secrets]);
  const browser = client(config);
  const answers = [];
  const seen = async (name, args) => { const result = await browser.call(name, args); answers.push(browser.text(result)); return answers.at(-1); };
  try {
    await browser.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    browser.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    await seen('browser_navigate', { url: `http://127.0.0.1:${front.address().port}` });
    const snapshot = await seen('browser_snapshot', {});
    const ref = (label) => refIn(snapshot, label);
    await seen('browser_type', { target: ref('textbox "Password"'), text: 'QA_TEST_PASSWORD' });
    await seen('browser_click', { target: ref('button "Log in"') });
    assert.match(await seen('browser_snapshot', {}), /welcome/);
    assert.equal(answers.some((answer) => answer.includes(password)), false);
  } finally {
    browser.child.kill();
    front.close();
    rmSync(proofs, { recursive: true, force: true });
  }
});

test('the QA browser config has no --secrets without a secrets file', () => {
  assert.equal(JSON.parse(shell('qa_browser_config /tmp/proof')).mcpServers['omac-browser'].args.includes('--secrets'), false);
});

test('a password with a quote, a $, a # or a \\ is written so that the browser reads it back as typed (#2060)', async () => {
  const { dotenv } = await import(join(home, 'node_modules/playwright-core/lib/utilsBundle.js')).then((bundle) => bundle.default ?? bundle);
  const state = mkdtempSync(join(tmpdir(), 'omac-account-'));
  const set = (value) => execFileSync('bash', ['-c', `OMAC_HOME="${home}"; for f in "$OMAC_HOME"/packages/*/lib/*.sh; do . "$f"; done; project_conf_env_set "${state}" @qa QA_TEST_PASSWORD >/dev/null && cat "$(qa_env_file "${state}")"`],
    { input: `${value}\n`, encoding: 'utf8', env: { ...process.env, XDG_STATE_HOME: join(state, 'state') } });
  try {
    execFileSync('mkdir', ['-p', join(state, 'state/omac')]);
    for (const value of ['plain', `pa'ss$1`, `a#b"c`, `a#b'c`, `a#b'"c`, ' spaced ', `"quoted"`, 'ends\\', '$HOME`x`']) assert.equal(dotenv.parse(set(value)).QA_TEST_PASSWORD, value);
    assert.throws(() => set('a#b\\'));
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

// The cockpit's side of an agent's browser (#2071): its socket, found by the file the gate keeps in the proof folder.
async function cockpit(proofs) {
  const { socket: file } = JSON.parse(readFileSync(join(proofs, '.browser/gate.json'), 'utf8'));
  const socket = net.connect(file);
  const seen = { state: null, frames: 0, jpeg: null, cursors: 0, file };
  const waiting = new Set();
  const packets = unpacker();
  const say = (head) => socket.write(pack(head));
  socket.on('data', (chunk) => {
    for (const { head, body } of packets(chunk)) {
      if (head.type === 'state') seen.state = head.state;
      if (head.type === 'cursor') seen.cursors += 1;
      if (head.type === 'frame') {
        seen.frames += 1;
        seen.jpeg = Buffer.from(body);
        say({ type: 'ack', n: head.n });
      }
      for (const check of waiting) check();
    }
  });
  const until = (test) => new Promise((resolve) => {
    const check = () => { if (test(seen)) { waiting.delete(check); resolve(seen); } };
    waiting.add(check);
    check();
  });
  return { seen, say, until, close: () => socket.destroy() };
}

const filesUnder = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
const start = async (config) => {
  const browser = client(config);
  await browser.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  browser.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  return browser;
};

test("the user sees the agent's page, types in it, and what they typed is in no answer and no file (#2071)", { skip: !chrome && 'no Chrome-family browser' }, async () => {
  // The worst page: it logs each key and sends each start of the word.
  const front = await listen(`<title>Code</title><input aria-label="Code" id="code" oninput="console.log('key '+this.value);fetch('/find?q='+encodeURIComponent(this.value))">
<button onclick="console.log('sent '+code.value);fetch('/api',{method:'POST',body:JSON.stringify({p:code.value})});fetch('/q?p='+encodeURIComponent(code.value));out.textContent='in'">Go</button><p id="out"></p>`);
  const proofs = mkdtempSync(join(tmpdir(), 'omac-qa-browser-'));
  const browser = await start(JSON.parse(shell(`qa_browser_config "${proofs}" "" view`)).mcpServers['omac-browser']);
  const answers = [];
  const call = async (name, args = {}) => { const result = await browser.call(name, args); answers.push(browser.text(result)); return result; };
  let screen;
  try {
    assert.equal(existsSync(join(proofs, '.browser')), false);
    await call('browser_navigate', { url: `http://127.0.0.1:${front.address().port}/shop?token=t0ken` });
    screen = await cockpit(proofs);
    // macOS allows 104 characters, and /tmp is /private/tmp there.
    assert.ok(`/private${screen.seen.file}`.length < 104);
    await screen.until((seen) => seen.state);
    assert.equal(screen.seen.frames, 0);
    screen.say({ type: 'watch', on: true, panel: { width: 640, height: 600 } });
    await screen.until((seen) => seen.frames && seen.state.size.height === 1200);
    assert.equal(screen.seen.jpeg.subarray(0, 2).toString('hex'), 'ffd8');
    await call('browser_click', { target: refIn(browser.text(await call('browser_snapshot')), 'textbox "Code"') });
    await screen.until((seen) => seen.cursors);

    const typed = `p"a/s &é'1`;
    screen.say({ type: 'take', screen: 'mac' });
    await screen.until((seen) => seen.state.who === 'user');
    const held = call('browser_snapshot');
    const frames = screen.seen.frames;
    screen.say({ type: 'input', screen: 'phone', events: [{ kind: 'text', text: 'intruder' }] });
    screen.say({ type: 'input', screen: 'mac', events: [...typed].map((text) => ({ kind: 'text', text })) });
    await screen.until((seen) => seen.frames > frames);
    screen.say({ type: 'give', screen: 'mac' });
    const answer = await held;
    assert.equal(!!answer.isError, false);
    assert.match(browser.text(answer), /has just given it back[^]*textbox "Code".*<typed by the user>/);
    assert.doesNotMatch(browser.text(answer), /intruder/);
    await call('browser_click', { target: refIn(browser.text(answer), 'button "Go"') });
    const listed = browser.text(await call('browser_network_requests'));
    assert.doesNotMatch(listed, /find/);
    for (const [, index] of listed.matchAll(/^(\d+)\. /gm)) await call('browser_network_request', { index: Number(index) });
    await call('browser_console_messages', { level: 'info' });
    assert.match(browser.text(await call('browser_evaluate', { function: '() => getComputedStyle(code).webkitTextSecurity + code.value' })), /disc<typed by the user>/);
    await call('browser_evaluate', { function: '() => code.value', filename: join(proofs, 'value.json') });
    await call('browser_take_screenshot');
    await call('browser_close');
    await screen.until((seen) => seen.state.live === 'closed');
    const files = filesUnder(proofs);
    assert.ok(['.yml', '.log', 'value.json', 'last.json', 'last.jpg'].every((end) => files.some((file) => file.endsWith(end))), files.join(' '));
    // Each start of the word past three characters, as the page logged it, and the whole in each of its forms.
    const wanted = [...formsOf(typed), ...[4, 5, 6, 7, 8, 9].flatMap((length) => formsOf(typed.slice(0, length)))];
    for (const text of [...answers, ...files.map((file) => readFileSync(file, 'utf8'))]) for (const form of wanted) assert.equal(text.includes(form), false, `${form} in ${text.slice(0, 500)}`);
    assert.doesNotMatch(readFileSync(join(proofs, '.browser/last.json'), 'utf8'), /t0ken/);
  } finally {
    screen?.close();
    const ended = new Promise((resolve) => browser.child.on('exit', resolve));
    browser.child.stdin.end();
    await ended;
    front.close();
    assert.equal(existsSync(join(proofs, '.browser/gate.json')), false);
    rmSync(proofs, { recursive: true, force: true });
  }
  assert.equal(existsSync(dirname(screen.seen.file)), false);
});

// The pixels a JPEG is wide, from its frame header.
const widthOf = (jpeg) => {
  for (let at = 2; at < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2)) if ([0xc0, 0xc1, 0xc2].includes(jpeg[at + 1])) return jpeg.readUInt16BE(at + 7);
  return 0;
};

test('the page is seen sharp without knowing it, and a browser closed at rest opens again signed in (#2079)', { skip: !chrome && 'no Chrome-family browser' }, async () => {
  const front = http.createServer((request, response) => {
    const known = /sid=s3cret-sid/.test(request.headers.cookie ?? '');
    response.setHeader('content-type', 'text/html');
    if (request.url === '/login') response.setHeader('set-cookie', 'sid=s3cret-sid; HttpOnly');
    response.end(`<title>Desk</title><p>${known ? 'signed in' : 'signed out'} <b id="kept"></b></p><button>Go</button><script>
      let resized = 0; addEventListener('resize', () => resized++);
      if (location.pathname === '/login') localStorage.setItem('kept', 's3cret-local');
      kept.textContent = localStorage.getItem('kept') ? 'with its storage' : '';</script>`);
  });
  await new Promise((resolve) => front.listen(0, '127.0.0.1', resolve));
  const state = mkdtempSync(join(tmpdir(), 'omac-qa-browser-'));
  const proofs = join(state, 'proof/x');
  mkdirSync(join(state, 'agents'));
  mkdirSync(proofs, { recursive: true });
  writeFileSync(join(state, 'agents/desk'), 'working 1 s 1 1 hook\n');
  // The gate's clock goes on by what this file says.
  writeFileSync(join(state, 'later'), '0');
  writeFileSync(join(state, 'clock.mjs'), `import fs from 'node:fs'; const real = Date.now; Date.now = () => real() + Number(fs.readFileSync(${JSON.stringify(join(state, 'later'))}, 'utf8'));`);
  const config = JSON.parse(shell(`qa_browser_config "${proofs}" "" view`)).mcpServers['omac-browser'];
  const browser = await start({ command: 'env', args: ['OMAC_AGENT_NAME=desk', `NODE_OPTIONS=--import=${join(state, 'clock.mjs')}`, config.command, ...config.args] });
  const origin = `http://127.0.0.1:${front.address().port}`;
  const seenByPage = async () => browser.text(await browser.call('browser_evaluate', { function: '() => [devicePixelRatio, innerWidth, innerHeight, resized].join()' })).match(/"([\d.,]+)"/)[1];
  const png = async () => Buffer.from((await browser.call('browser_take_screenshot', {})).content.find((part) => part.type === 'image').data, 'base64');
  let screen;
  try {
    await browser.call('browser_navigate', { url: `${origin}/login` });
    await browser.call('browser_navigate', { url: `${origin}/desk?token=t0ken` });
    screen = await cockpit(proofs);
    const [page, picture] = [await seenByPage(), await png()];
    assert.equal(page, '1,1280,720,0');
    screen.say({ type: 'watch', on: true, panel: { width: 1280, height: 720, density: 2 } });
    await screen.until((seen) => seen.jpeg && widthOf(seen.jpeg) === 2560);
    assert.equal(await seenByPage(), page);
    assert.deepEqual(await png(), picture);
    // Once the gate has heard it: a time that jumped before would count from there.
    const frames = screen.seen.frames;
    screen.say({ type: 'watch', on: false });
    screen.say({ type: 'take', screen: 'mac' });
    screen.say({ type: 'give', screen: 'mac' });
    await screen.until((seen) => seen.state.history.at(-1)?.kind === 'give');
    assert.equal(screen.seen.frames, frames);
    writeFileSync(join(state, 'agents/desk'), `done ${Math.floor(Date.now() / 1000)} s 1 2 hook\n`);
    writeFileSync(join(state, 'later'), String(11 * 60_000));
    await screen.until((seen) => seen.state?.asleep);
    const folder = dirname(screen.seen.file);
    const chromes = () => execFileSync('ps', ['-A', '-o', 'args='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`${folder}/`));
    for (let tries = 0; chromes().length && tries < 200; tries++) execFileSync('sleep', ['0.05']);
    assert.deepEqual(chromes(), []);
    assert.equal(screen.seen.state.url, `${origin}/desk`);
    for (const file of [...filesUnder(proofs), ...filesUnder(folder)]) assert.doesNotMatch(readFileSync(file, 'latin1'), /s3cret/, file);
    assert.doesNotMatch(readFileSync(join(proofs, '.browser/last.json'), 'utf8'), /t0ken/);
    assert.match(browser.text(await browser.call('browser_click', { target: 'e2', element: 'Go' })), /no longer there/);
    const back = browser.text(await browser.call('browser_snapshot'));
    assert.match(back, /opened again for this call[^]*signed in[^]*with its storage/);
    await screen.until((seen) => seen.state.live === 'open' && !seen.state.asleep);
  } finally {
    screen?.close();
    const ended = new Promise((resolve) => browser.child.on('exit', resolve));
    browser.child.stdin.end();
    await ended;
    front.close();
    rmSync(state, { recursive: true, force: true });
  }
});

test('a browser killed outright leaves no process, and the maintenance removes its folder (#2071)', { skip: !chrome && 'no Chrome-family browser' }, async () => {
  const front = await listen();
  const proofs = mkdtempSync(join(tmpdir(), 'omac-qa-browser-'));
  const browser = await start(JSON.parse(shell(`qa_browser_config "${proofs}" "" view`)).mcpServers['omac-browser']);
  try {
    await browser.call('browser_navigate', { url: `http://127.0.0.1:${front.address().port}` });
    const { socket, pid } = JSON.parse(readFileSync(join(proofs, '.browser/gate.json'), 'utf8'));
    const folder = dirname(socket);
    const chromes = () => execFileSync('ps', ['-A', '-o', 'args='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`${folder}/`));
    assert.notDeepEqual(chromes(), []);
    const ended = new Promise((resolve) => browser.child.on('exit', resolve));
    browser.child.kill('SIGKILL');
    process.kill(pid, 'SIGKILL');
    await ended;
    // Chrome sees its pipe close and stops by itself.
    for (let tries = 0; chromes().length && tries < 200; tries++) execFileSync('sleep', ['0.05']);
    assert.deepEqual(chromes(), []);
    assert.equal(existsSync(folder), true);
    shell('agent_browser_tmp_sweep');
    assert.equal(existsSync(folder), false);
  } finally {
    front.close();
    rmSync(proofs, { recursive: true, force: true });
  }
});

test('the QA run keeps the browser it had: only a task\'s agent is seen in the cockpit (#2071)', () => {
  const args = (command) => JSON.parse(shell(command)).mcpServers['omac-browser'].args;
  assert.equal(args('qa_browser_config /tmp/proof').includes('--view'), false);
  const seen = args('qa_browser_config /tmp/proof "" view');
  assert.deepEqual(seen.slice(1, 3), ['--view', '/tmp/proof/.browser']);
  assert.deepEqual(seen.toSpliced(1, 2), args('qa_browser_config /tmp/proof'));
});
