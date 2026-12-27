import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { pickMessage } from './pickMessage.ts';

const sample = pickMessage([{
  request: 'Make this button bigger',
  pick: {
    selector: 'main > a.cta', tag: 'a', text: 'Get started', attributes: { class: 'cta', href: '/start' }, path: 'body > main > a.cta',
    styles: { 'font-size': '14px', padding: '8px 12px' }, rect: { x: 40, y: 220, width: 120, height: 36 },
    href: 'https://machine.ts.net:15173/', viewport: { width: 390, height: 800, ratio: 3 },
  },
}], { view: 'phone', width: 390, href: 'https://machine.ts.net:15173/' });

export const pickDemos: Demo[] = [
  { id: 'pick', title: 'Pointed elements', note: 'What the agent receives from the Browser tab\'s Point mode: the page, the screen\'s width, then each element with its selector, text, size and what was asked.', render: () => <pre style={{ whiteSpace: 'pre-wrap', font: '12px var(--mono)', margin: 0 }}>{sample}</pre> },
];
