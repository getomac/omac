import { type RefObject, useEffect, useRef, useState } from 'react';
import { toast, upload } from '@omac/cockpit/web/api.ts';
import { sendChat } from './chatSend.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { type Pick, type Picked, pickMessage } from './pickMessage.ts';
import type { Task } from '@omac/cockpit/web/types.ts';

// Pointing at elements of the task's running page (the Browser tab, SitePage.tsx): the page's listener (packages/code/core/frontRelay.ts, served
// by the front's relay) answers a key only the cockpit gets from /api/front; the picker it loads sends back each
// element chosen. The elements wait here, each with its request, until Send makes one message of them.

type Entry = Pick & { png: string };
type FromPage = { omac: 'page'; type: string; pick?: Picked & { png: string }; reason?: string };

export function usePick({ frame, relayKey, frameRef, task, phone }: { frame: HTMLIFrameElement | null; relayKey: string; frameRef: RefObject<HTMLIFrameElement | null>; task?: Task; phone: boolean }) {
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [editing, setEditing] = useState(-1);
  const [sending, setSending] = useState(false);
  const key = useRef(relayKey);
  key.current = relayKey;
  const say = (type: string) => frameRef.current?.contentWindow?.postMessage({ omac: 'cockpit', key: key.current, type }, '*');
  useEffect(() => {
    setReady(false);
    setActive(false);
    setEntries([]);
    setEditing(-1);
  }, [relayKey, frame]);
  useEffect(() => {
    const listen = (event: MessageEvent<FromPage>) => {
      const data = event.data;
      if (!frameRef.current || event.source !== frameRef.current.contentWindow || data?.omac !== 'page') return;
      if (data.type === 'hello') {
        setReady(true);
        setActive(false);
      } else if (data.type === 'started') setActive(true);
      else if (data.type === 'stopped') setActive(false);
      else if (data.type === 'failed') {
        setActive(false);
        toast(t('pick.failed', { reason: data.reason ?? '' }), true);
      } else if (data.type === 'picked' && data.pick) {
        const { png, ...pick } = data.pick;
        setEntries((now) => {
          setEditing(now.length);
          return [...now, { pick, request: '', png }];
        });
      }
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [frameRef]);
  const toggle = () => {
    if (active) {
      say('stop');
      setActive(false);
    } else say('start');
  };
  const cancel = () => {
    say('stop');
    setActive(false);
    setEntries([]);
    setEditing(-1);
  };
  const ask = (index: number, request: string) => setEntries((now) => now.map((one, at) => (at === index ? { ...one, request } : one)));
  const remove = (index: number) => {
    setEntries((now) => now.filter((_, at) => at !== index));
    setEditing(-1);
  };
  const send = async () => {
    if (!task || sending || !entries.length) return;
    setSending(true);
    try {
      const withShots: Pick[] = await Promise.all(entries.map(async (one, index) => {
        if (!one.png) return one;
        try {
          const blob = await (await fetch(one.png)).blob();
          const saved = await upload<{ ok: boolean; path?: string }>(`/api/upload?${new URLSearchParams({ name: `pick-${index + 1}.png` })}`, blob, 'image/png');
          return saved.ok && saved.path ? { ...one, shot: saved.path } : one;
        } catch {
          return one;
        }
      }));
      const text = pickMessage(withShots, { view: phone ? 'phone' : 'desktop', width: entries[0].pick.viewport.width, href: entries[0].pick.href });
      if (await sendChat(task, text)) {
        toast(t('pick.sent'));
        cancel();
      }
    } finally {
      setSending(false);
    }
  };
  return { ready, active, entries, editing, setEditing, sending, toggle, cancel, ask, remove, send, can: !!task && !!relayKey };
}

// The pin of each element at its place on the page, and the field for the one being written: under its pin, kept inside
// the frame; the tray under the page counts them and sends.
export function PickLayer({ pick }: { pick: ReturnType<typeof usePick> }) {
  const { entries, editing } = pick;
  return (
    <>
      {entries.map((entry, index) => (
        <div key={index} className="pick-pin-at" style={{ left: Math.max(0, entry.pick.rect.x), top: Math.max(0, entry.pick.rect.y) }}>
          <button type="button" className={`pick-pin${index === editing ? ' on' : ''}`} aria-label={t('pick.edit', { n: index + 1 })} onClick={() => pick.setEditing(index)}>{index + 1}</button>
          {index === editing ? <PickField entry={entry} index={index} pick={pick} /> : null}
        </div>
      ))}
    </>
  );
}

function PickField({ entry, index, pick }: { entry: Entry; index: number; pick: ReturnType<typeof usePick> }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  return (
    <div className="pick-field" role="group" aria-label={t('pick.element', { n: index + 1 })}>
      <code className="pick-sel" title={entry.pick.selector}>{entry.pick.selector}</code>
      <textarea ref={field} rows={2} value={entry.request} placeholder={t('pick.request')} onChange={(event) => pick.ask(index, event.target.value)} />
      <div className="pick-field-row">
        <button type="button" className="ctx-link" onClick={() => pick.remove(index)}>{t('pick.remove')}</button>
        <Button tone="ghost" onClick={() => pick.setEditing(-1)}>{t('pick.done')}</Button>
      </div>
    </div>
  );
}

export function PickTray({ pick }: { pick: ReturnType<typeof usePick> }) {
  if (!pick.active && !pick.entries.length) return null;
  return (
    <div className="pick-tray" role="region" aria-label={t('pick.tray')}>
      <span className="pick-hint">{pick.entries.length ? t('pick.count', { n: pick.entries.length }) : t('pick.hint')}</span>
      <Button tone="ghost" onClick={pick.cancel}>{t('pick.cancel')}</Button>
      {pick.entries.length ? <Button tone="primary" disabled={pick.sending} onClick={() => void pick.send()}>{pick.sending ? t('pick.sending') : t('pick.send', { n: pick.entries.length })}</Button> : null}
    </div>
  );
}
