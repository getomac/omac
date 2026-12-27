// omac — her assistant, at the foot of every step of the guided first start (#2100): a field to ask it anything, and above
// it the last thing she asked with what it answered. Silent too long, it says so and she goes on without it.
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Markdown } from '@omac/cockpit/web/conversation/Markdown.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import type { FirstStartProps, Said } from './FirstStartView.tsx';

// Her last question and what came since; none before she asks one.
export function lastExchange(messages: Said[]): { asked: Said; answers: Said[] } | null {
  const at = messages.map((message) => message.role).lastIndexOf('user');
  return at < 0 ? null : { asked: messages[at], answers: messages.slice(at + 1) };
}

type Asked = NonNullable<ReturnType<typeof lastExchange>>;

function Exchange({ exchange, working, onClose }: { exchange: Asked; working: boolean; onClose: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const said = exchange.answers.length;
  useEffect(() => {
    if (said) end.current?.scrollTo({ top: 0 });
  }, [exchange.asked.id, said]);
  return (
    <div className="fs-answer fs-in" ref={end} role="log" tabIndex={0} aria-label={t('first.chat.name')}>
      <button type="button" className="ghost fs-close" aria-label={t('first.chat.close')} onClick={onClose}><Glyph name="close" /></button>
      <p className="fs-asked">{exchange.asked.text}</p>
      {exchange.answers.map((answer) => <Markdown key={answer.id} text={answer.text} />)}
      {working || !said ? <p className="fs-wait"><i className="fs-spin" />{t('first.chat.typing')}</p> : null}
    </div>
  );
}

type TalkProps = Pick<FirstStartProps, 'step' | 'messages' | 'working' | 'stalled' | 'canSend' | 'on'> & { draft: string; onDraft: (draft: string) => void; field: RefObject<HTMLInputElement | null> };

export function Talk({ step, messages, working, stalled, canSend, on, draft, onDraft, field }: TalkProps) {
  // What she just sent, until the conversation says it: AFTER, her question before it.
  const [sending, setSending] = useState<{ text: string; after: string } | null>(null);
  const known = lastExchange(messages);
  const waiting = sending && sending.after === (known?.asked.id ?? '') ? sending : null;
  const exchange: Asked | null = waiting ? { asked: { id: `sending-${waiting.after}`, role: 'user', text: waiting.text }, answers: [] } : known;
  const last = exchange?.asked.id ?? '';
  const [closed, setClosed] = useState('');
  const latest = useRef(last);
  latest.current = last;
  const opened = useRef(step);
  useEffect(() => {
    if (opened.current === step) return;
    opened.current = step;
    setClosed(latest.current);
  }, [step]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !canSend) return;
    setSending({ text, after: known?.asked.id ?? '' });
    onDraft('');
    if (await on.send(text)) return;
    setSending(null);
    onDraft(text);
  };
  return (
    <form className="fs-talk" onSubmit={(event) => void send(event)}>
      {exchange && last !== closed && !stalled ? <Exchange exchange={exchange} working={working} onClose={() => setClosed(last)} /> : null}
      {stalled ? (
        <div className="fs-answer bad fs-in" role="alert">
          <p><b>{t('first.chat.stalled')}</b> {t('first.chat.without')}</p>
          <button type="button" className="secondary" onClick={on.relaunch}>{t('first.svc.retry')}</button>
        </div>
      ) : null}
      <div className="fs-composer">
        <span className="fs-face" aria-hidden="true">A</span>
        <input ref={field} value={draft} onChange={(event) => onDraft(event.target.value)} aria-label={t('first.chat.field')} placeholder={t('first.chat.placeholder')} disabled={!canSend} />
        <button type="submit" aria-label={t('first.chat.send')} disabled={!canSend || !draft.trim()}><Glyph name="up" /></button>
      </div>
    </form>
  );
}
