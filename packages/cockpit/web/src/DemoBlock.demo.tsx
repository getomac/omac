import { useState } from 'react';
import { ShellSend } from './conversation/index.ts';
import { DemoBlock } from './DemoBlock.tsx';
import type { Demo } from './ds/demos.ts';

const style = `<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 14px var(--text); background: var(--ground); color: var(--ink); }
  :root[data-theme=light] body { background: #f4f5f8; color: #2a2c3a; }
  .thread { width: min(340px, 90vw); display: flex; flex-direction: column; gap: 10px; }
  :root[data-density=compact] .thread { gap: 4px; }
  .msg { padding: 10px 12px; border-radius: 12px; background: var(--surface); box-shadow: 0 0 0 1px var(--line); }
  :root[data-density=compact] .msg { padding: 6px 10px; font-size: 13px; }
  :root[data-theme=light] .msg { background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
  .msg.me, :root[data-theme=light] .msg.me { align-self: flex-end; background: var(--accent); color: #fff; }
  .tray { margin-top: 8px; padding: 10px; border-radius: 14px; background: color-mix(in srgb, var(--accent) 14%, transparent); transform: translateY(6px); animation: lift .6s ease-out forwards; }
  @keyframes lift { to { transform: none; } }
  .orbit { position: relative; width: 120px; height: 120px; margin: 8px auto; }
  .planet { position: absolute; inset: 40px; border-radius: 50%; background: var(--accent); display: grid; place-items: center; color: #fff; font-weight: 700; }
  .sat { position: absolute; width: 14px; height: 14px; border-radius: 50%; background: var(--good); top: 0; left: 53px; transform-origin: 7px 60px; animation: spin 4s linear infinite; }
  .sat.b { background: var(--warn); animation-duration: 6s; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .ribbon { display: flex; gap: 6px; }
  .ribbon i { flex: 1; height: 6px; border-radius: 3px; background: var(--line); }
  .ribbon i.on { background: var(--accent); }
</style>`;

const thread = (extra: string) => `${style}<div class="thread"><div class="msg me">Redo the agent thread</div><div class="msg">Here are three takes, live.</div>${extra}</div>`;

const declaration = (second: boolean) => JSON.stringify({
  axes: [{ name: 'density', options: ['comfortable', 'compact'] }, { name: 'theme', options: ['dark', 'light'] }],
  variants: [
    { name: 'Lift tray', description: 'The agent’s work rises in a tray under its message, then settles.', html: thread('<div class="tray">3 files changed · tests green</div>') },
    { name: 'Satellites', description: second ? 'The task as a planet, its steps orbiting, with the count in the middle.' : 'The task as a planet, its steps orbiting around it.', html: thread(`<div class="orbit"><div class="planet">${second ? '7' : ''}</div><div class="sat"></div><div class="sat b"></div></div>`) },
    { name: 'Ribbon', description: 'A thin progress ribbon under the thread: quiet, always there.', html: thread('<div class="ribbon"><i class="on"></i><i class="on"></i><i class="on"></i><i></i><i></i></div>') },
  ],
});

function DemoInChat({ version }: { version: number }) {
  const [sent, setSent] = useState('');
  const load = async (shown: number) => declaration(shown >= 2);
  return (
    <ShellSend.Provider value={async (text) => { setSent(text); return true; }}>
      <DemoBlock name="Agent thread" kind="demo" written={{ id: version, version }} load={load} onOpen={() => undefined} />
      {sent ? <p className="demo-replaced">→ {sent}</p> : null}
    </ShellSend.Provider>
  );
}

export const demoBlockDemos: Demo[] = [
  {
    id: 'demo-block', title: 'Live demo in a message', note: 'What an agent sends with the artifact tool, kind demo (#1642): its own axes as switches, each variant titled and live, Keep this one that answers it, v2 · v1 to go back.',
    render: () => <DemoInChat version={1} />,
  },
  {
    id: 'demo-block-v2', title: 'Live demo, second version', note: 'The same demo after the user answered: v2 drawn live, v1 one click away.',
    render: () => <DemoInChat version={2} />,
  },
];
