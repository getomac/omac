import { useMemo, useState } from 'react';
import { spokenSentences, toSpeech } from '../conversation/speech.ts';
import type { Demo } from '../ds/demos.ts';
import { ListenBarView, ListenButtonView, ReadAloudView, type BarState, type ButtonState } from './Listen.tsx';
import { PhononRowView, VoiceRowView } from './ListenSettings.tsx';
import type { ListenServer } from './phonon.ts';
import { speechWords } from './words.ts';

const nothing = () => {};
const ACTIONS = { toggle: nothing, next: nothing, stop: nothing, rate: nothing, dismiss: nothing, deviceVoice: nothing, settings: nothing, autoOff: nothing };
const BAR: BarState = { status: 'playing', when: '17:28', sentence: 2, sentences: 7, waiting: 0, rate: 1, progress: null, failure: null, listening: false };

function Buttons() {
  const states: ButtonState[] = ['idle', 'loading', 'playing', 'paused'];
  return (
    <div className="listen-demo">
      {states.map((state) => (
        <div key={state} className="j-row agent">
          <div className="j-acts"><ListenButtonView state={state} onClick={nothing} /></div>
        </div>
      ))}
    </div>
  );
}

function Bars() {
  const [rate, setRate] = useState(1);
  const rows: BarState[] = [
    { ...BAR, rate },
    { ...BAR, status: 'paused', waiting: 2, rate },
    { ...BAR, status: 'loading', sentences: 0, progress: { loaded: 31_000_000, total: 78_000_000 } },
    { ...BAR, status: 'loading', sentences: 0 },
    { ...BAR, status: 'idle', listening: true },
  ];
  return (
    <div className="listen-demo">
      {rows.map((state, index) => <ListenBarView key={index} state={state} on={{ ...ACTIONS, rate: () => setRate(rate === 1.5 ? 1 : rate + 0.25) }} />)}
    </div>
  );
}

function Failures() {
  return (
    <div className="listen-demo">
      {(['not-installed', 'no-voice', 'blocked', 'failed'] as const).map((failure) => <ListenBarView key={failure} state={{ ...BAR, status: 'idle', failure }} on={ACTIONS} />)}
    </div>
  );
}

function Toggles() {
  const [on, setOn] = useState(false);
  return (
    <div className="listen-demo listen-demo-row">
      <ReadAloudView on={on} onToggle={() => setOn(!on)} />
      <ReadAloudView on onToggle={nothing} />
      <div className="thb-tools"><ReadAloudView icon on={on} onToggle={() => setOn(!on)} /></div>
    </div>
  );
}

const SERVER: ListenServer = {
  state: 'ready', token: true, model: 'gradium/phonon-40m-fr', revision: '313e09ab', lang: 'fr', page: 'https://huggingface.co/gradium/phonon-40m-fr',
  voices: ['Augustin', 'Noémie', 'Jules', 'Hélène'].map((name) => ({ name, id: name, gender: '', file: `voice-${name}.safetensors` })), defaultVoice: 'Augustin',
};

function Settings() {
  const servers: ListenServer[] = [
    { ...SERVER, state: 'missing', token: false, voices: [] },
    { ...SERVER, state: 'missing', token: true, voices: [] },
    { ...SERVER, state: 'downloading', voices: [], progress: { loaded: 52_000_000, total: 78_000_000 } },
    { ...SERVER, state: 'failed', error: 'terms', voices: [] },
    SERVER,
  ];
  const [voice, setVoice] = useState('phonon:Augustin');
  return (
    <div className="listen-demo">
      <div className="rg-card">
        <VoiceRowView hint="4 voix Phonon et 2 de cet appareil, gardées par appareil" value={voice} onPick={setVoice} testing={false} stats="Son après 1.4 s · 2.1× le temps réel · 1 fil" onTest={nothing}
          choices={[...SERVER.voices.map((one) => ({ value: `phonon:${one.name}`, label: `${one.name} · Phonon` })), { value: 'device:thomas', label: 'Thomas · cet appareil' }]} />
      </div>
      {servers.map((server, index) => <div key={index} className="rg-card"><PhononRowView server={server} onToken={nothing} onRetry={nothing} /></div>)}
    </div>
  );
}

const SAMPLE = `## Bilan de la tâche #1889

La PR #1890 est prête : voir [la maquette](https://example.com/m) et \`packages/cockpit/web/src/listen/player.ts\`.

- [x] Tests verts (corrigé dans \`9b1df9fd\`)
- [ ] Captures sur iPhone

\`\`\`sh
node --test speech.test.ts
\`\`\`

| Fichier | Lignes |
|---|---|
| speech.ts | 140 |`;

// "What is read": a reply's Markdown, and sentence by sentence what the voice says of it.
function WhatIsRead() {
  const [text, setText] = useState(SAMPLE);
  const said = useMemo(() => spokenSentences(text, speechWords()), [text]);
  const blocks = useMemo(() => toSpeech(text, speechWords()).length, [text]);
  return (
    <div className="listen-demo listen-demo-two">
      <textarea aria-label="Markdown" value={text} spellCheck={false} onChange={(event) => setText(event.target.value)} />
      <ol className="listen-said" aria-label={`${blocks} blocks`}>{said.map((sentence, index) => <li key={index}>{sentence.say}</li>)}</ol>
    </div>
  );
}

export const listenDemos: Demo[] = [
  { id: 'listen-button', title: 'Listen · button', note: 'Beside Copy under a reply that ended: an icon at rest, then a word with it while it prepares, reads or pauses (accent). The same button pauses and resumes; another reply replaces the one read.', render: () => <Buttons /> },
  { id: 'listen-bar', title: 'Listen · player', note: 'One player for the whole cockpit, above the field of the conversation read: the reply and the sentence, speed (1×, 1,25×, 1,5×), pause, next message, stop; a 2 px progress line. While the voice downloads, its percentage; "Read aloud" on and nothing read, a quiet line to turn it off.', render: () => <Bars /> },
  { id: 'listen-failures', title: 'Listen · when the voice cannot speak', note: 'What happened and what to do, on the warning tint. Phonon not installed offers the device\'s own local voice meanwhile, never an online one.', render: () => <Failures /> },
  { id: 'listen-toggle', title: 'Listen · read aloud', note: 'In a thread\'s header and beside the companion\'s quick replies: off by default; on, each new reply of this conversation is read once it ended.', render: () => <Toggles /> },
  { id: 'listen-settings', title: 'Listen · settings', note: 'Voice and speed kept by each device; the Phonon voice installed once on the server with the user\'s Hugging Face token, the vault\'s HF_TOKEN when it is there (asked for only when missing or refused, never shown), its licence cited.', render: () => <Settings /> },
  { id: 'listen-text', title: 'Listen · what is read', note: 'The text, not the syntax: code, links and paths summed up, task numbers read naturally, commit ids skipped. Edit the reply to see each sentence said.', render: () => <WhatIsRead /> },
];
