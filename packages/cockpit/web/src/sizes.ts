// A size in the user's language (#1848), the cockpit's one formatter: B, KB, MB, GB in English, o, Ko, Mo, Go in French
// (i18n size.*), in steps of 1024; one decimal from MB up while under 100.
import { language, t as translate } from './i18n.ts';

type Say = (key: string, params: { n: string }) => string;
const UNITS: ((t: Say, n: string) => string)[] = [
  (t, n) => t('size.b', { n }),
  (t, n) => t('size.kb', { n }),
  (t, n) => t('size.mb', { n }),
  (t, n) => t('size.gb', { n }),
  (t, n) => t('size.tb', { n }),
];
const MB = 1024 * 1024;

export function sizeText(bytes: number, say: Say = translate, lang: string = language()): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit >= 2 && value < 100 ? 1 : 0;
  return UNITS[unit](say, value.toLocaleString(lang, { maximumFractionDigits: digits }));
}

export const sizeOfKb = (kb: number) => sizeText(kb * 1024);
export const sizeOfMb = (mb: number) => sizeText(mb * MB);
