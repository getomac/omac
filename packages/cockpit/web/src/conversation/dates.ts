// Formatters kept by language and shape: Date's own toLocale…String builds one at each call, slow above all in the Mac and
// phone apps (WebKit), and a page writes hundreds of hours at once (a companion with many threads took a second to open).
const kept = new Map<string, Intl.DateTimeFormat>();

export function dateText(date: Date, lang: string, shape: Intl.DateTimeFormatOptions): string {
  if (Number.isNaN(date.getTime())) return '';
  const key = `${lang}|${JSON.stringify(shape)}`;
  let format = kept.get(key);
  if (!format) kept.set(key, (format = new Intl.DateTimeFormat(lang || [], shape)));
  return format.format(date);
}
