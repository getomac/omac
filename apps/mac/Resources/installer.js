// omac for Mac — the installation window: what first-run.sh prints, read line by line into the state of its three
// steps (the pure part, OmacInstaller, tested by apps/mac/tests/installer.test.mjs), then drawn. The app hands each
// line to window.omacInstall.line(text) and gets the buttons back through webkit.messageHandlers.omac. The same window
// asks which omac to open and says a distant one's connection (`view`); an address typed is read by the iPhone app's
// rule, readCoreAddress (apps/ios/www/core-address.js, copied beside this file by build-dmg.sh).
(() => {
  const STEPS = ['tools', 'omac', 'cockpit'];
  const LOG_LINES = 400;
  const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

  // view: 'starting' (nothing yet), 'steps' (this Mac's omac), 'choice', 'connect', 'connecting' or 'unreachable'; kind, address and back are
  // ::choose's and ::back's.
  const initial = () => ({
    view: 'starting',
    kind: 'new',
    address: '',
    back: false,
    steps: Object.fromEntries(STEPS.map((step) => [step, { state: 'pending', detail: '' }])),
    failure: null,
    password: null,
    url: null,
    log: [],
  });

  // detailFor(TEXT): the step and the words of what install.sh (or first-run.sh) says it does, from its "==> " lines;
  // null for any other line.
  function detailFor(text) {
    const said = /^==> (.*)$/.exec(text);
    if (!said) return null;
    const what = said[1];
    if (/^Installing Homebrew\b/.test(what)) return { step: 'tools', key: 'Homebrew' };
    if (/^Installing OMAC Core's packages/.test(what)) return { step: 'omac', key: 'Core' };
    if (/^Building the cockpit/.test(what)) return { step: 'omac', key: 'cockpit' };
    if (/^Linking /.test(what)) return { step: 'omac', key: 'link' };
    if (/^Cloning omac/.test(what)) return { step: 'omac', key: 'clone' };
    if (/^Installing claude\b/.test(what)) return { step: 'tools', key: 'claude' };
    const tool = /^Installing ([A-Za-z0-9._-]+):/.exec(what);
    if (tool) return { step: 'tools', text: tool[1] };
    return null;
  }

  // reduce(STATE, LINE): the state after one line of first-run.sh; STATE is not changed.
  function reduce(state, line) {
    const next = { ...state, steps: { ...state.steps }, log: state.log };
    const text = String(line).replace(ANSI, '').replace(/\r$/, '');
    const marker = /^::(\S+)\s*(.*)$/.exec(text);
    if (!marker) {
      next.log = [...state.log, text].slice(-LOG_LINES);
      const detail = detailFor(text);
      if (detail && next.steps[detail.step].state === 'running') {
        const words = detail.key ? globalThis.OmacMessages?.details?.[detail.key] ?? detail.key : detail.text;
        next.steps[detail.step] = { ...next.steps[detail.step], detail: words };
      }
      return next;
    }
    const [kind, rest] = [marker[1], marker[2].trim()];
    const [first, second, ...more] = rest.split(/\s+/);
    if (kind === 'step' && STEPS.includes(first) && (second === 'running' || second === 'done')) {
      next.view = 'steps';
      next.steps[first] = { state: second, detail: '' };
      if (second === 'running') next.failure = null;
    } else if (kind === 'fail' && STEPS.includes(first)) {
      // A step that ran beside it (the tools, while install.sh also builds omac) stops with it: Retry runs it again.
      next.view = 'steps';
      for (const name of STEPS) if (next.steps[name].state === 'running') next.steps[name] = { state: 'pending', detail: '' };
      next.steps[first] = { ...next.steps[first], state: 'failed' };
      next.failure = { step: first, code: second || 'unknown', ...(more.length ? { path: more.join(' ') } : {}) };
      next.password = null;
    } else if (kind === 'password') {
      next.password = first === 'retry' ? 'retry' : 'first';
    } else if (kind === 'url' && /^https?:\/\//.test(rest)) {
      next.url = rest;
      next.password = null;
    } else if (kind === 'choose' && ['worker', 'installed', 'new'].includes(first)) {
      Object.assign(next, { view: first === 'worker' ? 'connect' : 'choice', kind: first, address: second ?? '', back: false });
    } else if (kind === 'back') {
      next.back = true;
    } else if (kind === 'open') {
      Object.assign(next, { view: 'connecting', address: rest });
    } else if (kind === 'unreachable') {
      next.view = 'unreachable';
    }
    return next;
  }

  // failureText(CODE, PATH): what is missing and how to fix it (naming PATH, else the message's own), with its extra
  // button if any.
  function failureText(code, path) {
    const failures = globalThis.OmacMessages.failures;
    const words = failures[code] ?? failures.unknown;
    const where = path || words.path;
    return where ? { ...words, fix: words.fix.split('{path}').join(where) } : words;
  }

  // statusText(STEP): the words on a step's right.
  function statusText(step) {
    const messages = globalThis.OmacMessages;
    if (step.state === 'running' && step.detail) return `${messages.states.running} · ${step.detail}`;
    return messages.states[step.state];
  }

  globalThis.OmacInstaller = { STEPS, initial, reduce, detailFor, failureText, statusText };

  if (typeof document === 'undefined') return;

  // ── The page ──────────────────────────────────────────────────────────────
  const messages = globalThis.OmacMessages;
  let state = initial();
  const $ = (selector) => document.querySelector(selector);
  const post = (action, more) => globalThis.webkit?.messageHandlers?.omac?.postMessage({ action, ...more });
  const show = (view) => { state = { ...state, view }; draw(); };

  function connect() {
    const address = readCoreAddress($('#address').value);
    $('#problem').textContent = address.error ? messages.connect.problems[address.error] : '';
    $('#address').setAttribute('aria-invalid', String(Boolean(address.error)));
    if (address.error) { $('#address').focus(); return; }
    state = { ...state, address: address.origin };
    show('connecting');
    post('connect', { origin: address.origin, open: address.open });
  }

  // The title, the words and the fields of the view just opened: once, so that nothing typed is lost.
  let shown = '';
  function open(view) {
    shown = view;
    $('main').hidden = view === 'starting';
    if (view === 'starting') return;
    const heads = {
      steps: messages,
      choice: messages.choice,
      connect: { ...messages.connect, intro: state.kind === 'worker' ? messages.connect.known : messages.connect.intro },
      connecting: { title: messages.connecting.title, intro: '' },
      unreachable: { title: messages.unreachable.title, intro: messages.unreachable.fix },
    };
    document.title = heads[view].title;
    $('h1').textContent = heads[view].title;
    $('.intro').textContent = heads[view].intro;
    $('.intro').hidden = !heads[view].intro;
    for (const section of document.querySelectorAll('.view')) section.hidden = section.dataset.view !== view;
    if (view === 'connect') {
      $('#address').value = state.address;
      $('#address').removeAttribute('aria-invalid');
      $('#problem').textContent = '';
      $('#address').focus();
    }
  }

  function draw() {
    if (shown !== state.view) open(state.view);
    const here = messages.choice.here[state.kind];
    if (here) { $('.here .name').textContent = here.name; $('.here .hint').textContent = here.hint; }
    $('.choice-cancel').hidden = !state.back;
    $('.connect-back').hidden = state.kind === 'worker' && !state.back;
    $('.connect-back').textContent = state.kind === 'worker' ? messages.connect.cancel : messages.connect.back;
    for (const where of document.querySelectorAll('.where')) where.textContent = state.address;
    for (const name of STEPS) {
      const row = $(`[data-step="${name}"]`);
      const step = state.steps[name];
      row.dataset.state = step.state;
      row.querySelector('.status').textContent = name === 'tools' && state.password && step.state === 'running'
        ? `${messages.states.running} · ${messages.password}` : statusText(step);
    }
    const failure = state.failure && failureText(state.failure.code, state.failure.path);
    $('.failure').hidden = !failure;
    if (failure) {
      $('.failure-title').textContent = failure.title;
      $('.failure-fix').textContent = failure.fix;
      const action = $('.failure-action');
      action.hidden = !failure.action;
      if (failure.action) { action.textContent = failure.action.label; action.dataset.action = failure.action.name; }
      $('.log').open = true;
    }
    $('.opening').hidden = !state.url;
    const log = $('.log-lines');
    const follow = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
    log.textContent = state.log.join('\n');
    if (follow) log.scrollTop = log.scrollHeight;
  }

  function fill() {
    $('.distant .name').textContent = messages.choice.distant.name;
    $('.distant .hint').textContent = messages.choice.distant.hint;
    $('.choice-cancel').textContent = messages.choice.cancel;
    $('.connect label').textContent = messages.connect.label;
    $('#address').placeholder = messages.connect.placeholder;
    $('#help').textContent = messages.connect.help;
    $('.connect .primary').textContent = messages.connect.submit;
    $('.connecting .name').textContent = messages.connecting.status;
    $('.unreachable-retry').textContent = messages.unreachable.retry;
    $('.unreachable-change').textContent = messages.unreachable.change;
    $('.here').addEventListener('click', () => post('local'));
    $('.distant').addEventListener('click', () => show('connect'));
    $('.choice-cancel').addEventListener('click', () => post('back'));
    $('.connect').addEventListener('submit', (event) => { event.preventDefault(); connect(); });
    $('.connect-back').addEventListener('click', () => (state.kind === 'worker' ? post('back') : show('choice')));
    $('.unreachable-retry').addEventListener('click', () => post('retry'));
    $('.unreachable-change').addEventListener('click', () => post('change'));
    for (const name of STEPS) {
      const row = $(`[data-step="${name}"]`);
      row.querySelector('.name').textContent = messages.steps[name].name;
      row.querySelector('.hint').textContent = messages.steps[name].hint;
    }
    $('.retry').textContent = messages.retry;
    $('.log summary').textContent = messages.log;
    $('.open-log').textContent = messages.openLog;
    $('.opening').textContent = messages.opening;
    $('.retry').addEventListener('click', () => post('retry'));
    $('.failure-action').addEventListener('click', (event) => post(event.currentTarget.dataset.action));
    $('.open-log').addEventListener('click', () => post('openLog'));
  }

  globalThis.omacInstall = {
    line(text) { state = reduce(state, text); draw(); },
    reset() { state = initial(); draw(); },
  };

  // ?demo=running|password|failed-CODE|done|choice|installed|connect|invalid|connecting|unreachable: a state forced, for screenshots outside the app.
  const DEMO_START = ['::step tools running', '==> Installing jq: reads GitHub\'s and the agents\' answers',
    '::step omac running', '==> Building the cockpit'];
  const DEMO_ADDRESS = 'https://mon-omac.exemple.ts.net:8443';
  const DEMO_VIEWS = {
    choice: ['::choose new'],
    installed: [`::choose installed ${DEMO_ADDRESS}`, '::back'],
    connect: [`::choose worker ${DEMO_ADDRESS}`],
    invalid: ['::choose worker http://mon-omac.exemple.ts.net'],
    connecting: [`::open ${DEMO_ADDRESS}`],
    unreachable: [`::open ${DEMO_ADDRESS}`, '::unreachable'],
  };
  function demo(name) {
    if (DEMO_VIEWS[name]) { state = DEMO_VIEWS[name].reduce(reduce, state); return; }
    const lines = ['==> Installing Homebrew (and the Command Line Tools when they are missing)', '==> Downloading and installing Homebrew...'];
    if (name === 'password') lines.push('::step tools running', '::password');
    else if (name === 'running') lines.push(...DEMO_START);
    else if (name === 'done') lines.push(...DEMO_START, '::step tools done', '::step omac done', '::step cockpit running', '::step cockpit done', '::url http://127.0.0.1:7685/');
    else if (name.startsWith('failed-')) {
      const code = name.slice('failed-'.length);
      const step = { install: 'omac', bundle: 'omac', serve: 'cockpit' }[code] ?? 'tools';
      if (step !== 'tools') lines.push(...DEMO_START, '::step tools done', 'npm ERR! network request failed');
      else lines.push('::step tools running', 'curl: (6) Could not resolve host: github.com');
      lines.push(`::fail ${step} ${code}`);
    }
    for (const line of lines) state = reduce(state, line);
  }

  fill();
  const demoName = new URLSearchParams(location.search).get('demo');
  if (demoName) demo(demoName);
  draw();
  if (demoName === 'invalid') connect();
})();
