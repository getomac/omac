// omac — what she follows in the guided first start (#1896, #2100): her clients and projects, or what matters at home. She names them,
// each comes back with the Gmail label omac proposes, she corrects, renames, removes or adds, then confirms: nothing is
// kept before. Without Google, or when her labels cannot be read, the names alone.
import { useState, type CSSProperties, type FormEvent } from 'react';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { clientColor } from './FirstStartParts.tsx';

export type ClientRow = { id: number; name: string; label: string };
export type LabelCount = { count: number; more: boolean };
// ask: she names them; look: her labels are being read; edit: the proposals; save: confirmed, on their way.
export type ClientsCard = {
  state: 'ask' | 'look' | 'edit' | 'save';
  said: string;
  google: 'ok' | 'absent' | 'failed';
  labels: string[];
  counts: Record<string, LabelCount>;
  rows: ClientRow[];
};
export type ClientsHandlers = {
  named: (text: string) => void;
  rows: (rows: ClientRow[]) => void;
  label: (id: number, label: string) => void;
  add: () => void;
  confirm: () => void;
  none: () => void;
};

const named = (rows: ClientRow[]) => rows.map((row) => row.name.trim().toLowerCase()).filter(Boolean);

function countOf(row: ClientRow, counts: Record<string, LabelCount>) {
  if (!row.label) return t('first.clients.no_label_note');
  const found = counts[row.label];
  if (!found) return '';
  return found.more ? t('first.clients.mails_more', { n: found.count }) : tn('first.clients.mails', found.count);
}

function Row({ row, place, card, on }: { row: ClientRow; place: number; card: ClientsCard; on: ClientsHandlers }) {
  const labels = card.google === 'ok';
  const name = row.name.trim();
  return (
    <div className={`fs-match${labels ? '' : ' plain'}`}>
      <div className="fs-client">
        <i style={{ '--c': name ? clientColor(place) : 'var(--line-strong)' } as CSSProperties} />
        <input value={row.name} maxLength={80} aria-label={t('first.clients.name')} placeholder={t('first.clients.name')} autoFocus={!row.name}
          onChange={(event) => on.rows(card.rows.map((one) => (one.id === row.id ? { ...one, name: event.target.value } : one)))} />
        <button type="button" className="ghost fs-drop" aria-label={t('first.clients.remove', { name: name || t('first.clients.name') })} onClick={() => on.rows(card.rows.filter((one) => one.id !== row.id))}><Glyph name="close" /></button>
      </div>
      {labels ? (
        <>
          <div>
            <select value={row.label} aria-label={t('first.clients.label_of', { name: name || t('first.clients.name') })} onChange={(event) => on.label(row.id, event.target.value)}>
              <option value="">{t('first.clients.no_label')}</option>
              {card.labels.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
            <small>{countOf(row, card.counts)}</small>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Ask({ said, looking, daily, on }: { said: string; looking: boolean; daily: boolean; on: ClientsHandlers }) {
  const [text, setText] = useState(said);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() && !looking) on.named(text.trim());
  };
  return (
    <form className="fs-ask" onSubmit={submit}>
      <label htmlFor="fs-clients">{t('first.clients.field')}</label>
      <textarea id="fs-clients" rows={4} value={text} maxLength={5000} disabled={looking} placeholder={daily ? t('first.clients.placeholder_daily') : t('first.clients.placeholder')} onChange={(event) => setText(event.target.value)} />
      <div className="fs-acts">
        <button type="submit" className="primary" disabled={!text.trim() || looking}>{t('first.go_on')}</button>
        <button type="button" className="ghost" disabled={looking} onClick={on.none}>{t('first.clients.none')}</button>
      </div>
      {looking ? <p className="fs-wait" role="status"><i className="fs-spin" />{t('first.clients.looking')}</p> : null}
    </form>
  );
}

export function Clients({ card, daily, on }: { card: ClientsCard; daily: boolean; on: ClientsHandlers }) {
  const names = named(card.rows);
  const twice = new Set(names).size < names.length;
  if (card.state === 'ask' || card.state === 'look') return <Ask said={card.said} looking={card.state === 'look'} daily={daily} on={on} />;
  return (
    <div className="fs-in">
      {card.google === 'ok' && card.rows.length ? <div className="fs-heads"><span>{t('first.clients.client')}</span><span>{t('first.clients.label')}</span></div> : null}
      <div className="fs-rows">{card.rows.map((row, place) => <Row key={row.id} row={row} place={place} card={card} on={on} />)}</div>
      {twice ? <p className="fs-twice" role="alert">{t('first.clients.twice')}</p> : null}
      <div className="fs-acts fs-foot">
        <button type="button" className="primary" disabled={twice || card.state === 'save'} onClick={on.confirm}>{card.google === 'absent' ? t('first.clients.keep') : t('first.clients.confirm')}</button>
        <button type="button" className="ghost" onClick={on.add}>{t('first.clients.add')}</button>
        {card.google === 'failed' ? <button type="button" className="ghost" onClick={() => on.named(card.said)}>{t('first.clients.reread')}</button> : null}
      </div>
    </div>
  );
}
