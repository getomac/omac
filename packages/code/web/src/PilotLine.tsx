// omac — the quiet line a thread shows when you give it a task, give it to another or take it out (#2040): written by the
// Core (packages/code/core/taskPilots.ts) among the thread's messages, said here in your language.
import type { ReactNode } from 'react';
import type { Message } from '@omac/cockpit/web/conversation/index.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import './PilotLine.css';

type Pilot = { said: 'given' | 'moved' | 'out'; number: string; title: string; to?: string };
export const pilotOfNote = (message: Message): Pilot | undefined => (message as Message & { pilot?: Pilot }).pilot;

const MARK = '\u0000';
// TEXT with each mark replaced by one of NAMES, in bold.
const named = (text: string, names: string[]): ReactNode[] => text.split(MARK).flatMap((part, at) => (at ? [<b key={at}>{names[at - 1]}</b>, part] : [part]));

export function PilotLine({ message }: { message: Message }) {
  const pilot = pilotOfNote(message);
  if (!pilot) return null;
  const task = [pilot.number, pilot.title].filter(Boolean).join(' ');
  const short = pilot.number || pilot.title;
  return (
    <div className="pilot-line">
      <Glyph name="give" />
      <span>{pilot.said === 'given' ? named(t('thread.pilot.given', { task: MARK }), [task])
        : pilot.said === 'moved' ? named(t('thread.pilot.moved', { task: MARK, thread: MARK }), [short, pilot.to ?? ''])
          : named(t('thread.pilot.out', { task: MARK }), [short])}</span>
    </div>
  );
}
