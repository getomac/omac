import { EmptyState } from '@omac/cockpit/web/EmptyState.tsx';
import { Skeleton } from '@omac/cockpit/web/Skeleton.tsx';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { type ReactNode, useEffect, useState } from 'react';
import { act, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { confirmed } from '@omac/cockpit/web/Ask.tsx';
import { allDomains, currentWorkspace, domains } from '@omac/cockpit/web/data.ts';
import { DEFAULT_WORKSPACE, workspaceOfRoot } from '@omac/cockpit/web/workspace.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { ItemHead, useWide } from '@omac/cockpit/web/Items.tsx';
import { projectGoesOn, useRailProjects } from '@omac/cockpit/web/Rail.tsx';
import { ListLabel, ListRow } from '@omac/cockpit/web/ListDetail.tsx';
import './AgentsTower.css';
import type { ChipSpec } from '@omac/cockpit/web/model.ts';
import { Chip } from '@omac/cockpit/web/List.tsx';
import { Markdown } from '@omac/cockpit/web/conversation/index.ts';
import { secretCall, secretPrompt } from '@omac/cockpit/web/Secret.tsx';
import { type Project, askSetting, loadSettings, projectSettingWrite, settingCall, settingJob, settings } from '@omac/cockpit/web/settings.ts';
import { SaveMark, type Saved, useSaving } from '@omac/cockpit/web/SaveMark.tsx';
import { Field, SettingsLoading, githubAccounts, projectsChanged, settingValue, shortPath, tsvRows, useSettingsData } from '@omac/cockpit/web/SettingsParts.tsx';
import { useLoaded } from '@omac/cockpit/web/hooks.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { TestAccount } from '@omac/code/testAccount.ts';
import { TestAccountForm } from './TestAccount.tsx';
import { NO_ENV } from './startEnv.ts';
import { projectGroups, type ProjectRepo } from './projectGroups.ts';
import { environmentPartAsked, openAccountsSettings, openProject, openProjects, openProjectsSettings, recapAsked, select } from '@omac/cockpit/web/ui.ts';
import { go, useShown } from '@omac/cockpit/web/address.ts';
import { PlainCard } from '@omac/cockpit/web/List.tsx';
import { RecapList } from './Recap.tsx';
import { Loader } from '@omac/cockpit/web/Loader.tsx';
import { LessonsPanel } from '@omac/cockpit/web/Lessons.tsx';
import { EnvironmentProofPanel } from './EnvironmentProof.tsx';
import { ProjectEnvironmentPanel } from './ProjectEnvironment.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { RefreshList } from '@omac/cockpit/web/RefreshList.tsx';
import { WorkflowsButton } from './Workflows.tsx';
import { TabSeg, TabTools } from './ProjectTabs.tsx';
import { CheckRow } from '@omac/cockpit/web/CheckRow.tsx';
import { useQuery } from '@tanstack/react-query';
import { isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import { useStartOptions } from './StartForm.tsx';
import { ProjectConnectors, changesOf } from './ProjectConnectors.tsx';
import { type MetierRow, metiersQuery } from './MetiersSettings.tsx';
import { homeItem } from './companionBubble.ts';
import { projectSections, sectionAnchor, sectionAsked, sectionId, type ProjectSection } from './projectSections.ts';
import { HomePin } from './ProjectHome.tsx';
import { IconRow, NameRow, NextSteps, RepoAddForm, SettingRow, ResourceCards, SuggestionsBanner, resourcesOf, suggestionsOf, type AsanaProject, type Lookup, type Lookups, type Pickers, type RepoAdding, type Suggestion } from './ProjectSettings.tsx';
import { pickProjectIcon } from '@omac/cockpit/web/ProjectIconPicker.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';

const backToProjects = () => openProjectsSettings();

export function projectChips(project: Project): ChipSpec[] {
  const chips: ChipSpec[] = [{ text: project.file ? t('project.chip.declared') : t('project.chip.found'), tone: 'dim' }];
  if (project.base || project.base_default) chips.push({ text: t('project.chip.base', { branch: project.base || project.base_default }), tone: project.base ? undefined : 'dim' });
  if (project.compose || project.docker === '1') chips.push({ text: project.docker === '0' ? t('project.chip.docker_off') : 'Docker' });
  if (project.envs) chips.push({ text: `envs ${project.envs.split(',').join(' ')}`, tone: 'dim' });
  if (project.suggestions) chips.unshift({ text: t('project.chip.suggestions'), tone: 'warn' });
  return chips;
}

// A project's chips on the page of the projects, after its repos' number (#1663): a repo no project holds says so.
const groupChips = (project: Project, repos: number, loneRepo: boolean): ChipSpec[] => [
  ...(loneRepo ? [{ text: t('projects.lone_repo') }] : repos ? [{ text: tn('projects.repos.count', repos) }] : []),
  ...projectChips(project),
];

// A project's config as a file to give a colleague, and one received applied here (#1388, omac project export|import).
function SharePanel({ project }: { project: Project }) {
  const { saving, mark } = useSaving();
  const busy = mark('import')?.state === 'busy';
  const download = async () => {
    const result = await settingCall('project-export', [project.path]);
    if (!result) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([String(result.output)], { type: 'application/json' }));
    link.download = `${project.label}.omac-project.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 0);
  };
  const [imported, setImported] = useState('');
  const upload = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    await saving('import', async (quiet) => {
      const result = await settingCall('project-import', [project.path], text, quiet);
      if (!result) return false;
      setImported(String(result.output).trim());
      void projectsChanged(project.path);
      return true;
    });
  };
  return (
    <div className="panel">
      <h3>{t('share.title')}</h3>
      <p className="none">{t('share.note')}</p>
      <div className="flow aligned">
        <Button tone="primary" onClick={() => void download()}>{t('share.export')}</Button>
        <label className={busy ? 'btn disabled' : 'btn'}>
          {t('share.import')}
          <input type="file" accept="application/json,.json" hidden disabled={busy} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
        </label>
        <SaveMark mark={mark('import')} saved={imported || t('share.imported')} />
      </div>
      <p className="none">{t('share.import_note')}</p>
    </div>
  );
}

async function setEnvSecret(path: string, file: string) {
  const done = await secretPrompt({
    title: t('env.secret.title', { file }),
    label: t('env.secret.label'),
    action: t('env.secret.action'),
    withKey: true,
    text: t('env.secret.text'),
    set: (value, name) => secretCall('env-set', [path, file, name], value),
  });
  if (done) toast(done.output || t('env.secret.done', { file }));
  return done;
}

// A .env file's editor: SAVE writes it (the panel says what that did, useSaving), then it closes.
function EnvEditor({ path, file, label = file, hint = t('env.editor.hint'), close, save, mark }: { path: string; file: string; label?: string; hint?: string; close: () => void; save: (text: string) => Promise<boolean>; mark?: Saved }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void settingCall('project-env-read', [path, file]).then((result) => {
      if (!alive) return;
      if (result) setText(result.text ?? '');
      else close();
    });
    return () => {
      alive = false;
    };
  }, [path, file]);
  if (text === null) return <div className="form"><div className="none"><Loader label={t('loader.file')} /></div></div>;
  return (
    <div className="form">
      <Field label={label} hint={hint} mark={mark?.state === 'saved' ? undefined : mark}>
        <textarea className="env-text" rows={14} spellCheck={false} autoCapitalize="off" autoComplete="off" autoFocus value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
      <div className="flow">
        <Button tone="primary" disabled={mark?.state === 'busy'} onClick={async () => (await save(text)) && close()}>
          {mark?.state === 'busy' ? t('save.busy') : t('env.save')}
        </Button>
        <button onClick={close}>{t('env.cancel')}</button>
        <button onClick={() => void setEnvSecret(path, file).then((done) => done && close())}>{t('env.set_secret')}</button>
      </div>
    </div>
  );
}

// The project's test account (TestAccount.tsx): each value goes to its env file (@qa) by the secret call, on stdin only.
function TestAccountPanel({ project }: { project: Project }) {
  const [round, setRound] = useState(0);
  const [account, setAccount] = useState<TestAccount | null>(null);
  const [editing, setEditing] = useState(false);
  const { saving, mark } = useSaving();
  useEffect(() => {
    let alive = true;
    void settingCall('project-test-account', [project.path]).then((result) => alive && result && setAccount(result.account));
    return () => {
      alive = false;
    };
  }, [project.path, round]);
  const reload = () => setRound((known) => known + 1);
  const write = async (text: string) => {
    const done = await saving('account', async (quiet) => !!(await settingCall('project-env-write', [project.path, '@qa'], text, quiet)));
    reload();
    return done;
  };
  const save = async (login: string, password: string) => {
    if (!account) return false;
    const done = await saving('account', async (quiet) => {
      for (const [key, value] of [[account.loginKey, login], [account.passwordKey, password]]) {
        if (!value) continue;
        const result = await secretCall('env-set', [project.path, '@qa', key], value).catch((error) => ({ ok: false, output: noAnswer(error) }));
        if (result.ok) continue;
        quiet.failed(result.output ?? '');
        return false;
      }
      return true;
    });
    reload();
    return done;
  };
  const remove = async () => {
    if (await confirmed(t('test_account.remove_ask', { name: project.label }), t('test_account.remove'))) await write('');
  };
  return (
    <TestAccountForm account={account} mark={mark('account')} editing={editing} onEdit={setEditing} onSave={save} onRemove={() => void remove()}
      editor={<EnvEditor path={project.path} file="@qa" label={t('test_account.file')} hint={t('test_account.file_hint')} close={() => { setEditing(false); reload(); }} save={write} mark={mark('account')} />} />
  );
}

export function EnvPanel({ project }: { project: Project }) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [editing, setEditing] = useState('');
  const [name, setName] = useState('');
  const [round, setRound] = useState(0);
  const { saving, mark } = useSaving();
  useEffect(() => {
    let alive = true;
    void settingCall('project-env', [project.path]).then((result) => alive && setRows(result ? tsvRows(result.output) : []));
    return () => {
      alive = false;
    };
  }, [project.path, round]);
  const reload = () => setRound(round + 1);
  const tone: Record<string, string> = { tracked: 'warn', ignored: 'good', untracked: 'warn', missing: 'dim' };
  const said: Record<string, string> = { tracked: t('env.state.tracked'), ignored: t('env.state.ignored'), untracked: t('env.state.untracked'), missing: t('env.state.missing') };
  return (
    <div className="panel">
      <h3>{t('env.title')}</h3>
      {rows === null ? (
        <div className="none"><Loader label={t('loader.env')} /></div>
      ) : (
        <>
          <p className="none">{t('env.note')}</p>
          {rows.length ? (
            <ul className="rows">
              {rows.map(([file, git, example]) => (
                <li key={file}>
                  <span className="grow">{file}</span>
                  <SaveMark mark={editing === file && mark(file)?.state !== 'saved' ? undefined : mark(file)} />
                  <Chip chip={{ text: said[git] || git, tone: tone[git] }} />
                  {git === 'missing' ? (
                    <button
                      disabled={mark(file)?.state === 'busy'}
                      onClick={() => void saving(file, async (quiet) => {
                        if (!(await settingCall('project-env-from-example', [project.path, file, example], undefined, quiet))) return false;
                        reload();
                        return true;
                      })}
                    >
                      {t('env.from', { example: example.split('/').pop() ?? example })}
                    </button>
                  ) : (
                    <button onClick={() => setEditing(file)}>{t('env.edit')}</button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="none">{t('env.none')}</p>
          )}
          <div className="flow env-new">
            <input autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder=".env.local" value={name} onChange={(event) => setName(event.target.value)} />
            <button
              disabled={!name.trim() || mark('new')?.state === 'busy'}
              onClick={() => {
                const file = name.trim();
                void saving('new', async (quiet) => {
                  if (!(await settingCall('project-env-write', [project.path, file, 'new'], '', quiet))) return false;
                  setName('');
                  reload();
                  return true;
                });
              }}
            >
              {t('env.new_file')}
            </button>
            <SaveMark mark={mark('new')} saved={t('env.created_short')} />
          </div>
          {editing ? (
            <EnvEditor
              key={editing} path={project.path} file={editing} close={() => setEditing('')} mark={mark(editing)}
              save={(text) => saving(editing, async (quiet) => {
                if (!(await settingCall('project-env-write', [project.path, editing], text, quiet))) return false;
                reload();
                return true;
              })}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

const originHint = (machineValue: string, repoValue: string) => (machineValue ? t('project.origin.machine') : repoValue ? t('project.origin.repo') : '');

const BLANK: Project = { label: '', path: '', file: '', dev: '', url: '', docker: '', orchestrator: '', gh_user: '', claude_dir: '', pr_qa: '', pr_qa_text: '', loop_qa: '', qa_contract: '', start_env: '', start_mode: '', test: '', worktree_setup: '', worker: '', test_detected: '', base: '', base_default: '' };

function Text({ value, set, placeholder, list, commit }: { value: string; set: (value: string) => void; placeholder?: string; list?: string; commit?: () => void }) {
  return (
    <input
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      placeholder={placeholder}
      list={list}
      value={value}
      onChange={(event) => set(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()}
    />
  );
}

const qaTextToSave = (text: string, suggestion: string) => {
  const oneLine = text.replace(/\s*\n\s*/g, ' ').trim();
  return oneLine === suggestion ? '' : oneLine;
};

// Each section's title, in the settings' tools.
const SECTION_TITLES: Record<ProjectSection, () => string> = {
  project: () => t('project.tab.project'), environment: () => t('project.tab.environment'), workflow: () => t('project.tab.workflow'), qa: () => t('project.tab.qa'),
  recaps: () => t('project.tab.recaps'), share: () => t('project.tab.share'), lessons: () => t('project.tab.lessons'),
};
const QA_CHOICES: [string, () => string][] = [
  ['', () => t('project.qa_choice.none')], ['pr', () => t('project.qa_choice.pr')], ['contract', () => t('project.qa_choice.contract')], ['both', () => t('project.qa_choice.both')],
];
const qaChoice = (qa: string, contract: string) => (qa === '1' ? (contract === '1' ? 'both' : 'pr') : contract === '1' ? 'contract' : '');

// What the metier NAME brings to the project (#1690): « chef-de-projet ajoute 6 routines et 2 préférences de tri ».
export function metierBrings(metiers: Pick<MetierRow, 'name' | 'brings'>[] | undefined, name: string): string {
  const brings = metiers?.find((one) => one.name === name)?.brings;
  if (!name || !brings) return '';
  if (!brings.routines && !brings.preferences) return t('project.bot_metier.brings_none', { name });
  return t('project.bot_metier.brings', { name, routines: tn('project.bot_metier.routines', brings.routines), preferences: tn('project.bot_metier.preferences', brings.preferences) });
}

type Form = Record<'label' | 'folder' | 'dev' | 'url' | 'docker' | 'orchestrator' | 'ghUser' | 'claudeDir' | 'qa' | 'qaText' | 'loopQa' | 'qaContract' | 'startEnv' | 'startMode' | 'test' | 'worktreeSetup' | 'machine' | 'base', string>;
type FieldOf = (name: keyof Form) => { value: string; set: (value: string) => void; commit: () => void };

// The Project section of a project's settings (#1484): the suggestions, its resources in cards, its agents, its connectors by metier
// (#1517), its code tasks when it has a main repo, and the advanced settings folded.
// The form that gives a project a repo (#1663), in its Repos tab (#1757): clone one, create one on GitHub, or name a folder
// on the machine; a clone or a creation is followed as a job, and the form closes once the repo is there.
export function RepoAdder({ project, onClose }: { project: Project; onClose: () => void }) {
  const root = project.path;
  const { saving, mark } = useSaving();
  const owners = useOwners(true, root);
  const [owner, setOwner] = useState('');
  const account = owner || owners?.[0] || '';
  const [names] = useLoaded(async () => (account ? String((await settingCall('project-repos', [account, root]))?.output ?? '').split('\n').filter(Boolean) : []), [account]);
  const repoJob = (verb: string, args: string[], title: string, said: string) => saving('repo', async (quiet) => {
    const end = await settingJob(verb, args, { title, said });
    if (!end.ok) {
      quiet.failed(end.reason);
      return false;
    }
    await projectsChanged(undefined, true);
    onClose();
    return true;
  });
  const adding: RepoAdding = {
    owners, names: account ? (names ?? null) : [], onOwner: setOwner,
    onClone: (source, role) => repoJob('project-repo-add', [root, source, role], t('repos.job.clone', { repo: source, name: project.label }), t('repos.job.cloned', { repo: source, name: project.label, folder: `dev/${role}` })),
    onCreate: (repo, role, visibility) => repoJob('project-repo-create', [root, repo, role, visibility], t('repos.job.create', { repo, name: project.label }), t('repos.job.created', { repo, name: project.label, folder: `dev/${role}` })),
    onFolder: (path) => saving('repo', async (quiet) => {
      if (!(await settingCall('project-resource-add', [root, 'repo', path, ''], undefined, quiet))) return false;
      await loadSettings();
      onClose();
      return true;
    }),
  };
  return <RepoAddForm adding={adding} mark={mark('repo')} onClose={onClose} />;
}

// A repo taken off its project, once confirmed: its folder stays on the machine. A job, as adding one: the jobs' bar
// says it was removed, or why not.
export async function removeRepo(root: string, name: string, repo: ProjectRepo): Promise<void> {
  if (!repo.id || !(await confirmed(t('resources.remove.confirm', { ref: repo.role }), t('resources.remove')))) return;
  const shown = repo.label || repo.role;
  const end = await settingJob('project-resource-remove', [root, String(repo.id)], { title: t('repos.job.remove', { repo: shown, name }), said: t('repos.job.removed', { repo: shown, name }) });
  if (end.ok) await loadSettings();
}

function ProjectOverview({ project, form, field, choose, change, markOf, branches, workers, workersOn, accounts }: {
  project: Project; form: Form; field: FieldOf; choose: (name: keyof Form, value: string) => void; change: (values: Partial<Form>) => void;
  markOf: (name: keyof Form) => Saved | undefined; branches: string[]; workers: string[]; workersOn: boolean; accounts: string[];
}) {
  const data = useSettingsData();
  const declared = project.kind === 'declared';
  const root = project.path;
  const workspaces = useSelector(allDomains, (state) => state.workspaces);
  const { saving, savingValue, shown, mark } = useSaving();
  const [pickers] = useLoaded(async () => {
    if (!declared) return null;
    const result = await askSetting<{ ok: boolean } & Pickers>('project-pickers').catch(() => null);
    return result?.ok ? { asana: result.asana ?? [], clients: result.clients ?? [] } : null;
  }, [root, declared]);
  // Asana and Gmail read live with the accounts connected in omac (#1915, packages/conversation/core/projectLookups.ts).
  const lookups: Lookups = {
    asana: (query) => askSetting<Lookup<{ projects: AsanaProject[] }>>('project-asana-search', [root, query]),
    gmail: () => askSetting<Lookup<{ labels: { name: string; suggested: boolean }[] }>>('project-gmail-labels', [root]),
    onAccounts: openAccountsSettings,
  };
  const { options } = useStartOptions(declared ? root : '');
  const { data: metierRows } = useQuery({ ...metiersQuery(root), enabled: declared });
  const metiers = [...new Set([...(options?.metier ?? []).map((one) => one.name), project.bot_metier].filter(Boolean))];
  const models: string[] = [...new Set([...(data?.claude_models ?? []), project.companion_model].filter(Boolean))];
  const ghChoices = accounts.concat(project.gh_user && !accounts.includes(project.gh_user) ? [project.gh_user] : []);
  const suggested = suggestionsOf(project);
  const allProjects = useSelector(settings, (state) => state.projects);
  const repos = projectGroups(allProjects ?? [project]).find((group) => group.project.path === root)?.repos ?? [];
  const companion = useSelector(domains, (state) => state.tasks.find((task) => task.root === root && isOrchestrator(task)) ?? null);
  const companionOff = project.orchestrator === '0' || settingValue(data, 'OMAC_ORCHESTRATOR') === '0';

  const kindKey = (kind: string) => (kind === 'url' ? 'files' : kind === 'gmail' || kind === 'slack' ? 'inbound' : kind);
  const addResource = (kind: string, ref: string, label: string) => saving(`resource:${kindKey(kind)}`, async (quiet) => {
    if (!(await settingCall('project-resource-add', [root, kind, ref, label], undefined, quiet))) return false;
    await loadSettings();
    return true;
  });
  const removeResource = async (kind: string, id: number, shown: string) => {
    if (!(await confirmed(t('resources.remove.confirm', { ref: shown }), t('resources.remove')))) return;
    await saving(`resource:${kindKey(kind)}`, async (quiet) => {
      if (!(await settingCall('project-resource-remove', [root, String(id)], undefined, quiet))) return false;
      await loadSettings();
      return true;
    });
  };
  const apply = async (suggestion: Suggestion) => {
    if (suggestion.kind === 'label') return choose('label', suggestion.ref);
    await addResource(suggestion.kind, suggestion.ref, suggestion.kind === 'asana' ? suggestion.label.replace(/^[\s\p{P}]+/u, '') : '');
  };
  const applyAll = () => saving('suggestions', async () => {
    for (const suggestion of [...suggested].sort((a, b) => Number(a.kind === 'label') - Number(b.kind === 'label'))) await apply(suggestion);
    return true;
  });
  const ignore = () => saving('suggestions', async (quiet) => {
    if (!(await settingCall('project-setting', [root, 'PROJECT_SUGGESTIONS_IGNORED', suggested.map((one) => one.key).join(' ')], undefined, quiet))) return false;
    await loadSettings();
    return true;
  });
  // A field of the Agents section written then read back (#1690): the select shows what the server holds.
  const setKey = (key: string, field: string, value: string) => savingValue(key, value, projectSettingWrite(root, key, field), `${root}\n${key}`);
  const startCompanion = () => saving('companion', async (quiet) => {
    const end = await settingJob('project-companion', [root], { title: t('next.companion.job', { name: project.label }), said: t('next.companion.started', { name: project.label }) });
    if (!end.ok) quiet.failed(end.reason);
    return end.ok;
  });
  const showConnectors = () => document.getElementById('project-connectors')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // The repos are the Repos tab's (#1757): adding one opens it.
  const openAdding = () => go({ tab: 'repos' });
  const resources = resourcesOf(project);
  return (
    <>
      {declared ? <SuggestionsBanner suggestions={suggested} label={project.label} busy={mark('suggestions')?.state === 'busy'} mark={mark('suggestions')} onAdd={(one) => void apply(one)} onAll={() => void applyAll()} onIgnore={() => void ignore()} /> : null}
      {!project.repo && !repos.length ? (
        <NextSteps
          name={project.label} companion={companionOff ? 'disabled' : companion ? 'here' : 'off'} companionMark={mark('companion')}
          onAddRepo={openAdding} onConnectors={showConnectors} onCompanion={() => companion && select(companion.path)} onStartCompanion={() => void startCompanion()}
        />
      ) : null}
      {declared ? (
        <section className="setting-group">
          <h3>{t('resources.title')} <small>{t('resources.title.note')}</small></h3>
          <ResourceCards
            resources={resources.filter((resource) => resource.kind !== 'repo')} pickers={pickers ?? null} lookups={lookups} short={(path) => shortPath(data, path)}
            marks={{ asana: mark('resource:asana'), client: mark('resource:client'), files: mark('resource:files') }}
            onAdd={addResource} onRemove={(resource) => void removeResource(resource.kind, resource.id, resource.label || resource.ref)}
          />
        </section>
      ) : null}
      {declared ? (
        <section className="setting-group">
          <h3>{t('project.section.agents')}</h3>
          <div className="form">
            <Field label={t('project.field.workspace')} hint={t('project.field.workspace.hint')} mark={mark('PROJECT_WORKSPACE')}>
              <select value={shown('PROJECT_WORKSPACE', project.workspace ?? workspaceOfRoot(workspaces, root)) || DEFAULT_WORKSPACE} onChange={(event) => void setKey('PROJECT_WORKSPACE', 'workspace', event.target.value === DEFAULT_WORKSPACE ? '' : event.target.value)}>
                {workspaces.list.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </select>
            </Field>
            <Field label={t('project.field.bot_metier')} hint={[metierBrings(metierRows?.metiers, shown('PROJECT_BOT_METIER', project.bot_metier || '')), t('project.field.bot_metier.hint')].filter(Boolean).join(' · ')} mark={mark('PROJECT_BOT_METIER')}>
              <select value={shown('PROJECT_BOT_METIER', project.bot_metier || '')} onChange={(event) => void setKey('PROJECT_BOT_METIER', 'bot_metier', event.target.value)}>
                <option value="">{t('project.bot_metier.none')}</option>
                {metiers.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
            <Field label={t('project.field.companion_model')} hint={t('project.field.companion_model.hint')} mark={mark('OMAC_ORCHESTRATOR_MODEL')}>
              <select value={shown('OMAC_ORCHESTRATOR_MODEL', project.companion_model || '')} onChange={(event) => void setKey('OMAC_ORCHESTRATOR_MODEL', 'companion_model', event.target.value)}>
                <option value="">{t('project.companion_model.default', { model: settingValue(data, 'OMAC_ORCHESTRATOR_MODEL') || t('project.companion_model.claude') })}</option>
                {models.map((model) => <option key={model} value={model}>{model}</option>)}
              </select>
            </Field>
          </div>
        </section>
      ) : null}
      {declared ? (
        <section className="setting-group" id="project-connectors">
          <h3>{t('project.section.connectors')}<RefreshList queryKey={metiersQuery(root).queryKey} /></h3>
          <p className="hint">{t('project.connectors.note')}</p>
          <ProjectConnectors root={root} changes={changesOf(project.metier_connectors)} highlight={[...(project.repo ? ['code'] : []), project.bot_metier].filter(Boolean)} />
        </section>
      ) : null}
      {project.repo ? (
        <section className="setting-group">
          <h3>{t('project.section.code')} <span className="project-section-note">· {t('project.section.code.note')}</span></h3>
          <div className="form">
            {workersOn ? (
              <Field label={t('project.field.worker')} hint={t('project.field.worker.hint')} mark={markOf('machine')}>
                <select value={form.machine} disabled={markOf('machine')?.state === 'busy'} onChange={(event) => choose('machine', event.target.value)}>
                  <option value="">{t('proof.start.machine_vps')}</option>
                  {[...new Set([...workers, form.machine].filter(Boolean))].map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </Field>
            ) : null}
            <Field label={t('project.field.base')} hint={[t('project.field.base.hint'), originHint(project.base, project.repo_base)].filter(Boolean).join(' · ')} mark={markOf('base')}>
              <Text {...field('base')} list="project-branches" placeholder={project.base_default ? t('project.base.default', { branch: project.base_default }) : t('project.base.placeholder')} />
            </Field>
            <datalist id="project-branches">
              {branches.map((branch) => <option key={branch} value={branch} />)}
            </datalist>
            <Field label={t('project.field.start_mode')} hint={t('project.field.start_mode.hint')} mark={markOf('startMode')}>
              <select value={form.startMode} disabled={markOf('startMode')?.state === 'busy'} onChange={(event) => choose('startMode', event.target.value)}>
                <option value="">{t('project.start_mode.agent')}</option>
                <option value="code">{t('project.start_mode.code')}</option>
                <option value="plan">{t('project.start_mode.plan')}</option>
                <option value="plan-code">{t('project.start_mode.plan-code')}</option>
              </select>
            </Field>
            <Field label={t('project.field.qa_choice')} hint={t('project.field.qa_choice.hint')} mark={markOf('qa')}>
              <select
                value={qaChoice(form.qa, form.qaContract)} disabled={markOf('qa')?.state === 'busy'}
                onChange={(event) => {
                  const picked = event.target.value;
                  change({ qa: picked === 'pr' || picked === 'both' ? '1' : '', qaContract: picked === 'contract' || picked === 'both' ? '1' : '' });
                }}
              >
                {QA_CHOICES.map(([choice, label]) => <option key={choice} value={choice}>{label()}</option>)}
              </select>
            </Field>
          </div>
        </section>
      ) : null}
      <details className="setting-group">
        <summary>{t('project.section.advanced')}</summary>
        <div className="form">
          <Field label={t('project.field.folder')} mark={markOf('folder')}><Text {...field('folder')} placeholder={t('project.placeholder.folder')} /></Field>
          <Field label={t('project.field.claude_dir')} hint={t('project.field.claude_dir.hint')} mark={markOf('claudeDir')}><Text {...field('claudeDir')} placeholder="~/.claude-perso" /></Field>
          <Field label={t('project.field.gh')} hint={t('project.field.gh.hint')} mark={markOf('ghUser')}>
            <select value={form.ghUser} disabled={markOf('ghUser')?.state === 'busy'} onChange={(event) => choose('ghUser', event.target.value)}>
              <option value="">{accounts[0] ? t('project.gh.active_named', { account: accounts[0] }) : t('project.gh.active')}</option>
              {ghChoices.map((account) => <option key={account} value={account}>{account}</option>)}
            </select>
          </Field>
        </div>
      </details>
    </>
  );
}

// A project folder's name under the projects dir (~/Projets/<slug>, #1527): the name in lower case, accents dropped,
// - for what is neither a letter nor a digit.
export const projectSlug = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// The form of a project's page as the server holds it: what a field shows, and what a save is read back against (#1690).
const formOf = (start: Project): Form => ({ label: start.label, folder: start.path, dev: start.dev, url: start.url, docker: start.docker, orchestrator: start.orchestrator || '', ghUser: start.gh_user || '', claudeDir: start.claude_dir || '', qa: start.pr_qa || '', qaText: start.pr_qa_text || '', loopQa: start.loop_qa || '', qaContract: start.qa_contract || '', startEnv: start.start_env || '', startMode: start.start_mode || '', test: start.test || '', worktreeSetup: start.worktree_setup || '', machine: start.worker || '', base: start.base });

// A field of the page saved when the project read back holds it: the question's text is kept as typed (its suggestion
// saved as none), a text compared trimmed.
export const formKept = (asked: Record<string, string>, read: Record<string, string>, key: string) => key === 'qaText' || String(asked[key] ?? '').trim() === String(read[key] ?? '').trim();

export function ProjectDetail({ project, isNew }: { project: Project | null; isNew: boolean }) {
  const data = useSettingsData();
  const start = project ?? BLANK;
  const newWorkspaces = useSelector(allDomains, (state) => state.workspaces);
  const [workspace, setWorkspace] = useState(currentWorkspace);
  const [form, setForm] = useState({ ...formOf(start), slug: '' });
  const [qaSuggestion, setQaSuggestion] = useState('');
  const [branches, setBranches] = useState<string[]>([]);
  const asked = useShown().tab;
  const folderOnly = !isNew && !start.repo;
  const sections = projectSections(folderOnly);
  const current = sectionAsked(asked, folderOnly);
  // The section the address names, scrolled to: an old /project/LABEL?tab=…, a button of the cockpit, the summary.
  useEffect(() => {
    if (isNew || !asked) return;
    document.getElementById(sectionAnchor(asked, environmentPartAsked.current, folderOnly))?.scrollIntoView({ block: 'start' });
    environmentPartAsked.current = '';
  }, [asked, isNew, folderOnly, project?.loading]);
  const [saved, setSaved] = useState(form);
  const { saving, mark } = useSaving();
  // A field's mark: what its last save did, else changed and not saved yet.
  const markOf = (name: keyof typeof form): Saved | undefined => mark(name) ?? (!isNew && form[name] !== saved[name] ? { state: 'dirty' } : undefined);
  useEffect(() => {
    let alive = true;
    void settingCall('prompts').then((listed) => {
      try {
        const found = JSON.parse(listed?.output || '[]').find((prompt: { id: string }) => prompt.id === 'pr-qa');
        if (alive && found) setQaSuggestion(String(found.current).trim());
      } catch {}
    });
    return () => {
      alive = false;
    };
  }, []);
  const field = (name: keyof typeof form) => ({ value: form[name], set: (value: string) => setForm({ ...form, [name]: value }), commit: () => void autosave(form, name) });
  const choose = (name: keyof typeof form, value: string) => {
    const next = { ...form, [name]: value };
    setForm(next);
    void autosave(next, name);
  };
  const change = (values: Partial<typeof form>) => {
    const next = { ...form, ...values };
    setForm(next);
    void autosave(next, Object.keys(values)[0] as keyof typeof form);
  };
  useEffect(() => {
    if (isNew) return;
    let alive = true;
    void askSetting('project-branches', [start.path])
      .then((result) => alive && result.ok && setBranches(String(result.output).split('\n').filter(Boolean)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [start.path, isNew]);
  const workersOn = settingValue(data, 'OMAC_WORKERS') === 'on';
  const [workers] = useLoaded(async () => (workersOn ? tsvRows((await settingCall('share-devices'))?.output).filter((row) => row[3] === 'worker').map((row) => row[0]) : []), [workersOn]);
  if (project && project.loading) return <SettingsLoading title={project.label} />;
  const accounts = githubAccounts(data?.prefs);
  const ghChoices = accounts.concat(start.gh_user && !accounts.includes(start.gh_user) ? [start.gh_user] : []);
  const startEnvs = [...new Set(['local', ...String(start.envs || '').split(',').filter(Boolean), form.startEnv].filter((env) => env && env !== NO_ENV))];
  const projectsDir = String(data?.prefs?.projects_dir || '');
  const slug = (values: typeof form) => projectSlug(values.slug.trim() || values.label);
  const newFolder = (values: typeof form) => (projectsDir && slug(values) ? `${projectsDir.replace(/\/+$/, '')}/${slug(values)}` : '');
  const folderOf = (values: typeof form) => values.folder.trim() || (isNew ? newFolder(values) : '');
  const saveArgs = (values: typeof form) => [start.file, values.label.trim(), folderOf(values), values.dev.trim(), values.url.trim(), values.docker, values.base.trim(), values.orchestrator, values.ghUser, values.claudeDir.trim(), values.qa, qaTextToSave(values.qaText, qaSuggestion), values.loopQa, values.qaContract, values.startEnv, values.startMode, values.test.trim(), values.worktreeSetup.trim(), values.machine];
  // A new project is a job (#1663): in the jobs' bar, then its page, on what comes next; its failure stays under Add.
  const create = () => saving('create', async (quiet) => {
    const name = form.label.trim() || slug(form);
    const folder = folderOf(form);
    const end = await settingJob('project-save', saveArgs(form), { title: t('project.create.job', { name }), said: t('project.create.done', { name, folder: shortPath(data, folder) }) });
    if (!end.ok) {
      quiet.failed(end.reason);
      return false;
    }
    await projectsChanged(undefined, true);
    const made = settings.get().projects?.find((known) => known.path === folder || known.label === name);
    if (made && workspace !== DEFAULT_WORKSPACE) {
      if (!(await settingCall('project-setting', [made.path, 'PROJECT_WORKSPACE', workspace], undefined, quiet))) return false;
      await loadSettings();
    }
    if (made) openProject(made.label);
    return true;
  });
  // Saved once the project read back holds the value (#1690); else the field shows what the server kept, and why.
  const autosave = async (values: typeof form, key: keyof typeof form) => {
    if (isNew || JSON.stringify(values) === JSON.stringify(saved)) return;
    let read: Project | undefined;
    const done = await saving(key, async (quiet) => {
      if (!(await settingCall('project-save', saveArgs(values), undefined, quiet))) return false;
      await loadSettings();
      const folder = folderOf(values) || start.path;
      read = settings.get().projects?.find((known) => known.kind === start.kind && (known.path === folder || known.path === start.path));
      if (!read || formKept(values, formOf(read), key)) return true;
      quiet.failed(t('save.not_saved', { reason: t('save.kept', { value: String(formOf(read)[key as keyof Form] || t('save.empty')) }) }));
      return false;
    });
    const held = read ? { ...values, ...formOf(read), qaText: values.qaText } : null;
    if (!done) {
      setForm((now) => ({ ...now, [key]: (held ?? saved)[key] }));
      if (held) setSaved(held);
      return;
    }
    setSaved(held ?? values);
    const renamed = settings.get().projects?.find((known) => known.label === values.label.trim());
    if (renamed && renamed.label !== start.label) go({ item: homeItem(renamed.label), tab: asked }, 'replace');
  };
  const environmentFields = (
    <>
      <Field label={t('project.field.dev')} hint={[start.envs ? t('project.field.dev.scripts', { scripts: start.envs.split(',').map((e: string) => `dev:${e}`).join(', ') }) : '', originHint(start.dev, start.repo_dev)].filter(Boolean).join(' · ')} mark={isNew ? undefined : markOf('dev')}>
        <Text {...field('dev')} placeholder={start.repo_dev || t('project.field.dev.default')} />
      </Field>
      <Field label={t('project.field.url')} hint={[t('project.field.url.hint'), originHint(start.url, start.repo_url)].filter(Boolean).join(' · ')} mark={isNew ? undefined : markOf('url')}>
        <Text {...field('url')} placeholder={start.repo_url || '/'} />
      </Field>
      <Field label="Docker" hint={[t('project.field.docker.hint'), originHint(start.docker, start.repo_docker)].filter(Boolean).join(' · ')} mark={isNew ? undefined : markOf('docker')}>
        <select value={form.docker} onChange={(event) => choose('docker', event.target.value)}>
          <option value="">{start.compose ? t('project.docker.auto_compose', { compose: start.compose }) : t('project.docker.auto')}</option>
          <option value="1">{t('setting.on')}</option>
          <option value="0">{t('setting.off')}</option>
        </select>
      </Field>
    </>
  );
  const workflowFields = (
    <>
      <Field label={t('project.field.start_env')} hint={t('project.field.start_env.hint')} mark={isNew ? undefined : markOf('startEnv')}>
        <select value={form.startEnv} onChange={(event) => choose('startEnv', event.target.value)}>
          <option value="">{t('project.start_env.last')}</option>
          {startEnvs.map((env) => (
            <option key={env} value={env}>{env === 'local' ? 'local' : `dev:${env}`}</option>
          ))}
          <option value={NO_ENV}>{t('proof.start.environment_none')}</option>
        </select>
      </Field>
      {isNew ? (
      <Field label={t('project.field.start_mode')} hint={t('project.field.start_mode.hint')}>
        <select value={form.startMode} onChange={(event) => choose('startMode', event.target.value)}>
          <option value="">{t('project.start_mode.agent')}</option>
          <option value="code">{t('project.start_mode.code')}</option>
          <option value="plan">{t('project.start_mode.plan')}</option>
          <option value="plan-code">{t('project.start_mode.plan-code')}</option>
        </select>
      </Field>
      ) : null}
      {isNew && workersOn ? (
        <Field label={t('project.field.worker')} hint={t('project.field.worker.hint')}>
          <select value={form.machine} onChange={(event) => choose('machine', event.target.value)}>
            <option value="">{t('proof.start.machine_vps')}</option>
            {[...new Set([...(workers ?? []), form.machine].filter(Boolean))].map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label={t('project.field.test')} hint={t('project.field.test.hint')} mark={isNew ? undefined : markOf('test')}>
        <Text {...field('test')} placeholder={start.test_detected || 'pnpm test'} />
        {!form.test.trim() && start.test_detected ? (
          <p className="none">
            {t('project.test.detected', { command: start.test_detected })}{' '}
            <button type="button" onClick={() => choose('test', start.test_detected)}>{t('project.test.use')}</button>
          </p>
        ) : null}
      </Field>
      <Field label={t('project.field.worktree_setup')} hint={t('project.field.worktree_setup.hint')} mark={isNew ? undefined : markOf('worktreeSetup')}>
        <Text {...field('worktreeSetup')} placeholder="pnpm --filter webapp exec tsr generate" />
      </Field>
    </>
  );
  const qaFields = (
    <>
      <CheckRow checked={form.qa === '1'} onChange={(on) => choose('qa', on ? '1' : '')} label={t('project.field.pr_qa')} hint={t('project.field.pr_qa.hint')} />
      <SaveMark mark={markOf('qa')} className="check-mark" />
      {form.qa === '1' ? (
        <Field label={t('project.field.pr_qa_text')} hint={t('project.field.pr_qa_text.hint')} mark={isNew ? undefined : markOf('qaText')}>
          <textarea
            rows={4}
            spellCheck={false}
            value={form.qaText || qaSuggestion}
            onChange={(event) => setForm({ ...form, qaText: event.target.value })}
            onBlur={() => void autosave(form, 'qaText')}
          />
          <button disabled={!form.qaText} onClick={() => choose('qaText', '')}>
            {t('project.pr_qa.reset')}
          </button>
        </Field>
      ) : null}
      <CheckRow checked={form.loopQa === '1'} onChange={(on) => choose('loopQa', on ? '1' : '')} label={t('project.field.loop_qa')} hint={t('project.field.loop_qa.hint')} />
      <SaveMark mark={markOf('loopQa')} className="check-mark" />
      <CheckRow checked={form.qaContract === '1'} onChange={(on) => choose('qaContract', on ? '1' : '')} label={t('project.field.qa_contract')} hint={t('project.field.qa_contract.hint')} />
      <SaveMark mark={markOf('qaContract')} className="check-mark" />
    </>
  );
  if (isNew) {
    return (
      <>
        <ItemHead onBack={backToProjects} project="new" title={t('settings.new_project')} line={t('project.new.line')} />
        <div className="actions">
          <Button tone="primary" disabled={mark('create')?.state === 'busy'} onClick={() => void create()}>
            {mark('create')?.state === 'busy' ? t('project.creating') : t('project.add')}
          </Button>
          <SaveMark mark={mark('create')} saved={t('project.created')} />
        </div>
        <div className="project-body new">
          <div className="scroll settings-page">
            <div className="settings-content project-content">
              <section className="setting-group">
                <div className="form">
                  <Field label={t('project.field.name')}><Text {...field('label')} placeholder={t('project.placeholder.name')} /></Field>
                  {newWorkspaces.list.length > 1 ? (
                    <Field label={t('project.field.workspace')} hint={t('project.field.workspace.hint')}>
                      <select value={workspace} onChange={(event) => setWorkspace(event.target.value)}>
                        {newWorkspaces.list.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                      </select>
                    </Field>
                  ) : null}
                  <Field label={t('project.field.slug')} hint={t('project.field.slug.hint')}><Text {...field('slug')} placeholder={slug(form) || 'mon-projet'} /></Field>
                  <Field label={t('project.field.folder')} hint={isNew ? t('project.field.folder.hint') : ''}><Text {...field('folder')} placeholder={newFolder(form) || t('project.placeholder.folder')} /></Field>
                  {folderOnly ? null : (
                  <>
                  <Field label={t('project.field.base')} hint={[t('project.field.base.hint'), originHint(start.base, start.repo_base)].filter(Boolean).join(' · ')}>
                    <Text {...field('base')} list="project-branches" placeholder={start.base_default ? t('project.base.default', { branch: start.base_default }) : t('project.base.placeholder')} />
                  </Field>
                  <datalist id="project-branches">
                    {branches.map((branch) => (
                      <option key={branch} value={branch} />
                    ))}
                  </datalist>
                  <Field label={t('project.field.gh')} hint={t('project.field.gh.hint')}>
                    <select value={form.ghUser} onChange={(event) => choose('ghUser', event.target.value)}>
                      <option value="">{accounts[0] ? t('project.gh.active_named', { account: accounts[0] }) : t('project.gh.active')}</option>
                      {ghChoices.map((account) => (
                        <option key={account} value={account}>
                          {account}
                        </option>
                      ))}
                    </select>
                  </Field>
                  </>
                  )}
                  <Field label={t('project.field.claude_dir')} hint={t('project.field.claude_dir.hint')}><Text {...field('claudeDir')} placeholder="~/.claude-perso" /></Field>
                  {environmentFields}
                  {workflowFields}
                  {qaFields}
                </div>
              </section>
            </div>
          </div>
        </div>
      </>
    );
  }
  const openSection = (name: ProjectSection) => go({ tab: name }, 'replace');
  // One section at a time (#1757): the tab's line of tools switches between them, the section shows under it.
  const section = (name: ProjectSection, body: ReactNode) => (sections.includes(name) && current === name ? (
    <section className="project-section" id={sectionId(name)} aria-label={SECTION_TITLES[name]()}>
      {body}
    </section>
  ) : null);
  const repos = projectGroups(settings.get().projects ?? [start]).find((group) => group.project.path === start.path)?.repos ?? [];
  // The settings of a project in its home page (#1752, #1757 after the mockup): its sections in the tab's tools, then
  // the one chosen as rows, a label, its value and its action.
  return (
    <div className="project-settings project-body settings-content">
      <TabTools>
        {sections.length > 1 ? (
          <TabSeg label={t('project.tabs')} value={current} onChange={openSection} options={sections.map((name) => ({ value: name, label: SECTION_TITLES[name]() }))} />
        ) : null}
        <span className="pt-fill" />
        <WorkflowsButton root={start.path} />
      </TabTools>
      {section('project', (
        <>
          <section className="setting-group">
            <h3>{t('project.section.project')}</h3>
            <NameRow name={start.label} folder={start.path} mark={markOf('label')} onRename={(label) => choose('label', label)} />
            <IconRow name={start.label} onPick={(icon) => void pickProjectIcon(start.path, start.label, icon)} />
            <SettingRow label={t('project.field.folder')} value={<code>{shortPath(data, start.path)}</code>} />
            {start.repo ? null : (
              <SettingRow label={t('repos.title')} value={repos.length ? repos.map((repo) => repo.github || repo.role).join(', ') : t('repos.none_short')} empty={!repos.length}
                action={<Button tone="ghost" className="pt-sm" onClick={() => go({ tab: 'repos' })}>{t('project.repos.manage')}<Glyph name="forward" /></Button>} />
            )}
          </section>
          <ProjectOverview
            project={start} form={form} field={field} choose={choose} change={change} markOf={markOf} branches={branches} workers={workers ?? []} workersOn={workersOn} accounts={accounts}
          />
          {start.file ? (
            <section className="setting-group danger-group">
              <h3>{t('project.danger')}</h3>
              <div className="danger-zone">
              <p>{start.kind === 'declared' ? t('project.remove.declared') : t('project.remove.note', { file: start.file })}</p>
              <Button
                tone="danger" disabled={mark('remove')?.state === 'busy'}
                onClick={async () => {
                  if (!(await confirmed(t('project.remove.confirm', { file: start.file }), t('project.remove'), start.kind === 'declared' ? t('project.remove.declared') : ''))) return;
                  const removed = await saving('remove', async (quiet) => !!(await settingCall('project-remove', [start.file], undefined, quiet)));
                  if (!removed) return;
                  toast(t('project.removed', { file: start.file }));
                  openProjects();
                  void projectsChanged();
                }}
              >
                {mark('remove')?.state === 'busy' ? t('project.removing') : t('project.remove')}
              </Button>
              <SaveMark mark={mark('remove')?.state === 'failed' ? mark('remove') : undefined} />
              </div>
            </section>
          ) : null}
        </>
      ))}
      {section('environment', (
        <>
          <section className="setting-group" id={sectionId('environment', 'proof')}>
            <h3>{t('envproof.title')}</h3>
            <p className="hint">{t('envproof.lead')}</p>
            <EnvironmentProofPanel root={start.path} />
          </section>
          <section className="setting-group" id={sectionId('environment', 'config')}>
            <h3>{t('project.part.config')}</h3>
            <div className="form">{environmentFields}</div>
          </section>
          <section className="setting-group" id={sectionId('environment', 'files')}>
            <h3>{t('project.part.files')}</h3>
            <EnvPanel project={start} />
          </section>
          <section className="setting-group" id={sectionId('environment', 'description')}>
            <h3>{t('project.part.description')}</h3>
            <ProjectEnvironmentPanel root={start.path} />
          </section>
        </>
      ))}
      {section('workflow', <section className="setting-group"><div className="form">{workflowFields}</div></section>)}
      {section('qa', (
        <>
          <section className="setting-group"><div className="form">{qaFields}</div></section>
          <TestAccountPanel project={start} />
        </>
      ))}
      {section('recaps', <RecapList root={start.path} asked={recapAsked.current} />)}
      {section('share', <SharePanel project={start} />)}
      {section('lessons', <LessonsPanel root={start.path} />)}
    </div>
  );
}

// The GitHub accounts a repo can come from, once ENABLED (the form that needs them is open): PROJECT's account first.
function useOwners(enabled = true, project = '') {
  const [owners, setOwners] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled || owners) return;
    let alive = true;
    void settingCall('project-owners', project ? [project] : []).then((result) => alive && setOwners(result ? String(result.output).split('\n').filter(Boolean) : []));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return owners;
}

export function CloneDetail() {
  const data = useSettingsData();
  const owners = useOwners();
  const [owner, setOwner] = useState('');
  const [filter, setFilter] = useState('');
  const [names, setNames] = useState<string[] | null>(null);
  const [repo, setRepo] = useState('');
  const { saving, mark } = useSaving();
  const cloning = mark('clone')?.state === 'busy';
  const current = owner || owners?.[0] || '';
  useEffect(() => {
    if (!current) return;
    let alive = true;
    setNames(null);
    void settingCall('project-repos', [current]).then((result) => alive && setNames(result ? String(result.output).split('\n').filter(Boolean) : []));
    return () => {
      alive = false;
    };
  }, [current]);
  const folder = shortPath(data, data?.prefs?.projects_dir ?? '');
  const shown = (names ?? []).filter((name) => name.toLowerCase().includes(filter.trim().toLowerCase()));
  // The repository picked, or the only one the filter leaves; none once the filter hides the one picked.
  const chosen = shown.includes(repo) ? repo : shown.length === 1 ? shown[0] : '';
  const move = (step: number) => {
    if (!shown.length) return;
    const at = shown.indexOf(chosen);
    setRepo(shown[Math.min(shown.length - 1, Math.max(0, at < 0 ? 0 : at + step))]);
  };
  const clone = () => saving('clone', async (quiet) => {
    const full = `${current}/${chosen}`;
    const end = await settingJob('project-clone', [full], { title: t('clone.job', { repo: full }), said: t('clone.cloned', { repo: full }) });
    if (!end.ok) {
      quiet.failed(end.reason);
      return false;
    }
    void projectsChanged(end.output.split('\n').filter(Boolean).pop());
    return true;
  });
  return (
    <>
      <ItemHead onBack={backToProjects} project="dim" title={t('clone.title')} line={folder ? t('clone.into', { folder }) : t('clone.into_default')} />
      <div className="actions">
        <Button tone="primary" disabled={!chosen || cloning} onClick={() => void clone()}>
          {cloning ? t('clone.cloning') : t('clone.clone')}
        </Button>
        <SaveMark mark={mark('clone')} saved={t('clone.cloned', { repo: `${current}/${chosen}` })} />
      </div>
      <div className="scroll">
        <div className="form">
          <Field label={t('clone.account')}>
            <select value={current} onChange={(event) => setOwner(event.target.value)}>
              {owners === null ? <option>{t('loader.options')}</option> : owners.length ? owners.map((name) => <option key={name} value={name}>{name}</option>) : <option>{t('clone.sign_in')}</option>}
            </select>
          </Field>
          <Field label={t('clone.repository')} hint={t('clone.hint')}>
            <div className="stack">
              <input
                autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={t('clone.filter')} value={filter}
                role="combobox" aria-expanded="true" aria-controls="clone-repos" aria-activedescendant={chosen ? `repo-${chosen}` : undefined}
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    move(event.key === 'ArrowDown' ? 1 : -1);
                  } else if (event.key === 'Enter' && chosen && !cloning) void clone();
                }}
              />
              <div className="repo-list" id="clone-repos" role="listbox" aria-label={t('clone.repository')}>
                {names === null ? <p className="repo-note">{t('loader.options')}</p> : shown.length ? shown.map((name) => (
                  <button key={name} id={`repo-${name}`} type="button" role="option" aria-selected={chosen === name} tabIndex={-1} onClick={() => setRepo(name)}>
                    <span className="repo-name">{name}</span>
                    {chosen === name ? <Glyph name="check" /> : null}
                  </button>
                )) : <p className="repo-note">{t('clone.none')}</p>}
              </div>
            </div>
          </Field>
        </div>
      </div>
    </>
  );
}

export async function startBootstrap(root: string, number: string) {
  const out = await act('start-options', [root, number]);
  if (out === null) return;
  const picked: Record<string, string> = {};
  for (const line of out.split('\n')) {
    const [kind, value, , selected] = line.split('\t');
    if (!['env', 'agent', 'base'].includes(kind) && !kind.startsWith('mode:')) continue;
    if (!picked[kind] || selected === '1') picked[kind] = value;
  }
  const agent = picked.agent || '';
  const done = await act('start', [root, number, picked.env || '-', agent || '-', picked.base || '-', picked[`mode:${agent}`] || '-', '-', '-']);
  return done !== null;
}

export function CreateDetail() {
  const data = useSettingsData();
  const owners = useOwners();
  const [owner, setOwner] = useState('');
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState('private');
  const [brief, setBrief] = useState('');
  const { saving, mark } = useSaving();
  const creating = mark('create')?.state === 'busy';
  const current = owner || owners?.[0] || '';
  const folder = shortPath(data, data?.prefs?.projects_dir ?? '');
  const ready = !!current && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name.trim()) && !!owners?.length;
  const create = () => saving('create', async (quiet) => {
    const repo = `${current}/${name.trim()}`;
    const end = await settingJob('project-create', [current, name.trim(), visibility], { title: t('create.job', { repo }), said: t('create.done', { repo }), text: brief });
    if (!end.ok) {
      quiet.failed(end.reason);
      return false;
    }
    const [root, number] = end.output.split('\n').filter(Boolean).slice(-2);
    toast(t('create.created', { repo, number }));
    await projectsChanged(root);
    await startBootstrap(root, number);
    return true;
  });
  return (
    <>
      <ItemHead onBack={backToProjects} project="dim" title={t('create.title')} line={folder ? t('create.into', { folder }) : t('create.into_default')} />
      <div className="actions">
        <Button tone="primary" disabled={!ready || creating} onClick={() => void create()}>
          {creating ? t('create.creating') : t('create.create')}
        </Button>
        <SaveMark mark={mark('create')} saved={t('create.done', { repo: `${current}/${name.trim()}` })} />
      </div>
      <div className="scroll">
        <div className="form">
          <Field label={t('clone.account')}>
            <select value={current} onChange={(event) => setOwner(event.target.value)}>
              {owners === null ? <option>{t('loader.options')}</option> : owners.length ? owners.map((known) => <option key={known} value={known}>{known}</option>) : <option value="">{t('clone.sign_in')}</option>}
            </select>
          </Field>
          <Field label={t('create.name')}><Text value={name} set={setName} placeholder={t('create.name_placeholder')} /></Field>
          <Field label={t('create.visibility')}>
            <select value={visibility} onChange={(event) => setVisibility(event.target.value)}>
              <option value="private">{t('create.private')}</option>
              <option value="public">{t('create.public')}</option>
            </select>
          </Field>
          <Field label={t('create.brief')} hint={t('create.hint')}>
            <textarea rows={10} placeholder={t('create.brief_placeholder')} value={brief} onChange={(event) => setBrief(event.target.value)} />
          </Field>
        </div>
      </div>
    </>
  );
}

// The page of the projects, at /project: the view's bar (its name, then add one: new, clone, create on GitHub), then each
// project OMAC knows by its name over its folder; a card opens its page.
export function ProjectsList() {
  const wide = useWide();
  return wide ? <ProjectsCards /> : <ProjectsTower />;
}

// A phone: the projects as the Agents view draws its agents (AgentsTower.css), the large title, how many and how many wait
// on you, then grouped as its agents are: Waiting on you, At work, and the idle ones folded under them; a row each (the
// rail's order, opened last first): its tile, its name and what goes on in it, opening the project's home.
function ProjectsTower() {
  const { tiles, others, cards } = useRailProjects('');
  const projects = [...tiles, ...others];
  const waiting = projects.filter((one) => one.waiting);
  const working = projects.filter((one) => !one.waiting && (cards[one.name]?.total || one.status === 'accent'));
  const idle = projects.filter((one) => !waiting.includes(one) && !working.includes(one));
  const row = (one: (typeof projects)[number]) => {
    const total = cards[one.name]?.total ?? 0;
    const line = one.waiting ? tn('rail.project.waiting', one.waiting) : total ? t('rail.card.running', { n: total }) : t('rail.card.none');
    return (
      <ListRow key={one.name} id={one.name} title={one.name} meta={line} waits={!!one.waiting} onOpen={() => openProject(one.name)}
        lead={<ProjectIcon name={one.name} tile size={30} status={one.status} />} />
    );
  };
  const groups = [
    { id: 'wait', name: t('tower.group.wait'), rows: waiting },
    { id: 'work', name: t('tower.group.work'), rows: working },
  ].filter((group) => group.rows.length);
  return (
    <div className="tower-frame">
      <div className="tower">
        <header className="view-bar tower-bar">
          <h1>{t('side.projects')}</h1>
          <span className="tower-sum"><b>{projects.length}</b> {tn('projects.word', projects.length)} · <b className="w">{waiting.length}</b> {waiting.length === 1 ? t('tower.waiting_one') : t('tower.waiting_other')}</span>
          <Button tone="ghost" className="projects-add" aria-label={t('settings.new_project')} title={t('settings.new_project')} onClick={() => openProjects('newproject')}><Glyph name="plus" /></Button>
        </header>
        <aside className="ld-list tower-list" aria-label={t('side.projects')}>
          {groups.map((group) => (
            <div key={group.id} className="ld-group">
              <ListLabel label={group.name} count={group.rows.length} />
              {group.rows.map(row)}
            </div>
          ))}
          {projects.length ? null : <p className="tower-none">{t('settings.projects.empty')}</p>}
          {idle.length ? (
            <details className="tower-idle ld-group" open={!groups.length || undefined}>
              <summary><Glyph name="chevron" /><ListLabel label={t('projects.idle')} count={idle.length} /></summary>
              <div>{idle.map(row)}</div>
            </details>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function ProjectsCards() {
  const projects = useSelector(settings, (state) => state.projects);
  const data = useSettingsData();
  const item = useShown().item;
  const { tiles, others } = useRailProjects('');
  const going = new Map([...tiles, ...others].map((one) => [one.name, one]));
  useEffect(() => void loadSettings(), []);
  return (
    <div className="projects-home">
      <header className="view-bar ld-bar">
        <h1>{t('side.projects')}</h1>
        <div className="view-bar-end view-actions">
          {(['newproject', 'clone', 'create'] as const).map((kind) => (
            <Button key={kind} tone={kind === 'newproject' ? 'primary' : undefined} aria-pressed={item?.kind === kind} onClick={() => openProjects(kind)}>
              {kind === 'newproject' ? <Glyph name="plus" /> : null}
              {kind === 'newproject' ? t('settings.new_project') : kind === 'clone' ? t('clone.title') : t('create.title')}
            </Button>
          ))}
        </div>
      </header>
      <div className="projects-body">
        {!projects ? (
          <Skeleton label={t('loader.projects')} rows={3} />
        ) : projects.length ? (
          <div className="cards">
            {projectGroups(projects).map(({ project, repos, loneRepo }) => (
              <div key={project.path} className="project-line">
                <PlainCard kind="project" hint={[project.label, going.has(project.label) ? projectGoesOn(going.get(project.label)!) : ''].filter(Boolean).join(' · ')} id={project.path} title={project.label} note={shortPath(data, project.path)} chips={groupChips(project, repos.length, loneRepo)} onPick={() => openProject(project.label)} />
                <ProjectIcon name={project.label} tile status={going.get(project.label)?.status} />
                <HomePin name={project.label} />
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon="folder" text={t('settings.projects.empty')} action={<Button tone="primary" onClick={() => openProjects('newproject')}><Glyph name="plus" />{t('settings.new_project')}</Button>} />
        )}
      </div>
    </div>
  );
}
