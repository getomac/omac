import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { api, session } from './api.ts';
import { Button } from './Button.tsx';
import { t } from './i18n.ts';
import { SHARED, guardedPage } from './pageView.ts';
import { stillFrame } from './stillFrame.ts';
import { PaneBar } from './PaneBar.tsx';
import { queryKeys } from './query.ts';

export type Attachment = { file: string; name: string };
export type Previews = { key: string; files: string[]; views: string[]; shots: string[]; shotTimes?: Record<string, number>; attachments: Attachment[] };
export type PreviewItem = { kind: 'file' | 'view' | 'shot'; name: string };

export const PHONE_WIDTH = 390;

// The cockpit's colours and scheme, handed to a sandboxed page (pageView.ts) so it looks like the cockpit.
export function cockpitLook() {
  const style = getComputedStyle(document.documentElement);
  const variables = Object.fromEntries(SHARED.map((name) => [name, style.getPropertyValue(name).trim()]).filter(([, value]) => value));
  const scheme = style.getPropertyValue('color-scheme');
  return { variables, dark: scheme.includes('dark') && !(scheme.includes('light') && !matchMedia('(prefers-color-scheme: dark)').matches) };
}

// GET /api/previews: the HTML files the task's branch adds or changes and the pages of its last report (packages/code/core/preview.ts).
export function usePreviews(path: string, enabled: boolean, key = ''): Previews | null {
  const query = useQuery({
    queryKey: [...queryKeys.previews(path), key],
    enabled,
    queryFn: async () => {
      const answer = await api<{ ok: boolean } & Previews>(`/api/previews?${new URLSearchParams({ path })}`);
      if (!answer.ok) throw new Error('previews: no answer');
      return { key: answer.key, files: answer.files, views: answer.views, shots: answer.shots ?? [], shotTimes: answer.shotTimes ?? {}, attachments: answer.attachments ?? [] };
    },
    staleTime: 15000,
    placeholderData: (previous) => previous,
    refetchOnWindowFocus: true,
    retry: false,
  });
  return query.data ?? null;
}

export const shotUrl = (path: string, name: string) => `/api/proof/shot?path=${encodeURIComponent(path)}&name=${encodeURIComponent(name)}&token=${session.get().token}`;
export const attachmentUrl = (path: string, file: string) => `/api/proof/file?path=${encodeURIComponent(path)}&name=${encodeURIComponent(file)}&token=${session.get().token}`;

export const fileUrl = (key: string, name: string) => `/api/preview/${key}/${name.split('/').map(encodeURIComponent).join('/')}`;

export function ViewFrame({ path, name }: { path: string; name: string }) {
  const query = useQuery({
    queryKey: queryKeys.proofView(path, name),
    queryFn: async () => {
      const answer: { ok?: boolean; html?: string } = await api(`/api/proof/view?${new URLSearchParams({ path, name })}`);
      if (answer.ok && typeof answer.html === 'string') return answer.html;
      throw new Error('page gone');
    },
    staleTime: 60000,
    retry: false,
  });
  if (query.isError) return <p className="none">{t('chat.page_gone')}</p>;
  if (query.data === undefined) return null;
  const look = cockpitLook();
  return stillFrame({ title: name, sandbox: 'allow-scripts', referrerPolicy: 'no-referrer', srcDoc: guardedPage(query.data, look.variables, look.dark) });
}

// A preview opened big: a file of the worktree by its address (no script, no form, nothing fetched outside the
// worktree: the server's policy), or a page of the report; the button switches between wide and phone width.
export function PreviewDialog({ path, previews, item: opened, onClose }: { path: string; previews: Previews; item: PreviewItem; onClose: () => void }) {
  const [phone, setPhone] = useState(false);
  const [item, setItem] = useState(opened);
  useEffect(() => setItem(opened), [opened]);
  // A capture steps to the others, ← and → or the buttons, as a photo viewer does.
  const shots = item.kind === 'shot' ? previews.shots : [];
  const at = shots.indexOf(item.name);
  const step = (by: number) => shots.length > 1 && setItem({ kind: 'shot', name: shots[(at + by + shots.length) % shots.length] });
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [onClose, item, shots.length]);
  return createPortal(
    <div id="page-big" className="preview-big" role="dialog" aria-label={item.name}>
      <PaneBar back={onClose} title={item.name}>
        {item.kind === 'shot' ? (
          shots.length > 1 ? (
            <>
              <Button tone="ghost" aria-label={t('preview.previous')} title={t('preview.previous')} onClick={() => step(-1)}>←</Button>
              <span className="preview-count">{at + 1} / {shots.length}</span>
              <Button tone="ghost" aria-label={t('preview.next')} title={t('preview.next')} onClick={() => step(1)}>→</Button>
            </>
          ) : null
        ) : (
          <Button tone="ghost" aria-pressed={phone} onClick={() => setPhone(!phone)}>
            {phone ? t('preview.wide') : t('preview.phone')}
          </Button>
        )}
      </PaneBar>
      <div className="preview-stage">
        <div className={`preview-frame${phone && item.kind !== 'shot' ? ' phone' : ''}${item.kind === 'shot' ? ' shot' : ''}`} style={phone && item.kind !== 'shot' ? { width: PHONE_WIDTH } : undefined}>
          {item.kind === 'shot' ? (
            <img className="preview-shot" src={shotUrl(path, item.name)} alt={item.name} />
          ) : item.kind === 'file' ? (
            stillFrame({ title: item.name, sandbox: '', referrerPolicy: 'no-referrer', src: fileUrl(previews.key, item.name) })
          ) : (
            <ViewFrame path={path} name={item.name} />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
