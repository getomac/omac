import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { createStore, useSelector } from './store.ts';
import { Button, type ButtonTone } from './Button.tsx';

export type Choice<T> = { label: string; value: T; tone?: ButtonTone; main?: boolean };
export type Field = { label: string; placeholder: string; hint: string; multiline?: boolean; maxLength?: number };
export type Answer<T> = { value: T; text: string };

type Open = { title: string; text?: string; field?: Field; choices: Choice<any>[]; resolve: (answer: Answer<any> | null) => void };

const dialog = createStore<{ open: Open | null }>({ open: null });

export function ask<T>(options: { title: string; text?: string; field?: Field; choices: Choice<T>[] }): Promise<Answer<T> | null> {
  dialog.get().open?.resolve(null);
  return new Promise((resolve) => dialog.set({ open: { ...options, resolve } }));
}

export const confirmed = (title: string, action: string, text?: string) =>
  ask({ title, text, choices: [{ label: t('ask.cancel'), value: false }, { label: action, value: true, tone: 'danger', main: true }] }).then((answer) => !!answer?.value);

function Dialog({ open }: { open: Open }) {
  const [text, setText] = useState('');
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const close = (answer: Answer<any> | null) => {
    dialog.set({ open: null });
    open.resolve(answer);
  };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const main = open.choices.findIndex((choice) => choice.main);
    buttons.current[main >= 0 ? main : open.choices.length - 1]?.focus();
    return () => {
      if (before?.focus && document.contains(before)) before.focus();
    };
  }, [open]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(null);
        return;
      }
      const typing = ['INPUT', 'TEXTAREA'].includes((event.target as Element).tagName);
      const choice = open.choices[Number(event.key) - 1];
      if (!typing && choice) close({ value: choice.value, text });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  return (
    <div id="ask-overlay" onClick={(event) => event.target === event.currentTarget && close(null)}>
      <div className="ask" role="dialog" aria-modal="true" aria-label={open.title}>
        <div className="jobs-head">
          <b>{open.title}</b>
          <Button tone="ghost" onClick={() => close(null)}>
            esc
          </Button>
        </div>
        {open.text ? <p className="ask-text">{open.text}</p> : null}
        {open.field ? (
          <div className="form secret-fields">
            <label>
              {open.field.label}
              {open.field.multiline ? (
                <textarea rows={4} maxLength={open.field.maxLength} placeholder={open.field.placeholder} aria-label={open.field.label} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && (event.metaKey || event.ctrlKey) && buttons.current[Math.max(open.choices.findIndex((choice) => choice.main), 0)]?.click()} />
              ) : (
                <input maxLength={open.field.maxLength} placeholder={open.field.placeholder} aria-label={open.field.label} value={text} onChange={(event) => setText(event.target.value)} />
              )}
              <span className="hint">{open.field.hint}</span>
            </label>
          </div>
        ) : null}
        <div className="ask-choices">
          {open.choices.map((choice, index) => (
            <Button
              key={choice.label}
              ref={(element) => {
                buttons.current[index] = element;
              }}
              tone={choice.main ? choice.tone || 'primary' : choice.tone}
              className="choice-btn"
              onClick={() => close({ value: choice.value, text: text.trim() })}
            >
              <span className="key">{index + 1}</span>
              {choice.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AskDialog() {
  const open = useSelector(dialog, (state) => state.open);
  return open ? <Dialog open={open} /> : null;
}
