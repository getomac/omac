// Pieces of the settings drawn by the rows of Settings (#1765): a device's pairing link and QR, the idle worktrees to free,
// omac doctor's report.
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { t, tn } from './i18n.ts';
import { sizeOfKb } from './sizes.ts';
import { Chip } from './List.tsx';
import { duration } from './model.ts';
import { settingCall } from './settings.ts';
import { keyedRows, tsvRows } from './SettingsParts.tsx';
import { useLoaded } from './hooks.ts';
import { Button } from './Button.tsx';
import { QrCode } from './QrCode.tsx';

export function ShareLink({ name, hide }: { name: string; hide: () => void }) {
  const [share] = useLoaded(async () => {
    const result = await settingCall('share', [name]);
    if (!result) hide();
    return result ? keyedRows(result.output) : null;
  }, [name]);
  const link = useRef<HTMLInputElement>(null);
  if (!share) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.current?.value ?? '');
    } catch {
      link.current?.focus();
      link.current?.select();
      if (!document.execCommand('copy')) return toast(t('share.copy_failed'), true);
    }
    toast(t('share.copied'));
  };
  return (
    <>
      <div className="phone-setup">
        {share.url ? <QrCode text={share.url} label={t('share.qr_alt', { name })} /> : null}
        <div className="share-actions">
          <input ref={link} readOnly className="phone-topic" value={share.url || ''} onFocus={(event) => event.target.select()} />
          <div className="flow">
            <Button tone="primary" onClick={() => void copy()}>{t('share.copy')}</Button>
            <button onClick={hide}>{t('share.hide')}</button>
          </div>
        </div>
      </div>
      <p className="none">{t('share.shown_once', { name })}</p>
      {share.local ? <p className="none bad">{t('share.local')}</p> : null}
    </>
  );
}

export function DiskBody() {
  const [rows, setRows] = useState<string[][] | null>(null);
  const load = useCallback(async () => {
    const listed = await settingCall('idle');
    setRows(listed ? tsvRows(listed.output) : []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (verb: string, path: string, title: string, action: string) => {
    if (!(await confirmed(title, action))) return;
    const done = await settingCall(verb, [path]);
    if (done?.output) toast(done.output);
    void load();
  };
  return (
    <>
      {rows === null ? (
        <div className="placeholder">omac running --idle…</div>
      ) : (
        <div className="panel proof">
          {rows.length ? (
            <ul className="rows">
              {rows.map(([path, project, branch, committed, , size, freeable, dirty, unpushed]) => {
                const kept = dirty === '1' ? t('disk.dirty') : Number(unpushed) ? tn('disk.unpushed', Number(unpushed)) : '';
                return (
                  <li key={path}>
                    <span className="grow" title={path}>
                      {`${project} · ${branch}`}
                      <span className="dim">{` — ${t('disk.last_commit', { age: duration(committed) })}, ${sizeOfKb(Number(size))}`}</span>
                      {kept ? <div className="fix">{kept}</div> : null}
                    </span>
                    <Chip chip={{ text: t('disk.to_free', { size: sizeOfKb(Number(freeable)) }), tone: Number(freeable) ? 'warn' : 'dim' }} />
                    <button disabled={!Number(freeable)} onClick={() => void run('idle-free', path, t('disk.free_confirm', { branch }), t('disk.free'))}>{t('disk.free')}</button>
                    <Button tone="danger" title={kept} disabled={!!kept} onClick={() => void run('idle-remove', path, t('disk.remove_confirm', { branch }), t('disk.remove'))}>{t('disk.remove')}</Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="none">{t('disk.empty')}</p>
          )}
        </div>
      )}
    </>
  );
}

export function DoctorOutput({ text }: { text: string }) {
  const marks: Record<string, string> = { '✓': 'good', '!': 'warn', '✗': 'bad' };
  type Block = { kind: 'title' | 'note'; text: string } | { kind: 'rows'; rows: { mark: string; what: string; detail?: string; fixes: string[] }[] };
  const blocks: Block[] = [];
  let rows: Extract<Block, { kind: 'rows' }> | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const item = line.match(/^ {2}(✓|!|✗) (.*)$/);
    if (/^\S/.test(line)) {
      rows = null;
      blocks.push({ kind: /problem|All good/.test(line) ? 'note' : 'title', text: line });
    } else if (item) {
      if (!rows) {
        rows = { kind: 'rows', rows: [] };
        blocks.push(rows);
      }
      const [what, detail] = item[2].split(' — ');
      rows.rows.push({ mark: item[1], what, detail, fixes: [] });
    } else if (rows?.rows.length) rows.rows[rows.rows.length - 1].fixes.push(line.trim());
  }
  if (!blocks.length) return <p className="none">{t('doctor.nothing')}</p>;
  return (
    <>
      {blocks.map((block, index) =>
        block.kind === 'rows' ? (
          <ul key={index} className="rows">
            {block.rows.map((row, at) => (
              <li key={at}>
                <span className={`mark ${marks[row.mark]}`}>{row.mark}</span>
                <span className="grow">
                  {row.what}
                  {row.detail ? <span className="dim">{` — ${row.detail}`}</span> : null}
                  {row.fixes.map((fix, fixAt) => (
                    <div key={fixAt} className="fix">{fix}</div>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        ) : block.kind === 'note' ? (
          <p key={index} className="none">{block.text}</p>
        ) : (
          <h3 key={index}>{block.text}</h3>
        ),
      )}
    </>
  );
}
