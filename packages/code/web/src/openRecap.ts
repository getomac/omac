// omac — the recap of a finished task (#2046), opened where it is read: its line of the Agents' History, unfolded.
import { go } from '@omac/cockpit/web/address.ts';

export function openRecap(root: string, number: number | string, how?: 'replace') {
  go({ view: 'agents', tab: 'history', source: 'done', mail: `done:${root}#${number}`, task: '', item: null }, how);
}
