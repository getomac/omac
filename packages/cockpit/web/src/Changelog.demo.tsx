import { ChangelogEntries, type Change } from './Changelog.tsx';
import type { Demo } from './ds/demos.ts';

const NOW = new Date(2026, 10, 5, 12);
const at = (daysAgo: number, hour: number) => Math.floor(new Date(2026, 10, 5 - daysAgo, hour).getTime() / 1000);

const SAMPLE: Change[] = [
  { hash: 'a1b2c3d', time: at(0, 10), subject: 'Starting a group of issues says it is starting and opens the new task\'s card', pr: 935 },
  { hash: 'e4f5a6b', time: at(0, 9), subject: 'On a phone a conversation takes the whole height, as in Claude\'s app', pr: null },
  { hash: 'c7d8e9f', time: at(1, 16), subject: 'Edit a project\'s .env files in the Projects view', pr: 931 },
  { hash: '0a1b2c3', time: at(9, 11), subject: 'An agent that ends its turn to wait on a background command stays working', pr: null },
];

export const changelogDemos: Demo[] = [
  {
    id: 'changelog', title: 'Changelog', note: 'What was shipped, newest first, grouped by day: the commit\'s line, its short hash and the PR it came in by.',
    render: () => <ChangelogEntries commits={SAMPLE} now={NOW} />,
  },
];
