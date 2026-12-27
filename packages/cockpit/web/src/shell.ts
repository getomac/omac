import { type Asked, askedOf } from './route.ts';

export type { Asked };

export function openUrl(url: string) {
  window.open(url, '_blank', 'noopener');
}

export const askedHash = (): Asked => askedOf(location.hash);

export const initialAsked = askedHash();

export const ASKED_EVENT = 'omac:asked';

export const askFor = (asked: Asked) => window.dispatchEvent(new CustomEvent<Asked>(ASKED_EVENT, { detail: asked }));

export function taskPathOf(card: string): string {
  const [kind, ...rest] = card.split('|');
  if (kind === 'agent') return rest[1] ?? '';
  if (kind === 'pr') return rest[1] ?? '';
  if (['review', 'issue', 'settings', 'setup', 'recap'].includes(kind) && rest.length) return '';
  return card;
}
