// omac — added by the task's front relay to every HTML page. Inert: one message listener, nothing else, until the
// cockpit that frames the page sends the key below; then it says each address the page goes to, goes where it is asked on
// this site, and loads picker.js when elements are pointed at. Neither the page nor its history is changed.
(function () {
  var KEY = '__OMAC_KEY__';
  if (window.parent === window || window.__omacListener) return;
  window.__omacListener = true;
  var ADDRESS_MS = 500;
  var picker = null;
  // The frame's own history: history.back() could take the cockpit back instead.
  var moves = window.navigation && window.navigation.addEventListener ? window.navigation : null;
  var cockpit = '';
  var told = '';
  function tell(message, origin) {
    window.parent.postMessage(Object.assign({ omac: 'page' }, message), origin || '*');
  }
  function hello(origin) {
    tell({ type: 'hello', href: location.href, width: window.innerWidth }, origin);
  }
  function address() {
    var at = { type: 'at', href: location.href, back: !!(moves && moves.canGoBack), forward: !!(moves && moves.canGoForward) };
    var now = JSON.stringify(at);
    if (now === told) return;
    told = now;
    tell(at, cockpit);
  }
  function follow(origin) {
    told = '';
    var first = !cockpit;
    cockpit = origin;
    address();
    if (!first) return;
    if (moves) moves.addEventListener('currententrychange', address);
    else setInterval(address, ADDRESS_MS);
  }
  // A move given up is refused by both its promises: the page must not hear of it.
  function move(way) {
    var asked = moves[way]();
    asked.committed.catch(function () {});
    asked.finished.catch(function () {});
  }
  function go(href) {
    var to;
    try {
      to = new URL(href, location.href);
    } catch (error) {
      return;
    }
    if (to.origin === location.origin) location.assign(to.href);
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== window.parent || !data || data.omac !== 'cockpit' || data.key !== KEY) return;
    var origin = event.origin;
    if (data.type === 'ping') {
      hello(origin);
      return follow(origin);
    }
    if (data.type === 'go') return go(String(data.href || ''));
    if (data.type === 'reload') return location.reload();
    if (data.type === 'back') return moves && moves.canGoBack ? move('back') : undefined;
    if (data.type === 'forward') return moves && moves.canGoForward ? move('forward') : undefined;
    if (data.type === 'stop') {
      if (picker) picker.stop();
      return;
    }
    if (data.type !== 'start') return;
    import('/__omac/picker.js').then(function (module) {
      picker = module;
      module.start(function (message) { tell(message, origin); });
    }).catch(function (error) {
      tell({ type: 'failed', reason: String(error && error.message || error) }, origin);
    });
  });
  hello();
  window.addEventListener('popstate', function () { hello(); });
  window.addEventListener('hashchange', function () { hello(); });
})();
