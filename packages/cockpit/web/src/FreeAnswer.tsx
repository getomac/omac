import { useLayoutEffect, useRef, useState } from 'react';
import { useDraft } from './cardStore.tsx';
import { t } from './i18n.ts';
import { Button } from './Button.tsx';
import { sendsFreeAnswer } from './freeAnswer.ts';

// A free answer beside the options of a question: as long as needed, no limit. Cmd/Ctrl+Enter sends,
// Enter alone is a new line; the text is kept when the send fails. `initial` fills it to be edited, `label` names its button.
// KEEP: the card whose answer it is; what is written stays with it (cardStore.tsx) when the card goes and comes back.
export function FreeAnswer({ onSend, initial = '', label, keep }: { onSend: (text: string) => Promise<boolean> | boolean; initial?: string; label?: string; keep?: string }) {
  const own = useState(initial);
  const kept = useDraft(keep ?? '', 'text', initial);
  const [text, setText] = keep ? kept : own;
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [text]);

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const sent = await onSend(text);
    setSending(false);
    if (sent) setText('');
  };

  return (
    <div className="free-answer" data-foot>
      <textarea
        id="ask-other"
        ref={field}
        rows={1}
        aria-label={t('ask.other')}
        placeholder={t('ask.other_placeholder')}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onFocus={() => setTimeout(() => field.current?.scrollIntoView({ block: 'nearest' }), 300)}
        onKeyDown={(event) => {
          if (!sendsFreeAnswer({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, isComposing: event.nativeEvent.isComposing })) return;
          event.preventDefault();
          void send();
        }}
      />
      <Button tone="primary" className="send" disabled={!text.trim() || sending} onClick={() => void send()}>
        {label ?? t('task.send')}
      </Button>
    </div>
  );
}
