// The command palette's choice (#1576): the entries whose words hold every word typed, accents and case aside, those
// whose label starts with the query first; an empty query keeps them all, in their order.
export type PaletteEntry = { id: string; label: string; group: string };

export const folded = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function paletteMatches<T extends PaletteEntry>(query: string, entries: T[]): T[] {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  const found = entries.filter((entry) => {
    const text = folded(`${entry.label} ${entry.group}`);
    return words.every((word) => text.includes(word));
  });
  const first = words.join(' ');
  return [...found.filter((entry) => folded(entry.label).startsWith(first)), ...found.filter((entry) => !folded(entry.label).startsWith(first))];
}
