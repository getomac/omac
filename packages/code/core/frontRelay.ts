// The relay in front of a task's dev server (#1111): each front port of the board gets a listener on port + RELAY_OFFSET
// that forwards every request and WebSocket to the dev server untouched, Host included, and adds one <script> to the
// HTML it returns: an inert listener that does nothing until the cockpit's Browser tab talks to it. The tab then knows the
// page's address, goes back and forward in it, and can have its elements pointed at (packages/code/serve/relay/picker.js,
// loaded only when the mode starts).
// tailscale serve always goes to the relay (packages/code/lib/front.sh), never straight to the dev server: while the dev
// server is down or starting, a page gets a short page that reloads itself instead of a 502, and /__omac/health says,
// through the whole chain, which hop answers (omac check, omac worker front).
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { createProxyServer } from 'http-proxy-3';

export const RELAY_OFFSET = 20000;
const FAR_MS = 4000;
const SECRET = randomBytes(32);
const ASSETS = path.resolve(import.meta.dirname, '../serve/relay');
const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', 'node_modules');
const SCRIPT_TAG = '<script src="/__omac/listener.js" async></script>';

export const relayPort = (port: number): number | null => (Number.isInteger(port) && port > 0 && port + RELAY_OFFSET <= 65535 ? port + RELAY_OFFSET : null);

// What the cockpit must send the page's listener: it only answers a message that carries it.
export const relayKey = (port: number): string => createHmac('sha256', SECRET).update(`relay:${port}`).digest('hex').slice(0, 32);

// The key and the front's port of a relay another machine holds (a worker's), read through the address its front is
// published at: each process has its own SECRET. Empty when no relay of omac answers there.
export async function farRelay(url: string, fetcher: typeof fetch = fetch): Promise<{ key: string; port: string }> {
  const read = async (name: string) => {
    const answer = await fetcher(new URL(`/__omac/${name}`, url), { signal: AbortSignal.timeout(FAR_MS) });
    return answer.ok ? await answer.text() : '';
  };
  try {
    const [listener, health] = await Promise.all([read('listener.js'), read('health')]);
    const { relay, port } = JSON.parse(health) as { relay?: string; port?: number };
    const key = /var KEY = '([0-9a-f]{32})'/.exec(listener)?.[1];
    return key && relay === 'omac-relay' && Number.isInteger(port) ? { key, port: String(port) } : { key: '', port: '' };
  } catch {
    return { key: '', port: '' };
  }
}

// The tag goes right after <head …>, else before the first tag, so that a page without a head still carries it.
export function withListener(html: string): string {
  if (html.includes(SCRIPT_TAG)) return html;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + SCRIPT_TAG + html.slice(head.index + head[0].length);
  const first = html.search(/<[a-z!]/i);
  return first < 0 ? html + SCRIPT_TAG : html.slice(0, first) + SCRIPT_TAG + html.slice(first);
}

export function listenerSource(key: string, template: string): string {
  return template.replace('__OMAC_KEY__', key);
}

type Asset = { file: string; type: string };
const ASSET_FILES: Record<string, Asset> = {
  '/__omac/listener.js': { file: path.join(ASSETS, 'listener.js'), type: 'text/javascript; charset=utf-8' },
  '/__omac/picker.js': { file: path.join(ASSETS, 'picker.js'), type: 'text/javascript; charset=utf-8' },
  '/__omac/finder.js': { file: path.join(MODULES, '@medv/finder/finder.js'), type: 'text/javascript; charset=utf-8' },
  '/__omac/html-to-image.js': { file: path.join(MODULES, 'html-to-image/dist/html-to-image.js'), type: 'text/javascript; charset=utf-8' },
};

// Whether the dev server takes a connection on its port, on 127.0.0.1 or ::1 alike (localhost, every address tried).
export function frontListens(port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: 'localhost', autoSelectFamily: true, timeout: timeoutMs });
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

// What a page asked while the dev server does not answer gets: a 503 that says so and reloads itself every 2 s, so that
// the cockpit's frame shows the front as soon as it listens, with no click and no 502.
export function startingPage(port: number): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Starting…</title>
<style>body{font:15px system-ui,sans-serif;color:#555;display:grid;place-items:center;height:100vh;margin:0}</style></head>
<body><p>The front on port ${port} is starting, or stopped: this page reloads by itself.</p></body></html>`;
}

const wantsPage = (req: http.IncomingMessage) => (req.method ?? 'GET') === 'GET' && String(req.headers.accept ?? '').includes('text/html');

function serveAsset(port: number, pathname: string, res: http.ServerResponse): boolean {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (pathname === '/__omac/ping') {
    res.writeHead(200, { ...headers, 'Content-Type': 'text/plain' }).end('omac-relay');
    return true;
  }
  if (pathname === '/__omac/health') {
    void frontListens(port).then((up) => res.writeHead(200, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify({ relay: 'omac-relay', port, front: up ? 'up' : 'down' })));
    return true;
  }
  const asset = ASSET_FILES[pathname];
  if (!asset) return false;
  try {
    const body = fs.readFileSync(asset.file, 'utf8');
    res.writeHead(200, { ...headers, 'Content-Type': asset.type }).end(pathname === '/__omac/listener.js' ? listenerSource(relayKey(port), body) : body);
  } catch {
    res.writeHead(404, headers).end();
  }
  return true;
}

export function createRelay(front: number): http.Server {
  const proxy = createProxyServer({ target: `http://localhost:${front}`, selfHandleResponse: true, xfwd: false, ws: true });
  proxy.on('proxyReq', (proxyReq, req) => {
    if (String(req.headers.accept ?? '').includes('text/html')) proxyReq.removeHeader('accept-encoding');
  });
  proxy.on('proxyRes', (proxyRes, _req, res) => {
    const out = res as http.ServerResponse;
    const headers = { ...proxyRes.headers };
    const page = /text\/html/i.test(String(headers['content-type'] ?? '')) && !headers['content-encoding'];
    if (!page) {
      out.writeHead(proxyRes.statusCode ?? 502, headers);
      proxyRes.pipe(out);
      return;
    }
    const chunks: Buffer[] = [];
    proxyRes.on('data', (chunk: Buffer) => chunks.push(chunk));
    proxyRes.on('end', () => {
      const body = Buffer.from(withListener(Buffer.concat(chunks).toString('utf8')), 'utf8');
      delete headers['content-length'];
      delete headers['transfer-encoding'];
      out.writeHead(proxyRes.statusCode ?? 502, { ...headers, 'content-length': String(body.length) });
      out.end(body);
    });
    proxyRes.on('error', () => out.destroy());
  });
  proxy.on('error', (_error, req, res) => {
    const out = res as http.ServerResponse;
    if (typeof out.writeHead !== 'function' || out.headersSent) return void (res as { destroy?: () => void }).destroy?.();
    if (wantsPage(req)) out.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '2' }).end(withListener(startingPage(front)));
    else out.writeHead(502, { 'Content-Type': 'text/plain' }).end('The front does not answer');
  });
  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    if (serveAsset(front, pathname, res)) return;
    proxy.web(req, res);
  });
  server.on('upgrade', (req, socket, head) => proxy.ws(req, socket, head));
  return server;
}

const open = new Map<number, http.Server>();
const RETRY_MS = 15_000;
const refused = new Map<number, { at: number; error: string }>();

// One relay per front port: opened for the ports the board shows, closed for the ones it no longer does. Only on
// 127.0.0.1: tailscale serve and a Mac's cockpit both come from this machine. A relay that cannot listen (its port held
// by another process) is tried again every RETRY_MS, its error said once, and kept for omac doctor (RELAYS.refused).
export const RELAYS = {
  sync(ports: number[], now = Date.now()) {
    const wanted = new Set(ports.filter((port) => relayPort(port) !== null));
    for (const [port, server] of open) {
      if (wanted.has(port)) continue;
      server.close();
      server.closeAllConnections();
      open.delete(port);
    }
    for (const port of refused.keys()) if (!wanted.has(port)) refused.delete(port);
    for (const port of wanted) {
      if (open.has(port) || now - (refused.get(port)?.at ?? -Infinity) < RETRY_MS) continue;
      const server = createRelay(port);
      server.on('error', (error) => {
        if (refused.get(port)?.error !== String(error)) console.error(`omac serve: relay of ${port}: ${error}`);
        refused.set(port, { at: Date.now(), error: String(error) });
        open.delete(port);
      });
      server.on('listening', () => refused.delete(port));
      server.listen(relayPort(port) as number, '127.0.0.1');
      open.set(port, server);
    }
  },
  refused: (port: number) => refused.get(port)?.error ?? null,
  closeAll() {
    this.sync([]);
  },
  has: (port: number) => open.has(port),
};
