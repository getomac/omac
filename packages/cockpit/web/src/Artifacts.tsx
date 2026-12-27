import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, session } from './api.ts';
import { fileLink, standaloneDisplay } from './attachmentLink.ts';
import { Markdown, type Message } from './conversation/index.ts';
import { t } from './i18n.ts';
import { sizeText } from './sizes.ts';
import { guardedPage } from './pageView.ts';
import { stillFrame } from './stillFrame.ts';
import { csvTable, writtenOf } from './artifactText.ts';
import { cockpitLook } from './Preview.tsx';
import { queryClient, queryKeys } from './query.ts';
import './Artifacts.css';
import { Glyph } from './icons.tsx';
import { DemoBlock } from './DemoBlock.tsx';

export type ArtifactKind = 'html' | 'markdown' | 'image' | 'csv' | 'file' | 'demo';
export type ArtifactVersion = { version: number; kind: ArtifactKind; file: string; size: number; at: number };
export type Artifact = { id: number; root: string; path: string; name: string; kind: ArtifactKind; created: number; updated: number; versions: ArtifactVersion[] };
export type ArtifactShown = { id: number; version?: number };
// Where the shown artifacts live: the project's companion (path '') or a task (its worktree).
export type ArtifactScope = { root: string; path: string };
// A version's content, read from the Core; a demo hands its own.
export type ArtifactSource = (artifact: Artifact, version: number) => Promise<string>;
// Removes an artifact with all its versions; true once it is gone. A demo hands its own.
export type ArtifactRemover = (artifact: Artifact) => Promise<boolean>;

// Opens the Artifacts tab of the task's context on one version (Detail.tsx gives it to the chat's cards).
export const ArtifactOpener = createContext<((shown: ArtifactShown) => void) | null>(null);

// The element picked in the Artifacts tab (ContextTabs.tsx), kept while the cockpit is open: `kept:ID` with its version, `view:NAME`,
// `file:NAME`, `attach:FILE`. A card of the chat picks one from outside the tab.
export type ArtifactChoice = { key: string; version?: number };
let keptChoice: ArtifactChoice | null = null;
const choiceListeners = new Set<(choice: ArtifactChoice | null) => void>();
export function chooseArtifact(choice: ArtifactChoice | null) {
  keptChoice = choice;
  choiceListeners.forEach((listen) => listen(choice));
}
export function useArtifactChoice(): [ArtifactChoice | null, (choice: ArtifactChoice | null) => void] {
  const [choice, setChoice] = useState(keptChoice);
  useEffect(() => {
    choiceListeners.add(setChoice);
    return () => {
      choiceListeners.delete(setChoice);
    };
  }, []);
  return [choice, chooseArtifact];
}

export const versionUrl = (id: number, version: number) => `/api/artifacts/file?id=${id}&version=${version}&token=${encodeURIComponent(session.get().token)}`;
export const fileName = (version: ArtifactVersion) => version.file.replace(/^v[0-9]+-/, '');

export function useArtifacts(scope: ArtifactScope | null) {
  const query = useQuery({
    queryKey: queryKeys.artifacts(scope?.root ?? '', scope?.path ?? ''),
    enabled: !!scope,
    queryFn: async () => {
      const answer = await api<{ ok: boolean; artifacts?: Artifact[] }>(`/api/artifacts?${new URLSearchParams({ root: scope!.root, path: scope!.path })}`);
      return answer.ok ? answer.artifacts ?? [] : [];
    },
    refetchInterval: 15000,
    placeholderData: (previous) => previous,
  });
  return query.data ?? [];
}

// A task's artifacts; the companion's are those of the project (path '') and the ones its reports kept on its checkout.
export function useTaskArtifacts(task: { root: string; path: string; orchestrator?: string }) {
  const companion = task.orchestrator === '1';
  const own = useArtifacts({ root: task.root, path: companion ? '' : task.path });
  const reported = useArtifacts(companion ? { root: task.root, path: task.path } : null);
  return useMemo(() => (companion ? [...own, ...reported].sort((a, b) => b.updated - a.updated || b.id - a.id) : own), [companion, own, reported]);
}

export const coreSource: ArtifactSource = async (artifact, version) => {
  const answer = await api<{ ok: boolean; text?: string }>(`/api/artifacts/text?id=${artifact.id}&version=${version}`);
  if (!answer.ok || typeof answer.text !== 'string') throw new Error('artifact gone');
  return answer.text;
};

export const coreRemover: ArtifactRemover = async (artifact) => {
  const answer = await api<{ ok?: boolean }>(`/api/artifacts?id=${artifact.id}`, undefined, 'DELETE');
  await queryClient.invalidateQueries({ queryKey: ['artifacts'] });
  return !!answer.ok;
};

const KIND_OF_EXTENSION: Record<string, ArtifactKind> = { html: 'html', htm: 'html', md: 'markdown', markdown: 'markdown', csv: 'csv', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image' };
export const kindOfName = (name: string): ArtifactKind => KIND_OF_EXTENSION[(/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? '').toLowerCase()] ?? 'file';

// One file shown in the Artifacts tab, whatever its format: a page in the sandboxed iframe, an image whole, Markdown rendered,
// a CSV as a table; any other file by its name and size, to download. `load` reads the text of a page, a document or a table.
export function ArtifactBody({ id, kind, name, size, url, download, load }: { id: string; kind: ArtifactKind; name: string; size?: number; url: string; download: string; load: () => Promise<string> }) {
  const textual = kind === 'html' || kind === 'markdown' || kind === 'csv';
  const query = useQuery({ queryKey: ['artifacts', 'body', id], enabled: textual, queryFn: load, staleTime: Infinity, retry: false });
  if (kind === 'demo') {
    const [artifact, version] = id.split(':').map(Number);
    return <div className="artifact-demo"><DemoBlock name={name} kind="demo" written={{ id: artifact, version }} load={load} alone /></div>;
  }
  if (kind === 'image') return <div className="artifact-image"><img src={url} alt={name} /></div>;
  if (!textual) {
    return (
      <div className="artifact-file">
        <b>{name}</b>
        {size !== undefined ? <span>{sizeText(size)}</span> : null}
        <a className="btn primary" href={url} {...fileLink(download, standaloneDisplay())}>{t('artifact.download')}</a>
      </div>
    );
  }
  if (query.isError) return <p className="none">{t('artifact.gone')}</p>;
  if (query.data === undefined) return null;
  if (kind === 'html') {
    const look = cockpitLook();
    return stillFrame({ className: 'artifact-page', title: name, sandbox: 'allow-scripts', referrerPolicy: 'no-referrer', srcDoc: guardedPage(query.data, look.variables, look.dark) });
  }
  return <div className="artifact-doc"><Markdown text={kind === 'csv' ? csvTable(query.data) : query.data} /></div>;
}

export const KIND_LABELS: Record<ArtifactKind, () => string> = {
  demo: () => t('artifact.kind.demo'), html: () => t('artifact.kind.html'), markdown: () => t('artifact.kind.markdown'), csv: () => t('artifact.kind.csv'), image: () => t('artifact.kind.image'), file: () => t('artifact.kind.file'),
};

export const when = (at: number) => new Date(at * 1000).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

const demoSource = (id: number) => (version: number) => coreSource({ id } as Artifact, version);

// Where an agent wrote an artifact: its card, that opens the Artifacts tab on the version it wrote. A demo (#1642) is drawn
// live in its place, the last version of it in the chat; an earlier one is a line that says which version replaced it.
export function ArtifactCard({ tool, replacedBy }: { tool: Message; replacedBy?: number }) {
  const open = useContext(ArtifactOpener);
  const written = useMemo(() => writtenOf(tool.result), [tool.result]);
  const failed = tool.failed || tool.status === 'failed';
  useEffect(() => {
    if (written) void queryClient.invalidateQueries({ queryKey: ['artifacts'] });
  }, [written?.id, written?.version]);
  if (tool.artifactKind === 'demo' && written && !failed) {
    if (replacedBy) {
      return (
        <p className="demo-replaced">
          <Glyph name="page" />
          <span>{t('demo.replaced', { name: tool.artifact ?? '', version: written.version, latest: replacedBy })}</span>
        </p>
      );
    }
    return <DemoBlock name={tool.artifact ?? ''} kind="demo" written={written} load={demoSource(written.id)} onOpen={open ? () => open({ id: written.id, version: written.version }) : undefined} />;
  }
  return (
    <button className={`artifact-card${failed ? ' failed' : ''}`} disabled={!written || !open} onClick={() => written && open?.({ id: written.id, version: written.version })}>
      <span className="artifact-card-icon" aria-hidden="true"><Glyph name="page" /></span>
      <span className="artifact-card-text">
        <b>{tool.artifact}</b>
        <span>{failed ? t('artifact.failed') : written ? (written.version > 1 ? t('artifact.updated', { version: written.version }) : t('artifact.created')) : '…'}</span>
      </span>
      {written ? <span className="artifact-card-open">{t('artifact.open')}</span> : null}
    </button>
  );
}
