import { t } from './i18n.ts';

const MESSAGES = new Set(['reply', 'feedback']);

// Why an action or a message did not go, for the user: the server's own words, its technical ones said in the page's
// language, and never the name of the verb when it gives none.
export function refusalWords(verb: string, output?: string): string {
  const said = (output ?? '').trim();
  if (/^(refused: )?(text|prompt) too long$/.test(said)) return t('api.too_long');
  if (said) return said;
  return MESSAGES.has(verb) ? t('api.message_failed') : t('api.failed');
}
