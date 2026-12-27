import { type FormEvent, type ReactNode, useState } from 'react';
import type { TestAccount } from '@omac/code/testAccount.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Loader } from '@omac/cockpit/web/Loader.tsx';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { SaveMark, type Saved } from '@omac/cockpit/web/SaveMark.tsx';
import { Field } from '@omac/cockpit/web/SettingsParts.tsx';
import './TestAccount.css';

// A project's test account (#2060): the login and the password the browsers of its agents and of the QA type, saved or not.
// The password never comes back from the server: its field is empty, and says it is kept. `editor` is the whole env file, for
// an account of more than two fields, opened under the form.
type Props = {
  account: TestAccount | null; mark?: Saved; editor: ReactNode; editing: boolean;
  onEdit: (open: boolean) => void; onSave: (login: string, password: string) => Promise<boolean>; onRemove: () => void;
};

export function TestAccountForm({ account, mark, editor, editing, onEdit, onSave, onRemove }: Props) {
  return (
    <div className="panel test-account">
      <div className="test-account-head">
        <h3>{t('test_account.title')}</h3>
        {account ? <Pill tone={account.saved ? 'good' : 'dim'}>{account.saved ? t('test_account.saved') : t('test_account.none')}</Pill> : null}
      </div>
      <p className="none">{t('test_account.note')}</p>
      {!account ? <Loader label={t('loader.file')} /> : editing ? editor
        : <Fields key={`${account.loginKey} ${account.login} ${account.password}`} account={account} mark={mark} onEdit={onEdit} onSave={onSave} onRemove={onRemove} />}
    </div>
  );
}

function Fields({ account, mark, onEdit, onSave, onRemove }: Omit<Props, 'account' | 'editor' | 'editing'> & { account: TestAccount }) {
  const [login, setLogin] = useState(account.login);
  const [password, setPassword] = useState('');
  const busy = mark?.state === 'busy';
  const name = login.trim();
  const ready = !!name && (account.password || !!password) && (name !== account.login || !!password);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (ready && !busy && (await onSave(name === account.login ? '' : name, password))) setPassword('');
  };
  return (
    <form className="form" autoComplete="off" onSubmit={submit}>
      <Field label={t('test_account.login')}>
        <input autoComplete="off" autoCapitalize="off" spellCheck={false} value={login} placeholder={t('test_account.login_placeholder')} onChange={(event) => setLogin(event.target.value)} />
      </Field>
      <Field label={t('test_account.password')}>
        <input type="password" autoComplete="new-password" value={password} placeholder={account.password ? t('test_account.password_kept') : ''} onChange={(event) => setPassword(event.target.value)} />
      </Field>
      {account.others.length ? <p className="none">{t('test_account.others', { names: account.others.join(', ') })}</p> : null}
      <div className="flow aligned">
        <Button type="submit" tone="primary" disabled={!ready || busy}>{t('test_account.save')}</Button>
        {account.saved ? <Button type="button" disabled={busy} onClick={onRemove}>{t('test_account.remove')}</Button> : null}
        <Button type="button" tone="ghost" disabled={busy} onClick={() => onEdit(true)}>{t('test_account.edit')}</Button>
        <SaveMark mark={mark} />
      </div>
    </form>
  );
}
