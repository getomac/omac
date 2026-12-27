import { ToolMatrix } from './conversation/ToolMatrix.tsx';
import type { MatrixKind } from './conversation/toolMatrix.ts';
import type { Demo } from './ds/demos.ts';

const FAMILIES: [MatrixKind, string][] = [
  ['think', 'before the first tool and between two'], ['search', 'Grep, Glob, a web search'], ['read', 'Read, a page, an attached file'],
  ['run', 'Bash: tests, build, git'], ['write', 'Edit, Write: a file changes'], ['agent', 'Task, Agent: a sub-agent works'],
  ['work', 'an MCP tool, or one omac does not know'], ['wait', 'a command or an agent in the background'], ['done', 'a finished tool'], ['fail', 'a failed tool'],
];

export const toolMatrixDemos: Demo[] = [
  {
    id: 'tool-matrix', title: 'Tool matrix', note: "What an agent does, in a round matrix of 7 × 7 glowing dots: one motion and one colour per family of tools — orbits in amber (think), one dot wandering with its trail in teal (search), a column sweeping to and fro in blue (read), chevrons running to the right in peach (run), three dots bouncing (write), a ripple from the centre (agent), sparks (work), a slow amber breath (wait), a check drawn in (done), a cross after a flash (fail). A finished tool in a list rests as its check or its cross; under reduced motion each family stands still.",
    render: () => (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 'var(--space-12) var(--space-20)' }}>
        {FAMILIES.map(([kind, when]) => (
          <div key={kind} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-12)' }}>
            <ToolMatrix kind={kind} size={28} />
            <ToolMatrix kind={kind} still={kind === 'done' || kind === 'fail'} />
            <span><b className="mono" style={{ fontSize: 12 }}>{kind}</b> <span style={{ color: 'var(--secondary)', fontSize: 12 }}>{when}</span></span>
          </div>
        ))}
      </div>
    ),
  },
];
