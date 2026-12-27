// omac — what she hands to omac (#2100, docs/mockups/premier-demarrage-usage.html): three answers, several at once. It
// sets the steps beside as they are ticked, their order and their words, never what omac can do.
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import type { Use } from './firstStartPath.ts';

export type UsageHandlers = { use: (use: Use) => void; handed: (uses: Use[]) => void };
const ANSWERS: [Use, () => string, () => string][] = [
  ['code', () => t('first.use.code'), () => t('first.use.code_sub')],
  ['projects', () => t('first.use.projects'), () => t('first.use.projects_sub')],
  ['daily', () => t('first.use.daily'), () => t('first.use.daily_sub')],
];

export function Usage({ uses, saving, on }: { uses: Use[]; saving: boolean; on: UsageHandlers }) {
  return (
    <>
      <div className="fs-uses" role="group" aria-label={t('first.use.label')}>
        {ANSWERS.map(([use, name, sub]) => (
          <button key={use} type="button" className="fs-use" aria-pressed={uses.includes(use)} onClick={() => on.use(use)}>
            <span className="fs-tick"><Glyph name="check" /></span>
            <span><b>{name()}</b><small>{sub()}</small></span>
          </button>
        ))}
      </div>
      <div className="fs-acts">
        <button type="button" className="primary" disabled={!uses.length || saving} onClick={() => on.handed(uses)}>{t('first.go_on')}</button>
        <button type="button" className="ghost" disabled={saving} onClick={() => on.handed(['daily'])}>{t('first.use.unsure')}</button>
      </div>
    </>
  );
}
