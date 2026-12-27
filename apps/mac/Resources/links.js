// omac for Mac — where a link opens: in the app's window, or in the default browser. The app (AppDelegate.swift) runs
// this file in JavaScriptCore, which has no URL class: the address is read by hand. Tested by
// apps/mac/tests/installer.test.mjs.
//   OmacLinks.destination(URL, COCKPIT, HOSTS, REMOTE) → 'app' | 'browser' | 'wait'
// 'app': the cockpit loaded (the same origin as COCKPIT, the ::url address), this Mac (127.0.0.1, localhost, ::1 or one
// of HOSTS, its own names, on any port), or no web address (file:, blob:, data:…). 'browser': any other http(s) page,
// and mailto:. REMOTE, the cockpit is a distant omac's: this Mac's addresses are then other pages. 'wait': about:blank or nothing yet, as a window.open() starts: the real address comes later.
//   OmacLinks.downloads(ASKED, DISPOSITION, SHOWN) → true for a file to save, false for a page to show
// ASKED: the link carries `download`. DISPOSITION: the response's Content-Disposition. SHOWN: the web view can draw its type.
(() => {
  const LOCAL = ['127.0.0.1', 'localhost', '::1'];
  const DEFAULT_PORT = { http: '80', https: '443' };

  // parts(TEXT): the scheme, host and port of an address, lowercased, the host without its brackets nor ".local".
  function parts(text) {
    const match = /^([a-z][a-z0-9+.-]*):(?:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)(?::(\d*))?)?/i.exec(String(text || '').trim());
    if (!match) return null;
    const scheme = match[1].toLowerCase();
    const host = hostName(match[2] || '');
    return { scheme, host, port: match[3] || DEFAULT_PORT[scheme] || '' };
  }

  function hostName(host) {
    return String(host).toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '').replace(/\.local$/, '');
  }

  function destination(url, cockpit, hosts, remote) {
    const text = String(url || '').trim();
    if (text === '' || /^about:blank\b/i.test(text)) return 'wait';
    const link = parts(text);
    if (!link) return 'app';
    if (link.scheme === 'mailto') return 'browser';
    if (link.scheme !== 'http' && link.scheme !== 'https') return 'app';
    const local = LOCAL.concat(Array.from(hosts || [], hostName)).filter(Boolean);
    if (!remote && local.includes(link.host)) return 'app';
    const home = parts(cockpit);
    if (home && home.host && home.scheme === link.scheme && home.host === link.host && home.port === link.port) return 'app';
    return 'browser';
  }

  function downloads(asked, disposition, shown) {
    return asked || !shown || /^\s*attachment\s*(;|$)/i.test(String(disposition || ''));
  }

  globalThis.OmacLinks = { destination, downloads };
})();
