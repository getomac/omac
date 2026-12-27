import { useState } from 'react';
import type { Demo } from './ds/demos.ts';
import { Section } from './Settings.tsx';
import { settings } from './settings.ts';
import { type CatalogSection, settingsCatalog } from './settingsCatalog.ts';
import './Settings.css';

// Settings › Notifications as the page draws it (its catalog rows, Section, ConfigRow), on a demo settings store; the rows
// of the devices (Web Push, ntfy, APNs) are left out: they read the server.
function notifications(cardsOnly: '' | '0'): CatalogSection {
  const section = settingsCatalog().flatMap((group) => group.sections).find((one) => one.id === 'notifications')!;
  const rows = section.rows.filter((row) => !row.widget || row.widget === 'notify-events');
  const keys = rows.flatMap((row) => [row.key, ...(row.keys ?? [])]).filter((key): key is string => !!key);
  const values: Record<string, string> = { OMAC_NOTIFY_CARDS_ONLY: cardsOnly };
  settings.set({ data: { settings: keys.map((key) => ({ key, value: values[key] ?? '', default: key === 'OMAC_NOTIFY_CARDS_ONLY' ? '1' : '' })), prefs: {} } });
  return { ...section, rows };
}

// The store is set once, before the rows that read it mount.
function Notifications({ cardsOnly, target = '' }: { cardsOnly: '' | '0'; target?: string }) {
  const [section] = useState(() => notifications(cardsOnly));
  return <div className="rg-page"><Section section={section} adding={false} target={target} /></div>;
}

export const notifyCardsOnlyDemos: Demo[] = [
  {
    id: 'notify-cards-only', title: 'Only a card of To do rings',
    note: "Settings › Notifications (#1900), by default: only a card of To do rings (a proposal, a task's plan, question or permission, a card put off that comes back); the rest is read without ringing. The former way's two rows are not shown.",
    render: () => <Notifications cardsOnly="" />,
  },
  {
    id: 'notify-cards-only-off', title: 'Every event rings, as before',
    note: "Settings › Notifications (#1900), the row turned off: the former way comes back with its two rows, only when you are needed and the events (under Advanced), every one listed, the inbox and the cards put off too.",
    render: () => <Notifications cardsOnly="0" target="notify-events" />,
  },
];
