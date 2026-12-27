// /demo?data=worst: the demos' tasks on the worst data a real cockpit holds, swapped in where the sample data is made
// (sample.ts, demoTask), so every component meets it through its own props. Each value is one a user really produces
// or the longest the source accepts (an issue title: 256 characters on GitHub; a repository name: 100).

export const DATA_PARAM = 'data';
export type DemoData = 'demo' | 'worst';

export const demoData = (search = typeof location === 'undefined' ? '' : location.search): DemoData =>
  new URLSearchParams(search).get(DATA_PARAM) === 'worst' ? 'worst' : 'demo';

const LONG_TITLE =
  'When a task is resumed from the cockpit after its worktree was removed by hand, the loop puts it back in the queue forever without saying why, and the card keeps its old PR number (seen on Safari on the iPad, client project)';

// One row of worst values per task, spread over the rows as real data is: the long title on one, the one-letter
// project on another, a title without a single break opportunity on a third.
const WORST_TASKS: Record<string, string>[] = [
  { title: LONG_TITLE, project: 'northwind-industries-holdings-ecommerce-platform-monorepo', branch: 'claude/12847-when-a-task-is-resumed-from-the-cockpit-after-its-worktree-was-removed', issue: '12847', pr: '12903', ahead: '1284', added: '128473', removed: '98234' },
  { title: 'x', project: 'x', branch: 'x', issue: '1', pr: '1', ahead: '1', added: '1', removed: '1' },
  { title: 'Fix packages/code/web/src/ContextTabs.tsx:CommandsTab.renderOutputWithAnsiEscapesAndTimestamps()', project: 'Atelier-Wiśniewska-Kowalczyk', branch: 'fix/ContextTabs.CommandsTab.renderOutputWithAnsiEscapesAndTimestamps', issue: '9999', ahead: '99', added: '10000', removed: '0' },
  { title: '修复 iPad 上登录页面在横屏模式下的布局错位问题，并为表单添加越南语 Tiếng Việt 的翻译', project: 'boutique-東京', branch: 'fix-ipad-landscape-login', issue: '305', ahead: '3', added: '1047', removed: '388' },
  { title: '🚀🔥 Ship it', project: '🍕-orders', branch: 'ship-it', issue: '7', ahead: '12', added: '0', removed: '4012' },
];

const indexOf = (key: string) => [...key].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7) % WORST_TASKS.length;

// The worst values for the task at this path (the same path always gets the same row), only the columns the task has.
export function worstTask<T extends Record<string, string>>(task: T): T {
  const worst = WORST_TASKS[indexOf(task.path ?? '')];
  const swapped: Record<string, string> = { ...task };
  for (const [column, value] of Object.entries(worst)) {
    if (column === 'title' || column === 'project' || swapped[column]) swapped[column] = value;
  }
  return swapped as T;
}
