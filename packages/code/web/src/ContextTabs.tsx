import { type Artifact, ArtifactBody, type ArtifactChoice, type ArtifactRemover, type ArtifactSource, coreRemover, coreSource, fileName, KIND_LABELS, kindOfName, useArtifactChoice, versionUrl, when } from '@omac/cockpit/web/Artifacts.tsx';
import { fileLink, standaloneDisplay } from '@omac/cockpit/web/attachmentLink.ts';
import { stillFrame } from '@omac/cockpit/web/stillFrame.ts';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, read, toast } from '@omac/cockpit/web/api.ts';
import { confirmed } from '@omac/cockpit/web/Ask.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { type Call, elapsed, Markdown, mergeCalls, planBody, planTitle, type RanCommand, took, toolSeconds, toolText, type Message } from '@omac/cockpit/web/conversation/index.ts';
import { sendChat } from './chatSend.ts';
import { type DiffComment, commentMessage } from './diffComments.ts';
import { parseDiff } from './diffView.ts';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import { DiffView, type Review } from './DiffView.tsx';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { Loader, WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { queryKeys } from '@omac/cockpit/web/query.ts';
import { useTick } from '@omac/cockpit/web/hooks.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { useImageViewer } from '@omac/cockpit/web/ImageViewer.tsx';
import { type Attachment, attachmentUrl, fileUrl, PHONE_WIDTH, shotUrl, ViewFrame, type PreviewItem, type Previews } from '@omac/cockpit/web/Preview.tsx';
import { LinesHead } from '@omac/cockpit/web/Lines.tsx';
import { Segmented } from '@omac/cockpit/web/Segmented.tsx';
import { agoText } from '@omac/cockpit/web/cardWords.ts';
import { agoOf } from '@omac/cockpit/web/deckCard.ts';
import { PickMenu } from '@omac/cockpit/web/PickMenu.tsx';

// The tabs beside an open task's conversation, after its Context (TaskContext.tsx): its branch's diff (Diff), the pages the agent left (Artifacts) and its
// captures (Captures); its site and the agent's browser are in BrowserTab.tsx. Each fills the column, its frame under a small bar.

export type Capture = { busy: boolean; label: string; onCapture: () => void; onCancel?: () => void };

// A page of the report is kept as view-TIME-N-NAME.html; a file of the branch by its path.
const pretty = (item: PreviewItem) => (item.kind === 'view' ? item.name.replace(/^view-[0-9]+-[0-9]+-/, '') : item.name.split('/').pop() ?? item.name);

// Desktop or Phone: the frame at the column's width, or at a phone's, centred.
function WidthSwitch({ phone, onPhone }: { phone: boolean; onPhone: (phone: boolean) => void }) {
  return <Segmented label={t('panel.width')} value={phone ? 'phone' : 'desktop'} options={[{ value: 'desktop', label: t('panel.desktop') }, { value: 'phone', label: t('panel.phone') }]} onChange={(width) => onPhone(width === 'phone')} />;
}

function Stage({ phone, children }: { phone: boolean; children: ReactNode }) {
  return (
    <div className="ctx-stage">
      <div className={`ctx-frame${phone ? ' narrow' : ''}`} style={phone ? { width: PHONE_WIDTH } : undefined}>{children}</div>
    </div>
  );
}

export const artifactItems = (previews: Previews | null): PreviewItem[] => (previews ? [
  ...previews.views.map((name): PreviewItem => ({ kind: 'view', name })),
  ...previews.files.map((name): PreviewItem => ({ kind: 'file', name })),
] : []);

// One line of the Artifacts tab: an artifact kept (its versions), a page of the report, an HTML file of the branch, a file handed over.
export type ArtifactEntry = { key: string; name: string; label: string; glyph: 'page' | 'attach'; artifact?: Artifact; item?: PreviewItem; attachment?: Attachment };

export const artifactEntries = (kept: Artifact[], previews: Previews | null): ArtifactEntry[] => [
  ...kept.map((artifact): ArtifactEntry => ({ key: `kept:${artifact.id}`, name: artifact.name, label: `${KIND_LABELS[artifact.kind]?.() ?? artifact.kind} · v${artifact.versions.length}`, glyph: 'page', artifact })),
  ...artifactItems(previews).map((item): ArtifactEntry => ({ key: `${item.kind}:${item.name}`, name: pretty(item), label: item.kind === 'view' ? t('panel.report') : t('panel.branch'), glyph: 'page', item })),
  ...(previews?.attachments ?? []).map((attachment): ArtifactEntry => ({ key: `attach:${attachment.file}`, name: attachment.name, label: t('panel.attachment'), glyph: 'attach', attachment })),
];

// The one the viewer shows: the one picked, else the first.
export const entryShown = (entries: ArtifactEntry[], choice: ArtifactChoice | null): ArtifactEntry | undefined => entries.find((entry) => entry.key === choice?.key) ?? entries[0];

const readText = async (url: string) => {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(String(answer.status));
  return answer.text();
};

// What the agent or the companion left, in one list: the artifacts kept (latest first), the pages of its reports, the branch's
// HTML files, the files handed over. The one picked shows under the list, whatever its format; a kept one has its versions
// (back, forward), its download and its delete (confirmed) in the bar. Over the whole task (`full`, TaskContext's ⤢), the list goes beside the one picked.
// Whether the list of files shows above the one picked (beside it, full width), the same from a task to the next: hidden,
// the name of the one picked picks among them.
const ARTIFACT_LIST = 'omac.artifacts-list';
function useArtifactList(): [boolean, (listed: boolean) => void] {
  const [listed, setListed] = useState(() => localStorage.getItem(ARTIFACT_LIST) !== 'hidden');
  const keep = (next: boolean) => {
    localStorage.setItem(ARTIFACT_LIST, next ? 'shown' : 'hidden');
    setListed(next);
  };
  return [listed, keep];
}

// A project's home page (#1728) gives its own line under each name (LABELOF: who made it, its versions, when) and COPY, a
// button that copies the version shown into the project's folder.
export function ArtifactsTab({ path, kept, previews, full = false, source = coreSource, remover = coreRemover, urlOf = (artifact, version) => versionUrl(artifact.id, version), labelOf, onCopy }: { path: string; kept: Artifact[]; previews: Previews | null; full?: boolean; source?: ArtifactSource; remover?: ArtifactRemover; urlOf?: (artifact: Artifact, version: number) => string; labelOf?: (artifact: Artifact) => string; onCopy?: (artifact: Artifact, version: number) => void }) {
  const entries = artifactEntries(kept, previews).map((entry) => (labelOf && entry.artifact ? { ...entry, label: labelOf(entry.artifact) } : entry));
  const [choice, choose] = useArtifactChoice();
  const [phone, setPhone] = useState(false);
  const [listed, setListed] = useArtifactList();
  const shown = entryShown(entries, choice);
  const artifact = shown?.artifact;
  const versions = artifact?.versions ?? [];
  const pinned = artifact && choice?.key === shown.key && choice.version ? versions.findIndex((one) => one.version === choice.version) : -1;
  const at = pinned >= 0 ? pinned : versions.length - 1;
  const version = artifact ? versions[at] : undefined;
  const remove = async (gone: Artifact) => {
    if (!(await confirmed(t('artifact.delete_confirm', { name: gone.name }), t('artifact.delete'), tn('artifact.delete_why', gone.versions.length)))) return;
    if (!(await remover(gone).catch(() => false))) return toast(t('artifact.delete_failed'), true);
    choose(null);
    toast(t('artifact.deleted', { name: gone.name }));
  };
  const html = shown?.item ? true : artifact ? version?.kind === 'html' : shown?.attachment ? kindOfName(shown.attachment.name) === 'html' : false;
  let body: ReactNode = null;
  if (shown?.item?.kind === 'view') body = <ViewFrame path={path} name={shown.item.name} />;
  else if (shown?.item && previews) body = stillFrame({ className: 'site', title: shown.item.name, sandbox: '', referrerPolicy: 'no-referrer', src: fileUrl(previews.key, shown.item.name) });
  else if (artifact && version) {
    const url = urlOf(artifact, version.version);
    body = <ArtifactBody key={`${artifact.id}-${version.version}`} id={`${artifact.id}:${version.version}`} kind={version.kind} name={artifact.name} size={version.size} url={url} download={fileName(version)} load={() => source(artifact, version.version)} />;
  } else if (shown?.attachment) {
    const url = attachmentUrl(path, shown.attachment.file);
    body = <ArtifactBody key={shown.key} id={`${path}:${shown.key}`} kind={kindOfName(shown.attachment.name)} name={shown.attachment.name} url={url} download={shown.attachment.name} load={() => readText(url)} />;
  }
  const picker = !listed && entries.length > 1;
  return (
    <div className={`artifact-browser${full ? ' wide' : ''}`}>
      {listed ? (
        <div className="ctx-list artifact-list">
          {entries.map((entry) => (
            <button key={entry.key} type="button" className={`ctx-row${entry === shown ? ' on' : ''}`} aria-pressed={entry === shown} title={entry.name} onClick={() => choose({ key: entry.key })}>
              <Glyph name={entry.glyph} />
              <span className="ctx-text">{entry.name}</span>
              <span className="ctx-value">{entry.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      {shown ? (
        <div className="artifact-main">
          <div className="ctx-stage-bar">
            <Button tone="ghost" className="ctx-tool artifact-list-toggle" aria-pressed={listed} aria-label={listed ? t('artifact.list_hide') : t('artifact.list_show')} title={listed ? t('artifact.list_hide') : t('artifact.list_show')} onClick={() => setListed(!listed)}><Glyph name="sidebar" /></Button>
            {picker ? (
              <span className="artifact-picker">
                <PickMenu label={t('panel.artifacts')} value={shown.key} picks={entries.map((entry) => ({ value: entry.key, label: entry.name, hint: entry.label }))} onPick={(key) => choose({ key })} />
              </span>
            ) : (
              <span className="ctx-stage-name" title={version ? when(version.at) : shown.name}>{shown.name}</span>
            )}
            {artifact && version ? (
              <span className="artifact-versions">
                <PickMenu
                  label={t('artifact.versions')}
                  value={String(version.version)}
                  picks={[...versions].reverse().map((one) => ({ value: String(one.version), label: `v${one.version}`, hint: when(one.at) }))}
                  onPick={(picked) => choose({ key: shown.key, version: Number(picked) })}
                />
                <a className="ctx-tool" href={urlOf(artifact, version.version)} {...fileLink(fileName(version), standaloneDisplay())} title={t('artifact.download')} aria-label={t('artifact.download')}><Glyph name="download" /></a>
                {onCopy ? <Button tone="ghost" className="ctx-tool" title={t('home.artifacts.copy')} aria-label={t('home.artifacts.copy')} onClick={() => onCopy(artifact, version.version)}><Glyph name="folder" /></Button> : null}
                <Button tone="ghost" className="ctx-tool" title={t('artifact.delete')} aria-label={t('artifact.delete')} onClick={() => void remove(artifact)}><Glyph name="trash" /></Button>
              </span>
            ) : null}
            {html ? <WidthSwitch phone={phone} onPhone={setPhone} /> : null}
          </div>
          {html ? <Stage phone={phone}>{body}</Stage> : <div className="ctx-stage artifact-stage">{body}</div>}
        </div>
      ) : null}
    </div>
  );
}

// A capture's name without its .png; its size read once it is loaded.
const shotName = (name: string) => name.replace(/\.png$/i, '');

function ShotTile({ path, name, at, onOpen }: { path: string; name: string; at?: number; onOpen: () => void }) {
  const [size, setSize] = useState('');
  const now = Date.now() / 1000;
  return (
    <button type="button" className="ctx-shot" title={name} onClick={onOpen}>
      <img src={shotUrl(path, name)} alt="" loading="lazy" onLoad={(event) => setSize(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`)} />
      <b>{shotName(name)}</b>
      <small>{[at ? agoText(agoOf(at, now), at) : '', size].filter(Boolean).join(' · ')}</small>
    </button>
  );
}

// How many captures and the button that takes them, under way with its loader (and its cancel); then the captures, two by
// two, each its thumbnail, its name, when it was taken (TIMES) and its size: a click opens it in the viewer (ImageViewer,
// ← →, a swipe to the others).
export function CapturesTab({ path, shots, times = {}, capture }: { path: string; shots: string[]; times?: Record<string, number>; capture?: Capture }) {
  const { show, viewer } = useImageViewer();
  const images = shots.map((name) => ({ url: shotUrl(path, name), name: shotName(name), download: name }));
  return (
    <>
      <div className="ctx-stage-bar">
        <span className="ctx-shot-count">{shots.length ? tn('panel.shots', shots.length) : t('panel.no_shots')}</span>
        {capture ? (
          <span className="ctx-stage-tools">
            {capture.busy && capture.onCancel ? <Button tone="ghost" onClick={capture.onCancel}>{t('jobs.cancel')}</Button> : null}
            <Button disabled={capture.busy} aria-busy={capture.busy || undefined} title={t('proof.capture_hint')} onClick={capture.onCapture}>
              {capture.busy ? <WorkDots /> : <Glyph name="image" />}
              {capture.busy ? capture.label || t('panel.capturing') : t('panel.capture')}
            </Button>
          </span>
        ) : null}
      </div>
      {shots.length ? <div className="ctx-shots">{shots.map((name, index) => <ShotTile key={name} path={path} name={name} at={times[name]} onOpen={() => show(images, index)} />)}</div> : null}
      {viewer}
    </>
  );
}

const COMMANDS_EVERY_MS = 5000;
const CALLS_SHOWN = 60;
const clock = (at: number) => new Date(at * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });

// One line: the command as typed, or the call in words (« Reads App.tsx »), what went wrong in red, how long it took; a
// click unfolds its output under it.
function CallLine({ call, open, onToggle }: { call: Call; open: boolean; onToggle: () => void }) {
  const { tool, ran, status } = call;
  const command = ran?.command ?? (tool?.text === 'Bash' ? tool.detail : '');
  const running = status === 'running';
  const failed = status === 'failed';
  const seconds = ran ? (ran.durationMs === null ? null : ran.durationMs / 1000) : tool ? toolSeconds(tool, status, Date.now() / 1000) : null;
  // The transcript counts in whole seconds: a call begun and ended in the same one took less.
  const time = seconds === null ? '' : running ? elapsed(seconds) : !ran && !seconds ? '< 1 s' : took(seconds, language());
  const output = ran?.output ?? tool?.result ?? '';
  return (
    <>
      <button type="button" className={`cmd-line${failed ? ' failed' : ''}`} aria-expanded={open} title={command || tool?.detail || undefined} onClick={onToggle}>
        {running ? <span className="dot accent breathe" aria-hidden="true" /> : null}
        <span className="cmd-what">{command ? <code>{command}</code> : toolText(tool?.text, tool?.detail)}</span>
        {failed ? <span className="cmd-code">{!ran ? t('cmd.failed_one') : ran.exitCode === null ? t('cmd.interrupted') : t('cmd.exit', { code: ran.exitCode })}</span> : null}
        <time>{running ? [t('cmd.running'), time].filter(Boolean).join(' · ') : time}</time>
      </button>
      {open ? <pre className="ctx-output">{`${call.at ? `${clock(call.at)} · ` : ''}${command || toolText(tool?.text, tool?.detail)}\n${output.trim() || t('cmd.no_output')}`}</pre> : null}
    </>
  );
}

// What the agent ran, in one list, the one under way on top then the newest: its tool calls of this conversation, live
// (#1576), and the commands its hooks kept (secrets masked), each once (mergeCalls). « Failed » asks the journal for its
// failures alone, so that an old one is not hidden behind the newest commands.
export function CommandsTab({ path, tools = [], live = false }: { path: string; tools?: Message[]; live?: boolean }) {
  const [failedOnly, setFailedOnly] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  useTick(1000, live);
  const journal = (failed: boolean) => ({
    queryKey: queryKeys.taskCommands(path, failed),
    queryFn: async () => (await api<{ ok: boolean; commands: RanCommand[] }>(`/api/task-commands?path=${encodeURIComponent(path)}${failed ? '&failed=1' : ''}`)).commands ?? [],
    refetchInterval: COMMANDS_EVERY_MS,
    enabled: failed === failedOnly,
  });
  const ran = useQuery(journal(false)).data;
  const broken = useQuery(journal(true)).data;
  const recent = tools.slice(-CALLS_SHOWN);
  const all = mergeCalls(recent, ran ?? [], live);
  const failures = (failedOnly && broken ? mergeCalls(recent, broken, live) : all).filter((call) => call.status === 'failed');
  const shown = failedOnly ? failures : all;
  return (
    <>
      <div className="ctx-stage-bar">
        <Segmented
          label={t('cmd.filter')} value={failedOnly ? 'failed' : 'all'} onChange={(value) => setFailedOnly(value === 'failed')}
          options={[{ value: 'all', label: <>{t('cmd.all')}<small>{all.length}</small></> }, { value: 'failed', label: <>{t('cmd.failed')}<small>{failures.length}</small></> }]}
        />
      </div>
      <div className="cmd-list">
        {shown.length || !(failedOnly ? broken : ran) ? null : <p className="ctx-empty">{failedOnly ? t('cmd.none_failed') : t('cmd.none')}</p>}
        {shown.map((call) => <CallLine key={call.key} call={call} open={opened === call.key} onToggle={() => setOpened(opened === call.key ? null : call.key)} />)}
      </div>
    </>
  );
}

const planClock = (at: number | undefined) => (at ? new Date(at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

// The agent's plans (the transcript's ExitPlanMode, oldest first): the last one in full at the column's width, its state
// (waiting on you, else its time), its open points; those it replaced folded under it, newest first.
export function PlanTab({ plans, waiting }: { plans: Message[]; waiting: boolean }) {
  const latest = plans[plans.length - 1];
  const earlier = plans.slice(0, -1).reverse();
  if (!latest) return null;
  return (
    <>
      <article className="plan-sheet">
        <header className="plan-sheet-head">
          <b>{planTitle(latest.plan ?? '') || t('chat.agents_plan')}</b>
          {waiting ? (
            <span className="plan-state"><span className="dot accent breathe" />{t('chat.waiting_on_you')}</span>
          ) : <time>{planClock(latest.time)}</time>}
        </header>
        {latest.openPoints?.length ? (
          <div className="plan-open">
            <strong>{t('chat.open_points')}</strong>
            <ul>{latest.openPoints.map((point, at) => <li key={at}>{point}</li>)}</ul>
          </div>
        ) : null}
        <Markdown text={planBody(latest.plan ?? '')} />
      </article>
      {earlier.length ? (
        <section className="plan-earlier">
          <LinesHead title={t('ctx.plan_earlier')} count={earlier.length} />
          {earlier.map((plan) => (
            <details key={String(plan.id)} className="plan-old">
              <summary>
                <span className="ctx-text">{planTitle(plan.plan ?? '') || t('chat.agents_plan')}</span>
                <time className="ctx-value">{planClock(plan.time)}</time>
                <Glyph name="chevron" />
              </summary>
              <Markdown text={planBody(plan.plan ?? '')} />
            </details>
          ))}
        </section>
      ) : null}
    </>
  );
}

// The comments on a task's diff, kept on this browser until sent and while their lines stay (DiffView.tsx).
const DIFF_COMMENTS = 'omac.diff-comments';

const readDiffComments = (): Record<string, DiffComment[]> => {
  try {
    return JSON.parse(localStorage.getItem(DIFF_COMMENTS) ?? '{}') ?? {};
  } catch {
    return {};
  }
};

function writeDiffComments(path: string, comments: DiffComment[]) {
  const all = readDiffComments();
  if (comments.length) all[path] = comments;
  else delete all[path];
  try {
    localStorage.setItem(DIFF_COMMENTS, JSON.stringify(all));
  } catch {}
}

function useDiffReview(task: Task): Review {
  const [comments, setComments] = useState<DiffComment[]>(() => readDiffComments()[task.path] ?? []);
  const [sending, setSending] = useState(false);
  const set = useCallback((next: DiffComment[]) => {
    setComments(next);
    writeDiffComments(task.path, next);
  }, [task.path]);
  const send = async () => {
    const pending = comments.filter((comment) => !comment.sent);
    if (!pending.length) return;
    setSending(true);
    const sent = await sendChat(task, commentMessage(pending, { intro: t('diff.comments_intro'), old: t('diff.comments_old') }));
    setSending(false);
    if (!sent) return;
    const at = Date.now();
    set(comments.map((comment) => (comment.sent ? comment : { ...comment, sent: at })));
    toast(t('diff.comments_sent'));
  };
  return { comments, set, send: () => void send(), sending };
}

// How many files the diff had when it was last read, said beside its tab while the branch has not moved: asking for it before
// the tab opens would be one more request.
const diffCounts = createStore<Record<string, { moved: string; files: number }>>({});
const diffState = (task: Task) => [task.head, task.ahead, task.added, task.removed, task.dirty, task.agent_status].join(':');
export function useDiffCount(task: Task): number | undefined {
  const read = useSelector(diffCounts, (state) => state[task.path]);
  return read?.moved === diffState(task) && read.files ? read.files : undefined;
}

// The branch's diff against its base, read when the tab opens, again when the task's commits or changes move or its agent
// ends a step (the diff shown stays until the new one is read), and with ↻; a line's comments go to the agent (#1109).
export function DiffTab({ task }: { task: Task }) {
  const [text, setText] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const review = useDiffReview(task);
  const moved = diffState(task);
  useEffect(() => {
    let alive = true;
    void read('diff', [task.path]).then((loaded) => {
      if (!alive || loaded === null) return;
      setText(loaded);
      diffCounts.set({ [task.path]: { moved, files: parseDiff(loaded).files.length } });
    });
    return () => {
      alive = false;
    };
  }, [task.path, round, moved]);
  return (
    <>
      {text === null ? <div className="placeholder"><Loader label={t('loader.diff')} /></div> : (
        <DiffView
          listed text={text || t('proof.nothing', { title: t('task.diff') })} review={review}
          tools={<Button tone="ghost" className="ctx-tool" aria-label={t('panel.reload')} title={t('panel.reload')} onClick={() => setRound(round + 1)}><Glyph name="refresh" /></Button>}
        />
      )}
    </>
  );
}
