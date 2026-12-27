// omac — the GitHub Actions workflows a project can start by hand (#955): the files of
// .github/workflows read on GitHub, those with a workflow_dispatch trigger kept with their
// inputs, the launch checked against them and handed to the `workflow-run` primitive (the
// writes to GitHub stay on gh), then the run it started followed until it ends.

import { parse } from 'yaml';
import { ask, rest } from './github.ts';
import { JOBS } from '@omac/base/jobs.ts';
import { prim } from '@omac/base/prim.ts';
import { Refused } from '@omac/base/state.ts';
import { keptFor } from '@omac/base/memo.ts';
import { forgetTargets, targetFor } from './sync.ts';
import type { Target } from './github.ts';

export type WorkflowInput = { key: string; type: string; description: string; required: boolean; default: string; options: string[] };
export type Workflow = { file: string; name: string; inputs: WorkflowInput[] };
export type Listing = { workflows: Workflow[]; base: string; production: string; branches: string[]; environments: string[] };
export type Launch = { root: string; target: Target; file: string; name: string; ref: string; run: number | null; url: string; since: number };

const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/;
const REF = /^[^\s~^:?*[\\\0-\x1f\x7f"]{1,200}$/;
const KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const CACHE_MS = 5 * 60 * 1000;
const FIND_EVERY_MS = 4000;
const FIND_FOR_MS = 2 * 60 * 1000;
const POLL_EVERY_MS = 10000;
const POLL_FOR_MS = 8 * 60 * 60 * 1000;

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
const asText = (value: unknown) => (value === undefined || value === null ? '' : String(value));

// The `on:` of a workflow says workflow_dispatch as a name, a list of names or a map; the map's
// entry (null when it has no inputs) holds the inputs.
function dispatchOf(on: unknown): { inputs: Record<string, any> } | null {
  if (on === 'workflow_dispatch') return { inputs: {} };
  if (Array.isArray(on)) return on.includes('workflow_dispatch') ? { inputs: {} } : null;
  if (!isObject(on) || !Object.hasOwn(on, 'workflow_dispatch')) return null;
  const entry = on.workflow_dispatch;
  return { inputs: isObject(entry) && isObject(entry.inputs) ? entry.inputs : {} };
}

function inputOf(key: string, spec: unknown): WorkflowInput {
  const given = isObject(spec) ? spec : {};
  const options = Array.isArray(given.options) ? given.options.map(asText) : [];
  const known = ['string', 'choice', 'boolean', 'number', 'environment'];
  const type = known.includes(asText(given.type)) ? asText(given.type) : options.length ? 'choice' : 'string';
  return { key, type, description: asText(given.description), required: given.required === true, default: asText(given.default), options };
}

// The workflows among `files` ({name, text}) that can be started by hand, by file name: their
// name: (the file's name without it), their inputs in the order the file writes them. A file
// that is not valid YAML, or not a map, is not one.
export function dispatchable(files: { name: string; text: string }[]): Workflow[] {
  const found: Workflow[] = [];
  for (const file of files) {
    if (!FILE.test(file.name)) continue;
    let document: unknown;
    try {
      document = parse(file.text);
    } catch {
      continue;
    }
    if (!isObject(document)) continue;
    const dispatch = dispatchOf(document.on ?? document.true);
    if (!dispatch) continue;
    found.push({
      file: file.name,
      name: asText(document.name) || file.name,
      inputs: Object.entries(dispatch.inputs).map(([key, spec]) => inputOf(key, spec)),
    });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

// The KEY=VALUE arguments for gh from the values typed, or the Refused of the first input that is
// wrong: a required one left empty, a choice outside its options, a number that is none, a
// key the workflow does not have. An optional input left empty is not sent.
export function inputArguments(workflow: Workflow, values: unknown): string[] {
  const given = isObject(values) ? values : {};
  for (const key of Object.keys(given)) if (!workflow.inputs.some((input) => input.key === key)) throw new Refused(`${workflow.file} has no input ${key}`);
  const args: string[] = [];
  for (const input of workflow.inputs) {
    const raw = given[input.key];
    const value = typeof raw === 'boolean' ? String(raw) : asText(raw).trim();
    if (!value) {
      if (input.required) throw new Refused(`input ${input.key} is required`);
      continue;
    }
    if (value.length > 4000 || /[\n\r\0]/.test(value) && input.type !== 'string') throw new Refused(`input ${input.key}: not a valid value`);
    if (input.type === 'choice' && !input.options.includes(value)) throw new Refused(`input ${input.key}: ${input.options.join(', ')}`);
    if (input.type === 'boolean' && value !== 'true' && value !== 'false') throw new Refused(`input ${input.key}: true or false`);
    if (input.type === 'number' && !Number.isFinite(Number(value))) throw new Refused(`input ${input.key}: a number`);
    if (!KEY.test(input.key)) throw new Refused(`input ${input.key}: not a valid name`);
    args.push(`${input.key}=${value}`);
  }
  return args;
}

export function checkedRef(ref: unknown): string {
  const value = asText(ref).trim();
  if (!REF.test(value) || value.startsWith('-') || value.includes('..')) throw new Refused('ref: a branch or a tag');
  return value;
}

// A listing older than CACHE_MS is still given at once, read again behind it (a failed read keeps it): opening a task
// never waits for GitHub but the first time.
const cache = keptFor<Listing>(CACHE_MS, { stale: true });

function slugOf(target: Target): [string, string] {
  const [owner, name] = target.repo.split('/');
  if (!owner || !name || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(name)) throw new Refused('this project has no GitHub repository');
  return [owner, name];
}

// What GitHub holds of the project's workflows at `ref` (the base branch when empty), with the
// branches and, for an input of type environment, the repository's environments. One GraphQL
// query: the files' text comes with it, the REST list of workflows has neither triggers nor inputs.
export function workflowListing(root: string, ref = ''): Promise<Listing> {
  return cache.get(`${root}\t${ref}`, () => readListing(root, ref));
}

async function readListing(root: string, ref: string): Promise<Listing> {
  const target = await targetFor(root);
  const [owner, name] = slugOf(target);
  const base = (target.base || '').replace(/^origin\//, '');
  const at = ref || base || 'HEAD';
  const query = `{ repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) {
    defaultBranchRef { name }
    object(expression: ${JSON.stringify(`${at}:.github/workflows`)}) { ... on Tree { entries { name object { ... on Blob { text } } } } }
    refs(refPrefix: "refs/heads/", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) { nodes { name } }
  } }`;
  const answer = await ask(target.token, query).catch((error) => {
    forgetTargets();
    throw error;
  });
  const repository = answer?.data?.repository;
  if (!repository) {
    forgetTargets();
    throw new Error(String(answer?.errors?.[0]?.message ?? answer?.message ?? 'GitHub answered nothing for this repository'));
  }
  const entries: any[] = repository.object?.entries ?? [];
  const workflows = dispatchable(entries.filter((entry) => typeof entry?.object?.text === 'string').map((entry) => ({ name: entry.name, text: entry.object.text })));
  let environments: string[] = [];
  if (workflows.some((workflow) => workflow.inputs.some((input) => input.type === 'environment'))) {
    try {
      const answered = await rest(target.token, 'GET /repos/{owner}/{repo}/environments', { owner, repo: name });
      environments = (answered?.environments ?? []).map((environment: any) => String(environment.name));
    } catch {}
  }
  const production = String(repository.defaultBranchRef?.name ?? '');
  return {
    workflows,
    base: base || production,
    production,
    branches: (repository.refs?.nodes ?? []).map((node: any) => String(node.name)),
    environments,
  };
}

// The launch of `data` ({root, workflow, ref, inputs}) through the primitive: checked against
// the workflow's own definition first, so a wrong input never reaches gh. The primitive's
// refusal is the user's to read; a gh failure comes back as {ok: false, output}.
export async function workflowLaunch(root: string, data: Record<string, any>): Promise<{ ok: false; output: string } | { ok: true; launch: Launch }> {
  const file = asText(data.workflow);
  if (!FILE.test(file)) throw new Refused('workflow: a file name in .github/workflows');
  const ref = checkedRef(data.ref);
  const listing = await workflowListing(root, ref);
  const workflow = listing.workflows.find((candidate) => candidate.file === file);
  if (!workflow) throw new Refused(`${file} cannot be started by hand on ${ref}`);
  const args = inputArguments(workflow, data.inputs);
  const target = await targetFor(root);
  const since = Date.now();
  const answer = await prim('workflow-run', [root, file, ref, ...args], {}, 60);
  if (answer.outcome === 'refused') throw new Refused(answer.error);
  if (answer.outcome !== 'done') return { ok: false, output: answer.error };
  const run = typeof answer.result.run === 'number' ? answer.result.run : null;
  return { ok: true, launch: { root, target, file, name: workflow.name, ref, run, url: typeof answer.result.url === 'string' ? answer.result.url : '', since } };
}

// ── Following the run ───────────────────────────────────────────────────────

export type Api = { get(route: string, params: Record<string, unknown>): Promise<any>; sleep(ms: number): Promise<void>; now(): number };
export type RunEnd = { state: 'done' | 'failed'; reason: string; url: string; seconds: number };

export const githubApi = (token: string): Api => ({
  get: (route, params) => rest(token, route, params),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
});

// The run a launch started when gh did not say which: the first workflow_dispatch run of that
// workflow on that branch created after the launch (ten seconds of clock skew allowed), null if
// none shows up in two minutes.
export async function findRun(api: Api, launch: Launch): Promise<{ id: number; url: string } | null> {
  const [owner, repo] = slugOf(launch.target);
  const deadline = api.now() + FIND_FOR_MS;
  for (;;) {
    const answered = await api.get('GET /repos/{owner}/{repo}/actions/workflows/{file}/runs', { owner, repo, file: launch.file, event: 'workflow_dispatch', branch: launch.ref, per_page: 10 });
    const runs: any[] = (answered?.workflow_runs ?? []).filter((run: any) => Date.parse(run.created_at) >= launch.since - 10000);
    runs.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if (runs.length) return { id: Number(runs[0].id), url: String(runs[0].html_url ?? '') };
    if (api.now() >= deadline) return null;
    await api.sleep(FIND_EVERY_MS);
  }
}

// Until the run is completed: its end by conclusion (success is done, any other is failed with
// that conclusion as the reason), the page of its logs, how long it ran in seconds. `seen` hears each
// status on the way. A GitHub that fails for a while is waited out until the deadline.
export async function followRun(api: Api, launch: Launch, id: number, seen: (status: string) => void = () => {}): Promise<RunEnd> {
  const [owner, repo] = slugOf(launch.target);
  const deadline = api.now() + POLL_FOR_MS;
  for (;;) {
    try {
      const run = await api.get('GET /repos/{owner}/{repo}/actions/runs/{run_id}', { owner, repo, run_id: id });
      seen(String(run.status));
      if (run.status === 'completed') {
        const ok = run.conclusion === 'success';
        const seconds = Math.max(0, Math.round((Date.parse(run.updated_at) - Date.parse(run.run_started_at ?? run.created_at)) / 1000)) || 0;
        return { state: ok ? 'done' : 'failed', reason: ok ? '' : String(run.conclusion ?? 'failed'), url: String(run.html_url ?? ''), seconds };
      }
    } catch (error) {
      if (api.now() >= deadline) throw error;
    }
    if (api.now() >= deadline) throw new Error('the run is still going after 8 hours: see its page on GitHub');
    await api.sleep(POLL_EVERY_MS);
  }
}

// A workflow started by hand, as a job of the cockpit: listed while its run goes, done or failed with the run's own
// conclusion, its page of logs as the link.
export function startWorkflowJob(launch: Launch, api: Api = githubApi(launch.target.token)) {
  const title = `${launch.name} on ${launch.ref}`;
  return JOBS.startFollowed({ kind: 'workflow', title, said: `${title} succeeded`, key: `workflow:${launch.root}:${launch.file}:${launch.since}`, url: launch.url, root: launch.root }, async (update) => {
    const found = launch.run ? { id: launch.run, url: launch.url } : await findRun(api, launch);
    if (!found) throw new Error('the run did not show up on GitHub: see the workflow\'s page');
    update({ url: found.url });
    return followRun(api, launch, found.id, (status) => update({ short: status === 'queued' || status === 'waiting' || status === 'pending' ? 'queued…' : 'running…' }));
  });
}
