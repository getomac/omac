// omac — the guided first start, live (#1887, docs/COCKPIT.md § Premiers pas): the cockpit opens on it while the Core
// says so (GET /api/first-start: a fresh install, or one she left unfinished), in place of the cockpit itself.
// Claude connects as Settings › Claude accounts does (pool-reconnect, the code pasted), then her project and its
// companion are made; Google signs in on a tab of its own, or Claude reads it by its connectors (#2130); Slack and Asana take their key in a field, never in the
// conversation; GitHub signs in as in the settings, and the repositories she chooses are cloned by the Core (#2096). What
// she hands to omac gives the steps (#2100, firstStartPath.ts): a step is left for the next one of her path. What she
// follows is proposed a label each and kept once confirmed, her first triage read every two seconds until it ends (#1896);
// her code comes first, with a first task handed to an agent (useFirstTask.ts, #2102); at the end, her phone (usePhoneLink.ts, #2096). FirstStartView.tsx draws it.
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, toast, toasts } from '@omac/cockpit/web/api.ts';
import { accountName, parseConnection, type Connection } from '@omac/cockpit/web/accountConnect.ts';
import { useChat } from '@omac/cockpit/web/Chat.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { language, loadCatalog, t } from '@omac/cockpit/web/i18n.ts';
import { queryClient } from '@omac/cockpit/web/query.ts';
import { secretCall } from '@omac/cockpit/web/Secret.tsx';
import { loadSettings, reloadSettings, settingCall, settings } from '@omac/cockpit/web/settings.ts';
import { writeKey } from '@omac/cockpit/web/SettingsRows.tsx';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import { closeToast } from '@omac/cockpit/web/toasts.ts';
import { leaveFor, openAccountsSettings } from '@omac/cockpit/web/ui.ts';
import { useGithubLogin } from '@omac/cockpit/web/GithubLogin.tsx';
import type { Credential, GoogleClientState } from '@omac/cockpit/web/Credentials.tsx';
import { sendChat } from './chatSend.ts';
import { browserLanguage, firstStartGate, owesAnswer } from './firstStartGate.ts';
import { CONNECTORS, byClaude, onFrom, pathOf, stepIn, toolsOf, type Connector as Tool, type PathStep, type Use } from './firstStartPath.ts';
import { signInCause } from './firstStartSignIn.ts';
import type { ClientRow, ClientsCard, LabelCount } from './FirstStartClients.tsx';
import type { Drafts } from './FirstStartDrafts.tsx';
import { LOOK_EVERY_MS, LOOK_FOR_MS, NOTHING_KNOWN, answered, looks, opened, screenOf, type Answer as ClaudeSays, type Known, type Service } from './firstStartGoogle.ts';
import { parseIdentity, type ChosenRepo, type GithubCard, type GithubRepo } from './FirstStartGithub.tsx';
import { HELP, type ServiceState } from './FirstStartParts.tsx';
import { usePhoneLink } from './usePhoneLink.ts';
import { triageEnded, type TriageProgress } from './FirstStartTriage.tsx';
import type { ToolCards, ToolState } from './FirstStartTools.tsx';
import { useFirstTask } from './useFirstTask.ts';
import { FirstStartView, type AccountCard, type ClaudeCard, type Said, type TokenService } from './FirstStartView.tsx';

type State = { step: PathStep; uses?: Use[]; name: string; root: string; skipped: string[]; repos?: ChosenRepo[]; clients?: { name: string; label: string }[]; triageAt?: number | null; doneAt: number | null };
// read: what Claude reads for her already.
type Answer = { ok: boolean; show?: boolean; state?: State | null; read?: Service[]; output?: string };

const KEY = ['first-start'];
const SEEN = 'omac.cockpit-seen';
const WAIT_MS = 3000;
const STALL_MS = 90_000;
const EVERY_MS = 2000;
const ROUNDS = 450;
// She left it for now: the cockpit shows until the next opening, which takes her back to her step.
const leftNow = createStore({ left: false });
// Her first name as she types it, and whether she just chose another language: the whole cockpit is drawn again in it
// (cockpit.tsx), and she finds the welcome as she left it. again: the id of the field to focus, or 'lang', her choice, or
// 'none'; followed: her browser's language was looked at, once.
const welcome = createStore({ name: '', again: '', followed: false });

// The browser's storage, refused (even to read it) or full on some devices: never an error that takes the cockpit down, at worst nothing kept.
function stored(storage: () => Storage, key: string): string {
  try {
    return storage().getItem(key) ?? '';
  } catch {
    return '';
  }
}
function store(storage: () => Storage, key: string, value: string | null) {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {}
}

// Her home opens: the logo comes to its place in the rail (FirstStart.css, fs-land).
// The rail clips what is in it: a copy travels over the page. None on a phone, which has no rail, nor with reduced motion.
const LANDING_FRAMES = 60;
function landing(frames = LANDING_FRAMES) {
  if (matchMedia('(max-width: 899px), (prefers-reduced-motion: reduce)').matches) return;
  const place = document.querySelector('.rail1 .logo')?.getBoundingClientRect();
  if (!place) {
    if (frames) requestAnimationFrame(() => landing(frames - 1));
    return;
  }
  const copy = document.createElement('span');
  copy.className = 'fs-logo fs-landing';
  copy.style.left = `${place.left}px`;
  copy.style.top = `${place.top}px`;
  copy.ariaHidden = 'true';
  copy.addEventListener('animationend', () => {
    copy.remove();
    delete document.documentElement.dataset.landing;
  });
  document.documentElement.dataset.landing = '1';
  document.body.append(copy);
}

const pause = () => new Promise((resolve) => setTimeout(resolve, EVERY_MS));

// Whether the cockpit gives its place to the first start (firstStartGate.ts): asked once signed in; an older server
// without the route, or an answer that fails, keeps the cockpit. This device remembers it has shown the cockpit.
export function useFirstStartShown(signedIn: boolean): boolean | null {
  const left = useSelector(leftNow, (state) => state.left);
  const { data, isPending, isError, fetchStatus } = useQuery({ queryKey: KEY, queryFn: () => api<Answer>('/api/first-start'), enabled: signedIn, staleTime: Infinity, retry: 1 });
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const answered = !isPending && !isError;
  const gate = firstStartGate({ signedIn, left, seen: stored(() => localStorage, SEEN) === '1', error: isError, answered, paused: fetchStatus === 'paused', late, show: !!data?.show });
  useEffect(() => {
    if (answered && !data?.show) store(() => localStorage, SEEN, '1');
  }, [answered, data?.show]);
  return gate === 'wait' ? null : gate === 'first-start';
}

// What the server said when it refused (English, for whoever installed omac) goes to the console; she reads a
// sentence of hers.
function failed(what: string, said: string | undefined) {
  console.warn(`omac first start: ${what}: ${said ?? 'no answer'}`);
  const text = t('first.failed');
  // One with an action does not take the place of the same one before it (toasts.ts).
  for (const before of toasts.get().list) if (before.text === text) closeToast(before.id);
  toast(text, true, { label: t('first.help'), run: () => window.open(HELP, '_blank', 'noopener,noreferrer') });
}

async function move(route: string, body: object = {}): Promise<State | null> {
  const answer = await api<Answer>(route, body).catch((error) => ({ ok: false, output: String((error as Error).message) }) as Answer);
  if (!answer.ok) {
    failed(route, answer.output);
    return null;
  }
  return answer.state ?? null;
}

type Credentials = { ok: boolean; credentials: Credential[]; google: GoogleClientState };
const accountOf = (list: Credential[], type: string) => list.find((one) => one.type === type && !one.root) ?? list.find((one) => one.type === type);

const missingOf = (credential: Credential | undefined) => /grant every access \(missing: ([a-z, ]+)\)/.exec(credential?.lastError ?? '')?.[1].split(', ') ?? [];

// Google kept without one of its two accesses (the Core's error says which, credentials.ts): said in her words, with
// Réessayer, which signs the same account in again; any other Google error keeps the card's own text.
function googleCard(card: AccountCard, credential: Credential | undefined): AccountCard {
  if (card.state !== 'ko') return card;
  const missing = missingOf(credential);
  if (!missing.length) return { ...card, error: '' };
  if (missing.length > 1) return { ...card, error: t('first.google.partial_both'), partial: 'both' };
  return missing[0] === 'gmail' ? { ...card, error: t('first.google.partial_mail'), partial: 'mail' } : { ...card, error: t('first.google.partial_calendar'), partial: 'calendar' };
}

// A tab opened at once on her click (a browser lets only a click open one), sent to the page once the server gives it.
const SIGN_IN = 'omac.first-start.claude';
const QUIET = { failed: () => {} };
// Her Claude account's sign-in left waiting (another tab, a lost page): the one to pick up, its link still good.
async function reconnect(): Promise<string | undefined> {
  const result = await settingCall('pool-reconnect', ['claude', ''], undefined, QUIET);
  return (result?.output ?? '').split('\n').map((line: string) => line.split('\t')).find((row: string[]) => row[0] === 'id')?.[1];
}
async function waitingSignIn(): Promise<string | undefined> {
  const id = accountName('claude', '');
  const shown = await settingCall('pool-connect-show', [id], undefined, QUIET);
  return parseConnection(shown?.output).state === 'running' ? id : undefined;
}
const blankTab = () => window.open('about:blank', '_blank');
const sendTab = (tab: Window | null, url: string) => {
  if (tab && !tab.closed) tab.location.href = url;
  else window.open(url, '_blank', 'noopener');
};

// Her clients before she confirms them: named, each with the label proposed, then as she corrects them. Kept by the Core
// on confirmation alone, which starts her first triage.
const NO_CLIENTS: ClientsCard = { state: 'ask', said: '', google: 'ok', labels: [], counts: {}, rows: [] };
type Proposed = { ok: boolean; output?: string; google: ClientsCard['google']; labels: string[]; clients: { name: string; label: string }[]; counts: Record<string, LabelCount> };

function useClients(onKept: (state: State) => void) {
  const [card, setCard] = useState(NO_CLIENTS);
  const rowId = useRef(0);
  // BEFORE: what she confirmed before, its own label over the one proposed.
  const named = async (said: string, before: { name: string; label: string }[] = []) => {
    setCard({ ...NO_CLIENTS, state: 'look', said });
    const answer = await api<Proposed>('/api/first-start/propose', { text: said }).catch(() => null);
    if (!answer?.ok) {
      setCard({ ...NO_CLIENTS, said });
      failed('first-start/propose', answer?.output);
      return;
    }
    const { google, labels, counts, clients } = answer;
    setCard({ state: 'edit', said, google, labels, counts, rows: clients.map((client) => ({ id: ++rowId.current, name: client.name, label: before.find((one) => one.name === client.name)?.label || client.label })) });
  };
  const rows = (next: ClientRow[]) => setCard((current) => ({ ...current, rows: next }));
  const label = (id: number, chosen: string) => {
    rows(card.rows.map((row) => (row.id === id ? { ...row, label: chosen } : row)));
    if (!chosen || card.counts[chosen]) return;
    void api<{ ok: boolean; count: LabelCount | null }>('/api/first-start/label-count', { label: chosen }).catch(() => null).then((answer) => {
      if (answer?.count) setCard((current) => ({ ...current, counts: { ...current.counts, [chosen]: answer.count! } }));
    });
  };
  const keep = async (clients: { name: string; label: string }[], back: ClientsCard) => {
    setCard({ ...back, state: 'save' });
    const next = await move('/api/first-start/clients', { clients });
    if (next) onKept(next);
    else setCard(back);
  };
  return {
    card, named: (text: string) => void named(text), again: (kept: { name: string; label: string }[]) => void named(kept.map((client) => client.name).join('\n'), kept), rows, label,
    add: () => rows([...card.rows, { id: ++rowId.current, name: '', label: '' }]),
    confirm: () => void keep(card.rows.filter((row) => row.name.trim()).map(({ name, label: chosen }) => ({ name: name.trim(), label: chosen })), card),
    none: () => void keep([], card),
  };
}

// Whether Claude has its own access to Gmail, asked once Google is there (about ten seconds), then on her « J'ai terminé »
// and once more when her triage ends without it. Left for later, it says so until then.
function useDrafts(asked: boolean, ended: boolean) {
  const [skipped, setSkipped] = useState(false);
  const { data, isFetching, isError, refetch } = useQuery({ queryKey: ['first-start-drafts'], queryFn: () => api<{ ok: boolean; drafts?: Drafts }>('/api/first-start/drafts'), enabled: asked, staleTime: Infinity, retry: 0 });
  const missing = asked && ended && data?.drafts !== 'connected';
  useEffect(() => {
    if (missing) void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked && ended]);
  const answered: Drafts = isFetching ? 'checking' : isError ? 'unknown' : data?.drafts ?? 'checking';
  return {
    drafts: skipped && answered !== 'connected' && !ended ? ('skip' as Drafts) : answered,
    check: () => {
      setSkipped(false);
      void refetch();
    },
    skipDrafts: () => setSkipped(true),
  };
}

// Those of Linear, Jira and Notion her step offers, asked to Claude together as it opens (about ten seconds), then on her « J'ai terminé »: what it
// did not say is never shown connected.
function useTools(asked: boolean, uses: Use[]) {
  const [open, setOpen] = useState<Tool | null>(null);
  const [missed, setMissed] = useState(false);
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['first-start-tools', toolsOf(uses).filter(byClaude).join()], enabled: asked, staleTime: 60_000, retry: 0,
    queryFn: () => api<{ ok: boolean; tools?: Partial<Record<Tool, ToolState>> }>('/api/first-start/tools', {}).catch(() => ({ ok: false, tools: undefined })),
  });
  useEffect(() => {
    if (asked) return;
    setOpen(null);
    setMissed(false);
  }, [asked]);
  const stateOf = (tool: Tool): ToolState => {
    const known = data?.tools?.[tool] ?? 'unknown';
    return isFetching && known !== 'connected' && (!data || known === 'unknown' || open === tool) ? 'checking' : data ? known : 'checking';
  };
  const tools: ToolCards = { states: Object.fromEntries(CONNECTORS.map((tool) => [tool, stateOf(tool)])) as ToolCards['states'], open, missed };
  return {
    tools,
    on: {
      openTool: (tool: Tool | null) => {
        setMissed(false);
        setOpen(tool);
      },
      checkTools: () => void refetch().then(({ data: now }) => {
        if (open && now?.tools?.[open] === 'connected') setOpen(null);
        setMissed(!!open && now?.tools?.[open] === 'absent');
      }),
    },
  };
}

// Gmail and her calendar by Claude's connectors (#2130): asked as the step opens (about ten seconds, no model), on her
// « J'ai terminé », when she comes back to this tab from Claude's page, then every LOOK_EVERY_MS while she is there. One
// check at a time, her click while one runs waiting for that one; a new step asks Claude again.
function useClaudeGoogle(asked: boolean) {
  const [known, setKnown] = useState<Known>(NOTHING_KNOWN);
  const [asking, setAsking] = useState(false);
  const busy = useRef(false);
  const hand = useRef(false);
  const since = useRef(0);
  const check = async (byHand: boolean) => {
    if (byHand) {
      hand.current = true;
      setAsking(true);
    }
    if (busy.current) return;
    busy.current = true;
    const answer = await api<{ ok: boolean; states?: ClaudeSays }>('/api/first-start/google').catch(() => null);
    const waited = hand.current;
    busy.current = false;
    hand.current = false;
    setAsking(false);
    setKnown((current) => answered(current, answer?.ok ? answer.states ?? null : null, waited));
  };
  const ask = useRef(check);
  ask.current = check;
  useEffect(() => {
    if (!asked) return;
    setKnown((current) => ({ ...NOTHING_KNOWN, states: null, opened: current.opened }));
    void ask.current(true);
  }, [asked]);
  const screen = screenOf(known, asking);
  const looking = asked && looks(known, screen);
  useEffect(() => {
    if (!looking) return;
    const look = () => {
      if (document.visibilityState === 'visible') void ask.current(false);
    };
    const timer = setInterval(() => {
      if (Date.now() - since.current < LOOK_FOR_MS) look();
    }, LOOK_EVERY_MS);
    window.addEventListener('focus', look);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, [looking]);
  return {
    card: { screen, known, asking },
    on: {
      claudePage: () => {
        since.current = Date.now();
        setKnown(opened);
      },
      claudeCheck: () => {
        since.current = Date.now();
        void check(true);
      },
    },
  };
}

// Her GitHub account and the repositories she chooses: the sign-in is the settings' own; done here, the choice opens at
// once. The clones asked for are followed until the last one ends, her page reloaded or not.
function useGithub(known: State | null, keep: (state: State) => void, keepRepos: (repos: ChosenRepo[]) => void) {
  const prefs = useSelector(settings, (current) => current.data?.prefs as { github?: string; gh?: string; gh_install?: string } | undefined);
  const [signed, setSigned] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const login = useGithubLogin(() => {
    setSigned(true);
    setChoosing(true);
  });
  const connected = !!prefs?.github || signed;
  const [later, setLater] = useState(false);
  const signer = useQuery({
    queryKey: ['first-start-identity'], enabled: connected, staleTime: 60_000, retry: 0,
    queryFn: async () => parseIdentity((await settingCall('github-identity', [], undefined, QUIET))?.output),
  });
  const identity = later || signer.isError || signer.data?.known ? null : signer.data ?? 'read';
  const { data: list, isError, refetch } = useQuery({
    queryKey: ['first-start-repos'], enabled: connected && choosing, staleTime: 60_000, retry: 0,
    queryFn: async () => {
      const answer = await api<{ ok: boolean; repos?: GithubRepo[]; output?: string }>('/api/first-start/repos');
      if (answer.ok) return answer.repos ?? [];
      console.warn(`omac first start: the repositories: ${answer.output}`);
      throw new Error(answer.output);
    },
  });
  const repos = known?.repos ?? [];
  const cloning = repos.some((one) => one.state === 'cloning');
  const kept = useRef(keepRepos);
  kept.current = keepRepos;
  useEffect(() => {
    if (!cloning) return;
    let alive = true;
    void (async () => {
      while (alive) {
        await pause();
        const answer = alive ? await api<Answer>('/api/first-start').catch(() => null) : null;
        if (alive && answer?.state?.repos) kept.current(answer.state.repos);
      }
    })();
    return () => {
      alive = false;
    };
  }, [cloning]);
  const failed = login.login?.state === 'failed' || login.login?.state === 'cancelled';
  const card: GithubCard = {
    state: login.open ? (failed ? 'ko' : 'run') : connected ? 'ok' : 'todo', account: prefs?.github ?? '', missing: !!prefs && prefs.gh !== 'yes', install: prefs?.gh_install ?? '', identity,
    login: login.login, choosing, list: isError ? 'ko' : list ?? null, repos,
  };
  return {
    card,
    on: {
      github: () => void login.start(),
      githubCancel: () => (failed ? login.close() : void login.cancel()),
      githubCopy: (text: string) => void login.copy(text),
      sign: async (name: string, email: string) => {
        if (!(await settingCall('github-identity-set', [name, email]))) return false;
        await signer.refetch();
        return true;
      },
      signLater: () => setLater(true),
      githubInstalled: () => void reloadSettings(),
      choose: setChoosing,
      readRepos: () => void refetch(),
      addRepos: (chosen: string[]) => void move('/api/first-start/repos', { repos: chosen }).then((next) => {
        if (!next) return;
        keep(next);
        setChoosing(false);
      }),
    },
  };
}

const TRIAGE = ['first-start-triage'];
function useTriage(asked: boolean): TriageProgress | null {
  const { data } = useQuery({
    queryKey: TRIAGE, queryFn: () => api<{ ok: boolean; triage: TriageProgress | null }>('/api/first-start/triage'), enabled: asked,
    refetchInterval: (query) => (triageEnded(query.state.data?.triage) ? false : EVERY_MS),
  });
  return data?.triage ?? null;
}

export function FirstStart() {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api<Answer>('/api/first-start'), staleTime: Infinity });
  const [state, setState] = useState<State | null>(null);
  const known = state ?? data?.state ?? null;
  // Another language draws the whole cockpit again: she finds the step she is at, not the one the page opened on.
  useEffect(() => {
    if (state) queryClient.setQueryData<Answer>(KEY, (kept) => kept && { ...kept, state });
  }, [state]);
  const name = useSelector(welcome, (current) => current.name);
  const setName = (next: string) => welcome.set({ name: next });
  useEffect(() => {
    if (known?.name && !name) setName(known.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known?.name]);
  // The language omac speaks, a setting as in Settings › General: shown chosen at once, put back when it was not written.
  const [lang, setLang] = useState(language());
  const [again] = useState(() => welcome.get().again);
  useEffect(() => welcome.set({ again: '' }), []);
  const speak = async (next: string, chosen = true) => {
    if (next === lang || lang !== language()) return;
    setLang(next);
    const written = await writeKey('OMAC_LANG', next);
    welcome.set({ again: chosen ? 'lang' : document.activeElement?.id || 'none' });
    if (written) await loadCatalog();
    if (language() === next) return;
    welcome.set({ again: '' });
    setLang(language());
  };
  // On the welcome, her browser's language when none was chosen yet.
  const written = useSelector(settings, (current) => (current.data?.settings as { key: string; value: string }[] | undefined)?.find((row) => row.key === 'OMAC_LANG')?.value);
  useEffect(() => {
    if (!data || known?.root || written === undefined || welcome.get().followed) return;
    welcome.set({ followed: true });
    const hers = browserLanguage(written, language(), navigator.languages);
    if (hers) void speak(hers, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, known?.root, written]);
  const [ticked, setTicked] = useState<Use[] | null>(null);
  const uses = ticked ?? known?.uses ?? [];
  const root = known?.root ?? '';
  const at: PathStep = root ? known!.step : 'welcome';

  // Claude: connected when its account is there (Settings' snapshot), else the sign-in under way. The same account
  // always signs in under the same id: each attempt follows its sign-in again. Her first click picks up a sign-in left
  // waiting (a reload, « Plus tard », another tab: its id is kept for the tab); a retry cancels it and starts a fresh
  // one. Following it survives a missed answer; signed in, it shows so before Settings' snapshot catches up. Her first name is kept as she goes to Claude.
  const agents = useSelector(settings, (current) => (current.data?.agents ?? []) as { name: string; installed: boolean; state: string }[]);
  useEffect(() => void loadSettings(), []);
  const claudeAgent = agents.find((agent) => agent.name === 'claude');
  const [signIn, setSignIn] = useState<{ id: string; attempt: number; connection: Connection | null; sent: boolean; pasted: boolean; failed: boolean } | null>(() => {
    const id = stored(() => sessionStorage, SIGN_IN);
    return id ? { id, attempt: 1, connection: null, sent: false, pasted: false, failed: false } : null;
  });
  const attempts = useRef(1);
  const [signedNow, setSignedNow] = useState(false);
  const claudeTab = useRef<Window | null>(null);
  const connectClaude = async () => {
    claudeTab.current = blankTab();
    if (name.trim() && name.trim() !== known?.name) void move('/api/first-start/name', { name: name.trim() }).then((next) => next && setState(next));
    const fresh = !!signIn;
    if (signIn?.id) await settingCall('pool-connect-cancel', [signIn.id], undefined, QUIET);
    let id = await reconnect();
    const waiting = id ? undefined : await waitingSignIn();
    if (waiting && fresh) {
      await settingCall('pool-connect-cancel', [waiting], undefined, QUIET);
      id = await reconnect();
    } else id = id ?? waiting;
    if (!id) {
      store(() => sessionStorage, SIGN_IN, null);
      claudeTab.current?.close();
      setSignIn({ id: '', attempt: ++attempts.current, connection: null, sent: false, pasted: false, failed: true });
      return;
    }
    store(() => sessionStorage, SIGN_IN, id);
    setSignIn({ id, attempt: ++attempts.current, connection: null, sent: false, pasted: false, failed: false });
  };
  const signInId = signIn?.id ?? '';
  const signInAttempt = signIn?.attempt ?? 0;
  useEffect(() => {
    if (!signInId) return;
    let alive = true;
    let sentUrl = '';
    void (async () => {
      for (let round = 0; round < ROUNDS && alive; round++) {
        const result = await settingCall('pool-connect-show', [signInId], undefined, QUIET);
        if (!alive) return;
        if (!result) {
          await pause();
          continue;
        }
        const connection = parseConnection(result.output);
        if (connection.state !== 'running') store(() => sessionStorage, SIGN_IN, null);
        if (connection.state !== 'running' && connection.state !== 'done' && signInAttempt === 1) {
          setSignIn(null);
          return;
        }
        if (connection.state === 'done') {
          setSignedNow(true);
          setSignIn(null);
          reloadSettings();
          return;
        }
        if (connection.url && connection.url !== sentUrl) {
          sentUrl = connection.url;
          if (claudeTab.current) sendTab(claudeTab.current, connection.url);
        }
        setSignIn((current) => (current?.attempt === signInAttempt ? { ...current, connection, failed: connection.state !== 'running', sent: signInCause(connection, current.pasted) === 'code' ? false : current.sent } : current));
        if (connection.state !== 'running') return;
        await pause();
      }
    })();
    return () => {
      alive = false;
    };
  }, [signInId, signInAttempt]);
  const sendCode = async (code: string) => {
    if (!signIn?.id) return;
    setSignIn({ ...signIn, sent: true, pasted: true });
    const result = await secretCall('pool-connect-code', [signIn.id], code).catch(() => null);
    if (!result?.ok) setSignIn((current) => (current ? { ...current, sent: false } : current));
  };
  const claudeState: ServiceState = claudeAgent?.state || signedNow ? 'ok' : signIn?.failed ? 'ko' : signIn ? 'run' : 'todo';
  const claude: ClaudeCard = {
    state: claudeState, url: signIn?.connection?.url ?? '', prompt: !!signIn?.connection?.prompt, sent: !!signIn?.sent,
    cause: signIn ? signInCause(signIn.id ? signIn.connection : null, signIn.pasted) : '',
    account: '', missing: !!claudeAgent && !claudeAgent.installed,
  };

  // Her project and its companion, once Claude is there and she asks to meet it.
  const [making, setMaking] = useState(false);
  const meet = async () => {
    setMaking(true);
    if (name.trim() && name.trim() !== known?.name) await move('/api/first-start/name', { name: name.trim() });
    if (!root) {
      const made = await api<Answer & { root?: string }>('/api/first-start/project', { label: t('first.project') }).catch(() => null);
      if (!made?.ok) {
        setMaking(false);
        failed('first-start/project', made?.output);
        return;
      }
    }
    const next = await move('/api/first-start/step', { step: 'usage' });
    setMaking(false);
    if (next) setState(next);
  };

  // The accounts: Google by its sign-in, followed until it ends; Slack and Asana by their key.
  const { data: vault } = useQuery({ queryKey: ['credentials'], queryFn: () => api<Credentials>('/api/credentials'), refetchInterval: at === 'google' || at === 'tools' ? 5000 : false, enabled: at !== 'welcome' });
  const list = vault?.credentials ?? [];
  const [googleFlow, setGoogleFlow] = useState<{ flow: string; ended: 'refused' | '' } | null>(null);
  const connectGoogle = async () => {
    const tab = blankTab();
    const kept = accountOf(list, 'google');
    const started = await api<{ ok: boolean; url?: string; flow?: string; output?: string }>('/api/credentials/google/start', { name: 'Google', root: '', back: 'first-start', ...(kept ? { replace: kept.id } : {}) }).catch(() => null);
    if (!started?.ok || !started.url) {
      tab?.close();
      setGoogleFlow({ flow: '', ended: 'refused' });
      return;
    }
    sendTab(tab, started.url);
    setGoogleFlow({ flow: started.flow ?? '', ended: '' });
  };
  const flow = googleFlow?.ended === '' ? googleFlow.flow : '';
  useEffect(() => {
    if (!flow) return;
    let alive = true;
    void (async () => {
      for (let round = 0; round < ROUNDS && alive; round++) {
        await pause();
        const answer = await api<{ ok: boolean; ended: { outcome: 'connected' | 'partial' | 'refused' } | null }>(`/api/credentials/google/flow?flow=${encodeURIComponent(flow)}`).catch(() => null);
        if (!alive) return;
        if (answer?.ended) {
          void queryClient.invalidateQueries({ queryKey: ['credentials'] });
          setGoogleFlow(answer.ended.outcome === 'refused' ? { flow, ended: 'refused' } : null);
          return;
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [flow]);
  const skipped = new Set(known?.skipped ?? []);
  const cardOf = (type: 'google' | TokenService, run: boolean, failed: boolean): AccountCard => {
    const credential = accountOf(list, type);
    if (credential && credential.status !== 'error' && credential.status !== 'expired') return { state: 'ok', account: credential.account || credential.name, error: '' };
    if (run) return { state: 'run', account: '', error: credential?.lastError ?? '' };
    if (failed) return { state: 'ko', account: '', error: '' };
    return { state: skipped.has(type) ? 'skip' : credential ? 'ko' : 'todo', account: '', error: credential?.lastError ?? '' };
  };
  const [tokenOpen, setTokenOpen] = useState<TokenService | null>(null);
  const google = googleCard(cardOf('google', googleFlow?.ended === '', googleFlow?.ended === 'refused'), accountOf(list, 'google'));
  const slack = cardOf('slack', tokenOpen === 'slack', false);
  const asana = cardOf('asana', tokenOpen === 'asana', false);
  const github = useGithub(known, setState, (repos) => setState((current) => {
    const from = current ?? data?.state;
    return from ? { ...from, repos } : current;
  }));
  // Without a Google application nor account of her own, Claude reads her mails and her calendar.
  const byClaudeNow = !!vault && !vault.google.client && !accountOf(list, 'google');
  const claudeGoogle = useClaudeGoogle(byClaudeNow && (at === 'google' || (at === 'tools' && toolsOf(uses).includes('google'))));
  const claudeReads = (service: Service) => byClaudeNow && (claudeGoogle.card.known.states?.[service] === 'connected' || !!data?.read?.includes(service));
  // Google left for later, nothing else that the triage reads: no step to name what to follow nor to sort. Google kept
  // without the calendar alone still gives her mails.
  const read = [google, slack, asana].some((card) => card.state === 'ok') || claudeReads('gmail') || claudeReads('calendar') || missingOf(accountOf(list, 'google')).join() === 'calendar';
  const dryWith = (left: Set<string>) => !!vault && left.has('google') && !read;
  const dry = dryWith(skipped);
  const path = pathOf(uses, dry);
  const step = root ? stepIn(path, at) : 'welcome';
  const triage = useTriage(step === 'triage');
  const tools = useTools(step === 'tools', uses);
  const first = useFirstTask(step === 'task', (known?.repos ?? []).map((one) => `${one.repo} ${one.state}`).join('\n'), failed);
  const drafts = useDrafts(step !== 'welcome' && google.state === 'ok', step === 'triage' && triageEnded(triage));
  // The progress kept from the triage before is not this one's.
  const triageAsked = (next: State) => {
    queryClient.removeQueries({ queryKey: TRIAGE });
    setState(next);
  };
  const clients = useClients(triageAsked);
  const goTo = (to: PathStep) => void move('/api/first-start/step', { step: to }).then((state) => state && setState(state));
  // Back on what she follows, or on a reload there: the names she kept, their labels proposed again.
  const keptClients = known?.clients ?? [];
  useEffect(() => {
    if (step === 'clients' && keptClients.length && clients.card.state === 'ask' && !clients.card.said) clients.again(keptClients);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  const [handing, setHanding] = useState(false);
  const handed = async (given: Use[]) => {
    if (handing) return;
    setHanding(true);
    const state = await move('/api/first-start/usage', { usage: given });
    setHanding(false);
    if (!state) return;
    setTicked(null);
    setState(state);
  };
  const retryTriage = () => void move('/api/first-start/triage').then((next) => next && triageAsked(next));
  const saveToken = async (service: TokenService, token: string): Promise<string> => {
    type Added = { ok: boolean; output?: string; credential?: Credential };
    const added = await api<Added>('/api/credentials', { name: service === 'slack' ? 'Slack' : 'Asana', type: service, root: '', token }).catch((error): Added => ({ ok: false, output: String((error as Error).message) }));
    if (!added.ok || !added.credential) return added.output || t('settings.call_failed', { verb: service });
    const tested = await api<{ ok: boolean; credential?: Credential; output?: string }>('/api/credentials/test', { id: added.credential.id }).catch(() => null);
    await queryClient.invalidateQueries({ queryKey: ['credentials'] });
    if (tested?.credential?.status === 'ok') {
      setTokenOpen(null);
      return '';
    }
    await api('/api/credentials/delete', { id: added.credential.id, confirm: true }).catch(() => null);
    return tested?.credential?.lastError || tested?.output || t('settings.call_failed', { verb: service });
  };

  // Her assistant: the companion of her project, its conversation as the cockpit reads it (CompanionFeed).
  const [feed, setFeed] = useState<{ messages: Said[]; working: boolean }>({ messages: [], working: false });
  const task = useSelector(domains, (current) => current.tasks.find((one) => one.path === root && one.main === '1') ?? null);
  // Silent too long while it owes her an answer and is not at work (it did not start, or stopped): said, with a way to
  // start it again; its work resets the wait.
  const [stalled, setStalled] = useState(false);
  const [relaunches, setRelaunches] = useState(0);
  const owed = step !== 'welcome' && owesAnswer(feed.messages, feed.working);
  useEffect(() => {
    setStalled(false);
    if (!owed) return;
    const timer = setTimeout(() => setStalled(true), STALL_MS);
    return () => clearTimeout(timer);
  }, [owed, feed.messages.length, feed.working, relaunches]);
  const relaunch = async () => {
    setRelaunches((count) => count + 1);
    await move('/api/first-start/assistant');
  };

  const phone = usePhoneLink(step === 'phone', false);
  // The step she left to open her first task again, for this page's life; leaving from it, the next opening takes her there.
  const [cameFrom, setCameFrom] = useState<PathStep | null>(null);
  const leave = async () => {
    if (step === 'phone') phone.close();
    if (step === 'task' && cameFrom) await move('/api/first-start/step', { step: cameFrom });
    await move('/api/first-start/leave');
    leftNow.set({ left: true });
  };
  // Her own Google application is given in the settings: she comes back to her step at the next opening.
  const ownGoogle = async () => {
    await leave();
    openAccountsSettings();
  };
  // Past her accounts again, after the triage began (she came back to connect Google): it starts again, unless what she
  // follows was kept without any label, proposed now.
  const further = (list: PathStep[]) => {
    const to = onFrom(list, step, cameFrom);
    if (to === cameFrom) {
      setCameFrom(null);
      return goTo(to);
    }
    const unlabelled = (google.state === 'ok' || claudeReads('gmail')) && keptClients.length > 0 && keptClients.every((client) => !client.label);
    if (to === 'clients' && known?.triageAt && !unlabelled) return retryTriage();
    goTo(to);
  };
  const next = () => further(path);
  const back = (to: PathStep) => {
    setCameFrom(to === 'task' ? step : null);
    goTo(to);
  };
  // Her home before the end, from her first task: the steps left wait for the next opening.
  const look = async () => {
    await leave();
    leaveFor('home');
  };
  // On without Google, kept so that her steps say so: the next one may not be the same any more.
  const without = async () => {
    setGoogleFlow(null);
    const state = await move('/api/first-start/skip', { service: 'google' });
    if (!state) return;
    setState(state);
    further(pathOf(uses, dryWith(new Set(state.skipped))));
  };
  // Back to Google: an access it refused while reading is tested first, so that its row says so and offers it again.
  const toAccounts = async () => {
    const kept = accountOf(list, 'google');
    if (kept && triage?.cause === 'refused') {
      await api('/api/credentials/test', { id: kept.id }).catch(() => null);
      await queryClient.invalidateQueries({ queryKey: ['credentials'] });
    }
    goTo('google');
  };
  const home = async () => {
    phone.close();
    const done = await move('/api/first-start/done');
    if (!done) return;
    await queryClient.invalidateQueries({ queryKey: KEY });
    landing();
    leaveFor('home');
  };

  return (
    <>
    {root && task ? <CompanionFeed root={root} onChange={setFeed} /> : null}
    <FirstStartView
      step={step} path={path} uses={uses} dry={dry} lang={lang} again={again} name={name} making={making || handing} claude={claude} google={google} claudeGoogle={byClaudeNow ? claudeGoogle.card : vault ? null : undefined} slack={slack} asana={asana} github={github.card} drafts={byClaudeNow ? 'connected' : drafts.drafts} clients={clients.card} triage={triage} tools={tools.tools} task={first.card} phone={phone}
        messages={feed.messages} working={feed.working} stalled={stalled} canSend={!!task}
      on={{
        name: setName,
        lang: (next) => void speak(next),
        claude: () => void connectClaude(),
        relaunch: () => void relaunch(),
        claudeCode: (code) => void sendCode(code),
        meet: () => void meet(),
        google: () => void connectGoogle(),
        ...claudeGoogle.on,
        ownGoogle: () => void ownGoogle(),
        cancel: (service) => {
          if (service === 'google') setGoogleFlow(null);
          else setTokenOpen(null);
        },
        without: () => void without(),
        use: (use) => setTicked(uses.includes(use) ? uses.filter((one) => one !== use) : [...uses, use]),
        handed: (given) => void handed(given),
        token: (service) => setTokenOpen(service),
        saveToken,
        send: async (text) => {
          const left = !!task && !!(await sendChat(task, text).catch(() => false));
          if (!left) failed('its message', 'not sent');
          return left;
        },
        next, back, look: () => void look(), ...github.on,
        named: clients.named, rows: clients.rows, label: clients.label, add: clients.add, confirm: clients.confirm, none: clients.none,
        ...tools.on, ...first.on, toCode: () => goTo('code'),
        clonesAgain: () => github.on.addRepos((known?.repos ?? []).filter((one) => one.state === 'failed').map((one) => one.repo)),
        check: drafts.check, skipDrafts: drafts.skipDrafts, retryTriage,
        accounts: () => void toAccounts(),
        onward: () => goTo('phone'),
        home: () => void home(),
        phone: { ...phone.on, end: () => void home() },
        leave: () => void leave(),
      }}
    />
    </>
  );
}

// The companion's conversation, read as its chat reads it, its agent's and her messages only; the first, when it is a
// message to the agent, is omac's brief (as Chat's lead), never hers.
function CompanionFeed({ root, onChange }: { root: string; onChange: (feed: { messages: Said[]; working: boolean }) => void }) {
  const chat = useChat(root);
  useEffect(() => {
    const said = chat.messages.filter((message) => (message.role === 'agent' || message.role === 'user') && message.text?.trim());
    const messages = (said[0]?.role === 'user' ? said.slice(1) : said)
      .map((message, index): Said => ({ id: String(message.id ?? index), role: message.role as Said['role'], text: message.text }));
    onChange({ messages, working: !!chat.now || chat.status?.value === 'working' });
  }, [chat.messages, chat.now, chat.status?.value, onChange]);
  return null;
}
