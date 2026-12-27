import { useState } from 'react';
import type { Demo } from './ds/demos.ts';
import { Glyph } from './icons.tsx';
import { Line, LinesHead, LinesMore, SearchField, Toggle } from './Lines.tsx';
import { ProjectIcon } from './ProjectIcon.tsx';
import { ServiceLogo } from './ServiceLogo.tsx';

const nothing = () => {};

function Controls() {
  const [query, setQuery] = useState('');
  const [on, setOn] = useState(true);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, maxWidth: 420 }}>
      <div style={{ flex: 1 }}><SearchField value={query} placeholder="Chercher un réglage" hint="/" onChange={setQuery} /></div>
      <Toggle on={on} label="Masquer les commandes" onChange={setOn} />
      <Toggle on={false} label="Indisponible ici" disabled onChange={nothing} />
    </div>
  );
}

export const linesDemos: Demo[] = [
  {
    id: 'lines', title: 'Line, LinesHead',
    note: 'What the pages are drawn with (#2022): no card, a head on a hairline (an icon or a service\'s logo, a title of 14 px, a count in --dim or citron when it waits on you, where it leads on the right), then lines parted by hairlines, one strong information each: its title on one line, whole in the tooltip, 13 px under it, an age at the end. The pointer lights a line 10 px past its words. BAR is a colour (a meeting\'s project), OFF is over, TIGHT a title alone.',
    render: () => (
      <div className="ds-stack" style={{ maxWidth: 520, padding: '0 10px' }}>
        <section>
          <LinesHead icon="inbox" title="À traiter" count={3} warn action={<LinesMore label="Tout voir" onClick={nothing} />} />
          <Line lead={<ProjectIcon name="Boutique" size={22} />} title="Répondre à Claire sur la date de mise en ligne" sub="Brouillon Gmail · Boutique" end="22 min" onClick={nothing} />
          <Line lead={<ProjectIcon name="Atelier" size={22} />} title="Accepter le comité de suivi" sub="Agenda · Atelier" end="2 h" onClick={nothing} />
          <p className="ln-note">Encore 1 dans À traiter</p>
        </section>
        <section>
          <LinesHead mark={<ServiceLogo service="calendar" size={16} />} title="Agenda" count="aujourd’hui" action={<LinesMore out label="Google Agenda" onClick={nothing} />} />
          <Line bar="var(--project-10)" title="Revue du matin" sub="jusqu’à 09:45" end="09:00" off onClick={nothing} />
          <Line bar="var(--project-7)" title="Atelier maquettes" sub="jusqu’à 15:00 · 4 personnes" end="14:00" onClick={nothing} />
          <Line tight lead={<Glyph name="check" />} title="Une ligne serrée, lue seulement" end="ven." />
        </section>
      </div>
    ),
  },
  {
    id: 'search-toggle', title: 'SearchField, Toggle',
    note: 'The one search field (34 px, 37 in the panel, 40 on a phone: a hairline, the accent once focused; Escape empties it; its key at its end, wide) and the one switch (30 × 18 px, the accent when on).',
    render: () => <Controls />,
  },
];
