import { useMemo, useState } from 'react';
import { ToolLive } from './conversation/index.ts';
import { ToolRun } from './conversation/ToolRun.tsx';
import type { Folding } from './conversation/View.tsx';
import type { Message } from './conversation/types.ts';
import type { Demo } from './ds/demos.ts';

const ago = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;

const read = (id: string, started: number, took: number): Message => ({ id, role: 'tool', text: 'Read', detail: 'web/src/Reviews.tsx', time: ago(started), ended: ago(started - took), status: 'ok', args: '{"file_path":"web/src/Reviews.tsx"}', result: 'export function Reviews() {\n  return null;\n}' });
const passed: Message = { id: 'p', role: 'tool', text: 'Bash', detail: 'npm test --prefix core', time: ago(300), ended: ago(288), status: 'ok', args: '{"command":"npm test --prefix core","description":"Run the Core tests"}', result: 'ℹ tests 261\nℹ pass 261\nℹ fail 0' };
const failed: Message = { id: 'f', role: 'tool', text: 'Bash', detail: 'pnpm test -- parser', time: ago(200), ended: ago(195), status: 'failed', failed: true, args: '{"command":"pnpm test -- parser"}', result: 'Exit code 1\n FAIL src/parser.test.ts\n  expected 3, received 4' };
const long: Message = {
  id: 'l', role: 'tool', text: 'Bash', detail: 'cat build.log', time: ago(120), ended: ago(119), status: 'ok', args: '{"command":"cat build.log"}',
  result: Array.from({ length: 60 }, (_, at) => `[${String(at).padStart(2, '0')}] compiled module-${at}.ts`).join('\n'),
};
const running: Message = { id: 'r', role: 'tool', text: 'Bash', detail: 'npm run build', time: ago(47), args: '{"command":"npm run build"}' };
const lateTest: Message = { id: 'x', role: 'tool', text: 'Bash', detail: 'npm test', time: ago(190), args: '{"command":"npm test"}' };
const stopped: Message = { id: 's', role: 'tool', text: 'Bash', detail: 'npm run dev', time: ago(900), args: '{"command":"npm run dev"}' };
const plan: Message = { id: 'w', role: 'tool', text: 'ExitPlanMode', plan: '# Export the orders', time: ago(3680), ended: ago(80), status: 'ok', args: '{"plan":"# Export the orders"}', result: 'User has approved your plan.' };
const built: Message = { ...running, id: 'b', time: ago(70), ended: ago(48), status: 'ok' };

function Card({ tools, live, open = [], width }: { tools: Message[]; live: boolean; open?: string[]; width?: number }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['tools-' + tools[0].id, ...open]));
  const folding: Folding = useMemo(() => ({
    expanded,
    toggle: (id: string) => setExpanded((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    }),
    showPlan: () => {},
  }), [expanded]);
  return (
    <ToolLive.Provider value={{ live, testTimeout: 120 }}>
      <div className="journal" style={width ? { width } : undefined}>
        <div className="j-row agent">
          <ToolRun tools={tools} id={'tools-' + tools[0].id} folding={folding} latest />
        </div>
      </div>
    </ToolLive.Provider>
  );
}

export const toolRunDemos: Demo[] = [
  {
    id: 'tool-running', title: 'Tool card, running',
    note: 'A call in progress: the group opens by itself and stays open for the whole turn (a pause between two calls does not fold it; folded by hand, it stays folded); its cards stay folded and unfold on a click. "Using tools…" carries a white shimmer sweeping left to right (still under reduced motion), no loader before it; the group duration at the right counts up second by second with no request to the Core, like the call timer. Unfolded, a call without a result says so.',
    render: () => <Card tools={[read('a', 60, 1), running]} live open={['tool-r']} />,
  },
  {
    id: 'tool-done', title: 'Tool card, done',
    note: 'A call that ended shows how long it took; opened, its arguments (JSON indented) and its result, capped in height with Show all and Copy.',
    render: () => <Card tools={[read('a', 320, 1), passed]} live={false} open={['tool-p']} />,
  },
  {
    id: 'tool-failed', title: 'Tool card, failed',
    note: 'A failed call shows a red cross and "Failed", never the colour alone, and stays open; folded by hand, it stays folded.',
    render: () => <Card tools={[read('a', 220, 1), failed]} live={false} />,
  },
  {
    id: 'tool-long', title: 'Tool card, long result',
    note: 'A long result is capped at 12 lines; Show all lifts the cap, Copy takes the whole excerpt the transcript kept (its start and its end).',
    render: () => <Card tools={[long]} live={false} open={['tool-l']} />,
  },
  {
    id: 'tool-late', title: 'Tool card, late test',
    note: 'A test command still running past 540 s turns orange while it runs; a call cut short without a result reads "Interrupted".',
    render: () => <Card tools={[lateTest, stopped]} live={false} open={[]} />,
  },
  {
    id: 'tool-late-live', title: 'Tool card, late test running',
    note: 'The same test while the agent still works: orange mark and timer.',
    render: () => <Card tools={[lateTest]} live />,
  },
  {
    id: 'tool-group-done', title: 'Tool card, finished group',
    note: 'The group at rest: the number of calls, the failed ones counted in red, and at the right the time from the first call to the last, frozen.',
    render: () => <Card tools={[read('a', 320, 1), passed, failed, long]} live={false} open={[]} />,
  },
  {
    id: 'tool-waited', title: 'Tool card, a wait on you',
    note: 'A plan or a question waits on you: its card shows no duration, and the group leaves that hour out of its total.',
    render: () => <Card tools={[read('a', 3700, 1), plan, built]} live={false} />,
  },
  {
    id: 'tool-phone', title: 'Tool card, phone',
    note: 'On a phone the lines grow to 36 px, the command is cut with an ellipsis and the state stays at the right.',
    render: () => <Card tools={[passed, failed, running]} live width={300} open={['tool-p']} />,
  },
];
