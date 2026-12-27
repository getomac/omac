// omac — the cockpit brick, `omac serve`'s server: the cockpit over HTTP, for the iPad
// and any browser. Started by serve.sh. Design: docs/ARCHITECTURE.md « Le serveur HTTP ».
//
// This file listens and starts what runs beside the requests (the bus, the jobs,
// the scheduler); the routes, their authentication and their answers are the Hono
// application of api.ts, which every request goes through (`handle`). A product's
// modules (OMAC_SERVER_MODULES, preloaded by node --import: omac's packages/code/core/routes.ts)
// mount their routes (mountRoutes) and what they start beside (onServerStart).
//
// On the Tailscale address it speaks HTTPS when packages/cockpit/lib/serve.sh gives it the
// certificate of the MagicDNS name (OMAC_SERVE_CERT): a connection that starts
// in plain HTTP is sent there, an old home screen app with it.

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { everyAddress } from '@omac/base/actions.ts';
import './phoneLinkRoutes.ts';
import { COMPUTER_USE_HERE, LISTEN, SERVER_STARTS, handle, sendHeld, sendHeldNow, sendRemoteFixes, serveFrom, settleCards, tailscaleUsers } from './api.ts';
import { BUS } from '@omac/base/bus.ts';
import { quickCheck, recordQuickCheck, startDailyBackups } from '@omac/base/backup.ts';
import { runPurges } from '@omac/base/purge.ts';
import { startHealthHistory } from '@omac/base/healthSampler.ts';
import { startSaturationWatch } from './saturation.ts';
import { heldRecover } from '@omac/agents/held.ts';
import { JOBS } from '@omac/base/jobs.ts';
import { ROUTINES } from '@omac/conversation/routineRunner.ts';
import { SCHEDULER } from '@omac/base/scheduler.ts';
import { DEVICES, PREVIEW, REPO, STATE, db, now, omac, readText, statePath, type Row } from '@omac/base/state.ts';
import { removeProjections } from '@omac/base/store.ts';
import { USAGE } from '@omac/agents/usage.ts';
import { ageLeases, enabled as workersEnabled, projectRemoteTasks } from '@omac/workers/workers.ts';
import { watchFolder } from '@omac/base/watch.ts';

const CERT_EVERY_MS = 24 * 3600 * 1000;
// Under systemd's stop timeout (90 s by default) and the 40 s `omac serve --stop` waits.
const STOP_SECONDS = 30;
const WEB_SOURCES = path.join(REPO, 'web');

type Request = http.IncomingMessage;
type Response = http.ServerResponse;

// Plain HTTP on the HTTPS port: the same address in https, its fragment (the
// token) kept by the browser.
function publicOrigin(): string {
  const announced = (readText(statePath('serve.url')) ?? '').split('#')[0].trim();
  const match = /^https:\/\/[^/]+/.exec(announced);
  return match ? match[0] : `https://${process.env.OMAC_SERVE_NAME}:${LISTEN.port}`;
}

function viaRelay(req: Request): boolean {
  if (req.headers['x-forwarded-for'] === undefined) return false;
  const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  return remote === '127.0.0.1' || remote === '::1' || remote === LISTEN.host;
}

function upgrade(req: Request, res: Response) {
  if (viaRelay(req)) return void handle(req, res);
  res.statusCode = 301;
  res.setHeader('Location', `${publicOrigin()}${req.url}`);
  res.setHeader('Content-Length', '0');
  res.end();
}

function tune(server: http.Server) {
  server.keepAliveTimeout = 60000;
  server.headersTimeout = 65000;
  server.on('clientError', (_error, socket) => socket.destroy());
  return server;
}

// TLS or not is told by the first byte, in the connection's own handler: a
// slow client never holds the others.
function sniffing(secure: https.Server, plain: http.Server) {
  return net.createServer((socket) => {
    socket.setTimeout(10000, () => socket.destroy());
    socket.on('error', () => {});
    socket.once('data', (first) => {
      socket.setTimeout(0);
      socket.pause();
      socket.unshift(first);
      if (first[0] === 0x16) {
        secure.emit('connection', socket);
      } else {
        plain.emit('connection', socket);
        socket.resume();
      }
    });
  });
}

// The certificate asked again every day: tailscale gives a new one close to
// expiry, loaded for the connections that follow.
function renewCertificate(secure: https.Server, pem: string) {
  setInterval(async () => {
    const { code, out } = await omac(['serve', '--cert', process.env.OMAC_SERVE_NAME ?? ''], { timeout: 300 });
    let failure = code === 0 ? '' : out;
    if (!failure) {
      try {
        const bytes = fs.readFileSync(pem);
        secure.setSecureContext({ cert: bytes, key: bytes });
      } catch (error) {
        failure = (error as Error).message;
      }
    }
    if (failure) console.log(`omac serve: the certificate was not renewed: ${failure}`);
  }, CERT_EVERY_MS).unref();
}

function listening(server: net.Server, host: string, firstPort: number, tries: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const attempt = (port: number) => {
      const failed = (error: NodeJS.ErrnoException) => {
        server.off('listening', ready);
        if (error.code === 'EADDRINUSE' && port + 1 < firstPort + tries) return attempt(port + 1);
        if (error.code === 'EADDRINUSE') return reject(new Error(`omac serve: port ${firstPort} is taken`));
        return reject(error);
      };
      const ready = () => {
        server.off('error', failed);
        resolve(port);
      };
      server.once('error', failed);
      server.once('listening', ready);
      server.listen(port, host);
    };
    attempt(firstPort);
  });
}

// Asked to stop (systemd, omac serve --stop), the server starts nothing more, lets what is under way end and leaves
// (#1950); asked a second time, it stops at once. setImmediate: the answer to the action that just ended goes first.
async function stopServer() {
  SCHEDULER.stop();
  ROUTINES.stop();
  try {
    await JOBS.stop(STOP_SECONDS);
  } catch (error) {
    console.error(`omac serve: jobs: ${error}`);
  }
  setImmediate(() => process.exit(0));
}

async function main() {
  const [host, rawPort] = process.argv.slice(2);
  if (everyAddress(host)) {
    console.error('omac serve: listen on one address (127.0.0.1, or the Tailscale one), never on all of them');
    process.exit(1);
  }
  if (tailscaleUsers().length && host !== '127.0.0.1') {
    console.error('omac serve: OMAC_SERVE_TAILSCALE_USERS needs omac serve on 127.0.0.1 behind tailscale serve (OMAC_SERVE_HOST=127.0.0.1): on another address any device could send the Tailscale-User-Login header itself');
    process.exit(1);
  }
  LISTEN.host = host;
  const pem = process.env.OMAC_SERVE_CERT;
  const plain = tune(http.createServer(handle));
  let server: net.Server = plain;
  let secure: https.Server | null = null;
  if (pem) {
    const bytes = fs.readFileSync(pem);
    secure = tune(https.createServer({ cert: bytes, key: bytes }, handle)) as unknown as https.Server;
    const redirect = tune(http.createServer(upgrade));
    server = sniffing(secure, redirect);
    renewCertificate(secure, pem);
  }
  try {
    LISTEN.port = await listening(server, host, Number(rawPort), Number(process.env.OMAC_SERVE_PORT_TRIES ?? '1'));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  if (PREVIEW) serveFrom(await (await import('./devFront.ts')).startDevFront(WEB_SOURCES, plain));
  // An omac.db that fails its quick_check is said in the log and to omac doctor; the server starts all the same (#1390).
  if (!PREVIEW) {
    const integrity = quickCheck(db());
    try {
      recordQuickCheck(STATE, integrity);
    } catch {}
    if (!integrity.ok) console.error(`omac serve: omac.db fails its quick_check (omac doctor says how to start again from the last copy): ${integrity.lines.slice(0, 5).join('; ')}`);
  }
  process.on('unhandledRejection', (error) => console.error(`omac serve: unhandled rejection: ${error}`));
  // An uncaught exception is left to Node: the stack logged, then exit 1, and systemd's Restart=on-failure brings the
  // server back whole instead of a server that answers with a scheduler stopped under it.
  if (!PREVIEW) {
    heldRecover(db(), now());
    JOBS.resumeFlows();
  }
  if (!PREVIEW) process.once('SIGTERM', () => void stopServer());
  if (!PREVIEW) removeProjections(STATE);
  BUS.follow('tasks', (rows) => JOBS.followCi(rows));
  if (!PREVIEW) BUS.follow('tasks', (rows) => void sendHeld(rows));
  // A turn the watch did not see changes no task: the held messages are looked at again on their own (heldDue's settle time).
  if (!PREVIEW) setInterval(() => void sendHeldNow(), 30_000).unref();
  if (!PREVIEW) BUS.follow('tasks', (rows) => void sendRemoteFixes(rows as Row[]).catch((error) => console.error(`omac serve: remote fixes: ${error}`)));
  for (const start of SERVER_STARTS) start({ preview: PREVIEW, server: plain });
  if (!PREVIEW) void settleCards().catch((error) => console.error(`omac serve: proposals: ${error}`));
  BUS.start().catch((error) => console.error(`omac serve: ${error}`));
  // The fast lane (packages/agents/core/lane.ts) patches the tasks outside the bus and touches tasks.changed: they are read at once, not at the next second.
  // The orchestrator's feedback queued a message (the MCP tools, held.request): sent now when its agent's turn has already ended.
  watchFolder(STATE, 'state folder', (file) => {
    if (file === 'tasks.changed') void BUS.refresh().catch(() => undefined);
    if (file === 'held.request' && !PREVIEW && fs.existsSync(statePath('held.request'))) {
      fs.rmSync(statePath('held.request'), { force: true });
      void sendHeldNow();
    }
  });
  if (!PREVIEW) {
    USAGE.start();
    void COMPUTER_USE_HERE.start().catch((error) => console.error(`omac serve: computer use on this Mac: ${(error as Error).message}`));
    if (workersEnabled()) {
      const ageWorkerLeases = () => {
        try {
          const changed = ageLeases(db(), now(), undefined, undefined, DEVICES.workerNames());
          for (const lease of changed) console.log(`omac serve: the lease of ${lease.task} on ${lease.worker} is ${lease.state}`);
          if (changed.length) projectRemoteTasks(db(), STATE);
        } catch (error) {
          console.error(`omac serve: leases: ${(error as Error).message}`);
        }
      };
      ageWorkerLeases();
      setInterval(ageWorkerLeases, 10_000).unref();
    }
    if (process.env.OMAC_SCHEDULER !== 'off') {
      SCHEDULER.start();
      ROUTINES.start();
      startHealthHistory();
      startSaturationWatch();
      startDailyBackups(STATE, { afterCopy: () => void runPurges(db(), now()).then((results) => {
        for (const one of results) {
          if (one.error) console.error(`omac serve: purge ${one.name}: ${one.error}`);
          else if (one.removed) console.log(`omac serve: purge ${one.name}: ${one.removed} removed`);
        }
      }) });
    }
  }
  console.log(`omac serve: listening on ${host}:${LISTEN.port}${secure ? ' (HTTPS)' : ''}`);
}

await main();
