// The Journal's rows (#1848): a refresh asks only for what is as recent as the newest row or more, and the page groups
// its rows by day in one pass.

export type Stamped = { ts: number };

// The rows after a refresh asked from NEWEST on (omac journal --since keeps ts >= NEWEST, newest first): FRESH replaces
// the rows of that second and adds the newer ones; the older rows stay, down to the week's start (OLDEST).
export function mergedRows<T extends Stamped>(rows: T[], fresh: T[], newest: number, oldest: number): T[] {
  return [...fresh, ...rows.filter((row) => row.ts < newest && row.ts >= oldest)];
}

// The rows in groups of one day each, in the rows' order: DAY names a row's day.
export function byDay<T>(items: T[], day: (item: T) => string): [string, T[]][] {
  const days = new Map<string, T[]>();
  for (const item of items) {
    const name = day(item);
    const list = days.get(name);
    if (list) list.push(item);
    else days.set(name, [item]);
  }
  return [...days];
}
