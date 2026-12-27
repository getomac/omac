import { useEffect, useMemo, useState } from 'react';
import { Composer, IssueLinks, TranscriptRows, type IssueLinksValue } from '@omac/cockpit/web/conversation/index.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { machines } from '@omac/cockpit/web/Machines.tsx';
import type { Message } from '@omac/cockpit/web/types.ts';
import { type MachineFacts, MachineChipView, MachinePill, machineMentions } from './MachineMention.tsx';
import { machineNamed, machineOptions } from './machineMention.ts';

const WORKERS = [{ name: 'ax-perso', online: true }, { name: 'mac-mini', online: false }, { name: 'studio', online: true }];
const OPTIONS = machineOptions(WORKERS, 'vps', 'ax-perso');
const AT = 1795400000;
const HERE = 'a1b2c3d4e5f6a7b8c9d0';

// The stores the card and the chip read (MachineMention.tsx): workers on, the paired ones and this server's omac.
export function useDemoMachines() {
  useEffect(() => {
    domains.set({ workers: true, vpsLabel: '' });
    machines.set({
      at: AT,
      data: {
        enabled: true, here: { omac: { commit: HERE, date: '2026-12-09T08:00:00Z' }, protocol: 3, silent: 60, lost: 600, offlineWarn: 345600 },
        workers: WORKERS.map((one) => ({ name: one.name, seenAt: one.online ? AT : AT - 4000, online: one.online, inventory: { omac: { commit: one.name === 'studio' ? '0f9e8d7c6b5a' : HERE, date: '2026-12-01T08:00:00Z' } }, update: null })),
      },
    });
  }, []);
}

function MentionComposer({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const mentions = useMemo(() => machineMentions(OPTIONS), []);
  return (
    <Composer
      value={value}
      onChange={setValue}
      onSend={() => setValue('')}
      placeholder="Écrire au compagnon"
      mentions={mentions}
      before={<button type="button" className="ghost attach" aria-label="Joindre"><Glyph name="attach" /></button>}
      labels={{ send: 'Envoyer', sendLabel: 'Envoyer', sendTitle: 'Envoyer (Entrée)', sendIcon: <Glyph name="send" /> }}
    />
  );
}

const SENT: Message[] = [
  { id: 'm1', role: 'user', text: 'Lance un agent sur @ax-perso et dis-moi quand la PR est prête.', time: AT },
  { id: 'm2', role: 'assistant', text: 'Je propose la tâche sur **ax-perso** : la carte est dans tes décisions.', time: AT + 20 },
];
const LINKS: IssueLinksValue = {
  scope: { root: '/demo/shop', repo: '', tasks: [] }, taskHref: () => '#', openTask: () => undefined,
  mention: (name) => { const machine = machineNamed(name, OPTIONS); return machine ? <MachinePill name={`@${machine.name}`} /> : null; },
};

function Chip({ facts }: { facts: MachineFacts }) {
  const [open, setOpen] = useState(true);
  return <div style={{ minHeight: 260, display: 'flex', alignItems: 'flex-start' }}><MachineChipView facts={facts} open={open} onOpen={setOpen} /></div>;
}

export const machineMentionDemos: Demo[] = [
  {
    id: 'machine-mention', title: '@machine in the companion\'s chat',
    note: '#1746: @ lists this server and the paired workers, the computer with its state\'s dot (green online, grey offline), « Par défaut » on the project\'s; typing filters, ↑/↓ Enter Escape. The machine picked is a pill in the text, taken away whole by one Backspace.',
    render: () => <MentionComposer initial="Lance un agent sur @" />,
  },
  {
    id: 'machine-mention-pill', title: '@machine picked, in the field',
    note: 'The machine picked: a pill in the sentence, the rest typed after it.',
    render: () => <MentionComposer initial="Lance un agent sur @ax-perso et dis-moi quand la PR est prête" />,
  },
  {
    id: 'machine-mention-sent', title: '@machine in a message sent',
    note: 'The message sent keeps @ax-perso, drawn as a pill; the companion reads it with an [omac] line the chat hides.',
    render: () => <IssueLinks.Provider value={LINKS}><TranscriptRows messages={SENT} lang={language()} /></IssueLinks.Provider>,
  },
  {
    id: 'machine-where', title: 'Where this task runs',
    note: 'Beside a task\'s field, read only: its machine, its state and the omac it runs, its gap to this server said.',
    render: () => <Chip facts={{ name: 'studio', here: false, online: true, version: '0f9e8d7', gap: t('machines.gap.other') }} />,
  },
  {
    id: 'machine-where-offline', title: 'Where this task runs, offline',
    note: 'A worker that stopped answering: its state in red, the task stays on it.',
    render: () => <Chip facts={{ name: 'mac-mini', here: false, online: false, version: 'a1b2c3d', gap: '' }} />,
  },
];
