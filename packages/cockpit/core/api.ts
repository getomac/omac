// omac — the cockpit brick, the routes of `omac serve` (server.ts listens): a Hono
// application, its authentication a middleware, its POST bodies checked by zod
// schemas. Design: docs/ARCHITECTURE.md « Le serveur HTTP ».
//
// The routes here are the cockpit's and those of the bricks below it (state, jobs, agents, conversation, workers,
// health, settings). A product adds its own with mountRoutes (docs/BRICKS.md § 3): omac's (packages/code/core/routes.ts, given to
// the server by OMAC_SERVER_MODULES) mount the previews, the fronts, the tests, the recaps, the environments, the
// workflows and the issues; registerActRunner, setDigest and onUserWrites add what it does around an action.
//
// Transport only: the state is the TSV files `omac watch` writes (packages/code/lib/state.sh),
// the conversation is `omac transcript`, and every action is a verb of
// `omac dashboard --act board` (packages/code/lib/board.sh), its arguments checked against
// the state first. Nothing here knows git, GitHub or the agents. An action
// that takes a while is a job (packages/base/core/jobs.ts).
//
// Every /api request carries a device's token: `Authorization: Bearer TOKEN`,
// or `?token=TOKEN` for the event stream and the captures (EventSource and <img>
// send no header), except GET /api/session, which also accepts the cookie
// /api/login set. Each device has its own, hashed in serve.devices (packages/cockpit/lib/serve.sh
// pairs and revokes them); the last use of each is written to serve.used.
//
// The state carries update.json (OMAC behind its repository, update.sh)
// and BOOT, this run's id: after Update & restart (/api/update, a job running
// `omac update --restart`), a new id tells the page the new server is up.
//
// Behind `tailscale serve` (OMAC_SERVE_HOST=127.0.0.1), OMAC_SERVE_TAILSCALE_USERS also asks the
// Tailscale-User-Login the relay adds: a request needs the token and one of those logins (a
// tagged device has none); a direct request from this machine keeps the token alone.
//
// Web Push (packages/cockpit/core/webpush.ts): the page asks the VAPID public key
// (/api/push/key), and its subscription is kept (/api/push/subscribe, one line
// per device in webpush.tsv) or dropped (/api/push/unsubscribe). lib/phone.sh
// sends.
// APNs (packages/cockpit/core/apns.ts): the iOS app registers its device token (/api/push/apns/subscribe, one line per
// device in apns.tsv), drops it (/api/push/apns/unsubscribe) and says what waits on the user (/api/push/apns/badge); its
// live activities (apnsLive.ts) are turned on with iOS's push-to-start token (/api/push/apns/live), and each activity
// iOS started gives its token (/api/push/apns/live/token).

import { memoryFiles, taskMemoryDir } from '@omac/agents/memory.ts';
import { envFiles } from '@omac/workers/workerEnv.ts';
import { runRelayedTool } from '@omac/workers/mcpRelay.ts';
import { FileRefused, listProjectFiles, readPoolSkill, readProjectFile, readUpload, taskFilesDir } from '@omac/workers/workerFiles.ts';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { getRequestListener, type HttpBindings } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  boardValue, budget, changelog, checkedText, journal, known, secret, setting, settingCommand,
} from '@omac/base/actions.ts';
import { settingJobEnd } from '@omac/base/settingJobs.ts';
import { TRANSCRIPTS, ThreadsStream, activityPiece, type LiveThread, agentStatusOf, type SentText, agentSuggestionOf, chatActivity, chatDelta, fileChanges, fileStamp, proofDownload, proofFolder, proofShot, proofView, qaSteps, reportOf, type FileStamp } from '@omac/conversation/chat.ts';
import { BUS, followsSnapshot, type Message } from '@omac/base/bus.ts';
import { agentAnswer, agentAsk, agentInterrupt, agentQuitScope, agentReply, agentSeen, agentStop, type ActAnswer } from '@omac/agents/agentActs.ts';
import { openWorkList } from '@omac/conversation/conversation/index.ts';
import { subagentCalled, subagentOf, subagentsOf } from '@omac/conversation/subagents.ts';
import { applyRows, tableRows } from '@omac/base/store.ts';
import { heldBack, heldCancel, heldDelivered, heldDue, heldFailed, heldOf, heldQuiet, heldQuietJoined, heldSending, holdMessage, holdSettings, isSetting, quietSaid, type ForkAgent, type Held } from '@omac/agents/held.ts';
import { JOBS, STOPPING, jobVerb } from '@omac/base/jobs.ts';
import {
  BOARD_KEYS, BOOTED_AT, Busy, DEVICES, OMAC, PREVIEW, Refused, STATE, WEB, WEB_BUILD, beatAge, catalog, db, now, omac, omacEnv, readText, snapshotOf, KNOWN_DOMAINS, statePath, type Row,
  REPO,
} from '@omac/base/state.ts';
import { ROUTINES } from '@omac/conversation/routineRunner.ts';
import { channelStates, syncChannels } from '@omac/conversation/companionChannel.ts';
import { Refused as CredentialRefused, addSecret, addTokenCredential, deleteCredential, finishGoogle, getCredential, googleAnswerOf, googleBack, googleClient, googleEnded, listCredentials, replaceSecret, replaceToken, saveGoogleClient, secretValues, startGoogle, testCredential } from '@omac/conversation/credentials.ts';
import { Invalid as InvalidRoutine, deleteRoutine, getRoutine, listRoutines, routinePromptFiles, routinePromptTexts, saveRoutine, setActive, setRoutineSecrets } from '@omac/conversation/routines.ts';
import { withShellLogs } from '@omac/agents/shell.ts';
import { listCommands } from '@omac/agents/commands.ts';
import { artifactFile, deleteArtifact, listArtifacts } from '@omac/conversation/artifacts.ts';
import '@omac/conversation/cockpitActions.ts';
import '@omac/conversation/rhythm.ts';
import { closeHanded, reclassify, triageView } from '@omac/conversation/triage.ts';
import { homeView } from './home.ts';
import { HOOK_PATH, HookRefused, Refused as SourceRefused, checkConnectors, claudeAccesses, createWebhook, deleteWebhook, readConfirmed, readSources, receiveHook, regenerateWebhook, revealWebhook, sourcesView } from '@omac/conversation/sources.ts';
import { Refused as ProposalRefused, acceptGroupSoon, answerProposalSoon, getProposal, isDirect, proposalKinds, quietAnswer, setProposalGate, settleInterrupted, stillRuns, tellAgent, type Proposal } from '@omac/conversation/agentProposals.ts';
import { archive, attachmentPath, listMessages, markRead } from '@omac/conversation/inbox.ts';
import { Refused as FeedRefused, markCard, wakeDue, wokenNotices } from '@omac/conversation/feed.ts';
import { SCHEDULER, registerPass } from '@omac/base/scheduler.ts';
import { Refused as LessonRefused, acceptLesson, archiveLesson, lessonsBudget, projectLessons, proposedLessons, refuseLesson, restoreLesson, syncLessonsFile } from '@omac/conversation/lessons.ts';
import { questionAnswered } from '@omac/conversation/decisionWords.ts';
import { Refusal as DecisionRefused, SAID_KEY, companionSaid, decideOnCard, decisionCards, saidKey, type SentBack } from '@omac/conversation/decisions.ts';
import { READERS as DECISION_READERS, projectPoints } from '@omac/conversation/decisionReaders.ts';
import { KEY_PATTERN, actionBegan, actionEnded, newActionId, once } from '@omac/base/timings.ts';
import { currentHealth, hereAccounts } from '@omac/base/healthRoute.ts';
import { currentHistory, maxAgents } from '@omac/base/healthSampler.ts';
import { USAGE } from '@omac/agents/usage.ts';
import { HERE, PROTOCOL, askPoolAlign, awaitAnswer, askUpdate, busyOn, cancelStart, pendingStarts, sendOrders, updateForStarts, followWantedUpdate, updateWanted, wantUpdateAll, enabled as workersEnabled, heartbeat, heldLease, launchChoices, leaseFor, leases, lostAfter, offlineWarnAfter, machineRooms, MAX_AGENTS_BOUND, mentionedMachine, pickMachine, omacVersion, setWorkerLimit, projectRemoteTasks, queued, remoteFixes, silentAfter, supervise, takeInput, tokenAccount, vpsLabel, workerList, machineOrder, Refused as WorkerRefused } from '@omac/workers/workers.ts';
import { parsePrim, prim } from '@omac/base/prim.ts';
import { sessionMemory } from '@omac/agents/sessionMemory.ts';
import { parseSlice, type SliceReading, type SliceView, sliceView } from '@omac/agents/agentsSlice.ts';
import { answerOrder, applyEvents, takeStrandedLessons } from '@omac/workers/relay.ts';
import { ACTIONS as COMPUTER_USE_ACTIONS, act as computerUseAct, actSession as computerUseActSession, askApps as computerUseApps, configured as computerUseConfigured, renew as renewComputerUse, journalOf, machineInventory, machinesView as computerUseMachines, sessionEvents as computerUseSessionEvents, sessionStop as computerUseSessionStop, settingOf as computerUseSetting, taskOn as computerUseTask, workingNow, type Journal } from '@omac/workers/computerUse.ts';
import { ComputerUseHere, onMac } from '@omac/workers/computerUseHere.ts';
import { knownProject } from '@omac/base/projects.ts';
import { setProjectIcon } from '@omac/base/projectColors.ts';
import { projectPins, setProjectPins } from '@omac/base/projectPins.ts';
import { listWorkspaces } from '@omac/base/workspaces.ts';
import { projectOf } from '@omac/base/projectResources.ts';
import * as apns from './apns.ts';
import { isUpload, sharedMessage, shareProjects } from './share.ts';
import * as apnsLive from './apnsLive.ts';
import * as webpush from './webpush.ts';
import type { DevFront } from './devFront.ts';
import { READ_VERBS } from '@omac/base/readVerbs.ts';
import { settingResend } from '@omac/base/settingVerbs.ts';
import { HF_SECRET, createListen, hfSecretOf, type Listen } from './listen.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.tmj': 'application/json', '.tsj': 'application/json',
};
const DOWNLOAD_TYPES: Record<string, string> = {
  '.csv': 'text/csv; charset=utf-8', '.tsv': 'text/tab-separated-values; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml', '.pdf': 'application/pdf', '.zip': 'application/zip', '.gz': 'application/gzip',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.htm': 'text/html; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet', '.odt': 'application/vnd.oasis.opendocument.text',
};
const INLINE_IMAGES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const COMPRESSIBLE = new Set(['text/html', 'text/css', 'application/javascript', 'text/javascript', 'application/json',
  'image/svg+xml', 'application/manifest+json', 'text/plain']);
const UPLOAD_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const UPLOAD_MAX = 15000000;
const UPLOAD_KEEP_SECONDS = 7 * 24 * 3600;
// What the largest text accepted (an issue's body, a setting's text: 60 000 characters) can
// take once JSON escapes it, \uXXXX for each, with room for the rest of the request (#624).
const BODY_MAX = 400000;
// A worker's answer to an order carries what the order read there: the applications of a Mac with their icons are 0.5 MB.
// Its batch of a task's facts, after a while without relay, a transcript and commands of 250 kB each before JSON escapes
// them: refused, it was sent again as large and the task stayed silent for good (#2010).
const BODY_MAX_OF: Record<string, number> = { '/api/worker/result': UPLOAD_MAX, '/api/worker/events': UPLOAD_MAX };

type Request = http.IncomingMessage;
type Response = http.ServerResponse;

// The address packages/cockpit/core/server.ts listens on.
export const LISTEN = { host: '', port: 0 };

// The board's keys (keys/board.keys), as the web app binds and lists them.
function boardKeys() {
  const text = readText(BOARD_KEYS);
  if (text === null) return [];
  const keys: { keys: string[]; action: string; label: string }[] = [];
  for (const line of text.split('\n')) {
    const parts = line.split('\t');
    if (line.startsWith('#') || parts.length !== 3) continue;
    keys.push({ keys: parts[0].split(','), action: parts[1], label: parts[2] });
  }
  return keys;
}

// What Settings › Notifications calls a device subscribed to Web Push.
export function deviceLabel(agent: string): string {
  for (const name of ['iPhone', 'iPad', 'Android', 'Macintosh', 'Windows', 'Linux']) {
    if (agent.includes(name)) return name === 'Macintosh' ? 'Mac' : name;
  }
  return 'device';
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

// ── Requests ────────────────────────────────────────────────────────────────

const routeOf = (req: Request) => (req.url ?? '/').split(/[?#]/)[0];
const queryOf = (req: Request) => new URLSearchParams((req.url ?? '').split('#')[0].split('?').slice(1).join('?'));

function tokenOf(req: Request): string {
  const auth = String(req.headers.authorization ?? '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return queryOf(req).get('token') ?? '';
}

function cookieToken(req: Request): string {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at >= 0 && part.slice(0, at).trim() === 'omac_token') return part.slice(at + 1).trim();
  }
  return '';
}

function fromThisMac(req: Request): boolean {
  if (req.headers['x-forwarded-for'] !== undefined || req.headers['tailscale-user-login'] !== undefined) return false;
  const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  return remote === '127.0.0.1' || remote === '::1' || remote === LISTEN.host;
}

export const tailscaleUsers = (): string[] =>
  (process.env.OMAC_SERVE_TAILSCALE_USERS ?? '').split(/[\s,]+/).map((login) => login.toLowerCase()).filter(Boolean);

// With OMAC_SERVE_TAILSCALE_USERS, a request passes when `tailscale serve` (on 127.0.0.1) names one
// of those users, or when it comes straight from this machine: loopback, no relay header, and a
// local Host (through the relay, Host is the public name).
function identityAllowed(req: Request): boolean {
  const users = tailscaleUsers();
  if (!users.length) return true;
  const login = req.headers['tailscale-user-login'];
  const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  const loopback = remote === '127.0.0.1' || remote === '::1';
  if (loopback && typeof login === 'string' && users.includes(login.trim().toLowerCase())) return true;
  if (!loopback || login !== undefined || req.headers['x-forwarded-for'] !== undefined) return false;
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(req.headers.host ?? ''));
}

function contentLength(req: Request): number {
  const header = req.headers['content-length'];
  if (header === undefined || header === '') return 0;
  return /^\s*-?[0-9]+\s*$/.test(header) ? Number(header) : -1;
}

function readBody(req: Request, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    req.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received <= length) chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// The Claude Code session file of a task's agent, looked up again at most every SESSION_FRESH_MS.
const SESSION_FRESH_MS = 30_000;
const sessions = new Map<string, { at: number; file: string }>();
async function sessionFile(taskPath: string): Promise<string> {
  const kept = sessions.get(taskPath);
  if (kept && Date.now() - kept.at < SESSION_FRESH_MS) return kept.file;
  const found = await TRANSCRIPTS.find(taskPath);
  const file = found && found[0] === 'claude' ? found[1] : '';
  if (found) sessions.set(taskPath, { at: Date.now(), file });
  return found ? file : kept?.file ?? '';
}

// The whole body, read first: on a kept-alive connection, what is left
// unread would be taken for the next request.
async function jsonBody(req: Request, res: Response): Promise<any> {
  const length = contentLength(req);
  if (!(length >= 0 && length <= (BODY_MAX_OF[routeOf(req)] ?? BODY_MAX))) {
    res.setHeader('Connection', 'close');
    throw new Refused('request too large');
  }
  const data = length ? await readBody(req, length) : Buffer.alloc(0);
  try {
    return JSON.parse(data.length ? data.toString('utf-8') : '{}');
  } catch {
    throw new Refused('not JSON');
  }
}

// Compressed when the browser takes gzip and it is worth it (text, JSON);
// cache says how the browser may keep it: the page's files are asked again
// each time (no-cache, answered 304 by their ETag), the rest never.
function send(req: Request, res: Response, code: number, content: unknown, options: { kind?: string; headers?: [string, string][]; cache?: string; packed?: Buffer | null } = {}) {
  const { kind = 'application/json', headers = [], cache = 'no-store', packed = null } = options;
  let body: Buffer;
  if (Buffer.isBuffer(content)) body = content;
  else body = Buffer.from(typeof content === 'string' ? content : JSON.stringify(content), 'utf-8');
  const base = kind.split(';')[0];
  const compress = body.length > 1024 && COMPRESSIBLE.has(base) && String(req.headers['accept-encoding'] ?? '').includes('gzip');
  if (compress) body = packed ?? zlib.gzipSync(body, { level: 6 });
  res.statusCode = code;
  res.setHeader('Content-Type', kind);
  res.setHeader('Content-Length', String(body.length));
  if (compress) res.setHeader('Content-Encoding', 'gzip');
  if (COMPRESSIBLE.has(base)) res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  for (const [name, value] of headers) res.setHeader(name, value);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const unauthorized = (req: Request, res: Response, closing = false) => {
  if (closing) res.setHeader('Connection', 'close');
  send(req, res, 401, { error: 'token' });
};

// A Dock app (Safari on a Mac) or a home screen app opened without its token:
// the cookie /api/login set, copied into the app, gives it back. Only from a
// fetch of this page (the header no form, link or <img> sends; Sec-Fetch-Site
// same-origin when the browser says it); never on another route, never on POST.
function session(req: Request, res: Response) {
  const site = String(req.headers['sec-fetch-site'] ?? 'same-origin');
  if (req.headers['x-omac'] !== 'session' || site !== 'same-origin') return send(req, res, 403, { error: 'same origin only' });
  const token = [tokenOf(req), cookieToken(req)].find((candidate) => DEVICES.find(candidate));
  if (!token) return send(req, res, 401, { error: 'token' });
  return send(req, res, 200, { token });
}

const timestamp = () => {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

// A file for an agent (a screenshot from the phone, a log, a long paste): kept in the state dir,
// readable by you only, for a week, under its own name after a unique prefix; its path goes in
// the message, the agent reads the file.
function uploadName(name: string, kind: string): string {
  const safe = name.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').replace(/-+/g, '-').slice(-80);
  if (safe && /\.[A-Za-z0-9]{1,10}$/.test(safe)) return safe;
  const extension = Object.hasOwn(UPLOAD_TYPES, kind) ? UPLOAD_TYPES[kind] : kind === 'text/plain' ? 'txt' : 'bin';
  return `${safe || 'file'}.${extension}`;
}

async function upload(req: Request, res: Response) {
  const length = contentLength(req);
  const kind = String(req.headers['content-type'] ?? '').split(';')[0].trim();
  if (!(length > 0 && length <= UPLOAD_MAX)) {
    res.setHeader('Connection', 'close');
    return send(req, res, 400, { ok: false, output: `a file of ${Math.floor(UPLOAD_MAX / 1000000)} MB at most` });
  }
  let name: string;
  try {
    name = checkedText(queryOf(req).get('name') ?? '', 200, true).trim();
  } catch (error) {
    res.setHeader('Connection', 'close');
    if (error instanceof Refused) return send(req, res, 400, { ok: false, output: error.message });
    throw error;
  }
  const data = await readBody(req, length);
  if (!data.length) return send(req, res, 400, { ok: false, output: 'an empty file' });
  const folder = statePath('uploads');
  fs.mkdirSync(folder, { mode: 0o700, recursive: true });
  const at = Date.now();
  for (const kept of fs.readdirSync(folder)) {
    try {
      if (at - fs.statSync(path.join(folder, kept)).mtimeMs > UPLOAD_KEEP_SECONDS * 1000) fs.unlinkSync(path.join(folder, kept));
    } catch {}
  }
  const file = path.join(folder, `${timestamp()}-${randomBytes(3).toString('hex')}-${uploadName(name, kind)}`);
  fs.writeFileSync(file, data, { mode: 0o600, flag: 'wx' });
  return send(req, res, 200, { ok: true, path: file });
}

// Added to the home screen or Safari's Dock with the cookie /api/login set,
// the app opens with its token: its storage is separate from Safari's.
// The icon's ?v= goes up when its drawing changes (web/index.html and demo.html too): a browser keeps a tab's or an
// installed app's icon as long as its address stays the same.
function manifest(req: Request, res: Response) {
  const start = DEVICES.find(cookieToken(req)) ? '/#token=' + cookieToken(req) : '/';
  send(req, res, 200, {
    name: 'OMAC', short_name: 'OMAC', start_url: start, scope: '/',
    display: 'standalone', background_color: '#0b0c0e', theme_color: '#0b0c0e',
    icons: [{ src: '/icon.png?v=2', sizes: '512x512', type: 'image/png' }],
  }, { kind: 'application/manifest+json' });
}

const STATIC = new Map<string, { tag: string; raw: Buffer; packed: Buffer | null }>();

// The React build first, then serve/web: the files it shares (app.css, icons).
const STATIC_ROOTS = [WEB_BUILD, WEB];

// A preview's front (packages/cockpit/core/devFront.ts): Vite answers what serve/web does not have, given by packages/cockpit/core/server.ts.
let devFront: DevFront | null = null;
export function serveFrom(front: DevFront | null) {
  devFront = front;
}

function serveDev(front: DevFront, req: Request, res: Response, route: string) {
  if (route === '/sw.js') return send(req, res, 404, 'Not found', { kind: 'text/plain' });
  if (route === '' || route === '/' || isPage(route) || isDemo(route)) {
    return void front.page(req.url ?? '/', isDemo(route) ? 'demo.html' : 'index.html').then(
      (html) => send(req, res, 200, html, { kind: 'text/html; charset=utf-8', cache: 'no-cache' }),
      (error) => send(req, res, 500, String(error), { kind: 'text/plain' }),
    );
  }
  try {
    const file = fs.realpathSync(path.join(WEB, route.replace(/^\/+/, '')));
    if (file.startsWith(fs.realpathSync(WEB) + path.sep) && fs.statSync(file).isFile()) return serveStatic(req, res, route);
  } catch {}
  return front.handle(req, res, () => send(req, res, 404, 'Not found', { kind: 'text/plain' }));
}

// The cockpit's addresses (route.ts of its front): /VIEW is the page, which reads the view from its path (#1089). A
// product adds the views it registers (page).
const PAGES = new Set(['home', 'chats', 'journal', 'machines', 'quota', 'messages', 'todo', 'settings', 'inbox']);
const isPage = (route: string) => PAGES.has(route.replace(/^\/|\/$/g, '')) && /^\/[a-z-]+\/?$/.test(route);
// The design system alone (#1556, web/demo.html): opened without a token, like every page and file outside /api, it asks
// for nothing under /api itself (packages/cockpit/web/src/ds/demoPage.tsx).
const isDemo = (route: string) => route === '/demo' || route === '/demo/';

// A file of the Vite build named by its content's hash (web/vite.config.ts): its name changes when it does, so the browser
// keeps it from one deploy to the next without asking again; every other file is revalidated by its ETag.
const HASHED_BUILD_FILE = /^assets\/[\w.-]+-[\w-]{8}\.(js|css|woff2?|png|svg|wasm)$/;

function serveStatic(req: Request, res: Response, route: string) {
  const name = isDemo(route) ? 'demo.html' : route === '' || route === '/' || isPage(route) ? 'index.html' : route.replace(/^\/+/, '');
  let web = '';
  let file = '';
  let stat: fs.BigIntStats | null = null;
  let fromBuild = false;
  for (const root of STATIC_ROOTS) {
    fromBuild = root === WEB_BUILD;
    try {
      web = fs.realpathSync(root);
      file = fs.realpathSync(path.join(root, name));
      stat = fs.statSync(file, { bigint: true });
      if (file.startsWith(web + path.sep) && stat.isFile()) break;
    } catch {}
    stat = null;
  }
  if (!stat) return send(req, res, 404, 'Not found', { kind: 'text/plain' });
  const tag = `"${stat.mtimeNs.toString(16)}-${stat.size.toString(16)}"`;
  const cache = fromBuild && HASHED_BUILD_FILE.test(name) ? 'public, max-age=31536000, immutable' : 'no-cache';
  if (String(req.headers['if-none-match'] ?? '').includes(tag)) {
    res.statusCode = 304;
    res.setHeader('ETag', tag);
    res.setHeader('Cache-Control', cache);
    return res.end();
  }
  const kind = TYPES[path.extname(file)] ?? 'application/octet-stream';
  let cached = STATIC.get(file);
  if (!cached || cached.tag !== tag) {
    const raw = fs.readFileSync(file);
    cached = { tag, raw, packed: COMPRESSIBLE.has(kind.split(';')[0]) ? zlib.gzipSync(raw, { level: 9 }) : null };
    STATIC.set(file, cached);
  }
  return send(req, res, 200, cached.raw, { kind, headers: [['ETag', tag]], cache, packed: cached.packed });
}

// ── Streams ─────────────────────────────────────────────────────────────────

function openStream(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Connection', 'close');
  res.socket?.setNoDelay(true);
  res.flushHeaders();
}

const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const monotonic = () => performance.now() / 1000;

// The whole state, the jobs and the usage on connection; then only what
// changed (`patch`: the domains of the state that did, `jobs`, `usage`), the
// view asked since, and the watch's heartbeat, as server-sent events. Gzipped
// when the browser takes it, each event flushed as it is written.
//
// A page of this machine (not the iPad's) is a cockpit window open here:
// cockpit.PORT.beat is touched each second while it listens, and `omac
// dashboard` asks it for its view instead of opening another window. A
// comment each second finds a closed window within two.
async function events(req: Request, res: Response) {
  const packed = String(req.headers['accept-encoding'] ?? '').includes('gzip');
  if (packed) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
  }
  openStream(res);
  const out = packed ? zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH }) : res;
  if (out !== res) out.pipe(res);
  const here = fromThisMac(req);
  const beatFile = statePath(`cockpit.${LISTEN.port}.beat`);
  const queued: Message[] = [];
  let ready = false;
  let closed = false;
  const finish = () => {
    closed = true;
    unsubscribe();
    out.end();
  };
  const deliver = (message: Message) => {
    if (message.event === 'revoked') return finish();
    if (message.event !== 'tick') return void out.write(event(message.event, message.data));
    if (!here) return;
    out.write(':\n\n');
    const at = new Date();
    fs.closeSync(fs.openSync(beatFile, 'a'));
    fs.utimesSync(beatFile, at, at);
  };
  const unsubscribe = BUS.subscribe((message) => {
    if (closed) return;
    try {
      if (ready) deliver(message);
      else queued.push(message);
    } catch {
      finish();
    }
  }, tokenOf(req));
  res.on('close', () => {
    closed = true;
    unsubscribe();
    if (out !== res) out.destroy();
  });
  try {
    const base = await BUS.snapshot();
    const jobsNow = JOBS.listing();
    out.write(event('state', { ...base, here, workers: workersEnabled(), vpsLabel: vpsLabel() }));
    out.write(event('jobs', jobsNow));
    out.write(event('usage', await USAGE.current()));
    ready = true;
    for (const message of queued) if (!closed && followsSnapshot(message, base.cursor, jobsNow.version)) deliver(message);
  } catch {
    finish();
  }
}

const lookup = (file: string) => {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
  } catch {
    return '';
  }
};

// One open chat, followed: its transcript, what its agent does now and its status as its hooks
// or its stream bridge write it (agents/<agent>, before the agents pass reads it), looked at every
// 50 ms, sent as they change (`chat`, `now`, `status`, `report`: its report.json written), a beat
// every 3 s; for a companion, its threads at work and what each does (ThreadsStream). The transcript is looked for again every 5 s (a new session),
// and at once when the agent's hooks name another (transcripts/<agent>,
// packages/agents/lib/sess.sh: a /clear, a resume, a restart). That search is a shell (`omac
// transcript --find`) and runs beside the loop, never in it: while it runs, the
// file already found is still read and the agent's activity still pushed every
// 50 ms. A read that fails sends nothing and is tried again 2 s later.
async function chatEvents(req: Request, res: Response, taskPath: string) {
  const tasks = ((await snapshotOf(['tasks'])).tasks as Record<string, string>[]).filter((task) => task.path === taskPath);
  if (!tasks.length) return send(req, res, 404, { error: 'no such task' });
  openStream(res);
  let closed = false;
  res.on('close', () => {
    closed = true;
  });
  let agent = tasks[0].agent ?? '';
  let found: [string, string] = ['', ''];
  let foundOnce = false;
  let looking: Promise<void> | null = null;
  let lookAgainFresh = false;
  const look = (fresh: boolean) => {
    if (fresh) lookAgainFresh = true;
    if (looking) return;
    const asked = lookAgainFresh;
    lookAgainFresh = false;
    looking = (async () => {
      const result = await TRANSCRIPTS.find(taskPath, asked ? 0 : undefined);
      if (result) found = result;
      agent = ((await snapshotOf(['tasks'])).tasks as Record<string, string>[]).find((task) => task.path === taskPath)?.agent ?? agent;
    })().catch(() => undefined).finally(() => {
      looking = null;
      foundOnce = true;
      if (lookAgainFresh) look(true);
    });
  };
  let looked: number | null = null;
  let read = null as FileStamp | null;
  let sent: any[] | null = null;
  let given: unknown = null;
  let retry = 0;
  let shellChecked = -Infinity;
  let activityStamp: string | null = null;
  let activityFirst = true;
  let textSent: SentText = null;
  let statusStamp = '';
  let statusFirst = true;
  let suggestionStamp = '';
  let suggestionFirst = true;
  let pinStamp = '';
  const reportChanged = fileChanges(path.join(proofFolder(taskPath), 'report.json'));
  const threads = tasks[0].orchestrator === '1' ? new ThreadsStream(() => FORKS.live(taskPath)) : null;
  let beat = -Infinity;
  const safeAgent = () => (agent && !agent.includes('/') ? agent : '');
  try {
    while (!closed && DEVICES.find(tokenOf(req))) {
      const now = monotonic();
      const pin = safeAgent() ? path.join(STATE, 'transcripts', agent) : '';
      const pinned = pin ? lookup(pin) : '';
      let repinned = false;
      if (pinned !== pinStamp) {
        repinned = looked !== null;
        pinStamp = pinned;
        looked = null;
      }
      if (looked === null || now - looked >= 5) {
        looked = now;
        look(repinned);
      }
      const stamp = found[1] ? fileStamp(found[1]) : null;
      if (foundOnce && (stamp?.key !== read?.key || sent === null || now - shellChecked >= 0.25) && now >= retry) {
        shellChecked = now;
        const data = await TRANSCRIPTS.read(taskPath, found);
        if (data.stale) {
          retry = now + 2;
        } else {
          const rewritten = read?.file !== stamp?.file || read?.ino !== stamp?.ino || !!(read && stamp && stamp.size < read.size);
          read = stamp;
          const messages: any[] = data.messages ?? [];
          const unchanged = data === given && !rewritten && sent !== null;
          given = data;
          const delta: Record<string, any> = unchanged
            ? { drop: 0, keep: sent!.length, messages: [] }
            : rewritten || sent === null
              ? { reset: true, drop: 0, keep: 0, messages }
              : chatDelta(sent, messages);
          if (delta.reset || delta.drop || delta.messages.length || delta.keep < sent!.length - delta.drop) {
            Object.assign(delta, {
              source: data.source ?? '', count: messages.length, first: messages.length ? messages[0].id ?? null : null,
              last: messages.length ? messages.at(-1).id ?? null : null, starting: !!data.starting,
            });
            res.write(event('chat', delta));
          }
          sent = messages;
        }
      }
      const activityFile = safeAgent() ? path.join(STATE, 'activity', agent) : '';
      let activityNow = '';
      try {
        const stat = activityFile ? fs.statSync(activityFile, { bigint: true }) : null;
        activityNow = stat ? `${stat.mtimeNs}:${stat.size}` : '';
      } catch {}
      if (activityFirst || (activityNow || null) !== activityStamp) {
        activityFirst = false;
        activityStamp = activityNow || null;
        const piece = activityPiece(activityNow ? chatActivity(agent) : null, textSent);
        textSent = piece.sent;
        res.write(event('now', { now: piece.now }));
      }
      const statusNow = safeAgent() ? lookup(path.join(STATE, 'agents', agent)) : '';
      if (statusFirst || statusNow !== statusStamp) {
        statusFirst = false;
        statusStamp = statusNow;
        res.write(event('status', { status: statusNow ? agentStatusOf(agent) : null }));
      }
      const suggestionNow = safeAgent() ? lookup(path.join(STATE, 'stream', agent, 'suggestion')) : '';
      if (suggestionFirst ? suggestionNow : suggestionNow !== suggestionStamp) res.write(event('suggest', { suggestion: suggestionNow ? agentSuggestionOf(agent) : null }));
      suggestionFirst = false;
      suggestionStamp = suggestionNow;
      for (const [name, data] of threads?.next(now) ?? []) res.write(event(name, data));
      if (reportChanged()) res.write('event: report\ndata: {}\n\n');
      if (now - beat >= 3) {
        beat = now;
        res.write('event: beat\ndata: {}\n\n');
      }
      await sleep(50);
    }
  } catch {}
  res.end();
}

// The messages held for an agent (packages/agents/core/held.ts) whose turn ended go as the chat's feedback, one
// per worktree; a card busy with another job keeps its message for the next change of the tasks.
const SENDING_HELD = new Set<string>();
export async function sendHeld(tasks: Row[]) {
  if (JOBS.stopping) return;
  // A companion at work is given what its agent does now: heldDue tells a turn ended on work in the background (#1863).
  const read = tasks.map((task) => (task.orchestrator === '1' && task.agent_status === 'working' ? { ...task, activity: chatActivity(task.agent)?.kind ?? '' } : task));
  const due = heldDue(db(), read, now(), FORKS.agents());
  // The threads' forks are given theirs all at once: none waits for another, nor for the companion's job.
  const forks = due.filter((held) => held.thread).map((held) => JOBS.during(() => sendHeldToFork(held)).catch((error) => console.error(`omac serve: held message for thread ${held.thread}: ${error}`)));
  for (const held of due.filter((one) => !one.thread)) {
    if (SENDING_HELD.has(held.path)) continue;
    SENDING_HELD.add(held.path);
    try {
      const { args, sent } = await withDigest('feedback', [held.path, held.text]);
      if (!heldOf(db(), held.path).some((one) => one.id === held.id) || !heldSending(db(), held.id, now())) continue;
      try {
        // Taken off the queue once the job ends done, with its receipt; a failed job keeps it, marked failed.
        await JOBS.start('feedback', args, sent, true, (ended) => {
          if (ended.state === 'done') heldDelivered(db(), held.id, `job ${ended.id} done`, now());
          else heldFailed(db(), held.id, ended.reason || 'the job failed', now());
        });
      } catch (error) {
        if (error instanceof Busy) heldBack(db(), held.id, now());
        else heldFailed(db(), held.id, (error as Error).message, now(), error instanceof Refused);
        if (!(error instanceof Refused)) throw error;
      }
    } catch (error) {
      if (!(error instanceof Busy)) console.error(`omac serve: held message for ${held.path}: ${error}`);
    } finally {
      SENDING_HELD.delete(held.path);
    }
  }
  await Promise.all(forks);
}

// A held message for a thread of a companion (#1801) goes to that thread's fork, straight into its stream bridge (FORKS, the
// product's: packages/code/core/threadsPass.ts); a thread whose fork does not run waits for the threads pass to start it.
export async function sendHeldToFork(held: Held) {
  if (!heldSending(db(), held.id, now())) return;
  try {
    const { code, out } = await FORKS.send(held);
    if (code === 0) heldDelivered(db(), held.id, `fork ${out || 'sent'}`, now());
    else heldFailed(db(), held.id, out || 'the fork did not take it', now());
  } catch (error) {
    heldFailed(db(), held.id, (error as Error).message, now());
  }
}

// The red CI and the conflicts of the tasks workers run, given back to their agents through the feedback job, which composes
// what the PR needs here and sends it to the worker (packages/workers/core/workers.ts remoteFixes, #1158). The heads already sent for, kept
// while the server runs: after a restart a failing head may go once more, never past the two sends of ci-fixes.
const REMOTE_HEADS = new Map<string, string>();
export async function sendRemoteFixes(tasks: Row[]) {
  if (!workersEnabled() || JOBS.stopping) return;
  const looped = new Set(tableRows(db(), 'loop').map((row) => `${row.root}#${row.number}`));
  const due = remoteFixes(tasks, tableRows(db(), 'ci-fixes'), looped, REMOTE_HEADS);
  if (due.fixes) {
    applyRows(db(), 'ci-fixes', due.fixes, now(), 'worker');
  }
  for (const fix of due.sends) {
    await JOBS.start('feedback', [fix.path, '']).catch((error) => console.error(`omac serve: ${fix.need} of ${fix.path} not sent back: ${error}`));
  }
}

export async function sendHeldNow() {
  await sendHeld((await snapshotOf(['tasks'])).tasks as Row[]).catch((error) => console.error(`omac serve: held messages: ${error}`));
}

// A text the user sends the orchestrator carries what moved in its project without it
// (setDigest); SENT moves the mark, once the text went. Any text sent an agent carries its quiet notices (#1613, the cards
// done without it), given once the text went.
// FROM_USER: the text was typed in the cockpit's chat; one for a companion is kept as the user wrote it, before the digest,
// the agents' facts and the shell logs: the only proof relay_decision accepts (core/decisions.ts).
// The machine the user named with @ in a text to the companion (#1746), said so it cannot be misread: what it starts from that
// text goes there (start, propose kind task: field machine).
export const machineSaid = (machine: string): string =>
  `[omac] The user chose the machine "${machine}" for what you start from this message: pass machine "${machine}" to start, or in the fields of propose (kind task).`;

// SAID: what the user wrote of the text, when the rest is not theirs (a shared mail, #1882): kept alone as their words.
export async function withDigest(verb: unknown, args: unknown, fromUser = false, said?: string): Promise<{ args: unknown; sent?: () => void }> {
  if ((verb !== 'feedback' && verb !== 'reply') || !Array.isArray(args) || typeof args[0] !== 'string' || typeof args[1] !== 'string' || !args[1].trim()) return { args };
  // A setting of the agent's session (/model, /effort) goes as typed: a line joined to it would be read as its argument.
  if (isSetting(args[1])) return { args };
  const values = [...args] as string[];
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  const task = tasks.find((task) => verb === 'feedback' ? task.path === values[0] : task.agent === values[0] || task.pane === values[0]);
  const told = !!task && (verb === 'feedback' || (!task.asks && !['blocked', 'waiting'].includes(task.agent_status)));
  if (told) values[1] = withShellLogs(db(), task.path, values[1]);
  const quiet = told && task.path ? heldQuiet(db(), task.path) : [];
  if (quiet.length) values[1] = `${values[1]}\n\n${quietSaid(quiet)}`;
  const quietGiven = quiet.length ? () => heldQuietJoined(db(), quiet.map((one) => one.id), now()) : undefined;
  const at = now();
  const machine = told && task.orchestrator === '1' && workersEnabled() ? mentionedMachine(args[1], workerList(db(), at).map((one) => one.name)) : null;
  if (machine) values[1] = `${values[1]}\n\n${machineSaid(machine)}`;
  const digest = DIGEST(tasks, verb, values[0], at);
  if (!digest) return { args: values, sent: quietGiven };
  const userSaid = said ?? (args[1] as string);
  if (fromUser && userSaid.trim()) {
    const own = await TRANSCRIPTS.readOwn(task?.path ?? digest.root).catch(() => null);
    companionSaid(db(), digest.root, userSaid, at, saidKey(statePath(SAID_KEY)), own && !own.stale ? questionAnswered(own.messages, userSaid) : null);
  }
  return {
    args: digest.line ? [values[0], `${values[1]}\n\n${digest.line}`, ...values.slice(2)] : values,
    sent: () => {
      digest.sent();
      quietGiven?.();
    },
  };
}

// ── What a product adds ─────────────────────────────────────────────────────

// An action answered by the product before `omac dashboard --act board` (omac's coreAct: git reads, loop controls,
// an issue's edit): null for a verb it does not run.
export type ActRun = { code: number; out: string };
type Primitive = (name: Parameters<typeof prim>[0], given: string[]) => ReturnType<typeof prim>;
export type ActRunner = (verb: string, fields: string[], primitive: Primitive) => Promise<ActRun | null>;
const ACT_RUNNERS: ActRunner[] = [];
export function registerActRunner(runner: ActRunner) {
  ACT_RUNNERS.push(runner);
}
async function productAct(verb: string, fields: string[], primitive: Primitive): Promise<ActRun | null> {
  for (const runner of ACT_RUNNERS) {
    const answer = await runner(verb, fields, primitive);
    if (answer) return answer;
  }
  return null;
}

// What a text the user sends a project's companion carries besides (omac's digest of what moved in the project,
// packages/code/core/digest.ts): the companion's checkout, the line added and what marks it sent; null when nothing is added.
export type Digest = (tasks: Row[], verb: string, target: string, at: number) => { root: string; line: string; sent: () => void } | null;
let DIGEST: Digest = () => null;
export function setDigest(digest: Digest) {
  DIGEST = digest;
}

// The forks of the companions' threads (#1801), as the product runs them: AGENTS what each running fork does (heldDue),
// SEND a held message given to its thread's fork, TAKING the thread that takes what is held for THREAD of the companion of
// ROOT ('' its main conversation), LIVE the threads of the chat at PATH and whether each works (null: none).
// None without the product.
export type ThreadForks = { agents: () => ForkAgent[]; send: (held: Held) => Promise<{ code: number; out: string }>; taking: (thread: string, root: string) => Promise<string>; live: (path: string) => LiveThread[] | null };
let FORKS: ThreadForks = { agents: () => [], live: () => null, taking: async () => '', send: async () => ({ code: 1, out: 'no thread forks here' }) };
export function setThreadForks(forks: ThreadForks) {
  FORKS = forks;
}

// A text the user sends from a chat (VERB feedback or reply, ARGS its target and text) the product takes over before it
// goes to the agent (#1801: to a thread of the companion, THREAD when the chat names it, #2001); null leaves it to the agent as always.
export type ChatRouter = (verb: string, args: unknown[], said?: string, thread?: string) => Promise<Record<string, unknown> | null>;
const CHAT_ROUTERS: ChatRouter[] = [];
export function registerChatRouter(router: ChatRouter) {
  CHAT_ROUTERS.push(router);
}

// Told when the user writes to a task's agent from the chat (omac takes the task off its autopilot, #1068).
const USER_WRITES: ((taskPath: string) => void)[] = [];
export function onUserWrites(fn: (taskPath: string) => void) {
  USER_WRITES.push(fn);
}

// Told when the user sends a plan back to its agent from its card, with the text they sent (#1993).
const PLANS_SENT_BACK: ((sent: SentBack) => void)[] = [];
export function onPlanSentBack(fn: (sent: SentBack) => void) {
  PLANS_SENT_BACK.push(fn);
}

// What the board only reads (the page polls some every few seconds): never an action of the
// journal, never an answer kept for a key (#612).
const isRead = (verb: unknown) => typeof verb === 'string' && READ_VERBS.has(verb);

// The user writing to a task's agent, told to the product (onUserWrites).
function tookOver(taskPath: unknown) {
  if (typeof taskPath !== 'string' || !fs.existsSync(taskPath)) return;
  for (const fn of USER_WRITES) fn(taskPath);
}

// An answer to the agent of a task a worker runs (#1156): no tmux here to type it in, it goes as the task's feedback, which
// reaches that agent through its worker.
function remoteReply(verb: unknown, given: unknown): { verb: unknown; given: unknown } {
  if (verb !== 'reply' || !workersEnabled() || !Array.isArray(given) || typeof given[0] !== 'string') return { verb, given };
  const held = leaseFor(db(), 'agent-send', [given[0]]);
  return held?.path ? { verb: 'feedback', given: [held.path, ...given.slice(1)] } : { verb, given };
}

// The Stop of the agent of a task a worker runs (#1158): no tmux here, it goes to that worker as the order agent-stop. Null
// for any other verb or agent.
async function remoteStop(verb: unknown, args: unknown[], action: string): Promise<{ code: number; out: string } | null> {
  if (verb !== 'stop' || !workersEnabled() || typeof args[0] !== 'string') return null;
  if (!leaseFor(db(), 'agent-stop', [args[0]])) return null;
  const stopped = await prim('agent-stop', [args[0]], { OMAC_ACTION_ID: action }, 60);
  return stopped.outcome === 'done' ? { code: 0, out: '' } : { code: 1, out: stopped.error };
}

// The front's logs of a task a worker runs (#1182): read on that worker (the order front-logs), never in a tmux here, which
// has no session for its path. Null for any other verb or task.
async function remoteLogs(verb: unknown, args: unknown): Promise<{ code: number; out: string } | null> {
  if (verb !== 'logs' || !workersEnabled() || !Array.isArray(args) || typeof args[0] !== 'string') return null;
  if (!leaseFor(db(), 'front-logs', [args[0]])) return null;
  const answer = await prim('front-logs', [args[0]], { OMAC_ACTION_ID: newActionId() }, 30);
  return answer.outcome === 'done' ? { code: 0, out: String(answer.result.text ?? '') } : { code: 1, out: answer.error };
}

// The verbs on an agent the Core runs itself (packages/agents/core/agentActs.ts), never through omac board. Null for any other verb.
// keys, plan and reply reach its stream bridge here, else the primitive goes where it runs: its tmux here or its worker.
async function coreAnswer(verb: unknown, args: unknown[], action: string): Promise<ActAnswer | null> {
  const target = String(args[0] ?? '');
  const primitive = (name: 'agent-answer' | 'agent-send') => (given: string[]) => prim(name, given, { OMAC_ACTION_ID: action }, 60);
  if (verb === 'seen') return agentSeen(db(), STATE, target, now(), action);
  if (verb === 'keys') {
    if (String(args[1] ?? '').trim() === 'esc') agentInterrupt(STATE, target);
    return agentAnswer(STATE, target, String(args[1] ?? ''), null, primitive('agent-answer'));
  }
  if (verb === 'plan') return agentAnswer(STATE, target, String(args[1] ?? ''), String(args[2] ?? ''), primitive('agent-answer'));
  if (verb === 'reply') return agentReply(STATE, target, String(args[1] ?? ''), agentStatusOf(target)?.value, primitive('agent-send'));
  if (verb === 'stop') {
    const quit = (message: string) => omac(['notify', 'OMAC', message], { timeout: 30 }).catch(() => undefined);
    return agentStop(target, (stopped) => prim('agent-stop', [stopped], { OMAC_ACTION_ID: action }, 60), quit, () => agentQuitScope(STATE, target));
  }
  return null;
}

// One action of the board: a job when it takes a while (packages/base/core/jobs.ts), else its answer.
async function act(asked: unknown, said: unknown, chat = false, userSaid?: string, thread?: string): Promise<Record<string, unknown>> {
  const { verb, given } = remoteReply(asked, said);
  if ((verb === 'feedback' || verb === 'reply') && Array.isArray(given) && typeof given[1] === 'string' && given[1].startsWith('!')) {
    await boardValue(verb, given);
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    const taskPath = verb === 'feedback' ? given[0] : tasks.find((task) => task.agent === given[0] || task.pane === given[0])?.path;
    return { ok: true, job: await JOBS.start('shell', [taskPath, given[1].slice(1)]) };
  }
  if (((verb === 'feedback' && chat) || verb === 'reply') && Array.isArray(given)) {
    for (const router of CHAT_ROUTERS) {
      const routed = await router(verb, given, userSaid, thread);
      if (routed) return routed;
    }
  }
  const { args, sent } = await withDigest(verb, given, true, userSaid);
  if (verb === 'feedback' && chat && Array.isArray(given)) tookOver(given[0]);
  if (jobVerb(verb, args)) {
    const job = await JOBS.start(verb as string, args, sent, chat);
    if (!chat) return { ok: true, job };
    return job.queued ? { ok: true, output: 'waiting' } : { ok: true };
  }
  const value = await boardValue(verb, args);
  const fields = value.split('\t').slice(1);
  if (isRead(verb)) {
    const { code, out } = (await remoteLogs(verb, args)) ?? (verb === 'ask' ? agentAsk(STATE, String((args as unknown[])[0])) : null)
      ?? (await productAct(String(verb), fields, (name, given) => prim(name, given)))
      ?? (await omac(['dashboard', '--act', 'board', value]));
    return { ok: code === 0, output: out };
  }
  return JOBS.during(() => actNow(verb, args, value, fields, sent));
}

async function actNow(verb: unknown, args: unknown, value: string, fields: string[], sent?: () => void): Promise<Record<string, unknown>> {
  const action = newActionId();
  actionBegan(db(), action, String(verb), value.split('\t')[1] ?? '', now());
  const checked = Array.isArray(args) ? args : [];
  const { code, out } = (await remoteStop(verb, checked, action)) ?? (await coreAnswer(verb, checked, action))
    ?? (await productAct(String(verb), fields, (name, given) => prim(name, given, { OMAC_ACTION_ID: action })))
    ?? (await omac(['dashboard', '--act', 'board', value], { env: { OMAC_ACTION_ID: action } }));
  try {
    actionEnded(db(), STATE, action, code, now());
  } catch (error) {
    console.error(`omac serve: the end of ${String(verb)} could not be journaled: ${error}`);
  }
  if (code === 0) sent?.();
  return { ok: code === 0, output: out };
}

// ── Routes ──────────────────────────────────────────────────────────────────
//
// Hono routes the request, runs the middlewares (authentication, the JSON body) and catches the errors.
// A route writes its answer itself, with `send` or as a stream, on Node's response: the compression,
// the cache headers and `Connection: close` stay the ones above.

type Env = { Bindings: HttpBindings; Variables: { device: string; body: unknown } };
export type Call = Context<Env>;

// Routed on the path as the request wrote it, never a normalized one: what the authentication reads is
// what the router reads (`..`, an encoded dot or an absolute URL name no other route).
export const API = new Hono<Env>({ getPath: (_request, options) => routeOf(options!.env!.incoming) });

const route = (answer: (req: Request, res: Response, call: Call) => unknown) => async (call: Call) => {
  await answer(call.env.incoming, call.env.outgoing, call);
  return RESPONSE_ALREADY_SENT;
};

// A worker's batch refused is sent again as is, its task silent meanwhile: said in this server's log, with the task (its header
// when the body was too large to be read) and the size (#2012).
const WORKER_EVENTS = '/api/worker/events';
API.onError((error, call) => {
  const { incoming: req, outgoing: res } = call.env;
  const refused = error instanceof Refused || error instanceof InvalidRoutine || error instanceof CredentialRefused || error instanceof LessonRefused || error instanceof WorkerRefused || error instanceof FileRefused || error instanceof ProposalRefused || error instanceof DecisionRefused || error instanceof FeedRefused || error instanceof SourceRefused;
  if (refused && routeOf(req) === WORKER_EVENTS) {
    const task = req.headers['x-omac-task'] ?? (call.get('body') as { task?: unknown } | undefined)?.task ?? 'unknown';
    console.error(`omac serve: a worker's batch refused: task ${JSON.stringify(task)}, ${contentLength(req)} bytes: ${error.message}`);
  }
  if (error instanceof Busy && !res.headersSent) send(req, res, 409, { ok: false, output: error.message });
  else if (refused && !res.headersSent) send(req, res, 400, { ok: false, output: error.message });
  else {
    console.error(`omac serve: ${req.method} ${routeOf(req)}: ${error.stack ?? error}`);
    if (!res.headersSent) send(req, res, 500, { error: 'server error' });
    else res.destroy();
  }
  return RESPONSE_ALREADY_SENT;
});

// The only place a request is let in. Behind `tailscale serve`, the relay's user first. Then a device's
// token, for everything under /api and everything that is not a read, but GET /api/session, which checks the token
// or the cookie itself, the reads a product opens (openRead: omac's preview, opened by its key, as an iframe
// sends no header), and a source's webhook, which checks its own token (sources.ts, receiveHook).
const OPEN_READS: RegExp[] = [];

const WORKER_ROUTES = '/api/worker/';

API.use(async (call, next) => {
  const { incoming: req, outgoing: res } = call.env;
  const reading = req.method === 'GET' || req.method === 'HEAD';
  const asked = call.req.path;
  const forWorkers = asked.startsWith(WORKER_ROUTES);
  if (!forWorkers && !identityAllowed(req)) {
    unauthorized(req, res, true);
    return RESPONSE_ALREADY_SENT;
  }
  const hook = req.method === 'POST' && asked.startsWith(HOOK_PATH);
  const open = hook || (!forWorkers && reading && (!asked.startsWith('/api/') || OPEN_READS.some((pattern) => pattern.test(asked)) || (req.method === 'GET' && asked === '/api/session')));
  if (!open) {
    const device = DEVICES.find(tokenOf(req));
    if (!device || DEVICES.isWorker(device) !== forWorkers) {
      unauthorized(req, res, !reading);
      return RESPONSE_ALREADY_SENT;
    }
    call.set('device', device);
  }
  await next();
});

API.post('/api/upload', route(upload));

// Every other POST carries JSON, read whole before its route, but those that read their body themselves (rawBody).
const RAW_BODIES = new Set<string>(['/api/upload']);
API.post('*', async (call, next) => {
  if (!RAW_BODIES.has(call.req.path)) call.set('body', await jsonBody(call.env.incoming, call.env.outgoing));
  await next();
});

// A POST's body against the schema of its route: refused with the schema's own message, or EXPECTED
// when one says it all. A body a domain function owns is checked there (packages/base/core/actions.ts).
function checked<Schema extends z.ZodType>(call: Call, schema: Schema, expected?: string): z.output<Schema> {
  const result = schema.safeParse(call.get('body'));
  if (!result.success) throw new Refused(expected ?? result.error.issues[0].message);
  return result.data;
}

const anObject = z.looseObject({}, { error: 'not an object' });
const KEY = 'key: 8 to 64 letters, digits, - or _';
const BODIES = {
  act: z.looseObject({ key: z.string({ error: KEY }).regex(KEY_PATTERN, { error: KEY }).optional(), thread: z.string({ error: 'thread: its id' }).min(1, { error: 'thread: its id' }).optional() }, { error: 'not an object' }),
  held: z.object({ path: z.string(), text: z.string() }),
  frontTrace: z.object({
    route: z.string().regex(/^\/[\w/.-]{0,200}$/),
    verb: z.string().regex(/^[a-z0-9-]{1,60}$/).optional(),
    method: z.enum(['GET', 'POST', 'DELETE']),
    ms: z.number().nonnegative().max(1e9),
    name: z.string().regex(/^\w{1,60}$/),
    kind: z.enum(['deadline', 'interrupted', 'unreached']),
    visibility: z.enum(['visible', 'hidden']),
    shownMs: z.number().max(1e12),
  }),
  heldCancel: z.object({ id: z.string() }),
  share: z.object({
    key: z.string({ error: KEY }).regex(KEY_PATTERN, { error: KEY }),
    root: z.string({ error: 'root: the project' }).min(1, { error: 'root: the project' }),
    comment: z.string().max(20_000).optional(),
    text: z.string().max(200_000).optional(),
    url: z.string().max(4_000).optional(),
    title: z.string().max(1_000).optional(),
    files: z.array(z.object({ path: z.string(), image: z.boolean().optional() })).max(20).optional(),
  }, { error: 'key, root, and comment, text, url, title or files' }),
  model: z.object({ path: z.string(), model: z.string().optional(), effort: z.string().optional() }),
  proposalAnswer: z.object({
    id: z.int({ error: 'id: a number' }),
    decision: z.enum(['accept', 'refuse', 'self', 'retry', 'agent'], { error: 'decision: accept, refuse, self, retry or agent' }),
    fields: z.record(z.string(), z.string(), { error: 'fields: text by name' }).optional(),
    reply: z.string({ error: 'reply: text' }).max(20_000, { error: 'reply: 20000 characters at most' }).optional(),
  }, { error: 'not an object' }),
  triageItem: z.object({
    id: z.int({ error: 'id: a number' }),
    verdict: z.enum(['ignore', 'inform', 'decide'], { error: 'verdict: ignore, inform or decide' }),
  }, { error: 'not an object' }),
  triageHanded: z.object({
    id: z.int({ error: 'id: a number' }),
    closing: z.enum(['done', 'ignore'], { error: 'closing: done or ignore' }),
  }, { error: 'not an object' }),
  decisionAnswer: z.object({
    root: z.string({ error: 'root: a project' }).min(1, { error: 'root: a project' }),
    id: z.string({ error: 'id: a point' }).min(1, { error: 'id: a point' }),
    decision: z.enum(['approve', 'refuse', 'answer', 'allow', 'deny'], { error: 'decision: approve, refuse, answer, allow or deny' }),
    choice: z.string().optional(),
    text: z.string().optional(),
  }, { error: 'not an object' }),
  feedMark: z.object({
    key: z.string({ error: 'key: a card' }).min(1, { error: 'key: a card' }),
    later: z.number({ error: 'later: a time in seconds' }).nullable().optional(),
    dismiss: z.boolean({ error: 'dismiss: true or false' }).optional(),
    vote: z.enum(['', 'up', 'down'], { error: 'vote: up, down or empty' }).optional(),
    title: z.string().max(300).optional(),
    source: z.string().max(40).optional(),
  }, { error: 'not an object' }),
  proposalGroup: z.object({ group: z.string({ error: 'group: text' }).min(1, { error: 'group: text' }) }, { error: 'not an object' }),
  inboxRead: z.object({ ids: z.array(z.int()), read: z.boolean() }),
  inboxArchive: z.object({ ids: z.array(z.int()), archived: z.boolean() }),
  lesson: z.object({ id: z.int(), action: z.enum(['accept', 'refuse', 'archive', 'restore']), text: z.string().optional() }),
  routine: z.looseObject({ root: z.string({ error: 'root: a known project' }) }, { error: 'not an object' }),
  projectIcon: z.object({ root: z.string({ error: 'root: a project' }), icon: z.string({ error: 'icon: a name' }) }, { error: 'not an object' }),
  pins: z.object({ workspace: z.string({ error: 'workspace: a workspace' }), roots: z.array(z.string(), { error: 'roots: a list of project roots' }) }, { error: 'not an object' }),
  routineId: z.looseObject({ id: z.int({ error: 'id: a number' }) }, { error: 'not an object' }),
  credential: z.object({ name: z.string().optional(), type: z.string(), root: z.string().optional(), token: z.string(), appToken: z.string().optional(), userId: z.string().optional() }, { error: 'not an object' }),
  sourceRead: z.object({ root: z.string(), source: z.string().optional() }, { error: 'not an object' }),
  webhook: z.object({ root: z.string(), name: z.string() }, { error: 'not an object' }),
  webhookId: z.object({ id: z.int({ error: 'id: a number' }) }, { error: 'not an object' }),
  secret: z.object({ name: z.string(), note: z.string().optional(), root: z.string().optional(), value: z.string(), routine: z.int().optional(), env: z.string().optional(), proposal: z.int().optional() }, { error: 'not an object' }),
  secretValue: z.object({ id: z.int({ error: 'id: a number' }), value: z.string() }, { error: 'not an object' }),
  listenToken: z.object({ value: z.string().trim().min(8).max(200) }),
  routineSecrets: z.object({ id: z.int({ error: 'id: a number' }), secrets: z.array(z.object({ credential: z.int(), env: z.string() })) }, { error: 'not an object' }),
  projectRoot: z.object({ root: z.string().min(1) }, { error: 'root: a project' }),
  credentialId: z.object({ id: z.int({ error: 'id: a number' }), confirm: z.boolean().optional(), token: z.string().optional(), appToken: z.string().optional(), userId: z.string().optional() }, { error: 'not an object' }),
  googleStart: z.object({ name: z.string().optional(), root: z.string().optional(), replace: z.int().nullable().optional(), back: z.enum(['first-start'], { error: 'back: first-start' }).optional() }, { error: 'not an object' }),
  googleFinish: z.object({ address: z.string({ error: 'address: the address of the page Google opened' }).max(4000) }, { error: 'not an object' }),
  googleClient: z.object({ clientId: z.string(), clientSecret: z.string() }, { error: 'not an object' }),
  pushSubscription: z.looseObject({ keys: z.looseObject({}) }),
  pushEndpoint: z.object({ endpoint: z.string() }),
  apnsDevice: z.object({ token: z.string(), environment: z.string() }, { error: 'not an APNs device' }),
  apnsToken: z.object({ token: z.string() }, { error: 'token: a string' }),
  apnsBadge: z.object({ count: z.int().min(0).max(100000) }, { error: 'count: a number' }),
  apnsLive: z.object({ token: z.string(), on: z.boolean(), start: z.string().max(400).optional() }, { error: 'not a live activities switch' }),
  apnsLiveToken: z.object({ token: z.string(), agent: z.string().min(1).max(200), activity: z.string().max(400), started: z.number().optional() }, { error: 'not a live activity’s token' }),
  workerPoll: z.object({ inventory: z.looseObject({}).optional(), wait: z.number().min(0).max(30).optional() }),
  workerUpdate: z.object({ worker: z.string().min(1) }),
  workerLimit: z.object({ worker: z.string().min(1), limit: z.number().int().min(0).max(MAX_AGENTS_BOUND).nullable() }),
  computerUseSession: z.object({ path: z.string().min(1), action: z.enum(['stop', 'resume']) }),
  computerUse: z.object({ worker: z.string().min(1), action: z.enum(COMPUTER_USE_ACTIONS), apps: z.array(z.object({ bundleId: z.string(), name: z.string(), icon: z.string().max(24_000).optional() })).max(200).optional() }),
  update: z.object({ workers: z.boolean().optional(), rollback: z.boolean().optional() }).optional(),
  workerResult: z.object({ order: z.string(), epoch: z.int(), code: z.int(), out: z.string() }),
  workerToken: z.object({ task: z.string().min(1), epoch: z.int() }),
  workerEnv: z.union([z.object({ task: z.string().min(1), epoch: z.int() }), z.object({ order: z.string().min(1).max(300), root: z.string().min(1).max(4000) })]),
  workerMcp: z.object({
    task: z.string().min(1), epoch: z.int(), tool: z.string().min(1).max(100), args: z.record(z.string(), z.unknown()),
    piece: z.object({ id: z.string(), base64: z.string(), offset: z.int().min(0), size: z.int().min(0), name: z.string().min(1).max(400).optional() }).optional(),
  }),
  workerFiles: z.object({ task: z.string().min(1), epoch: z.int(), name: z.string().min(1).max(400).optional() }),
  workerLessons: z.object({ lessons: z.array(z.object({ id: z.int(), root: z.string().max(4000), path: z.string().max(4000), number: z.int().nullable(), text: z.string().max(2000) })).max(500) }),
  workerUpload: z.object({ task: z.string().min(1), epoch: z.int(), name: z.string().min(1).max(300) }),
  workerPoolSkill: z.object({ name: z.string().min(1).max(200) }),
  cancelStart: z.object({ task: z.string().min(1).max(4400) }),
  workerInput: z.object({ task: z.string().min(1), epoch: z.int(), order: z.string().min(1).max(300) }),
  workerSupervise: z.object({
    task: z.string().min(1), epoch: z.int(), event: z.enum(['PreToolUse', 'PermissionRequest']), tool: z.string().min(1).max(80), cwd: z.string().max(4000),
    subject: z.string().min(1).max(100_000), seconds: z.int().min(2).max(35),
    facts: z.object({
      guard: z.string().max(4000), tracked: z.boolean(), testsEdited: z.boolean(), packageEdited: z.boolean(), nocase: z.boolean(),
      home: z.string().min(1).max(4000), homeReal: z.string().max(4000), tmp: z.string().min(1).max(4000), qa: z.boolean(),
    }),
  }),
  workerEvents: z.object({
    task: z.string(), epoch: z.int(), seq: z.int().min(1),
    git: z.object({ ahead: z.int().optional(), added: z.int().optional(), removed: z.int().optional(), dirty: z.int().optional(), unpushed: z.int().optional(), upstream: z.int().optional(), head: z.string().max(80).optional(), front: z.string().regex(/^https?:\/\/[^\s]{1,400}$/).optional(), dev: z.enum(['up', 'down', 'none']).optional(), agent: z.enum(['up', 'gone']).optional(), port: z.int().min(1).max(65535).optional(), unpublished: z.string().max(300).optional(), files: z.string().max(40_000).optional().catch(undefined) }).optional(),
    events: z.array(z.object({
      id: z.string().regex(/^[0-9]{1,12}\.[0-9]{1,6}$/), at: z.number(), kind: z.enum(['fact', 'declaration', 'decision']), type: z.string().max(40),
      source: z.string().max(40).optional(), tool: z.string().max(80).optional(), text: z.string().max(100_000).optional(), data: z.looseObject({}).optional(),
    })).max(500).optional(),
  }),
};

// ── A product's routes ──────────────────────────────────────────────────────

// What the routes a product mounts are given: the answer helpers above, the board's action, and what opens a read
// without a token, keeps a POST's body unread or adds a page.
export const ROUTE_CONTEXT = {
  route, send, queryOf, checked, anObject, act, readBody, contentLength, UPLOAD_MAX,
  openRead: (pattern: RegExp) => void OPEN_READS.push(pattern),
  rawBody: (route: string) => void RAW_BODIES.add(route),
  page: (...names: string[]) => names.forEach((name) => PAGES.add(name)),
};
export type RouteContext = typeof ROUTE_CONTEXT;
export type App = typeof API;

// A product's routes (omac's: packages/code/core/routes.ts), added before the page and what no route answers, which come last
// (the notFound handler below).
export function mountRoutes(mount: (app: App, context: RouteContext) => void) {
  mount(API, ROUTE_CONTEXT);
}

// What a product starts beside the requests (omac's: packages/code/core/routes.ts), run by server.ts once it listens, before the
// bus starts: in a preview too, told so.
export type ServerStart = { preview: boolean; server: http.Server };
export const SERVER_STARTS: ((start: ServerStart) => void)[] = [];
export function onServerStart(fn: (start: ServerStart) => void) {
  SERVER_STARTS.push(fn);
}

// ── Reads ───────────────────────────────────────────────────────────────────

API.get('/api/session', route(session));

API.get('/api/state', route(async (req, res) => send(req, res, 200, { ...(await BUS.snapshot()), here: fromThisMac(req), workers: workersEnabled(), vpsLabel: vpsLabel() })));
API.get('/api/events', route(events));
API.get('/api/chat', route((req, res) => chatEvents(req, res, queryOf(req).get('path') ?? '')));
API.get('/api/jobs', route((req, res) => send(req, res, 200, JOBS.listing())));
API.get('/api/keys', route((req, res) => send(req, res, 200, { keys: boardKeys() })));
API.get('/api/usage', route(async (req, res) => send(req, res, 200, await USAGE.current())));
API.get('/api/health', route(async (req, res) => send(req, res, 200, await currentHealth())));
API.get('/api/health/history', route(async (req, res) => send(req, res, 200, await currentHistory())));
API.get('/api/journal', route(async (req, res) => send(req, res, 200, await journal(queryOf(req)))));
API.get('/api/changelog', route(async (req, res) => send(req, res, 200, await changelog(queryOf(req)))));
API.get('/api/budget', route(async (req, res) => send(req, res, 200, await budget(queryOf(req)))));

API.get('/api/push/key', route((req, res) => {
  try {
    return send(req, res, 200, { ok: true, key: webpush.publicKey(STATE) });
  } catch (error) {
    return send(req, res, 500, { ok: false, output: (error as Error).message });
  }
}));

// The chat's report card, its question and choices, the reports before: read by the Core,
// never by `proof-summary` (a shell and a full parse, kept for the Proof view).
API.get('/api/report', route(async (req, res) => {
  const report = await reportOf(queryOf(req).get('path') ?? '');
  if (!report) return send(req, res, 404, { error: 'no such task' });
  return send(req, res, 200, { ok: true, ...report });
}));

API.get('/api/transcript', route(async (req, res) => {
  const query = queryOf(req);
  const taskPath = query.get('path') ?? '';
  if (!known(await snapshotOf(KNOWN_DOMAINS)).path.has(taskPath)) return send(req, res, 404, { error: 'no such task' });
  // The chat asks every 2 s: what it has already comes back as
  // unchanged, a few bytes.
  const data = await TRANSCRIPTS.read(taskPath);
  const digest = createHash('sha1').update(stableJson(data)).digest('hex').slice(0, 16);
  if ((query.get('since') ?? '') === digest) return send(req, res, 200, { unchanged: true, hash: digest });
  return send(req, res, 200, { ...data, hash: digest });
}));

// The sub-agents of the tasks whose agent works: the cards poll it while one does.
API.get('/api/subagents', route(async (req, res) => {
  const tasks = ((await snapshotOf(['tasks'])).tasks as Record<string, string>[])
    .filter((task) => task.agent && (task.stage === 'working' || task.agent_status === 'working'));
  const agents: Record<string, unknown[]> = {};
  await Promise.all(tasks.map(async (task) => {
    const file = await sessionFile(task.path);
    if (!file) return;
    const subagents = await subagentsOf(file, task.path);
    if (subagents.length) agents[task.path] = subagents;
  }));
  return send(req, res, 200, { agents });
}));

// The open work list of the tasks whose agent works: the cards poll it while one does.
API.get('/api/worklists', route(async (req, res) => {
  const tasks = ((await snapshotOf(['tasks'])).tasks as Record<string, string>[])
    .filter((task) => task.agent && (task.stage === 'working' || task.agent_status === 'working'));
  const lists: Record<string, unknown> = {};
  await Promise.all(tasks.map(async (task) => {
    try {
      const list = openWorkList((await TRANSCRIPTS.read(task.path)).messages ?? []);
      if (list) lists[task.path] = list;
    } catch {}
  }));
  return send(req, res, 200, { lists });
}));

API.get('/api/subagent', route(async (req, res) => {
  const query = queryOf(req);
  const taskPath = query.get('path') ?? '';
  if (!known(await snapshotOf(KNOWN_DOMAINS)).path.has(taskPath)) return send(req, res, 404, { error: 'no such task' });
  const file = await sessionFile(taskPath);
  const id = query.get('id') || (file ? subagentCalled(file, query.get('call') ?? '') : '');
  const agent = file && id ? await subagentOf(file, id, taskPath) : null;
  if (!agent) return send(req, res, 404, { error: 'no such sub-agent' });
  return send(req, res, 200, agent);
}));

API.get('/api/qa/steps', route(async (req, res) => {
  const steps = await qaSteps(queryOf(req).get('path') ?? '');
  if (steps === null) return send(req, res, 404, { error: 'no such task' });
  return send(req, res, 200, { steps });
}));

API.get('/api/held', route(async (req, res) => {
  const taskPath = queryOf(req).get('path') ?? '';
  if (!known(await snapshotOf(KNOWN_DOMAINS)).path.has(taskPath)) return send(req, res, 404, { error: 'no such task' });
  return send(req, res, 200, { ok: true, held: heldOf(db(), taskPath) });
}));

API.get('/api/proof/view', route(async (req, res) => {
  const query = queryOf(req);
  const html = await proofView(query.get('path') ?? '', query.get('name') ?? '');
  if (html === null) return send(req, res, 404, { error: 'no such page' });
  return send(req, res, 200, { ok: true, html });
}));

API.get('/api/proof/shot', route(async (req, res) => {
  const query = queryOf(req);
  const shot = await proofShot(query.get('path') ?? '', query.get('name') ?? '');
  if (shot === null) return send(req, res, 404, { error: 'no such capture' });
  return send(req, res, 200, shot, { kind: 'image/png' });
}));

// Its prompts: the text of each prompt file, those offered and those a routine takes, to read in Settings › Routines.
API.get('/api/routines', route((req, res) => {
  const routines = listRoutines(db());
  const files = routinePromptFiles();
  return send(req, res, 200, { ok: true, routines, files, prompts: routinePromptTexts([...files, ...routines.map((routine) => routine.promptFile)]) });
}));

// The commands the task's agent ran (packages/agents/core/commands.ts): its hooks' journal, newest first; failed=1 keeps the failures.
API.get('/api/task-commands', route(async (req, res) => {
  const query = queryOf(req);
  const taskPath = query.get('path') ?? '';
  if (!known(await snapshotOf(KNOWN_DOMAINS)).path.has(taskPath)) return send(req, res, 404, { error: 'no such task' });
  return send(req, res, 200, { ok: true, commands: listCommands(db(), taskPath, { failed: query.get('failed') === '1' }) });
}));

API.get('/api/lessons', route((req, res) => {
  const lessonRoot = queryOf(req).get('root') ?? '';
  if (!knownProject(db(), lessonRoot)) return send(req, res, 404, { error: 'no such project' });
  syncLessonsFile(db(), lessonRoot, Date.now() / 1000);
  const { used, max, left } = lessonsBudget(db(), lessonRoot);
  return send(req, res, 200, { ok: true, lessons: projectLessons(db(), lessonRoot), maxBytes: max, used, left });
}));

// The lessons proposed in every project, each a card of To do until it is accepted or refused (#1906).
API.get('/api/lessons/proposed', route((req, res) => send(req, res, 200, { ok: true, lessons: proposedLessons(db()) })));

API.get('/api/inbox', route((req, res) => send(req, res, 200, { ok: true, messages: listMessages(db(), { archived: queryOf(req).get('archived') === '1' }) })));

API.get('/api/inbox/file', route((req, res) => {
  const query = queryOf(req);
  const file = attachmentPath(db(), STATE, Number(query.get('id')), query.get('name') ?? '');
  if (file === null) return send(req, res, 404, { error: 'no such file' });
  const extension = path.extname(file).toLowerCase();
  return send(req, res, 200, fs.readFileSync(file), {
    kind: DOWNLOAD_TYPES[extension] ?? TYPES[extension] ?? 'application/octet-stream',
    headers: [
      ['Content-Disposition', `${INLINE_IMAGES.has(extension) ? 'inline' : 'attachment'}; filename="${path.basename(file).replace(/[^A-Za-z0-9._-]/g, '_')}"`],
      ['Content-Security-Policy', 'sandbox'],
    ],
  });
}));

// The artifacts (core/artifacts.ts) of a project's companion (path '') or of a task (its worktree), latest changed first.
// Several `root` (a project's folder and its repos, #1728) gather all theirs, companion and tasks, up to PROJECT_ARTIFACTS.
const PROJECT_ARTIFACTS = 1000;
API.get('/api/artifacts', route((req, res) => {
  const query = queryOf(req);
  const roots = query.getAll('root');
  if (roots.length > 1) return send(req, res, 200, { ok: true, artifacts: listArtifacts(db(), { roots, limit: PROJECT_ARTIFACTS }) });
  return send(req, res, 200, { ok: true, artifacts: listArtifacts(db(), { root: query.get('root') ?? '', path: query.has('path') ? query.get('path') ?? '' : undefined }) });
}));

// Removes an artifact with all its versions and their files.
API.delete('/api/artifacts', route((req, res) => {
  if (!deleteArtifact(db(), STATE, Number(queryOf(req).get('id')))) return send(req, res, 404, { error: 'no such artifact' });
  return send(req, res, 200, { ok: true });
}));

// The text of a version (a page, Markdown, a CSV), for the cockpit to show: a page goes in the sandboxed iframe.
API.get('/api/artifacts/text', route((req, res) => {
  const query = queryOf(req);
  const found = artifactFile(db(), STATE, Number(query.get('id')), Number(query.get('version')) || undefined);
  if (found === null) return send(req, res, 404, { error: 'no such artifact' });
  return send(req, res, 200, { ok: true, kind: found.kind, name: found.name, text: fs.readFileSync(found.file, 'utf8') });
}));

API.get('/api/artifacts/file', route((req, res) => {
  const query = queryOf(req);
  const found = artifactFile(db(), STATE, Number(query.get('id')), Number(query.get('version')) || undefined);
  if (found === null) return send(req, res, 404, { error: 'no such artifact' });
  const extension = path.extname(found.name).toLowerCase();
  return send(req, res, 200, fs.readFileSync(found.file), {
    kind: DOWNLOAD_TYPES[extension] ?? TYPES[extension] ?? 'application/octet-stream',
    headers: [
      ['Content-Disposition', `${INLINE_IMAGES.has(extension) ? 'inline' : 'attachment'}; filename="${found.name.replace(/[^A-Za-z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(found.name)}`],
      ['Content-Security-Policy', 'sandbox'],
    ],
  });
}));

// An agent's proposal (packages/conversation/core/agentProposals.ts, #1469): what it asks, its kind's fields, its answer once given.
API.get('/api/agent-proposals/:id{[0-9]+}', route((req, res, call) => {
  const proposal = getProposal(db(), Number(call.req.param('id')));
  if (!proposal) return send(req, res, 404, { error: 'no such proposal' });
  return send(req, res, 200, { ok: true, proposal, kind: proposalKinds()[proposal.kind] ?? null });
}));

API.get('/api/proof/file', route(async (req, res) => {
  const query = queryOf(req);
  const file = await proofDownload(query.get('path') ?? '', query.get('name') ?? '');
  if (file === null) return send(req, res, 404, { error: 'no such file' });
  const extension = path.extname(file.filename).toLowerCase();
  const kind = DOWNLOAD_TYPES[extension] ?? TYPES[extension] ?? 'application/octet-stream';
  return send(req, res, 200, file.body, {
    kind,
    headers: [
      ['Content-Disposition', `${INLINE_IMAGES.has(extension) ? 'inline' : 'attachment'}; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`],
      ['Content-Security-Policy', 'sandbox'],
    ],
  });
}));

// The incoming triage (packages/conversation/core/triage.ts, #1507) of a project, every project without root: its sources
// (last poll, cursor, error), the items of the last seven days by verdict with who settled them, today's tokens.
API.get('/api/home', route(async (req, res) => send(req, res, 200, { ok: true, ...(await homeView(vault(), now(), queryOf(req).get('tz') ?? '')) })));
API.get('/api/triage', route((req, res) => send(req, res, 200, { ok: true, ...triageView(db(), queryOf(req).get('root') ?? '', now()) })));

// ── Actions ─────────────────────────────────────────────────────────────────

// Who answered a proposal: the Tailscale login the relay names, else the user of this cockpit.
const answeredBy = (req: Request) => {
  const login = req.headers['tailscale-user-login'];
  return typeof login === 'string' && login.trim() ? login.trim() : 'user';
};

// Each agent told of its answered proposals, as a message at the end of its turn; a companion asleep is woken, unless omac or
// the user did it already (a mail draft, an Asana change, a Slack message, #1572): it is only told. A card done that needs
// nothing of it (quietAnswer, #1613) opens no turn: it goes with the next text it is sent (withDigest). A card a thread made is
// told to that thread, which opens again for it (#2073).
export async function tellProposals(proposals: Proposal[]) {
  const answered = proposals.filter((proposal) => !stillRuns(proposal));
  const tasks = tableRows(db(), 'tasks');
  const woken = new Set<string>();
  for (const proposal of answered) {
    const thread = proposal.thread ? await FORKS.taking(proposal.thread, proposal.root) : '';
    const target = tellAgent((path, text, quiet) => holdMessage(db(), path, text, now(), quiet, thread), tasks, proposal);
    const row = tasks.find((task) => task.path === target);
    if (target && !thread && !isDirect(proposal.kind) && !quietAnswer(proposal) && row?.orchestrator === '1' && (!row.agent || row.agent === '-')) woken.add(proposal.root);
  }
  if (answered.length) fs.writeFileSync(statePath('held.request'), '');
  for (const root of woken) await omac(['orchestrator', '--wake-asleep', root]).catch(() => undefined);
}

// The stop of the server lets the run of an accepted card end, and takes no answer meanwhile (#1988).
setProposalGate({ stopping: () => (JOBS.stopping ? STOPPING : ''), during: (id, title, work) => JOBS.card(id, title, work) });

// The cards whose run the last stop cut, settled once the server listens, each agent told (settleInterrupted); looked at
// again while what one had started may still be going on.
const SETTLE_AGAIN_MS = 15_000;
export async function settleCards(): Promise<void> {
  if (await settleInterrupted(db(), now(), async (proposal) => {
    await tellProposals([proposal]).catch((error) => console.error(`omac serve: proposal ${proposal.id}: ${error}`));
  }, { stateDir: STATE })) {
    setTimeout(() => void settleCards().catch((error) => console.error(`omac serve: proposals: ${error}`)), SETTLE_AGAIN_MS).unref();
  }
}

// The user's answer to an agent's proposal: accept (its fields as proposed or as changed) runs it here, refuse runs nothing;
// self (the user did it) runs nothing, retry runs again a failed one; either way the agent is told, with the reply to its
// question if it asked one.
// Answered once the answer is recorded, the run going on (#1703): a task card's start outlasts the page's 30 s.
API.post('/api/agent-proposals/answer', route((req, res, call) => {
  const { id, decision, fields, reply } = checked(call, BODIES.proposalAnswer);
  const { proposal, ran } = answerProposalSoon(db(), id, { decision, fields, reply, by: answeredBy(req) }, now(), { stateDir: STATE });
  void ran.then((done) => tellProposals([done])).catch((error) => console.error(`omac serve: proposal ${id}: ${error}`));
  return send(req, res, 200, { ok: true, proposal });
}));

// The points that wait on the user in a project, for the cards of its companion's chat (#1513): each with its text,
// choices, why it is critical and the companion's opinion; and the decisions sent since a day, by whom.
const rootPoints = async (root: string) => {
  const rows = await snapshotOf(['tasks', 'loop']);
  return projectPoints(rows.tasks as Row[], rows.loop as Row[], root);
};

API.get('/api/decisions', route(async (req, res) => {
  const root = queryOf(req).get('root') ?? '';
  if (!root) return send(req, res, 400, { error: 'root: a project' });
  return send(req, res, 200, { ok: true, ...decisionCards(db(), root, await rootPoints(root), now()) });
}));

// The user's decision on a point's card in the companion's chat: sent to the task's agent by the verbs of its card
// (keys, plan, reply), no relay by the companion, a critical point too, since the user clicked it.
API.post('/api/decisions/answer', route(async (req, res, call) => {
  const { root, ...card } = checked(call, BODIES.decisionAnswer);
  const verb = async (name: string, args: string[]) => {
    const answer = await act(name, args);
    if (answer.ok === false) throw new Error(String(answer.output ?? `${name} failed`));
    return String(answer.output ?? '');
  };
  const { sentBack, ...decided } = await decideOnCard(db(), root, await rootPoints(root), card, DECISION_READERS, verb, now());
  if (sentBack) for (const tell of PLANS_SENT_BACK) tell(sentBack);
  return send(req, res, 200, { ok: true, ...decided, ...decisionCards(db(), root, await rootPoints(root), now()) });
}));

// The To-do feed (#1540): a card put off to an hour, set aside, or voted on (packages/conversation/core/feed.ts).
API.post('/api/feed/mark', route((req, res, call) => {
  const { key, ...change } = checked(call, BODIES.feedMark);
  return send(req, res, 200, { ok: true, mark: markCard(db(), key, change, now()) });
}));

// The points that wait on the user in every project (a task's question, permission or plan), for the To-do feed.
API.get('/api/feed/points', route(async (req, res) => {
  const rows = await snapshotOf(['tasks', 'loop']);
  const roots = [...new Set((rows.tasks as Row[]).map((task) => projectOf(db(), String(task.root ?? ''))).filter(Boolean))];
  const cards = await Promise.all(roots.map(async (root) => decisionCards(db(), root, await projectPoints(rows.tasks as Row[], rows.loop as Row[], root), now()).points));
  return send(req, res, 200, { ok: true, points: cards.flat() });
}));

// The cards put off whose hour came, back in the feed: each told once on the phone (omac notify --phone later, where the
// rule of what disturbs the user decides, #1900), its tap opening the feed.
registerPass('feed', { run: async () => {
  if (PREVIEW) return 0;
  const woken = wakeDue(db(), now());
  if (!woken.length) return 0;
  for (const notice of wokenNotices(woken, (await catalog()).text['feed.back.body'] ?? 'Back in To do')) await omac(notice, { timeout: 30 }).catch(() => undefined);
  return 0;
} });

// The user's correction of a triaged item: an item reclassified decide is prepared at the preparation's next run.
API.post('/api/triage/item', route((req, res, call) => {
  const { id, verdict } = checked(call, BODIES.triageItem);
  return send(req, res, 200, { ok: true, item: reclassify(db(), id, verdict, now()) });
}));

// The user closes a message handed to a companion that still has no card (#1913): done by them, or ignored.
API.post('/api/triage/handed', route((req, res, call) => {
  const { id, closing } = checked(call, BODIES.triageHanded);
  return send(req, res, 200, { ok: true, item: closeHanded(db(), id, closing, now()) });
}));

// Every proposal of one agent's turn still waiting, accepted at once.
API.post('/api/agent-proposals/accept-group', route((req, res, call) => {
  const { group } = checked(call, BODIES.proposalGroup);
  const { proposals, ran } = acceptGroupSoon(db(), group, answeredBy(req), now(), { stateDir: STATE });
  void ran.then(tellProposals).catch((error) => console.error(`omac serve: proposals of ${group}: ${error}`));
  return send(req, res, 200, { ok: true, proposals });
}));

API.post('/api/login', route((req, res) => {
  const cookie = `omac_token=${tokenOf(req)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`;
  return send(req, res, 200, { ok: true }, { headers: [['Set-Cookie', cookie]] });
}));

API.post('/api/refresh', route(async (req, res) => {
  const { code, out } = await omac(['state', '--refresh'], { timeout: 120 });
  return send(req, res, 200, { ok: code === 0, output: out });
}));

API.post('/api/usage/refresh', route(async (req, res) => send(req, res, 200, await USAGE.refresh(true))));
// This server's omac updated and restarted (Machines view, #1292): rollback goes back to the commit before the last update
// instead; workers asks every worker to follow it once the new server is up (followWantedUpdate at their next poll).
API.post('/api/update', route((req, res, call) => {
  const { workers = false, rollback = false } = checked(call, BODIES.update, 'workers and rollback: booleans') ?? {};
  const job = JOBS.startUpdate(rollback ? 'rollback' : 'update');
  const asked = workers && !rollback && workersEnabled() ? wantUpdateAll(db(), now()) : [];
  return send(req, res, 200, { ok: true, job, workers: asked });
}));

API.post('/api/act', route(async (req, res, call) => {
  const data = checked(call, BODIES.act);
  const verb = data.verb ?? '';
  const run = () => act(verb, data.args ?? [], data.chat === true, undefined, data.thread);
  return send(req, res, 200, data.key === undefined || isRead(verb) ? await run() : await once(db(), data.key, now(), run));
}));

// The iPhone's Share menu and Siri (#1882, share.ts): the projects it can send to, and a message to one's companion. What
// is shared goes in a block marked as from outside; the comment alone is the user's word. The key makes a retry harmless;
// a refusal (400) is not kept with it, so the same key sends once its cause is fixed.
API.get('/api/share/projects', route(async (req, res) => {
  const snapshot = await snapshotOf(['tasks', 'projectColors']);
  const projects = shareProjects(snapshot.tasks as Row[], (snapshot.projectColors ?? {}) as Record<string, number>);
  return send(req, res, 200, { ok: true, projects: projects.map(({ companion: _, ...project }) => project), uploadMax: UPLOAD_MAX });
}));

API.post('/api/share', route(async (req, res, call) => {
  const data = checked(call, BODIES.share);
  const run = async () => {
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    const project = shareProjects(tasks, {}).find((one) => one.root === data.root);
    if (!project) throw new Refused('no companion in this project');
    const files = data.files ?? [];
    if (files.some((file) => !isUpload(file.path, statePath('uploads')) || !fs.existsSync(file.path))) throw new Refused('a file the Core was not given (/api/upload)');
    const note = (await omac(['prompts', '--text', 'shared-content'])).out.trim();
    const { message, said } = sharedMessage({ ...data, files }, note);
    if (!message.trim()) throw new Refused('nothing to send');
    if (/^[!/]/.test(message)) throw new Refused('a command (! or /) is typed in the cockpit, not sent from the phone');
    const answer = await act('feedback', [project.companion, message], true, said);
    if (answer.ok === false) throw new Refused(String(answer.output || 'not sent'));
    return { ...answer, ok: true, project: project.name };
  };
  return send(req, res, 200, await once(db(), data.key, now(), run));
}));

// The task workers (#1155, docs/WORKERS.md): a worker calls, the Core answers; a poll is its heartbeat. Nothing here
// answers without OMAC_WORKERS.
function workerNamed(call: Call): string {
  if (!workersEnabled()) throw new WorkerRefused('workers are not enabled (OMAC_WORKERS)');
  return DEVICES.name(call.get('device'));
}

// What each agent session weighs on this server (#1689, the Machines view's resources), read at most every 30 s since the
// view asks every 10 s; the last reading stays when one fails.
// slice (#1790): the agents' slice of this server, its CPU over the time since the reading before.
const SESSIONS_EVERY = 30;
let sessionsRead: { at: number; sessions: { path: string; mb: number }[]; slice: SliceView | null } = { at: 0, sessions: [], slice: null };
async function sessionsMemory() {
  if (now() - sessionsRead.at < SESSIONS_EVERY) return sessionsRead;
  const answer = await prim('session-memory', [], {}, 20);
  const done = answer.outcome === 'done';
  const sessions = done ? sessionMemory(String(answer.result.panes ?? ''), String(answer.result.procs ?? '')) : sessionsRead.sessions;
  const slice = done ? sliceSeen('', answer.result.slice) : sessionsRead.slice;
  sessionsRead = { at: now(), sessions, slice };
  return sessionsRead;
}

// The agents' slice of a machine (MACHINE: '' for this server) as read now (TEXT, agents_slice_show). Its CPU comes from the
// last two readings that differ: a worker's inventory is asked for more often than the worker reads it again.
const sliceReadings = new Map<string, { at: number; reading: SliceReading; view: SliceView | null }>();
function sliceSeen(machine: string, text: unknown): SliceView | null {
  const slice = parseSlice(typeof text === 'string' ? text : null);
  if (slice?.state !== 'on') return sliceView(slice, null, 0);
  const before = sliceReadings.get(machine);
  if (before && before.reading.cpuNs === slice.reading.cpuNs) return before.view;
  const view = sliceView(slice, before?.reading ?? null, before ? now() - before.at : 0);
  sliceReadings.set(machine, { at: now(), reading: slice.reading, view });
  return view;
}

// The Machines view (#1182): this Core's omac and protocol beside each worker's, and when a quiet worker is silent, then lost.
// rooms (#1202): the room of each machine, this server first, as a start would be decided on it, with its limit of agents (#1203);
// placement (#1204): where omac would place a start that names no machine now, for the Start's automatic choice.
// choices (#1904): the machines a launch may name and whether each can take it now (launchChoices).
// sessions (#1689): this server's agent sessions and their memory in MB, by checkout.
// starts (#1964): the starts that wait for their worker, which cancel-start cancels.
API.get('/api/workers', route(async (req, res) => {
  const [health, accounts, localLimit, { sessions, slice }] = await Promise.all([currentHealth(), hereAccounts(), maxAgents(), sessionsMemory()]);
  const here = omacVersion();
  const rooms = machineRooms(db(), now(), here, { load: health.load, agents: health.agents ?? 0, limit: localLimit || null });
  const workers = workerList(db(), now()).map((worker) => ({ ...worker, slice: sliceSeen(worker.name, (worker.inventory.load as { slice?: unknown } | undefined)?.slice) }));
  return send(req, res, 200, { enabled: workersEnabled(), here: { omac: here, protocol: PROTOCOL, silent: silentAfter(), lost: lostAfter(), offlineWarn: offlineWarnAfter(), ...accounts }, workers, leases: leases(db()), starts: pendingStarts(db()), rooms, placement: workersEnabled() && rooms.length > 1 ? pickMachine(rooms) : null, choices: workersEnabled() ? launchChoices(workers, now(), here) : [], sessions, slice });
}));

// A worker's omac updated from the Machines view (#1182): the order update to this server's commit (#1186), refused while an
// agent works on that worker.
API.post('/api/workers/update', route((req, res, call) => {
  const { worker } = checked(call, BODIES.workerUpdate, 'worker: the name of a paired worker');
  if (!workersEnabled()) throw new WorkerRefused('workers are not enabled (OMAC_WORKERS)');
  return send(req, res, 200, { ok: true, order: askUpdate(db(), worker, busyOn(db(), worker, now()), now(), omacVersion().commit) });
}));

// A start that still waits for its worker (offline, or updating first) cancelled from the Machines view (#1964): TASK as
// `starts` of GET /api/workers names it.
API.post('/api/workers/cancel-start', route((req, res, call) => {
  const { task } = checked(call, BODIES.cancelStart, 'task: the task of a start that waits');
  if (!workersEnabled()) throw new WorkerRefused('workers are not enabled (OMAC_WORKERS)');
  cancelStart(db(), task, now());
  return send(req, res, 200, { ok: true });
}));

// Align, from the Machines view (#1813): the worker aligns its pool of Claude plugins and skills on this server's again.
API.post('/api/workers/pool-align', route((req, res, call) => {
  const { worker } = checked(call, BODIES.workerUpdate, 'worker: the name of a paired worker');
  if (!workersEnabled()) throw new WorkerRefused('workers are not enabled (OMAC_WORKERS)');
  return send(req, res, 200, { ok: true, order: askPoolAlign(db(), worker, now()) });
}));

// A worker's limit of agents set from the Machines view (#1203): the loop starts a task there only below it; null or 0, none.
API.post('/api/workers/limit', route(async (req, res, call) => {
  const { worker, limit } = checked(call, BODIES.workerLimit, `worker: the name of a paired worker, limit: 0 to ${MAX_AGENTS_BOUND} or null`);
  if (!workersEnabled()) throw new WorkerRefused('workers are not enabled (OMAC_WORKERS)');
  return send(req, res, 200, { ok: true, limit: setWorkerLimit(db(), worker, limit) });
}));

// The Mac omac runs on, for computer use (#2038): its orders run in place, its driver read in the background. Started by server.ts.
export const COMPUTER_USE_HERE = new ComputerUseHere({
  db, now,
  run: async (args, seconds) => {
    const { code, out, stdout } = await omac(['prim', ...args], { timeout: seconds });
    return { code, out: stdout ?? JSON.stringify({ ok: false, error: out }) };
  },
});
// A machine but this one takes an order only when workers are on.
const machineAllowed = (worker: string) => {
  if (worker !== HERE && !workersEnabled()) throw new WorkerRefused('workers are not enabled (OMAC_WORKERS)');
};

// Computer use in the background on a Mac, a worker or this one (#1890, #2038, docs/WORKERS.md § 10). The gestures of a task's agent read from the
// end of its transcript (the last TAIL bytes: a long task keeps its recent gestures), on the machine it runs on (taskOn).
const COMPUTER_USE_TAIL = 4 * 1024 * 1024;
const computerUseRead = new Map<string, { size: number; mtime: number; journal: Journal }>();
async function computerUseJournal(taskPath: string): Promise<Journal> {
  const found = await TRANSCRIPTS.find(taskPath);
  const file = found?.[1] ?? '';
  if (!file) return { gestures: [], image: '' };
  try {
    const { size, mtimeMs: mtime } = await fs.promises.stat(file);
    const kept = computerUseRead.get(file);
    if (kept && kept.size === size && kept.mtime === mtime) return kept.journal;
    const start = Math.max(0, size - COMPUTER_USE_TAIL);
    const handle = await fs.promises.open(file, 'r');
    try {
      const buffer = Buffer.alloc(size - start);
      await handle.read(buffer, 0, buffer.length, start);
      const lines = buffer.toString('utf8').split('\n');
      const journal = journalOf(start > 0 ? lines.slice(1) : lines);
      computerUseRead.delete(file);
      computerUseRead.set(file, { size, mtime, journal });
      if (computerUseRead.size > 64) computerUseRead.delete(computerUseRead.keys().next().value!);
      return journal;
    } finally {
      await handle.close();
    }
  } catch {
    return { gestures: [], image: '' };
  }
}

// The Macs where an agent made a gesture a moment ago, with that task: the live leases of the Macs the user turned it on for, and the
// tasks of this one whose agent is in its turn.
async function computerUseWorking(): Promise<Map<string, { task: string; app: string }>> {
  const working = new Map<string, { task: string; app: string }>();
  for (const held of (workersEnabled() ? leases(db()) : []).filter((one) => one.state === 'live' && one.path && computerUseSetting(db(), one.worker).enabled && computerUseConfigured(db(), one.worker))) {
    if (working.has(held.worker)) continue;
    const journal = await computerUseJournal(held.path);
    if (workingNow(journal, now())) working.set(held.worker, { task: held.task, app: journal.gestures.at(-1)?.app ?? '' });
  }
  if (!computerUseSetting(db(), HERE).enabled || !computerUseConfigured(db(), HERE)) return working;
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  for (const task of tasks.filter((one) => one.agent_status === 'working' && (!one.worker || one.worker === '-'))) {
    const journal = await computerUseJournal(task.path);
    if (!workingNow(journal, now())) continue;
    working.set(HERE, { task: path.basename(task.path), app: journal.gestures.at(-1)?.app ?? '' });
    break;
  }
  return working;
}

// Settings › Agents › Computer use: each Mac's setting and state, this one first, and what an agent does there now. This Mac is
// read again behind the answer, never before it; reading: its first reading has not come back yet.
API.get('/api/computer-use', route(async (req, res) => {
  COMPUTER_USE_HERE.look();
  const working = await computerUseWorking();
  const machines = computerUseMachines(db(), now(), new Set(working.keys())).map((machine) => ({ ...machine, working: working.get(machine.worker) ?? null }));
  return send(req, res, 200, { ok: true, enabled: workersEnabled(), machines, reading: onMac() && !machineInventory(db(), HERE) });
}));

// The user's action on a Mac: on, off, the list of applications, install, the permissions' guide, Stop, Resume.
API.post('/api/workers/computer-use', route((req, res, call) => {
  const { worker, action, apps } = checked(call, BODIES.computerUse, `worker: a paired Mac worker or ${HERE}, action: ${COMPUTER_USE_ACTIONS.join(', ')}, apps: [{bundleId, name}]`);
  machineAllowed(worker);
  const done = computerUseAct(db(), worker, action, now(), { apps, by: 'cockpit' });
  return send(req, res, 200, { ok: true, setting: done.setting, order: done.order?.id ?? null });
}));

// The applications of a Mac, read there for the list's picker; a Mac asleep does not answer.
API.post('/api/workers/computer-use/apps', route(async (req, res, call) => {
  const { worker } = checked(call, BODIES.workerUpdate, `worker: the name of a paired Mac worker, or ${HERE}`);
  machineAllowed(worker);
  const answered = await awaitAnswer(db(), computerUseApps(db(), worker, now()).id, 90_000);
  if (!answered) return send(req, res, 504, { error: worker === HERE ? 'this Mac did not answer' : `${worker} did not answer: is it awake?` });
  const answer = parsePrim(answered.code ?? 1, answered.out);
  if (answer.outcome !== 'done') return send(req, res, 502, { error: answer.error || 'the Mac could not list its applications' });
  return send(req, res, 200, { ok: true, apps: Array.isArray(answer.result.apps) ? answer.result.apps : [] });
}));

// A task's gestures on its Mac, newest last, and the live bar's facts: working now, the last window captured, the Mac's state.
API.get('/api/task-computer-use', route(async (req, res) => {
  const taskPath = queryOf(req).get('path') ?? '';
  if (!known(await snapshotOf(KNOWN_DOMAINS)).path.has(taskPath)) return send(req, res, 404, { error: 'no such task' });
  const held = computerUseTask(db(), taskPath);
  // Not a Mac computer use was set up on (Linux, a Mac never set up): at once, and the page stops asking.
  if (!held || !computerUseConfigured(db(), held.worker)) return send(req, res, 200, { ok: true, watch: false, machine: '', state: 'unavailable', gestures: [], live: false, image: '', agent: '' });
  const journal = await computerUseJournal(taskPath);
  const live = workingNow(journal, now());
  const machine = computerUseMachines(db(), now(), live ? new Set([held.worker]) : new Set()).find((one) => one.worker === held.worker);
  const session = computerUseSessionStop(db(), held.worker, held.task);
  return send(req, res, 200, {
    ok: true, watch: true, machine: held.worker, here: held.worker === HERE, state: machine?.state ?? 'unavailable', stoppedAt: machine?.setting.stoppedAt ?? null,
    session: session ? { stoppedAt: session.at, by: session.by } : null, events: computerUseSessionEvents(db(), held.worker, held.task).slice(-50),
    gestures: journal.gestures.slice(-300), apps: machine?.setting.apps ?? [], live, image: live ? journal.image : '', agent: held.agent,
  });
}));

// Stop or Resume in a task's live bar (#1918): that task's agent alone, the other agents of its Mac going on.
API.post('/api/task-computer-use', route(async (req, res, call) => {
  const { path: taskPath, action } = checked(call, BODIES.computerUseSession, 'path: a task on a Mac, action: stop or resume');
  const held = computerUseTask(db(), taskPath);
  if (held?.worker === HERE && !known(await snapshotOf(KNOWN_DOMAINS)).path.has(taskPath)) return send(req, res, 404, { error: 'no such task' });
  if (!held || !computerUseConfigured(db(), held.worker)) throw new WorkerRefused('this task does not run on a Mac computer use is set up on');
  const order = computerUseActSession(db(), held.worker, held.task, action, now(), 'cockpit');
  return send(req, res, 200, { ok: true, order: order.id });
}));

API.post('/api/worker/poll', route(async (req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerPoll, 'inventory: an object, wait: 0 to 30 seconds');
  if (heartbeat(db(), worker, body.inventory ?? {}, now())) projectRemoteTasks(db(), STATE);
  renewComputerUse(db(), worker, now());
  const here = omacVersion();
  if (updateWanted(db(), worker)) followWantedUpdate(db(), worker, busyOn(db(), worker, now()), now(), BOOTED_AT, here.commit ?? '');
  updateForStarts(db(), worker, now(), here);
  let orders = sendOrders(db(), worker, now(), here);
  if (!orders.length && body.wait) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        queued.off(worker, done);
        req.off('close', done);
        resolve();
      };
      const timer = setTimeout(done, body.wait! * 1000);
      queued.on(worker, done);
      req.on('close', done);
    });
    if (res.destroyed) return;
    orders = sendOrders(db(), worker, now(), here);
  }
  const tasks = leases(db()).filter((held) => held.worker === worker && held.path && held.state !== 'waiting').map(({ task, path, session, epoch }) => ({ task, path, session, epoch }));
  return send(req, res, 200, { ok: true, orders: orders.map(({ id, name, args, epoch, task }) => ({ id, name, args, epoch, task })), tasks });
}));

API.post('/api/worker/result', route((req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerResult, 'order, epoch, code and out');
  const accepted = answerOrder(db(), STATE, worker, body, now(), () => SCHEDULER.stateMoved('worker agent'));
  return send(req, res, 200, { ok: true, accepted });
}));

// The setup-token of the Claude account the VPS picked for a task of this worker (#1188, docs/WORKERS.md § 5), asked each time
// its agent starts: only by the worker of the lease, at its epoch, while it is waiting or live (tokenAccount). Read from the
// secrets (omac pool token-get) and sent in this answer only: never kept in omac.db, an order or a log.
API.post('/api/worker/token', route(async (req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerToken, 'task and epoch');
  const account = tokenAccount(db(), worker, body.task, body.epoch);
  const { code, stdout } = await omac(['pool', 'token-get', account], { timeout: 30, data: true });
  const token = (stdout ?? '').trim();
  if (code !== 0 || !token) throw new WorkerRefused(`no setup-token for ${account} on the server (Settings › Accounts)`);
  return send(req, res, 200, { ok: true, account, token });
}));

// The auto memory of the project of a task of this worker, as this server keeps it (#1191, docs/WORKERS.md § 5), asked at each
// Start of its agent there: only by the worker of the lease, at its epoch, while it is waiting or live.
API.post('/api/worker/memory', route((req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerToken, 'task and epoch');
  const held = heldLease(db(), worker, body.task, body.epoch);
  return send(req, res, 200, { ok: true, files: memoryFiles(taskMemoryDir(db(), STATE, held.task)) });
}));

// The lessons an agent proposed on this worker before its reports carried them here (#1906, docs/WORKERS.md § 5), sent once
// by its daemon after an update: each proposed at its task, found by its lease; the ids taken answered.
API.post('/api/worker/lessons', route((req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerLessons, 'lessons: [{id, root, path, number, text}]');
  return send(req, res, 200, { ok: true, taken: takeStrandedLessons(db(), worker, body.lessons, now()) });
}));

// A file of the files/ folder of the project of a task of this worker, or their list without a name (#1529, docs/WORKERS.md
// § 5, packages/workers/core/workerFiles.ts), asked by its agent there with omac files get|list: only by the worker of the
// lease, at its epoch, while it is waiting or live. One file per answer: the folder is never sent whole.
API.post('/api/worker/files', route((req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerFiles, 'task, epoch and the name of a file (optional)');
  const held = heldLease(db(), worker, body.task, body.epoch);
  const folder = taskFilesDir(db(), held.task);
  if (!folder) throw new FileRefused(`the project of ${held.task} has no project folder with a files/ folder`);
  if (body.name === undefined) return send(req, res, 200, { ok: true, files: listProjectFiles(folder) });
  return send(req, res, 200, { ok: true, name: body.name, base64: readProjectFile(folder, body.name).toString('base64') });
}));

// A file the chat uploaded here (STATE/uploads) that a message to a task of this worker names (#1664, docs/WORKERS.md § 5,
// packages/workers/core/workerFiles.ts readUpload): the worker lays it on its side before typing the message. Only by the
// worker of the lease, at its epoch, while it is waiting or live; by its name alone, never a path out of uploads/.
API.post('/api/worker/upload', route((req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerUpload, 'task, epoch and the name of a file of uploads/');
  heldLease(db(), worker, body.task, body.epoch);
  return send(req, res, 200, { ok: true, name: body.name, base64: readUpload(statePath('uploads'), body.name).toString('base64') });
}));

// This server's pool of Claude plugins and skills (#1813, packages/agents/core/claudePool.ts, docs/WORKERS.md § 8), what a
// worker aligns its own on at its setup, its updates and Align: read in place at each ask, its folders' paths left out.
async function poolManifest(): Promise<{ folders: { name: string; source?: string }[] } & Record<string, unknown>> {
  const { code, stdout } = await omac(['pool', 'manifest'], { timeout: 30 });
  try {
    if (code === 0) return JSON.parse(stdout ?? '');
  } catch {}
  throw new WorkerRefused('could not read the pool of plugins and skills on the server');
}

API.post('/api/worker/pool', route(async (req, res, call) => {
  workerNamed(call);
  const manifest = await poolManifest();
  return send(req, res, 200, { ok: true, manifest: { ...manifest, folders: manifest.folders.map(({ source: _source, ...folder }) => folder) } });
}));

// A folder skill of this server's pool, whole, by its name in the pool: never a path (packages/workers/core/workerFiles.ts readPoolSkill).
API.post('/api/worker/pool-skill', route(async (req, res, call) => {
  workerNamed(call);
  const { name } = checked(call, BODIES.workerPoolSkill, 'name: a folder skill of the pool');
  const folder = (await poolManifest()).folders.find((each) => each.name === name);
  if (!folder?.source) throw new FileRefused(`${name} is not a folder skill of the server's pool`);
  return send(req, res, 200, { ok: true, name, files: readPoolSkill(folder.source) });
}));

// What an order of this worker reads on its stdin (#1804, packages/workers/core/workers.ts takeInput): the value of env-set,
// typed in the cockpit's secret prompt. Only by the worker of the lease, at its epoch, for one of its orders still waiting;
// given once, in this answer only: nothing of it is logged, kept or put in an order.
API.post('/api/worker/input', route((req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerInput, 'task, epoch and the id of an order');
  return send(req, res, 200, { ok: true, text: takeInput(db(), worker, body.task, body.epoch, body.order) });
}));

// The .env files of the project of a task of this worker (#1208, docs/WORKERS.md § 5, packages/workers/core/workerEnv.ts), asked at each
// task-start there: only by the worker of the lease, at its epoch, while it is waiting or live; or by a worker for the project of
// the order of no task it is running (machineOrder, #2059). Listed by the bash (the untracked .env files of this checkout, omac worker env-files), read here and sent in this answer only.
API.post('/api/worker/env', route(async (req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerEnv, 'task and epoch, or order and root');
  let root: string;
  if ('order' in body) root = machineOrder(db(), worker, body.order, body.root).args[0];
  else {
    const held = heldLease(db(), worker, body.task, body.epoch);
    root = held.task.slice(0, held.task.lastIndexOf('#'));
  }
  const { code, stdout } = await omac(['worker', 'env-files', root], { timeout: 30 });
  if (code !== 0) throw new WorkerRefused(`could not list the .env files of ${root} on the server`);
  return send(req, res, 200, { ok: true, files: envFiles(root, (stdout ?? '').split('\n')) });
}));

// The test account of the project of a task of this worker (#2060, docs/WORKERS.md § 5), asked at each launch of its agent: only by
// the worker of the lease, at its epoch, while it is waiting or live. Empty when the project has none; an account that could
// not be read is refused, never said empty. Sent in this answer only: never kept in omac.db, an order or a log.
API.post('/api/worker/test-account', route(async (req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerToken, 'task and epoch');
  const held = heldLease(db(), worker, body.task, body.epoch);
  const root = held.task.slice(0, held.task.lastIndexOf('#'));
  const { code, stdout } = await omac(['worker', 'test-account', root], { timeout: 30 });
  if (code !== 0) throw new WorkerRefused(`could not read the test account of ${root} on the server`);
  return send(req, res, 200, { ok: true, text: stdout ?? '' });
}));

// A permission request of an agent on a worker (#1189, docs/WORKERS.md § 6): its hook asks, the Supervisor here decides with
// this omac's settings and rules for the lease the worker holds (packages/workers/core/workers.ts supervise) and answers in time for the hook.
API.post('/api/worker/supervise', route(async (req, res, call) => {
  const body = checked(call, BODIES.workerSupervise, 'task, epoch, event (PreToolUse or PermissionRequest), tool, cwd, subject, seconds (2 to 35) and the facts of the worker');
  const worker = workerNamed(call);
  return send(req, res, 200, { ok: true, answer: await supervise(db(), worker, body, (args, seconds) => prim('supervise-decide', args, {}, seconds)) });
}));

// A call of an MCP tool of the agent of a task of this worker (#1891, packages/workers/core/mcpRelay.ts): an artifact, a card, a
// fact for the companion, run here for the lease's worktree, only by the worker of the lease, at its epoch, while it is taken
// or live. An artifact comes in pieces and is published once whole.
API.post('/api/worker/mcp', route(async (req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerMcp, 'task, epoch, tool, args, and the piece of an artifact');
  return send(req, res, 200, await runRelayedTool(db(), STATE, worker, body, now()));
}));

// A batch of the state files a worker relays for one of its tasks (packages/workers/core/relay.ts, #1156): a stale or a duplicate batch is
// answered so and left whole.
API.post('/api/worker/events', route((req, res, call) => {
  const worker = workerNamed(call);
  const body = checked(call, BODIES.workerEvents, 'task, epoch, seq, and the facts and declarations of a batch');
  return send(req, res, 200, { ok: true, ...applyEvents(db(), STATE, worker, body, { gitMoved: () => SCHEDULER.stateMoved('worker git') }) });
}));

API.post('/api/held', route(async (req, res, call) => {
  const data = checked(call, BODIES.held, 'path and text: strings');
  const text = data.text.trim();
  if (!text || text.startsWith('!')) throw new Refused('text: a message for the agent, not a shell command');
  await boardValue('feedback', [data.path, text]);
  tookOver(data.path);
  const held = holdMessage(db(), data.path, text, now());
  void sendHeld((await snapshotOf(['tasks'])).tasks as Row[]);
  return send(req, res, 200, { ok: true, held });
}));

// The model or the effort of a task's agent, changed in the middle of the task (#1764, the composer's model chip): held
// as its own slash commands until its turn ends, so its next turn runs on them, the task not restarted.
API.post('/api/model', route(async (req, res, call) => {
  const data = checked(call, BODIES.model, 'path, and a model or an effort: strings');
  if (!known(await snapshotOf(KNOWN_DOMAINS)).path.has(data.path)) return send(req, res, 404, { error: 'no such task' });
  let held;
  try {
    held = holdSettings(db(), data.path, { model: data.model, effort: data.effort }, now());
  } catch (error) {
    throw new Refused((error as Error).message);
  }
  if (!held.length) throw new Refused('a model or an effort');
  void sendHeld((await snapshotOf(['tasks'])).tasks as Row[]);
  return send(req, res, 200, { ok: true, held });
}));

API.post('/api/held/cancel', route((req, res, call) => {
  const { id } = checked(call, BODIES.heldCancel, 'id: a string');
  return send(req, res, 200, { ok: true, cancelled: heldCancel(db(), id) });
}));

API.post('/api/inbox/read', route((req, res, call) => {
  const { ids, read } = checked(call, BODIES.inboxRead, 'ids and read');
  markRead(db(), ids, read, Date.now() / 1000);
  return send(req, res, 200, { ok: true });
}));

API.post('/api/inbox/archive', route((req, res, call) => {
  const { ids, archived } = checked(call, BODIES.inboxArchive, 'ids and archived');
  archive(db(), ids, archived, Date.now() / 1000);
  return send(req, res, 200, { ok: true });
}));

API.post('/api/lessons/decide', route((req, res, call) => {
  const { id, action, text } = checked(call, BODIES.lesson, 'id, action (accept|refuse|archive|restore) and optional text');
  const at = Date.now() / 1000;
  if (action === 'accept') acceptLesson(db(), id, at, text);
  else if (action === 'refuse') refuseLesson(db(), id, at);
  else if (action === 'archive') archiveLesson(db(), id, at);
  else restoreLesson(db(), id, at);
  return send(req, res, 200, { ok: true });
}));

API.post('/api/routines', route((req, res, call) => {
  const data = checked(call, BODIES.routine);
  if (!knownProject(db(), data.root)) throw new Refused('root: a known project');
  return send(req, res, 200, { ok: true, id: saveRoutine(db(), data as Parameters<typeof saveRoutine>[1], now()) });
}));

API.post('/api/routines/delete', route((req, res, call) => {
  deleteRoutine(db(), checked(call, BODIES.routineId).id);
  return send(req, res, 200, { ok: true });
}));

API.post('/api/routines/pause', route((req, res, call) => {
  const data = checked(call, BODIES.routineId);
  setActive(db(), data.id, data.active === true, now());
  return send(req, res, 200, { ok: true });
}));

API.post('/api/routines/run', route((req, res, call) => {
  if (!ROUTINES.runNow(checked(call, BODIES.routineId).id)) return send(req, res, 200, { ok: false, output: 'it is already running, or does not exist' });
  return send(req, res, 200, { ok: true });
}));

// The projects pinned in the rail of a workspace (#1934, packages/base/core/projectPins.ts), in their order: read, or
// replaced whole by the list the cockpit shows; a root no project has any more is left out.
const pinWorkspace = (id: string) => {
  if (!listWorkspaces(db()).some((one) => one.id === id)) throw new Refused(`no workspace ${id}`);
  return id;
};
API.get('/api/pins', route((req, res) => send(req, res, 200, { ok: true, roots: projectPins(db())[pinWorkspace(queryOf(req).get('workspace') ?? '')] ?? [] })));
API.post('/api/pins', route((req, res, call) => {
  const data = checked(call, BODIES.pins);
  return send(req, res, 200, { ok: true, roots: setProjectPins(db(), pinWorkspace(data.workspace), data.roots, (root) => knownProject(db(), root)) });
}));

// The icon the user picks for a project (#2011, packages/base/core/projectColors.ts); the state brings it to every device.
API.post('/api/project-icon', route((req, res, call) => {
  const { root, icon } = checked(call, BODIES.projectIcon);
  if (!knownProject(db(), root)) throw new Refused('root: a known project');
  if (!setProjectIcon(db(), root, icon)) throw new Refused(`icon: not one of the project icons: ${icon}`);
  return send(req, res, 200, { ok: true });
}));

// The credentials vault (packages/conversation/core/credentials.ts): never a secret in an answer, only what lists it.
const vault = () => ({ db: db(), stateDir: STATE });
const googleRedirect = () => `http://127.0.0.1:${LISTEN.port}/api/credentials/google/callback`;
const credentialRoot = (root: string | undefined) => {
  if (root && !knownProject(db(), root)) throw new Refused('root: a known project, or empty for all');
  return root ?? '';
};

API.get('/api/credentials', route((req, res) => {
  const client = googleClient(STATE);
  send(req, res, 200, { ok: true, credentials: listCredentials(db()), slackBots: channelStates('slack'), telegramBots: channelStates('telegram'), claude: claudeAccesses(db()), google: { client: Boolean(client.clientId && client.clientSecret), redirect: googleRedirect() } });
}));

API.post('/api/credentials', route((req, res, call) => {
  const data = checked(call, BODIES.credential);
  const id = addTokenCredential(vault(), { ...data, root: credentialRoot(data.root) });
  syncChannels();
  return send(req, res, 200, { ok: true, credential: getCredential(db(), id) });
}));

// Gmail and the calendar through Claude's connectors (#2130), for a project without a Google account: Claude asked again, then
// what it gives back read at once.
API.post('/api/credentials/claude', route(async (req, res, call) => {
  const { root } = checked(call, BODIES.projectRoot);
  if (!knownProject(db(), root)) throw new Refused('root: a known project');
  const states = await checkConnectors(db(), root, now());
  void readConfirmed(vault(), root).catch((error) => console.error(`omac serve: the mails of ${root}: ${error}`));
  return send(req, res, 200, { ok: true, states });
}));

API.post('/api/credentials/token', route((req, res, call) => {
  const data = checked(call, BODIES.credentialId);
  replaceToken(vault(), data.id, data.token, { appToken: data.appToken, userId: data.userId });
  syncChannels();
  return send(req, res, 200, { ok: true, credential: getCredential(db(), data.id) });
}));

API.post('/api/credentials/test', route(async (req, res, call) => {
  const credential = await testCredential(vault(), checked(call, BODIES.credentialId).id);
  return send(req, res, 200, { ok: credential.status === 'ok', credential });
}));

API.post('/api/credentials/delete', route((req, res, call) => {
  const data = checked(call, BODIES.credentialId);
  const found = getCredential(db(), data.id);
  if (!found) throw new Refused(`no credential ${data.id}`);
  if (found.usedBy.length && data.confirm !== true) return send(req, res, 200, { ok: false, usedBy: found.usedBy });
  deleteCredential(db(), data.id);
  syncChannels();
  return send(req, res, 200, { ok: true });
}));

// A secret of the vault (#1878): its value comes in once, pasted or generated by the cockpit, and never goes back out. Made
// from a routine's form or an agent's card, it is given to that routine's script at once (never to one whose script changed
// since its secrets were given), and the card is accepted: its agent is told it exists.
API.post('/api/secrets', route((req, res, call) => {
  const data = checked(call, BODIES.secret);
  const routine = data.routine === undefined ? null : getRoutine(db(), data.routine);
  if (data.routine !== undefined && !routine) throw new Refused(`no routine ${data.routine}`);
  if (routine?.secretsStale) throw new Refused("its script changed since its secrets were given: give them again in the routine's form");
  const asked = data.proposal === undefined ? null : getProposal(db(), data.proposal);
  if (data.proposal !== undefined && (asked?.kind !== 'secret' || !['pending', 'failed'].includes(asked.state))) throw new Refused(`no secret asked for in proposal ${data.proposal}`);
  const id = addSecret(vault(), { ...data, root: credentialRoot(data.root) });
  if (routine) {
    try {
      setRoutineSecrets(db(), routine.id, [...routine.secrets.filter((binding) => binding.env !== data.env), { credential: id, env: data.env ?? '' }]);
    } catch (error) {
      deleteCredential(db(), id);
      throw error;
    }
  }
  if (asked) {
    const created = getCredential(db(), id)!;
    const answer = asked.state === 'failed' ? { decision: 'retry' as const } : { decision: 'accept' as const, fields: { name: created.name, ...(data.env ? { env: data.env } : {}) } };
    const { ran } = answerProposalSoon(db(), asked.id, { ...answer, by: answeredBy(req) }, now(), { stateDir: STATE });
    void ran.then((done) => tellProposals([done])).catch((error) => console.error(`omac serve: proposal ${asked.id}: ${error}`));
  }
  return send(req, res, 200, { ok: true, credential: getCredential(db(), id) });
}));

API.post('/api/secrets/value', route((req, res, call) => {
  const data = checked(call, BODIES.secretValue);
  replaceSecret(vault(), data.id, data.value);
  return send(req, res, 200, { ok: true, credential: getCredential(db(), data.id) });
}));

// The Phonon voice of "Listen" (listen.ts, #1889): its Hugging Face token is the vault's secret HF_TOKEN, the one the user
// already keeps (hfSecretOf), else given once in Settings; never sent back. The model it downloads goes to the connected
// devices alone (these routes need a device's token).
const hfSecretId = () => hfSecretOf(listCredentials(db()));
let listenVoice: Listen | null = null;
const listening = () => (listenVoice ??= createListen({
  stateDir: STATE,
  model: process.env.OMAC_LISTEN_MODEL,
  token: () => {
    const id = hfSecretId();
    return id === undefined ? null : secretValues(vault(), [id]).get(id) ?? null;
  },
}));

API.get('/api/listen', route((req, res) => send(req, res, 200, { ok: true, ...listening().status() })));

API.post('/api/listen/token', route((req, res, call) => {
  const { value } = checked(call, BODIES.listenToken, 'value: the Hugging Face token');
  const id = hfSecretId();
  if (id === undefined) addSecret(vault(), { name: HF_SECRET, note: 'Hugging Face token (Listen, Phonon voice)', value: value.trim() });
  else replaceSecret(vault(), id, value.trim());
  void listening().install();
  return send(req, res, 200, { ok: true, ...listening().status() });
}));

API.post('/api/listen/install', route((req, res) => {
  void listening().install();
  return send(req, res, 200, { ok: true, ...listening().status() });
}));

// A file of the installed voice, read from the disk as it is sent: the model weighs some 75 MB.
API.get('/api/listen/file/:name', route(async (req, res, call) => {
  const file = listening().file(call.req.param('name') ?? '');
  if (!file) return send(req, res, 404, { error: 'no such file' });
  res.statusCode = 200;
  res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
  res.setHeader('Content-Length', String(fs.statSync(file).size));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'HEAD') return res.end();
  await pipeline(fs.createReadStream(file), res);
}));

// The secrets the user gives a routine's script (routines.ts setRoutineSecrets), its script as it is now confirmed.
API.post('/api/routines/secrets', route((req, res, call) => {
  const data = checked(call, BODIES.routineSecrets);
  setRoutineSecrets(db(), data.id, data.secrets);
  return send(req, res, 200, { ok: true, routine: getRoutine(db(), data.id) });
}));

API.post('/api/credentials/google/client', route((req, res, call) => {
  const data = checked(call, BODIES.googleClient);
  saveGoogleClient(STATE, data.clientId, data.clientSecret);
  return send(req, res, 200, { ok: true });
}));

API.post('/api/credentials/google/start', route((req, res, call) => {
  const data = checked(call, BODIES.googleStart);
  const url = startGoogle(vault(), { name: data.name, root: data.replace ? undefined : credentialRoot(data.root), replace: data.replace ?? null, redirect: googleRedirect(), back: data.back });
  return send(req, res, 200, { ok: true, url, flow: new URL(url).searchParams.get('state') ?? '' });
}));

// How the sign-in FLOW (its state, as start gave it) ended: null while Google's page is open (#1887: the first start).
API.get('/api/credentials/google/flow', route((req, res) => send(req, res, 200, { ok: true, ended: googleEnded(queryOf(req).get('flow') ?? '') })));

API.post('/api/credentials/google/finish', route(async (req, res, call) => {
  const id = await finishGoogle(vault(), googleAnswerOf(checked(call, BODIES.googleFinish).address));
  return send(req, res, 200, { ok: true, credential: getCredential(db(), id) });
}));

// Google's return when the browser runs on omac's own machine: open without a token, the single-use state guards it.
OPEN_READS.push(/^\/api\/credentials\/google\/callback$/);
// A sign-in the first start opened in a tab of its own (#1887) ends on a page that says it (connected, an access missing,
// refused) and closes when it may: the screen that opened it follows the flow and says the rest.
API.get('/api/credentials/google/callback', route(async (req, res) => {
  let done = 'connected';
  const answer = googleAnswerOf(req.url ?? '');
  const back = googleBack(answer.state);
  try {
    await finishGoogle(vault(), answer);
  } catch (error) {
    if (!(error instanceof CredentialRefused)) throw error;
    done = 'refused';
  }
  const partial = done === 'connected' && googleEnded(answer.state)?.outcome === 'partial';
  if (back === 'first-start') return send(req, res, 200, googleDonePage((await catalog()).text, partial ? 'partial' : done), { kind: 'text/html; charset=utf-8', cache: 'no-store' });
  return send(req, res, 302, '', { headers: [['Location', `/#view=settings&google=${done}`]] });
}));

const escaped = (text: string) => text.replace(/[&<>"]/g, (one) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[one]!);
function googleDonePage(text: Record<string, string>, done: string): string {
  const say = (key: string) => escaped(text[key] ?? key);
  const title = say(done === 'connected' ? 'first.google.tab_ok' : done === 'partial' ? 'first.google.tab_partial' : 'first.google.tab_ko');
  // The cockpit's own tokens (app.css), in the theme this browser keeps for it.
  return `<!doctype html><html data-theme="void"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>omac</title>`
    + '<link rel="stylesheet" href="/app.css"><script>try{const t=localStorage.getItem("omac.theme");if(t)document.documentElement.dataset.theme=t}catch{}</script>'
    + '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--void);color:var(--ink);font-family:var(--text)}'
    + 'main{max-width:26rem;padding:var(--space-32);text-align:center}h1{font-size:20px;font-weight:600;margin:0 0 var(--space-8)}p{color:var(--secondary);margin:0}</style></head>'
    + `<body><main><h1>${title}</h1><p>${say('first.google.tab_close')}</p></main><script>setTimeout(()=>window.close(),1200)</script></body></html>`;
}

// The sources (packages/conversation/core/sources.ts, #1581): each project's cards and webhooks, never a token but the
// one the user asks to see; a read now, without any model; a webhook's push, let in by its own token alone.
API.get('/api/sources', route((req, res) => send(req, res, 200, { ok: true, ...sourcesView(db()), hookPath: HOOK_PATH })));

API.post('/api/sources/read', route(async (req, res, call) => {
  const data = checked(call, BODIES.sourceRead);
  if (!knownProject(db(), data.root)) throw new Refused('root: a known project');
  const outcomes = await readSources(data.root, { ...vault(), only: data.source });
  return send(req, res, 200, { ok: outcomes.every((outcome) => !outcome.error), outcomes });
}));

API.post('/api/sources/webhook', route((req, res, call) => {
  const data = checked(call, BODIES.webhook);
  if (!knownProject(db(), data.root)) throw new Refused('root: a known project');
  return send(req, res, 200, { ok: true, ...createWebhook(vault(), data.root, data.name) });
}));

API.post('/api/sources/webhook/reveal', route((req, res, call) => send(req, res, 200, { ok: true, token: revealWebhook(vault(), checked(call, BODIES.webhookId).id) })));
API.post('/api/sources/webhook/regenerate', route((req, res, call) => send(req, res, 200, { ok: true, token: regenerateWebhook(vault(), checked(call, BODIES.webhookId).id) })));
API.post('/api/sources/webhook/delete', route((req, res, call) => {
  deleteWebhook(db(), checked(call, BODIES.webhookId).id);
  return send(req, res, 200, { ok: true });
}));

API.post(`${HOOK_PATH}:id`, route((req, res, call) => {
  const id = Number(call.req.param('id'));
  try {
    return send(req, res, 200, { ok: true, ...receiveHook(vault(), Number.isInteger(id) ? id : 0, req.headers.authorization, call.get('body')) });
  } catch (error) {
    if (error instanceof HookRefused) return send(req, res, 401, { ok: false, output: error.message });
    throw error;
  }
}));

// The same key twice is one write, as for /api/act (#1990); the answer of a verb that is not `keyed` is never kept.
// Settings › Devices also says which devices get the iOS app's notifications (apps: their names, apns.tsv).
API.post('/api/settings', route(async (req, res, call) => {
  const data = checked(call, BODIES.act);
  const run = (): Promise<Record<string, unknown>> => setting(data, DEVICES.name(call.get('device')));
  const result = data.key !== undefined && settingResend(data.verb) === 'keyed' ? await once(db(), data.key, now(), run) : await run();
  if ((data as { verb?: unknown }).verb === 'share-devices') result.apps = [...new Set(apns.devices(STATE).map((row) => DEVICES.name(row.device)).filter(Boolean))];
  return send(req, res, 200, result);
}));
// A long Settings verb as a job (#1663): answered at once with the job, which ends on what omac printed.
API.post('/api/settings/job', route(async (req, res, call) => {
  const data = checked(call, BODIES.act);
  const run = async () => {
    const command = await settingCommand(data);
    const job = JOBS.startFollowed({ kind: 'settings', title: command.title, said: command.said, key: `settings:${command.verb}:${command.root}`, url: '', root: command.root }, async () => {
      const { code, out } = await omac(command.argv, { timeout: command.timeout, stdin: command.stdin });
      return settingJobEnd(code, out);
    });
    return { ok: true, job: JOBS.publicJob(job) };
  };
  return send(req, res, 200, data.key === undefined ? await run() : await once(db(), data.key, now(), run));
}));
// A request of the page that failed (#1703), in this server's log (serve.log) where `grep 'front fetch'` finds it:
// which route and verb, never its arguments (#1990), how long, the browser's error, and whether the page had just come back from the background.
API.post('/api/front-trace', route((req, res, call) => {
  const trace = checked(call, BODIES.frontTrace, 'not a front trace');
  const device = DEVICES.name(call.get('device')) || '-';
  console.log(`omac serve: front fetch failed: ${trace.method} ${trace.route}${trace.verb ? ` verb=${trace.verb}` : ''} ${trace.kind} name=${trace.name} after=${Math.round(trace.ms)}ms visibility=${trace.visibility} shown=${Math.round(trace.shownMs)}ms ago device=${JSON.stringify(device)}`);
  return send(req, res, 200, { ok: true });
}));
API.post('/api/secret', route(async (req, res, call) => send(req, res, 200, await secret(checked(call, anObject)))));

API.post('/api/push/subscribe', route(async (req, res, call) => {
  const subscription = checked(call, BODIES.pushSubscription, 'not a push subscription');
  try {
    const count = await webpush.subscribe(STATE, subscription, deviceLabel(String(req.headers['user-agent'] ?? '')), call.get('device'));
    return send(req, res, 200, { ok: true, devices: count });
  } catch (error) {
    if (error instanceof RangeError) throw new Refused(error.message);
    throw error;
  }
}));

API.post('/api/push/unsubscribe', route(async (req, res, call) => {
  const { endpoint } = checked(call, BODIES.pushEndpoint, 'endpoint: a string');
  return send(req, res, 200, { ok: true, devices: await webpush.unsubscribe(STATE, new Set([endpoint])) });
}));

// The iOS app's device token (apps/ios, OmacPush.swift), kept with the cockpit device that registered it: revoking that
// device drops it (serve.sh serve_revoke).
API.post('/api/push/apns/subscribe', route(async (req, res, call) => {
  const registration = checked(call, BODIES.apnsDevice);
  try {
    const count = await apns.subscribe(STATE, registration, deviceLabel(String(req.headers['user-agent'] ?? '')), call.get('device'));
    return send(req, res, 200, { ok: true, devices: count });
  } catch (error) {
    if (error instanceof RangeError) throw new Refused(error.message);
    throw error;
  }
}));

API.post('/api/push/apns/unsubscribe', route(async (req, res, call) => {
  const { token } = checked(call, BODIES.apnsToken);
  return send(req, res, 200, { ok: true, devices: await apns.unsubscribe(STATE, new Set([token])) });
}));

// What waits on the user, as the app's page counts it: the next notification's badge is one more.
API.post('/api/push/apns/badge', route(async (req, res, call) => {
  const { count } = checked(call, BODIES.apnsBadge);
  await apns.setBadge(STATE, call.get('device'), count);
  return send(req, res, 200, { ok: true });
}));

// The app's live activities (apnsLive.ts): its switch and iOS's push-to-start token (given again at each rotation), and
// the push token of an activity iOS started for an agent, sent by the app woken for it; `known` false, the app ends it.
API.post('/api/push/apns/live', route(async (req, res, call) => {
  const { token, on, start } = checked(call, BODIES.apnsLive);
  try {
    return send(req, res, 200, { ok: true, live: await apnsLive.liveSet(STATE, token, on, start) });
  } catch (error) {
    if (error instanceof RangeError) throw new Refused(error.message);
    throw error;
  }
}));

API.post('/api/push/apns/live/token', route(async (req, res, call) => {
  const { token, agent, activity, started } = checked(call, BODIES.apnsLiveToken);
  try {
    return send(req, res, 200, { ok: true, known: await apnsLive.liveToken(STATE, token, agent, activity, { started }) });
  } catch (error) {
    if (error instanceof RangeError) throw new Refused(error.message);
    throw error;
  }
}));

API.post('/api/jobs/clear', route((req, res) => {
  JOBS.clear();
  return send(req, res, 200, { ok: true });
}));

const JOB = '/api/jobs/:id{[0-9a-f]{1,32}}';
const jobId = (call: Call) => call.req.param('id') ?? '';

API.post(`${JOB}/dismiss`, route((req, res, call) => {
  JOBS.dismiss(jobId(call));
  return send(req, res, 200, { ok: true });
}));

API.post(`${JOB}/cancel`, route((req, res, call) => {
  JOBS.cancel(jobId(call));
  return send(req, res, 200, { ok: true });
}));

API.post(`${JOB}/retry`, route(async (req, res, call) => send(req, res, 200, { ok: true, job: await JOBS.retry(jobId(call)) })));

// ── The page, and what no route answers ─────────────────────────────────────

// Answered when no route took the request, so that a product's routes, mounted after this file ran, come first.
API.get('/manifest.webmanifest', route(manifest));
API.get('/i18n.json', route(async (req, res) => send(req, res, 200, await catalog(), { cache: 'no-cache' })));
API.notFound(route((req, res, call) => {
  const asked = call.req.path;
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (asked.startsWith('/api/')) return send(req, res, 404, { error: 'no such route' });
    return devFront ? serveDev(devFront, req, res, asked) : serveStatic(req, res, asked);
  }
  if (req.method === 'POST') return send(req, res, 404, { error: 'no such route' });
  return send(req, res, 501, { error: 'unsupported method' });
}));

// Node's listener for the application: Node's own Request and Response stay, a body left unread is left to
// `Connection: close` as before, and a request without a Host still gets its answer.
export const handle = getRequestListener(API.fetch, { overrideGlobalObjects: false, autoCleanupIncoming: false, hostname: 'localhost' });
