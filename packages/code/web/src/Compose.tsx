import { type ClipboardEvent, type DragEvent, useEffect, useRef, useState } from 'react';
import { confirmed } from '@omac/cockpit/web/Ask.tsx';
import { act, api, noAnswer, toast } from '@omac/cockpit/web/api.ts';
import { type BodyText, attachToIssue, compose, composeProjects, createIssue, currentComposeRoot, discardDraft, draftIssue, draftOf, switchProject, updateDraft, useDraft } from './compose.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { ItemHead } from '@omac/cockpit/web/Items.tsx';
import { BusyNote, type Details, DetailsPanel, askClose, useItemJob } from './ItemDetails.tsx';
import { Markdown } from '@omac/cockpit/web/conversation/index.ts';
import { loadSettings, settings } from '@omac/cockpit/web/settings.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Row } from '@omac/cockpit/web/types.ts';
import { Loader } from '@omac/cockpit/web/Loader.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Segmented } from '@omac/cockpit/web/Segmented.tsx';
import { startInHome } from './homeIssue.ts';

// One panel for an issue: the one being written (no `issue`) and one that exists. Write / Preview switch. A start is set
// in the Dashboard's home: Start (Resume once started) puts the issue there, and "Launch now" puts the new one there once created.
export function IssuePanel({ issue }: { issue: Row | null }) {
  useSelector(domains, (state) => state);
  const { drafts, creating, attaching } = useSelector(compose, (state) => state);
  const body = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const started = issue?.started === '1';
  const [launch, setLaunch] = useState(false);
  const [previewing, setPreviewing] = useState(!!issue);
  const [saved, setSaved] = useState<{ title: string; body: string } | null>(null);
  const [edit, setEdit] = useState({ title: issue?.title ?? '', body: '' });
  const [saving, setSaving] = useState(false);
  const latest = useRef(edit);
  latest.current = edit;
  const job = useItemJob(issue ?? { root: '', number: '' });
  const projects = composeProjects();
  const config = useSelector(settings, (state) => state);
  useEffect(() => {
    if (!config.data && !config.loading) void loadSettings();
  }, [config.data, config.loading]);
  if (!issue && !projects.length) {
    return (
      <>
        <ItemHead project="dim" title={t('compose.new_issue')} line={t('compose.no_project')} />
        <div className="placeholder">{t('compose.no_project_yet')}</div>
      </>
    );
  }
  const root = issue ? issue.root : currentComposeRoot();
  const draft = draftOf(drafts, root);
  const project = issue ? issue.project : projects.find((known) => known.root === root)!.project;
  const account = config.projects?.find((configured) => configured.path === root)?.gh_user || config.data?.prefs?.github || '';
  const title = issue ? edit.title : draft.title;
  const text = issue ? edit.body : draft.body;
  const setTitle = (value: string) => (issue ? setEdit({ ...edit, title: value }) : updateDraft(root, { title: value }));
  const setText = (value: string) => (issue ? setEdit((current) => ({ ...current, body: value })) : updateDraft(root, { body: value }));
  const bodyText: BodyText | undefined = issue ? { read: () => latest.current.body, write: setText } : undefined;
  const dirty = !!issue && !!saved && (edit.title !== saved.title || edit.body !== saved.body);
  const attach = (list: File[]) => void attachToIssue(root, list, body.current?.selectionStart ?? text.length, bodyText);
  const pasted = (event: ClipboardEvent) => {
    const list = [...(event.clipboardData?.files ?? [])];
    if (!list.length) return;
    event.preventDefault();
    attach(list);
  };
  const dropped = (event: DragEvent) => {
    const list = [...(event.dataTransfer?.files ?? [])];
    if (!list.length) return;
    event.preventDefault();
    attach(list);
  };
  const create = async () => {
    const created = draft.title.trim();
    await createIssue(launch, launch ? async (number) => startInHome({ root, number, title: created }) : undefined);
  };
  const save = async () => {
    if (!issue || saving) return;
    if (!edit.title.trim()) return void toast(t('compose.title_needed'), true);
    setSaving(true);
    try {
      const result = await api('/api/issue/edit', { root, number: issue.number, title: edit.title.trim(), body: edit.body });
      if (result.ok) {
        setSaved({ title: edit.title.trim(), body: edit.body });
        toast(t('compose.saved', { number: issue.number }));
      } else toast(result.output || t('compose.save_failed'), true);
    } catch (error) {
      if ((error as Error).message !== 'token') toast(noAnswer(error), true);
    }
    setSaving(false);
  };
  const shortcut = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void (issue ? save() : create());
    }
  };
  return (
    <>
      <ItemHead
        project={project}
        title={issue ? `#${issue.number} ${issue.title}` : t('compose.new_issue')}
        line={issue ? [issue.project, issue.assignees, issue.labels].filter(Boolean).join(' · ') : account ? `${project} · ${t('compose.account', { account })}` : project}
      />
      <div className="actions" id="compose-actions">
        {issue ? (
          <>
            {job ? <BusyNote job={job} /> : null}
            <Button tone="primary" id="start" disabled={!!job} title={t('compose.start_in_home')} onClick={() => startInHome(issue)}>
              {started ? t('proof.resume') : t('proof.start.go', { number: issue.number })}
            </Button>
            <Button disabled={!dirty || saving} title="⌘⏎" onClick={() => void save()}>
              {saving ? t('compose.saving') : t('compose.save')}
            </Button>
          </>
        ) : (
          <>
            <Button tone="primary" disabled={creating} title="⌘⏎" onClick={() => void create()}>
              {creating ? t('compose.creating') : launch ? t('compose.create_and_start') : t('compose.create')}
            </Button>
            <button disabled={!!draft.job} onClick={() => void draftIssue()}>
              {draft.job ? t('compose.drafting') : t('compose.draft_with_ai')}
            </button>
          </>
        )}
        <button type="button" disabled={attaching > 0} title={t('compose.attach_title')} onClick={() => files.current?.click()}>
          {attaching ? t('compose.attaching') : t('compose.attach')}
        </button>
        <input
          ref={files}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            attach([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        {issue ? (
          <>
            <button disabled={!!job} onClick={() => void act('pin', [issue.root, issue.number])}>
              {issue.next ? t('proof.unpin') : t('proof.pin')}
            </button>
            {issue.mine === '1' ? null : (
              <button disabled={!!job} onClick={() => void act('assign', [issue.root, issue.number])}>
                {t('proof.assign_me')}
              </button>
            )}
            <Button tone="danger" disabled={!!job} onClick={() => void askClose(issue.root, issue.number)}>
              {t('proof.close')}
            </Button>
          </>
        ) : (
          <Button
            tone="danger"
            onClick={async () => {
              if (await confirmed(t('compose.discard_confirm'), t('compose.discard'))) discardDraft(root);
            }}
          >
            {t('compose.discard')}
          </Button>
        )}
      </div>
      <div className="scroll compose-scroll">
        <div id="compose-note">
          {!issue && draft.job ? (
            <div className="compose-state">
              <Loader label={t('compose.drafting_note')} />
            </div>
          ) : null}
          {!issue && draft.error ? <div className="compose-state bad">{draft.error}</div> : null}
          {!issue && draft.ready ? (
            <div className="compose-ready panel">
              <h3>{t('compose.ai_draft')}</h3>
              <b>{draft.ready.title}</b>
              <div className="body">
                <Markdown text={draft.ready.body} />
              </div>
              <div className="flow">
                <Button tone="primary" onClick={() => useDraft(root)}>
                  {t('compose.use_it')}
                </Button>
                <button onClick={() => updateDraft(root, { ready: null })}>{t('compose.dismiss')}</button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="form">
          {issue ? null : (
            <label>
              {t('compose.project')}
              <select value={root} onChange={(event) => switchProject(event.target.value)}>
                {projects.map((known) => (
                  <option key={known.root} value={known.root}>
                    {known.project}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t('compose.title')}
            <input
              id="compose-title"
              placeholder={t('compose.title')}
              value={title}
              autoFocus={!issue && !draft.title}
              autoComplete="off"
              autoCapitalize="off"
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={shortcut}
            />
          </label>
          <div className="compose-switch">
            <span>{t('compose.body')}</span>
            <Segmented
              label={t('compose.body')}
              value={previewing ? 'preview' : 'write'}
              onChange={(value) => setPreviewing(value === 'preview')}
              options={[{ value: 'write', label: t('compose.write') }, { value: 'preview', label: t('compose.preview') }]}
            />
          </div>
          <textarea
            id="compose-body"
            ref={body}
            className="compose-body"
            rows={12}
            placeholder={t('compose.body_placeholder')}
            value={text}
            hidden={previewing}
            autoFocus={!issue && !!draft.title}
            autoCapitalize="off"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={shortcut}
            onPaste={pasted}
            onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
            onDrop={dropped}
          />
          <div className="panel compose-preview" id="compose-preview" hidden={!previewing}>
            {text.trim() ? (
              <div className="body">
                <Markdown text={text} />
              </div>
            ) : (
              <p className="none">{t('compose.nothing_to_preview')}</p>
            )}
          </div>
          {issue ? null : (
            <label className="check compose-launch" title={t('compose.start_in_home')}>
              <input type="checkbox" checked={launch} onChange={(event) => setLaunch(event.target.checked)} />
              {t('compose.launch_now')}
            </label>
          )}
        </div>
        {issue ? (
          <DetailsPanel
            root={issue.root}
            kind="issue"
            number={issue.number}
            hideBody
            onLoad={(details: Details | null) => {
              const loaded = { title: issue.title, body: details?.body ?? '' };
              setSaved(loaded);
              setEdit((current) => (current.body || current.title !== issue.title ? current : loaded));
            }}
          />
        ) : null}
      </div>
    </>
  );
}
