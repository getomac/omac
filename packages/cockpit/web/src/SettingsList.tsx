// Settings' list on a phone (#1765, #2022): the five groups, then the cockpit's pages, a line each; each opens its page, whose
// search covers every group. Wide, the settings carry their own navigation (Settings.tsx) and this list is not shown. Kept
// apart from the pages (Settings.tsx), which load on demand (the code brick's Detail.tsx) and stay out of the page's first load.
import { useEffect } from 'react';
import { t } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import { Line } from './Lines.tsx';
import { loadSettings } from './settings.ts';
import { settingsCatalog } from './settingsCatalog.ts';
import { selectItem } from './ui.ts';
import './Settings.css';

function Entry({ icon, title, note, onOpen }: { icon: IconName; title: string; note: string; onOpen: () => void }) {
  return <Line lead={<Glyph name={icon} />} title={title} sub={note} full={note} end={<Glyph name="chevron" className="aside" />} onClick={onOpen} />;
}

export function SettingsList() {
  useEffect(() => void loadSettings(), []);
  return (
    <div className="settings-home">
      <header className="view-bar"><h1>{t('rg.title')}</h1></header>
      {settingsCatalog().map((group) => <Entry key={group.id} icon={group.icon} title={group.title} note={group.note} onOpen={() => selectItem('omac', group.id)} />)}
      <h2 className="ld-label">{t('rg.cockpit')}</h2>
      <Entry icon="page" title={t('settings.design.title')} note={t('settings.design.note')} onOpen={() => selectItem('design', 'design')} />
      <Entry icon="journal" title={t('settings.changelog.title')} note={t('settings.changelog.note')} onOpen={() => selectItem('changelog', 'changelog')} />
    </div>
  );
}
