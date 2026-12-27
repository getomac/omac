import { useEffect, useRef, useState } from 'react';
import { api, noAnswer } from './api.ts';
import { t } from './i18n.ts';
import { createStore, useSelector } from './store.ts';
import { Button } from './Button.tsx';

type Result = { ok: boolean; output?: string };
// fields: plain lines asked beside the secret (an APNs key's Key ID and Team ID), given to set in their order.
type Field = { label: string; placeholder?: string; pattern?: RegExp };
type Options = { title: string; label: string; text?: string; action?: string; withKey?: boolean; fields?: Field[]; set: (value: string, name: string, fields: string[]) => Promise<Result> };
type Open = Options & { resolve: (result: Result | null) => void };

const box = createStore<{ open: Open | null }>({ open: null });

export function secretPrompt(options: Options): Promise<Result | null> {
  box.get().open?.resolve(null);
  return new Promise((resolve) => box.set({ open: { ...options, resolve } }));
}

export const secretCall = (verb: string, args: string[], secret: string): Promise<Result> => api('/api/secret', { verb, args, secret });

function Prompt({ open }: { open: Open }) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [fields, setFields] = useState<string[]>(() => (open.fields ?? []).map(() => ''));
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const close = (result: Result | null) => {
    setValue('');
    box.set({ open: null });
    open.resolve(result);
  };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    first.current?.focus();
    return () => {
      if (before?.focus && document.contains(before)) before.focus();
    };
  }, []);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const key = name.trim();
    const given = fields.map((field) => field.trim());
    if ((open.withKey && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) || !value) return;
    if ((open.fields ?? []).some((field, i) => !given[i] || (field.pattern && !field.pattern.test(given[i])))) return setError(t('secret.fields'));
    setSending(true);
    let result: Result;
    try {
      result = await open.set(value, key, given);
    } catch (failure) {
      result = { ok: false, output: (failure as Error).message === 'token' ? '' : noAnswer(failure) };
    }
    setSending(false);
    if (result.ok) return close(result);
    setValue('');
    setError(result.output || t('secret.refused'));
  };
  return (
    <div id="ask-overlay" onClick={(event) => (event.target as Element).id === 'ask-overlay' && close(null)}>
      <form className="ask secret" role="dialog" aria-modal="true" aria-label={open.title} autoComplete="off" onSubmit={submit}>
        <div className="jobs-head">
          <b>{open.title}</b>
          <Button type="button" tone="ghost" onClick={() => close(null)}>
            esc
          </Button>
        </div>
        {open.text ? <p className="ask-text">{open.text}</p> : null}
        <div className="form secret-fields">
          {open.withKey ? (
            <label>
              {t('secret.name')}
              <input ref={first} autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="STRIPE_KEY" value={name} onChange={(event) => setName(event.target.value)} />
            </label>
          ) : null}
          {(open.fields ?? []).map((field, i) => (
            <label key={field.label}>
              {field.label}
              <input
                ref={i === 0 && !open.withKey ? first : undefined}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder={field.placeholder}
                value={fields[i]}
                onChange={(event) => setFields(fields.map((was, at) => (at === i ? event.target.value : was)))}
              />
            </label>
          ))}
          <label>
            {open.label}
            <input
              ref={open.withKey || open.fields?.length ? undefined : first}
              type="password"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={open.label}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            <span className="hint">{t('secret.hint')}</span>
          </label>
        </div>
        {error ? <p className="ask-text bad">{error}</p> : null}
        <div className="ask-choices">
          <button type="button" onClick={() => close(null)}>
            {t('ask.cancel')}
          </button>
          <Button type="submit" tone="primary" disabled={sending}>
            {open.action || t('secret.send')}
          </Button>
        </div>
      </form>
    </div>
  );
}

export function SecretDialog() {
  const open = useSelector(box, (state) => state.open);
  return open ? <Prompt open={open} /> : null;
}
