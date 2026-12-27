import { useEffect, useRef, useState } from 'react';
import { toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { parsePool } from './claudeAccountList.ts';
import { allDomains, showWorkspace, workspacePick } from './data.ts';
import { EXTENSION } from './extend.tsx';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { loadMachines, machines } from './Machines.tsx';
import { projectSettingWrite, settingCall } from './settings.ts';
import { Toggle } from './Lines.tsx';
import { Field as RgField, Row, SectionHead, Select, pulseSaved } from './SettingsRows.tsx';
import { githubAccounts, useSettingsData } from './SettingsParts.tsx';
import { useSelector } from './store.ts';
import { avatarStyle } from './WorkspacePicker.tsx';
import { DEFAULT_WORKSPACE, shownWorkspace, workspaceInitial, workspaceOfRoot, type WorkspaceInfo } from './workspace.ts';
import './WorkspaceSettings.css';

// Settings › Workspaces and projects › Workspaces (#1679, #1765): each workspace a card that unfolds (the first open), its
// rows in the settings' one form: its name and colour, the defaults its projects take when they set none (their Claude
// account, GitHub account, machine), whether it reaches the phone, its projects, then what the product adds
// (EXTENSION.workspaceSections: its metiers' connectors, #1684). « New workspace » opens its form above them.
// What changes goes to the Core at once (workspace-save, project-setting PROJECT_WORKSPACE); the state brings it back.

const COLORS = Array.from({ length: 15 }, (_, slot) => slot);
async function save(input: Record<string, unknown>, said?: string) {
  const answer = await settingCall('workspace-save', [JSON.stringify(input)]);
  if (answer && said) toast(said);
  return answer;
}

// What of INPUT the workspace SAVED, as the Core answers it, does not hold: '' when it holds all of it (#1690).
export function workspaceMissing(input: { name?: string; color?: number; phone?: boolean; settings?: Record<string, string> }, saved: WorkspaceInfo): string {
  if (input.name !== undefined && input.name !== saved.name) return saved.name;
  if (input.color !== undefined && input.color !== saved.color) return String(saved.color);
  if (input.phone !== undefined && input.phone !== saved.phone) return saved.phone ? t('setting.on') : t('setting.off');
  for (const [key, value] of Object.entries(input.settings ?? {})) if ((saved.settings[key] ?? '') !== value) return saved.settings[key] || t('save.empty');
  return '';
}

function WorkspacePanel({ workspace, projects, others, ghAccounts, open, onOpen, shown: current, claudeDirs, machineNames }: {
  workspace: WorkspaceInfo; projects: { root: string; name: string }[]; others: { root: string; name: string }[]; ghAccounts: string[];
  open: boolean; onOpen: () => void; shown: boolean; claudeDirs: string[]; machineNames: string[];
}) {
  const id = workspace.id;
  // The workspace as the Core answered its last save, until the state brings it (#1690): the page shows what is saved.
  const [answered, setAnswered] = useState<WorkspaceInfo | null>(null);
  useEffect(() => setAnswered(null), [workspace]);
  const shown = answered ?? workspace;
  const [moving, setMoving] = useState(false);
  const write = async (input: { name?: string; color?: number; phone?: boolean; settings?: Record<string, string> }) => {
    const answer = await settingCall('workspace-save', [JSON.stringify({ id, ...input })]);
    const saved = answer?.workspace as WorkspaceInfo | undefined;
    if (!saved) return false;
    setAnswered(saved);
    const missing = workspaceMissing(input, saved);
    if (missing) toast(t('save.not_saved', { reason: t('save.kept', { value: missing }) }), true);
    else pulseSaved();
    return !missing;
  };
  const setDefault = (key: string, value: string) => write({ settings: { [key]: value } });
  const move = async (root: string) => {
    const { write: put } = projectSettingWrite(root, 'PROJECT_WORKSPACE', 'workspace');
    const failed = await put(id === DEFAULT_WORKSPACE ? '' : id);
    if (failed) toast(failed, true);
    else pulseSaved();
    setMoving(false);
  };
  const pick = (key: string, label: string, hint: string | undefined, choices: string[], fallback: string) => {
    const value = shown.settings[key] ?? '';
    const all = value && !choices.includes(value) ? [...choices, value] : choices;
    return (
      <Row label={label} hint={hint} modified={!!value} reset={() => void setDefault(key, '')} resetTo={fallback}>
        <Select value={value} label={label} options={[['', `${t('rg.default')}${fallback}`], ...all.map((choice): [string, string] => [choice, choice])]}
          shown={value || <><span className="rg-def">{t('rg.default')}</span>{fallback}</>} onPick={(next) => void setDefault(key, next)} />
      </Row>
    );
  };
  const sub = tn('rg.ws.projects', projects.length);
  return (
    <div className={`rg-wsc${open ? ' open' : ''}`} data-workspace={id}>
      <button type="button" className="rg-wsh" aria-expanded={open} onClick={onOpen}>
        <span className="rg-wsa" style={avatarStyle({ color: shown.color })}>{workspaceInitial(shown.name)}</span>
        <span className="rg-l"><b>{shown.name}</b><span>{sub}</span></span>
        {current ? <span className="chip">{t('rg.ws.shown')}</span> : null}
        <Glyph name="chevron" />
      </button>
      {open ? (
        <div className="rg-card">
          <Row label={t('workspace.name')}>
            <RgField value={shown.name} placeholder={workspace.name} width={220} label={t('workspace.name')} onCommit={async (name) => !!name && write({ name })} />
          </Row>
          <Row label={t('workspace.color')}>
            <div className="rg-sws" role="radiogroup" aria-label={t('workspace.color')}>
              {COLORS.map((slot) => (
                <button key={slot} type="button" role="radio" aria-checked={slot === shown.color} aria-label={t('workspace.color_slot', { n: slot + 1 })} className={slot === shown.color ? 'on' : undefined} style={avatarStyle({ color: slot })} onClick={() => void write({ color: slot })} />
              ))}
            </div>
          </Row>
          {pick('PROJECT_CLAUDE_CONFIG_DIR', t('workspace.claude_dir'), t('rg.ws.claude.hint'), claudeDirs, t('rg.ws.omac_m'))}
          {pick('PROJECT_GH_USER', t('workspace.gh_user'), undefined, ghAccounts, t('rg.ws.omac_m'))}
          {pick('PROJECT_WORKER', t('workspace.worker'), t('rg.ws.worker.hint'), machineNames, t('rg.ws.omac_f'))}
          <Row label={t('workspace.phone')}>
            <Toggle on={shown.phone} label={t('workspace.phone')} onChange={(on) => void write({ phone: on })} />
          </Row>
          {shown.settings.PROJECT_AGENT_POOL ? (
            <Row label={t('workspace.pool')} hint={t('workspace.pool.hint')} modified reset={() => void setDefault('PROJECT_AGENT_POOL', '')} resetTo={t('rg.ws.omac_m')}>
              <span className="rg-meta mono">{shown.settings.PROJECT_AGENT_POOL.split('\n').filter(Boolean).length}</span>
            </Row>
          ) : null}
          <Row label={t('workspace.projects')} stack>
            <div className="rg-chips">
              {projects.length ? projects.map((project) => <span key={project.root} className="chip">{project.name}</span>) : <span className="dim">{t('workspace.projects.none')}</span>}
              {others.length ? (moving ? (
                <span className="rg-sel">
                  <span className="rg-def">{t('workspace.projects.add')}</span>
                  <Glyph name="chevron" />
                  <select autoFocus value="" aria-label={t('workspace.projects.add')} onBlur={() => setMoving(false)} onChange={(event) => event.target.value && void move(event.target.value)}>
                    <option value="">{t('workspace.projects.add')}</option>
                    {others.map((project) => <option key={project.root} value={project.root}>{project.name}</option>)}
                  </select>
                </span>
              ) : <button type="button" className="chip rg-add" onClick={() => setMoving(true)}>{t('rg.ws.move_here')}</button>) : null}
            </div>
          </Row>
          {EXTENSION.workspaceSections.map((Section, index) => <Section key={index} workspace={workspace} />)}
          <Row label={t('rg.ws.actions')}>
            <button type="button" className="ghost sm" onClick={() => showWorkspace(id)}>{t('workspace.show')}</button>
            {id === DEFAULT_WORKSPACE ? null : (
              <button type="button" className="ghost sm rg-danger" onClick={async () => {
                if (!(await confirmed(t('workspace.remove_confirm', { name: workspace.name }), t('workspace.remove', { name: workspace.name })))) return;
                if (await settingCall('workspace-remove', [id])) toast(t('workspace.removed', { name: workspace.name }));
              }}>{t('workspace.remove', { name: workspace.name })}</button>
            )}
          </Row>
        </div>
      ) : null}
    </div>
  );
}

// A new workspace: its name and its Claude account, which every project put in it takes (a /login to do in that folder).
function NewWorkspace({ focus, count, onDone }: { focus: boolean; count: number; onDone: () => void }) {
  const [name, setName] = useState('');
  const [claudeDir, setClaudeDir] = useState('');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);
  const create = async () => {
    if (!name.trim()) return;
    const answer = await save({ name: name.trim(), color: count % 15, settings: claudeDir.trim() ? { PROJECT_CLAUDE_CONFIG_DIR: claudeDir.trim() } : {} });
    const made = answer?.workspace as WorkspaceInfo | undefined;
    if (!made) return;
    toast(t('workspace.created', { name: made.name }));
    setName('');
    setClaudeDir('');
    showWorkspace(made.id);
    onDone();
  };
  return (
    <form className="rg-wsc open rg-wsnew" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <div className="rg-card">
        <Row label={t('workspace.name')}>
          <input ref={field} className="rg-txt" style={{ width: 220 }} value={name} maxLength={60} placeholder={t('workspace.name.placeholder')} onChange={(event) => setName(event.target.value)} />
        </Row>
        <Row label={t('workspace.claude_dir')} hint={t('workspace.new.claude_hint')}>
          <input className="rg-txt mono" style={{ width: 220 }} value={claudeDir} placeholder="~/.claude-perso" spellCheck={false} onChange={(event) => setClaudeDir(event.target.value)} />
        </Row>
        <Row label="">
          <button type="button" className="ghost sm" onClick={onDone}>{t('rg.cancel')}</button>
          <button type="submit" className="primary sm" disabled={!name.trim()}>{t('workspace.create')}</button>
        </Row>
      </div>
    </form>
  );
}

export function WorkspacesBody({ adding = false, title, note }: { adding?: boolean; title: string; note?: string }) {
  const workspaces = useSelector(allDomains, (state) => state.workspaces);
  const rows = useSelector(allDomains, (state) => state.projects);
  const picked = useSelector(workspacePick, (state) => state.picked);
  const workers = useSelector(machines, (state) => state.data?.workers);
  const data = useSettingsData();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(adding);
  useEffect(() => {
    if (!machines.get().data) void loadMachines();
  }, []);
  useEffect(() => {
    if (adding) setCreating(true);
  }, [adding]);
  const names = new Map(rows.filter((row) => row.root && row.kind !== 'repo').map((row) => [row.root, row.project || row.root.split('/').pop() || row.root]));
  const declared = Object.keys(workspaces.projects).filter((root) => names.has(root))
    .map((root) => ({ root, name: names.get(root)!, workspace: workspaceOfRoot(workspaces, root) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const opened = open ?? workspaces.list[0]?.id ?? '';
  const current = shownWorkspace(workspaces, picked);
  const claudeDirs = [...new Set(parsePool(String(data?.settings?.find((row: { key: string }) => row.key === 'OMAC_AGENT_POOL')?.value ?? '')).filter((entry) => entry.agent === 'claude').map((entry) => entry.dir).filter(Boolean))];
  return (
    <>
      <SectionHead title={title} note={note} action={<button type="button" className="secondary sm" onClick={() => setCreating(!creating)}><Glyph name="plus" />{t('rg.workspaces.new')}</button>} />
      {creating ? <NewWorkspace focus={creating} count={workspaces.list.length} onDone={() => setCreating(false)} /> : null}
      {workspaces.list.map((workspace) => (
        <WorkspacePanel
          key={workspace.id}
          workspace={workspace}
          projects={declared.filter((project) => project.workspace === workspace.id)}
          others={declared.filter((project) => project.workspace !== workspace.id)}
          ghAccounts={githubAccounts(data?.prefs)}
          open={opened === workspace.id}
          onOpen={() => setOpen(opened === workspace.id ? '' : workspace.id)}
          shown={current === workspace.id}
          claudeDirs={claudeDirs}
          machineNames={(workers ?? []).map((worker) => worker.name)}
        />
      ))}
      <p className="rg-note"><Glyph name="info" />{t('rg.workspaces.isolation')}</p>
    </>
  );
}
