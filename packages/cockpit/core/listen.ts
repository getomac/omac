// The Phonon voice of "Listen" (#1889): its model is downloaded once from Hugging Face, with the user's own token (the
// French model is under CC BY-NC 4.0 and gated: each user accepts its terms), into the state folder, then handed to the
// connected devices alone (the /api/listen routes, behind a device's token). The page speaks with it, on the device. The
// token stays in the vault: never in an answer, an error, a log or a command.

import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** The model, as `owner/name@revision`, pinned to a commit so a device's cached copy is never served stale. */
export const DEFAULT_MODEL = 'gradium/phonon-40m-fr@313e09abe39ebe470160d58b6e9adfd59a0f3e6a';
/** The ready-made voices: a public repo under Apache-2.0, no token needed. */
export const VOICES = 'gradium/phonon-voices@48cc4f312168a83651a71485b58640f09ad4bc36';
const HUB = 'https://huggingface.co';
const MODEL_FILES = ['config.json', 'tokenizer.json', 'model.q8.gguf'] as const;
const FILE_NAME = /^(config\.json|tokenizer\.json|model\.q8\.gguf|voice-[\w-]{1,40}\.safetensors)$/;
const MANIFEST = 'manifest.json';
// The errors of a disk that refuses to write; any other one while downloading (a connection cut) is the network's.
const DISK_ERRORS = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EDQUOT', 'EIO', 'EMFILE', 'ENFILE']);

export type ListenVoice = { name: string; id: string; gender: string; file: string };
export type ListenError = 'token' | 'terms' | 'network' | 'disk';
export type ListenStatus = {
  state: 'missing' | 'downloading' | 'ready' | 'failed';
  /** Whether a Hugging Face token is in the vault: the token itself never. */
  token: boolean;
  model: string;
  revision: string;
  lang: string;
  /** The model's page, where its terms are accepted. */
  page: string;
  progress?: { loaded: number; total: number | null };
  error?: ListenError;
  detail?: string;
  voices: ListenVoice[];
  defaultVoice?: string;
};

/** The name of the vault secret that holds the Hugging Face token: the one users already keep for their scripts. */
export const HF_SECRET = 'HF_TOKEN';

/**
 * Which secret of the vault is the Hugging Face token: HF_TOKEN for all projects, else a project's own HF_TOKEN (the most
 * recent). Any other secret, or another kind of credential, is never read.
 */
export function hfSecretOf(credentials: { id: number; name: string; type: string; root: string }[]): number | undefined {
  const tokens = credentials.filter((found) => found.type === 'secret' && found.name === HF_SECRET).sort((a, b) => b.id - a.id);
  return (tokens.find((found) => !found.root) ?? tokens[0])?.id;
}

type Repo = { repo: string; revision: string };
export function repoOf(spec: string): Repo {
  const match = /^([\w.-]+\/[\w.-]+)@([0-9a-f]{40})$/.exec(spec.trim());
  if (!match) throw new Error(`a model is owner/name@commit, not ${JSON.stringify(spec)}`);
  return { repo: match[1], revision: match[2] };
}

export type ListenOptions = {
  stateDir: string;
  /** The Hugging Face token, read from the vault when needed. */
  token: () => string | null;
  model?: string;
  fetcher?: typeof fetch;
};

class HubRefused extends Error {
  readonly kind: ListenError;
  constructor(kind: ListenError, detail: string) {
    super(detail);
    this.kind = kind;
  }
}

export function createListen(options: ListenOptions) {
  const model = repoOf(options.model || DEFAULT_MODEL);
  const voices = repoOf(VOICES);
  const lang = /-([a-z]{2})$/.exec(model.repo)?.[1] ?? 'fr';
  const fetcher = options.fetcher ?? fetch;
  const folder = path.join(options.stateDir, 'listen', `${model.repo.replace('/', '--')}@${model.revision}`);
  let running: Promise<void> | null = null;
  let progress: { loaded: number; total: number | null } | null = null;
  let failure: { error: ListenError; detail: string } | null = null;

  const manifest = (): { voices: ListenVoice[]; defaultVoice?: string } | null => {
    try {
      return JSON.parse(fs.readFileSync(path.join(folder, MANIFEST), 'utf-8'));
    } catch {
      return null;
    }
  };

  // What an error may say: never the token, whatever the error carried.
  const clean = (text: string) => {
    const token = options.token();
    return (token ? text.split(token).join('…') : text).slice(0, 300);
  };

  async function download(url: string, target: string, token: string | null, counted: boolean) {
    const response = await fetcher(url, { headers: token ? { Authorization: `Bearer ${token}` } : {}, redirect: 'follow' });
    if (response.status === 401) throw new HubRefused('token', 'Hugging Face refused the token');
    if (response.status === 403) throw new HubRefused('terms', 'the terms of the model are not accepted on Hugging Face');
    if (!response.ok || !response.body) throw new HubRefused('network', `HTTP ${response.status} for ${path.basename(target)}`);
    const length = Number(response.headers.get('content-length'));
    const base = progress?.loaded ?? 0;
    if (counted) progress = { loaded: base, total: Number.isFinite(length) && length > 0 ? base + length : null };
    const partial = `${target}.part`;
    const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
    if (counted) body.on('data', (chunk: Buffer) => { progress = { loaded: progress!.loaded + chunk.length, total: progress!.total }; });
    try {
      await pipeline(body, fs.createWriteStream(partial, { mode: 0o600 }));
    } catch (error) {
      fs.rmSync(partial, { force: true });
      throw new HubRefused(DISK_ERRORS.has((error as NodeJS.ErrnoException).code ?? '') ? 'disk' : 'network', String(error));
    }
    fs.renameSync(partial, target);
  }

  async function install() {
    const token = options.token();
    if (!token) throw new HubRefused('token', 'no Hugging Face token');
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    progress = { loaded: 0, total: null };
    const resolve = (repo: Repo, file: string) => `${HUB}/${repo.repo}/resolve/${repo.revision}/${file}`;
    for (const file of MODEL_FILES) {
      const target = path.join(folder, file);
      if (!fs.existsSync(target)) await download(resolve(model, file), target, token, file === 'model.q8.gguf');
    }
    const listing = path.join(folder, 'voices.jsonl');
    if (!fs.existsSync(listing)) await download(resolve(voices, 'voices.jsonl'), listing, null, false);
    const found: ListenVoice[] = [];
    for (const line of fs.readFileSync(listing, 'utf-8').split('\n')) {
      let row: { filename?: string; name?: string; voice_id?: string; language?: string; gender?: string };
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (row.language !== lang || !row.filename || !row.name || !row.voice_id || !/^[\w-]{1,40}$/.test(row.voice_id)) continue;
      const file = `voice-${row.voice_id}.safetensors`;
      const target = path.join(folder, file);
      if (!fs.existsSync(target)) await download(resolve(voices, row.filename), target, null, false);
      found.push({ name: row.name, id: row.voice_id, gender: row.gender ?? '', file });
    }
    const defaultVoice = found.find((voice) => voice.name === 'Augustin')?.name ?? found[0]?.name;
    fs.writeFileSync(path.join(folder, MANIFEST), JSON.stringify({ voices: found, defaultVoice }), { mode: 0o600 });
  }

  return {
    status(): ListenStatus {
      const ready = manifest();
      const base = {
        token: !!options.token(), model: model.repo, revision: model.revision, lang, page: `${HUB}/${model.repo}`,
        voices: ready?.voices ?? [], ...(ready?.defaultVoice ? { defaultVoice: ready.defaultVoice } : {}),
      };
      if (running) return { ...base, state: 'downloading', ...(progress ? { progress } : {}) };
      if (ready) return { ...base, state: 'ready' };
      if (failure) return { ...base, state: 'failed', ...failure };
      return { ...base, state: 'missing' };
    },

    /** Downloads what is missing; a second call while it runs waits for the same download. */
    install(): Promise<void> {
      if (manifest()) return Promise.resolve();
      if (running) return running;
      failure = null;
      running = install()
        .catch((error: unknown) => {
          failure = error instanceof HubRefused ? { error: error.kind, detail: clean(error.message) } : { error: 'network', detail: clean(String(error)) };
        })
        .finally(() => {
          running = null;
          progress = null;
        });
      return running;
    },

    /** The path of a file of the installed voice, or null: a name outside the list never reaches the disk. */
    file(name: string): string | null {
      if (!FILE_NAME.test(name) || !manifest()) return null;
      const file = path.join(folder, name);
      return fs.existsSync(file) ? file : null;
    },
  };
}

export type Listen = ReturnType<typeof createListen>;
