// omac — GitHub in the guided first start (#2096, a step of its own since #2100): the
// one-time code to copy and GitHub's page to type it on (the settings' own sign-in, GithubLogin.tsx), then the choice of
// her repositories, each cloned as a project by the Core and followed here until its clone ends.
import { useState, type FormEvent } from 'react';
import { agoText } from '@omac/cockpit/web/cardWords.ts';
import { agoOf } from '@omac/cockpit/web/deckCard.ts';
import type { GithubLogin } from '@omac/cockpit/web/githubLogin.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { ServiceRow, Waiting, type ServiceState } from './FirstStartParts.tsx';

export type GithubRepo = { repo: string; about: string; pushed: number };
export type ChosenRepo = { repo: string; state: 'cloning' | 'done' | 'failed'; root: string; error: string };
// missing: gh is not on this computer; list: null while it is read, 'ko' when GitHub did not give it; repos: those chosen.
// Who signs the commits on omac's machine, as `omac github identity` says it: proposed while it is missing, a part already set kept.
export type GitIdentity = { known: boolean; name: string; email: string; nameSet: boolean; emailSet: boolean };
export function parseIdentity(output: string | undefined): GitIdentity {
  const said = new Map((output ?? '').split('\n').map((line) => line.split('\t')).map(([key, value = '']) => [key, value]));
  return { known: said.get('state') !== 'missing', name: said.get('name') ?? '', email: said.get('email') ?? '', nameSet: said.has('name_set'), emailSet: said.has('email_set') };
}
// install: the command that brings gh there. identity: to propose, 'read' while it is asked, null when there is nothing to.
export type GithubCard = { state: ServiceState; account: string; missing: boolean; install: string; identity: GitIdentity | 'read' | null; login: GithubLogin | null; choosing: boolean; list: GithubRepo[] | 'ko' | null; repos: ChosenRepo[] };
export type GithubHandlers = {
  github: () => void; githubCancel: () => void; githubCopy: (text: string) => void; githubInstalled: () => void;
  choose: (open: boolean) => void; next: () => void; readRepos: () => void; addRepos: (repos: string[]) => void;
  sign: (name: string, email: string) => Promise<boolean>; signLater: () => void;
};

const SHOWN = 10;
const PICKED = 2;
const nameOf = (repo: string) => repo.split('/')[1] ?? repo;

export const githubOpen = (card: GithubCard) => card.state === 'run' || card.choosing || (card.state === 'ok' && !!card.identity && card.identity !== 'read');

function Missing({ install, on }: { install: string; on: GithubHandlers }) {
  return (
    <div className="fs-more fs-in">
      <p>{t('first.github.missing')}</p>
      <div className="fs-code"><code>{install}</code><button type="button" className="secondary" onClick={() => on.githubCopy(install)}>{t('github_login.copy')}</button></div>
      <div className="fs-acts"><button type="button" className="secondary" onClick={on.githubInstalled}>{t('first.drafts.check')}</button></div>
    </div>
  );
}

function Code({ login, on }: { login: GithubLogin | null; on: GithubHandlers }) {
  if (!login?.code) {
    return <div className="fs-more fs-in"><Waiting text={t('first.claude.starting')} /><div className="fs-acts"><button type="button" className="ghost" onClick={on.githubCancel}>{t('first.svc.cancel')}</button></div></div>;
  }
  return (
    <div className="fs-more fs-in">
      <ol><li>{t('first.github.step_copy')}</li><li>{t('first.github.step_open')}</li></ol>
      <div className="fs-code">
        <output aria-label={t('github_login.code')}>{login.code}</output>
        <button type="button" className="secondary" onClick={() => on.githubCopy(login.code)}>{t('github_login.copy')}</button>
      </div>
      <div className="fs-acts">
        <a className="fs-open" href={login.url} target="_blank" rel="noopener noreferrer">{t('github_login.open')}<Glyph name="external" /></a>
        <button type="button" className="ghost" onClick={on.githubCancel}>{t('first.svc.cancel')}</button>
      </div>
      <Waiting text={t('first.github.waiting')} />
    </div>
  );
}

function Identity({ identity, on }: { identity: GitIdentity; on: GithubHandlers }) {
  const [name, setName] = useState(identity.name);
  const [email, setEmail] = useState(identity.email);
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    if (!(await on.sign(name.trim(), email.trim()))) setSaving(false);
  };
  return (
    <div className="fs-more fs-in">
      <p><b>{t('first.github.identity')}</b></p>
      <p>{t('first.github.identity_why')}{identity.email.endsWith('@users.noreply.github.com') ? ` ${t('first.github.identity_private')}` : ''}</p>
      <form className="fs-identity" onSubmit={(event) => void submit(event)}>
        <label>{t('first.github.identity_name')}<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={100} pattern="[^\-<>][^<>]*" autoComplete="name" spellCheck={false} readOnly={identity.nameSet} /></label>
        <label>{t('first.github.identity_email')}<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={250} autoComplete="email" spellCheck={false} readOnly={identity.emailSet} /></label>
        <div className="fs-acts">
          <button type="submit" className="primary" disabled={saving || !name.trim() || !email.trim()}>{t('first.github.identity_save')}</button>
          <button type="button" className="ghost" onClick={on.signLater}>{t('first.leave')}</button>
        </div>
      </form>
    </div>
  );
}

function Choice({ list, account, chosen, on }: { list: GithubRepo[]; account: string; chosen: ChosenRepo[]; on: GithubHandlers }) {
  const taken = new Set(chosen.filter((one) => one.state !== 'failed').map((one) => one.repo));
  const free = list.filter((one) => !taken.has(one.repo));
  const [picked, setPicked] = useState(() => new Set(free.slice(0, PICKED).map((one) => one.repo)));
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const found = free.filter((one) => `${one.repo} ${one.about}`.toLowerCase().includes(words));
  const toggle = (repo: string) => setPicked((current) => {
    const next = new Set(current);
    if (!next.delete(repo)) next.add(repo);
    return next;
  });
  // One picked, then hidden by the search or beyond the ten shown, stays in sight: what is added is always seen.
  const shown = [...new Set([...found.slice(0, SHOWN), ...free.filter((one) => picked.has(one.repo))])];
  if (!free.length) return <><p>{t('first.github.no_repo')}</p><div className="fs-acts"><button type="button" className="secondary" onClick={() => on.choose(false)}>{t('github_login.close')}</button></div></>;
  return (
    <>
      <p><b>{t('first.github.which')}</b></p>
      <p>{t('first.github.each')}</p>
      {free.length > SHOWN ? <input className="fs-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('first.github.search')} placeholder={t('first.github.search')} /> : null}
      <div className="fs-repos" role="group" aria-label={t('first.github.which')}>
        {shown.map(({ repo, about, pushed }) => {
          const owner = repo.split('/')[0];
          const sub = [owner === account ? '' : owner, about].filter(Boolean).join(' · ');
          return (
            <label key={repo}>
              <input type="checkbox" checked={picked.has(repo)} onChange={() => toggle(repo)} />
              <span><b>{nameOf(repo)}</b>{sub ? <small>{sub}</small> : null}</span>
              {pushed ? <em>{agoText(agoOf(pushed, Date.now() / 1000), pushed)}</em> : null}
            </label>
          );
        })}
        {words && !found.length ? <p>{t('first.github.none_found')}</p> : null}
      </div>
      <div className="fs-acts">
        <button type="button" className="primary" disabled={!picked.size} onClick={() => on.addRepos([...picked])}>{picked.size ? tn('first.github.add', picked.size) : t('first.github.pick')}</button>
        <button type="button" className="ghost" onClick={chosen.length ? () => on.choose(false) : on.next}>{chosen.length ? t('first.svc.cancel') : t('first.leave')}</button>
      </div>
    </>
  );
}

// The clones under way or failed; nothing left to say once they are all there: the row's own line names them.
function Clones({ repos, on }: { repos: ChosenRepo[]; on: GithubHandlers }) {
  return (
    <div className="fs-more fs-in">
      <ul className="fs-clones">
        {repos.map(({ repo, state, error }) => (
          <li key={repo}>
            <div><b>{nameOf(repo)}</b>{state === 'failed' ? <small role="alert">{error || t('first.github.cut')}</small> : null}</div>
            {state === 'done' ? <span className="fs-state good"><Glyph name="check" />{t('first.github.added')}</span>
              : state === 'cloning' ? <span className="fs-state run"><i className="fs-spin" />{t('first.github.adding')}</span>
                : <button type="button" className="secondary" onClick={() => on.addRepos([repo])}>{t('first.svc.retry')}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Repos({ card, on }: { card: GithubCard; on: GithubHandlers }) {
  const { list, choosing, repos, account, identity } = card;
  if (identity === 'read' && choosing) return <div className="fs-more fs-in"><Waiting text={t('first.github.reading')} /></div>;
  if (identity && identity !== 'read') return <Identity identity={identity} on={on} />;
  if (choosing) {
    return (
      <div className="fs-more fs-in">
        {list === null ? <Waiting text={t('first.github.reading')} />
          : list === 'ko' ? <>{t('first.github.list_ko')}<div className="fs-acts"><button type="button" className="primary" onClick={on.readRepos}>{t('first.svc.retry')}</button><button type="button" className="ghost" onClick={on.next}>{t('first.leave')}</button></div></>
            : <Choice list={list} account={account} chosen={repos} on={on} />}
      </div>
    );
  }
  if (repos.some((one) => one.state !== 'done')) return <Clones repos={repos} on={on} />;
  return <div className="fs-acts"><button type="button" className="ghost" onClick={() => on.choose(true)}>{repos.length ? t('first.github.choose_more') : t('first.github.choose')}</button></div>;
}

export function GithubRow({ card, on }: { card: GithubCard; on: GithubHandlers }) {
  const added = card.repos.filter((one) => one.state === 'done').map((one) => nameOf(one.repo));
  const sub = (card.state === 'ok' && [card.account, added.join(', ')].filter(Boolean).join(' · ')) || t('first.github.desc');
  return (
    <ServiceRow logos={['github']} name="GitHub" state={card.missing ? 'unready' : card.state} sub={sub} onConnect={on.github}
      opened={card.missing ? '' : card.state === 'run' ? (card.login?.code ? 'code' : 'start') : card.identity && card.identity !== 'read' && card.state === 'ok' ? 'identity' : card.choosing ? (card.list ? 'list' : 'read') : ''}>
      {card.missing ? <Missing install={card.install} on={on} /> : null}
      {!card.missing && card.state === 'run' ? <Code login={card.login} on={on} /> : null}
      {!card.missing && card.state === 'ko' ? (
        <div className="fs-more bad fs-in" role="alert">{t('first.github.ko')}
          <div className="fs-acts"><button type="button" className="primary" onClick={on.github}>{t('first.svc.retry')}</button><button type="button" className="ghost" onClick={on.githubCancel}>{t('first.svc.cancel')}</button></div>
        </div>
      ) : null}
      {card.state === 'ok' ? <Repos card={card} on={on} /> : null}
    </ServiceRow>
  );
}
